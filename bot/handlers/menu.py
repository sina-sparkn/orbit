"""Main Menu and Dashboard handlers for OrbitCycleBot."""

from __future__ import annotations

from typing import Any

from telegram import Update
from telegram.ext import CallbackQueryHandler, CommandHandler, ContextTypes

from bot.config import settings
from bot.db.session import get_session
from bot.handlers.keyboards import back_to_menu_keyboard, main_menu_keyboard
from bot.i18n.strings import get_str
from bot.services.cycle import predict_cycle
from bot.services.period import get_user_periods
from bot.services.user import get_user_by_telegram_id, get_user_today


async def render_main_menu(
    update: Update,
    context: ContextTypes.DEFAULT_TYPE,
    user: Any,
    edit: bool = False,
) -> None:
    """Render the central dashboard with current rhythm status and quick actions."""
    async with get_session() as session:
        periods = await get_user_periods(session, user)

    today = get_user_today(user)
    today_str = today.strftime("%a, %b %d")

    if periods and not user.is_pregnant and not user.predictions_paused:
        start_dates = [p.start_date for p in periods]
        pred = predict_cycle(
            start_dates,
            today=today,
            user_typical_length=user.typical_cycle_length,
            is_approximate=user.is_approximate_period,
            is_teen=user.is_teen,
        )
        cycle_day = f"Day {(today - pred.last_start).days + 1}"
        if pred.is_late:
            next_period = f"Late by {pred.days_late}d (expected {pred.next_period_range.end.strftime('%b %d')})"
        else:
            next_period = pred.next_period_range.format_range()

        text = get_str(
            "main_menu_title",
            lang=user.lang,
            today=today_str,
            cycle_day=cycle_day,
            next_period=next_period,
        )
    else:
        text = get_str(
            "main_menu_not_tracking",
            lang=user.lang,
            today=today_str,
        )

    markup = main_menu_keyboard(lang=user.lang)

    if edit and update.callback_query and update.callback_query.message:
        try:
            await update.callback_query.edit_message_text(
                text=text,
                reply_markup=markup,
                parse_mode="Markdown",
            )
            return
        except Exception:
            pass

    chat_id = update.effective_chat.id if update.effective_chat else None
    if chat_id:
        await context.bot.send_message(
            chat_id=chat_id,
            text=text,
            reply_markup=markup,
            parse_mode="Markdown",
        )


async def menu_command(update: Update, context: ContextTypes.DEFAULT_TYPE) -> None:
    """Handle /menu: open main dashboard."""
    if update.effective_user is None:
        return

    telegram_id = update.effective_user.id
    async with get_session() as session:
        user = await get_user_by_telegram_id(session, telegram_id)
        if user is None or not user.has_consented:
            chat_id = update.effective_chat.id if update.effective_chat else None
            if chat_id:
                await context.bot.send_message(
                    chat_id=chat_id,
                    text="Please start with /start to set up your privacy preferences first.",
                )
            return

        await render_main_menu(update, context, user, edit=False)


async def help_command(update: Update, context: ContextTypes.DEFAULT_TYPE) -> None:
    """Handle /help: explanation of prediction principles and privacy guarantees."""
    if update.effective_user is None:
        return

    telegram_id = update.effective_user.id
    async with get_session() as session:
        user = await get_user_by_telegram_id(session, telegram_id)
        lang = user.lang if user else "en"

    text = get_str("help_title", lang=lang)
    markup = back_to_menu_keyboard(lang=lang)

    chat_id = update.effective_chat.id if update.effective_chat else None
    if chat_id:
        await context.bot.send_message(
            chat_id=chat_id,
            text=text,
            reply_markup=markup,
            parse_mode="Markdown",
        )


async def menu_callback_handler(update: Update, context: ContextTypes.DEFAULT_TYPE) -> None:
    """Handle navigation clicks from main menu."""
    query = update.callback_query
    if query is None or update.effective_user is None:
        return

    await query.answer()
    data = query.data or ""
    telegram_id = update.effective_user.id

    async with get_session() as session:
        user = await get_user_by_telegram_id(session, telegram_id)
        if user is None:
            return

        if data == "menu_home":
            await render_main_menu(update, context, user, edit=True)
            return

        if data == "menu_period":
            from bot.handlers.period import render_period_menu

            await render_period_menu(update, context, user)
            return

        if data == "menu_daily_log":
            from bot.handlers.log import render_daily_log_menu

            await render_daily_log_menu(update, context, user)
            return

        if data == "menu_status":
            from bot.handlers.status import render_status_view

            await render_status_view(update, context, user)
            return

        if data == "menu_stats":
            from bot.handlers.status import render_stats_view

            await render_stats_view(update, context, user)
            return

        if data == "menu_history":
            from bot.handlers.status import render_history_view

            await render_history_view(update, context, user)
            return

        if data == "menu_settings":
            from bot.handlers.settings import render_settings_view

            await render_settings_view(update, context, user)
            return

        if data == "menu_help":
            await query.edit_message_text(
                text=get_str("help_title", lang=user.lang),
                reply_markup=back_to_menu_keyboard(lang=user.lang),
                parse_mode="Markdown",
            )
            return

        if data == "menu_privacy":
            version = user.consent_version or settings.consent_version
            await query.edit_message_text(
                text=get_str("privacy_policy", lang=user.lang, version=version),
                reply_markup=back_to_menu_keyboard(lang=user.lang),
                parse_mode="Markdown",
            )
            return


def register_menu_handlers(application: Any) -> None:
    """Register menu and help handlers."""
    application.add_handler(CommandHandler("menu", menu_command))
    application.add_handler(CommandHandler("help", help_command))
    application.add_handler(CallbackQueryHandler(menu_callback_handler, pattern=r"^menu_"))
