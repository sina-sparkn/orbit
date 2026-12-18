"""Comprehensive tests for Orbit onboarding state machine and privacy compliance."""

import logging
from contextlib import asynccontextmanager
from datetime import UTC, date, datetime, timedelta
from unittest.mock import AsyncMock, MagicMock

import pytest
from cryptography.fernet import Fernet
from sqlalchemy import select, text
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker, create_async_engine
from telegram import Chat, Message, Update
from telegram import User as TgUser

from bot.db.base import Base
from bot.db.models import Period, User
from bot.handlers.onboarding import (
    callback_handler,
    location_handler,
    render_all_set_card,
    start_command,
    text_handler,
)
from bot.services.crypto import set_fernet_key
from bot.services.timezone_lookup import lookup_timezone_from_coords


@pytest.fixture
async def db_session(tmp_path, monkeypatch):
    """Temporary SQLite test database fixture with table creation."""
    key = Fernet.generate_key().decode()
    set_fernet_key(key)

    db_file = tmp_path / "test_orbit.db"
    engine = create_async_engine(f"sqlite+aiosqlite:///{db_file}", echo=False)
    async with engine.connect() as conn:
        await conn.execute(text("PRAGMA foreign_keys=ON;"))
        await conn.commit()

    async with engine.begin() as conn:
        await conn.run_sync(Base.metadata.create_all)

    session_factory = async_sessionmaker(engine, expire_on_commit=False, class_=AsyncSession)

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


def make_tg_update(user_id=12345, text=None, callback_data=None, location=None):
    """Helper to construct fake Telegram Update objects."""
    tg_user = TgUser(id=user_id, is_bot=False, first_name="Test", language_code="en")
    chat = Chat(id=user_id, type="private")

    update = MagicMock(spec=Update)
    update.effective_user = tg_user
    update.effective_chat = chat

    message = MagicMock(spec=Message)
    message.chat_id = user_id
    message.message_id = 999
    message.chat = chat
    message.from_user = tg_user
    message.text = text
    message.location = location
    message.forward_origin = None
    message.forward_date = None
    message.reply_text = AsyncMock()

    update.effective_message = message

    if callback_data:
        cb = MagicMock()
        cb.id = "cb_123"
        cb.data = callback_data
        cb.message = message
        cb.from_user = tg_user
        cb.answer = AsyncMock()
        cb.edit_message_text = AsyncMock()
        update.callback_query = cb
    else:
        update.callback_query = None

    return update


def make_context():
    context = MagicMock()
    context.bot = MagicMock()
    context.bot.send_message = AsyncMock()
    context.bot.delete_message = AsyncMock()
    context.job_queue = MagicMock()
    context.user_data = {}
    return context


@pytest.mark.asyncio
async def test_full_happy_path_onboarding(db_session, monkeypatch):
    """Happy path: /start -> privacy -> consent -> language -> timezone -> period -> cycle -> reminders -> done."""
    # session automatically overridden by db_session fixture

    uid = 1001
    ctx = make_context()

    # 1. /start
    u1 = make_tg_update(user_id=uid, text="/start")
    await start_command(u1, ctx)
    assert ctx.bot.send_message.call_count >= 1

    # 2. Tap Continue on Welcome
    u2 = make_tg_update(user_id=uid, callback_data="ob:welcome:next")
    await callback_handler(u2, ctx)

    # 3. Tap I agree on Privacy
    u3 = make_tg_update(user_id=uid, callback_data="ob:consent:agree")
    await callback_handler(u3, ctx)

    # 4. Tap Yes on Language
    u4 = make_tg_update(user_id=uid, callback_data="ob:lang:yes")
    await callback_handler(u4, ctx)

    # 5. Tap Choose city -> select Berlin
    u5 = make_tg_update(user_id=uid, callback_data="ob:tz:choose_city")
    await callback_handler(u5, ctx)
    u6 = make_tg_update(user_id=uid, callback_data="ob:tz_set:Europe/Berlin")
    await callback_handler(u6, ctx)

    # 6. Tap Today for period start
    u7 = make_tg_update(user_id=uid, callback_data="ob:pdate:today")
    await callback_handler(u7, ctx)

    # 7. Select cycle length 29 days
    u8 = make_tg_update(user_id=uid, callback_data="ob:clen:29")
    await callback_handler(u8, ctx)

    # 8. Tap Yes for reminders
    u9 = make_tg_update(user_id=uid, callback_data="ob:rem:yes")
    await callback_handler(u9, ctx)

    # Verify user state in DB
    user = (await db_session.execute(select(User).where(User.telegram_id == uid))).scalar_one()
    assert user.onboarding_step == "done"
    assert user.consent_at is not None
    assert user.tz == "Europe/Berlin"
    assert user.typical_cycle_length == 29
    assert user.reminders_on is True

    # Verify period was saved
    periods = (
        (await db_session.execute(select(Period).where(Period.user_id == user.id))).scalars().all()
    )
    assert len(periods) == 1
    assert periods[0].start_date == date.today()


