import json
from datetime import date
from pathlib import Path


CALENDAR_PATH = Path(__file__).with_name("season_calendar.json")
CALENDAR = json.loads(CALENDAR_PATH.read_text(encoding="utf-8"))


def detect_season(state: str, as_of: date) -> dict:
    state_key = next(
        (
            configured_state
            for configured_state in CALENDAR["states"]
            if configured_state.casefold() == state.strip().casefold()
        ),
        None,
    )
    if state_key is None:
        return {
            "state": state,
            "region": None,
            "as_of": as_of,
            "detected_season": None,
            "note": (
                "No regional calendar is configured for this state. "
                "Choose a season manually or update season_calendar.json."
            ),
        }

    region_name = CALENDAR["states"][state_key]
    seasons = CALENDAR["regions"][region_name]["seasons"]
    month_day = (as_of.month, as_of.day)
    detected = next(
        (
            name
            for name, period in seasons.items()
            if _is_in_period(month_day, period["start"], period["end"])
        ),
        None,
    )
    return {
        "state": state_key,
        "region": region_name,
        "as_of": as_of,
        "detected_season": detected,
        "note": (
            "Regional calendar default; confirm or change it to match local "
            "cropping practices."
        ),
    }


def _is_in_period(month_day: tuple[int, int], start: str, end: str) -> bool:
    start_month, start_day = (int(part) for part in start.split("-"))
    end_month, end_day = (int(part) for part in end.split("-"))
    start_value = (start_month, start_day)
    end_value = (end_month, end_day)
    if start_value <= end_value:
        return start_value <= month_day <= end_value
    return month_day >= start_value or month_day <= end_value
