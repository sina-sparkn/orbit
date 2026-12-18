"""Tests for Orbit UX, Main Menu dashboard, daily notes, interactive calendars, and settings."""

from contextlib import asynccontextmanager
from datetime import UTC, date, datetime, time, timedelta
from unittest.mock import AsyncMock, MagicMock

import pytest
from cryptography.fernet import Fernet
from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker, create_async_engine
from telegram import Chat, Message, Update
from telegram import User as TgUser

from bot.db.base import Base
from bot.db.models import Period, User
from bot.handlers.log import (
    flow_callback,
    log_command,
    log_menu_callback,
    symptom_callback,
)
from bot.handlers.menu import help_command, menu_command
from bot.handlers.onboarding import text_handler
from bot.handlers.period import (
    edit_period_end_callback,
    period_end_command,
    period_start_callback,
    period_start_command,
)
from bot.handlers.settings import settings_callback
from bot.services.crypto import set_fernet_key


@pytest.fixture
async def db_session(tmp_path, monkeypatch):
    """Temporary SQLite test database fixture."""
    key = Fernet.generate_key().decode()
    set_fernet_key(key)

    db_file = tmp_path / "test_orbit_ux.db"
    engine = create_async_engine(f"sqlite+aiosqlite:///{db_file}", echo=False)
    async with engine.connect() as conn:
        await conn.execute(text("PRAGMA foreign_keys=ON;"))
        await conn.commit()

    async with engine.begin() as conn:
        await conn.run_sync(Base.metadata.create_all)

    session_factory = async_sessionmaker(engine, expire_on_commit=False, class_=AsyncSession)

    monkeypatch.setattr("bot.db.session._session_factory", session_factory)
    monkeypatch.setattr("bot.db.session._engine", engine)

    @asynccontextmanager
    async def override_get_session():
        async with session_factory() as sess:
            try:
                yield sess
                await sess.commit()
            except Exception:
                await sess.rollback()
                raise

    monkeypatch.setattr("bot.db.session.get_session", override_get_session)

    async with session_factory() as sess:
        yield sess

    await engine.dispose()


def make_tg_update(user_id=20001, text=None, callback_data=None):
    tg_user = TgUser(id=user_id, is_bot=False, first_name="UxTester", language_code="en")
    chat = Chat(id=user_id, type="private")

    update = MagicMock(spec=Update)
    update.effective_user = tg_user
    update.effective_chat = chat

    message = MagicMock(spec=Message)
    message.chat_id = user_id
    message.message_id = 123
    message.chat = chat
    message.from_user = tg_user
    message.text = text
    message.forward_origin = None
    message.reply_text = AsyncMock()

    update.effective_message = message

    if callback_data:
        cb = MagicMock()
        cb.id = "cb_ux"
        cb.data = callback_data
        cb.message = message
        cb.from_user = tg_user
        cb.answer = AsyncMock()
        cb.edit_message_text = AsyncMock()
        cb.edit_message_reply_markup = AsyncMock()
        update.callback_query = cb
    else:
        update.callback_query = None

    return update


def make_context():
    ctx = MagicMock()
    ctx.bot = MagicMock()
    ctx.bot.send_message = AsyncMock()
    ctx.bot.edit_message_text = AsyncMock()
    ctx.job_queue = MagicMock()
    ctx.user_data = {}
    return ctx


@pytest.mark.asyncio
async def test_main_menu_dashboard_and_help(db_session):
    """Test /menu and /help commands."""
    uid = 20001
    ctx = make_context()

    user = User(
        telegram_id=uid,
        tz="UTC",
        consent_at=datetime.now(UTC),
        onboarding_step="done",
    )
    db_session.add(user)
    # Add a period 10 days ago
    p = Period(user_id=user.id)
    p.start_date = date.today() - timedelta(days=10)
    user.periods.append(p)
    await db_session.commit()

    # 1. /menu command
    u_menu = make_tg_update(user_id=uid, text="/menu")
    await menu_command(u_menu, ctx)
    ctx.bot.send_message.assert_called_once()
    menu_text = ctx.bot.send_message.call_args[1]["text"]
    assert "Orbit Dashboard" in menu_text
    assert "Day 11" in menu_text

    # 2. /help command
    ctx.bot.send_message.reset_mock()
    u_help = make_tg_update(user_id=uid, text="/help")
    await help_command(u_help, ctx)
    ctx.bot.send_message.assert_called_once()
    help_text = ctx.bot.send_message.call_args[1]["text"]
    assert "How Orbit Works" in help_text
    assert "not medical advice" in help_text.lower()


