import logging
from pathlib import Path
from typing import NamedTuple

import joblib
import numpy as np
import pandas as pd
from fastapi import HTTPException

FEATURES = ["N", "P", "K", "temperature", "humidity", "ph", "rainfall"]
MODEL_PATH = Path(__file__).resolve().parents[1] / "crop_recommendation_model.pkl"

_model = None
logger = logging.getLogger(__name__)


class CropPrediction(NamedTuple):
    crop: str
    confidence: float
    margin: float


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


def predict_crop(values: dict) -> CropPrediction:
    model = get_model()
    row = pd.DataFrame([{feature: values[feature] for feature in FEATURES}])
    try:
        crop = str(model.predict(row)[0])
        probabilities = np.asarray(model.predict_proba(row)[0], dtype=float)
        classes = getattr(model, "classes_", ())
        if (
            probabilities.size < 2
            or probabilities.size != len(classes)
            or not np.isfinite(probabilities).all()
            or (probabilities < 0).any()
            or (probabilities > 1).any()
            or not np.isclose(probabilities.sum(), 1.0, atol=1e-5)
        ):
            raise ValueError("The recommendation scores were invalid.")
        ordered_probabilities = np.sort(probabilities)
        confidence = float(ordered_probabilities[-1])
        margin = float(ordered_probabilities[-1] - ordered_probabilities[-2])
        if str(classes[int(np.argmax(probabilities))]) != crop:
            raise ValueError("The recommendation label and scores did not match.")
    except (AttributeError, IndexError, KeyError, TypeError, ValueError) as exc:
        logger.exception("Crop recommendation prediction failed.")
        raise HTTPException(
            status_code=500,
            detail="Could not generate a crop recommendation. Please check the values and retry.",
        ) from exc
    return CropPrediction(crop, confidence, margin)
