"""Synthetic realistic cycle history fixtures for testing."""

from datetime import date, timedelta


def build_dates_from_lengths(anchor: date, lengths: list[int]) -> list[date]:
    """Build a list of start dates working forward from anchor date."""
    dates = [anchor]
    curr = anchor
    for length in lengths:
        curr = curr + timedelta(days=length)
        dates.append(curr)
    return dates


# Fixtures matching AGENTS.md Section 8
ANCHOR = date(2025, 1, 1)

# regular_28: cycles 28, 28, 28, 28, 28
REGULAR_28 = build_dates_from_lengths(ANCHOR, [28, 28, 28, 28, 28])

# typical_29: 27, 30, 29, 31, 28, 29
TYPICAL_29 = build_dates_from_lengths(ANCHOR, [27, 30, 29, 31, 28, 29])

# irregular: 24, 38, 29, 45, 26, 33
IRREGULAR = build_dates_from_lengths(ANCHOR, [24, 38, 29, 45, 26, 33])

# one_cycle: single cycle of 31
ONE_CYCLE = build_dates_from_lengths(ANCHOR, [31])

# no_history: only last start date
NO_HISTORY = [ANCHOR]

# with_outlier: 28, 29, 120, 28, 30
WITH_OUTLIER = build_dates_from_lengths(ANCHOR, [28, 29, 120, 28, 30])

# teen_long: 34, 41, 29, 44, 36
TEEN_LONG = build_dates_from_lengths(ANCHOR, [34, 41, 29, 44, 36])
