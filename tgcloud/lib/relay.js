// tgcloud/lib/relay.js — Proactive reminder relay client.
// Sends zero health data to the external Cloudflare Worker relay.
// Interacts with SDK fetch and handles network retries and relayDirty tracking.

import { fetch } from 'sdk';
import { db, eq } from 'sdk/db';
import { users } from '../schema.js';
import { RELAY_CONFIG } from './relay_config.js';
import { buildSchedule } from './reminders.js';

/**
 * Computes HMAC-SHA256 hex signature using Web Crypto API.
 */
export async function signHmac(payload, secret) {
  if (!secret) return '';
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

/**
 * Synchronizes the user's notification schedule with the Cloudflare Worker relay.
 * Privacy invariant: Only chatId, tz, lang, discreet flag, kinds, and timestamps are sent.
 * No flow, symptom, mood, or note text is ever transmitted.
 *
 * @param {Object} user - User record from DB
 * @param {Object} [prediction] - Output of predictCycle()
 * @param {Date} [now=new Date()] - Reference time
 * @returns {Promise<{ ok: boolean, error?: string, skipped?: boolean }>}
 */
export async function syncSchedule(user, prediction = null, now = new Date(), options = {}) {
  if (!user) return { ok: false, error: 'User is required' };

  // If push is disabled or no consent, ensure relay is cleared
  if (!user.pushOn || !user.pushConsentAt) {
    return cancelSchedule(user.tgId);
  }

  const items = buildSchedule(user, prediction, now, options);

  if (!RELAY_CONFIG.url || !RELAY_CONFIG.secret) {
    // Relay not configured yet in this environment
    if (user.id) {
      await db.update(users).set({ relayDirty: true }).where(eq(users.id, user.id)).run();
    }
    return { ok: false, error: 'relay_not_configured', skipped: true };
  }

  const bodyObj = {
    chatId: user.tgId,
    tz: user.timezone || user.tz || 'UTC',
    lang: user.language || 'en',
    discreet: Boolean(user.discreet),
    items,
  };

  const bodyStr = JSON.stringify(bodyObj);
  const ts = Math.floor(Date.now() / 1000).toString();
  const sig = await signHmac(`${ts}.${bodyStr}`, RELAY_CONFIG.secret);

  try {
    const res = await fetch(`${RELAY_CONFIG.url}/v1/schedule`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Orbit-Ts': ts,
        'X-Orbit-Sig': sig,
      },
      body: bodyStr,
    });

    if (res.ok) {
      if (user.id) {
        await db.update(users).set({ relayDirty: false }).where(eq(users.id, user.id)).run();
      }
      return { ok: true, count: items.length };
    } else {
      if (user.id) {
        await db.update(users).set({ relayDirty: true }).where(eq(users.id, user.id)).run();
      }
      return { ok: false, error: `relay_http_${res.status}` };
    }
  } catch {
    if (user.id) {
      await db.update(users).set({ relayDirty: true }).where(eq(users.id, user.id)).run();
    }
    return { ok: false, error: 'relay_network_error' };
  }
}

/**
 * Cancels all notifications for a chat ID on the Cloudflare Worker relay.
 *
 * @param {number|string} chatId - Telegram chat/user ID
 * @returns {Promise<{ ok: boolean, error?: string, skipped?: boolean }>}
 */
export async function cancelSchedule(chatId) {
  if (!chatId) return { ok: false, error: 'Chat ID required' };
  if (!RELAY_CONFIG.url || !RELAY_CONFIG.secret) {
    return { ok: true, skipped: true };
  }

  const bodyObj = { chatId };
  const bodyStr = JSON.stringify(bodyObj);
  const ts = Math.floor(Date.now() / 1000).toString();
  const sig = await signHmac(`${ts}.${bodyStr}`, RELAY_CONFIG.secret);

  try {
    const res = await fetch(`${RELAY_CONFIG.url}/v1/cancel`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Orbit-Ts': ts,
        'X-Orbit-Sig': sig,
      },
      body: bodyStr,
    });

    return { ok: res.ok };
  } catch {
    return { ok: false, error: 'cancel_network_error' };
  }
}
