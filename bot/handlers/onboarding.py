"""Persisted onboarding state machine for Orbit Cycle Bot."""

from __future__ import annotations

import contextlib
import logging
from datetime import date, timedelta
from typing import Any

from telegram import Update
from telegram.ext import (
    CallbackQueryHandler,
    CommandHandler,
    ContextTypes,
    MessageHandler,
    filters,
)

from bot.config import settings
from bot.db import session as db_session
from bot.handlers.onboarding_keyboards import (
    all_set_keyboard,
    approx_date_keyboard,
    calendar_keyboard,
    city_selection_keyboard,
    cycle_length_keyboard,
    language_choices_keyboard,
    language_keyboard,
    period_date_keyboard,
    privacy_keyboard,
    reminders_keyboard,
    remove_reply_keyboard,
    timezone_confirm_keyboard,
    timezone_location_reply_keyboard,
    timezone_options_inline_keyboard,
    welcome_keyboard,
)
from bot.i18n.strings import DISCLAIMER_SHORT, MESSAGES, get_str
from bot.services.cycle import predict_cycle
from bot.services.period import get_user_periods, log_period_start
from bot.services.reminders import schedule_user_reminder
from bot.services.timezone_lookup import lookup_timezone_from_coords, resolve_city_to_timezone
from bot.services.user import (
    get_or_create_user,
    get_user_by_telegram_id,
    get_user_today,
    grant_consent,
    update_timezone,
)

logger = logging.getLogger(__name__)


async def send_or_edit(
    update: Update,
    context: ContextTypes.DEFAULT_TYPE,
    text: str,
    reply_markup: Any = None,
    parse_mode: str | None = "Markdown",
) -> None:
    """Send a new message or edit existing message in place."""
    if update.callback_query and update.callback_query.message:
        try:
            await update.callback_query.edit_message_text(
                text=text,
                reply_markup=reply_markup,
                parse_mode=parse_mode,
            )
            return
        except Exception:
            pass

    chat_id = update.effective_chat.id if update.effective_chat else None
    if chat_id:
        await context.bot.send_message(
            chat_id=chat_id,
            text=text,
            reply_markup=reply_markup,
            parse_mode=parse_mode,
        )


async def render_step(
    step: str,
    user: Any,
    update: Update,
    context: ContextTypes.DEFAULT_TYPE,
    is_resume: bool = False,
) -> None:
    """Render the view and keyboard for a specific onboarding step."""
    prefix = get_str("onboarding_resume", lang=user.lang) + "\n\n" if is_resume else ""

    if step == "welcome":
        await send_or_edit(
            update,
            context,
            text=prefix + get_str("onboarding_welcome", lang=user.lang),
            reply_markup=welcome_keyboard(),
        )

    elif step == "privacy":
        await send_or_edit(
            update,
            context,
            text=prefix + get_str("onboarding_privacy", lang=user.lang),
            reply_markup=privacy_keyboard(),
            parse_mode=None,  # No markdown in serious legal/privacy text
        )

    elif step == "language":
        await send_or_edit(
            update,
            context,
            text=prefix + get_str("onboarding_language", lang=user.lang),
            reply_markup=language_keyboard(),
        )

    elif step == "timezone":
        # Location prompt using reply keyboard + inline fallback
        chat_id = update.effective_chat.id if update.effective_chat else None
        if chat_id:
            await context.bot.send_message(
                chat_id=chat_id,
                text=prefix + get_str("onboarding_timezone_location", lang=user.lang),
                reply_markup=timezone_location_reply_keyboard(),
            )
            await context.bot.send_message(
                chat_id=chat_id,
                text=get_str("onboarding_timezone_select_city", lang=user.lang),
                reply_markup=timezone_options_inline_keyboard(can_skip_lang=(len(MESSAGES) <= 1)),
            )

    elif step == "timezone_cities":
        await send_or_edit(
            update,
            context,
            text=prefix + get_str("onboarding_timezone_select_city", lang=user.lang),
            reply_markup=city_selection_keyboard(),
        )

    elif step == "period_date":
        await send_or_edit(
            update,
            context,
            text=prefix + get_str("onboarding_period_prompt", lang=user.lang),
            reply_markup=period_date_keyboard(),
        )

    elif step == "approx_date":
        await send_or_edit(
            update,
            context,
            text=prefix + get_str("onboarding_approx_prompt", lang=user.lang),
            reply_markup=approx_date_keyboard(),
        )

    elif step == "cycle_length":
        await send_or_edit(
            update,
            context,
            text=prefix + get_str("onboarding_cycle_length_prompt", lang=user.lang),
            reply_markup=cycle_length_keyboard(),
        )

    elif step == "reminders":
        await send_or_edit(
            update,
            context,
            text=prefix + get_str("onboarding_reminders_prompt", lang=user.lang),
            reply_markup=reminders_keyboard(),
        )

    elif step == "done":
        await render_all_set_card(user, update, context)


