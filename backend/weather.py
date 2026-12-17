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
WEATHER_CACHE_TTL_SECONDS = 30 * 60
WEATHER_STALE_MAX_AGE_SECONDS = 6 * 60 * 60
WEATHER_BACKOFF_BASE_SECONDS = 60
WEATHER_BACKOFF_MAX_SECONDS = 30 * 60
WEATHER_CACHE_MAX_ENTRIES = 512
WEATHER_INFLIGHT_WAIT_SECONDS = 20
WEATHER_PROVIDER_LOCK_WAIT_SECONDS = 15
WEATHER_PROVIDER_LOCK_NAME = "fieldwise_open_meteo_weather"
WEATHER_PROVIDER_NAME = "open-meteo"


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
    return f"{key[0]:.2f},{key[1]:.2f}"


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
        detail="Weather is temporarily unavailable from Open-Meteo. Enter climate values manually.",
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


def _get_json(url: str, provider: str = "Open-Meteo") -> dict:
    payload = _get_json_payload(url, provider)
    if not isinstance(payload, dict):
        raise HTTPException(
            status_code=502,
            detail="Location or weather information is temporarily unavailable.",
        )
    return payload


def _get_open_meteo_json(url: str, source: str) -> dict:
    with _shared_weather_provider_lock() as acquired:
        if not acquired:
            raise _weather_unavailable(2)

        retry_in, _ = _persistent_cooldown()
        if retry_in > 0:
            logger.info(
                "Open-Meteo request skipped source=%s cooldown_seconds=%d",
                source,
                retry_in,
            )
            raise _weather_unavailable(retry_in)

        with _weather_cache_lock:
            _weather_metrics["provider_requests"] += 1
            _log_weather_counts("provider request endpoint=geocoding", source)
        try:
            payload = _get_json(url)
            logger.info("Open-Meteo provider success endpoint=geocoding source=%s", source)
            return payload
        except HTTPException as error:
            upstream_error = _upstream_http_error(error)
            with _weather_cache_lock:
                _weather_metrics["provider_failures"] += 1
                _log_weather_counts("provider failure endpoint=geocoding", source)
            if upstream_error is None or upstream_error.code != 429:
                raise

            retry_after = _retry_after_seconds(
                error.headers.get("Retry-After") if error.headers else None
            )
            retry_after, failures = _persist_provider_cooldown(retry_after)
            logger.warning(
                "Open-Meteo rate limit status=429 source=%s "
                "retry_after_seconds=%d consecutive_429s=%d",
                source,
                retry_after,
                failures,
            )
            raise _weather_unavailable(retry_after) from error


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
        payload = _get_open_meteo_json(
            f"{GEOCODING_URL}?{params}",
            source="location_search",
        )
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

        with _weather_cache_lock:
            _weather_metrics["provider_requests"] += 1
            _log_weather_counts("provider request endpoint=forecast", source)
        try:
            data = _fetch_weather(*key)
        except HTTPException as error:
            upstream_error = _upstream_http_error(error)
            with _weather_cache_lock:
                _weather_metrics["provider_failures"] += 1
                _log_weather_counts("provider failure endpoint=forecast", source)
            if upstream_error is not None and upstream_error.code == 429:
                retry_after = _retry_after_seconds(
                    error.headers.get("Retry-After") if error.headers else None
                )
                retry_after, failures = _persist_provider_cooldown(retry_after)
                logger.warning(
                    "Open-Meteo rate limit status=429 source=%s "
                    "retry_after_seconds=%d consecutive_429s=%d",
                    source,
                    retry_after,
                    failures,
                )
                if local_stale is not None:
                    return _cached_weather_result(local_stale, source, "stale")
                raise _weather_unavailable(retry_after) from error

            logger.warning(
                "Weather provider failure status=%s source=%s reason=%s",
                error.status_code,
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