@pytest.mark.asyncio
async def test_declining_consent_leaves_zero_health_rows(db_session, monkeypatch):
    """Declining consent records no health rows."""
    # session automatically overridden by db_session fixture

    uid = 1002
    ctx = make_context()

    # /start -> welcome:next -> consent:decline
    await start_command(make_tg_update(user_id=uid, text="/start"), ctx)
    await callback_handler(make_tg_update(user_id=uid, callback_data="ob:welcome:next"), ctx)
    await callback_handler(make_tg_update(user_id=uid, callback_data="ob:consent:decline"), ctx)

    db_session.expire_all()
    user = (
        await db_session.execute(select(User).where(User.telegram_id == uid))
    ).scalar_one_or_none()
    assert user is None


def test_timezone_coordinates_lookup_and_ocean_fallback():
    """Coordinates lookup resolves offline; ocean falls back gracefully."""
    # Berlin coordinates
    tz_berlin = lookup_timezone_from_coords(52.52, 13.405)
    assert tz_berlin == "Europe/Berlin"

    # Mexico City coordinates
    tz_mexico = lookup_timezone_from_coords(19.4326, -99.1332)
    assert tz_mexico == "America/Mexico_City"

    # Coordinates in deep ocean return None so bot can fall back gracefully
    tz_ocean = lookup_timezone_from_coords(0.0, 0.0)
    assert tz_ocean is None


@pytest.mark.asyncio
async def test_location_handler_ignores_forwarded_and_live(db_session, monkeypatch):
    """Forwarded and live locations are ignored per privacy rules."""
    # session automatically overridden by db_session fixture

    uid = 1003
    ctx = make_context()

    user = User(telegram_id=uid, onboarding_step="timezone", consent_at=datetime.now(UTC))
    db_session.add(user)
    await db_session.commit()

    # 1. Forwarded location
    loc = MagicMock()
    loc.latitude = 52.52
    loc.longitude = 13.405
    loc.live_period = None

    u_fwd = make_tg_update(user_id=uid, location=loc)
    u_fwd.effective_message.forward_origin = MagicMock()  # Mark forwarded
    await location_handler(u_fwd, ctx)
    assert ctx.bot.delete_message.call_count == 0  # Was ignored

    # 2. Live location
    loc_live = MagicMock()
    loc_live.latitude = 52.52
    loc_live.longitude = 13.405
    loc_live.live_period = 3600

    u_live = make_tg_update(user_id=uid, location=loc_live)
    await location_handler(u_live, ctx)
    assert ctx.bot.delete_message.call_count == 0  # Was ignored


