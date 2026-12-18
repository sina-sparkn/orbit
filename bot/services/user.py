"""User management, consent handling, preferences, and data rights."""

from __future__ import annotations

import zoneinfo
from datetime import UTC, date, datetime
from typing import Any

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from bot.config import settings
from bot.db.models import User


async def get_or_create_user(session: AsyncSession, telegram_id: int) -> tuple[User, bool]:
    """Get an existing user or create an unconsented user row."""
    stmt = (
        select(User)
        .where(User.telegram_id == telegram_id)
        .options(selectinload(User.periods), selectinload(User.daily_logs))
    )
    result = await session.execute(stmt)
    user = result.scalar_one_or_none()
    created = False

    if user is None:
        user = User(
            telegram_id=telegram_id,
            tz="UTC",
            lang="en",
            consent_at=None,
            consent_version=None,
            is_active=True,
        )
        session.add(user)
        await session.flush()
        created = True
    elif not user.is_active:
        user.is_active = True
        await session.flush()

    return user, created


async def get_user_by_telegram_id(session: AsyncSession, telegram_id: int) -> User | None:
    """Retrieve user by telegram ID."""
    stmt = (
        select(User)
        .where(User.telegram_id == telegram_id)
        .options(selectinload(User.periods), selectinload(User.daily_logs))
    )
    result = await session.execute(stmt)
    return result.scalar_one_or_none()


async def grant_consent(
    session: AsyncSession,
    user: User,
    version: str | None = None,
) -> None:
    """Record explicit GDPR Art. 9 consent."""
    user.consent_at = datetime.now(UTC)
    user.consent_version = version or settings.consent_version
    await session.flush()


def validate_timezone(tz_name: str) -> bool:
    """Check if string is a valid IANA timezone."""
    try:
        zoneinfo.ZoneInfo(tz_name.strip())
        return True
    except Exception:
        return False


async def update_timezone(session: AsyncSession, user: User, tz_name: str) -> bool:
    """Update user's timezone if valid."""
    cleaned = tz_name.strip()
    if not validate_timezone(cleaned):
        return False
    user.tz = cleaned
    await session.flush()
    return True


def get_user_today(user: User) -> date:
    """Return today's date in the user's configured local timezone."""
    try:
        tz = zoneinfo.ZoneInfo(user.tz)
    except Exception:
        tz = zoneinfo.ZoneInfo("UTC")
    return datetime.now(tz).date()


async def set_user_inactive(session: AsyncSession, telegram_id: int) -> None:
    """Mark user as inactive when bot is blocked (Forbidden)."""
    user = await get_user_by_telegram_id(session, telegram_id)
    if user:
        user.is_active = False
        user.reminders_on = False
        await session.flush()


async def export_user_data(session: AsyncSession, user: User) -> dict[str, Any]:
    """Export complete decrypted user health data."""
    # Ensure relationships are loaded
    stmt = (
        select(User)
        .where(User.id == user.id)
        .options(selectinload(User.periods), selectinload(User.daily_logs))
    )
    res = await session.execute(stmt)
    loaded_user = res.scalar_one()

    # Periods
    periods_data = []
    for p in sorted(loaded_user.periods, key=lambda x: x.start_date):
        periods_data.append(
            {
                "id": p.id,
                "start_date": p.start_date.isoformat(),
                "end_date": p.end_date.isoformat() if p.end_date else None,
            }
        )

    # Daily logs
    logs_data = []
    for log_entry in sorted(loaded_user.daily_logs, key=lambda x: x.log_date):
        logs_data.append(
            {
                "id": log_entry.id,
                "log_date": log_entry.log_date.isoformat(),
                "flow": log_entry.flow,
                "symptoms": log_entry.symptoms,
                "mood": log_entry.mood,
                "note": log_entry.note,
            }
        )

    return {
        "export_metadata": {
            "generated_at": datetime.now(UTC).isoformat(),
            "export_version": "1.0",
        },
        "user_profile": {
            "telegram_id": loaded_user.telegram_id,
            "timezone": loaded_user.tz,
            "language": loaded_user.lang,
            "consent_at": loaded_user.consent_at.isoformat() if loaded_user.consent_at else None,
            "consent_version": loaded_user.consent_version,
            "reminders_on": loaded_user.reminders_on,
            "remind_time": loaded_user.remind_time.isoformat(),
            "remind_days_before": loaded_user.remind_days_before,
            "fertile_msgs_on": loaded_user.fertile_msgs_on,
            "is_teen": loaded_user.is_teen,
            "is_pregnant": loaded_user.is_pregnant,
            "predictions_paused": loaded_user.predictions_paused,
            "created_at": loaded_user.created_at.isoformat(),
        },
        "periods": periods_data,
        "daily_logs": logs_data,
    }


async def delete_user_data(session: AsyncSession, user: User) -> None:
    """Hard-delete all records referencing user, leaving zero residual rows."""
    await session.delete(user)
    await session.flush()
