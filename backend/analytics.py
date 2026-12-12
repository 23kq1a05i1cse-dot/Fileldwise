from collections import Counter, defaultdict
from datetime import date, datetime, timedelta, tzinfo
from typing import Iterable


def _make_bucket(period: str, crops: Counter[str]) -> dict:
    return {
        "period": period,
        "predictions": sum(crops.values()),
        "crop_counts": [
            {"crop": crop, "count": count}
            for crop, count in sorted(crops.items(), key=lambda item: (-item[1], item[0]))
        ],
    }


def _iter_days(start: date, end: date) -> Iterable[date]:
    current = start
    while current <= end:
        yield current
        current += timedelta(days=1)


def _iter_months(start: date, end: date) -> Iterable[date]:
    current = date(start.year, start.month, 1)
    last = date(end.year, end.month, 1)
    while current <= last:
        yield current
        if current.month == 12:
            current = date(current.year + 1, 1, 1)
        else:
            current = date(current.year, current.month + 1, 1)


def _iter_years(start: date, end: date) -> Iterable[int]:
    yield from range(start.year, end.year + 1)


def aggregate_time_analytics(
    records: Iterable[tuple[datetime, str]],
    local_timezone: tzinfo,
    start_date: date | None = None,
    end_date: date | None = None,
) -> dict:
    if (start_date is None) != (end_date is None):
        raise ValueError("Provide both start_date and end_date.")
    if start_date is not None and end_date is not None and start_date > end_date:
        raise ValueError("start_date must be on or before end_date.")

    daily_crops: dict[date, Counter[str]] = defaultdict(Counter)
    for predicted_at, crop in records:
        if predicted_at.tzinfo is None:
            predicted_at = predicted_at.astimezone()
        local_date = predicted_at.astimezone(local_timezone).date()
        daily_crops[local_date][crop] += 1

    if not daily_crops and start_date is None:
        return {
            "range_start": start_date,
            "range_end": end_date,
            "total_predictions": 0,
            "daily": [],
            "monthly": [],
            "yearly": [],
            "comparison": None,
        }

    range_start = start_date or min(daily_crops)
    range_end = end_date or max(daily_crops)
    if range_start > range_end:
        raise ValueError("The selected date range contains no valid interval.")

    selected_crops = {
        prediction_date: crops
        for prediction_date, crops in daily_crops.items()
        if range_start <= prediction_date <= range_end
    }
    total_predictions = sum(
        sum(crops.values()) for crops in selected_crops.values()
    )

    daily = [
        _make_bucket(day.isoformat(), selected_crops.get(day, Counter()))
        for day in _iter_days(range_start, range_end)
    ]

    monthly_crops: dict[date, Counter[str]] = defaultdict(Counter)
    yearly_crops: dict[int, Counter[str]] = defaultdict(Counter)
    for prediction_date, crops in selected_crops.items():
        month = date(prediction_date.year, prediction_date.month, 1)
        monthly_crops[month].update(crops)
        yearly_crops[prediction_date.year].update(crops)

    monthly = [
        _make_bucket(month.strftime("%Y-%m"), monthly_crops.get(month, Counter()))
        for month in _iter_months(range_start, range_end)
    ]
    yearly = [
        _make_bucket(str(year), yearly_crops.get(year, Counter()))
        for year in _iter_years(range_start, range_end)
    ]

    comparison = None
    if start_date is not None and end_date is not None:
        period_length = (end_date - start_date).days + 1
        previous_end = start_date - timedelta(days=1)
        previous_start = previous_end - timedelta(days=period_length - 1)
        previous_predictions = sum(
            sum(crops.values())
            for prediction_date, crops in daily_crops.items()
            if previous_start <= prediction_date <= previous_end
        )
        comparison = {
            "current_start": start_date,
            "current_end": end_date,
            "current_predictions": total_predictions,
            "previous_start": previous_start,
            "previous_end": previous_end,
            "previous_predictions": previous_predictions,
        }

    return {
        "range_start": range_start,
        "range_end": range_end,
        "total_predictions": total_predictions,
        "daily": daily,
        "monthly": monthly,
        "yearly": yearly,
        "comparison": comparison,
    }
