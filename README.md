# Orbit — Bilingual Menstrual Cycle Companion (TGCloud + Relay)

Orbit is a calm, bilingual (**English / Persian (فارسی)**) Telegram menstrual cycle tracker running serverless on **TGCloud** (`tgcloud/`) with an optional **Cloudflare Worker** proactive reminder relay (`relay/`).

> **Medical Disclaimer:** Cycle predictions are mathematical estimates based on logged dates, never medical advice or contraception.

---

## Architecture Overview

| Component | Runtime & Storage | Responsibility |
|-----------|-------------------|----------------|
| `tgcloud/handlers/` | TGCloud V8 isolate | Telegram update handlers (`message`, `callback_query`) |
| `tgcloud/lib/` | TGCloud V8 isolate | Cycle math (`cycle.js`, `cycle_length.js`, `drip_cycle.js`, `nfp_mucus.js`, `sympto/*`, `sympto_adapter.js`), insights (`insights.js`), message design system & HTML validator (`message_format.js`), field crypto & KMS hook (`crypto.js`), in-isolate cycle ring PNG renderer (`png.js`, `raster.js`, `glyphs.js`, `cycle_ring.js`, `ring_image.js`), bilingual `en`/`fa` UI & Jalali dates (`i18n.js`, `ui.js`, `strings.js`, `keyboards.js`, `emoji.js`), deterministic quick-capture parser (`nlp.js`), schedule builder (`reminders.js`) |
| `tgcloud/schema.js` | TGCloud SQLite (`sdk/db`) | Tables: `users`, `periods`, `daily_logs`, `processed_updates`, `partner_shares`, `pending_relay_cancellations` |
| `relay/` | Cloudflare Workers + D1 + Cron | Proactive reminder delivery (`/v1/schedule`, `/v1/cancel`, `/health`), DST-aware daily recurrence, per-chat rate limits, item caps |
| `tests_tgcloud/`, `relay/test/` | Reproducible runner (`node scripts/run_tests.mjs`) + `tools/sdk_mock/` | Cycle prediction & math invariants (`docs/cycle-math.md`), drip/sympto rules, insights evidence thresholds, AES-256-GCM + blind index crypto & migration, HTML tag/RTL safety, Jalali & Persian NLP, privacy/logging/durable erasure contracts, relay HMAC/DST/rate-limit tests |

---

## Honest Privacy & Security Model

- **Server-side TGCloud SQLite storage & application-level AES-256-GCM + KMS hook:** `tgcloud/lib/crypto.js` provides authenticated WebCrypto AES-256-GCM field encryption (`enc:v1:...`), HMAC-SHA256 blind date indexing (`tok:v1:...`), runtime secret/KMS resolution (`configureEncryptionKeyProvider`, `configureRemoteKmsKeyProvider`, `ORBIT_ENCRYPTION_KEY`, `__ORBIT_ENCRYPTION_KEY__`), and `getEncryptionStatus()`. Because bare TGCloud V8 isolates currently do not inject runtime environment secrets (`docs/platform-verification.md`), live rows without a configured key provider remain unencrypted in TGCloud SQLite (never hardcoded keys in source or DB), and the Privacy screen reports `active` vs `inactive_no_secret_store` honestly. When an encryption key provider is enabled, `migrateUserHealthRecords(userId)` safely encrypts existing rows with roundtrip verification. Application logs redact PII and health fields (`formatSafeErrorLog`).
- **Telegram chat visibility:** Messages sent between you and the bot are standard Telegram cloud bot chats (not end-to-end Secret Chats).
- **Zero-health-data reminder relay:** When push reminders are enabled, TGCloud sends only `{ chatId, tz, lang, discreet, items }` signed with HMAC-SHA256 to `relay/`. Scheduled items contain only fixed notification kinds (`daily_log`, `pill`, `period_soon`, `period_late`, `fertile_start`) and UTC timestamps — never period dates, symptoms, moods, flow, or notes. Discreet mode (`discreet = true` by default) uses neutral wording with no cycle/health terms.
- **No external analytics, LLMs, or third-party image rendering:** All cycle predictions ([mathematical assumptions](docs/cycle-math.md)), cycle ring PNG graphics (`png.js`, `raster.js`, `glyphs.js`, `cycle_ring.js`, `ring_image.js`), stats, and English/Persian natural-language quick capture run deterministically inside the TGCloud V8 isolate. Images and `file_id`s are never persisted or sent to third parties.
- **Export & durable hard erase:** Users can export their stored JSON record or wipe all local TGCloud rows (`periods`, `daily_logs`, `partner_shares`, `processed_updates`, `users`) and cancel Worker relay schedules from Privacy / Settings. If remote relay cancellation fails transiently, Orbit queues a durable retry in `pending_relay_cancellations` (`0007_pending_relay_cancellations.sql`), reports `completelyDeleted: false` transparently instead of claiming full deletion, and drains retries on subsequent bot updates (`drainPendingRelayCancellations()`).

---

## Running Tests

```bash
npm test
```

This runs `node scripts/run_tests.mjs`, which verifies Node `>= 22`, auto-bootstraps `node_modules/sdk` from the tracked `tools/sdk_mock/` harness when missing, discovers and executes every `*.test.js` under `tests_tgcloud/` and `relay/test/`, and separates infrastructure failures (exit code `2`) from application/test failures (exit code `1`).

---

## Deploying TGCloud

TGCloud does not inject runtime secrets (`env`), and `tgcloud push` only uploads `.js` modules under `tgcloud/` — database schema changes require `tgcloud migrate`.

```bash
npx tgcloud status
npx tgcloud migrate
npx tgcloud push
```

Before pushing publicly, update `tgcloud/lib/relay_config.js` with your rotated Worker URL and shared HMAC secret, and avoid committing live secrets to public repositories.

---

## Deploying the Reminder Relay (`relay/`)

1. Apply the D1 schema (`relay/schema.sql`) to your Cloudflare D1 database.
2. Configure secrets in Cloudflare Workers:
   ```bash
   npx wrangler secret put RELAY_SECRET --cwd relay
   npx wrangler secret put BOT_TOKEN --cwd relay
   ```
3. Deploy the Worker (`npx wrangler deploy --cwd relay`).

### Relay Protections

- **HMAC-SHA256 replay window:** Rejects `/v1/schedule` and `/v1/cancel` requests older than 300s (`X-Orbit-Ts` + `X-Orbit-Sig`).
- **Caps & rate limiting:** Enforces `MAX_SCHEDULE_ITEMS = 10` per `/v1/schedule` request and per-chat sliding-window throttling (`429 Retry-After`).
- **DST-safe recurrence & bounded cron batching:** Daily reminders recompute the next local wall-clock time in the subscriber's IANA `tz` across DST changes, new users get jittered default reminder minutes (`09:00`–`09:14`), and the cron handler drains multiple `LIMIT 25` batches per tick within its batch budget.

---

## Legacy Files Note

If legacy Python prototype files remain under `bot/`, `migrations/versions/`, or `tests/`, they are **not** what runs in production on TGCloud; only `tgcloud/` and `relay/` are active. (`migrations/sql/` is still referenced by `tests_tgcloud/schema_migrations.test.js`.)
