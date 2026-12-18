"""Daily symptom, mood, flow, and note tracking handler."""

from __future__ import annotations

from datetime import date
from typing import Any

from telegram import InlineKeyboardButton, InlineKeyboardMarkup, Update
from telegram.ext import CallbackQueryHandler, CommandHandler, ContextTypes

from bot.db.session import get_session
from bot.handlers.keyboards import (
    calendar_keyboard,
    daily_log_menu_keyboard,
    flow_keyboard,
    mood_keyboard,
    symptom_keyboard,
)
from bot.i18n.strings import get_str
from bot.services.daily_log import (
    get_daily_log,
    upsert_daily_log,
)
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


async def render_daily_log_menu(
    update: Update,
    context: ContextTypes.DEFAULT_TYPE,
    user: Any,
    log_date: date | None = None,
) -> None:
    """Render the daily tracking dashboard for a given date."""
    target_date = log_date or get_user_today(user)
    async with get_session() as session:
        entry = await get_daily_log(session, user, target_date)

    prompt = get_str(
        "daily_log_menu",
        lang=user.lang,
        date=target_date.strftime("%a, %b %d, %Y"),
    )

    markup = daily_log_menu_keyboard(entry=entry, log_date=target_date, lang=user.lang)
    await send_or_edit(update, context, text=prompt, reply_markup=markup)


async def log_command(update: Update, context: ContextTypes.DEFAULT_TYPE) -> None:
    """Handle /log command for daily logging."""
    if update.effective_user is None:
        return

    telegram_id = update.effective_user.id
    async with get_session() as session:
        user = await get_user_by_telegram_id(session, telegram_id)
        if user is None or not user.has_consented:
            await send_or_edit(update, context, "Please run /start first.")
            return

        today = get_user_today(user)
        await render_daily_log_menu(update, context, user, log_date=today)


async def log_menu_callback(update: Update, context: ContextTypes.DEFAULT_TYPE) -> None:
    """Handle /log menu selections."""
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

        # 1. Flow prompt
        if data.startswith("logmenu_flow"):
            d_str = data.removeprefix("logmenu_flow_") if "_" in data else "today"
            target_date = today if d_str in ("today", "flow") else date.fromisoformat(d_str)
            entry = await get_daily_log(session, user, target_date)
            current_flow = entry.flow if entry else None
            await query.edit_message_text(
                get_str("log_flow_prompt", lang=user.lang),
                reply_markup=flow_keyboard(
                    current_flow=current_flow, d_str=target_date.isoformat()
                ),
            )
            return

        # 2. Symptoms prompt
        if data.startswith("logmenu_symptoms"):
            d_str = data.removeprefix("logmenu_symptoms_") if "_" in data else "today"
            target_date = today if d_str in ("today", "symptoms") else date.fromisoformat(d_str)
            entry = await get_daily_log(session, user, target_date)
            current_syms = entry.symptoms if entry else []
            await query.edit_message_text(
                get_str("log_symptoms_prompt", lang=user.lang),
                reply_markup=symptom_keyboard(
                    current_symptoms=current_syms,
                    d_str=target_date.isoformat(),
                ),
            )
            return

        # 3. Mood prompt
        if data.startswith("logmenu_mood"):
            d_str = data.removeprefix("logmenu_mood_") if "_" in data else "today"
            target_date = today if d_str in ("today", "mood") else date.fromisoformat(d_str)
            entry = await get_daily_log(session, user, target_date)
            current_mood = entry.mood if entry else None
            await query.edit_message_text(
                get_str("log_mood_prompt", lang=user.lang),
                reply_markup=mood_keyboard(
                    current_mood=current_mood, d_str=target_date.isoformat()
                ),
            )
            return

        # 4. Note prompt
        if data.startswith("logmenu_note"):
            d_str = data.removeprefix("logmenu_note_") if "_" in data else "today"
            target_date = today if d_str in ("today", "note") else date.fromisoformat(d_str)
            if context.user_data is not None:
                context.user_data["awaiting_note_date"] = target_date.isoformat()
            cancel_markup = InlineKeyboardMarkup(
                [
                    [
                        InlineKeyboardButton(
                            "« Cancel", callback_data=f"logmenu_return_{target_date.isoformat()}"
                        )
                    ]
                ]
            )
            await query.edit_message_text(
                text=get_str(
                    "log_note_prompt", lang=user.lang, date=target_date.strftime("%a, %b %d")
                ),
                reply_markup=cancel_markup,
                parse_mode="Markdown",
            )
            return

        # 5. Date selection via calendar
        if data == "logmenu_pick_date":
            await query.edit_message_text(
                "Select date to view or edit daily log:",
                reply_markup=calendar_keyboard(today.year, today.month, today, prefix="logcal"),
            )
            return

        if data.startswith("logcal_nav_"):
            parts = data.split("_")
            y, m = int(parts[2]), int(parts[3])
            await query.edit_message_text(
                "Select date to view or edit daily log:",
                reply_markup=calendar_keyboard(y, m, today, prefix="logcal"),
            )
            return

        if data in ("logcal_cancel", "logcal_noop"):
            if data == "logcal_cancel":
                await render_daily_log_menu(update, context, user, log_date=today)
            return

        if data.startswith("logcal_pick_"):
            chosen_date = date.fromisoformat(data.removeprefix("logcal_pick_"))
            await render_daily_log_menu(update, context, user, log_date=chosen_date)
            return

        # 6. View summary
        if data.startswith("logmenu_view"):
            d_str = data.removeprefix("logmenu_view_") if "_" in data else "today"
            target_date = today if d_str in ("today", "view") else date.fromisoformat(d_str)
            entry = await get_daily_log(session, user, target_date)
            if entry is None:
                view_text = f"📝 *Log for {target_date.strftime('%b %d, %Y')}:*\n\n_No symptoms or notes logged for this day._"
            else:
                symptoms_str = ", ".join(entry.symptoms) if entry.symptoms else "None"
                view_text = (
                    f"📝 *Log for {target_date.strftime('%b %d, %Y')}:*\n\n"
                    f"• Bleeding / Flow: *{entry.flow or 'None'}*\n"
                    f"• Symptoms: *{symptoms_str}*\n"
                    f"• Mood: *{entry.mood or 'Not set'}*\n"
                    f"• Personal note: *{entry.note or 'None'}*"
                )
            buttons = [
                [
                    InlineKeyboardButton(
                        "✏️ Edit Entry", callback_data=f"logmenu_return_{target_date.isoformat()}"
                    )
                ],
                [
                    InlineKeyboardButton(
                        get_str("btn_back_to_menu", lang=user.lang), callback_data="menu_home"
                    )
                ],
            ]
            await query.edit_message_text(
                view_text,
                reply_markup=InlineKeyboardMarkup(buttons),
                parse_mode="Markdown",
            )
            return

        # 7. Return to log menu
        if data.startswith("logmenu_return_"):
            d_str = data.removeprefix("logmenu_return_")
            target_date = date.fromisoformat(d_str)
            if context.user_data is not None:
                context.user_data.pop("awaiting_note_date", None)
            await render_daily_log_menu(update, context, user, log_date=target_date)
            return


