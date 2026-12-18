// relay/src/index.js — Cloudflare Worker proactive reminder scheduler.
// Interacts with D1, Cron Triggers, and Telegram Bot API.

import { getNotificationPayload } from './templates.js';

export const MAX_SCHEDULE_ITEMS = 10;
export const RATE_LIMIT_MAX_REQUESTS = 10;
export const RATE_LIMIT_WINDOW_MS = 60_000;
export const CRON_BATCH_SIZE = 25;
export const MAX_CRON_BATCHES_PER_TICK = 10;

// In-isolate sliding window rate limiter keyed by chatId to limit blast radius
// if a caller abuses /v1/schedule or /v1/cancel.
const chatRateLimits = new Map();

export function resetRateLimiter() {
  chatRateLimits.clear();
}

function checkChatRateLimit(chatId, nowMs = Date.now()) {
  const key = String(chatId);
  const existing = chatRateLimits.get(key);
  if (!existing || nowMs - existing.windowStartMs >= RATE_LIMIT_WINDOW_MS) {
    if (chatRateLimits.size >= 5000) {
      chatRateLimits.clear();
    }
    chatRateLimits.set(key, { windowStartMs: nowMs, count: 1 });
    return { allowed: true, retryAfterSec: 0 };
  }

  if (existing.count >= RATE_LIMIT_MAX_REQUESTS) {
    const remainingMs = RATE_LIMIT_WINDOW_MS - (nowMs - existing.windowStartMs);
    return { allowed: false, retryAfterSec: Math.max(1, Math.ceil(remainingMs / 1000)) };
  }

  existing.count += 1;
  return { allowed: true, retryAfterSec: 0 };
}

function getLocalPartsInTz(date, tz) {
  const fmt = new Intl.DateTimeFormat('en-CA', {
    timeZone: tz,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
    hourCycle: 'h23',
  });
  const map = Object.fromEntries(fmt.formatToParts(date).map((p) => [p.type, p.value]));
  const hourStr = map.hour === '24' ? '00' : map.hour;
  return {
    year: Number(map.year),
    month: Number(map.month),
    day: Number(map.day),
    hour: Number(hourStr),
    minute: Number(map.minute),
  };
}

function zonedToUtcDate(year, month, day, hour, minute, tz) {
  const targetUtcMs = Date.UTC(year, month - 1, day, hour, minute, 0, 0);
  let guessMs = targetUtcMs;
  for (let i = 0; i < 2; i++) {
    const p = getLocalPartsInTz(new Date(guessMs), tz);
    const renderedAsUtcMs = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, 0, 0);
    const offsetMs = renderedAsUtcMs - guessMs;
    guessMs = targetUtcMs - offsetMs;
  }
  return new Date(guessMs);
}

/**
 * Recompute the next daily occurrence preserving local wall-clock time in `tz` across DST changes.
 */
export function computeNextDailyUtc(fireAtUtc, tz = 'UTC') {
  const baseDate = new Date(fireAtUtc);
  try {
    const local = getLocalPartsInTz(baseDate, tz || 'UTC');
    const nextCalendar = new Date(Date.UTC(local.year, local.month - 1, local.day + 1));
    return zonedToUtcDate(
      nextCalendar.getUTCFullYear(),
      nextCalendar.getUTCMonth() + 1,
      nextCalendar.getUTCDate(),
      local.hour,
      local.minute,
      tz || 'UTC'
    ).toISOString();
  } catch {
    return new Date(baseDate.getTime() + 86400000).toISOString();
  }
}

/**
 * Constant-time string comparison to prevent timing attacks.
 */
