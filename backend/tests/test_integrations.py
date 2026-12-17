import unittest
import os
import time
from concurrent.futures import ThreadPoolExecutor
from datetime import date, datetime, timedelta, timezone
from email.utils import format_datetime
from threading import Event
from urllib.error import HTTPError
from urllib.parse import parse_qs, urlsplit
from unittest.mock import MagicMock, Mock, patch

import numpy as np
from fastapi import HTTPException
from pydantic import ValidationError
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

from backend.database import Base
from backend.schemas import PredictionRequest, WeatherResponse
from backend.main import get_history_record
from backend.models import PredictionHistory, User, WeatherCache, WeatherProviderState
from backend.seasons import detect_season
from backend.services import FEATURES, predict_crop
from backend import weather as weather_module
from backend.weather import (
    _WeatherCacheEntry,
    _cached_search_locations,
    _get_json_payload,
    _get_weatherapi_json,
    _search_nominatim,
    get_weather,
    reverse_geocode,
    search_locations,
)


class WeatherIntegrationTests(unittest.TestCase):
    def setUp(self):
        _cached_search_locations.cache_clear()
        self.weatherapi_key_patch = patch.dict(
            os.environ, {"WEATHERAPI_KEY": "test-key-not-real"}
        )
        self.weatherapi_key_patch.start()
        self.addCleanup(self.weatherapi_key_patch.stop)
        self.weather_test_engine = create_engine(
            "sqlite://",
            connect_args={"check_same_thread": False},
            poolclass=StaticPool,
        )
        Base.metadata.create_all(self.weather_test_engine)
        self.weather_session_factory = sessionmaker(
            bind=self.weather_test_engine,
            autoflush=False,
            autocommit=False,
        )
        self.session_patch = patch.object(
            weather_module, "SessionLocal", self.weather_session_factory
        )
        self.engine_patch = patch.object(
            weather_module, "engine", self.weather_test_engine
        )
        self.session_patch.start()
        self.engine_patch.start()
        self.addCleanup(self.session_patch.stop)
        self.addCleanup(self.engine_patch.stop)
        self.addCleanup(self.weather_test_engine.dispose)
        with weather_module._weather_cache_lock:
            weather_module._weather_cache.clear()
            weather_module._weather_inflight.clear()
            for key in weather_module._weather_metrics:
                weather_module._weather_metrics[key] = 0

    def test_upstream_http_status_is_logged_and_transient_errors_are_retryable(self):
        for upstream_status, expected_status in ((429, 503), (503, 503), (403, 502)):
            with self.subTest(upstream_status=upstream_status):
                error = HTTPError(
                    "https://weather.example/",
                    upstream_status,
                    "upstream failure",
                    {},
                    None,
                )
                with patch("backend.weather.urlopen", side_effect=error):
                    with self.assertLogs("backend.weather", level="WARNING") as logs:
                        with self.assertRaises(HTTPException) as raised:
                            _get_json_payload(
                                "https://weather.example/", "WeatherAPI.com"
                            )

                self.assertEqual(raised.exception.status_code, expected_status)
                self.assertIs(raised.exception.__cause__, error)
                self.assertIn(str(upstream_status), " ".join(logs.output))
                if upstream_status == 429:
                    self.assertIn("rate-limited", raised.exception.detail)
                elif upstream_status == 503:
                    self.assertIn("temporarily unavailable", raised.exception.detail)
                else:
                    self.assertIn("unsuccessful response", raised.exception.detail)

    def test_upstream_rate_limit_http_date_is_converted_to_retry_after_seconds(self):
        retry_at = datetime.now(timezone.utc) + timedelta(seconds=120)
        error = HTTPError(
            "https://weather.example/",
            429,
            "rate limited",
            {"Retry-After": format_datetime(retry_at, usegmt=True)},
            None,
        )

        with patch("backend.weather.urlopen", side_effect=error):
            with self.assertRaises(HTTPException) as raised:
                _get_json_payload("https://weather.example/", "WeatherAPI.com")

        self.assertEqual(raised.exception.status_code, 503)
        self.assertGreaterEqual(int(raised.exception.headers["Retry-After"]), 1)
        self.assertLessEqual(int(raised.exception.headers["Retry-After"]), 120)

    def test_weatherapi_error_body_maps_invalid_key_without_leaking_provider_message(self):
        response = MagicMock()
        response.read.return_value = b'{"error":{"code":2006,"message":"secret detail"}}'
        with patch("backend.weather.urlopen") as urlopen:
            urlopen.return_value.__enter__.return_value = response
            with self.assertRaises(HTTPException) as raised:
                _get_json_payload(
                    "https://api.weatherapi.com/v1/forecast.json?key=fake",
                    "WeatherAPI.com",
                )

        self.assertEqual(raised.exception.status_code, 503)
        self.assertIn("WEATHERAPI_KEY", raised.exception.detail)
        self.assertNotIn("secret detail", raised.exception.detail)

    def test_weatherapi_location_error_is_a_not_found_response(self):
        response = MagicMock()
        response.read.return_value = b'{"error":{"code":1006,"message":"not found"}}'
        with patch("backend.weather.urlopen") as urlopen:
            urlopen.return_value.__enter__.return_value = response
            with self.assertRaises(HTTPException) as raised:
                _get_json_payload(
                    "https://api.weatherapi.com/v1/forecast.json?key=fake",
                    "WeatherAPI.com",
                )

        self.assertEqual(raised.exception.status_code, 404)
        self.assertIn("matching location", raised.exception.detail)

    def test_weatherapi_error_body_maps_tps_limit_and_retry_after(self):
        response = MagicMock()
        response.read.return_value = b'{"error":{"code":2012,"message":"rate limited"}}'
        with patch("backend.weather.urlopen") as urlopen:
            urlopen.return_value.__enter__.return_value = response
            with self.assertRaises(HTTPException) as raised:
                _get_json_payload(
                    "https://api.weatherapi.com/v1/forecast.json?key=fake",
                    "WeatherAPI.com",
                )

        self.assertEqual(raised.exception.status_code, 503)
        self.assertEqual(raised.exception.headers["Retry-After"], "1")
        self.assertNotIn("rate limited", raised.exception.detail)

    def test_weatherapi_tps_limit_is_persisted_and_does_not_repeat_requests(self):
        response = MagicMock()
        response.read.return_value = b'{"error":{"code":2012,"message":"rate limited"}}'
        with patch("backend.weather.urlopen") as urlopen:
            urlopen.return_value.__enter__.return_value = response
            with self.assertRaises(HTTPException) as first:
                _get_weatherapi_json(
                    "https://api.weatherapi.com/v1/forecast.json?key=fake",
                    source="forecast",
                    endpoint="forecast",
                )
            with self.assertRaises(HTTPException) as during_cooldown:
                _get_weatherapi_json(
                    "https://api.weatherapi.com/v1/forecast.json?key=fake",
                    source="dashboard",
                    endpoint="forecast",
                )

        self.assertEqual(first.exception.headers["Retry-After"], "1")
        self.assertGreaterEqual(
            int(during_cooldown.exception.headers["Retry-After"]), 1
        )
        urlopen.assert_called_once()

    def test_weatherapi_quota_error_persists_cooldown(self):
        response = MagicMock()
        response.read.return_value = b'{"error":{"code":2007,"message":"quota"}}'
        with patch("backend.weather.urlopen") as urlopen:
            urlopen.return_value.__enter__.return_value = response
            with self.assertRaises(HTTPException) as raised:
                _get_weatherapi_json(
                    "https://api.weatherapi.com/v1/forecast.json?key=fake",
                    source="forecast",
                    endpoint="forecast",
                )

        self.assertEqual(raised.exception.status_code, 503)
        self.assertIn("quota is unavailable", raised.exception.detail)
        self.assertEqual(
            weather_module._persistent_cooldown()[0],
            weather_module.WEATHER_QUOTA_COOLDOWN_SECONDS,
        )
        urlopen.assert_called_once()

    def test_weatherapi_key_is_sent_only_in_the_server_request(self):
        with patch.dict("os.environ", {"WEATHERAPI_KEY": "test-key-not-real"}):
            url = weather_module._weatherapi_url(
                weather_module.WEATHERAPI_FORECAST_URL, q="12.30,76.60", days=3
            )

        query = parse_qs(urlsplit(url).query)
        self.assertEqual(query["key"], ["test-key-not-real"])
        self.assertEqual(query["q"], ["12.30,76.60"])
        self.assertEqual(query["days"], ["3"])

    @patch("backend.weather.urlopen")
    def test_geocoding_request_uses_configured_application_identity(self, urlopen):
        response = MagicMock()
        response.read.return_value = b"{}"
        urlopen.return_value.__enter__.return_value = response

        with (
            patch("backend.weather.NOMINATIM_USER_AGENT", "Fieldwise/1.0 contact:test@example.com"),
            patch("backend.weather.NOMINATIM_REFERER", "https://fieldwise.example/"),
        ):
            _get_json_payload(
                "https://nominatim.example/reverse", "OpenStreetMap Nominatim"
            )

        request = urlopen.call_args.args[0]
        self.assertEqual(
            request.get_header("User-agent"),
            "Fieldwise/1.0 contact:test@example.com",
        )
        self.assertEqual(
            request.get_header("Referer"),
            "https://fieldwise.example/",
        )

    def test_default_nominatim_identity_uses_production_https_origin(self):
        from backend.weather import NOMINATIM_REFERER, NOMINATIM_USER_AGENT

        self.assertIn("https://fileldwise.vercel.app/", NOMINATIM_USER_AGENT)
        self.assertEqual(NOMINATIM_REFERER, "https://fileldwise.vercel.app/")

    @patch("backend.weather._get_nominatim_payload")
    def test_reverse_geocoding_returns_place_district_and_state(self, get_payload):
        get_payload.return_value = {
            "name": "Vallur",
            "display_name": "Vallur, Prakasam, Andhra Pradesh, India",
            "address": {
                "village": "Vallur",
                "state_district": "Prakasam",
                "state": "Andhra Pradesh",
                "country_code": "in",
            },
        }

        result = reverse_geocode(15.43087, 80.04359)

        self.assertEqual(result["name"], "Vallur")
        self.assertEqual(result["district"], "Prakasam")
        self.assertEqual(result["state"], "Andhra Pradesh")
        self.assertEqual(result["latitude"], 15.43087)
        get_payload.assert_called_once()

    @patch("backend.weather._get_json")
    def test_weatherapi_values_map_current_conditions_and_three_day_forecast(
        self, get_json
    ):
        get_json.return_value = {
            "location": {
                "lat": 12.3,
                "lon": 76.6,
                "tz_id": "Asia/Kolkata",
                "localtime": "2026-12-10 09:00",
            },
            "current": {
                "last_updated": "2026-12-10 08:45",
                "temp_c": 25.0,
                "humidity": 70,
                "condition": {"text": "Partly cloudy", "code": 1003},
                "wind_kph": 45.0,
                "precip_mm": 0.4,
                "cloud": 25,
            },
            "forecast": {
                "forecastday": [
                    {
                        "date": (date(2026, 12, 10) + timedelta(days=offset)).isoformat(),
                        "day": {
                            "mintemp_c": 20.0 + offset,
                            "maxtemp_c": 30.0 + offset,
                            "avgtemp_c": 25.0 + offset,
                            "avghumidity": 70,
                            "maxwind_kph": 35.0,
                            "totalprecip_mm": 4.2 + offset,
                            "daily_chance_of_rain": 65,
                            "condition": {"text": "Light rain"},
                        },
                    }
                    for offset in range(3)
                ]
            },
        }

        result = get_weather(12.3, 76.6)

        self.assertEqual(result["temperature_2m"], 25.0)
        self.assertEqual(result["cache_status"], "live")
        self.assertIsNotNone(result["cached_at"])
        self.assertEqual(result["relative_humidity_2m"], 70)
        self.assertEqual(result["weather_code"], 1003)
        self.assertEqual(result["weather_condition"], "Partly cloudy")
        self.assertEqual(result["wind_speed_10m"], 12.5)
        self.assertEqual(result["cloud_cover_pct"], 25)
        self.assertEqual(result["current_rain_mm"], 0.4)
        self.assertEqual(result["current_precipitation_mm"], 0.4)
        self.assertEqual(result["daily_precipitation_sum_mm"], 4.2)
        self.assertEqual(result["daily_precipitation_date"], date(2026, 12, 10))
        self.assertEqual(result["source"], "WeatherAPI.com")
        self.assertEqual(len(result["forecast"]), 3)
        self.assertEqual(result["forecast"][0]["condition_text"], "Light rain")
        self.assertIsNone(result["recent_precipitation_30d_mm"])
        self.assertIn("not used for the recommendation", result["precipitation_note"])
        self.assertNotIn("rainfall", result)
        validated = WeatherResponse(**result)
        self.assertEqual(validated.forecast[0].precipitation_sum_mm, 4.2)

    @patch("backend.weather._get_json")
    def test_incomplete_rainfall_history_is_not_used_as_a_30_day_total(self, get_json):
        get_json.return_value = {
            "location": {"lat": 12.3, "lon": 76.6, "localtime": "2026-12-10 09:00"},
            "current": {
                "temp_c": 25.0,
                "humidity": 70,
                "condition": {"text": "Sunny", "code": 1000},
            },
            "forecast": {
                "forecastday": [{
                    "date": "2026-12-10",
                    "day": {"totalprecip_mm": 4.2},
                }]
            },
        }

        result = get_weather(12.3, 76.6)

        self.assertEqual(result["daily_precipitation_sum_mm"], 4.2)
        self.assertIsNone(result["recent_precipitation_30d_mm"])

    @patch("backend.weather._get_weatherapi_json")
    def test_manual_location_results_are_limited_to_india(self, get_json):
        get_json.return_value = [
                {
                    "id": 1,
                    "name": "Mysuru",
                    "country": "India",
                    "lat": 12.3,
                    "lon": 76.6,
                    "region": "Karnataka",
                    "district": "Mysuru",
                },
                {
                    "id": 2,
                    "name": "Mysore",
                    "country": "United States",
                    "lat": 43.0,
                    "lon": -90.0,
                },
            ]

        results = search_locations("Mysuru")

        self.assertEqual(len(results), 1)
        self.assertEqual(results[0]["country_code"], "IN")

    def test_location_search_prefers_weatherapi_and_caches_results(self):
        get_json = Mock(
            return_value=[
                    {
                        "id": 1262321,
                        "name": "Mysuru",
                        "country": "India",
                        "lat": 12.29791,
                        "lon": 76.63925,
                        "region": "Karnataka",
                        "district": "Mysuru",
                    }
                ]
        )
        with patch("backend.weather._get_weatherapi_json", get_json), patch(
            "backend.weather._get_nominatim_payload"
        ) as nominatim:
            first = search_locations("Mysuru, Karnataka")
            second = search_locations("Mysuru, Karnataka")

        self.assertEqual(first, second)
        get_json.assert_called_once()
        nominatim.assert_not_called()

    def test_location_search_falls_back_to_nominatim(self):
        with patch("backend.weather._get_weatherapi_json", return_value=[]), patch(
            "backend.weather._get_nominatim_payload",
            return_value=[
                {
                    "place_id": 123,
                    "name": "Mysuru",
                    "lat": "12.29791",
                    "lon": "76.63925",
                    "address": {
                        "city": "Mysuru",
                        "state": "Karnataka",
                        "country_code": "in",
                    },
                }
            ],
        ) as nominatim:
            result = search_locations("Mysuru, Karnataka")

        self.assertEqual(result[0]["name"], "Mysuru")
        nominatim.assert_called_once()

    def test_weather_results_are_cached_by_nearby_coordinates(self):
        with (
            patch(
                "backend.weather._fetch_weather",
                return_value={"source": "WeatherAPI.com", "temperature_2m": 24.0},
            ) as fetch_weather,
        ):
            first = get_weather(12.345, 76.678)
            second = get_weather(12.346, 76.679)

        self.assertEqual(first["source"], second["source"])
        self.assertEqual(first["temperature_2m"], second["temperature_2m"])
        self.assertEqual(first["cache_status"], "live")
        self.assertEqual(second["cache_status"], "cached")
        self.assertEqual(first["cached_at"], second["cached_at"])
        fetch_weather.assert_called_once_with(12.35, 76.68, source="unknown")

    @patch("backend.weather._get_nominatim_payload")
    def test_nominatim_search_resolves_village_district_and_state(self, get_payload):
        get_payload.return_value = [
            {
                "place_id": 123,
                "name": "Hyderabad",
                "lat": "17.2999850",
                "lon": "78.4434738",
                "address": {
                    "village": "Hyderabad",
                    "state_district": "Ranga Reddy",
                    "state": "Telangana",
                    "country_code": "in",
                },
            }
        ]

        results = _search_nominatim("Hyderabad, Ranga Reddy, Telangana")

        self.assertEqual(len(results), 1)
        self.assertEqual(results[0]["name"], "Hyderabad")
        self.assertEqual(results[0]["admin2"], "Ranga Reddy")
        self.assertEqual(results[0]["admin1"], "Telangana")
        self.assertAlmostEqual(results[0]["latitude"], 17.299985)
        self.assertAlmostEqual(results[0]["longitude"], 78.4434738)

    @patch("backend.weather._get_nominatim_payload")
    def test_nominatim_keeps_poi_names_distinct_from_parent_city(self, get_payload):
        get_payload.return_value = [
            {
                "place_id": 123,
                "name": "Hyderabad",
                "lat": "17.2999850",
                "lon": "78.4434738",
                "address": {
                    "city": "Hyderabad",
                    "state_district": "Ranga Reddy",
                    "state": "Telangana",
                    "country_code": "in",
                },
            },
            {
                "place_id": 124,
                "name": "University of Hyderabad",
                "lat": "17.4530357",
                "lon": "78.3270312",
                "address": {
                    "city": "Hyderabad",
                    "state_district": "Ranga Reddy",
                    "state": "Telangana",
                    "country_code": "in",
                },
            },
            {
                "place_id": 125,
                "name": "Quarry Trek",
                "lat": "17.4394751",
                "lon": "78.3219615",
                "address": {
                    "city": "Hyderabad",
                    "state_district": "Ranga Reddy",
                    "state": "Telangana",
                    "country_code": "in",
                },
            },
        ]

        results = _search_nominatim("Hyderabad, Ranga Reddy, Telangana")

        self.assertEqual(
            [result["name"] for result in results],
            ["Hyderabad", "University of Hyderabad", "Quarry Trek"],
        )

    @patch("backend.weather._get_json")
    def test_incomplete_weatherapi_current_conditions_are_reported(self, get_json):
        get_json.return_value = {
            "location": {"lat": 12.3, "lon": 76.6, "localtime": "2026-12-10 09:00"},
            "current": {
                "humidity": 70,
                "condition": {"text": "Sunny", "code": 1000},
            },
            "forecast": {
                "forecastday": [{
                    "date": "2026-12-10",
                    "day": {"totalprecip_mm": 1.0},
                }]
            },
        }

        with self.assertRaises(HTTPException) as raised:
            get_weather(12.3, 76.6)

        self.assertEqual(raised.exception.status_code, 502)
        self.assertIn("incomplete", raised.exception.detail)

    @patch("backend.weather._fetch_weather")
    def test_weather_cache_reuses_results_for_thirty_minutes(self, fetch_weather):
        fetch_weather.return_value = {"source": "WeatherAPI.com", "temperature_2m": 21.0}

        with patch("backend.weather.time.monotonic", return_value=100.0):
            first = get_weather(12.345, 76.654)
            second = get_weather(12.346, 76.653)

        fetch_weather.assert_called_once_with(12.35, 76.65, source="unknown")
        self.assertEqual(first["cache_status"], "live")
        self.assertEqual(second["cache_status"], "cached")
        self.assertEqual(second["temperature_2m"], 21.0)
        self.assertEqual(weather_module.WEATHER_CACHE_TTL_SECONDS, 30 * 60)

    @patch("backend.weather._fetch_weather")
    def test_shared_database_cache_survives_local_cache_clear(self, fetch_weather):
        fetch_weather.return_value = {"source": "WeatherAPI.com", "temperature_2m": 19.0}

        first = get_weather(10.2, 77.3)
        with weather_module._weather_cache_lock:
            weather_module._weather_cache.clear()
        second = get_weather(10.2, 77.3)

        fetch_weather.assert_called_once_with(10.2, 77.3, source="unknown")
        self.assertEqual(first["cache_status"], "live")
        self.assertEqual(second["cache_status"], "cached")
        self.assertEqual(second["temperature_2m"], 19.0)

    def test_stale_weather_is_served_during_rate_limit_and_honors_retry_after(self):
        key = (12.3, 76.6)
        old_entry = _WeatherCacheEntry(
            data={"source": "WeatherAPI.com", "temperature_2m": 18.0},
            fetched_monotonic=time.monotonic() - weather_module.WEATHER_CACHE_TTL_SECONDS - 60,
            cached_at=datetime.now(timezone.utc) - timedelta(minutes=21),
        )
        with weather_module._weather_cache_lock:
            weather_module._weather_cache[key] = old_entry

        upstream_error = HTTPError(
            "https://weather.example/",
            429,
            "rate limited",
            {"Retry-After": "120"},
            None,
        )

        def rate_limited_fetch(*args, **kwargs):
            self.assertEqual(args, key)
            self.assertEqual(kwargs, {"source": "unknown"})
            weather_module._persist_provider_cooldown(120)
            try:
                raise upstream_error
            except HTTPError as cause:
                raise HTTPException(
                    status_code=503,
                    detail="WeatherAPI.com is temporarily rate-limited.",
                    headers={"Retry-After": "120"},
                ) from cause

        with patch("backend.weather._fetch_weather", side_effect=rate_limited_fetch) as fetch:
            result = get_weather(*key)
            cached_during_backoff = get_weather(*key)

        self.assertEqual(result["cache_status"], "stale")
        self.assertEqual(cached_during_backoff["cache_status"], "stale")
        self.assertEqual(result["temperature_2m"], 18.0)
        fetch.assert_called_once_with(*key, source="unknown")
        self.assertEqual(weather_module._persistent_cooldown()[0], 120)

    def test_persistent_rate_limit_cooldown_survives_local_cache_clear(self):
        upstream_error = HTTPError(
            "https://weather.example/",
            429,
            "rate limited",
            {"Retry-After": "70035"},
            None,
        )

        def rate_limited_fetch(*args, **kwargs):
            self.assertEqual(args, (12.3, 76.6))
            self.assertEqual(kwargs, {"source": "weather_widget"})
            weather_module._persist_provider_cooldown(70035)
            try:
                raise upstream_error
            except HTTPError as cause:
                raise HTTPException(
                    status_code=503,
                    detail=(
                        "WeatherAPI.com is temporarily rate-limited. "
                        "Enter climate values manually."
                    ),
                    headers={"Retry-After": "70035"},
                ) from cause

        with self.assertLogs("backend.weather", level="INFO") as logs:
            with patch("backend.weather._fetch_weather", side_effect=rate_limited_fetch) as fetch:
                with self.assertRaises(HTTPException) as first:
                    get_weather(12.3, 76.6, source="weather_widget")
                with weather_module._weather_cache_lock:
                    weather_module._weather_cache.clear()
                with self.assertRaises(HTTPException) as second:
                    get_weather(12.3, 76.6, source="dashboard")

        self.assertEqual(first.exception.headers["Retry-After"], "70035")
        self.assertIn("Enter climate values manually", first.exception.detail)
        self.assertNotIn("70035 seconds", first.exception.detail)
        self.assertGreaterEqual(int(second.exception.headers["Retry-After"]), 1)
        self.assertLessEqual(int(second.exception.headers["Retry-After"]), 70035)
        self.assertIn("Enter climate values manually", second.exception.detail)
        fetch.assert_called_once_with(12.3, 76.6, source="weather_widget")
        self.assertIn("source=weather_widget", " ".join(logs.output))
        self.assertIn("source=dashboard", " ".join(logs.output))

    def test_location_search_uses_nominatim_during_provider_cooldown(self):
        weather_module._persist_provider_cooldown(70035)
        fallback_results = [{"name": "Mysuru", "latitude": 12.3, "longitude": 76.6}]

        with patch("backend.weather._request_weatherapi_json") as weatherapi, patch(
            "backend.weather._search_nominatim",
            return_value=fallback_results,
        ) as nominatim:
            results = search_locations("Mysuru, Karnataka")

        self.assertEqual(results, fallback_results)
        weatherapi.assert_not_called()
        nominatim.assert_called_once_with("Mysuru, Karnataka")

    def test_mysql_provider_lock_uses_a_database_advisory_lock(self):
        connection = MagicMock()
        connection.execute.return_value.scalar_one_or_none.return_value = 1
        mysql_engine = MagicMock()
        mysql_engine.dialect.name = "mysql"
        mysql_engine.connect.return_value = connection

        with patch.object(weather_module, "engine", mysql_engine):
            with weather_module._shared_weather_provider_lock() as acquired:
                self.assertTrue(acquired)

        statements = [str(call.args[0]) for call in connection.execute.call_args_list]
        self.assertIn("SELECT GET_LOCK(:lock_name, :wait_seconds)", statements[0])
        self.assertIn("SELECT RELEASE_LOCK(:lock_name)", statements[1])
        connection.close.assert_called_once()

    def test_requests_during_rate_limit_use_bounded_exponential_cooldown(self):
        upstream_error = HTTPError(
            "https://weather.example/", 429, "rate limited", {}, None
        )

        def rate_limited_fetch(*args, **kwargs):
            self.assertEqual(args, (12.3, 76.6))
            self.assertEqual(kwargs, {"source": "unknown"})
            retry_after, _ = weather_module._persist_provider_cooldown(None)
            try:
                raise upstream_error
            except HTTPError as cause:
                raise HTTPException(
                    status_code=503,
                    detail=(
                        "WeatherAPI.com is temporarily rate-limited. "
                        "Enter climate values manually."
                    ),
                    headers={"Retry-After": str(retry_after)},
                ) from cause

        with patch("backend.weather._fetch_weather", side_effect=rate_limited_fetch) as fetch:
            with self.assertRaises(HTTPException) as first:
                get_weather(12.3, 76.6)
            with weather_module.SessionLocal() as session:
                state = session.get(WeatherProviderState, weather_module.WEATHER_PROVIDER_NAME)
                state.cooldown_until = datetime.now(timezone.utc).replace(
                    tzinfo=None
                ) - timedelta(seconds=1)
                session.commit()
            with self.assertRaises(HTTPException) as second:
                get_weather(12.3, 76.6)
            with self.assertRaises(HTTPException) as third:
                get_weather(12.3, 76.6)

        self.assertEqual(first.exception.headers["Retry-After"], "60")
        self.assertEqual(second.exception.headers["Retry-After"], "120")
        self.assertEqual(third.exception.headers["Retry-After"], "120")
        self.assertEqual(fetch.call_count, 2)

    def test_simultaneous_same_location_requests_share_provider_call(self):
        provider_started = Event()
        release_provider = Event()

        def slow_fetch(*args, **kwargs):
            self.assertEqual(args, (12.3, 76.6))
            self.assertEqual(kwargs, {"source": "unknown"})
            provider_started.set()
            self.assertTrue(release_provider.wait(timeout=3))
            return {"source": "WeatherAPI.com", "temperature_2m": 22.0}

        with patch("backend.weather._fetch_weather", side_effect=slow_fetch) as fetch:
            with ThreadPoolExecutor(max_workers=2) as executor:
                first = executor.submit(get_weather, 12.3, 76.6)
                self.assertTrue(provider_started.wait(timeout=3))
                second = executor.submit(get_weather, 12.3, 76.6)
                deadline = time.time() + 3
                while (
                    weather_module._weather_metrics["inflight_waits"] == 0
                    and time.time() < deadline
                ):
                    time.sleep(0.01)
                release_provider.set()
                first_result = first.result(timeout=3)
                second_result = second.result(timeout=3)

        fetch.assert_called_once_with(12.3, 76.6, source="unknown")
        self.assertEqual(first_result["cache_status"], "live")
        self.assertEqual(second_result["cache_status"], "cached")


