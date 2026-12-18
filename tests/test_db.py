"""Tests for database operations, encryption at rest, and cascade deletion."""

from datetime import UTC, date, datetime

import pytest
from cryptography.fernet import Fernet
from sqlalchemy import select, text
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker, create_async_engine

from bot.db.base import Base
from bot.db.models import DailyLog, Period, User
from bot.services.crypto import set_fernet_key


@pytest.fixture
async def async_db():
    """In-memory SQLite async database for isolation."""
    key = Fernet.generate_key().decode()
    set_fernet_key(key)

    engine = create_async_engine(
        "sqlite+aiosqlite:///:memory:",
        echo=False,
    )

    # Enable foreign keys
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
async def test_encryption_at_rest_and_cascade_deletion(async_db: AsyncSession):
    """Verify sensitive columns are encrypted in raw DB and ON DELETE CASCADE clears all rows."""
    # 1. Create user
    user = User(
        telegram_id=987654321,
        tz="Europe/Berlin",
        consent_at=datetime.now(UTC),
        consent_version="1.0",
    )
    async_db.add(user)
    await async_db.flush()

    # 2. Add period with encrypted dates
    period = Period(user_id=user.id)
    period.start_date = date(2025, 2, 1)
    period.end_date = date(2025, 2, 6)
    async_db.add(period)

    # 3. Add daily log with encrypted fields
    log = DailyLog(user_id=user.id)
    log.log_date = date(2025, 2, 1)
    log.flow = "medium"
    log.symptoms = ["cramps", "headache"]
    log.mood = "calm"
    log.note = "First day of cycle"
    async_db.add(log)

    await async_db.commit()

    # 4. Check raw database storage to prove encryption at rest
    raw_res = await async_db.execute(text("SELECT start_date_enc, end_date_enc FROM periods"))
    row = raw_res.first()
    assert row is not None
    assert "2025-02-01" not in row[0]  # Raw date is NOT stored in plain text
    assert "2025-02-06" not in row[1]

    raw_log = await async_db.execute(
        text("SELECT log_date_enc, flow_enc, symptoms_enc, note_enc FROM daily_logs")
    )
    l_row = raw_log.first()
    assert l_row is not None
    assert "2025-02-01" not in l_row[0]
    assert "medium" not in l_row[1]
    assert "cramps" not in l_row[2]
    assert "First day of cycle" not in l_row[3]

    # 5. Access via ORM to verify transparent decryption
    res_period = (
        await async_db.execute(select(Period).where(Period.user_id == user.id))
    ).scalar_one()
    assert res_period.start_date == date(2025, 2, 1)
    assert res_period.end_date == date(2025, 2, 6)

    res_log = (
        await async_db.execute(select(DailyLog).where(DailyLog.user_id == user.id))
    ).scalar_one()
    assert res_log.log_date == date(2025, 2, 1)
    assert res_log.flow == "medium"
    assert res_log.symptoms == ["cramps", "headache"]
    assert res_log.note == "First day of cycle"

    # 6. Test ON DELETE CASCADE
    await async_db.delete(user)
    await async_db.commit()

    # Ensure zero residual rows in users, periods, and daily_logs
    assert (await async_db.execute(select(User))).scalars().all() == []
    assert (await async_db.execute(select(Period))).scalars().all() == []
    assert (await async_db.execute(select(DailyLog))).scalars().all() == []


def test_alembic_base_and_onboarding_migrations_upgrade_and_downgrade(tmp_path, monkeypatch):
    """Test that 0001_initial base migration and 0002_onboarding_state upgrade and downgrade cleanly."""
    from alembic import command
    from alembic.config import Config

    from bot.config import settings

    db_file = tmp_path / "test_alembic.db"
    db_url = f"sqlite+aiosqlite:///{db_file}"
    monkeypatch.setattr(settings, "db_url", db_url)

    cfg = Config("alembic.ini")
    cfg.set_main_option("sqlalchemy.url", db_url)

    # 1. Upgrade from empty database to 0001_initial
    command.upgrade(cfg, "0001_initial")

    # 2. Upgrade to head (0002_onboarding_state)
    command.upgrade(cfg, "head")

    # 3. Downgrade step-by-step
    command.downgrade(cfg, "0001_initial")
    command.downgrade(cfg, "base")
