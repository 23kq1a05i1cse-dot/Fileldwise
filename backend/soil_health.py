from __future__ import annotations

from typing import Any

from .models import PredictionHistory


MODEL_INPUT_RANGES = {
    "N": (0.0, 140.0),
    "P": (5.0, 145.0),
    "K": (5.0, 205.0),
}

PRODUCT_REFERENCES = (
    {
        "brand": "IFFCO",
        "product_name": "Neem Coated Urea (N)",
        "nutrient_composition": "46% N",
        "why_not_prescribed": (
            "This product supplies nitrogen, but the saved model-scale value cannot "
            "establish a nitrogen deficiency."
        ),
        "package_size": None,
        "approximate_price_inr": None,
        "application_note": (
            "Manufacturer describes soil application at sowing or as top-dressing; "
            "the crop/state recommendation must determine whether and how much to use."
        ),
        "source_url": "https://www.iffco.in/en/urea-fertilizer",
    },
    {
        "brand": "IFFCO",
        "product_name": "DAP 18-46-0",
        "nutrient_composition": "18% N, 46% P₂O₅",
        "why_not_prescribed": (
            "This product supplies nitrogen and phosphorus, but the saved model-scale "
            "values cannot establish a need for either nutrient."
        ),
        "package_size": None,
        "approximate_price_inr": None,
        "application_note": (
            "Manufacturer describes pre-sowing, tilling, or sowing use and advises "
            "against applying DAP to standing crops; the crop/state recommendation "
            "must determine whether and how much to use."
        ),
        "source_url": "https://www.iffco.in/en/dap-18-46-0",
    },
)


def _model_scale_card(key: str, label: str, value: float) -> dict[str, Any]:
    lower, upper = MODEL_INPUT_RANGES[key]
    fraction = (value - lower) / (upper - lower)
    return {
        "key": key,
        "label": label,
        "value": value,
        "scale_min": lower,
        "scale_max": upper,
        "scale_percent": round(max(0.0, min(1.0, fraction)) * 100, 1),
        "status": "not_assessed",
        "status_label": "Model input only",
        "unit": "Not recorded",
    }


def analyze_soil_health(record: PredictionHistory) -> dict[str, Any]:
    """Describe saved inputs without treating model values as lab fertility results."""
    ph = float(record.ph)
    if ph < 7:
        ph_status = "acidic"
        ph_label = "Acidic"
    elif ph > 7:
        ph_status = "alkaline"
        ph_label = "Alkaline"
    else:
        ph_status = "neutral"
        ph_label = "Neutral"

    state = record.state
    location_context = (
        f" in {record.district}, {state}"
        if record.district and state
        else f" in {state}"
        if state
        else " in an unrecorded state"
    )

    return {
        "recommended_crop": record.recommended_crop,
        "state": state,
        "district": record.district,
        "season": record.season,
        "overall_status": "incomplete",
        "overall_label": "Incomplete soil assessment",
        "overall_note": (
            "N, P, and K are saved in the crop model's input scale, not with "
            "laboratory units or extraction methods. Deficiency, excess, and "
            "nutrient imbalance cannot be determined from these values."
        ),
        "nutrients": [
            _model_scale_card("N", "Nitrogen", float(record.nitrogen)),
            _model_scale_card("P", "Phosphorus", float(record.phosphorus)),
            _model_scale_card("K", "Potassium", float(record.potassium)),
        ],
        "ph": {
            "value": ph,
            "status": ph_status,
            "status_label": ph_label,
            "note": (
                "General pH description only; crop-specific suitability and lime "
                "or amendment rates are not inferred."
            ),
        },
        "limitations": [
            "N/P/K units and laboratory test methods were not stored with this prediction.",
            "Micronutrient tests are not available; no micronutrient deficiency is inferred.",
            "No verified crop-and-state fertilizer schedule is configured for this record.",
            "Fertilizer quantities and total land requirements are withheld until a verified rate is available.",
        ],
        "fertilizer_guideline_status": "unavailable",
        "fertilizer_guideline_note": (
            f"No verified crop-specific fertilizer guideline is configured for "
            f"{record.recommended_crop}{location_context}. No fertilizer dose, "
            "frequency, or total quantity has been generated."
        ),
        "product_references": [dict(product) for product in PRODUCT_REFERENCES],
    }