@pytest.mark.asyncio
async def test_location_handler_processes_valid_location_and_confirms(db_session, monkeypatch):
    """Valid location prompts 'Looks like <zone>. Is that right?' and confirmation works."""
    # session automatically overridden by db_session fixture

    uid = 1004
    ctx = make_context()

    user = User(telegram_id=uid, onboarding_step="timezone", consent_at=datetime.now(UTC))
    db_session.add(user)
    await db_session.commit()

    loc = MagicMock()
    loc.latitude = 52.52
    loc.longitude = 13.405
    loc.live_period = None

    u_loc = make_tg_update(user_id=uid, location=loc)
    await location_handler(u_loc, ctx)

    # Deletion was attempted
    assert ctx.bot.delete_message.call_count == 1
    # Confirmation prompt sent
    assert "Europe/Berlin" in ctx.user_data["pending_tz"]

    # Tap Yes on confirmation
    u_confirm = make_tg_update(user_id=uid, callback_data="ob:tz_confirm:yes")
    await callback_handler(u_confirm, ctx)

    db_session.expire_all()
    refreshed_user = (
        await db_session.execute(select(User).where(User.telegram_id == uid))
    ).scalar_one()
    assert refreshed_user.tz == "Europe/Berlin"
    assert refreshed_user.onboarding_step == "period_date"


@pytest.mark.asyncio
async def test_invalid_timezone_city_retries_then_succeeds(db_session, monkeypatch):
    """Typing an unknown city prompts a friendly retry, valid city succeeds."""
    # session automatically overridden by db_session fixture

    uid = 1005
    ctx = make_context()

    user = User(telegram_id=uid, onboarding_step="timezone_city_text", consent_at=datetime.now(UTC))
    db_session.add(user)
    await db_session.commit()

    # 1. Invalid city
    u_inv = make_tg_update(user_id=uid, text="AtlantisUnknownCity")
    await text_handler(u_inv, ctx)
    u_inv.effective_message.reply_text.assert_called_once()
    assert "could not find that city" in u_inv.effective_message.reply_text.call_args[0][0]

    # 2. Valid city
    u_val = make_tg_update(user_id=uid, text="Berlin")
    await text_handler(u_val, ctx)

    db_session.expire_all()
    refreshed = (await db_session.execute(select(User).where(User.telegram_id == uid))).scalar_one()
    assert refreshed.tz == "Europe/Berlin"
    assert refreshed.onboarding_step == "period_date"


@pytest.mark.asyncio
async def test_i_do_not_remember_approximate_date_and_low_confidence(db_session, monkeypatch):
    """'I do not remember' records an approximate date and triggers low confidence label."""
    # session automatically overridden by db_session fixture

    uid = 1006
    ctx = make_context()

    user = User(
        telegram_id=uid, onboarding_step="period_date", tz="UTC", consent_at=datetime.now(UTC)
    )
    db_session.add(user)
    await db_session.commit()

    # Tap 'I do not remember'
    await callback_handler(make_tg_update(user_id=uid, callback_data="ob:pdate:unknown"), ctx)
    db_session.expire_all()
    refreshed = (await db_session.execute(select(User).where(User.telegram_id == uid))).scalar_one()
    assert refreshed.onboarding_step == "approx_date"

    # Tap 'About 3 weeks ago' (21 days)
    await callback_handler(make_tg_update(user_id=uid, callback_data="ob:approx:21"), ctx)
    db_session.expire_all()
    refreshed2 = (
        await db_session.execute(select(User).where(User.telegram_id == uid))
    ).scalar_one()
    assert refreshed2.is_approximate_period is True
    assert refreshed2.onboarding_step == "cycle_length"

    # Verify period date
    periods = (
        (await db_session.execute(select(Period).where(Period.user_id == user.id))).scalars().all()
    )
    assert len(periods) == 1
    assert periods[0].start_date == date.today() - timedelta(days=21)


@pytest.mark.asyncio
async def test_resume_onboarding_mid_setup(db_session, monkeypatch):
    """Dropping off at any step and sending a message resumes with 'Welcome back, let's continue'."""
    # session automatically overridden by db_session fixture

    uid = 1007
    ctx = make_context()

    # User left at cycle_length step
    user = User(
        telegram_id=uid,
        onboarding_step="cycle_length",
        tz="UTC",
        consent_at=datetime.now(UTC),
    )
    db_session.add(user)
    await db_session.commit()

    # User returns and types "hello"
    u_ret = make_tg_update(user_id=uid, text="hello")
    await text_handler(u_ret, ctx)

    assert ctx.bot.send_message.call_count == 1
    sent_text = ctx.bot.send_message.call_args[1]["text"]
    assert "Welcome back, let's continue." in sent_text
    assert "usual cycle" in sent_text


