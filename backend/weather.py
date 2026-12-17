import json
import logging
import math
import os
import time
from collections import OrderedDict
from contextlib import contextmanager
from concurrent.futures import Future, TimeoutError as FutureTimeoutError
from dataclasses import dataclass
from datetime import date, datetime, timedelta, timezone
from email.utils import parsedate_to_datetime
from functools import lru_cache
from json import JSONDecodeError
from threading import Lock
from typing import Generator
from urllib.error import HTTPError, URLError
from urllib.parse import urlencode
from urllib.request import Request, urlopen

from fastapi import HTTPException
from sqlalchemy import delete, select, text
from sqlalchemy.exc import SQLAlchemyError

from .database import SessionLocal, engine
from .models import WeatherCache, WeatherProviderState


logger = logging.getLogger(__name__)
WEATHERAPI_FORECAST_URL = "https://api.weatherapi.com/v1/forecast.json"
WEATHERAPI_SEARCH_URL = "https://api.weatherapi.com/v1/search.json"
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
    "WeatherAPI.com daily forecast precipitation is context only; it is not a "
    "measured seasonal rainfall total and is not used for the recommendation."
)
RECENT_PRECIPITATION_NOTE = (
    "A 30-day historical rainfall total is not returned by the current WeatherAPI.com "
    "forecast request, so no value is inferred."
)
_nominatim_lock = Lock()
_last_nominatim_request_at = 0.0
_nominatim_min_interval_seconds = 1.1
WEATHER_CACHE_TTL_SECONDS = 30 * 60
WEATHER_STALE_MAX_AGE_SECONDS = 6 * 60 * 60
WEATHER_BACKOFF_BASE_SECONDS = 60
WEATHER_BACKOFF_MAX_SECONDS = 30 * 60
WEATHER_QUOTA_COOLDOWN_SECONDS = 6 * 60 * 60
WEATHER_CACHE_MAX_ENTRIES = 512
WEATHER_INFLIGHT_WAIT_SECONDS = 20
WEATHER_PROVIDER_LOCK_WAIT_SECONDS = 15
WEATHER_PROVIDER_LOCK_NAME = "fieldwise_weatherapi_weather"
WEATHER_PROVIDER_NAME = "weatherapi"


class WeatherAPIHTTPException(HTTPException):
    def __init__(
        self,
        status_code: int,
        detail: str,
        *,
        api_error_code: int | None = None,
        headers: dict[str, str] | None = None,
    ) -> None:
        super().__init__(status_code=status_code, detail=detail, headers=headers)
        self.api_error_code = api_error_code


@dataclass(frozen=True)
class _WeatherCacheEntry:
    data: dict
    fetched_monotonic: float
    cached_at: datetime


_weather_cache: OrderedDict[tuple[float, float], _WeatherCacheEntry] = OrderedDict()
_weather_inflight: dict[tuple[float, float], Future] = {}
_weather_cache_lock = Lock()
_weather_provider_local_lock = Lock()
_weather_metrics = {
    "requests": 0,
    "cache_hits": 0,
    "inflight_waits": 0,
    "provider_requests": 0,
    "provider_failures": 0,
}


def _retry_after_seconds(value: str | None) -> int | None:
    if not value:
        return None
    try:
        return max(1, int(value.strip()))
    except ValueError:
        try:
            retry_at = parsedate_to_datetime(value)
        except (TypeError, ValueError, OverflowError):
            return None
        if retry_at.tzinfo is None:
            retry_at = retry_at.replace(tzinfo=timezone.utc)
        return max(1, math.ceil((retry_at - datetime.now(timezone.utc)).total_seconds()))


def _upstream_http_error(error: HTTPException) -> HTTPError | None:
    cause = error.__cause__
    while cause is not None:
        if isinstance(cause, HTTPError):
            return cause
        cause = cause.__cause__
    return None


