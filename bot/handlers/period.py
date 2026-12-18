"""Period start, period end, and period edit handlers."""

from __future__ import annotations

from datetime import date
from typing import Any

from telegram import InlineKeyboardButton, InlineKeyboardMarkup, Update
from telegram.ext import CallbackQueryHandler, CommandHandler, ContextTypes

from bot.db.session import get_session
from bot.handlers.keyboards import (
    back_to_menu_keyboard,
    calendar_keyboard,
    period_menu_keyboard,
    quick_date_keyboard,
)
from bot.i18n.strings import DISCLAIMER_SHORT, get_str
from bot.services.period import (
    PeriodOverlapError,
    PeriodValidationError,
    delete_period,
    get_user_periods,
    log_period_end,
    log_period_start,
)
from bot.services.reminders import schedule_user_reminder
from bot.services.user import get_user_by_telegram_id, get_user_today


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


async def render_period_menu(update: Update, context: ContextTypes.DEFAULT_TYPE, user: Any) -> None:
    """Show the period management hub."""
    async with get_session() as session:
        periods = await get_user_periods(session, user)

    has_ongoing = any(p.end_date is None for p in periods)
    text = get_str("period_menu_prompt", lang=user.lang)
    markup = period_menu_keyboard(has_ongoing=has_ongoing, lang=user.lang)
    await send_or_edit(update, context, text=text, reply_markup=markup)


async def period_start_command(update: Update, context: ContextTypes.DEFAULT_TYPE) -> None:
    """Handle /period_start command."""
    if update.effective_user is None:
        return

    telegram_id = update.effective_user.id
    async with get_session() as session:
        user = await get_user_by_telegram_id(session, telegram_id)
        if user is None or not user.has_consented:
            await send_or_edit(
                update,
                context,
                "Please run /start first to provide consent before logging health data.",
            )
            return

        today = get_user_today(user)
        await send_or_edit(
            update,
            context,
            text=get_str("period_start_prompt", lang=user.lang),
            reply_markup=quick_date_keyboard("pstart", today, lang=user.lang),
        )


async def period_end_command(update: Update, context: ContextTypes.DEFAULT_TYPE) -> None:
    """Handle /period_end command."""
    if update.effective_user is None:
        return

    telegram_id = update.effective_user.id
    async with get_session() as session:
        user = await get_user_by_telegram_id(session, telegram_id)
        if user is None or not user.has_consented:
            await send_or_edit(
                update,
                context,
                "Please run /start first to provide consent before logging health data.",
            )
            return

        periods = await get_user_periods(session, user)
        if not periods:
            await send_or_edit(
                update,
                context,
                "You haven't logged any period starts yet. Use /period_start first.",
                reply_markup=back_to_menu_keyboard(lang=user.lang),
            )
            return

        today = get_user_today(user)
        ongoing = [p for p in periods if p.end_date is None]
        if ongoing:
            latest = ongoing[-1]
            days_ago = (today - latest.start_date).days
            prompt_text = get_str(
                "period_end_prompt_ongoing",
                lang=user.lang,
                start_date=latest.start_date.strftime("%a, %b %d"),
                days_ago=days_ago,
            )
        else:
            prompt_text = get_str("period_end_prompt", lang=user.lang)

        await send_or_edit(
            update,
            context,
            text=prompt_text,
            reply_markup=quick_date_keyboard("pend", today, lang=user.lang),
        )


async def period_start_callback(update: Update, context: ContextTypes.DEFAULT_TYPE) -> None:
    """Process date selection for period start."""
    query = update.callback_query
    if query is None or update.effective_user is None:
        return

    await query.answer()
    data = query.data or ""
    telegram_id = update.effective_user.id

    async with get_session() as session:
        user = await get_user_by_telegram_id(session, telegram_id)
        if user is None or not user.has_consented:
            return
        today = get_user_today(user)

        if data == "pstart_menu":
            await send_or_edit(
                update,
                context,
                text=get_str("period_start_prompt", lang=user.lang),
                reply_markup=quick_date_keyboard("pstart", today, lang=user.lang),
            )
            return

        if data == "pstart_custom":
            await query.edit_message_text(
                "Pick period start date:",
                reply_markup=calendar_keyboard(today.year, today.month, today, prefix="pstart_cal"),
            )
            return

        # Calendar navigation or cancel
        if data.startswith("pstart_cal_nav_"):
            parts = data.split("_")
            y, m = int(parts[3]), int(parts[4])
            await query.edit_message_text(
                "Pick period start date:",
                reply_markup=calendar_keyboard(y, m, today, prefix="pstart_cal"),
            )
            return

        if data in ("pstart_cal_cancel", "pstart_cal_noop"):
            if data == "pstart_cal_cancel":
                await render_period_menu(update, context, user)
            return

        if data.startswith("pstart_cal_pick_"):
            date_str = data.removeprefix("pstart_cal_pick_")
        else:
            date_str = data.removeprefix("pstart_")

        try:
            chosen_date = date.fromisoformat(date_str)
        except ValueError:
            await query.edit_message_text("Invalid date format.")
            return

        try:
            result = await log_period_start(session, user, chosen_date)
            schedule_user_reminder(context.job_queue, user)
        except PeriodOverlapError as err:
            await query.edit_message_text(
                f"❌ {err}",
                reply_markup=back_to_menu_keyboard(lang=user.lang),
            )
            return
        except PeriodValidationError as err:
            await query.edit_message_text(
                f"❌ {err}",
                reply_markup=back_to_menu_keyboard(lang=user.lang),
            )
            return

        msg = get_str("period_saved", lang=user.lang, date=chosen_date.strftime("%a, %b %d, %Y"))
        if result.prompt_gap:
            msg += "\n\n" + get_str("gap_prompt", lang=user.lang, gap=result.gap_days)

        msg += f"\n\n{DISCLAIMER_SHORT}"

        action_buttons = [
            [
                InlineKeyboardButton(
                    get_str("btn_my_cycle", lang=user.lang), callback_data="menu_status"
                ),
                InlineKeyboardButton(
                    get_str("btn_daily_log", lang=user.lang), callback_data="menu_daily_log"
                ),
            ],
            [
                InlineKeyboardButton(
                    get_str("btn_back_to_menu", lang=user.lang), callback_data="menu_home"
                )
            ],
        ]
        await query.edit_message_text(
            text=msg,
            reply_markup=InlineKeyboardMarkup(action_buttons),
            parse_mode="Markdown",
        )