@pytest.mark.asyncio
async def test_back_button_navigation(db_session, monkeypatch):
    """Back button moves user back to the preceding step."""
    # session automatically overridden by db_session fixture

    uid = 1008
    ctx = make_context()

    user = User(telegram_id=uid, onboarding_step="reminders", consent_at=datetime.now(UTC))
    db_session.add(user)
    await db_session.commit()

    # Tap Back to cycle_length
    await callback_handler(make_tg_update(user_id=uid, callback_data="ob:back:cycle_length"), ctx)

    db_session.expire_all()
    refreshed = (await db_session.execute(select(User).where(User.telegram_id == uid))).scalar_one()
    assert refreshed.onboarding_step == "cycle_length"


@pytest.mark.asyncio
async def test_summary_card_shows_range_never_single_date(db_session, monkeypatch):
    """Summary card presents a date range and never a single point date."""
    # session automatically overridden by db_session fixture

    uid = 1009
    ctx = make_context()

    user = User(
        telegram_id=uid,
        onboarding_step="done",
        tz="UTC",
        consent_at=datetime.now(UTC),
        typical_cycle_length=28,
    )
    db_session.add(user)
    await db_session.commit()

    p = Period(user_id=user.id)
    p.start_date = date.today() - timedelta(days=10)
    db_session.add(p)
    await db_session.commit()

    u = make_tg_update(user_id=uid)
    await render_all_set_card(user, u, ctx)

    sent_text = ctx.bot.send_message.call_args[1]["text"]
    assert "between" in sent_text
    assert "and" in sent_text
    assert "Estimate only, not medical advice or contraception" in sent_text


@pytest.mark.asyncio
async def test_sensitive_fields_encrypted_at_rest(db_session, monkeypatch):
    """Period start date is stored encrypted in raw SQL table."""
    # session automatically overridden by db_session fixture

    uid = 1010
    ctx = make_context()

    user = User(
        telegram_id=uid, onboarding_step="period_date", tz="UTC", consent_at=datetime.now(UTC)
    )
    db_session.add(user)
    await db_session.commit()

    # Log period
    today = date.today()
    await callback_handler(make_tg_update(user_id=uid, callback_data="ob:pdate:today"), ctx)

    # Check raw SQL column
    res = await db_session.execute(
        text("SELECT start_date_enc FROM periods WHERE user_id = :uid"), {"uid": user.id}
    )
    raw_val = res.scalar_one()
    assert today.isoformat() not in raw_val
    assert len(raw_val) > 40  # Fernet token


@pytest.mark.asyncio
async def test_no_health_data_or_coordinates_in_logs(db_session, monkeypatch, caplog):
    """Verify that logging captures contain NO coordinates, NO dates, NO notes."""
    # session automatically overridden by db_session fixture
    caplog.set_level(logging.DEBUG)

    uid = 1011
    ctx = make_context()

    user = User(telegram_id=uid, onboarding_step="timezone", consent_at=datetime.now(UTC))
    db_session.add(user)
    await db_session.commit()

    # Process location
    loc = MagicMock()
    loc.latitude = 52.52001
    loc.longitude = 13.40495
    loc.live_period = None

    u_loc = make_tg_update(user_id=uid, location=loc)
    await location_handler(u_loc, ctx)

    logs = caplog.text
    # Coordinates must NEVER appear in logs
    assert "52.52001" not in logs
    assert "13.40495" not in logs


