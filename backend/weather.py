import json
import logging
import math
import os
import time
from datetime import date, timedelta
from functools import lru_cache
from json import JSONDecodeError
from threading import Lock
from urllib.error import HTTPError, URLError
from urllib.parse import urlencode
from urllib.request import Request, urlopen

from fastapi import HTTPException


logger = logging.getLogger(__name__)
GEOCODING_URL = "https://geocoding-api.open-meteo.com/v1/search"
FORECAST_URL = "https://api.open-meteo.com/v1/forecast"
REVERSE_GEOCODING_URL = os.getenv(
    "REVERSE_GEOCODING_URL", "https://nominatim.openstreetmap.org/reverse"
)
NOMINATIM_SEARCH_URL = os.getenv(
    "NOMINATIM_SEARCH_URL", "https://nominatim.openstreetmap.org/search"
)
NOMINATIM_USER_AGENT = os.getenv(
    "NOMINATIM_USER_AGENT",
    "FieldwiseCropAdvisor/1.0 (+https://fileldwise.vercel.app/)",
)
NOMINATIM_REFERER = os.getenv(
    "NOMINATIM_REFERER", "https://fileldwise.vercel.app/"
)
PRECIPITATION_NOTE = (
    "Daily forecast precipitation is context only; it is not a measured seasonal "
    "rainfall total and is not used for the recommendation."
)
RECENT_PRECIPITATION_NOTE = (
    "Rainfall total for the 30 complete days before the current local date. "
    "This is recent rainfall, not a seasonal total; verify it before prediction."
)
_nominatim_lock = Lock()
_last_nominatim_request_at = 0.0
_nominatim_min_interval_seconds = 1.1
_weather_cache_ttl_seconds = 600


def _get_json_payload(url: str, provider: str) -> dict | list:
    request = Request(
        url,
        headers={
            "User-Agent": NOMINATIM_USER_AGENT,
            "Referer": NOMINATIM_REFERER,
        },
    )
    try:
        with urlopen(request, timeout=10) as response:
            payload = json.loads(response.read())
        if not isinstance(payload, (dict, list)):
            logger.warning("%s returned an unexpected response.", provider)
            raise HTTPException(
                status_code=502,
                detail="Location or weather information is temporarily unavailable.",
            )
        return payload
    except HTTPError as exc:
        logger.warning("%s request failed with HTTP %d.", provider, exc.code)
        if exc.code == 429:
            status_code = 503
            detail = f"{provider} is rate-limiting requests. Retry shortly."
        elif 500 <= exc.code < 600:
            status_code = 503
            detail = f"{provider} is temporarily unavailable (HTTP {exc.code})."
        else:
            status_code = 502
            detail = f"{provider} rejected the request (HTTP {exc.code})."
        raise HTTPException(
            status_code=status_code,
            detail=detail,
        ) from exc
    except (URLError, TimeoutError, OSError) as exc:
        logger.warning("%s request failed (%s).", provider, type(exc).__name__)
        raise HTTPException(
            status_code=502,
            detail="Location or weather information is temporarily unavailable.",
        ) from exc
    except (JSONDecodeError, UnicodeDecodeError) as exc:
        logger.warning("%s returned unreadable data.", provider)
        raise HTTPException(
            status_code=502,
            detail="Location or weather information is temporarily unavailable.",
        ) from exc


def _get_json(url: str, provider: str = "Open-Meteo") -> dict:
    payload = _get_json_payload(url, provider)
    if not isinstance(payload, dict):
        raise HTTPException(
            status_code=502,
            detail="Location or weather information is temporarily unavailable.",
        )
    return payload


def _get_nominatim_payload(url: str) -> dict | list:
    global _last_nominatim_request_at
    with _nominatim_lock:
        delay = _nominatim_min_interval_seconds - (
            time.monotonic() - _last_nominatim_request_at
        )
        if delay > 0:
            time.sleep(delay)
        _last_nominatim_request_at = time.monotonic()
        return _get_json_payload(url, "OpenStreetMap Nominatim")


