"""Settings, notification scheduling, and preference management handler."""

from __future__ import annotations

from datetime import time
from typing import Any

from telegram import Update
from telegram.ext import CallbackQueryHandler, CommandHandler, ContextTypes

from bot.db import session as db_session
from bot.handlers.keyboards import (
    language_selection_keyboard,
    reminder_days_keyboard,
    reminder_time_keyboard,
    settings_keyboard,
    timezone_keyboard,
)
from bot.i18n.strings import get_str
from bot.services.reminders import cancel_user_reminder, schedule_user_reminder
from bot.services.user import get_user_by_telegram_id, update_timezone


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


async def render_settings_view(
    update: Update, context: ContextTypes.DEFAULT_TYPE, user: Any
) -> None:
    """Render the settings and preferences dashboard."""
    await send_or_edit(
        update,
        context,
        text=get_str("settings_menu", lang=user.lang),
        reply_markup=settings_keyboard(user),
    )


async def settings_command(update: Update, context: ContextTypes.DEFAULT_TYPE) -> None:
    """Handle /settings command."""
    if update.effective_user is None:
        return

    telegram_id = update.effective_user.id
    async with db_session.get_session() as session:
        user = await get_user_by_telegram_id(session, telegram_id)
        if user is None or not user.has_consented:
            await send_or_edit(update, context, "Please run /start first.")
            return

        await render_settings_view(update, context, user)


async def settings_callback(update: Update, context: ContextTypes.DEFAULT_TYPE) -> None:
    """Process settings callbacks."""
    query = update.callback_query
    if query is None or update.effective_user is None:
        return

    await query.answer()
    data = query.data or ""
    telegram_id = update.effective_user.id

    async with db_session.get_session() as session:
        user = await get_user_by_telegram_id(session, telegram_id)
        if user is None:
            return

        # 1. Timezone picker
        if data == "set_tz":
            await query.edit_message_text(
                get_str("select_timezone", lang=user.lang),
                reply_markup=timezone_keyboard(),
                parse_mode="Markdown",
            )
            return

        if data.startswith("tz_"):
            tz_name = data.removeprefix("tz_")
            if tz_name != "custom":
                await update_timezone(session, user, tz_name)
                if user.reminders_on and not user.is_pregnant:
                    schedule_user_reminder(context.job_queue, user)
                await session.flush()
                await render_settings_view(update, context, user)
                return

        # 2. Language selection
        if data == "set_lang":
            await query.edit_message_text(
                get_str("select_language", lang=user.lang),
                reply_markup=language_selection_keyboard(),
                parse_mode="Markdown",
            )
            return

        if data.startswith("lang_"):
            new_lang = data.removeprefix("lang_")
            user.lang = new_lang
            await session.flush()
            await render_settings_view(update, context, user)
            return

        # 3. Reminder time selection
        if data == "set_remind_time":
            await query.edit_message_text(
                get_str("select_remind_time", lang=user.lang),
                reply_markup=reminder_time_keyboard(),
                parse_mode="Markdown",
            )
            return

        if data.startswith("remtime_"):
            time_str = data.removeprefix("remtime_")
            hh, mm = map(int, time_str.split(":"))
            user.remind_time = time(hh, mm)
            if user.reminders_on and not user.is_pregnant:
                schedule_user_reminder(context.job_queue, user)
            await session.flush()
            await render_settings_view(update, context, user)
            return

        # 4. Reminder days before selection
        if data == "set_remind_days":
            await query.edit_message_text(
                get_str("select_remind_days", lang=user.lang),
                reply_markup=reminder_days_keyboard(),
                parse_mode="Markdown",
            )
            return

        if data.startswith("remdays_"):
            days = int(data.removeprefix("remdays_"))
            user.remind_days_before = days
            if user.reminders_on and not user.is_pregnant:
                schedule_user_reminder(context.job_queue, user)
            await session.flush()
            await render_settings_view(update, context, user)
            return

        # 5. Toggles
        if data == "toggle_reminders":
            user.reminders_on = not user.reminders_on
            if user.reminders_on and not user.is_pregnant:
                schedule_user_reminder(context.job_queue, user)
            else:
                cancel_user_reminder(context.job_queue, telegram_id)

        elif data == "toggle_fertile":
            user.fertile_msgs_on = not user.fertile_msgs_on

        elif data == "toggle_teen":
            user.is_teen = not user.is_teen

        elif data == "toggle_pregnancy":
            user.is_pregnant = not user.is_pregnant
            if user.is_pregnant:
                cancel_user_reminder(context.job_queue, telegram_id)
            elif user.reminders_on:
                schedule_user_reminder(context.job_queue, user)

        elif data == "toggle_pause_pred":
            user.predictions_paused = not user.predictions_paused
            if user.predictions_paused:
                cancel_user_reminder(context.job_queue, telegram_id)
            elif user.reminders_on and not user.is_pregnant:
                schedule_user_reminder(context.job_queue, user)

        await session.flush()
        await render_settings_view(update, context, user)


def register_settings_handlers(application: Any) -> None:
    """Register settings handlers."""
    application.add_handler(CommandHandler("settings", settings_command))
    application.add_handler(
        CallbackQueryHandler(
            settings_callback,
            pattern=r"^(set_tz|tz_.*|set_lang|lang_.*|set_remind_time|remtime_.*|set_remind_days|remdays_.*|toggle_.*)$",
        )
    )
