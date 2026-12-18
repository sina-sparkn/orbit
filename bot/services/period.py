"""Period logging and validation service."""

from __future__ import annotations

from dataclasses import dataclass
from datetime import date
from typing import TYPE_CHECKING

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from bot.db.models import Period
from bot.services.user import get_user_today

if TYPE_CHECKING:
    from bot.db.models import User


class PeriodValidationError(Exception):
    """Raised when period date validation fails."""

    pass


class PeriodOverlapError(PeriodValidationError):
    """Raised when a period overlaps with an existing logged period."""

    pass


@dataclass
class PeriodCreationResult:
    """Outcome of logging a period start or end."""

    period: Period
    warning: str | None = None
    prompt_gap: bool = False
    gap_days: int | None = None


async def get_user_periods(session: AsyncSession, user: User) -> list[Period]:
    """Retrieve all periods for a user sorted chronologically by start date."""
    stmt = select(Period).where(Period.user_id == user.id)
    result = await session.execute(stmt)
    periods = list(result.scalars().all())
    periods.sort(key=lambda p: p.start_date)
    return periods


async def log_period_start(
    session: AsyncSession,
    user: User,
    start_date: date,
) -> PeriodCreationResult:
    """Log the start of a period with validation."""
    today = get_user_today(user)
    if start_date > today:
        raise PeriodValidationError("Period start date cannot be in the future.")

    existing_periods = await get_user_periods(session, user)

    # Check for duplicate start date
    for p in existing_periods:
        if p.start_date == start_date:
            raise PeriodValidationError(f"A period starting on {start_date} is already logged.")

    # Check for overlaps
    for p in existing_periods:
        p_end = p.end_date or p.start_date
        if p.start_date <= start_date <= p_end:
            raise PeriodOverlapError(
                f"Date {start_date} falls inside an existing period ({p.start_date} to {p_end})."
            )

    # Check for bleeding gaps (< 3 days from previous period end)
    prompt_gap = False
    gap_days = None
    # Find immediate predecessor period
    predecessors = [p for p in existing_periods if p.start_date < start_date]
    if predecessors:
        prev_period = predecessors[-1]
        prev_end = prev_period.end_date or prev_period.start_date
        diff = (start_date - prev_end).days - 1
        if 0 <= diff < 3:
            prompt_gap = True
            gap_days = diff

    period = Period(user_id=user.id)
    period.start_date = start_date
    session.add(period)
    await session.flush()

    return PeriodCreationResult(
        period=period,
        prompt_gap=prompt_gap,
        gap_days=gap_days,
    )


async def log_period_end(
    session: AsyncSession,
    user: User,
    end_date: date,
    period_id: int | None = None,
) -> PeriodCreationResult:
    """Log the end of a period."""
    today = get_user_today(user)
    if end_date > today:
        raise PeriodValidationError("Period end date cannot be in the future.")

    existing_periods = await get_user_periods(session, user)
    if not existing_periods:
        raise PeriodValidationError("No period has been logged yet to end.")

    target_period: Period | None = None
    if period_id is not None:
        target_period = next((p for p in existing_periods if p.id == period_id), None)
    else:
        # Find the latest ongoing period
        ongoing = [p for p in existing_periods if p.end_date is None]
        target_period = ongoing[-1] if ongoing else existing_periods[-1]

    if target_period is None:
        raise PeriodValidationError("Could not find the period to end.")

    if end_date < target_period.start_date:
        raise PeriodValidationError(
            f"End date ({end_date}) cannot be earlier than start date ({target_period.start_date})."
        )

    # Check that end_date doesn't overlap into the next period
    successors = [p for p in existing_periods if p.start_date > target_period.start_date]
    if successors:
        next_p = successors[0]
        if end_date >= next_p.start_date:
            raise PeriodOverlapError(
                f"End date ({end_date}) overlaps with next period starting on {next_p.start_date}."
            )

    target_period.end_date = end_date
    await session.flush()

    duration = (end_date - target_period.start_date).days + 1
    warning = None
    if duration > 10:
        warning = f"Period duration is {duration} days (longer than the typical 3–8 days)."

    return PeriodCreationResult(period=target_period, warning=warning)


async def delete_period(
    session: AsyncSession,
    user: User,
    period_id: int,
) -> bool:
    """Delete a logged period."""
    existing_periods = await get_user_periods(session, user)
    target = next((p for p in existing_periods if p.id == period_id), None)
    if target is None:
        return False
    await session.delete(target)
    await session.flush()
    return True
