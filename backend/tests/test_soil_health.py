import unittest
from types import SimpleNamespace
from unittest.mock import Mock

from fastapi import HTTPException
from pydantic import ValidationError

from backend.main import get_prediction_soil_health, update_prediction_land_area
from backend.schemas import LandAreaUpdate, SoilHealthResponse
from backend.soil_health import analyze_soil_health
from backend.models import User


def make_record(ph=6.5):
    return SimpleNamespace(
        nitrogen=90,
        phosphorus=42,
        potassium=43,
        ph=ph,
        recommended_crop="rice",
        state="Telangana",
        district="Ranga Reddy",
        season="Kharif",
    )


class SoilHealthAnalysisTests(unittest.TestCase):
    def test_model_scale_inputs_are_not_classified_as_deficient_or_excessive(self):
        result = analyze_soil_health(make_record())

        self.assertEqual(result["overall_status"], "incomplete")
        self.assertEqual(
            [item["status"] for item in result["nutrients"]],
            ["not_assessed", "not_assessed", "not_assessed"],
        )
        self.assertEqual(result["nutrients"][0]["scale_percent"], 64.3)
        self.assertIn("laboratory units", result["overall_note"])
        self.assertIn("Micronutrient tests are not available", result["limitations"][1])

    def test_ph_is_described_without_claiming_crop_suitability(self):
        expected = [(5.5, "acidic"), (7.0, "neutral"), (8.0, "alkaline")]

        for value, expected_status in expected:
            with self.subTest(value=value):
                result = analyze_soil_health(make_record(ph=value))
                self.assertEqual(result["ph"]["status"], expected_status)
                self.assertIn("crop-specific suitability", result["ph"]["note"])

    def test_product_catalog_has_sources_but_no_unverified_price_or_pack_size(self):
        result = SoilHealthResponse.model_validate(
            analyze_soil_health(make_record())
        ).model_dump()

        self.assertEqual(len(result["product_references"]), 2)
        for product in result["product_references"]:
            self.assertTrue(product["source_url"].startswith("https://www.iffco.in/"))
            self.assertIsNone(product["package_size"])
            self.assertIsNone(product["approximate_price_inr"])
        self.assertEqual(result["fertilizer_guideline_status"], "unavailable")
        self.assertIn("rice in Ranga Reddy, Telangana", result["fertilizer_guideline_note"])

    def test_land_area_requires_a_positive_value_and_supported_unit(self):
        valid = LandAreaUpdate(land_area=2.5, land_area_unit="acre")
        self.assertEqual(valid.land_area, 2.5)

        with self.assertRaises(ValidationError):
            LandAreaUpdate(land_area=0, land_area_unit="acre")
        with self.assertRaises(ValidationError):
            LandAreaUpdate(land_area=2.5, land_area_unit="square_metre")

    def test_land_area_update_is_scoped_to_the_owner_and_saved(self):
        record = make_record()
        record.id = 42
        record.user_id = 7
        db = Mock()
        db.scalar.return_value = record
        user = User(id=7, email="farmer@example.com")

        result = update_prediction_land_area(
            record_id=42,
            payload=LandAreaUpdate(land_area=1.5, land_area_unit="hectare"),
            db=db,
            current_user=user,
        )

        self.assertIs(result, record)
        self.assertEqual(record.land_area, 1.5)
        self.assertEqual(record.land_area_unit, "hectare")
        db.commit.assert_called_once()
        db.refresh.assert_called_once_with(record)

    def test_soil_analysis_is_loaded_from_the_owned_prediction(self):
        record = make_record()
        record.id = 42
        record.user_id = 7
        db = Mock()
        db.scalar.return_value = record

        result = get_prediction_soil_health(
            record_id=42,
            db=db,
            current_user=User(id=7, email="farmer@example.com"),
        )

        self.assertEqual(result["overall_status"], "incomplete")
        db.scalar.assert_called_once()

    def test_land_area_update_rejects_records_not_owned_by_the_user(self):
        db = Mock()
        db.scalar.return_value = None

        with self.assertRaises(HTTPException) as raised:
            update_prediction_land_area(
                record_id=404,
                payload=LandAreaUpdate(land_area=1.5, land_area_unit="acre"),
                db=db,
                current_user=User(id=7, email="farmer@example.com"),
            )

        self.assertEqual(raised.exception.status_code, 404)
        db.commit.assert_not_called()


if __name__ == "__main__":
    unittest.main()
