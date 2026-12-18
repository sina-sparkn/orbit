"""Global error handler ensuring no health data or message text leaks into logs."""

from __future__ import annotations

import logging
import uuid

from telegram import Update
from telegram.error import Forbidden, NetworkError
from telegram.ext import ContextTypes

from bot.db.session import get_session
from bot.i18n.strings import get_str
from bot.services.reminders import cancel_user_reminder
from bot.services.user import set_user_inactive

logger = logging.getLogger("bot.security_audit")


async def global_error_handler(update: object, context: ContextTypes.DEFAULT_TYPE) -> None:
    """Global error handler.

    Privacy rule: Never log message text, dates, symptoms, or notes.
    Log only anonymous error IDs, exception types, and telegram IDs where necessary.
    """
    error_id = uuid.uuid4().hex[:8]
    exc = context.error

    exc_name = type(exc).__name__ if exc else "UnknownException"

    if isinstance(exc, Forbidden):
        telegram_id = None
        if isinstance(update, Update) and update.effective_user:
            telegram_id = update.effective_user.id
        elif context.job and context.job.data is not None:
            telegram_id = int(str(context.job.data))

        if telegram_id:
            logger.warning(
                "[ErrorID: %s] User %s blocked the bot. Marking inactive.",
                error_id,
                telegram_id,
            )
            async with get_session() as session:
                await set_user_inactive(session, telegram_id)
            cancel_user_reminder(context.job_queue, telegram_id)
        return

    if isinstance(exc, NetworkError):
        logger.warning("[ErrorID: %s] Telegram NetworkError encountered.", error_id)
        return

    logger.error(
        "[ErrorID: %s] Uncaught exception: %s",
        error_id,
        exc_name,
        exc_info=False,  # Avoid dumping message payload tracebacks that might contain user text
    )

    if isinstance(update, Update) and update.effective_message:
        import contextlib

        with contextlib.suppress(Exception):
            await update.effective_message.reply_text(get_str("error_generic"))
