"""Privacy, data export, data erasure, and prediction pausing handlers (Phase 7)."""

from __future__ import annotations

import io
import json

from telegram import Update
from telegram.ext import CallbackQueryHandler, CommandHandler, ContextTypes

from bot.config import settings
from bot.db.session import get_session
from bot.handlers.keyboards import confirmation_keyboard
from bot.i18n.strings import get_str
from bot.services.reminders import cancel_user_reminder, schedule_user_reminder
from bot.services.user import (
    delete_user_data,
    export_user_data,
    get_user_by_telegram_id,
)


async def privacy_command(update: Update, context: ContextTypes.DEFAULT_TYPE) -> None:
    """Handle /privacy: show policy summary, retention period, and consent version."""
    if update.effective_user is None or update.effective_message is None:
        return

    telegram_id = update.effective_user.id
    async with get_session() as session:
        user = await get_user_by_telegram_id(session, telegram_id)
        version = user.consent_version if user else settings.consent_version
        lang = user.lang if user else "en"

        text = get_str("privacy_policy", lang=lang, version=version or settings.consent_version)
        await update.effective_message.reply_text(text=text, parse_mode="Markdown")


async def export_command(update: Update, context: ContextTypes.DEFAULT_TYPE) -> None:
    """Handle /export: send the user all their decrypted data as a JSON file."""
    if update.effective_user is None or update.effective_message is None:
        return

    telegram_id = update.effective_user.id
    async with get_session() as session:
        user = await get_user_by_telegram_id(session, telegram_id)
        if user is None or not user.has_consented:
            await update.effective_message.reply_text("No data found to export.")
            return

        data = await export_user_data(session, user)
        json_bytes = json.dumps(data, indent=2).encode("utf-8")
        bio = io.BytesIO(json_bytes)
        bio.name = f"orbit_cycle_export_{telegram_id}.json"

        await update.effective_message.reply_document(
            document=bio,
            caption=get_str("export_caption", lang=user.lang),
        )


async def delete_my_data_command(update: Update, context: ContextTypes.DEFAULT_TYPE) -> None:
    """Handle /delete_my_data: request explicit confirmation."""
    if update.effective_user is None or update.effective_message is None:
        return

    telegram_id = update.effective_user.id
    async with get_session() as session:
        user = await get_user_by_telegram_id(session, telegram_id)
        if user is None:
            await update.effective_message.reply_text("No records found for your account.")
            return

        await update.effective_message.reply_text(
            text=get_str("delete_confirm_prompt", lang=user.lang),
            reply_markup=confirmation_keyboard("deldata"),
            parse_mode="Markdown",
        )


async def delete_data_callback(update: Update, context: ContextTypes.DEFAULT_TYPE) -> None:
    """Execute or cancel permanent data deletion."""
    query = update.callback_query
    if query is None or update.effective_user is None:
        return

    await query.answer()
    data = query.data or ""
    telegram_id = update.effective_user.id

    if data == "deldata_no":
        await query.edit_message_text(get_str("delete_cancelled"))
        return

    if data == "deldata_yes":
        # Remove any scheduled reminder job
        cancel_user_reminder(context.job_queue, telegram_id)

        async with get_session() as session:
            user = await get_user_by_telegram_id(session, telegram_id)
            if user is not None:
                await delete_user_data(session, user)

        await query.edit_message_text(
            get_str("delete_confirmed"),
            parse_mode="Markdown",
        )


async def pause_command(update: Update, context: ContextTypes.DEFAULT_TYPE) -> None:
    """Handle /pause: stop reminders without deleting records."""
    if update.effective_user is None or update.effective_message is None:
        return

    telegram_id = update.effective_user.id
    async with get_session() as session:
        user = await get_user_by_telegram_id(session, telegram_id)
        if user is None:
            return

        user.reminders_on = False
        cancel_user_reminder(context.job_queue, telegram_id)
        await update.effective_message.reply_text(get_str("paused_msg", lang=user.lang))


async def pause_predictions_command(update: Update, context: ContextTypes.DEFAULT_TYPE) -> None:
    """Handle /pause_predictions: pause cycle calculations."""
    if update.effective_user is None or update.effective_message is None:
        return

    telegram_id = update.effective_user.id
    async with get_session() as session:
        user = await get_user_by_telegram_id(session, telegram_id)
        if user is None:
            return

        user.predictions_paused = True
        await update.effective_message.reply_text(get_str("predictions_paused_msg", lang=user.lang))


async def resume_predictions_command(update: Update, context: ContextTypes.DEFAULT_TYPE) -> None:
    """Handle /resume_predictions: resume cycle calculations."""
    if update.effective_user is None or update.effective_message is None:
        return

    telegram_id = update.effective_user.id
    async with get_session() as session:
        user = await get_user_by_telegram_id(session, telegram_id)
        if user is None:
            return

        user.predictions_paused = False
        schedule_user_reminder(context.job_queue, user)
        await update.effective_message.reply_text(
            get_str("predictions_resumed_msg", lang=user.lang)
        )


def register_privacy_handlers(application) -> None:
    """Register privacy, export, deletion, and pause handlers."""
    application.add_handler(CommandHandler("privacy", privacy_command))
    application.add_handler(CommandHandler("export", export_command))
    application.add_handler(CommandHandler("delete_my_data", delete_my_data_command))
    application.add_handler(CommandHandler("pause", pause_command))
    application.add_handler(CommandHandler("pause_predictions", pause_predictions_command))
    application.add_handler(CommandHandler("resume_predictions", resume_predictions_command))
    application.add_handler(CallbackQueryHandler(delete_data_callback, pattern=r"^deldata_"))
