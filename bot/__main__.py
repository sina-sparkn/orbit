"""Entrypoint for OrbitCycleBot."""

import asyncio
import logging
import sys

from sqlalchemy import select
from telegram.ext import Application, ApplicationBuilder

from bot.config import settings
from bot.db.models import User
from bot.db.session import close_db, get_session, init_db
from bot.handlers.error import global_error_handler
from bot.handlers.log import register_log_handlers
from bot.handlers.menu import register_menu_handlers
from bot.handlers.onboarding import register_onboarding_handlers
from bot.handlers.period import register_period_handlers
from bot.handlers.privacy import register_privacy_handlers
from bot.handlers.settings import register_settings_handlers
from bot.handlers.status import register_status_handlers
from bot.services.reminders import schedule_user_reminder

# Structured logging that strictly omits health data, message text, and private keys
logging.basicConfig(
    format="%(asctime)s - %(name)s - %(levelname)s - %(message)s",
    level=getattr(logging, settings.log_level.upper(), logging.INFO),
)
# Lower verbosity of external libraries
logging.getLogger("httpx").setLevel(logging.WARNING)
logging.getLogger("httpcore").setLevel(logging.WARNING)
logging.getLogger("telegram").setLevel(logging.INFO)

logger = logging.getLogger("bot.main")


async def post_init(application: Application) -> None:
    """Initialize database and reschedule reminders on startup."""
    logger.info("Initializing database...")
    await init_db()

    logger.info("Rescheduling reminders for active users...")
    async with get_session() as session:
        stmt = select(User).where(User.is_active.is_(True), User.consent_at.is_not(None))
        result = await session.execute(stmt)
        active_users = result.scalars().all()

        for user in active_users:
            if user.reminders_on:
                schedule_user_reminder(application.job_queue, user)

    # Register native Telegram bot commands menu
    bot_commands = [
        ("menu", "🏠 Main Dashboard & Quick Actions"),
        ("status", "🔮 Cycle Status & Forecast"),
        ("period_start", "🩸 Log Period Start"),
        ("period_end", "🛑 Log Period End"),
        ("log", "📝 Daily Symptoms, Flow & Mood"),
        ("history", "📜 Cycle History"),
        ("stats", "📊 Cycle Statistics & Regularity"),
        ("edit", "✏️ Manage Past Entries"),
        ("settings", "⚙️ Preferences & Notifications"),
        ("help", "💡 How to Use Orbit"),
        ("privacy", "🔒 Privacy & Data Rights"),
        ("export", "📁 Export Health Data (JSON)"),
        ("delete_my_data", "🗑 Delete All My Data"),
    ]
    try:
        await application.bot.set_my_commands(bot_commands)
        logger.info("Bot commands menu registered.")
    except Exception:
        logger.debug("Could not set bot commands menu (offline or mock environment).")

    logger.info("OrbitCycleBot initialized successfully.")


def create_application() -> Application:
    """Build and configure the telegram application."""
    if not settings.bot_token:
        logger.warning(
            "BOT_TOKEN is not configured! Set BOT_TOKEN in .env or environment to connect to Telegram."
        )

    builder = ApplicationBuilder()
    if settings.bot_token:
        builder.token(settings.bot_token)
    else:
        # Dummy token for offline / testing initialization
        builder.token("000000000:TESTING_OFFLINE_TOKEN_DUMMY_FOR_STARTUP")

    builder.post_init(post_init)
    application = builder.build()

    # Register handlers
    register_menu_handlers(application)
    register_onboarding_handlers(application)
    register_period_handlers(application)
    register_status_handlers(application)
    register_log_handlers(application)
    register_privacy_handlers(application)
    register_settings_handlers(application)

    # Global error handler
    application.add_error_handler(global_error_handler)

    return application


def main() -> None:
    """Run bot via long polling."""
    if not settings.bot_token:
        print("Error: BOT_TOKEN environment variable is required to run the bot.")
        print("Please configure .env or pass BOT_TOKEN.")
        sys.exit(1)

    app = create_application()
    try:
        app.run_polling(drop_pending_updates=True)
    finally:
        asyncio.run(close_db())


if __name__ == "__main__":
    main()
