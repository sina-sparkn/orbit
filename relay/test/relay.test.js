// relay/test/relay.test.js — Unit tests for Cloudflare Worker proactive reminder scheduler.

import test from 'node:test';
import assert from 'node:assert/strict';
import worker from '../src/index.js';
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
