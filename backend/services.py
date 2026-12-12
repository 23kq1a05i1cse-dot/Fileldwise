import logging
from pathlib import Path

import joblib
import pandas as pd
from fastapi import HTTPException

FEATURES = ["N", "P", "K", "temperature", "humidity", "ph", "rainfall"]
MODEL_PATH = Path(__file__).resolve().parents[1] / "crop_recommendation_model.pkl"

_model = None
logger = logging.getLogger(__name__)


def get_model():
    global _model
    if _model is None:
        if not MODEL_PATH.is_file():
            raise RuntimeError(
                f"Trained model not found at {MODEL_PATH}. "
                "Run the existing training script first."
            )
        _model = joblib.load(MODEL_PATH)
    return _model


def predict_crop(values: dict) -> tuple[str, float]:
    model = get_model()
    row = pd.DataFrame([{feature: values[feature] for feature in FEATURES}])
    try:
        crop = str(model.predict(row)[0])
        confidence = float(model.predict_proba(row)[0].max())
    except (AttributeError, ValueError) as exc:
        logger.exception("Crop recommendation prediction failed.")
        raise HTTPException(
            status_code=500,
            detail="Could not generate a crop recommendation. Please check the values and retry.",
        ) from exc
    return crop, confidence