def _weatherapi_error_code(error: HTTPException) -> int | None:
    cause: BaseException | None = error
    while cause is not None:
        if isinstance(cause, WeatherAPIHTTPException):
            return cause.api_error_code
        cause = cause.__cause__
    return None


def _raise_weatherapi_error(
    api_error_code: int | None,
    status_code: int = 0,
    headers: object = None,
) -> None:
    if api_error_code == 1006:
        raise WeatherAPIHTTPException(
            status_code=404,
            detail="WeatherAPI.com could not find a matching location.",
            api_error_code=api_error_code,
        )
    if api_error_code in {1002, 2006, 2008, 2010}:
        raise WeatherAPIHTTPException(
            status_code=503,
            detail=(
                "Weather service configuration is invalid. "
                "Check WEATHERAPI_KEY in the backend environment."
            ),
            api_error_code=api_error_code,
        )
    if api_error_code in {2007, 2011}:
        raise WeatherAPIHTTPException(
            status_code=503,
            detail=(
                "WeatherAPI.com quota is unavailable. "
                "Enter climate values manually."
            ),
            api_error_code=api_error_code,
        )
    if api_error_code == 2009:
        raise WeatherAPIHTTPException(
            status_code=503,
            detail=(
                "The WeatherAPI.com subscription does not allow this "
                "weather request."
            ),
            api_error_code=api_error_code,
        )
    if status_code == 429 or api_error_code == 2012:
        retry_after_value = (
            headers.get("Retry-After")
            if isinstance(headers, dict) or hasattr(headers, "get")
            else None
        )
        retry_after = _retry_after_seconds(retry_after_value) or 1
        raise WeatherAPIHTTPException(
            status_code=503,
            detail=(
                "WeatherAPI.com is temporarily rate-limited. "
                "Enter climate values manually if needed."
            ),
            api_error_code=api_error_code,
            headers={"Retry-After": str(retry_after)},
        )
    if 500 <= status_code < 600:
        raise WeatherAPIHTTPException(
            status_code=503,
            detail="WeatherAPI.com is temporarily unavailable.",
            api_error_code=api_error_code,
        )
    raise WeatherAPIHTTPException(
        status_code=502,
        detail="WeatherAPI.com returned an unsuccessful response.",
        api_error_code=api_error_code,
    )


def _weather_response(
    entry: _WeatherCacheEntry, cache_status: str
) -> dict:
    return {
        **entry.data,
        "cache_status": cache_status,
        "cached_at": entry.cached_at,
    }


def _weather_stale_entry(key: tuple[float, float], now: float) -> _WeatherCacheEntry | None:
    entry = _weather_cache.get(key)
    if entry is None:
        return None
    if now - entry.fetched_monotonic > WEATHER_STALE_MAX_AGE_SECONDS:
        _weather_cache.pop(key, None)
        return None
    return entry


def _utc_now() -> datetime:
    return datetime.now(timezone.utc)


def _database_datetime(value: datetime) -> datetime:
    return value.astimezone(timezone.utc).replace(tzinfo=None)


def _weather_cache_key(key: tuple[float, float]) -> str:
    return f"weatherapi:{key[0]:.2f},{key[1]:.2f}"


def _weather_storage_error(error: SQLAlchemyError) -> HTTPException:
    logger.error(
        "Shared weather storage is unavailable; reason=%s",
        type(error).__name__,
    )
    return HTTPException(
        status_code=503,
        detail="Weather is temporarily unavailable. Enter climate values manually.",
    )


def _load_persistent_weather(
    key: tuple[float, float], now_monotonic: float
) -> _WeatherCacheEntry | None:
    database_key = _weather_cache_key(key)
    try:
        with SessionLocal() as session:
            record = session.get(WeatherCache, database_key)
            if record is None:
                return None
            response_json = record.response_json
            cached_at = record.cached_at
            age_seconds = (_utc_now().replace(tzinfo=None) - cached_at).total_seconds()
            if age_seconds > WEATHER_STALE_MAX_AGE_SECONDS:
                session.delete(record)
                session.commit()
                return None
            try:
                data = json.loads(response_json)
            except (JSONDecodeError, TypeError):
                logger.error("Discarding unreadable shared weather cache entry.")
                session.delete(record)
                session.commit()
                return None
    except SQLAlchemyError as error:
        raise _weather_storage_error(error) from error

    return _WeatherCacheEntry(
        data=data,
        fetched_monotonic=now_monotonic - max(0.0, age_seconds),
        cached_at=cached_at.replace(tzinfo=timezone.utc),
    )