async def render_all_set_card(
    user: Any, update: Update, context: ContextTypes.DEFAULT_TYPE
) -> None:
    """Render final onboarding summary card with next period range and confidence."""
    async with db_session.get_session() as session:
        periods = await get_user_periods(session, user)

    if not periods:
        await send_or_edit(
            update,
            context,
            text=get_str("onboarding_not_tracking", lang=user.lang),
            reply_markup=all_set_keyboard(),
        )
        return

    today = get_user_today(user)
    start_dates = [p.start_date for p in periods]

    pred = predict_cycle(
        start_dates,
        today=today,
        user_typical_length=user.typical_cycle_length,
        is_approximate=user.is_approximate_period,
    )

    range_str = f"between {pred.next_period_range.start.strftime('%a, %b %d')} and {pred.next_period_range.end.strftime('%a, %b %d')}"

    if user.is_approximate_period or pred.confidence in ("very low", "low"):
        confidence_text = (
            "Low confidence — it gets better and more personalized with each cycle you log."
        )
    else:
        confidence_text = f"Confidence: {pred.confidence.capitalize()}."

    msg = (
        "All set.\n\n"
        f"Your next period is expected *{range_str}*.\n"
        f"_{confidence_text}_\n\n"
        f"{DISCLAIMER_SHORT}"
    )

    await send_or_edit(
        update,
        context,
        text=msg,
        reply_markup=all_set_keyboard(),
        parse_mode="Markdown",
    )


# --- Handlers ---


async def start_command(update: Update, context: ContextTypes.DEFAULT_TYPE) -> None:
    """Entrypoint: user sends /start."""
    if update.effective_user is None:
        return

    telegram_id = update.effective_user.id
    async with db_session.get_session() as session:
        user, _ = await get_or_create_user(session, telegram_id)

        # Auto-detect language if not set
        if update.effective_user.language_code and user.lang == "en":
            detected = update.effective_user.language_code[:2].lower()
            if detected in ("en", "de", "es", "fr"):
                user.lang = detected

        if user.onboarding_step == "done":
            # Completed onboarding: present main interactive dashboard
            from bot.handlers.menu import render_main_menu

            await render_main_menu(update, context, user, edit=False)
            return

        if user.onboarding_step in ("welcome", "declined"):
            user.onboarding_step = "welcome"
            await render_step("welcome", user, update, context, is_resume=False)
        else:
            # Resuming mid-setup
            await render_step(user.onboarding_step, user, update, context, is_resume=True)


async def location_handler(update: Update, context: ContextTypes.DEFAULT_TYPE) -> None:
    """Handle location message sent via reply keyboard."""
    if update.effective_message is None or update.effective_user is None:
        return

    message = update.effective_message
    loc = message.location

    # Privacy Rule 7: Ignore forwarded locations and live locations
    if message.forward_origin is not None or (
        loc and getattr(loc, "live_period", None) is not None
    ):
        return

    telegram_id = update.effective_user.id
    async with db_session.get_session() as session:
        user = await get_user_by_telegram_id(session, telegram_id)
        if user is None or user.onboarding_step != "timezone":
            # Ignore location when not on timezone step
            return

        # Privacy Rule 6: Try to delete location message, ignore failures
        with contextlib.suppress(Exception):
            await context.bot.delete_message(chat_id=message.chat_id, message_id=message.message_id)

        # Remove reply keyboard
        await context.bot.send_message(
            chat_id=message.chat_id,
            text=get_str("onboarding_location_deleted", lang=user.lang),
            reply_markup=remove_reply_keyboard(),
        )

        # Privacy Rule 4: Resolve offline, discard coordinates immediately
        lat = loc.latitude if loc else 0.0
        lon = loc.longitude if loc else 0.0
        tz_name = lookup_timezone_from_coords(lat, lon)

        if not tz_name:
            # Ocean or unresolved location
            await context.bot.send_message(
                chat_id=message.chat_id,
                text=get_str("onboarding_timezone_ocean", lang=user.lang),
                reply_markup=city_selection_keyboard(),
            )
            return

        # Store pending timezone in user_data memory only
        if context.user_data is not None:
            context.user_data["pending_tz"] = tz_name

        await context.bot.send_message(
            chat_id=message.chat_id,
            text=get_str("onboarding_timezone_confirm", lang=user.lang, zone=tz_name),
            reply_markup=timezone_confirm_keyboard(),
        )