def reverse_geocode(latitude: float, longitude: float) -> dict:
    details = dict(_cached_reverse_geocode(round(latitude, 4), round(longitude, 4)))
    details["latitude"] = latitude
    details["longitude"] = longitude
    return details


@lru_cache(maxsize=256)
def _cached_reverse_geocode(latitude: float, longitude: float) -> dict:
    params = urlencode(
        {
            "lat": latitude,
            "lon": longitude,
            "format": "jsonv2",
            "addressdetails": 1,
            "zoom": 13,
            "accept-language": "en",
        }
    )
    payload = _get_nominatim_payload(f"{REVERSE_GEOCODING_URL}?{params}")
    if not isinstance(payload, dict):
        raise HTTPException(
            status_code=502,
            detail="Location details could not be retrieved. Please try again.",
        )

    address = payload.get("address", {})
    if not address:
        raise HTTPException(
            status_code=404, detail="No address could be resolved for these coordinates."
        )

    locality = (
        address.get("city")
        or address.get("town")
        or address.get("village")
        or address.get("hamlet")
        or address.get("municipality")
        or address.get("suburb")
        or payload.get("name")
    )
    return {
        "name": locality or "GPS location",
        "district": (
            address.get("state_district")
            or address.get("county")
            or address.get("district")
            or address.get("city_district")
            or ""
        ),
        "state": address.get("state", ""),
        "country_code": address.get("country_code", "").upper(),
        "latitude": latitude,
        "longitude": longitude,
        "display_name": payload.get("display_name", ""),
    }


def search_locations(query: str) -> list[dict]:
    return [dict(result) for result in _cached_search_locations(query.strip())]


@lru_cache(maxsize=256)
def _cached_search_locations(query: str) -> list[dict]:
    params = urlencode(
        {
            "name": query,
            "count": 10,
            "language": "en",
            "format": "json",
            "countryCode": "IN",
        }
    )
    try:
        payload = _get_json(f"{GEOCODING_URL}?{params}")
    except HTTPException as geocoding_error:
        try:
            return _search_nominatim(query)
        except HTTPException as fallback_error:
            raise fallback_error from geocoding_error
    if payload.get("error"):
        return _search_nominatim(query)

    results = [
        {
            "id": item["id"],
            "name": item["name"],
            "admin1": item.get("admin1"),
            "admin2": item.get("admin2"),
            "country_code": item["country_code"],
            "latitude": item["latitude"],
            "longitude": item["longitude"],
        }
        for item in payload.get("results", [])
        if item.get("country_code") == "IN"
        and {"id", "name", "latitude", "longitude", "country_code"} <= item.keys()
    ]
    if results:
        return results
    return _search_nominatim(query)


def _search_nominatim(query: str) -> list[dict]:
    params = urlencode(
        {
            "q": query,
            "format": "jsonv2",
            "addressdetails": 1,
            "limit": 5,
            "countrycodes": "in",
            "accept-language": "en",
        }
    )
    payload = _get_nominatim_payload(f"{NOMINATIM_SEARCH_URL}?{params}")
    if not isinstance(payload, list):
        raise HTTPException(
            status_code=502,
            detail="Location search is temporarily unavailable. Please try again.",
        )

    results = []
    for item in payload:
        if not isinstance(item, dict):
            continue
        address = item.get("address")
        if (
            not isinstance(address, dict)
            or str(address.get("country_code") or "").lower() != "in"
        ):
            continue
        try:
            latitude = float(item["lat"])
            longitude = float(item["lon"])
            location_id = int(item.get("place_id") or item["osm_id"])
        except (KeyError, TypeError, ValueError):
            continue
        if (
            not math.isfinite(latitude)
            or not math.isfinite(longitude)
            or not -90 <= latitude <= 90
            or not -180 <= longitude <= 180
        ):
            continue
        locality = item.get("name") or (
            address.get("village")
            or address.get("city")
            or address.get("town")
            or address.get("hamlet")
            or address.get("municipality")
            or address.get("suburb")
        )
        if not locality:
            continue
        results.append(
            {
                "id": location_id,
                "name": locality,
                "admin1": address.get("state"),
                "admin2": (
                    address.get("state_district")
                    or address.get("county")
                    or address.get("district")
                    or address.get("city_district")
                ),
                "country_code": "IN",
                "latitude": latitude,
                "longitude": longitude,
            }
        )
    return results


