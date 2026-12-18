---
name: health-data-privacy
description: Use when writing, editing, or reviewing any code that stores, logs, sends, exports, or deletes user health data (period dates, symptoms, mood, notes), or that touches consent, encryption, retention, or logging in the Orbit bot.
---

# Health data privacy

Menstrual data is sensitive health data. Privacy rules here beat convenience and speed.

## Hard rules
1. **Consent gate.** Write no health data before the user has explicitly consented. Store `consent_at` and `consent_version`. If the user declines, create no health rows.
2. **Never log** message text, dates, symptoms, moods, or notes. Log only error types and anonymous request IDs. Do not put health values in exception messages.
3. **Encrypt at rest** every sensitive field (period dates, daily log fields) at the application layer using `services/crypto.py`. Keys come from env or a secret manager, never from the database or the repo.
4. **Minimize.** Do not collect name, phone, location, or age unless a feature truly needs it, and then make it optional.
5. **No third parties.** No analytics, crash reporters, or LLM calls that receive health data. No external network calls except Telegram.
6. **Real deletion.** `/delete_my_data` hard-deletes everything (rows, scheduled jobs, caches). Use `ON DELETE CASCADE`. Backups must expire on a documented schedule.
7. **Export.** `/export` returns every stored field for the user.
8. **Honesty.** Tell users normal Telegram bot chats are not end-to-end encrypted. Say predictions are estimates, not medical advice or contraception.
9. **Neutral notifications.** Reminders never contain symptoms, notes, or detailed health text.

## Legal awareness (not legal advice)
- EU/EEA/UK: health data is special category data under GDPR Art. 9. Explicit consent, privacy policy, access/export/erasure rights, probably a DPIA, breach reporting within 72 hours.
- US: the FTC Health Breach Notification Rule can apply to health apps, and some states have health-data laws. Keep retention minimal.
- Ask which regions the user serves before finalizing legal text, and recommend proper legal review.

## Before you say you are done
- [ ] grep for `logger`/`print` calls and confirm none include health values or message text
- [ ] no secrets, tokens, or real data in the repo or fixtures
- [ ] sensitive columns are encrypted and covered by a test
- [ ] a test proves no health rows exist before consent
- [ ] a test proves delete leaves zero rows and removes scheduled jobs
- [ ] export contains all stored fields