async def period_end_callback(update: Update, context: ContextTypes.DEFAULT_TYPE) -> None:
    """Process date selection for period end."""
    query = update.callback_query
    if query is None or update.effective_user is None:
        return

    await query.answer()
    data = query.data or ""
    telegram_id = update.effective_user.id

    async with get_session() as session:
        user = await get_user_by_telegram_id(session, telegram_id)
        if user is None or not user.has_consented:
            return
        today = get_user_today(user)

        if data == "pend_menu":
            periods = await get_user_periods(session, user)
            ongoing = [p for p in periods if p.end_date is None]
            if ongoing:
                latest = ongoing[-1]
                days_ago = (today - latest.start_date).days
                prompt_text = get_str(
                    "period_end_prompt_ongoing",
                    lang=user.lang,
                    start_date=latest.start_date.strftime("%a, %b %d"),
                    days_ago=days_ago,
                )
            else:
                prompt_text = get_str("period_end_prompt", lang=user.lang)

            await send_or_edit(
                update,
                context,
                text=prompt_text,
                reply_markup=quick_date_keyboard("pend", today, lang=user.lang),
            )
            return

        if data == "pend_custom":
            await query.edit_message_text(
                "Pick period end date:",
                reply_markup=calendar_keyboard(today.year, today.month, today, prefix="pend_cal"),
            )
            return

        if data.startswith("pend_cal_nav_"):
            parts = data.split("_")
            y, m = int(parts[3]), int(parts[4])
            await query.edit_message_text(
                "Pick period end date:",
                reply_markup=calendar_keyboard(y, m, today, prefix="pend_cal"),
            )
            return

        if data in ("pend_cal_cancel", "pend_cal_noop"):
            if data == "pend_cal_cancel":
                await render_period_menu(update, context, user)
            return

        if data.startswith("pend_cal_pick_"):
            date_str = data.removeprefix("pend_cal_pick_")
        else:
            date_str = data.removeprefix("pend_")

        try:
            chosen_date = date.fromisoformat(date_str)
        except ValueError:
            await query.edit_message_text("Invalid date format.")
            return

        try:
            result = await log_period_end(session, user, chosen_date)
            schedule_user_reminder(context.job_queue, user)
        except PeriodValidationError as err:
            await query.edit_message_text(
                f"❌ {err}",
                reply_markup=back_to_menu_keyboard(lang=user.lang),
            )
            return

        msg = get_str(
            "period_end_saved", lang=user.lang, date=chosen_date.strftime("%a, %b %d, %Y")
        )
        if result.warning:
            msg += f"\n\n{result.warning}"

        msg += f"\n\n{DISCLAIMER_SHORT}"
        action_buttons = [
            [
                InlineKeyboardButton(
                    get_str("btn_my_cycle", lang=user.lang), callback_data="menu_status"
                ),
                InlineKeyboardButton(
                    get_str("btn_stats", lang=user.lang), callback_data="menu_stats"
                ),
            ],
            [
                InlineKeyboardButton(
                    get_str("btn_back_to_menu", lang=user.lang), callback_data="menu_home"
                )
            ],
        ]
        await query.edit_message_text(
            text=msg,
            reply_markup=InlineKeyboardMarkup(action_buttons),
            parse_mode="Markdown",
        )