def _persist_weather_entry(
    key: tuple[float, float], entry: _WeatherCacheEntry
) -> None:
    database_key = _weather_cache_key(key)
    cached_at = _database_datetime(entry.cached_at)
    try:
        with SessionLocal() as session:
            record = session.get(WeatherCache, database_key)
            if record is None:
                record = WeatherCache(cache_key=database_key)
                session.add(record)
            record.response_json = json.dumps(entry.data, default=str)
            record.cached_at = cached_at
            session.execute(
                delete(WeatherCache).where(
                    WeatherCache.cached_at
                    < cached_at - timedelta(seconds=WEATHER_STALE_MAX_AGE_SECONDS)
                )
            )
            excess_keys = session.scalars(
                select(WeatherCache.cache_key)
                .order_by(WeatherCache.cached_at.desc())
                .offset(WEATHER_CACHE_MAX_ENTRIES)
            ).all()
            if excess_keys:
                session.execute(
                    delete(WeatherCache).where(
                        WeatherCache.cache_key.in_(excess_keys)
                    )
                )
            session.commit()
    except SQLAlchemyError as error:
        raise _weather_storage_error(error) from error


def _persistent_cooldown() -> tuple[int, int]:
    try:
        with SessionLocal() as session:
            state = session.get(WeatherProviderState, WEATHER_PROVIDER_NAME)
            if state is None or state.cooldown_until is None:
                return 0, state.consecutive_429s if state is not None else 0
            remaining = math.ceil(
                (state.cooldown_until - _utc_now().replace(tzinfo=None)).total_seconds()
            )
            return max(0, remaining), state.consecutive_429s
    except SQLAlchemyError as error:
        raise _weather_storage_error(error) from error


def _persist_provider_cooldown(retry_after: int | None) -> tuple[int, int]:
    try:
        with SessionLocal() as session:
            state = session.get(WeatherProviderState, WEATHER_PROVIDER_NAME)
            failures = (state.consecutive_429s if state is not None else 0) + 1
            delay = retry_after
            if delay is None:
                delay = min(
                    WEATHER_BACKOFF_BASE_SECONDS * (2 ** min(failures - 1, 10)),
                    WEATHER_BACKOFF_MAX_SECONDS,
                )
            cooldown_until = _database_datetime(_utc_now() + timedelta(seconds=delay))
            if state is None:
                state = WeatherProviderState(provider=WEATHER_PROVIDER_NAME)
                session.add(state)
            state.cooldown_until = cooldown_until
            state.consecutive_429s = failures
            state.updated_at = _database_datetime(_utc_now())
            session.commit()
            return delay, failures
    except SQLAlchemyError as error:
        raise _weather_storage_error(error) from error


def _clear_persistent_cooldown() -> None:
    try:
        with SessionLocal() as session:
            state = session.get(WeatherProviderState, WEATHER_PROVIDER_NAME)
            if state is None:
                return
            state.cooldown_until = None
            state.consecutive_429s = 0
            state.updated_at = _database_datetime(_utc_now())
            session.commit()
    except SQLAlchemyError as error:
        raise _weather_storage_error(error) from error