@pytest.mark.asyncio
async def test_daily_log_symptoms_flow_and_note(db_session):
    """Test interactive daily logging: flow setting, symptom multi-toggle, and text note capture."""
    uid = 20002
    ctx = make_context()

    user = User(
        telegram_id=uid,
        tz="UTC",
        consent_at=datetime.now(UTC),
        onboarding_step="done",
    )
    db_session.add(user)
    await db_session.commit()

    # 1. Open /log
    u_log = make_tg_update(user_id=uid, text="/log")
    await log_command(u_log, ctx)
    ctx.bot.send_message.assert_called_once()
    assert "Daily Log" in ctx.bot.send_message.call_args[1]["text"]

    # 2. Set flow to 'medium'
    u_flow = make_tg_update(user_id=uid, callback_data="logflow_today_medium")
    await flow_callback(u_flow, ctx)

    # 3. Toggle symptom 'cramps'
    u_sym1 = make_tg_update(user_id=uid, callback_data="logsymptom_today_cramps")
    await symptom_callback(u_sym1, ctx)
    u_sym1.callback_query.edit_message_reply_markup.assert_called_once()

    # 4. Toggle symptom 'fatigue'
    u_sym2 = make_tg_update(user_id=uid, callback_data="logsymptom_today_fatigue")
    await symptom_callback(u_sym2, ctx)

    # 5. Capture note: user clicks 'Add Note'
    u_note_btn = make_tg_update(user_id=uid, callback_data="logmenu_note_today")
    await log_menu_callback(u_note_btn, ctx)
    assert ctx.user_data.get("awaiting_note_date") == date.today().isoformat()

    # User types note in chat
    u_note_msg = make_tg_update(user_id=uid, text="Feeling energized this morning, rested well.")
    await text_handler(u_note_msg, ctx)
    assert "awaiting_note_date" not in ctx.user_data

    # Verify DB: query fresh session without expiring in-place
    async with db_session.bind.connect():
        from bot.services.daily_log import get_daily_log

        fresh_entry = await get_daily_log(db_session, user, date.today())
        assert fresh_entry is not None
        assert fresh_entry.flow == "medium"
        assert "cramps" in fresh_entry.symptoms
        assert "fatigue" in fresh_entry.symptoms
        assert fresh_entry.note == "Feeling energized this morning, rested well."


@pytest.mark.asyncio
async def test_interactive_period_start_calendar_picker(db_session):
    """Test interactive calendar selection for logging period start."""
    uid = 20003
    ctx = make_context()

    user = User(
        telegram_id=uid,
        tz="UTC",
        consent_at=datetime.now(UTC),
        onboarding_step="done",
    )
    db_session.add(user)
    await db_session.commit()

    # 1. /period_start
    u_start = make_tg_update(user_id=uid, text="/period_start")
    await period_start_command(u_start, ctx)
    ctx.bot.send_message.assert_called_once()

    # 2. Pick custom date -> shows calendar
    u_custom = make_tg_update(user_id=uid, callback_data="pstart_custom")
    await period_start_callback(u_custom, ctx)
    u_custom.callback_query.edit_message_text.assert_called_once()
    assert "Pick period start date:" in u_custom.callback_query.edit_message_text.call_args[0][0]

    # 3. Select a date from calendar (e.g. 5 days ago)
    target_d = date.today() - timedelta(days=5)
    u_pick = make_tg_update(user_id=uid, callback_data=f"pstart_cal_pick_{target_d.isoformat()}")
    await period_start_callback(u_pick, ctx)

    # Verify via get_user_periods
    from bot.services.period import get_user_periods

    periods = await get_user_periods(db_session, user)
    assert len(periods) == 1
    assert periods[0].start_date == target_d


@pytest.mark.asyncio
async def test_period_end_ongoing_detection_and_edit(db_session):
    """Test ongoing period prompt and setting end date via /edit."""
    uid = 20004
    ctx = make_context()

    user = User(
        telegram_id=uid,
        tz="UTC",
        consent_at=datetime.now(UTC),
        onboarding_step="done",
    )
    db_session.add(user)
    # Ongoing period started 4 days ago
    p = Period(user_id=user.id)
    p.start_date = date.today() - timedelta(days=4)
    user.periods.append(p)
    await db_session.commit()

    # 1. Call /period_end -> recognizes ongoing period
    u_end = make_tg_update(user_id=uid, text="/period_end")
    await period_end_command(u_end, ctx)
    prompt_text = ctx.bot.send_message.call_args[1]["text"]
    assert "started on" in prompt_text
    assert "4 days ago" in prompt_text

    # 2. Set end date for that period via editend
    end_d = date.today() - timedelta(days=1)
    u_editend = make_tg_update(
        user_id=uid, callback_data=f"editend_pick_{p.id}_{end_d.isoformat()}"
    )
    await edit_period_end_callback(u_editend, ctx)

    from bot.services.period import get_user_periods

    refreshed_periods = await get_user_periods(db_session, user)
    assert len(refreshed_periods) == 1
    assert refreshed_periods[0].end_date == end_d


@pytest.mark.asyncio
async def test_settings_customization(db_session):
    """Test updating settings: language, reminder time, notice days, and predictions pause."""
    uid = 20005
    ctx = make_context()

    user = User(
        telegram_id=uid,
        tz="UTC",
        consent_at=datetime.now(UTC),
        onboarding_step="done",
        reminders_on=True,
    )
    db_session.add(user)
    await db_session.commit()

    # 1. Change language to 'de'
    u_lang = make_tg_update(user_id=uid, callback_data="lang_de")
    await settings_callback(u_lang, ctx)

    # 2. Change reminder time to 20:00
    u_time = make_tg_update(user_id=uid, callback_data="remtime_20:00")
    await settings_callback(u_time, ctx)

    # 3. Change notice days to 1 day before
    u_days = make_tg_update(user_id=uid, callback_data="remdays_1")
    await settings_callback(u_days, ctx)

    # 4. Toggle predictions pause
    u_pause = make_tg_update(user_id=uid, callback_data="toggle_pause_pred")
    await settings_callback(u_pause, ctx)

    import bot.db.session as session_module

    async with session_module.get_session() as fresh_sess:
        from bot.services.user import get_user_by_telegram_id

        refreshed_user = await get_user_by_telegram_id(fresh_sess, uid)
        assert refreshed_user is not None
        assert refreshed_user.lang == "de"
        assert refreshed_user.remind_time == time(20, 0)
        assert refreshed_user.remind_days_before == 1
        assert refreshed_user.predictions_paused is True
