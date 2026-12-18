---
name: telegram-bot-patterns
description: Use when writing or changing Telegram bot handlers, inline keyboards, onboarding state machines, scheduled reminders, or error handling with python-telegram-bot v21+ (async).
---

# Telegram bot patterns (python-telegram-bot v21+)

## Structure
- Async handlers only. Build the app with `Application.builder().token(...).build()`.
- Handlers stay thin. Business logic lives in `services/`. Prediction logic is pure functions in `services/cycle.py`.
- Persist conversation state in the database (for example `users.onboarding_step`), not only in memory, so a restart or a returning user resumes correctly.

## Keyboards and messages
- Prefer inline keyboards over typed input. Keep `callback_data` short (Telegram limits it to 64 bytes) and namespaced, such as `ob:tz:Europe/Berlin` or `ob:back`.
- Always `await query.answer()` on callbacks so the button stops spinning.
- Edit the previous message in place (`edit_message_text`) after a tap to keep the chat clean.
- Treat stale buttons safely: if a callback arrives for a step the user already passed, respond gently and show the current step. Make handlers idempotent.
- Include a Back button after the first step. Never trap the user.
- Date input: quick buttons (Today, Yesterday) plus an inline calendar. Reject future dates.

## Resilience
- Handle `telegram.error.Forbidden` (user blocked the bot): mark the user inactive, stop their jobs, do not retry endlessly.
- Add a global error handler. Log the exception type and an anonymous ID only, never message text or health data.
- Respect rate limits. Do not blast messages in loops.
- Bots cannot message users who never pressed Start.

## Scheduling
- Use the built-in `JobQueue` (APScheduler). Store each user's IANA timezone and schedule with `zoneinfo.ZoneInfo`.
- Recompute or reschedule jobs whenever a period is logged or the timezone changes.
- Test across a DST change (use freezegun).

## Running
- Long polling in development. Webhook behind HTTPS in production.
- Config from env vars (`BOT_TOKEN`, `DB_URL`, `ENCRYPTION_KEY`). Never hardcode or commit them.
- Shut down gracefully and handle SIGTERM.

## Strings
All user-facing text comes from `i18n/`. No hardcoded copy in handlers.