class SeasonCalendarTests(unittest.TestCase):
    def test_same_date_can_detect_different_regional_seasons(self):
        as_of = date(2026, 5, 15)

        self.assertEqual(detect_season("Assam", as_of)["detected_season"], "Kharif")
        self.assertEqual(detect_season("Kerala", as_of)["detected_season"], "Zaid")

    def test_unconfigured_region_does_not_guess_a_season(self):
        result = detect_season("Unknown state", date(2026, 8, 1))

        self.assertIsNone(result["detected_season"])
        self.assertIsNone(result["region"])


class ModelInputTests(unittest.TestCase):
    def test_prediction_preserves_the_existing_feature_order(self):
        observed_columns = []

        class FakeModel:
            classes_ = ["maize", "rice"]

            def predict(self, row):
                observed_columns.append(list(row.columns))
                return ["rice"]

            def predict_proba(self, row):
                observed_columns.append(list(row.columns))
                return np.array([[0.2, 0.8]])

        values = {
            "N": 90,
            "P": 42,
            "K": 43,
            "temperature": 20.8,
            "humidity": 82,
            "ph": 6.5,
            "rainfall": 202.9,
        }
        with patch("backend.services.get_model", return_value=FakeModel()):
            crop = predict_crop(values)

        self.assertEqual(
            FEATURES,
            ["N", "P", "K", "temperature", "humidity", "ph", "rainfall"],
        )
        self.assertEqual(observed_columns, [FEATURES, FEATURES])
        self.assertEqual((crop.crop, crop.confidence), ("rice", 0.8))
        self.assertAlmostEqual(crop.margin, 0.6)

    def test_prediction_failure_does_not_return_internal_error_details(self):
        class FakeModel:
            def predict(self, row):
                raise ValueError("private model path")

        values = {
            "N": 90,
            "P": 42,
            "K": 43,
            "temperature": 20.8,
            "humidity": 82,
            "ph": 6.5,
            "rainfall": 202.9,
        }
        with patch("backend.services.get_model", return_value=FakeModel()):
            with self.assertLogs("backend.services", level="ERROR"):
                with self.assertRaises(HTTPException) as raised:
                    predict_crop(values)

        self.assertEqual(raised.exception.status_code, 500)
        self.assertNotIn("private model path", raised.exception.detail)

    def test_coordinates_must_be_provided_as_a_pair(self):
        with self.assertRaises(ValidationError):
            PredictionRequest(
                N=90,
                P=42,
                K=43,
                temperature=20.8,
                humidity=82,
                ph=6.5,
                rainfall=202.9,
                latitude=12.3,
            )


class PredictionHistoryEndpointTests(unittest.TestCase):
    def test_record_lookup_returns_the_requested_database_record(self):
        record = PredictionHistory(id=42, user_id=7, recommended_crop="mango")
        user = User(id=7, email="farmer@example.com")
        db = Mock()
        db.scalar.return_value = record

        result = get_history_record(record_id=42, db=db, current_user=user)

        db.scalar.assert_called_once()
        self.assertIs(result, record)

    def test_missing_record_returns_not_found(self):
        user = User(id=7, email="farmer@example.com")
        db = Mock()
        db.scalar.return_value = None

        with self.assertRaises(HTTPException) as raised:
            get_history_record(record_id=404, db=db, current_user=user)

        self.assertEqual(raised.exception.status_code, 404)
        self.assertEqual(raised.exception.detail, "Prediction record not found.")


if __name__ == "__main__":
    unittest.main()
