import unittest
from datetime import datetime
from types import SimpleNamespace
from unittest.mock import Mock, patch

from backend.main import app, create_prediction
from backend.schemas import PredictionRequest
from backend.services import CropPrediction


class PredictionModelOnlyTests(unittest.TestCase):
    def setUp(self):
        self.payload = PredictionRequest(
            N=90,
            P=42,
            K=43,
            temperature=25,
            humidity=80,
            ph=6.5,
            rainfall=200,
        )
        self.db = Mock()
        self.db.refresh.side_effect = self._refresh_record
        self.user = SimpleNamespace(id=12)

    @staticmethod
    def _refresh_record(record):
        record.id = 42
        record.predicted_at = datetime(2026, 12, 12, 12, 0)

    def _run_prediction(self, payload, prediction):
        with patch(
            "backend.main.predict_crop",
            return_value=prediction,
        ), patch(
            "backend.main.gemini_rate_limiter.allow",
        ) as gemini_limiter:
            response = create_prediction(
                payload=payload,
                db=self.db,
                current_user=self.user,
            )

        self.db.add.assert_called_once()
        self.db.commit.assert_called_once()
        gemini_limiter.assert_not_called()
        return response

    def test_only_crop_discovery_route_is_removed(self):
        routes = {route.path for route in app.routes}

        self.assertIn("/api/predictions", routes)
        self.assertNotIn("/api/predictions/{record_id}/crop-discovery", routes)
        self.assertIn("/api/gemini/report", routes)
        self.assertIn("/api/gemini/agent", routes)

    def test_high_confidence_prediction_is_saved(self):
        response = self._run_prediction(
            self.payload,
            CropPrediction("rice", 0.985, 0.97),
        )
        self.assertEqual(response.recommended_crop, "rice")
        self.assertEqual(response.confidence, 0.985)
        self.assertEqual(response.recommendation_source, "ml")
        self.assertIsNone(response.recommendation_note)

    def test_low_confidence_prediction_is_returned_without_gemini(self):
        response = self._run_prediction(
            self.payload,
            CropPrediction("rice", 0.5697, 0.1463),
        )
        self.assertEqual(response.recommended_crop, "rice")
        self.assertEqual(response.confidence, 0.5697)

    def test_out_of_distribution_prediction_is_returned_without_gemini(self):
        payload = PredictionRequest(
            N=155,
            P=160,
            K=225,
            temperature=44,
            humidity=12,
            ph=10.1,
            rainfall=12,
        )
        response = self._run_prediction(
            payload,
            CropPrediction("grapes", 0.3343, 0.0743),
        )
        self.assertEqual(response.recommended_crop, "grapes")
        self.assertEqual(response.confidence, 0.3343)


if __name__ == "__main__":
    unittest.main()