async def edit_command(update: Update, context: ContextTypes.DEFAULT_TYPE) -> None:
    """Handle /edit command to review or delete past periods."""
    if update.effective_user is None:
        return

    telegram_id = update.effective_user.id
    async with get_session() as session:
        user = await get_user_by_telegram_id(session, telegram_id)
        if user is None or not user.has_consented:
            await send_or_edit(update, context, "Please run /start first.")
            return

        periods = await get_user_periods(session, user)
        if not periods:
            await send_or_edit(
                update,
                context,
                "No periods logged yet.",
                reply_markup=back_to_menu_keyboard(lang=user.lang),
            )
            return

        buttons = []
        for p in periods[-8:]:
            end_label = p.end_date.strftime("%b %d") if p.end_date else "ongoing"
            label = f"{p.start_date.strftime('%b %d, %Y')} ({end_label})"
            buttons.append(
                [
                    InlineKeyboardButton(label, callback_data=f"noop_{p.id}"),
                    InlineKeyboardButton("🛑 End", callback_data=f"editend_{p.id}"),
                    InlineKeyboardButton("🗑 Del", callback_data=f"delp_{p.id}"),
                ]
            )
        buttons.append(
            [
                InlineKeyboardButton(
                    get_str("btn_back_to_menu", lang=user.lang), callback_data="menu_home"
                )
            ]
        )

        await send_or_edit(
            update,
            context,
            text=get_str("period_select_to_edit", lang=user.lang),
            reply_markup=InlineKeyboardMarkup(buttons),
        )


async def delete_period_callback(update: Update, context: ContextTypes.DEFAULT_TYPE) -> None:
    """Handle deletion of a specific period entry."""
    query = update.callback_query
    if query is None or update.effective_user is None:
        return

    await query.answer()
    data = query.data or ""
    telegram_id = update.effective_user.id
    period_id = int(data.removeprefix("delp_"))

    async with get_session() as session:
        user = await get_user_by_telegram_id(session, telegram_id)
        if user is None:
            return

        deleted = await delete_period(session, user, period_id)
        if deleted:
            schedule_user_reminder(context.job_queue, user)
            buttons = [
                [InlineKeyboardButton("« Manage Periods", callback_data="period_manage")],
                [
                    InlineKeyboardButton(
                        get_str("btn_back_to_menu", lang=user.lang), callback_data="menu_home"
                    )
                ],
            ]
            await query.edit_message_text(
                "✅ Period entry deleted. Cycle predictions updated.",
                reply_markup=InlineKeyboardMarkup(buttons),
            )
        else:
            await query.edit_message_text("Entry not found.")


async def edit_period_end_callback(update: Update, context: ContextTypes.DEFAULT_TYPE) -> None:
    """Prompt user to choose an end date for a specific period."""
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
        today = get_user_today(user)

        # Handling calendar pick for specific period
        if data.startswith("editend_pick_"):
            parts = data.split("_")
            pid = int(parts[2])
            chosen_date = date.fromisoformat(parts[3])
            try:
                res = await log_period_end(session, user, chosen_date, period_id=pid)
                schedule_user_reminder(context.job_queue, user)
                msg = f"✅ End date set to *{chosen_date.strftime('%b %d, %Y')}*."
                if res.warning:
                    msg += f"\n\n{res.warning}"
            except PeriodValidationError as err:
                msg = f"❌ {err}"

            buttons = [
                [InlineKeyboardButton("« Manage Periods", callback_data="period_manage")],
                [
                    InlineKeyboardButton(
                        get_str("btn_back_to_menu", lang=user.lang), callback_data="menu_home"
                    )
                ],
            ]
            await query.edit_message_text(
                text=msg,
                reply_markup=InlineKeyboardMarkup(buttons),
                parse_mode="Markdown",
            )
            return

        if data.startswith("editend_nav_"):
            parts = data.split("_")
            pid = int(parts[2])
            y, m = int(parts[3]), int(parts[4])
            await query.edit_message_text(
                "Pick period end date:",
                reply_markup=calendar_keyboard(y, m, today, prefix=f"editend_{pid}"),
            )
            return

        pid = int(data.removeprefix("editend_"))
        await query.edit_message_text(
            "Pick end date for this period:",
            reply_markup=calendar_keyboard(today.year, today.month, today, prefix=f"editend_{pid}"),
        )


async def period_manage_callback(update: Update, context: ContextTypes.DEFAULT_TYPE) -> None:
    """Open period manager from callback."""
    await edit_command(update, context)


async def noop_callback(update: Update, context: ContextTypes.DEFAULT_TYPE) -> None:
    """Acknowledge non-interactive informational buttons."""
    if update.callback_query:
        await update.callback_query.answer()


def register_period_handlers(application: Any) -> None:
    """Register period logging handlers."""
    application.add_handler(CommandHandler("period_start", period_start_command))
    application.add_handler(CommandHandler("period_end", period_end_command))
    application.add_handler(CommandHandler("edit", edit_command))
    application.add_handler(
        CallbackQueryHandler(period_manage_callback, pattern=r"^period_manage$")
    )
    application.add_handler(CallbackQueryHandler(period_start_callback, pattern=r"^pstart(_.*)?$"))
    application.add_handler(CallbackQueryHandler(period_end_callback, pattern=r"^pend(_.*)?$"))
    application.add_handler(CallbackQueryHandler(delete_period_callback, pattern=r"^delp_"))
    application.add_handler(
        CallbackQueryHandler(edit_period_end_callback, pattern=r"^editend(_.*)?$")
    )
    application.add_handler(CallbackQueryHandler(noop_callback, pattern=r"^noop_"))
