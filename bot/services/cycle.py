"""Pure menstrual cycle prediction logic and statistics.

This module contains no database or Telegram dependencies. All functions are pure
and accept plain Python dates and data structures for complete testability.
"""

from __future__ import annotations

import statistics
from dataclasses import dataclass, field
from datetime import date, timedelta


@dataclass(frozen=True)
class DateRange:
    """Inclusive calendar date range."""

    start: date
    end: date

    def __post_init__(self) -> None:
        if self.start > self.end:
            raise ValueError(f"start date {self.start} cannot be after end date {self.end}")

    @property
    def length_days(self) -> int:
        return (self.end - self.start).days + 1

    def contains(self, d: date) -> bool:
        return self.start <= d <= self.end

    def format_range(self) -> str:
        if self.start == self.end:
            return self.start.strftime("%b %d, %Y")
        if self.start.year == self.end.year:
            if self.start.month == self.end.month:
                return f"{self.start.strftime('%b %d')}–{self.end.strftime('%d, %Y')}"
            return f"{self.start.strftime('%b %d')}–{self.end.strftime('%b %d, %Y')}"
        return f"{self.start.strftime('%b %d, %Y')}–{self.end.strftime('%b %d, %Y')}"


@dataclass
class CycleStats:
    """Summary statistics for cycle lengths."""

    valid_cycle_count: int
    total_cycle_count: int
    cycle_lengths: list[int]
    typical_length: float
    median_length: float | None
    mean_length: float | None
    spread: float
    is_regular: bool
    regularity_note: str | None = None
    outliers_excluded: list[int] = field(default_factory=list)


@dataclass
class CyclePrediction:
    """Next period, ovulation, and fertile window predictions."""

    last_start: date
    next_period_range: DateRange
    next_period_point: date
    ovulation_range: DateRange
    ovulation_point: date
    fertile_range: DateRange
    confidence: str  # "very low" | "low" | "medium" | "high"
    is_late: bool
    days_late: int
    stats: CycleStats
    clinical_notes: list[str] = field(default_factory=list)


def calculate_cycle_lengths(start_dates: list[date]) -> list[int]:
    """Calculate cycle lengths from a sorted list of start dates.

    Cycle length is defined as the number of days between consecutive period start dates:
    cycle_length = start_dates[i] - start_dates[i - 1].
    """
    sorted_dates = sorted(start_dates)
    lengths: list[int] = []
    for i in range(1, len(sorted_dates)):
        diff = (sorted_dates[i] - sorted_dates[i - 1]).days
        lengths.append(diff)
    return lengths


def compute_cycle_stats(
    start_dates: list[date],
    *,
    is_teen: bool = False,
    max_cycles_to_use: int = 6,
    max_valid_length: int = 90,
    user_typical_length: int | None = None,
) -> tuple[CycleStats, date]:
    """Compute cycle statistics based on Section 6 algorithm."""
    if not start_dates:
        raise ValueError("At least one period start date is required")

    sorted_dates = sorted(start_dates)
    last_start = sorted_dates[-1]

    raw_lengths = calculate_cycle_lengths(sorted_dates)
    total_cycle_count = len(raw_lengths)

    # Discard cycles > 90 days as outliers (missed logging or medical event)
    valid_lengths: list[int] = []
    outliers: list[int] = []
    for length in raw_lengths:
        if length > max_valid_length or length < 10:
            outliers.append(length)
        else:
            valid_lengths.append(length)

    # Use the most recent N valid cycles
    recent_valid = valid_lengths[-max_cycles_to_use:]
    n = len(recent_valid)

    # Typical length and confidence
    if n == 0:
        typical = float(user_typical_length) if user_typical_length else 28.0
        median = None
        mean = None
        spread = 5.0
    elif n in (1, 2):
        mean = float(statistics.mean(recent_valid))
        typical = float(user_typical_length) if user_typical_length and n == 1 else mean
        median = float(statistics.median(recent_valid))
        spread = 5.0  # assumed SD of 5 days (typical population spread)
    else:  # n >= 3
        mean = float(statistics.mean(recent_valid))
        median = float(statistics.median(recent_valid))
        typical = median
        # Sample standard deviation
        sd = float(statistics.stdev(recent_valid)) if len(recent_valid) > 1 else 0.0
        spread = sd

    # Regularity evaluation
    # FIGO normal adult range: 24–38 days. Adolescents: 21–45 days.
    norm_min = 21 if is_teen else 24
    norm_max = 45 if is_teen else 38

    is_regular = True
    regularity_note: str | None = None

    if n >= 3:
        outside_norm = sum(1 for x in recent_valid if x < norm_min or x > norm_max)
        if spread > 7.0 or outside_norm > (n / 2):
            is_regular = False
            regularity_note = (
                f"Your cycles show higher variability (±{round(spread)} days) or fall outside "
                f"the typical {norm_min}–{norm_max} day range. Discussing your pattern with "
                "a healthcare provider can be helpful."
            )
    elif n > 0 and any(x < norm_min or x > norm_max for x in recent_valid):
        regularity_note = (
            f"Some cycle lengths fall outside the typical {norm_min}–{norm_max} day range."
        )

    stats = CycleStats(
        valid_cycle_count=n,
        total_cycle_count=total_cycle_count,
        cycle_lengths=recent_valid,
        typical_length=typical,
        median_length=median,
        mean_length=mean,
        spread=spread,
        is_regular=is_regular,
        regularity_note=regularity_note,
        outliers_excluded=outliers,
    )
    return stats, last_start