async def text_handler(update: Update, context: ContextTypes.DEFAULT_TYPE) -> None:
    """Handle user text input (city names or mid-setup text messages)."""
    if update.effective_message is None or update.effective_user is None:
        return

    text = (update.effective_message.text or "").strip()
    if text.startswith("/"):
        return

    telegram_id = update.effective_user.id
    async with db_session.get_session() as session:
        user = await get_user_by_telegram_id(session, telegram_id)
        if user is None:
            return

        note_date_str = (
            context.user_data.get("awaiting_note_date") if context.user_data is not None else None
        )
        if note_date_str and user.onboarding_step == "done":
            if context.user_data is not None:
                context.user_data.pop("awaiting_note_date", None)
            note_date = date.fromisoformat(note_date_str)
            from bot.handlers.log import render_daily_log_menu
            from bot.services.daily_log import upsert_daily_log

            await upsert_daily_log(session, user, note_date, note=text.strip())
            if update.effective_message:
                await update.effective_message.reply_text(
                    get_str("log_note_saved", lang=user.lang, date=note_date.strftime("%a, %b %d")),
                    parse_mode="Markdown",
                )
            await render_daily_log_menu(update, context, user, log_date=note_date)
            return

        if user.onboarding_step == "timezone_city_text":
            resolved = resolve_city_to_timezone(text)
            if resolved:
                await update_timezone(session, user, resolved)
                user.onboarding_step = "period_date"
                await render_step("period_date", user, update, context)
            else:
                await update.effective_message.reply_text(
                    get_str("onboarding_timezone_invalid_city", lang=user.lang)
                )
            return

        if user.onboarding_step != "done":
            # Returning mid-setup: greet and resume
            await render_step(user.onboarding_step, user, update, context, is_resume=True)
            return

        from bot.handlers.menu import render_main_menu

        await render_main_menu(update, context, user, edit=False)