async def flow_callback(update: Update, context: ContextTypes.DEFAULT_TYPE) -> None:
    """Handle flow intensity selection."""
    query = update.callback_query
    if query is None or update.effective_user is None:
        return

    await query.answer()
    data = query.data or ""
    # Format: logflow_<date>_<value> or legacy logflow_<value>
    parts = data.split("_")
    telegram_id = update.effective_user.id

    async with get_session() as session:
        user = await get_user_by_telegram_id(session, telegram_id)
        if user is None:
            return
        today = get_user_today(user)

        if len(parts) >= 3:
            target_date = today if parts[1] == "today" else date.fromisoformat(parts[1])
            flow_val = parts[2]
        else:
            target_date = today
            flow_val = parts[1]

        await upsert_daily_log(session, user, target_date, flow=flow_val)
        await render_daily_log_menu(update, context, user, log_date=target_date)


async def symptom_callback(update: Update, context: ContextTypes.DEFAULT_TYPE) -> None:
    """Handle symptom toggle with immediate checkmark updates."""
    query = update.callback_query
    if query is None or update.effective_user is None:
        return

    await query.answer()
    data = query.data or ""
    # Format: logsymptom_<date>_<symptom> or legacy logsymptom_<symptom>
    parts = data.split("_")
    telegram_id = update.effective_user.id

    async with get_session() as session:
        user = await get_user_by_telegram_id(session, telegram_id)
        if user is None:
            return
        today = get_user_today(user)

        if len(parts) >= 3:
            target_date = today if parts[1] == "today" else date.fromisoformat(parts[1])
            symptom = parts[2]
        else:
            target_date = today
            symptom = parts[1]

        entry = await get_daily_log(session, user, target_date)
        current = list(entry.symptoms) if entry else []
        if symptom in current:
            current.remove(symptom)
        else:
            current.append(symptom)

        await upsert_daily_log(session, user, target_date, symptoms=current)
        await query.edit_message_reply_markup(
            reply_markup=symptom_keyboard(
                current_symptoms=current,
                d_str=target_date.isoformat(),
            )
        )


async def mood_callback(update: Update, context: ContextTypes.DEFAULT_TYPE) -> None:
    """Handle mood selection."""
    query = update.callback_query
    if query is None or update.effective_user is None:
        return

    await query.answer()
    data = query.data or ""
    # Format: logmood_<date>_<mood> or legacy logmood_<mood>
    parts = data.split("_")
    telegram_id = update.effective_user.id

    async with get_session() as session:
        user = await get_user_by_telegram_id(session, telegram_id)
        if user is None:
            return
        today = get_user_today(user)

        if len(parts) >= 3:
            target_date = today if parts[1] == "today" else date.fromisoformat(parts[1])
            mood_val = parts[2]
        else:
            target_date = today
            mood_val = parts[1]

        await upsert_daily_log(session, user, target_date, mood=mood_val)
        await render_daily_log_menu(update, context, user, log_date=target_date)


async def log_done_callback(update: Update, context: ContextTypes.DEFAULT_TYPE) -> None:
    """Handle log completion."""
    query = update.callback_query
    if query is None or update.effective_user is None:
        return

    await query.answer()
    telegram_id = update.effective_user.id
    async with get_session() as session:
        user = await get_user_by_telegram_id(session, telegram_id)
        if user:
            await render_daily_log_menu(update, context, user)


def register_log_handlers(application: Any) -> None:
    """Register daily log handlers."""
    application.add_handler(CommandHandler("log", log_command))
    application.add_handler(CallbackQueryHandler(log_menu_callback, pattern=r"^(logmenu_|logcal_)"))
    application.add_handler(CallbackQueryHandler(flow_callback, pattern=r"^logflow_"))
    application.add_handler(CallbackQueryHandler(symptom_callback, pattern=r"^logsymptom_"))
    application.add_handler(CallbackQueryHandler(mood_callback, pattern=r"^logmood_"))
    application.add_handler(CallbackQueryHandler(log_done_callback, pattern=r"^log_done$"))