@contextmanager
def _shared_weather_provider_lock() -> Generator[bool, None, None]:
    if engine.dialect.name not in {"mysql", "mariadb"}:
        acquired = _weather_provider_local_lock.acquire(
            timeout=WEATHER_PROVIDER_LOCK_WAIT_SECONDS
        )
        try:
            yield acquired
        finally:
            if acquired:
                _weather_provider_local_lock.release()
        return

    connection = engine.connect()
    acquired = False
    try:
        result = connection.execute(
            text("SELECT GET_LOCK(:lock_name, :wait_seconds)"),
            {
                "lock_name": WEATHER_PROVIDER_LOCK_NAME,
                "wait_seconds": WEATHER_PROVIDER_LOCK_WAIT_SECONDS,
            },
        ).scalar_one_or_none()
        connection.commit()
        acquired = result == 1
        yield acquired
    except SQLAlchemyError as error:
        raise _weather_storage_error(error) from error
    finally:
        if acquired:
            try:
                connection.execute(
                    text("SELECT RELEASE_LOCK(:lock_name)"),
                    {"lock_name": WEATHER_PROVIDER_LOCK_NAME},
                )
                connection.commit()
            except SQLAlchemyError as error:
                logger.error(
                    "Could not release shared weather provider lock; reason=%s",
                    type(error).__name__,
                )
        connection.close()


def _weather_unavailable(retry_after: int | None = None) -> HTTPException:
    headers = {"Retry-After": str(retry_after)} if retry_after else None
    return HTTPException(
        status_code=503,
        detail="Weather is temporarily unavailable. Enter climate values manually.",
        headers=headers,
    )


def _log_weather_counts(event: str, source: str) -> None:
    logger.info(
        "Weather %s source=%s: requests=%d cache_hits=%d inflight_waits=%d "
        "provider_requests=%d provider_failures=%d",
        event,
        source,
        _weather_metrics["requests"],
        _weather_metrics["cache_hits"],
        _weather_metrics["inflight_waits"],
        _weather_metrics["provider_requests"],
        _weather_metrics["provider_failures"],
    )


