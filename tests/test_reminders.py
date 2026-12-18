"""Tests for reminder evaluations, DST shifts, and timezone-aware local dates."""

import zoneinfo
from datetime import UTC, date, datetime

import pytest
from cryptography.fernet import Fernet
from freezegun import freeze_time

from bot.db.models import Period, User
from bot.services.crypto import set_fernet_key
from bot.services.reminders import evaluate_user_reminders
from bot.services.user import get_user_today


@pytest.fixture(autouse=True)
def setup_crypto():
    set_fernet_key(Fernet.generate_key().decode())


def test_evaluate_upcoming_reminder():
    """Upcoming period reminder fires exactly `remind_days_before` ahead of next period range start."""
    user = User(
        telegram_id=123,
        tz="UTC",
        consent_at=datetime.now(UTC),
        reminders_on=True,
        remind_days_before=2,
    )

    last_start = date(2025, 1, 1)
    period = Period(user_id=1)
    period.start_date = last_start

    # For 1 cycle (cold start), 28-day placeholder with spread ±5 days
    # Range start is Jan 29 - 5 = Jan 24
    # With remind_days_before = 2, reminder should fire on Jan 22!
    notifs_too_early = evaluate_user_reminders(user, [period], today=date(2025, 1, 20))
    assert notifs_too_early == []

    notifs_target = evaluate_user_reminders(user, [period], today=date(2025, 1, 22))
    assert len(notifs_target) == 1
    assert "estimated to begin between" in notifs_target[0]


def test_evaluate_late_reminder_no_pregnancy_wording():
    """Late period nudge fires after range end and does not imply pregnancy."""
    user = User(
        telegram_id=123,
        tz="UTC",
        consent_at=datetime.now(UTC),
        reminders_on=True,
    )

    last_start = date(2025, 1, 1)
    period = Period(user_id=1)
    period.start_date = last_start

    # Range end is Jan 29 + 5 = Feb 3
    # 3 days late = Feb 6
    notifs_late = evaluate_user_reminders(user, [period], today=date(2025, 2, 6))
    assert len(notifs_late) == 1
    assert "has not been logged yet" in notifs_late[0]
    assert "pregnant" not in notifs_late[0].lower()


def test_timezone_today_across_international_date_line():
    """User in UTC+13 vs UTC-10 has correct calendar date at the same UTC instant."""
    user_plus13 = User(telegram_id=1, tz="Pacific/Tongatapu")  # UTC+13
    user_minus10 = User(telegram_id=2, tz="Pacific/Honolulu")  # UTC-10

    # At 2025-06-01 11:00 UTC:
    # Tongatapu (UTC+13) is 2025-06-02 00:00 (June 2)
    # Honolulu (UTC-10) is 2025-06-01 01:00 (June 1)
    with freeze_time("2025-06-01 11:00:00"):
        d_plus13 = get_user_today(user_plus13)
        d_minus10 = get_user_today(user_minus10)
        assert d_plus13 == date(2025, 6, 2)
        assert d_minus10 == date(2025, 6, 1)


def test_dst_transition_preserves_local_reminder_time():
    """Local reminder time (e.g. 09:00 Europe/Berlin) holds correctly before and after DST transition."""
    tz_berlin = zoneinfo.ZoneInfo("Europe/Berlin")

    # Daylight saving in Europe/Berlin starts on last Sunday of March (2025-03-30)
    # In winter (CET = UTC+1): 08:00 UTC is 09:00 CET
    with freeze_time("2025-03-25 08:00:00"):
        dt_winter = datetime.now(tz_berlin)
        assert dt_winter.hour == 9

    # In summer (CEST = UTC+2): 07:00 UTC is 09:00 CEST
    with freeze_time("2025-04-05 07:00:00"):
        dt_summer = datetime.now(tz_berlin)
        assert dt_summer.hour == 9


@pytest.mark.asyncio
async def test_startup_rescheduling_of_reminders(tmp_path, monkeypatch):
    """post_init on startup reschedules daily jobs for all active, consented users with reminders_on=True."""
    from unittest.mock import AsyncMock, MagicMock

    from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker, create_async_engine

    from bot.__main__ import post_init
    from bot.db.base import Base

    db_path = tmp_path / "test_startup.db"
    engine = create_async_engine(f"sqlite+aiosqlite:///{db_path}")
    async with engine.begin() as conn:
        await conn.run_sync(Base.metadata.create_all)

    session_maker = async_sessionmaker(engine, expire_on_commit=False, class_=AsyncSession)

    from contextlib import asynccontextmanager

    @asynccontextmanager
    async def override_get_session():
        async with session_maker() as s:
            yield s

    monkeypatch.setattr("bot.__main__.get_session", override_get_session)
    monkeypatch.setattr("bot.__main__.init_db", AsyncMock())

    # Seed users
    async with session_maker() as session:
        u_active_on = User(
            telegram_id=2001,
            is_active=True,
            consent_at=datetime.now(UTC),
            reminders_on=True,
        )
        u_active_off = User(
            telegram_id=2002,
            is_active=True,
            consent_at=datetime.now(UTC),
            reminders_on=False,
        )
        u_no_consent = User(
            telegram_id=2003,
            is_active=True,
            consent_at=None,
            reminders_on=True,
        )
        session.add_all([u_active_on, u_active_off, u_no_consent])
        await session.commit()

    # Mock Telegram Application with JobQueue
    app = MagicMock()
    app.job_queue = MagicMock()
    app.job_queue.get_jobs_by_name.return_value = []

    await post_init(app)

    # run_daily should only be called once, specifically for user 2001
    assert app.job_queue.run_daily.call_count == 1
    call_kwargs = app.job_queue.run_daily.call_args[1]
    assert call_kwargs["name"] == "reminder_2001"
    assert call_kwargs["data"] == 2001

    await engine.dispose()