def get_weather(latitude: float, longitude: float) -> dict:
    cache_window = int(time.time() // _weather_cache_ttl_seconds)
    result = _cached_weather(
        round(latitude, 2),
        round(longitude, 2),
        cache_window,
    )
    return dict(result)


@lru_cache(maxsize=512)
def _cached_weather(
    latitude: float,
    longitude: float,
    _cache_window: int,
) -> dict:
    return _fetch_weather(latitude, longitude)


def _fetch_weather(latitude: float, longitude: float) -> dict:
    params = urlencode(
        {
            "latitude": latitude,
            "longitude": longitude,
            "current": (
                "temperature_2m,relative_humidity_2m,weather_code,"
                "wind_speed_10m,rain,precipitation"
            ),
            "daily": "precipitation_sum",
            "timezone": "auto",
            "forecast_days": 1,
            "past_days": 30,
            "temperature_unit": "celsius",
            "wind_speed_unit": "ms",
            "precipitation_unit": "mm",
        }
    )
    payload = _get_json(f"{FORECAST_URL}?{params}")
    if payload.get("error"):
        logger.warning("Weather service reported an unavailable forecast.")
        raise HTTPException(
            status_code=502,
            detail="Weather information is unavailable for this location.",
        )

    current = payload.get("current", {})
    current_units = payload.get("current_units", {})
    daily = payload.get("daily", {})
    daily_units = payload.get("daily_units", {})
    dates = daily.get("time", [])
    precipitation = daily.get("precipitation_sum", [])
    if (
        not current.get("time")
        or not dates
        or not precipitation
        or current_units.get("temperature_2m") != "°C"
        or current_units.get("relative_humidity_2m") != "%"
        or daily_units.get("precipitation_sum") != "mm"
    ):
        raise HTTPException(
            status_code=502,
            detail="Weather information is incomplete. Please try again later.",
        )
    try:
        current_date = date.fromisoformat(current["time"].split("T", 1)[0])
        current_date_index = dates.index(current_date.isoformat())
        precipitation_date = date.fromisoformat(dates[current_date_index])
    except (TypeError, ValueError) as exc:
        raise HTTPException(
            status_code=502, detail="Weather information is temporarily unavailable."
        ) from exc
    except (AttributeError, IndexError) as exc:
        raise HTTPException(
            status_code=502, detail="Weather information is temporarily unavailable."
        ) from exc

    return {
        "latitude": payload["latitude"],
        "longitude": payload["longitude"],
        "timezone": payload.get("timezone", "auto"),
        "current_time": current["time"],
        "temperature_2m": current.get("temperature_2m"),
        "relative_humidity_2m": current.get("relative_humidity_2m"),
        "weather_code": current.get("weather_code"),
        "wind_speed_10m": current.get("wind_speed_10m"),
        "current_rain_mm": current.get("rain"),
        "current_precipitation_mm": current.get("precipitation"),
        "daily_precipitation_sum_mm": precipitation[current_date_index],
        "daily_precipitation_date": precipitation_date,
        "recent_precipitation_30d_mm": _recent_precipitation_total(
            dates, precipitation, current_date
        ),
        "source": "Open-Meteo",
        "precipitation_note": PRECIPITATION_NOTE,
        "recent_precipitation_note": RECENT_PRECIPITATION_NOTE,
    }


def _recent_precipitation_total(
    dates: list[str], precipitation: list[float | None], current_date: date
) -> float | None:
    start_date = current_date - timedelta(days=30)
    daily_totals: dict[date, float] = {}
    for day_text, amount in zip(dates, precipitation):
        try:
            day = date.fromisoformat(day_text)
            value = float(amount)
        except (TypeError, ValueError):
            continue
        if start_date <= day < current_date and math.isfinite(value) and value >= 0:
            daily_totals[day] = value

    expected_days = {
        start_date + timedelta(days=offset)
        for offset in range(30)
    }
    if not expected_days.issubset(daily_totals):
        return None
    return sum(daily_totals[day] for day in expected_days)
