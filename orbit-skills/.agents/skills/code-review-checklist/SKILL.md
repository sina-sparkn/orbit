---
name: code-review-checklist
description: Use before declaring any task done, or when asked to review code in the Orbit bot repo: a final pass over privacy, correctness, tests, scope, and quality.
---

# Final review checklist

Run this before saying the work is finished. Fix problems, then report briefly.

## Privacy and safety (blockers)
- [ ] no health data or message text in logs, exceptions, or test output
- [ ] consent required before any health write
- [ ] sensitive fields encrypted; no secrets or tokens in the repo
- [ ] no new third-party calls or analytics
- [ ] no wording that implies a "safe day", medical advice, or pregnancy

## Correctness
- [ ] predictions are ranges with a confidence label, not exact dates
- [ ] timezone handling uses IANA zones and local calendar dates
- [ ] callbacks are idempotent and stale buttons are handled
- [ ] blocked users (`Forbidden`) handled without crashing

## Quality
- [ ] `ruff check .`, `ruff format .`, `mypy bot`, `pytest -q` all pass
- [ ] logic is in services (pure functions), handlers are thin
- [ ] user-facing text is in `i18n/`
- [ ] migrations upgrade and downgrade cleanly

## Scope
- [ ] only what was asked was built; nothing extra added
- [ ] README, `.env.example`, and migrations updated

## Report
Summarize in a few lines: what was built, assumptions made, what was left out, and anything the user should verify (for example statistics and legal text).
