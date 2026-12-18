"""Daily symptom, mood, and flow tracking service."""

from __future__ import annotations

from datetime import date
from typing import TYPE_CHECKING

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from bot.db.models import DailyLog
from bot.services.user import get_user_today

if TYPE_CHECKING:
    from bot.db.models import User

VALID_FLOWS = {"none", "spotting", "light", "medium", "heavy"}
COMMON_SYMPTOMS = [
    "cramps",
    "headache",
    "bloating",
    "fatigue",
    "tender breasts",
    "backache",
    "acne",
    "nausea",
]
COMMON_MOODS = [
    "calm",
    "happy",
    "energetic",
    "anxious",
    "irritable",
    "sad",
]


async def upsert_daily_log(
    session: AsyncSession,
    user: User,
    log_date: date,
    *,
    flow: str | None = None,
    symptoms: list[str] | None = None,
    mood: str | None = None,
    note: str | None = None,
) -> DailyLog:
    """Create or update a daily log entry."""
    today = get_user_today(user)
    if log_date > today:
        raise ValueError("Cannot log symptoms for future dates.")

    if flow is not None and flow.lower() not in VALID_FLOWS:
        raise ValueError(f"Invalid flow intensity: {flow}. Must be one of {VALID_FLOWS}")

    stmt = select(DailyLog).where(DailyLog.user_id == user.id)
    result = await session.execute(stmt)
    user_logs = list(result.scalars().all())

    log_entry = next((entry for entry in user_logs if entry.log_date == log_date), None)
    if log_entry is None:
        log_entry = DailyLog(user_id=user.id)
        log_entry.log_date = log_date
        session.add(log_entry)

    if flow is not None:
        log_entry.flow = flow.lower()
    if symptoms is not None:
        log_entry.symptoms = symptoms
    if mood is not None:
        log_entry.mood = mood.lower()
    if note is not None:
        log_entry.note = note.strip()

    await session.flush()
    return log_entry


async def get_daily_log(
    session: AsyncSession,
    user: User,
    log_date: date,
) -> DailyLog | None:
    """Retrieve daily log for specific date."""
    stmt = select(DailyLog).where(DailyLog.user_id == user.id)
    result = await session.execute(stmt)
    for entry in result.scalars().all():
        if entry.log_date == log_date:
            return entry
    return None
