// relay/test/relay.test.js — Unit tests for Cloudflare Worker proactive reminder scheduler.

import test from 'node:test';
import assert from 'node:assert/strict';
import worker, {
  computeNextDailyUtc,
  CRON_BATCH_SIZE,
  MAX_SCHEDULE_ITEMS,
  RATE_LIMIT_MAX_REQUESTS,
  resetRateLimiter,
} from '../src/index.js';
import { getNotificationPayload, NOTIFICATION_TEMPLATES } from '../src/templates.js';

// Helper to compute HMAC in node tests
async function computeTestHmac(payload, secret) {
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey(
    'raw',
    enc.encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  );
  const signatureBytes = await crypto.subtle.sign('HMAC', key, enc.encode(payload));
  return Array.from(new Uint8Array(signatureBytes))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

test('Relay Templates — Discrete vs detailed rendering across kinds', () => {
  const kinds = ['daily_log', 'pill', 'period_soon', 'period_late', 'fertile_start'];

  for (const kind of kinds) {
    const discreet = getNotificationPayload(kind, 'en', true);
    assert(discreet.text.includes('Orbit') || discreet.text.includes('reminder'));
    assert(discreet.reply_markup.inline_keyboard.length > 0);

    const detailed = getNotificationPayload(kind, 'en', false);
    assert(detailed.reply_markup.inline_keyboard.length > 0);
  }
});

test('Relay API — GET /health returns { ok: true }', async () => {
  const req = new Request('https://relay.orbit.local/health', { method: 'GET' });
  const res = await worker.fetch(req, {}, {});
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.equal(body.ok, true);
});

test('Relay API — Rejects requests with missing or invalid HMAC signature', async () => {
  const env = { RELAY_SECRET: 'super-secret' };
  const req = new Request('https://relay.orbit.local/v1/schedule', {
    method: 'POST',
    body: JSON.stringify({ chatId: 12345 }),
  });

  const res = await worker.fetch(req, env, {});
  assert.equal(res.status, 401);
  const body = await res.json();
  assert.equal(body.ok, false);
  assert.equal(body.error, 'Unauthorized');
});

test('Relay API — Accepts valid HMAC signature and processes /v1/schedule', async () => {
  const secret = 'super-secret-key';
  const env = {
    RELAY_SECRET: secret,
    DB: {
      prepare: (sql) => ({
        bind: (...args) => ({ sql, args }),
      }),
      batch: async (statements) => {
        assert(statements.length >= 2);
        return [];
      },
    },
  };

  const payloadObj = {
    chatId: 98765,
    tz: 'Europe/Paris',
    lang: 'en',
    discreet: true,
    items: [
      { kind: 'daily_log', fireAtUtc: '2026-11-16T08:00:00Z', repeatDaily: true },
      { kind: 'period_soon', fireAtUtc: '2026-11-18T08:00:00Z', repeatDaily: false },
    ],
  };

  const rawBody = JSON.stringify(payloadObj);
  const ts = Math.floor(Date.now() / 1000).toString();
  const sig = await computeTestHmac(`${ts}.${rawBody}`, secret);

  const req = new Request('https://relay.orbit.local/v1/schedule', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-Orbit-Ts': ts,
      'X-Orbit-Sig': sig,
    },
    body: rawBody,
  });

  const res = await worker.fetch(req, env, {});
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.equal(body.ok, true);
  assert.equal(body.count, 2);
});

test('Relay API — Accepts valid HMAC signature and processes /v1/cancel', async () => {
  const secret = 'super-secret-key';
  let deletedChatId = null;
  const env = {
    RELAY_SECRET: secret,
    DB: {
      prepare: (sql) => ({
        bind: (chatId) => {
          deletedChatId = chatId;
          return { sql, chatId };
        },
      }),
      batch: async (statements) => {
        assert.equal(statements.length, 2);
        return [];
      },
    },
  };

  const payloadObj = { chatId: 98765 };
  const rawBody = JSON.stringify(payloadObj);
  const ts = Math.floor(Date.now() / 1000).toString();
  const sig = await computeTestHmac(`${ts}.${rawBody}`, secret);

  const req = new Request('https://relay.orbit.local/v1/cancel', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-Orbit-Ts': ts,
      'X-Orbit-Sig': sig,
    },
    body: rawBody,
  });

  const res = await worker.fetch(req, env, {});
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.equal(body.ok, true);
  assert.equal(deletedChatId, 98765);
});

test('Relay Cron — Leases and fires due notifications', async () => {
  let telegramSent = false;
  let leased = false;

  const env = {
    BOT_TOKEN: 'fake-bot-token',
    DB: {
      prepare: (sql) => ({
        bind: (...args) => ({
          all: async () => ({
            results: [
              {
                id: 1,
                chat_id: 12345,
                kind: 'daily_log',
                fire_at_utc: '2026-11-16T08:00:00Z',
                repeat_daily: 1,
                attempts: 0,
                tz: 'UTC',
                lang: 'en',
                discreet: 1,
                unacked_count: 0,
              },
            ],
          }),
          run: async () => {
            leased = true;
            return { success: true };
          },
        }),
      }),
      batch: async () => [],
    },
  };

  // Mock global fetch for Telegram sendMessage
  const origFetch = globalThis.fetch;
  globalThis.fetch = async (url, opts) => {
    if (url.includes('api.telegram.org')) {
      telegramSent = true;
      return new Response(JSON.stringify({ ok: true }), { status: 200 });
    }
    return origFetch(url, opts);
  };

  try {
    await worker.scheduled({}, env, {});
    assert.equal(leased, true);
    assert.equal(telegramSent, true);
  } finally {
    globalThis.fetch = origFetch;
  }
});