async def callback_handler(update: Update, context: ContextTypes.DEFAULT_TYPE) -> None:
    """Handle all namespaced 'ob:*' inline callbacks."""
    query = update.callback_query
    if query is None or update.effective_user is None:
        return

    await query.answer()
    data = query.data or ""
    if not data.startswith("ob:"):
        return

    telegram_id = update.effective_user.id
    parts = data.split(":")
    action = parts[1] if len(parts) > 1 else ""
    arg = parts[2] if len(parts) > 2 else ""

    async with db_session.get_session() as session:
        user = await get_user_by_telegram_id(session, telegram_id)
        if user is None:
            return

        # Back navigation
        if action == "back":
            target_step = arg
            if target_step == "language" and len(MESSAGES) <= 1:
                target_step = "privacy"
            # Clear ephemeral states
            if target_step in (
                "welcome",
                "privacy",
                "language",
                "timezone",
                "period_date",
                "cycle_length",
            ):
                user.onboarding_step = target_step
                await render_step(target_step, user, update, context)
            return

        # Welcome -> Privacy
        if action == "welcome" and arg == "next":
            user.onboarding_step = "privacy"
            await render_step("privacy", user, update, context)
            return

        # Consent decision
        if action == "consent":
            if arg == "agree":
                await grant_consent(session, user, settings.consent_version)
                if len(MESSAGES) <= 1:
                    user.onboarding_step = "timezone"
                    await render_step("timezone", user, update, context)
                else:
                    user.onboarding_step = "language"
                    await render_step("language", user, update, context)
            elif arg == "decline":
                await session.delete(user)
                await send_or_edit(
                    update,
                    context,
                    get_str("onboarding_consent_declined", lang=user.lang),
                    reply_markup=None,
                )
            return

        # Language selection
        if action == "lang":
            if arg == "yes":
                user.onboarding_step = "timezone"
                await render_step("timezone", user, update, context)
            elif arg == "choose":
                await send_or_edit(
                    update,
                    context,
                    "Choose language:",
                    reply_markup=language_choices_keyboard(),
                )
            return

        if action == "lang_set":
            user.lang = arg
            user.onboarding_step = "timezone"
            await render_step("timezone", user, update, context)
            return

        # Timezone choices
        if action == "tz":
            if arg == "choose_city":
                user.onboarding_step = "timezone_cities"
                await render_step("timezone_cities", user, update, context)
            elif arg == "type_city":
                user.onboarding_step = "timezone_city_text"
                await send_or_edit(
                    update,
                    context,
                    get_str("onboarding_timezone_type_prompt", lang=user.lang),
                )
            return

        if action == "tz_set":
            await update_timezone(session, user, arg)
            user.onboarding_step = "period_date"
            await render_step("period_date", user, update, context)
            return

        # Location lookup confirmation ("Looks like <zone>. Is that right?")
        if action == "tz_confirm":
            if arg == "yes":
                pending = (
                    context.user_data.get("pending_tz") if context.user_data else None
                ) or "UTC"
                await update_timezone(session, user, pending)
                user.onboarding_step = "period_date"
                await render_step("period_date", user, update, context)
            elif arg == "no":
                user.onboarding_step = "timezone_cities"
                await render_step("timezone_cities", user, update, context)
            return

        # Period start date
        today = get_user_today(user)
        if action == "pdate":
            if arg == "today":
                await log_period_start(session, user, today)
                user.onboarding_step = "cycle_length"
                await render_step("cycle_length", user, update, context)
            elif arg == "yesterday":
                await log_period_start(session, user, today - timedelta(days=1))
                user.onboarding_step = "cycle_length"
                await render_step("cycle_length", user, update, context)
            elif arg == "calendar":
                # Open calendar for current month
                await send_or_edit(
                    update,
                    context,
                    "Pick date:",
                    reply_markup=calendar_keyboard(today.year, today.month, today),
                )
            elif arg == "unknown":
                user.onboarding_step = "approx_date"
                await render_step("approx_date", user, update, context)
            elif arg == "not_tracking":
                user.predictions_paused = True
                user.onboarding_step = "done"
                await render_step("done", user, update, context)
            return

        # Calendar navigation & pick
        if action == "cal_nav":
            nav_year, nav_month = int(parts[2]), int(parts[3])
            await send_or_edit(
                update,
                context,
                "Pick date:",
                reply_markup=calendar_keyboard(nav_year, nav_month, today),
            )
            return

        if action == "pdate_pick":
            chosen = date.fromisoformat(arg)
            if chosen > today:
                await send_or_edit(
                    update,
                    context,
                    get_str("onboarding_future_date_error", lang=user.lang),
                    reply_markup=calendar_keyboard(today.year, today.month, today),
                )
                return
            await log_period_start(session, user, chosen)
            user.onboarding_step = "cycle_length"
            await render_step("cycle_length", user, update, context)
            return

        # Approximate date (2, 3, 4 weeks ago or placeholder)
        if action == "approx":
            user.is_approximate_period = True
            if arg == "placeholder":
                approx_d = today - timedelta(days=14)
            else:
                days_ago = int(arg)
                approx_d = today - timedelta(days=days_ago)

            await log_period_start(session, user, approx_d)
            user.onboarding_step = "cycle_length"
            await render_step("cycle_length", user, update, context)
            return

        # Usual cycle length
        if action == "clen":
            user.typical_cycle_length = int(arg.split("_")[0])
            user.onboarding_step = "reminders"
            await render_step("reminders", user, update, context)
            return

        # Reminders decision
        if action == "rem":
            if arg == "yes":
                user.reminders_on = True
                user.remind_days_before = 2
                schedule_user_reminder(context.job_queue, user)
            elif arg == "no":
                user.reminders_on = False

            user.onboarding_step = "done"
            await render_step("done", user, update, context)
            return

        # Done screen buttons
        if action == "done":
            if arg == "log":
                from bot.handlers.period import render_period_menu

                await render_period_menu(update, context, user)
            elif arg == "status":
                from bot.handlers.status import render_status_view

                await render_status_view(update, context, user)
            elif arg == "settings":
                from bot.handlers.settings import render_settings_view

                await render_settings_view(update, context, user)
            elif arg == "menu":
                from bot.handlers.menu import render_main_menu

                await render_main_menu(update, context, user, edit=True)
            return


def register_onboarding_handlers(application: Any) -> None:
    """Register onboarding command, callback, and location handlers."""
    application.add_handler(CommandHandler("start", start_command))
    application.add_handler(MessageHandler(filters.LOCATION, location_handler))
    application.add_handler(CallbackQueryHandler(callback_handler, pattern=r"^ob:"))
    application.add_handler(MessageHandler(filters.TEXT & ~filters.COMMAND, text_handler), group=2)