function timingSafeEqual(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string') return false;
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

/**
 * Validates HMAC-SHA256 signature for incoming TGCloud requests.
 */
async function verifyHmac(request, rawBody, secret) {
  const ts = request.headers.get('X-Orbit-Ts');
  const sig = request.headers.get('X-Orbit-Sig');
  if (!ts || !sig || !secret) return false;

  const timestamp = parseInt(ts, 10);
  if (isNaN(timestamp)) return false;

  const nowSec = Math.floor(Date.now() / 1000);
  if (Math.abs(nowSec - timestamp) > 300) {
    return false; // Replay window expired (> 5 min)
  }

  const payload = `${ts}.${rawBody}`;
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey(
    'raw',
    enc.encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  );

  const signatureBytes = await crypto.subtle.sign('HMAC', key, enc.encode(payload));
  const expectedSig = Array.from(new Uint8Array(signatureBytes))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');

  return timingSafeEqual(sig, expectedSig);
}

export default {
  /**
   * HTTP API router: /v1/schedule, /v1/cancel, /health
   */
  async fetch(request, env, ctx) {
    const url = new URL(request.url);

    if (request.method === 'GET' && url.pathname === '/health') {
      return new Response(JSON.stringify({ ok: true }), {
        headers: { 'Content-Type': 'application/json' },
      });
    }

    if (request.method === 'POST') {
      const rawBody = await request.text();
      const isValid = await verifyHmac(request, rawBody, env.RELAY_SECRET);
      if (!isValid) {
        return new Response(JSON.stringify({ ok: false, error: 'Unauthorized' }), {
          status: 401,
          headers: { 'Content-Type': 'application/json' },
        });
      }

      let data;
      try {
        data = JSON.parse(rawBody);
      } catch {
        return new Response(JSON.stringify({ ok: false, error: 'Invalid JSON' }), {
          status: 400,
          headers: { 'Content-Type': 'application/json' },
        });
      }

      if (url.pathname === '/v1/schedule') {
        const { chatId, tz, lang, discreet, items } = data;
        if (!chatId || !tz || !Array.isArray(items)) {
          return new Response(JSON.stringify({ ok: false, error: 'Missing required parameters' }), {
            status: 400,
            headers: { 'Content-Type': 'application/json' },
          });
        }

        if (items.length > MAX_SCHEDULE_ITEMS) {
          return new Response(
            JSON.stringify({ ok: false, error: `Too many schedule items (max ${MAX_SCHEDULE_ITEMS})` }),
            { status: 400, headers: { 'Content-Type': 'application/json' } }
          );
        }

        const rateCheck = checkChatRateLimit(chatId);
        if (!rateCheck.allowed) {
          return new Response(JSON.stringify({ ok: false, error: 'Too many requests' }), {
            status: 429,
            headers: {
              'Content-Type': 'application/json',
              'Retry-After': String(rateCheck.retryAfterSec),
            },
          });
        }

        const nowIso = new Date().toISOString();
        const statements = [
          env.DB.prepare(
            `INSERT INTO subscribers (chat_id, tz, lang, discreet, unacked_count, updated_at)
             VALUES (?, ?, ?, ?, 0, ?)
             ON CONFLICT(chat_id) DO UPDATE SET
               tz = excluded.tz,
               lang = excluded.lang,
               discreet = excluded.discreet,
               unacked_count = 0,
               updated_at = excluded.updated_at`
          ).bind(chatId, tz, lang || 'en', discreet ? 1 : 0, nowIso),
          env.DB.prepare(`DELETE FROM notifications WHERE chat_id = ?`).bind(chatId),
        ];

        for (const item of items) {
          if (!item.kind || !item.fireAtUtc) continue;
          statements.push(
            env.DB.prepare(
              `INSERT INTO notifications (chat_id, kind, fire_at_utc, repeat_daily, attempts, expires_at)
               VALUES (?, ?, ?, ?, 0, ?)`
            ).bind(
              chatId,
              item.kind,
              item.fireAtUtc,
              item.repeatDaily ? 1 : 0,
              item.expiresAt || new Date(Date.now() + 45 * 86400000).toISOString()
            )
          );
        }

        await env.DB.batch(statements);

        return new Response(JSON.stringify({ ok: true, count: items.length }), {
          headers: { 'Content-Type': 'application/json' },
        });
      }

      if (url.pathname === '/v1/cancel') {
        const { chatId } = data;
        if (!chatId) {
          return new Response(JSON.stringify({ ok: false, error: 'Missing chatId' }), {
            status: 400,
            headers: { 'Content-Type': 'application/json' },
          });
        }

        const rateCheck = checkChatRateLimit(chatId);
        if (!rateCheck.allowed) {
          return new Response(JSON.stringify({ ok: false, error: 'Too many requests' }), {
            status: 429,
            headers: {
              'Content-Type': 'application/json',
              'Retry-After': String(rateCheck.retryAfterSec),
            },
          });
        }

        await env.DB.batch([
          env.DB.prepare(`DELETE FROM notifications WHERE chat_id = ?`).bind(chatId),
          env.DB.prepare(`DELETE FROM subscribers WHERE chat_id = ?`).bind(chatId),
        ]);

        return new Response(JSON.stringify({ ok: true }), {
          headers: { 'Content-Type': 'application/json' },
        });
      }
    }

    return new Response(JSON.stringify({ ok: false, error: 'Not Found' }), {
      status: 404,
      headers: { 'Content-Type': 'application/json' },
    });
  },

  /**
   * Cron Trigger handler: runs periodically (e.g. every minute).
   */
  async scheduled(event, env, ctx) {
    const now = new Date();
    const nowIso = now.toISOString();
    const leaseDurationMs = 60000;
    const leaseUntilIso = new Date(now.getTime() + leaseDurationMs).toISOString();

    // 1. Select due notifications that are not locked or failed
    const query = `
      SELECT n.id, n.chat_id, n.kind, n.fire_at_utc, n.repeat_daily, n.attempts,
             s.tz, s.lang, s.discreet, s.unacked_count
      FROM notifications n
      JOIN subscribers s ON n.chat_id = s.chat_id
      WHERE (n.lease_until IS NULL OR n.lease_until < ?)
        AND n.fire_at_utc <= ?
        AND n.attempts < 3
        AND s.unacked_count < 3
      ORDER BY n.fire_at_utc ASC
      LIMIT ${CRON_BATCH_SIZE}
    `;

    let rateLimited = false;
    for (let batchIdx = 0; batchIdx < MAX_CRON_BATCHES_PER_TICK; batchIdx++) {
      const { results } = await env.DB.prepare(query).bind(nowIso, nowIso).all();
      if (!results || results.length === 0) {
        if (batchIdx === 0) {
          // Purge expired notifications and stale subscribers (> 60 days)
          const staleCutoff = new Date(now.getTime() - 60 * 86400000).toISOString();
          await env.DB.batch([
            env.DB.prepare(`DELETE FROM notifications WHERE expires_at < ?`).bind(nowIso),
            env.DB.prepare(`DELETE FROM subscribers WHERE updated_at < ?`).bind(staleCutoff),
          ]);
        }
        break;
      }

      for (const row of results) {
        // Take lease and bump attempts
        await env.DB.prepare(
          `UPDATE notifications SET lease_until = ?, attempts = attempts + 1 WHERE id = ?`
        ).bind(leaseUntilIso, row.id).run();

        const payload = getNotificationPayload(row.kind, row.lang, Boolean(row.discreet));

        let res;
        try {
          res = await fetch(`https://api.telegram.org/bot${env.BOT_TOKEN}/sendMessage`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              chat_id: row.chat_id,
              text: payload.text,
              parse_mode: 'HTML',
              reply_markup: payload.reply_markup,
            }),
          });
        } catch {
          // Network timeout / connection drop; lease will expire and allow retry
          continue;
        }

        if (res.ok) {
          // Increment anti-nag unacked_count
          await env.DB.prepare(
            `UPDATE subscribers SET unacked_count = unacked_count + 1 WHERE chat_id = ?`
          ).bind(row.chat_id).run();

          if (row.repeat_daily) {
            // Recompute next local day in user's tz to avoid DST drift
            const nextDayUtc = computeNextDailyUtc(row.fire_at_utc, row.tz || 'UTC');
            await env.DB.prepare(
              `UPDATE notifications SET fire_at_utc = ?, lease_until = NULL, attempts = 0 WHERE id = ?`
            ).bind(nextDayUtc, row.id).run();
          } else {
            await env.DB.prepare(`DELETE FROM notifications WHERE id = ?`).bind(row.id).run();
          }
        } else if (res.status === 403) {
          // Bot blocked by user or user deleted chat -> purge immediately
          await env.DB.batch([
            env.DB.prepare(`DELETE FROM notifications WHERE chat_id = ?`).bind(row.chat_id),
            env.DB.prepare(`DELETE FROM subscribers WHERE chat_id = ?`).bind(row.chat_id),
          ]);
        } else if (res.status === 429) {
          // Rate limited: stop batch to avoid spamming
          rateLimited = true;
          break;
        }

        // Throttle subrequests to respect ~25 msgs/sec
        await new Promise((resolve) => setTimeout(resolve, 40));
      }

      if (rateLimited || results.length < CRON_BATCH_SIZE) {
        break;
      }
    }
  },
};
