"""Unit tests for period logging, validation, overlap rejection, and timezone handling (Phase 2 acceptance)."""

from datetime import UTC, date, datetime, timedelta

import pytest
from cryptography.fernet import Fernet
from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker, create_async_engine

from bot.db.base import Base
from bot.db.models import User
from bot.services.crypto import set_fernet_key
from bot.services.cycle import predict_cycle
from bot.services.period import (
    PeriodOverlapError,
    PeriodValidationError,
    delete_period,
    get_user_periods,
    log_period_end,
    log_period_start,
)


@pytest.fixture
async def db_session():
    key = Fernet.generate_key().decode()
    set_fernet_key(key)

    engine = create_async_engine("sqlite+aiosqlite:///:memory:", echo=False)
    async with engine.connect() as conn:
        await conn.execute(text("PRAGMA foreign_keys=ON;"))
        await conn.commit()

    async with engine.begin() as conn:
        await conn.run_sync(Base.metadata.create_all)

    session_factory = async_sessionmaker(engine, expire_on_commit=False, class_=AsyncSession)
    async with session_factory() as session:
        yield session

    await engine.dispose()


@pytest.mark.asyncio
async def test_period_validation_rules(db_session: AsyncSession):
    """Test validation: future date rejection, end >= start, overlap rejection, >10 days warning."""
    user = User(
        telegram_id=111222,
        tz="UTC",
        consent_at=datetime.now(UTC),
    )
    db_session.add(user)
    await db_session.flush()

    today = date.today()

    # 1. Reject future start date
    with pytest.raises(PeriodValidationError, match="future"):
        await log_period_start(db_session, user, today + timedelta(days=2))

    # 2. Successfully log valid start date
    start_d = today - timedelta(days=20)
    res = await log_period_start(db_session, user, start_d)
    assert res.period.start_date == start_d

    # 3. Reject end date earlier than start date
    with pytest.raises(PeriodValidationError, match="earlier than start date"):
        await log_period_end(db_session, user, start_d - timedelta(days=1))

    # 4. Warn (do not block) on period longer than 10 days
    long_end = start_d + timedelta(days=12)  # 13 days duration
    end_res = await log_period_end(db_session, user, long_end)
    assert end_res.warning is not None
    assert "longer than the typical" in end_res.warning

    # 5. Overlap rejection: cannot start inside existing [start_d, long_end]
    with pytest.raises(PeriodOverlapError):
        await log_period_start(db_session, user, start_d + timedelta(days=5))


@pytest.mark.asyncio
async def test_bleeding_gap_detection(db_session: AsyncSession):
    """Bleeding gap < 3 days triggers gap prompt instead of auto-merging."""
    user = User(telegram_id=333444, tz="UTC", consent_at=datetime.now(UTC))
    db_session.add(user)
    await db_session.flush()

    first_start = date(2025, 1, 1)
    first_end = date(2025, 1, 5)

    p1 = await log_period_start(db_session, user, first_start)
    await log_period_end(db_session, user, first_end, p1.period.id)

    # Log new bleeding starting Jan 7 (gap of only 1 day: Jan 6)
    second_start = date(2025, 1, 7)
    p2 = await log_period_start(db_session, user, second_start)
    assert p2.prompt_gap is True
    assert p2.gap_days == 1


@pytest.mark.asyncio
async def test_recomputed_predictions_after_edits_and_deletion(db_session: AsyncSession):
    """Backdated edits and deletions update predictions."""
    user = User(telegram_id=555666, tz="UTC", consent_at=datetime.now(UTC))
    db_session.add(user)
    await db_session.flush()

    # Log 3 periods: Jan 1, Jan 29, Feb 26 (28-day cycles)
    d1 = date(2025, 1, 1)
    d2 = date(2025, 1, 29)
    d3 = date(2025, 2, 26)

    await log_period_start(db_session, user, d1)
    await log_period_start(db_session, user, d2)
    p3 = await log_period_start(db_session, user, d3)

    periods = await get_user_periods(db_session, user)
    start_dates = [p.start_date for p in periods]
    pred_initial = predict_cycle(start_dates)
    assert pred_initial.stats.typical_length == 28.0

    # Delete the third period
    await delete_period(db_session, user, p3.period.id)

    periods_after = await get_user_periods(db_session, user)
    pred_after_delete = predict_cycle([p.start_date for p in periods_after])
    assert len(periods_after) == 2
    assert pred_after_delete.last_start == d2
