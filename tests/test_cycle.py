"""Unit and property tests for prediction engine (Phase 3 acceptance)."""

from datetime import date, timedelta

import pytest

from bot.services.cycle import calculate_cycle_lengths, predict_cycle
from tests.fixtures.cycle_data import (
    IRREGULAR,
    NO_HISTORY,
    ONE_CYCLE,
    REGULAR_28,
    TEEN_LONG,
    TYPICAL_29,
    WITH_OUTLIER,
)


def test_regular_28_narrow_range_high_confidence():
    """regular_28: narrow range (±2), high confidence."""
    pred = predict_cycle(REGULAR_28)
    assert pred.confidence == "high"
    assert pred.stats.is_regular is True
    assert pred.stats.typical_length == 28.0
    # Spread is clamped to at least ±2 days
    assert (pred.next_period_range.end - pred.next_period_point).days == 2
    assert (pred.next_period_point - pred.next_period_range.start).days == 2


def test_typical_29_median_confidence():
    """typical_29: median ~29, medium/high confidence."""
    pred = predict_cycle(TYPICAL_29)
    assert round(pred.stats.typical_length) == 29
    assert pred.confidence in ("high", "medium")
    assert pred.stats.is_regular is True


def test_irregular_wide_range_irregularity_note():
    """irregular: 24, 38, 29, 45, 26, 33: wide range, irregularity note shown."""
    pred = predict_cycle(IRREGULAR)
    assert pred.stats.is_regular is False
    assert any("variability" in note or "healthcare" in note for note in pred.clinical_notes)


def test_one_cycle_low_confidence_wide_range():
    """one_cycle: single cycle of 31 -> low confidence, wide range (assumed SD 5)."""
    pred = predict_cycle(ONE_CYCLE)
    assert pred.confidence == "low"
    assert pred.stats.typical_length == 31.0
    assert (pred.next_period_range.end - pred.next_period_point).days == 5


def test_no_history_placeholder_very_low_confidence():
    """no_history: only last start date -> 28-day placeholder, 'very low' confidence."""
    pred = predict_cycle(NO_HISTORY)
    assert pred.confidence == "very low"
    assert pred.stats.typical_length == 28.0
    assert pred.stats.valid_cycle_count == 0


def test_with_outlier_excluded_from_stats_kept_in_history():
    """with_outlier: 28, 29, 120, 28, 30: 120 excluded from stats, kept in history."""
    pred = predict_cycle(WITH_OUTLIER)
    assert 120 in pred.stats.outliers_excluded
    assert 120 not in pred.stats.cycle_lengths
    assert pred.stats.total_cycle_count == 5
    assert pred.stats.valid_cycle_count == 4
    # Median of [28, 29, 28, 30] should be ~28.5 or 29
    assert 28 <= pred.stats.typical_length <= 30


def test_late_period_today_past_predicted_range():
    """late_period: today > predicted range end -> status 'late', no pregnancy wording."""
    last_start = date(2025, 1, 1)
    dates = [last_start]
    # Prediction: next period approx Jan 29 ± 5 days -> Jan 24 to Feb 3
    # Check on Feb 10 (7 days past range end)
    pred = predict_cycle(dates, today=date(2025, 2, 10))
    assert pred.is_late is True
    assert pred.days_late > 0
    # Crucial requirement: no pregnancy wording in late status
    for note in pred.clinical_notes:
        assert "pregnant" not in note.lower() or "not pregnant" in note.lower()


def test_teen_long_plausible_without_alarm():
    """teen_long: 34, 41, 29, 44, 36: accepted as plausible, no alarm for 21-45 range if age flagged."""
    last_start = TEEN_LONG[-1]
    pred = predict_cycle(TEEN_LONG, is_teen=True, today=last_start + timedelta(days=14))
    assert pred.stats.is_regular is True
    assert len(pred.clinical_notes) == 0


def test_leap_year_and_month_boundaries():
    """Date math across leap years and month boundaries."""
    # 2024 is a leap year (Feb 29 exists)
    start_dates = [date(2024, 2, 1), date(2024, 2, 29)]  # exactly 28 days
    lengths = calculate_cycle_lengths(start_dates)
    assert lengths == [28]

    pred = predict_cycle(start_dates)
    # Next period from Feb 29 + 28 days should land on March 28
    assert pred.next_period_point == date(2024, 3, 28)


@pytest.mark.parametrize(
    "dataset",
    [REGULAR_28, TYPICAL_29, IRREGULAR, ONE_CYCLE, NO_HISTORY, WITH_OUTLIER, TEEN_LONG],
)
def test_properties_ovulation_and_fertile_ranges(dataset):
    """Property test: ovulation_range always precedes next_period_range,

    and fertile_range is always within the cycle.
    """
    pred = predict_cycle(dataset)

    # 1. Ovulation range must strictly precede next period range
    assert pred.ovulation_range.end < pred.next_period_range.start

    # 2. Fertile range must start after last period start
    assert pred.fertile_range.start > pred.last_start

    # 3. Fertile range must end before next period range starts
    assert pred.fertile_range.end < pred.next_period_range.start

    # 4. Fertile range must include ovulation range
    assert pred.fertile_range.start <= pred.ovulation_range.start
    assert pred.fertile_range.end >= pred.ovulation_range.end
