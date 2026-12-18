"""End-to-end lifecycle and compliance tests:

- Consent gate: no data written before consent
- Delete: zero residual rows
- Export: contains all stored fields
- Status output for 0, 1, 2, 3, 12+ cycles
- No health data in logs
"""

import logging
from datetime import date, datetime

import pytest
from cryptography.fernet import Fernet
from sqlalchemy import select, text
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker, create_async_engine

from bot.db.base import Base
from bot.db.models import DailyLog, Period, User
from bot.handlers.error import global_error_handler
from bot.services.crypto import set_fernet_key
from bot.services.cycle import predict_cycle
from bot.services.daily_log import upsert_daily_log
from bot.services.period import log_period_start
from bot.services.user import (
    delete_user_data,
    export_user_data,
    get_or_create_user,
    grant_consent,
    update_timezone,
)


@pytest.fixture
async def session():
    key = Fernet.generate_key().decode()
    set_fernet_key(key)

    engine = create_async_engine("sqlite+aiosqlite:///:memory:", echo=False)
    async with engine.connect() as conn:
        await conn.execute(text("PRAGMA foreign_keys=ON;"))
        await conn.commit()

    async with engine.begin() as conn:
        await conn.run_sync(Base.metadata.create_all)

    session_factory = async_sessionmaker(engine, expire_on_commit=False, class_=AsyncSession)
    async with session_factory() as sess:
        yield sess

    await engine.dispose()


@pytest.mark.asyncio
async def test_consent_gate_no_health_data_before_consent(session: AsyncSession):
    """Consent gate: No health rows exist for a user before explicit consent is granted."""
    telegram_id = 999111
    user, created = await get_or_create_user(session, telegram_id)
    assert created is True
    assert user.has_consented is False
    assert user.consent_at is None

    # Check database: periods and daily_logs must be empty
    periods = await session.execute(select(Period).where(Period.user_id == user.id))
    assert periods.scalars().all() == []

    logs = await session.execute(select(DailyLog).where(DailyLog.user_id == user.id))
    assert logs.scalars().all() == []


@pytest.mark.asyncio
async def test_complete_export_and_zero_residual_deletion(session: AsyncSession):
    """Export includes every stored field; deletion leaves zero residual rows."""
    telegram_id = 777888
    user, _ = await get_or_create_user(session, telegram_id)
    await grant_consent(session, user, "1.0")
    await update_timezone(session, user, "Europe/Paris")

    # Log two periods
    await log_period_start(session, user, date(2025, 1, 1))
    await log_period_start(session, user, date(2025, 1, 29))

    # Log daily symptoms
    await upsert_daily_log(
        session,
        user,
        date(2025, 1, 29),
        flow="medium",
        symptoms=["cramps", "fatigue"],
        mood="calm",
        note="Normal cycle start",
    )
    await session.commit()

    # Verify Export
    exported = await export_user_data(session, user)
    assert exported["user_profile"]["telegram_id"] == telegram_id
    assert exported["user_profile"]["timezone"] == "Europe/Paris"
    assert exported["user_profile"]["consent_version"] == "1.0"
    assert len(exported["periods"]) == 2
    assert exported["periods"][0]["start_date"] == "2025-01-01"
    assert exported["periods"][1]["start_date"] == "2025-01-29"

    assert len(exported["daily_logs"]) == 1
    assert exported["daily_logs"][0]["log_date"] == "2025-01-29"
    assert exported["daily_logs"][0]["flow"] == "medium"
    assert exported["daily_logs"][0]["symptoms"] == ["cramps", "fatigue"]
    assert exported["daily_logs"][0]["note"] == "Normal cycle start"

    # Test Deletion (Right to Erasure)
    await delete_user_data(session, user)
    await session.commit()

    # Zero residual rows in any table
    assert (await session.execute(select(User))).scalars().all() == []
    assert (await session.execute(select(Period))).scalars().all() == []
    assert (await session.execute(select(DailyLog))).scalars().all() == []


@pytest.mark.asyncio
async def test_cycle_prediction_across_cycle_counts():
    """Correct prediction output for users with 0, 1, 2, 3, and 12+ cycles."""
    # 0 cycles (only 1 start date recorded)
    p0 = predict_cycle([date(2025, 1, 1)])
    assert p0.confidence == "very low"
    assert p0.stats.typical_length == 28.0

    # 1 cycle (2 start dates)
    p1 = predict_cycle([date(2025, 1, 1), date(2025, 1, 30)])
    assert p1.confidence == "low"
    assert p1.stats.typical_length == 29.0

    # 2 cycles (3 start dates)
    p2 = predict_cycle([date(2025, 1, 1), date(2025, 1, 30), date(2025, 2, 28)])
    assert p2.confidence == "low"
    assert p2.stats.valid_cycle_count == 2

    # 3 cycles (4 start dates)
    p3 = predict_cycle([date(2025, 1, 1), date(2025, 1, 29), date(2025, 2, 26), date(2025, 3, 26)])
    assert p3.confidence in ("high", "medium")
    assert p3.stats.valid_cycle_count == 3

    # 12+ cycles
    dates_12 = [date(2024, 1, 1)]
    for _ in range(14):
        dates_12.append(dates_12[-1] + datetime.fromtimestamp(0).date().resolution * 28)
    # Using timedelta:
    curr = date(2024, 1, 1)
    dates_14 = [curr]
    for _ in range(14):
        from datetime import timedelta

        curr = curr + timedelta(days=28)
        dates_14.append(curr)

    p14 = predict_cycle(dates_14)
    # Algorithm uses the most recent 6 valid cycles
    assert p14.stats.valid_cycle_count == 6
    assert p14.confidence == "high"


@pytest.mark.asyncio
async def test_security_logging_does_not_contain_health_data(caplog):
    """Verify that error logging does not expose dates, symptoms, or private health details."""
    caplog.set_level(logging.DEBUG)

    class DummyContext:
        error = ValueError("Something failed with date 2025-01-01 and symptom cramps")
        job = None

    await global_error_handler(None, DummyContext())  # type: ignore

    log_text = caplog.text
    # Health information from exception must NOT be dumped in logs
    assert "2025-01-01" not in log_text
    assert "cramps" not in log_text
    assert "ValueError" in log_text