@pytest.mark.asyncio
async def test_coordinates_never_stored_in_database(db_session, monkeypatch):
    """Verify coordinates are never stored in any DB table."""
    uid = 1012
    ctx = make_context()

    user = User(telegram_id=uid, onboarding_step="timezone", consent_at=datetime.now(UTC))
    db_session.add(user)
    await db_session.commit()

    loc = MagicMock()
    loc.latitude = 52.52001
    loc.longitude = 13.40495
    loc.live_period = None

    u_loc = make_tg_update(user_id=uid, location=loc)
    await location_handler(u_loc, ctx)

    # Confirm timezone
    await callback_handler(make_tg_update(user_id=uid, callback_data="ob:tz_confirm:yes"), ctx)

    db_session.expire_all()
    # Check users table schema and row
    res = await db_session.execute(
        text("SELECT * FROM users WHERE telegram_id = :tid"), {"tid": uid}
    )
    row = res.mappings().one()
    # Ensure no coordinate column exists and no coordinate value in any column
    for col_name, col_val in row.items():
        assert "lat" not in col_name.lower()
        assert "lon" not in col_name.lower()
        assert "coord" not in col_name.lower()
        if isinstance(col_val, (str, float)):
            assert "52.52" not in str(col_val)
            assert "13.40" not in str(col_val)


@pytest.mark.asyncio
async def test_ocean_coordinates_fallback_gracefully(db_session, monkeypatch):
    """Coordinates in the ocean fall back to city selection gracefully."""
    uid = 1013
    ctx = make_context()

    user = User(telegram_id=uid, onboarding_step="timezone", consent_at=datetime.now(UTC))
    db_session.add(user)
    await db_session.commit()

    # Mid-Atlantic Ocean coordinates
    loc = MagicMock()
    loc.latitude = 0.0
    loc.longitude = -30.0
    loc.live_period = None

    u_loc = make_tg_update(user_id=uid, location=loc)
    await location_handler(u_loc, ctx)

    # Bot should send fallback message with city selection keyboard
    sent_calls = ctx.bot.send_message.call_args_list
    assert len(sent_calls) >= 2  # remove reply keyboard + ocean prompt
    ocean_call = sent_calls[-1]
    assert "could not find a timezone" in ocean_call[1]["text"]
    assert ocean_call[1]["reply_markup"] is not None


@pytest.mark.asyncio
async def test_location_message_deletion_failure_does_not_crash(db_session, monkeypatch):
    """If deleting the user's location message fails (e.g. Telegram permissions), the flow continues safely."""
    uid = 1014
    ctx = make_context()
    ctx.bot.delete_message.side_effect = Exception("Telegram API error: Message can't be deleted")

    user = User(telegram_id=uid, onboarding_step="timezone", consent_at=datetime.now(UTC))
    db_session.add(user)
    await db_session.commit()

    loc = MagicMock()
    loc.latitude = 52.52
    loc.longitude = 13.405
    loc.live_period = None

    u_loc = make_tg_update(user_id=uid, location=loc)
    # Should not raise exception
    await location_handler(u_loc, ctx)

    assert "pending_tz" in ctx.user_data
    assert ctx.user_data["pending_tz"] == "Europe/Berlin"


@pytest.mark.asyncio
async def test_timezone_confirmation_choose_another_returns_to_cities(db_session, monkeypatch):
    """Tapping 'Choose another' on timezone confirmation returns user to city list."""
    uid = 1015
    ctx = make_context()

    user = User(telegram_id=uid, onboarding_step="timezone", consent_at=datetime.now(UTC))
    db_session.add(user)
    await db_session.commit()

    # Tap 'Choose another' (ob:tz_confirm:no)
    u_no = make_tg_update(user_id=uid, callback_data="ob:tz_confirm:no")
    await callback_handler(u_no, ctx)

    db_session.expire_all()
    refreshed = (await db_session.execute(select(User).where(User.telegram_id == uid))).scalar_one()
    assert refreshed.onboarding_step == "timezone_cities"


