import json
import unittest
from datetime import datetime
from types import SimpleNamespace
from unittest.mock import Mock, patch

from fastapi import HTTPException

from backend.crop_discovery import discover_crops
from backend.main import discover_prediction_crops
from backend.models import User


class CropDiscoveryTests(unittest.TestCase):
    def setUp(self):
        self.record = SimpleNamespace(
            recommended_crop="rice",
            nitrogen=90,
            phosphorus=42,
            potassium=43,
            ph=6.5,
            temperature=25,
            humidity=70,
            rainfall=180,
            location_name="Hyderabad",
            district="Ranga Reddy",
            state="Telangana",
            season="Kharif",
            weather_temperature_2m=26,
            weather_relative_humidity=68,
            weather_daily_precipitation_mm=2.4,
            weather_daily_precipitation_date=None,
            weather_source="Open-Meteo",
            predicted_at=datetime(2026, 12, 12, 14, 30),
        )
        self.source_url = "https://agriculture.example.org/millets"
        self.output = {
            "status": "grounded",
            "note": "The field may suit a locally supported millet option.",
            "recommendations": [
                self._recommendation("Rice", [self.source_url]),
                self._recommendation("Pearl millet", [self.source_url]),
                self._recommendation("Sorghum", ["https://unverified.example.org"]),
            ],
        }
        self.payload = {
            "steps": [
                {"type": "google_search_call", "arguments": {"queries": ["millet"]}},
                {
                    "type": "model_output",
                    "content": [
                        {
                            "type": "text",
                            "text": json.dumps(self.output),
                            "annotations": [
                                {
                                    "type": "url_citation",
                                    "title": "Agricultural extension",
                                    "url": self.source_url,
                                }
                            ],
                        }
                    ],
                },
            ]
        }

    def _recommendation(self, crop_name, source_urls):
        return {
            "crop_name": crop_name,
            "reason": "The cited regional guidance discusses its local cultivation.",
            "soil_compatibility": "The available soil values need local interpretation.",
            "weather_compatibility": "Compare the supplied climate values with local guidance.",
            "suitable_season": "Check the local planting calendar.",
            "soil_requirements": "Confirm crop-specific soil requirements locally.",
            "water_requirements": "Water needs vary with location and crop stage.",
            "regional_suitability": "Regional conditions require local confirmation.",
            "advantages": ["Alternative to compare"],
            "limitations": ["Yield is not predicted"],
            "source_urls": source_urls,
        }

    def _patch_discovery(self, payload):
        return (
            patch("backend.crop_discovery._validate_api_key", return_value="test-key"),
            patch(
                "backend.crop_discovery.get_model",
                return_value=SimpleNamespace(classes_=["rice", "maize", "chickpea"]),
            ),
            patch("backend.crop_discovery._call_gemini_payload", return_value=payload),
        )

    def test_only_cited_crops_outside_the_trained_classes_are_returned(self):
        api_key_patch, model_patch, gemini_patch = self._patch_discovery(self.payload)
        with api_key_patch, model_patch, gemini_patch as call:
            result = discover_crops(self.record)

        self.assertEqual(result.status, "grounded")
        self.assertEqual([item.crop_name for item in result.recommendations], ["Pearl millet"])
        self.assertEqual(result.recommendations[0].sources[0].url, self.source_url)
        self.assertEqual(result.sources[0].title, "Agricultural extension")
        self.assertEqual(call.call_args.kwargs["tools"], [{"type": "google_search"}])
        self.assertFalse(call.call_args.kwargs["store"])
        self.assertIn("model_rainfall_mm", call.call_args.args[2])
        self.assertIn("daily_precipitation_forecast_mm", call.call_args.args[2])
        self.assertIn("not as live weather for today", call.call_args.args[2])

    def test_missing_grounding_sources_fails_without_showing_ai_suggestions(self):
        payload = {"steps": [{"type": "model_output", "content": []}]}
        api_key_patch, model_patch, gemini_patch = self._patch_discovery(payload)
        with api_key_patch, model_patch, gemini_patch:
            with self.assertRaises(HTTPException) as raised:
                discover_crops(self.record)

        self.assertEqual(raised.exception.status_code, 502)
        self.assertIn("could not be verified", raised.exception.detail)

    def test_missing_trained_class_list_fails_closed(self):
        with patch("backend.crop_discovery._validate_api_key", return_value="test-key"):
            with patch("backend.crop_discovery.get_model", return_value=SimpleNamespace()):
                with patch("backend.crop_discovery._call_gemini_payload") as gemini_mock:
                    with self.assertRaises(HTTPException) as raised:
                        discover_crops(self.record)

        self.assertEqual(raised.exception.status_code, 503)
        self.assertNotIn("trained", raised.exception.detail.lower())
        gemini_mock.assert_not_called()

    def test_insufficient_evidence_returns_no_recommendations(self):
        self.output["status"] = "insufficient"
        self.output["recommendations"] = []
        self.payload["steps"][1]["content"][0]["text"] = json.dumps(self.output)
        api_key_patch, model_patch, gemini_patch = self._patch_discovery(self.payload)
        with api_key_patch, model_patch, gemini_patch:
            result = discover_crops(self.record)

        self.assertEqual(result.status, "insufficient")
        self.assertEqual(result.recommendations, [])

    def test_prediction_discovery_does_not_read_another_users_record(self):
        user = User(id=7, email="farmer@example.com")
        db = Mock()
        db.scalar.return_value = None
        request = SimpleNamespace(client=SimpleNamespace(host="127.0.0.1"))

        with patch("backend.main.gemini_rate_limiter.allow", return_value=True):
            with patch("backend.main.discover_crops") as discover_mock:
                with self.assertRaises(HTTPException) as raised:
                    discover_prediction_crops(
                        record_id=42,
                        request=request,
                        db=db,
                        current_user=user,
                    )

        self.assertEqual(raised.exception.status_code, 404)
        query = str(db.scalar.call_args.args[0])
        self.assertIn("prediction_history.user_id", query)
        discover_mock.assert_not_called()


if __name__ == "__main__":
    unittest.main()