test('Relay DST — computeNextDailyUtc preserves local wall-clock time across DST shifts', () => {
  // Europe/London springs forward on 2026-03-29 at 01:00 UTC (09:00 GMT -> 09:00 BST = 08:00 UTC)
  const springNext = computeNextDailyUtc('2026-03-28T09:00:00.000Z', 'Europe/London');
  assert.equal(springNext, '2026-03-29T08:00:00.000Z');

  // Europe/London falls back on 2026-10-25 at 01:00 UTC (09:00 BST = 08:00 UTC -> 09:00 GMT = 09:00 UTC)
  const fallNext = computeNextDailyUtc('2026-10-24T08:00:00.000Z', 'Europe/London');
  assert.equal(fallNext, '2026-10-25T09:00:00.000Z');

  // Fixed UTC+3:30 zone (Asia/Tehran) remains stable day over day
  const tehranNext = computeNextDailyUtc('2026-03-28T05:30:00.000Z', 'Asia/Tehran');
  assert.equal(tehranNext, '2026-03-29T05:30:00.000Z');
});

test('Relay API — Enforces MAX_SCHEDULE_ITEMS cap and per-chat rate limits', async () => {
  resetRateLimiter();
  const secret = 'super-secret-key';
  const env = {
    RELAY_SECRET: secret,
    DB: {
      prepare: (sql) => ({ bind: (...args) => ({ sql, args }) }),
      batch: async () => [],
    },
  };

  // 1. Exceed MAX_SCHEDULE_ITEMS -> 400
  const tooManyItems = Array.from({ length: MAX_SCHEDULE_ITEMS + 1 }, (_, idx) => ({
    kind: `daily_log_${idx}`,
    fireAtUtc: '2026-11-16T08:00:00Z',
    repeatDaily: true,
  }));
  const overflowBody = JSON.stringify({
    chatId: 77777,
    tz: 'UTC',
    lang: 'en',
    discreet: true,
    items: tooManyItems,
  });
  const ts = Math.floor(Date.now() / 1000).toString();
  const overflowSig = await computeTestHmac(`${ts}.${overflowBody}`, secret);
  const overflowRes = await worker.fetch(
    new Request('https://relay.orbit.local/v1/schedule', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Orbit-Ts': ts, 'X-Orbit-Sig': overflowSig },
      body: overflowBody,
    }),
    env,
    {}
  );
  assert.equal(overflowRes.status, 400);

  // 2. Exhaust RATE_LIMIT_MAX_REQUESTS for same chatId -> next call returns 429
  const validBody = JSON.stringify({
    chatId: 55555,
    tz: 'UTC',
    lang: 'en',
    discreet: true,
    items: [{ kind: 'daily_log', fireAtUtc: '2026-11-16T08:00:00Z', repeatDaily: true }],
  });
  const validSig = await computeTestHmac(`${ts}.${validBody}`, secret);
  for (let i = 0; i < RATE_LIMIT_MAX_REQUESTS; i++) {
    const okRes = await worker.fetch(
      new Request('https://relay.orbit.local/v1/schedule', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Orbit-Ts': ts, 'X-Orbit-Sig': validSig },
        body: validBody,
      }),
      env,
      {}
    );
    assert.equal(okRes.status, 200);
  }

  const throttledRes = await worker.fetch(
    new Request('https://relay.orbit.local/v1/schedule', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Orbit-Ts': ts, 'X-Orbit-Sig': validSig },
      body: validBody,
    }),
    env,
    {}
  );
  assert.equal(throttledRes.status, 429);
  assert.ok(throttledRes.headers.get('Retry-After'));
});

test('Relay Cron — Processes multiple batches per tick when backlog exceeds 25', async () => {
  let sentCount = 0;
  let selectBatchCalls = 0;
  let updatedFireAtUtc = null;

  const makeRow = (id) => ({
    id,
    chat_id: 10000 + id,
    kind: 'daily_log',
    fire_at_utc: '2026-03-28T09:00:00.000Z',
    repeat_daily: 1,
    attempts: 0,
    tz: 'Europe/London',
    lang: 'en',
    discreet: 1,
    unacked_count: 0,
  });

  const env = {
    BOT_TOKEN: 'fake-bot-token',
    DB: {
      prepare: (sql) => ({
        bind: (...args) => ({
          all: async () => {
            selectBatchCalls += 1;
            if (selectBatchCalls === 1) {
              return { results: Array.from({ length: CRON_BATCH_SIZE }, (_, i) => makeRow(i + 1)) };
            }
            if (selectBatchCalls === 2) {
              return { results: [makeRow(99)] };
            }
            return { results: [] };
          },
          run: async () => {
            if (sql.startsWith('UPDATE notifications SET fire_at_utc')) {
              updatedFireAtUtc = args[0];
            }
            return { success: true };
          },
        }),
      }),
      batch: async () => [],
    },
  };

  const origFetch = globalThis.fetch;
  globalThis.fetch = async (url, opts) => {
    if (url.includes('api.telegram.org')) {
      sentCount += 1;
      return new Response(JSON.stringify({ ok: true }), { status: 200 });
    }
    return origFetch(url, opts);
  };

  try {
    await worker.scheduled({}, env, {});
    assert.equal(selectBatchCalls, 2);
    assert.equal(sentCount, CRON_BATCH_SIZE + 1);
    assert.equal(updatedFireAtUtc, '2026-03-29T08:00:00.000Z');
  } finally {
    globalThis.fetch = origFetch;
  }
});