@pytest.mark.asyncio
async def test_declining_location_and_selecting_city(db_session, monkeypatch):
    """User declines location button and picks a city from buttons directly."""
    uid = 1016
    ctx = make_context()

    user = User(telegram_id=uid, onboarding_step="timezone", consent_at=datetime.now(UTC))
    db_session.add(user)
    await db_session.commit()

    # Tap "Choose a city" callback
    u_city_menu = make_tg_update(user_id=uid, callback_data="ob:tz:choose_city")
    await callback_handler(u_city_menu, ctx)

    db_session.expire_all()
    refreshed = (await db_session.execute(select(User).where(User.telegram_id == uid))).scalar_one()
    assert refreshed.onboarding_step == "timezone_cities"

    # Select Mexico City
    u_mexico = make_tg_update(user_id=uid, callback_data="ob:tz_set:America/Mexico_City")
    await callback_handler(u_mexico, ctx)

    db_session.expire_all()
    refreshed2 = (
        await db_session.execute(select(User).where(User.telegram_id == uid))
    ).scalar_one()
    assert refreshed2.tz == "America/Mexico_City"
    assert refreshed2.onboarding_step == "period_date"


@pytest.mark.asyncio
async def test_skip_language_step_when_only_english_available(db_session, monkeypatch):
    """When only English exists, consenting skips language directly to timezone, and back returns to privacy."""
    uid = 1017
    ctx = make_context()

    user = User(telegram_id=uid, onboarding_step="privacy")
    db_session.add(user)
    await db_session.commit()

    # Tap 'I agree and continue'
    await callback_handler(make_tg_update(user_id=uid, callback_data="ob:consent:agree"), ctx)
    db_session.expire_all()
    refreshed = (await db_session.execute(select(User).where(User.telegram_id == uid))).scalar_one()
    assert refreshed.onboarding_step == "timezone"

    # Tap Back from timezone (targets language or privacy when single language)
    await callback_handler(make_tg_update(user_id=uid, callback_data="ob:back:language"), ctx)
    db_session.expire_all()
    refreshed_back = (
        await db_session.execute(select(User).where(User.telegram_id == uid))
    ).scalar_one()
    assert refreshed_back.onboarding_step == "privacy"


@pytest.mark.asyncio
async def test_more_than_a_month_ago_approximate_date(db_session, monkeypatch):
    """'More than a month ago' logs an approximate date ~35 days ago with low confidence flag."""
    uid = 1018
    ctx = make_context()

    user = User(
        telegram_id=uid, onboarding_step="approx_date", tz="UTC", consent_at=datetime.now(UTC)
    )
    db_session.add(user)
    await db_session.commit()

    # Tap 'More than a month ago' (35 days)
    await callback_handler(make_tg_update(user_id=uid, callback_data="ob:approx:35"), ctx)

    db_session.expire_all()
    refreshed = (await db_session.execute(select(User).where(User.telegram_id == uid))).scalar_one()
    assert refreshed.is_approximate_period is True
    assert refreshed.onboarding_step == "cycle_length"

    periods = (
        (await db_session.execute(select(Period).where(Period.user_id == user.id))).scalars().all()
    )
    assert len(periods) == 1
    assert periods[0].start_date == date.today() - timedelta(days=35)


@pytest.mark.asyncio
async def test_not_tracking_right_now_pauses_predictions(db_session, monkeypatch):
    """'Not tracking right now' ends onboarding with predictions_paused=True and graceful exit message."""
    uid = 1019
    ctx = make_context()

    user = User(
        telegram_id=uid, onboarding_step="period_date", tz="UTC", consent_at=datetime.now(UTC)
    )
    db_session.add(user)
    await db_session.commit()

    # Tap 'Not tracking right now'
    u_not = make_tg_update(user_id=uid, callback_data="ob:pdate:not_tracking")
    await callback_handler(u_not, ctx)

    db_session.expire_all()
    refreshed = (await db_session.execute(select(User).where(User.telegram_id == uid))).scalar_one()
    assert refreshed.predictions_paused is True
    assert refreshed.onboarding_step == "done"

    # Message sent should be graceful exit copy without prediction range
    sent_text = u_not.callback_query.edit_message_text.call_args[1]["text"]
    assert "start tracking your period anytime" in sent_text
