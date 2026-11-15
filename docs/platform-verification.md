# Phase 0: TGCloud Platform Verification Report

This document records the empirical verification of the Telegram Cloud (TGCloud) serverless platform capabilities for the Orbit cycle tracking bot. All tests were conducted against the live cloud runtime environment (`app9275228334`) using `npx tgcloud run`.

---

## 1. Scheduled / Periodic Execution

**Question:** Can TGCloud run scheduled or periodic code?
**Finding:** **No.**

### Verification Evidence:
- **CLI Commands (`npx tgcloud --help`):** Only development and deployment commands exist (`login`, `init`, `add`, `push`, `status`, `diff`, `run`, `pull`, `fetch`, `reset`, `migrate`, `webhook`, `completion`, `upgrade`). There are no commands or flags for scheduling or cron triggers.
- **Allowed Handlers (`npx tgcloud add handlers`):** All valid handler names correspond strictly to incoming Telegram Bot API `Update` types:
  `edited_message`, `stopped_message_generation`, `channel_post`, `edited_channel_post`, `business_connection`, `business_message`, `edited_business_message`, `deleted_business_messages`, `inline_query`, `chosen_inline_result`, `widget_query`, `shared_widget_query`, `guest_message`, `shipping_query`, `pre_checkout_query`, `purchased_paid_media`, `subscription`, `message_reaction`, `message_reaction_count`, `poll`, `poll_answer`, `my_chat_member`, `chat_member`, `chat_join_request`, `chat_boost`, `removed_chat_boost`, `managed_bot` (along with `message` and `callback_query`).
  There are no timer, interval, or cron handlers.
- **Project Configuration (`schema/tgcloud.json`):** Only schema and static front-end hosting configuration (`static: { source, spa, immutable, headers, redirects }`) are supported.
- **Runtime Model:** V8 isolates are strictly event-driven; code executes only upon an incoming Telegram webhook update or an incoming Mini App endpoint HTTP call (`POST /api/<name>`).

---

## 2. Secrets / Environment Store and Cryptography

**Question:** Is there a secrets/env store? Is `crypto.subtle` available in the isolate?
**Finding:**
- **Secrets / Env Store:** **No.**
- **`crypto.subtle`:** **Yes.**

### Verification Evidence:
Execution probe executed directly inside the live V8 isolate returned:
```json
{
  "hasProcess": false,
  "hasProcessEnv": false,
  "envKeys": [],
  "hasEnvGlobal": false,
  "hasGlobalCrypto": true,
  "hasCryptoSubtle": true,
  "cryptoSubtleWorks": true,
  "sdkKeys": ["BotApiError", "EndpointError", "FormData", "InputFile", "api", "db", "fetch"],
  "ctxKeys": ["initData"],
  "globalKeys": ["Infinity", "NaN", "undefined", "SuppressedError", "Atomics", "Uint8ClampedArray", "Float16Array", "Iterator", "DisposableStack", "AsyncDisposableStack", "SharedArrayBuffer", "WebAssembly", "TextEncoder", "TextDecoder", "crypto"]
}
```

### Architectural Implications:
1. `globalThis.crypto` and `crypto.subtle` are fully standard and operational in the V8 isolate. AES-GCM key generation and encryption/decryption are cryptographically supported.
2. Because there is **no secret manager or environment variable injection** at runtime, any encryption key would either have to be derived from user-held data, hardcoded into source code (which is insecure and violates Rule 9.3 of `AGENTS.md`: *"The key comes from env or a secret manager, never from the DB"*), or stored in the database.
3. In accordance with the prompt's instructions for Phase 5:
   *"Privacy: encrypt sensitive fields ONLY if Phase 0 finds a real secret store. Otherwise state plainly in /privacy what is not protected (tgId is stored, data lives on the platform, bot chats aren't end-to-end encrypted)."*
   Therefore, we will not introduce artificial key hardcoding. Instead, we ensure full transparency in `/privacy`.

---

## 3. Bot Setup via `tgcloud run`

**Question:** Can bot commands, menu button, and descriptions (`setMyCommands`, `setChatMenuButton`, `setMyDescription`, `setMyShortDescription`) be configured via `tgcloud run`?
**Finding:** **Yes, 100% functional.**

### Verification Evidence:
Tested and verified via `api.<method>` inside the cloud runner:
- `api.setMyCommands`: Configured 11 core commands (`start`, `period_start`, `period_end`, `status`, `log`, `history`, `stats`, `settings`, `privacy`, `export`, `delete_my_data`). Confirmed via `api.getMyCommands`.
- `api.setChatMenuButton`: Configured `{ type: 'commands' }`. Confirmed via `api.getChatMenuButton`.
- `api.setMyDescription`: Configured full bot description. Confirmed via `api.getMyDescription`.
- `api.setMyShortDescription`: Configured short description. Confirmed via `api.getMyShortDescription`.

---

## 4. Reminders Architecture: Options, Trade-offs & Decision

Because TGCloud has no built-in scheduler, stored reminder preferences (`remindersOn`, `remindTime`, `remindDaysBefore`) cannot be autonomously fired by the platform.

### Platform Constraint on Endpoints:
TGCloud endpoints (`endpoints/<name>.js`) require platform-verified Telegram Mini App `initData` (`ctx.initData`). Calls without valid Telegram init data receive an immediate HTTP 401 from the platform. Consequently, an external cron service cannot directly call a TGCloud endpoint to trigger actions.

### Evaluated Options & Trade-offs:
1. **External Webhook to TGCloud Endpoint:** Incompatible with platform security model; external requests lack valid Telegram `initData` and are rejected with 401.
2. **Catch-Up on Next User Interaction:** Pure TGCloud, 100% self-contained, but only delivers messages when the user opens the bot.
3. **Proactive Cloudflare Worker with Cron Trigger (Selected for Phase 3):** A dedicated Cloudflare Worker with a Cron Trigger and D1 database holds schedule timestamps and calls Telegram's `sendMessage` directly, authorized via HMAC signature from the bot when schedules change.

### Architecture Decision:
- **Phase 1 & 2:** Reminders are **catch-up banners only** displayed upon opening the bot (`/start`, `/status`, and home card). In settings and onboarding, the reminder option is explicitly labelled: **"Heads-up when I open the bot"** so we never promise push notifications that the serverless platform cannot autonomously deliver.
- **Phase 3:** Dedicated Cloudflare Worker + Cron Trigger relay for proactive scheduled push delivery.

