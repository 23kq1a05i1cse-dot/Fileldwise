import unittest
from datetime import date, datetime, timezone
from zoneinfo import ZoneInfo

from backend.analytics import aggregate_time_analytics


class TimeAnalyticsTests(unittest.TestCase):
    def setUp(self):
        self.local_timezone = ZoneInfo("Asia/Kolkata")

    def test_buckets_use_local_dates_and_fill_missing_days(self):
        records = [
            (datetime(2024, 12, 31, 18, 30, tzinfo=timezone.utc), "rice"),
            (datetime(2025, 1, 2, 18, 30, tzinfo=timezone.utc), "maize"),
        ]

        result = aggregate_time_analytics(
            records,
            self.local_timezone,
            start_date=date(2025, 1, 1),
            end_date=date(2025, 1, 3),
        )

        self.assertEqual(
            [(bucket["period"], bucket["predictions"]) for bucket in result["daily"]],
            [("2025-01-01", 1), ("2025-01-02", 0), ("2025-01-03", 1)],
        )
        self.assertEqual(
            [(bucket["period"], bucket["predictions"]) for bucket in result["monthly"]],
            [("2025-01", 2)],
        )
        self.assertEqual(
            [(bucket["period"], bucket["predictions"]) for bucket in result["yearly"]],
            [("2025", 2)],
        )
        self.assertEqual(result["comparison"]["previous_predictions"], 0)

    def test_month_and_year_buckets_are_chronological(self):
        records = [
            (datetime(2025, 12, 31, 18, 29, tzinfo=timezone.utc), "rice"),
            (datetime(2025, 12, 31, 18, 30, tzinfo=timezone.utc), "maize"),
        ]

        result = aggregate_time_analytics(
            records,
            self.local_timezone,
            start_date=date(2025, 12, 31),
            end_date=date(2026, 1, 1),
        )

        self.assertEqual(
            [bucket["period"] for bucket in result["monthly"]],
            ["2025-12", "2026-01"],
        )
        self.assertEqual(
            [bucket["period"] for bucket in result["yearly"]],
            ["2025", "2026"],
        )

    def test_date_range_reports_previous_equal_length_period(self):
        records = [
            (datetime(2025, 1, 1, 12, tzinfo=self.local_timezone), "rice"),
            (datetime(2025, 1, 2, 12, tzinfo=self.local_timezone), "maize"),
            (datetime(2025, 1, 2, 13, tzinfo=self.local_timezone), "rice"),
            (datetime(2025, 1, 3, 12, tzinfo=self.local_timezone), "rice"),
            (datetime(2025, 1, 5, 12, tzinfo=self.local_timezone), "maize"),
        ]

        result = aggregate_time_analytics(
            records,
            self.local_timezone,
            start_date=date(2025, 1, 3),
            end_date=date(2025, 1, 4),
        )

        self.assertEqual(result["total_predictions"], 1)
        self.assertEqual(result["comparison"]["current_predictions"], 1)
        self.assertEqual(result["comparison"]["previous_start"], date(2025, 1, 1))
        self.assertEqual(result["comparison"]["previous_end"], date(2025, 1, 2))
        self.assertEqual(result["comparison"]["previous_predictions"], 3)

    def test_empty_history_returns_empty_buckets(self):
        result = aggregate_time_analytics([], self.local_timezone)

        self.assertEqual(result["total_predictions"], 0)
        self.assertEqual(result["daily"], [])
        self.assertEqual(result["monthly"], [])
        self.assertEqual(result["yearly"], [])
        self.assertIsNone(result["comparison"])

    def test_empty_history_with_date_filter_returns_zero_buckets(self):
        result = aggregate_time_analytics(
            [],
            self.local_timezone,
            start_date=date(2025, 1, 1),
            end_date=date(2025, 1, 2),
        )

        self.assertEqual(
            [(bucket["period"], bucket["predictions"]) for bucket in result["daily"]],
            [("2025-01-01", 0), ("2025-01-02", 0)],
        )
        self.assertEqual(result["comparison"]["current_predictions"], 0)
        self.assertEqual(result["comparison"]["previous_predictions"], 0)

    def test_invalid_date_ranges_are_rejected(self):
        with self.assertRaises(ValueError):
            aggregate_time_analytics(
                [],
                self.local_timezone,
                start_date=date(2025, 1, 2),
            )
        with self.assertRaises(ValueError):
            aggregate_time_analytics(
                [],
                self.local_timezone,
                start_date=date(2025, 1, 2),
                end_date=date(2025, 1, 1),
            )


if __name__ == "__main__":
    unittest.main()
