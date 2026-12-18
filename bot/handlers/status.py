"""Cycle status, history, and statistics handlers."""

from __future__ import annotations

from typing import Any

from telegram import Update
from telegram.ext import CommandHandler, ContextTypes

from bot.db.session import get_session
from bot.handlers.keyboards import (
    back_to_menu_keyboard,
    history_action_keyboard,
    stats_action_keyboard,
    status_action_keyboard,
)
from bot.i18n.strings import DISCLAIMER_SHORT, get_str
from bot.services.cycle import (
    calculate_cycle_lengths,
    generate_sparkline,
    predict_cycle,
)
from bot.services.period import get_user_periods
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


async def render_status_view(update: Update, context: ContextTypes.DEFAULT_TYPE, user: Any) -> None:
    """Render full status and forecast card."""
    async with get_session() as session:
        periods = await get_user_periods(session, user)

    if not periods:
        await send_or_edit(
            update,
            context,
            text="No periods logged yet. Use /period_start to record your first period.",
            reply_markup=back_to_menu_keyboard(lang=user.lang),
        )
        return

    today = get_user_today(user)

    if user.is_pregnant:
        await send_or_edit(
            update,
            context,
            text=get_str("status_pregnant", lang=user.lang),
            reply_markup=back_to_menu_keyboard(lang=user.lang),
        )
        return

    if user.predictions_paused:
        await send_or_edit(
            update,
            context,
            text=get_str("status_paused", lang=user.lang),
            reply_markup=back_to_menu_keyboard(lang=user.lang),
        )
        return

    start_dates = [p.start_date for p in periods]
    pred = predict_cycle(
        start_dates,
        today=today,
        luteal_days=13,
        is_teen=user.is_teen,
        is_pregnant=user.is_pregnant,
        user_typical_length=user.typical_cycle_length,
        is_approximate=user.is_approximate_period,
    )

    cycle_day = (today - pred.last_start).days + 1
    msg = get_str("status_header", lang=user.lang)
    msg += get_str(
        "status_current_cycle",
        lang=user.lang,
        day=cycle_day,
        last_start=pred.last_start.strftime("%a, %b %d"),
    )

    if pred.is_late:
        msg += get_str(
            "status_late",
            lang=user.lang,
            end=pred.next_period_range.end.strftime("%b %d"),
            days=pred.days_late,
        )
    else:
        msg += get_str(
            "status_next_period",
            lang=user.lang,
            range=pred.next_period_range.format_range(),
            spread=round(pred.stats.spread),
            confidence=pred.confidence,
        )

    msg += get_str(
        "status_ovulation",
        lang=user.lang,
        range=pred.ovulation_range.format_range(),
    )
    msg += get_str(
        "status_fertile",
        lang=user.lang,
        range=pred.fertile_range.format_range(),
    )

    for note in pred.clinical_notes:
        msg += f"\nℹ️ _{note}_\n"

    msg += f"\n{DISCLAIMER_SHORT}"
    await send_or_edit(
        update,
        context,
        text=msg,
        reply_markup=status_action_keyboard(lang=user.lang),
    )


async def render_history_view(
    update: Update, context: ContextTypes.DEFAULT_TYPE, user: Any
) -> None:
    """Render past cycles list."""
    async with get_session() as session:
        periods = await get_user_periods(session, user)

    if len(periods) < 2:
        await send_or_edit(
            update,
            context,
            text=get_str("history_empty", lang=user.lang),
            reply_markup=back_to_menu_keyboard(lang=user.lang),
        )
        return

    start_dates = [p.start_date for p in periods]
    lengths = calculate_cycle_lengths(start_dates)

    msg = get_str("history_header", lang=user.lang)
    recent_pairs = list(zip(start_dates[:-1], start_dates[1:], lengths, strict=False))[-12:]
    for s1, _s2, length in reversed(recent_pairs):
        msg += f"• *{s1.strftime('%b %d, %Y')}* → *{length} days*\n"

    await send_or_edit(
        update,
        context,
        text=msg,
        reply_markup=history_action_keyboard(lang=user.lang),
    )


async def render_stats_view(update: Update, context: ContextTypes.DEFAULT_TYPE, user: Any) -> None:
    """Render statistics and sparklines."""
    async with get_session() as session:
        periods = await get_user_periods(session, user)

    if not periods:
        await send_or_edit(
            update,
            context,
            text="No period history available yet.",
            reply_markup=back_to_menu_keyboard(lang=user.lang),
        )
        return

    start_dates = [p.start_date for p in periods]
    today = get_user_today(user)
    pred = predict_cycle(
        start_dates,
        today=today,
        is_teen=user.is_teen,
        user_typical_length=user.typical_cycle_length,
        is_approximate=user.is_approximate_period,
    )
    stats = pred.stats

    msg = get_str("stats_header", lang=user.lang)

    if stats.cycle_lengths:
        sparkline = generate_sparkline(stats.cycle_lengths)
        msg += get_str("sparkline_label", lang=user.lang, sparkline=sparkline)

    msg += get_str(
        "stats_details",
        lang=user.lang,
        mean=stats.mean_length or 28.0,
        median=stats.median_length or 28.0,
        typical=round(stats.typical_length),
        count=stats.valid_cycle_count,
        spread=stats.spread,
    )

    if stats.is_regular:
        msg += get_str("stats_regular", lang=user.lang)
    elif stats.regularity_note:
        msg += get_str("stats_irregular", lang=user.lang, note=stats.regularity_note)

    # Average period bleeding duration if available
    durations = [
        (p.end_date - p.start_date).days + 1
        for p in periods
        if p.end_date and p.end_date >= p.start_date
    ]
    if durations:
        avg_dur = sum(durations) / len(durations)
        msg += f"• *Average period duration:* {avg_dur:.1f} days\n"

    msg += f"\n{DISCLAIMER_SHORT}"
    await send_or_edit(
        update,
        context,
        text=msg,
        reply_markup=stats_action_keyboard(lang=user.lang),
    )


async def status_command(update: Update, context: ContextTypes.DEFAULT_TYPE) -> None:
    """Handle /status command."""
    if update.effective_user is None:
        return
    telegram_id = update.effective_user.id
    async with get_session() as session:
        user = await get_user_by_telegram_id(session, telegram_id)
        if user is None or not user.has_consented:
            await send_or_edit(update, context, "Please run /start first.")
            return
        await render_status_view(update, context, user)


async def history_command(update: Update, context: ContextTypes.DEFAULT_TYPE) -> None:
    """Handle /history command."""
    if update.effective_user is None:
        return
    telegram_id = update.effective_user.id
    async with get_session() as session:
        user = await get_user_by_telegram_id(session, telegram_id)
        if user is None or not user.has_consented:
            await send_or_edit(update, context, "Please run /start first.")
            return
        await render_history_view(update, context, user)


async def stats_command(update: Update, context: ContextTypes.DEFAULT_TYPE) -> None:
    """Handle /stats command."""
    if update.effective_user is None:
        return
    telegram_id = update.effective_user.id
    async with get_session() as session:
        user = await get_user_by_telegram_id(session, telegram_id)
        if user is None or not user.has_consented:
            await send_or_edit(update, context, "Please run /start first.")
            return
        await render_stats_view(update, context, user)


def register_status_handlers(application: Any) -> None:
    """Register status, history, and stats handlers."""
    application.add_handler(CommandHandler("status", status_command))
    application.add_handler(CommandHandler("history", history_command))
    application.add_handler(CommandHandler("stats", stats_command))
