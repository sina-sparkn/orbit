"""Cycle reminder evaluation and scheduling service."""

from __future__ import annotations

import logging
import zoneinfo
from datetime import date
from typing import TYPE_CHECKING, Any

from telegram.error import Forbidden
from telegram.ext import ContextTypes

from bot.db.session import get_session
from bot.i18n.strings import get_str
from bot.services.cycle import predict_cycle
from bot.services.period import get_user_periods
from bot.services.user import (
    get_user_by_telegram_id,
    get_user_today,
    set_user_inactive,
)

if TYPE_CHECKING:
    from bot.db.models import Period, User

logger = logging.getLogger(__name__)


def evaluate_user_reminders(
    user: User,
    periods: list[Period],
    today: date,
) -> list[str]:
    """Pure evaluation of which reminders should fire for a user today.

    Does not send messages or mutate database.
    """
    if (
        not user.reminders_on
        or user.is_pregnant
        or user.predictions_paused
        or not user.has_consented
    ):
        return []

    if not periods:
        return []

    start_dates = [p.start_date for p in periods]
    pred = predict_cycle(
        start_dates,
        today=today,
        is_teen=user.is_teen,
        is_pregnant=user.is_pregnant,
    )

    notifications: list[str] = []

    # 1. Upcoming period reminder (e.g. remind_days_before = 2)
    days_to_start = (pred.next_period_range.start - today).days
    if days_to_start == user.remind_days_before:
        notifications.append(
            get_str(
                "reminder_upcoming",
                lang=user.lang,
                start=pred.next_period_range.start.strftime("%a, %b %d"),
                end=pred.next_period_range.end.strftime("%a, %b %d"),
            )
        )

    # 2. Late period nudge (e.g. 3 days after range ends)
    if pred.is_late and pred.days_late in (3, 6):
        notifications.append(
            get_str(
                "reminder_late",
                lang=user.lang,
                end=pred.next_period_range.end.strftime("%b %d"),
            )
        )

    # 3. Fertile window alert (optional, off by default)
    if user.fertile_msgs_on:
        days_to_fertile = (pred.fertile_range.start - today).days
        if days_to_fertile == 1:
            notifications.append(
                get_str(
                    "reminder_fertile",
                    lang=user.lang,
                    start=pred.fertile_range.start.strftime("%b %d"),
                    end=pred.fertile_range.end.strftime("%b %d"),
                )
            )

    return notifications


async def reminder_job_callback(context: ContextTypes.DEFAULT_TYPE) -> None:
    """Scheduled job callback executed daily in user's timezone."""
    job = context.job
    if job is None or job.data is None:
        return

    telegram_id = int(str(job.data))

    async with get_session() as session:
        user = await get_user_by_telegram_id(session, telegram_id)
        if user is None or not user.is_active or not user.reminders_on:
            return

        periods = await get_user_periods(session, user)
        today = get_user_today(user)
        messages = evaluate_user_reminders(user, periods, today)

        for msg in messages:
            try:
                await context.bot.send_message(
                    chat_id=telegram_id,
                    text=msg,
                    parse_mode="Markdown",
                )
            except Forbidden:
                logger.warning(
                    "User %s blocked the bot (Forbidden); marking inactive and stopping reminders.",
                    telegram_id,
                )
                await set_user_inactive(session, telegram_id)
                # Remove scheduled job
                job.schedule_removal()
                break
            except Exception as err:
                logger.error(
                    "Error dispatching reminder to %s: %s", telegram_id, type(err).__name__
                )


def schedule_user_reminder(job_queue: Any, user: User) -> None:
    """Schedule or reschedule the daily reminder job for a user."""
    if job_queue is None:
        return

    job_name = f"reminder_{user.telegram_id}"
    current_jobs = job_queue.get_jobs_by_name(job_name)
    for j in current_jobs:
        j.schedule_removal()

    if not user.reminders_on or not user.is_active or not user.has_consented:
        return

    try:
        tz = zoneinfo.ZoneInfo(user.tz)
    except Exception:
        tz = zoneinfo.ZoneInfo("UTC")

    job_queue.run_daily(
        reminder_job_callback,
        time=user.remind_time,
        days=tuple(range(7)),
        data=user.telegram_id,
        name=job_name,
        timezone=tz,
    )


def cancel_user_reminder(job_queue: Any, telegram_id: int) -> None:
    """Cancel any existing scheduled reminder jobs for a user."""
    if job_queue is None:
        return
    job_name = f"reminder_{telegram_id}"
    for j in job_queue.get_jobs_by_name(job_name):
        j.schedule_removal()