def predict_cycle(
    start_dates: list[date],
    *,
    today: date | None = None,
    luteal_days: int = 13,
    is_teen: bool = False,
    is_pregnant: bool = False,
    user_typical_length: int | None = None,
    is_approximate: bool = False,
) -> CyclePrediction:
    """Predict next period, ovulation, and fertile window using Section 6 algorithm.

    Inputs:
        start_dates: list of period start dates
        today: reference date (defaults to date.today())
        luteal_days: luteal phase length in days (default 13, range 10-16)
        is_teen: whether user is adolescent (adjusts normal cycle length bounds)
        is_pregnant: whether user has flagged pregnancy (suspends prediction)
    """
    if today is None:
        today = date.today()

    if not (10 <= luteal_days <= 16):
        raise ValueError(f"luteal_days must be between 10 and 16, got {luteal_days}")

    stats, last_start = compute_cycle_stats(
        start_dates, is_teen=is_teen, user_typical_length=user_typical_length
    )
    n = stats.valid_cycle_count

    # Determine confidence string
    if is_approximate:
        confidence = "low"
    elif n == 0:
        confidence = "very low"
    elif n in (1, 2):
        confidence = "low"
    else:
        confidence = "high" if stats.spread <= 3.0 else "medium"

    # Spread calculation (minimum 2 days)
    # n < 3 -> assumed SD of 5 days
    raw_spread = stats.spread if n >= 3 else 5.0
    spread_days = max(2, round(raw_spread))

    # Next period prediction
    typical_days = round(stats.typical_length)
    next_period_point = last_start + timedelta(days=typical_days)
    next_period_start = next_period_point - timedelta(days=spread_days)
    next_period_end = next_period_point + timedelta(days=spread_days)

    # Ensure next_period_start is strictly after last_start
    if next_period_start <= last_start:
        next_period_start = last_start + timedelta(days=1)
    if next_period_end < next_period_start:
        next_period_end = next_period_start + timedelta(days=2)

    next_period_range = DateRange(start=next_period_start, end=next_period_end)

    # Ovulation prediction
    # Counted backwards from next_period_point
    ovulation_point = next_period_point - timedelta(days=luteal_days)
    ovulation_spread = max(2, min(spread_days, (luteal_days - 2) // 2))

    ov_start = ovulation_point - timedelta(days=ovulation_spread)
    ov_end = ovulation_point + timedelta(days=ovulation_spread)

    # Ensure ovulation_range strictly precedes next_period_range
    # Ovulation must end at least 1 day before the next period could begin
    max_ov_end = next_period_range.start - timedelta(days=1)
    if ov_end > max_ov_end:
        ov_end = max_ov_end
    if ov_start > ov_end:
        ov_start = ov_end - timedelta(days=2)
    # Ensure ovulation does not precede last period start + 5 days
    min_ov_start = last_start + timedelta(days=5)
    if ov_start < min_ov_start:
        ov_start = min_ov_start
    if ov_end < ov_start:
        ov_end = ov_start + timedelta(days=1)

    ovulation_range = DateRange(start=ov_start, end=ov_end)

    # Fertile window: (ovulation_range.start - 5 days) -> (ovulation_range.end + 1 day)
    f_start = ovulation_range.start - timedelta(days=5)
    f_end = ovulation_range.end + timedelta(days=1)

    # Property: fertile_range is always within the cycle
    if f_start <= last_start:
        f_start = last_start + timedelta(days=1)
    if f_end >= next_period_range.start:
        f_end = next_period_range.start - timedelta(days=1)
    if f_end < f_start:
        f_end = f_start

    fertile_range = DateRange(start=f_start, end=f_end)

    # Late status
    # If user has not logged by (next_period_range.end + 1), switch status to "late"
    is_late = False
    days_late = 0
    if today > next_period_range.end:
        is_late = True
        days_late = (today - next_period_range.end).days

    # Clinical observations / doctor notes
    clinical_notes: list[str] = []
    days_since_last = (today - last_start).days

    if days_since_last >= 90 and not is_pregnant:
        clinical_notes.append(
            "It has been 90+ days since your last logged period. If you haven't logged recently, "
            "please update your log. If your period hasn't arrived, consider consulting a healthcare professional."
        )

    if not stats.is_regular and stats.regularity_note:
        clinical_notes.append(stats.regularity_note)

    return CyclePrediction(
        last_start=last_start,
        next_period_range=next_period_range,
        next_period_point=next_period_point,
        ovulation_range=ovulation_range,
        ovulation_point=ovulation_point,
        fertile_range=fertile_range,
        confidence=confidence,
        is_late=is_late,
        days_late=days_late,
        stats=stats,
        clinical_notes=clinical_notes,
    )


def generate_sparkline(lengths: list[int]) -> str:
    """Generate a clean unicode text sparkline for cycle lengths."""
    if not lengths:
        return ""
    ticks = [" ", "▂", "▃", "▄", "▅", "▆", "▇", "█"]
    min_v = min(lengths)
    max_v = max(lengths)
    if min_v == max_v:
        return ticks[3] * len(lengths)
    span = max_v - min_v
    result = []
    for val in lengths:
        idx = int((val - min_v) / span * (len(ticks) - 1))
        result.append(ticks[idx])
    return "".join(result)
