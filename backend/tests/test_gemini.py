import io
import json
import os
import unittest
from types import SimpleNamespace
from urllib.error import HTTPError
from unittest.mock import patch

from fastapi import HTTPException

from backend.gemini import (
    _call_gemini,
    _call_gemini_payload,
    _extract_output_text,
    extract_report,
    interpret_agent,
    gemini_rate_limiter,
)
from backend.schemas import GeminiAgentRequest


class GeminiExtractionTests(unittest.TestCase):
    def setUp(self):
        gemini_rate_limiter._requests.clear()

    def test_interactions_response_uses_model_output_text_not_thought(self):
        response = {
            "steps": [
                {"type": "thought", "content": [{"type": "text", "text": "internal"}]},
                {
                    "type": "model_output",
                    "content": [{"type": "text", "text": '{"ok": true}'}],
                },
            ]
        }
        self.assertEqual(_extract_output_text(response), '{"ok": true}')

    def test_interactions_response_supports_nested_model_output(self):
        response = {
            "steps": [
                {
                    "type": "model_output",
                    "model_output": {
                        "content": [{"type": "text", "text": '{"ok": true}'}]
                    },
                }
            ]
        }

        self.assertEqual(_extract_output_text(response), '{"ok": true}')

    def test_interactions_outputs_support_nested_content(self):
        response = {
            "outputs": [
                {
                    "type": "text",
                    "content": [{"type": "text", "text": '{"ok": true}'}],
                }
            ]
        }

        self.assertEqual(_extract_output_text(response), '{"ok": true}')

    def test_gemini_calls_use_low_latency_bounded_generation(self):
        response_body = io.BytesIO(
            json.dumps({"output_text": '{"ok": true}'}).encode("utf-8")
        )
        with patch("backend.gemini.urlopen", return_value=response_body) as urlopen_mock:
            _call_gemini("test-key", [], "test prompt", schema={"type": "object"})

        request = urlopen_mock.call_args.args[0]
        request_body = json.loads(request.data)
        self.assertEqual(
            request_body["generation_config"],
            {
                "thinking_level": "low",
                "thinking_summaries": "none",
                "max_output_tokens": 512,
            },
        )

    def test_google_search_requests_disable_storage_and_include_grounding_tool(self):
        response_body = io.BytesIO(
            json.dumps({"output_text": '{"ok": true}'}).encode("utf-8")
        )
        with patch("backend.gemini.urlopen", return_value=response_body) as urlopen_mock:
            _call_gemini_payload(
                "test-key",
                [],
                "research crop suitability",
                schema={"type": "object"},
                tools=[{"type": "google_search"}],
                store=False,
                max_output_tokens=1800,
            )

        request = urlopen_mock.call_args.args[0]
        request_body = json.loads(request.data)
        self.assertEqual(request_body["tools"], [{"type": "google_search"}])
        self.assertFalse(request_body["store"])
        self.assertEqual(request_body["generation_config"]["max_output_tokens"], 1800)
        self.assertEqual(urlopen_mock.call_args.kwargs["timeout"], 45)

    def test_web_search_allows_longer_processing(self):
        response_body = io.BytesIO(
            json.dumps({"output_text": '{"ok": true}'}).encode("utf-8")
        )
        with patch("backend.gemini.urlopen", return_value=response_body) as urlopen_mock:
            _call_gemini(
                "test-key",
                [],
                "test prompt",
                schema={"type": "object"},
                tools=[{"type": "google_search"}],
            )

        self.assertEqual(urlopen_mock.call_args.kwargs["timeout"], 45)

    def test_upstream_rate_limit_returns_retryable_message(self):
        error = HTTPError(
            "https://example.invalid",
            429,
            "rate limited",
            {},
            None,
        )
        with patch("backend.gemini.urlopen", side_effect=error):
            with self.assertRaises(HTTPException) as raised:
                _call_gemini("test-key", [], "test prompt")

        self.assertEqual(raised.exception.status_code, 503)
        self.assertIn("rate-limited", str(raised.exception.detail))
        self.assertIn("API quota", str(raised.exception.detail))

    def test_upstream_forbidden_reports_api_key_access_guidance(self):
        error = HTTPError(
            "https://example.invalid",
            403,
            "forbidden",
            {},
            None,
        )
        with patch("backend.gemini.urlopen", side_effect=error):
            with self.assertRaises(HTTPException) as raised:
                _call_gemini("test-key", [], "test prompt")

        self.assertEqual(raised.exception.status_code, 502)
        self.assertIn("authorization key", raised.exception.detail)
        self.assertIn("restricted to the Generative Language API", raised.exception.detail)
        self.assertNotIn("test-key", raised.exception.detail)

    def test_upstream_unauthorized_reports_api_key_guidance(self):
        error = HTTPError(
            "https://example.invalid",
            401,
            "unauthorized",
            {},
            None,
        )
        with patch("backend.gemini.urlopen", side_effect=error):
            with self.assertRaises(HTTPException) as raised:
                _call_gemini("test-key", [], "test prompt")

        self.assertEqual(raised.exception.status_code, 502)
        self.assertIn("Gemini rejected the configured API key", raised.exception.detail)
        self.assertNotIn("test-key", raised.exception.detail)

    def test_report_missing_climate_values_remain_null(self):
        payload = {
            "output_text": json.dumps({
                "language": "en",
                "values": {
                    "N": 90,
                    "P": 42,
                    "K": 43,
                    "temperature": None,
                    "humidity": None,
                    "ph": 6.5,
                    "rainfall": None,
                },
                "units": {"N": "kg/ha", "P": "kg/ha", "K": "kg/ha", "ph": "pH"},
                "confidence": {"N": 0.9, "P": 0.9, "K": 0.9, "ph": 0.95},
                "warnings": ["Temperature, humidity and rainfall were not visible."],
                "missing_parameters": ["temperature", "humidity", "rainfall"],
            })
        }
        response_body = io.BytesIO(json.dumps(payload).encode("utf-8"))
        with patch.dict(os.environ, {"GEMINI_API_KEY": "test-key"}):
            with patch("backend.gemini.urlopen", return_value=response_body):
                result = extract_report(b"image", "image/jpeg")

        self.assertEqual(result.values.N, 90)
        self.assertEqual(result.values.ph, 6.5)
        self.assertIsNone(result.values.temperature)
        self.assertEqual(
            result.missing_parameters,
            ["temperature", "humidity", "rainfall"],
        )

    def test_report_returns_only_explicit_location_and_supported_season(self):
        report_data = {
            "language": "en",
            "values": {
                "N": 90,
                "P": 42,
                "K": 43,
                "temperature": None,
                "humidity": None,
                "ph": 6.5,
                "rainfall": None,
            },
            "farmer_name": "Ravi Kumar",
            "sample_date": "2026-11-18",
            "village": "Hunsur",
            "city": "Mysuru",
            "state": "Karnataka",
            "district": "Mysuru",
            "location": "Hunsur",
            "season": "Rabi",
            "units": {},
            "confidence": {},
            "warnings": [],
            "missing_parameters": [],
        }

        with patch.dict(os.environ, {"GEMINI_API_KEY": "test-key"}):
            with patch(
                "backend.gemini.urlopen",
                return_value=io.BytesIO(
                    json.dumps({"output_text": json.dumps(report_data)}).encode("utf-8")
                ),
            ):
                result = extract_report(b"image", "image/jpeg")

        self.assertEqual(result.state, "Karnataka")
        self.assertEqual(result.district, "Mysuru")
        self.assertEqual(result.location, "Hunsur")
        self.assertEqual(result.season, "Rabi")
        self.assertEqual(result.farmer_name, "Ravi Kumar")
        self.assertEqual(result.sample_date, "2026-11-18")
        self.assertEqual(result.village, "Hunsur")
        self.assertEqual(result.city, "Mysuru")

        report_data["season"] = "Monsoon"
        with patch.dict(os.environ, {"GEMINI_API_KEY": "test-key"}):
            with patch(
                "backend.gemini.urlopen",
                return_value=io.BytesIO(
                    json.dumps({"output_text": json.dumps(report_data)}).encode("utf-8")
                ),
            ):
                result = extract_report(b"image", "image/jpeg")

        self.assertIsNone(result.season)

    def test_invalid_image_type_is_rejected(self):
        with patch.dict(os.environ, {"GEMINI_API_KEY": "test-key"}):
            with self.assertRaisesRegex(Exception, "JPEG, PNG or WebP"):
                extract_report(b"not-an-image", "text/plain")

    def test_out_of_range_extracted_values_are_marked_unavailable(self):
        payload = {
            "output_text": json.dumps({
                "values": {
                    "N": 999,
                    "P": 42,
                    "K": 43,
                    "temperature": 25,
                    "humidity": 80,
                    "ph": 6.5,
                    "rainfall": 200,
                },
                "warnings": [],
            })
        }
        response_body = io.BytesIO(json.dumps(payload).encode("utf-8"))
        with patch.dict(os.environ, {"GEMINI_API_KEY": "test-key"}):
            with patch("backend.gemini.urlopen", return_value=response_body):
                result = extract_report(b"image", "image/jpeg")
        self.assertIsNone(result.values.N)
        self.assertEqual(result.values.P, 42)

    def test_missing_gemini_key_returns_generic_service_error(self):
        with patch.dict(os.environ, {"GEMINI_API_KEY": ""}):
            with self.assertRaisesRegex(Exception, "temporarily unavailable"):
                extract_report(b"image", "image/jpeg")

    def test_agent_returns_only_authorized_action(self):
        payload = {
            "output_text": json.dumps({
                "language": "en",
                "answer": "Opening Dashboard.",
                "action": "open_dashboard",
                "page": "dashboard",
                "requires_confirmation": False,
            })
        }
        response_body = io.BytesIO(json.dumps(payload).encode("utf-8"))
        request = GeminiAgentRequest(
            message="Open my dashboard",
            conversation_id="fieldwise-agent-test",
            current_page="overview",
            authenticated=True,
        )
        with patch.dict(os.environ, {"GEMINI_API_KEY": "test-key"}):
            with patch("backend.gemini.urlopen", return_value=response_body):
                result = interpret_agent(request)
        self.assertEqual(result.action, "open_dashboard")
        self.assertEqual(result.page, "dashboard")
        self.assertEqual(result.conversation_id, "fieldwise-agent-test")

    def test_agent_passes_current_message_and_history_to_gemini(self):
        request = GeminiAgentRequest(
            message="Humidity is 80",
            history=[
                {"role": "user", "content": "Fill my crop recommendation."},
                {"role": "assistant", "content": "What are the seven values?"},
                {"role": "user", "content": "N 90, P 42, K 43, temperature 25."},
            ],
        )
        response = {
            "language": "en",
            "answer": "Humidity noted.",
            "action": "fill_recommendation_form",
            "requires_confirmation": False,
            "values": {
                "N": 90,
                "P": 42,
                "K": 43,
                "temperature": 25,
                "humidity": 80,
                "ph": 6.5,
                "rainfall": 200,
            },
        }
        with patch.dict(os.environ, {"GEMINI_API_KEY": "test-key"}):
            with patch("backend.gemini._call_gemini", return_value=response) as call:
                interpret_agent(request)
        prompt = call.call_args.args[2]
        self.assertIn("Current user message: Humidity is 80", prompt)
        self.assertIn('"content": "N 90, P 42, K 43, temperature 25."', prompt)

    def test_agent_rejects_unknown_action(self):
        payload = {
            "output_text": json.dumps({
                "language": "en",
                "answer": "No action.",
                "action": "delete_database",
                "requires_confirmation": False,
            })
        }
        response_body = io.BytesIO(json.dumps(payload).encode("utf-8"))
        request = GeminiAgentRequest(message="Delete the database")
        with patch.dict(os.environ, {"GEMINI_API_KEY": "test-key"}):
            with patch("backend.gemini.urlopen", return_value=response_body):
                result = interpret_agent(request)
        self.assertEqual(result.action, "answer_only")


if __name__ == "__main__":
    unittest.main()
