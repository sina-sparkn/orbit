---
name: pytest-async-testing
description: Use when writing or fixing tests for the Orbit bot: async Telegram handlers, onboarding flows, time and timezone behavior, database state, and privacy guarantees.
---

# Async testing with pytest

## Setup
- `pytest`, `pytest-asyncio`, `freezegun`. Set asyncio mode to auto in config.
- Use an in-memory or temporary SQLite database per test. Apply Alembic migrations or create the schema in a fixture. Never touch a real database or the real Telegram API.

## Handler tests
- Build fake `Update` and `Context` objects (or use mocks) and call handlers directly.
- Assert on what was sent or edited (text, keyboard buttons), and on database state.
- Test the full onboarding path and also each step in isolation (stop at step N, send a new message, confirm it resumes at N).

## Time
- Use `freezegun` for "today" and reminders.
- Test timezone edges (for example a user at UTC+13 and one at UTC-10 near midnight), month and year ends, leap years, and a DST change for scheduled reminders.

## Must-have privacy and safety tests
- Declining consent leaves zero health rows.
- Delete removes all rows and scheduled jobs.
- Export contains every stored field.
- Sensitive fields are not stored as plaintext in the database.
- A captured-log test proves no message text or health values are logged.
- `Forbidden` (blocked bot) is handled without a crash and stops scheduling.

## Style
- Small, named fixtures for cycle histories (see `cycle-prediction`). No real user data.
- One behavior per test. Descriptive names such as `test_future_date_is_rejected`.
- Run `ruff`, `mypy`, and `pytest -q` before finishing.
