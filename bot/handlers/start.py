"""Onboarding, GDPR consent gate, and timezone setup handlers."""

from __future__ import annotations

from datetime import date

from telegram import Update
from telegram.ext import (
    CallbackQueryHandler,
    CommandHandler,
    ContextTypes,
    MessageHandler,
    filters,
)

from bot.config import settings
from bot.db.session import get_session
from bot.handlers.keyboards import (
    consent_keyboard,
    quick_date_keyboard,
    recent_dates_keyboard,
    timezone_keyboard,
)
from bot.i18n.strings import get_str
from bot.services.period import log_period_start
from bot.services.reminders import schedule_user_reminder
from bot.services.user import (
    get_or_create_user,
    get_user_by_telegram_id,
    get_user_today,
    grant_consent,
    update_timezone,
    validate_timezone,
)


async def start_command(update: Update, context: ContextTypes.DEFAULT_TYPE) -> None:
    """Handle /start command with consent gate."""
    if update.effective_user is None or update.effective_message is None:
        return

    telegram_id = update.effective_user.id

    async with get_session() as session:
        user, _ = await get_or_create_user(session, telegram_id)

        if not user.has_consented:
            text = get_str("welcome_consent", lang=user.lang)
            await update.effective_message.reply_text(
                text=text,
                reply_markup=consent_keyboard(),
                parse_mode="Markdown",
            )
            return

        # Already consented user
        help_text = (
            "👋 Welcome back to *Orbit*!\n\n"
            "Here are the commands you can use:\n"
            "• /period_start — Log the start of a period\n"
            "• /period_end — Log the end of a period\n"
            "• /status — View where you are in your cycle and upcoming estimates\n"
            "• /history — View past cycle lengths\n"
            "• /stats — Detailed cycle statistics & variability\n"
            "• /log — Daily symptoms, flow intensity & mood\n"
            "• /edit — Manage or delete logged entries\n"
            "• /settings — Adjust timezone and reminder preferences\n"
            "• /privacy — Privacy policy and your data rights\n"
            "• /export — Download all your data as JSON\n"
            "• /delete_my_data — Permanently erase all your records"
        )
        await update.effective_message.reply_text(
            text=help_text,
            parse_mode="Markdown",
        )


async def consent_callback(update: Update, context: ContextTypes.DEFAULT_TYPE) -> None:
    """Handle user response to consent prompt."""
    query = update.callback_query
    if query is None or update.effective_user is None:
        return

    await query.answer()
    telegram_id = update.effective_user.id
    action = query.data

    async with get_session() as session:
        user, _ = await get_or_create_user(session, telegram_id)

        if action == "consent_decline":
            # No health data stored before consent, cleanup user record
            await session.delete(user)
            await query.edit_message_text(
                text=get_str("consent_declined_msg", lang=user.lang),
                parse_mode="Markdown",
            )
            return

        if action == "consent_agree":
            await grant_consent(session, user, settings.consent_version)
            await query.edit_message_text(
                text=get_str("consent_accepted_msg", lang=user.lang),
                parse_mode="Markdown",
            )
            await context.bot.send_message(
                chat_id=telegram_id,
                text=get_str("select_timezone", lang=user.lang),
                reply_markup=timezone_keyboard(),
                parse_mode="Markdown",
            )


async def timezone_callback(update: Update, context: ContextTypes.DEFAULT_TYPE) -> None:
    """Handle timezone selection from keyboard."""
    query = update.callback_query
    if query is None or update.effective_user is None:
        return

    await query.answer()
    data = query.data or ""
    telegram_id = update.effective_user.id

    if data == "tz_custom":
        if context.user_data is not None:
            context.user_data["awaiting_tz"] = True
        await query.edit_message_text(
            "Please type your IANA timezone name (e.g. `Europe/Berlin`, `America/New_York`, `UTC`):",
            parse_mode="Markdown",
        )
        return

    tz_name = data.removeprefix("tz_")

    async with get_session() as session:
        user = await get_user_by_telegram_id(session, telegram_id)
        if user is None:
            return

        ok = await update_timezone(session, user, tz_name)
        if not ok:
            await query.edit_message_text(get_str("invalid_timezone", lang=user.lang))
            return

        today = get_user_today(user)
        await query.edit_message_text(
            text=get_str("timezone_saved", lang=user.lang, tz=tz_name),
            reply_markup=quick_date_keyboard("onboard_pstart", today),
            parse_mode="Markdown",
        )


async def custom_timezone_text(update: Update, context: ContextTypes.DEFAULT_TYPE) -> None:
    """Handle text input when user types a timezone."""
    if (
        update.effective_message is None
        or update.effective_user is None
        or context.user_data is None
        or not context.user_data.get("awaiting_tz")
    ):
        return

    tz_text = (update.effective_message.text or "").strip()
    telegram_id = update.effective_user.id

    if not validate_timezone(tz_text):
        await update.effective_message.reply_text(
            "❌ Invalid timezone name. Please make sure it's a valid IANA timezone (e.g. `Europe/London`, `America/Chicago`, `UTC`):",
            parse_mode="Markdown",
        )
        return

    context.user_data["awaiting_tz"] = False

    async with get_session() as session:
        user = await get_user_by_telegram_id(session, telegram_id)
        if user is None:
            return

        await update_timezone(session, user, tz_text)
        today = get_user_today(user)
        await update.effective_message.reply_text(
            text=get_str("timezone_saved", lang=user.lang, tz=tz_text),
            reply_markup=quick_date_keyboard("onboard_pstart", today),
            parse_mode="Markdown",
        )


async def onboard_period_start_callback(update: Update, context: ContextTypes.DEFAULT_TYPE) -> None:
    """Handle date selection for initial period during onboarding."""
    query = update.callback_query
    if query is None or update.effective_user is None:
        return

    await query.answer()
    data = query.data or ""
    telegram_id = update.effective_user.id

    if data == "onboard_pstart_custom":
        async with get_session() as session:
            user = await get_user_by_telegram_id(session, telegram_id)
            today = get_user_today(user) if user else date.today()
        await query.edit_message_text(
            "Select from recent dates:",
            reply_markup=recent_dates_keyboard("onboard_pstart", today, days_back=14),
        )
        return

    date_str = data.removeprefix("onboard_pstart_")
    try:
        chosen_date = date.fromisoformat(date_str)
    except ValueError:
        await query.edit_message_text("Invalid date selected.")
        return

    async with get_session() as session:
        user = await get_user_by_telegram_id(session, telegram_id)
        if user is None or not user.has_consented:
            return

        await log_period_start(session, user, chosen_date)
        schedule_user_reminder(context.job_queue, user)

        reply = (
            f"✅ Logged period start on *{chosen_date.strftime('%b %d, %Y')}*.\n\n"
            "🎉 Onboarding complete! You can view your cycle predictions anytime with /status."
        )
        await query.edit_message_text(text=reply, parse_mode="Markdown")


def register_start_handlers(application) -> None:
    """Register all onboarding and consent handlers."""
    application.add_handler(CommandHandler("start", start_command))
    application.add_handler(
        CallbackQueryHandler(consent_callback, pattern=r"^consent_(agree|decline)$")
    )
    application.add_handler(CallbackQueryHandler(timezone_callback, pattern=r"^tz_"))
    application.add_handler(
        CallbackQueryHandler(onboard_period_start_callback, pattern=r"^onboard_pstart_")
    )
    application.add_handler(
        MessageHandler(filters.TEXT & ~filters.COMMAND, custom_timezone_text),
        group=1,
    )