def _get_json_payload(url: str, provider: str) -> dict | list:
    headers = {"Accept": "application/json"}
    if provider == "OpenStreetMap Nominatim":
        headers.update(
            {
                "User-Agent": NOMINATIM_USER_AGENT,
                "Referer": NOMINATIM_REFERER,
            }
        )
    request = Request(url, headers=headers)
    try:
        with urlopen(request, timeout=10) as response:
            payload = json.loads(response.read())
        if not isinstance(payload, (dict, list)):
            logger.warning("%s returned an unexpected response.", provider)
            raise HTTPException(
                status_code=502,
                detail="Location or weather information is temporarily unavailable.",
            )
        if provider == "WeatherAPI.com" and isinstance(payload, dict):
            error_data = payload.get("error")
            if error_data is not None:
                api_error_code = (
                    error_data.get("code") if isinstance(error_data, dict) else None
                )
                try:
                    api_error_code = (
                        int(api_error_code) if api_error_code is not None else None
                    )
                except (TypeError, ValueError):
                    api_error_code = None
                _raise_weatherapi_error(api_error_code, headers={})
        return payload
    except HTTPError as exc:
        logger.warning("%s request failed with HTTP %d.", provider, exc.code)
        if provider == "WeatherAPI.com":
            try:
                error_payload = json.loads(exc.read())
            except (JSONDecodeError, UnicodeDecodeError, OSError):
                error_payload = {}
            error_data = (
                error_payload.get("error", {})
                if isinstance(error_payload, dict)
                else {}
            )
            api_error_code = error_data.get("code")
            try:
                api_error_code = int(api_error_code) if api_error_code is not None else None
            except (TypeError, ValueError):
                api_error_code = None

            try:
                _raise_weatherapi_error(api_error_code, exc.code, exc.headers)
            except WeatherAPIHTTPException as mapped_error:
                raise mapped_error from exc

        if exc.code == 429:
            status_code = 503
            detail = f"{provider} is temporarily rate-limited. Retry shortly."
            retry_after = _retry_after_seconds(
                exc.headers.get("Retry-After") if exc.headers else None
            )
            headers = {"Retry-After": str(retry_after)} if retry_after else None
        elif 500 <= exc.code < 600:
            status_code = 503
            detail = f"{provider} is temporarily unavailable (HTTP {exc.code})."
            headers = None
        else:
            status_code = 502
            detail = f"{provider} rejected the request (HTTP {exc.code})."
            headers = None
        raise HTTPException(
            status_code=status_code,
            detail=detail,
            headers=headers,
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


def _get_json(url: str, provider: str = "WeatherAPI.com") -> dict | list:
    return _get_json_payload(url, provider)


def _get_weatherapi_json(
    url: str,
    source: str,
    endpoint: str,
    *,
    provider_lock_held: bool = False,
) -> dict | list:
    if not os.getenv("WEATHERAPI_KEY", "").strip():
        logger.error(
            "WeatherAPI request skipped source=%s endpoint=%s reason=missing_key",
            source,
            endpoint,
        )
        raise HTTPException(
            status_code=503,
            detail=(
                "Weather service is not configured. "
                "Enter climate values manually."
            ),
        )

    if provider_lock_held:
        return _request_weatherapi_json(url, source, endpoint)

    with _shared_weather_provider_lock() as acquired:
        if not acquired:
            raise _weather_unavailable(2)

        retry_in, _ = _persistent_cooldown()
        if retry_in > 0:
            logger.info(
                "WeatherAPI request skipped source=%s endpoint=%s cooldown_seconds=%d",
                source,
                endpoint,
                retry_in,
            )
            raise _weather_unavailable(retry_in)

        return _request_weatherapi_json(url, source, endpoint)


def _request_weatherapi_json(
    url: str, source: str, endpoint: str
) -> dict | list:
    with _weather_cache_lock:
        _weather_metrics["provider_requests"] += 1
        _log_weather_counts(f"provider request endpoint={endpoint}", source)
    try:
        payload = _get_json(url, provider="WeatherAPI.com")
        logger.info(
            "WeatherAPI provider success endpoint=%s source=%s",
            endpoint,
            source,
        )
        return payload
    except HTTPException as error:
        upstream_error = _upstream_http_error(error)
        with _weather_cache_lock:
            _weather_metrics["provider_failures"] += 1
            _log_weather_counts(f"provider failure endpoint={endpoint}", source)
        api_error_code = _weatherapi_error_code(error)
        rate_limited = (
            upstream_error is not None and upstream_error.code == 429
        ) or api_error_code == 2012
        quota_exhausted = api_error_code in {2007, 2011}
        if not rate_limited and not quota_exhausted:
            raise

        retry_after = (
            _retry_after_seconds(
                error.headers.get("Retry-After") if error.headers else None
            )
            if rate_limited
            else WEATHER_QUOTA_COOLDOWN_SECONDS
        )
        retry_after, failures = _persist_provider_cooldown(
            retry_after or WEATHER_BACKOFF_BASE_SECONDS
        )
        logger.warning(
            "WeatherAPI provider limit code=%s source=%s "
            "cooldown_seconds=%d consecutive_limits=%d",
            api_error_code or (upstream_error.code if upstream_error else "quota"),
            source,
            retry_after,
            failures,
        )
        if quota_exhausted:
            raise HTTPException(
                status_code=503,
                detail=(
                    "WeatherAPI.com quota is unavailable. "
                    "Enter climate values manually."
                ),
            ) from error
        raise HTTPException(
            status_code=503,
            detail=(
                "WeatherAPI.com is temporarily rate-limited. "
                "Enter climate values manually."
            ),
            headers={"Retry-After": str(retry_after)},
        ) from error


def _weatherapi_url(endpoint: str, **params: str | int) -> str:
    key = os.getenv("WEATHERAPI_KEY", "").strip()
    query = urlencode({"key": key, **params})
    return f"{endpoint}?{query}"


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
    try:
        payload = _get_weatherapi_json(
            _weatherapi_url(WEATHERAPI_SEARCH_URL, q=query),
            source="location_search",
            endpoint="search",
        )
    except HTTPException as geocoding_error:
        try:
            return _search_nominatim(query)
        except HTTPException as fallback_error:
            raise fallback_error from geocoding_error
    if not isinstance(payload, list):
        raise HTTPException(
            status_code=502,
            detail="WeatherAPI.com returned an invalid location-search response.",
        )
    results = []
    for item in payload:
        if not isinstance(item, dict):
            continue
        if str(item.get("country") or "").casefold() != "india":
            continue
        try:
            location_id = int(item["id"])
            latitude = float(item["lat"])
            longitude = float(item["lon"])
        except (KeyError, TypeError, ValueError):
            continue
        if (
            not math.isfinite(latitude)
            or not math.isfinite(longitude)
            or not -90 <= latitude <= 90
            or not -180 <= longitude <= 180
        ):
            continue
        name = item.get("name")
        if not isinstance(name, str) or not name.strip():
            continue
        results.append(
            {
                "id": location_id,
                "name": name,
                "admin1": item.get("region") or None,
                "admin2": item.get("district") or None,
                "country_code": "IN",
                "latitude": latitude,
                "longitude": longitude,
            }
        )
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


def _remember_weather_entry(
    key: tuple[float, float], entry: _WeatherCacheEntry
) -> None:
    with _weather_cache_lock:
        _weather_cache[key] = entry
        _weather_cache.move_to_end(key)
        while len(_weather_cache) > WEATHER_CACHE_MAX_ENTRIES:
            _weather_cache.popitem(last=False)


def _cached_weather_result(
    entry: _WeatherCacheEntry, source: str, cache_status: str
) -> dict:
    with _weather_cache_lock:
        _weather_metrics["cache_hits"] += 1
        _log_weather_counts(f"{cache_status} cache hit", source)
    if cache_status == "stale":
        age_minutes = int(
            max(0.0, time.monotonic() - entry.fetched_monotonic) // 60
        )
        logger.warning(
            "Serving stale weather source=%s age_minutes=%d",
            source,
            age_minutes,
        )
    return _weather_response(entry, cache_status)


def _weather_from_shared_provider(
    key: tuple[float, float], source: str
) -> dict:
    now = time.monotonic()
    with _weather_cache_lock:
        local_stale = _weather_stale_entry(key, now)

    entry = _load_persistent_weather(key, now)
    if entry is not None:
        _remember_weather_entry(key, entry)
        if time.monotonic() - entry.fetched_monotonic < WEATHER_CACHE_TTL_SECONDS:
            return _cached_weather_result(entry, source, "cached")
        local_stale = entry

    retry_in, _ = _persistent_cooldown()
    if retry_in > 0:
        if local_stale is not None:
            return _cached_weather_result(local_stale, source, "stale")
        logger.warning(
            "Weather provider cooldown active source=%s retry_after_seconds=%d",
            source,
            retry_in,
        )
        raise _weather_unavailable(retry_in)

    with _shared_weather_provider_lock() as acquired:
        if not acquired:
            entry = _load_persistent_weather(key, time.monotonic())
            if entry is not None:
                _remember_weather_entry(key, entry)
                age = time.monotonic() - entry.fetched_monotonic
                if age < WEATHER_CACHE_TTL_SECONDS:
                    return _cached_weather_result(entry, source, "cached")
                local_stale = entry
            retry_in, _ = _persistent_cooldown()
            if local_stale is not None:
                return _cached_weather_result(local_stale, source, "stale")
            raise _weather_unavailable(retry_in or 2)

        now = time.monotonic()
        entry = _load_persistent_weather(key, now)
        if entry is not None:
            _remember_weather_entry(key, entry)
            if now - entry.fetched_monotonic < WEATHER_CACHE_TTL_SECONDS:
                return _cached_weather_result(entry, source, "cached")
            local_stale = entry

        retry_in, _ = _persistent_cooldown()
        if retry_in > 0:
            if local_stale is not None:
                return _cached_weather_result(local_stale, source, "stale")
            logger.warning(
                "Weather provider cooldown active source=%s retry_after_seconds=%d",
                source,
                retry_in,
            )
            raise _weather_unavailable(retry_in)

        try:
            data = _fetch_weather(*key, source=source)
        except HTTPException as error:
            upstream_error = _upstream_http_error(error)
            api_error_code = _weatherapi_error_code(error)
            if upstream_error is None and api_error_code is None:
                with _weather_cache_lock:
                    _weather_metrics["provider_failures"] += 1
                    _log_weather_counts(
                        "provider failure endpoint=forecast",
                        source,
                    )
            logger.warning(
                "WeatherAPI provider failure status=%s code=%s source=%s reason=%s",
                error.status_code,
                api_error_code or (
                    upstream_error.code if upstream_error is not None else "unknown"
                ),
                source,
                type(upstream_error).__name__ if upstream_error else "invalid_response",
            )
            if local_stale is not None:
                return _cached_weather_result(local_stale, source, "stale")
            raise

        entry = _WeatherCacheEntry(
            data=data,
            fetched_monotonic=time.monotonic(),
            cached_at=_utc_now(),
        )
        _persist_weather_entry(key, entry)
        _clear_persistent_cooldown()
        _remember_weather_entry(key, entry)
        logger.info("Weather provider success source=%s", source)
        return _weather_response(entry, "live")


def get_weather(
    latitude: float, longitude: float, source: str = "unknown"
) -> dict:
    key = (round(latitude, 2), round(longitude, 2))
    safe_source = "".join(
        character
        for character in source.lower()
        if character.isalnum() or character in "_-"
    )[:48] or "unknown"
    now = time.monotonic()
    owner = False

    with _weather_cache_lock:
        _weather_metrics["requests"] += 1
        entry = _weather_cache.get(key)
        if entry and now - entry.fetched_monotonic < WEATHER_CACHE_TTL_SECONDS:
            _weather_cache.move_to_end(key)
            _weather_metrics["cache_hits"] += 1
            _log_weather_counts("local cache hit", safe_source)
            return _weather_response(entry, "cached")
        future = _weather_inflight.get(key)
        if future is None:
            future = Future()
            _weather_inflight[key] = future
            owner = True
        else:
            _weather_metrics["inflight_waits"] += 1
            _log_weather_counts("waiting for in-flight request", safe_source)

    if not owner:
        try:
            shared_result = future.result(timeout=WEATHER_INFLIGHT_WAIT_SECONDS)
        except FutureTimeoutError as error:
            raise _weather_unavailable(2) from error
        result = dict(shared_result)
        if result.get("cache_status") == "live":
            result["cache_status"] = "cached"
        return result

    try:
        result = _weather_from_shared_provider(key, safe_source)
        future.set_result(result)
        return result
    except Exception as error:
        future.set_exception(error)
        if not isinstance(error, HTTPException):
            logger.error(
                "Unexpected weather request failure source=%s reason=%s",
                safe_source,
                type(error).__name__,
            )
        raise
    finally:
        with _weather_cache_lock:
            if _weather_inflight.get(key) is future:
                _weather_inflight.pop(key, None)


def _fetch_weather(
    latitude: float, longitude: float, source: str = "weather_request"
) -> dict:
    payload = _get_weatherapi_json(
        _weatherapi_url(
            WEATHERAPI_FORECAST_URL,
            q=f"{latitude:.2f},{longitude:.2f}",
            days=3,
            aqi="no",
            alerts="no",
        ),
        source=source,
        endpoint="forecast",
        provider_lock_held=True,
    )
    if not isinstance(payload, dict):
        raise HTTPException(
            status_code=502,
            detail="WeatherAPI.com returned an invalid weather response.",
        )
    location = payload.get("location")
    current = payload.get("current")
    forecast_days = payload.get("forecast", {}).get("forecastday")
    if (
        not isinstance(location, dict)
        or not isinstance(current, dict)
        or not isinstance(forecast_days, list)
        or not forecast_days
    ):
        raise HTTPException(
            status_code=502,
            detail="WeatherAPI.com returned an incomplete weather response.",
        )

    condition = current.get("condition")
    if not isinstance(condition, dict):
        condition = {}
    temperature = _weather_number(current.get("temp_c"))
    humidity = _weather_number(current.get("humidity"))
    if temperature is None or humidity is None:
        raise HTTPException(
            status_code=502,
            detail="WeatherAPI.com returned incomplete current conditions.",
        )

    forecasts = []
    for forecast_day in forecast_days[:3]:
        if not isinstance(forecast_day, dict):
            continue
        try:
            forecast_date = date.fromisoformat(forecast_day["date"])
        except (KeyError, TypeError, ValueError):
            continue
        day = forecast_day.get("day")
        if not isinstance(day, dict):
            continue
        day_condition = day.get("condition")
        if not isinstance(day_condition, dict):
            day_condition = {}
        chance_of_rain = _weather_integer(day.get("daily_chance_of_rain"))
        forecasts.append(
            {
                "forecast_date": forecast_date,
                "min_temperature_c": _weather_number(day.get("mintemp_c")),
                "max_temperature_c": _weather_number(day.get("maxtemp_c")),
                "average_temperature_c": _weather_number(day.get("avgtemp_c")),
                "average_humidity_pct": _weather_number(day.get("avghumidity")),
                "max_wind_speed_kph": _weather_number(day.get("maxwind_kph")),
                "precipitation_sum_mm": _weather_number(day.get("totalprecip_mm")),
                "chance_of_rain_pct": chance_of_rain,
                "condition_text": _weather_text(day_condition.get("text")),
            }
        )
    if not forecasts:
        raise HTTPException(
            status_code=502,
            detail="WeatherAPI.com returned no usable forecast days.",
        )

    location_latitude = _weather_number(location.get("lat"))
    location_longitude = _weather_number(location.get("lon"))
    if location_latitude is None or location_longitude is None:
        raise HTTPException(
            status_code=502,
            detail="WeatherAPI.com returned invalid location coordinates.",
        )
    condition_code = _weather_integer(condition.get("code"))
    wind_kph = _weather_number(current.get("wind_kph"))
    current_precipitation = _weather_number(current.get("precip_mm"))
    cloud_cover = _weather_integer(current.get("cloud"))
    local_time = _weather_text(current.get("last_updated")) or _weather_text(
        location.get("localtime")
    )
    if not local_time:
        raise HTTPException(
            status_code=502,
            detail="WeatherAPI.com did not include a local observation time.",
        )

    return {
        "latitude": location_latitude,
        "longitude": location_longitude,
        "timezone": _weather_text(location.get("tz_id")) or "UTC",
        "current_time": local_time,
        "temperature_2m": temperature,
        "relative_humidity_2m": humidity,
        "weather_code": condition_code,
        "weather_condition": _weather_text(condition.get("text")),
        "wind_speed_10m": wind_kph / 3.6 if wind_kph is not None else None,
        "cloud_cover_pct": cloud_cover,
        "current_rain_mm": current_precipitation,
        "current_precipitation_mm": current_precipitation,
        "daily_precipitation_sum_mm": forecasts[0]["precipitation_sum_mm"],
        "daily_precipitation_date": forecasts[0]["forecast_date"],
        "recent_precipitation_30d_mm": None,
        "source": "WeatherAPI.com",
        "precipitation_note": PRECIPITATION_NOTE,
        "recent_precipitation_note": RECENT_PRECIPITATION_NOTE,
        "forecast": forecasts,
    }


def _weather_number(value: object) -> float | None:
    try:
        number = float(value)
    except (TypeError, ValueError):
        return None
    return number if math.isfinite(number) else None


def _weather_integer(value: object) -> int | None:
    number = _weather_number(value)
    return int(number) if number is not None else None


def _weather_text(value: object) -> str | None:
    return value.strip() if isinstance(value, str) and value.strip() else None
