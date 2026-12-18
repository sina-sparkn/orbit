// tests_tgcloud/phase3_relay.test.js — Comprehensive unit & contract tests for Phase 3 relay client & schedule builder.

import test from 'node:test';
import assert from 'node:assert/strict';

import {
  buildSchedule,
  getDefaultRemindTime,
  localToUtc,
  getUserLocalParts,
  isQuietHour,
  clampToQuietHours,
} from '../tgcloud/lib/reminders.js';
import { signHmac, syncSchedule, cancelSchedule } from '../tgcloud/lib/relay.js';
import { RELAY_CONFIG } from '../tgcloud/lib/relay_config.js';
import { canRouteCallback } from '../tgcloud/lib/callback_router.js';
import { settingsKeyboard, pushConsentKeyboard } from '../tgcloud/lib/keyboards.js';

test('Phase 3 — buildSchedule skips when push is not enabled or consent is missing', () => {
  const userNoPush = {
    pushOn: false,
    pushConsentAt: '2026-11-01T10:00:00Z',
    timezone: 'Europe/Paris',
  };
  assert.deepEqual(buildSchedule(userNoPush, null), []);

  const userNoConsent = {
    pushOn: true,
    pushConsentAt: null,
    timezone: 'Europe/Paris',
  };
  assert.deepEqual(buildSchedule(userNoConsent, null), []);
});

test('Phase 3 — buildSchedule schedules daily log at user remindTime in their timezone', () => {
  const user = {
    pushOn: true,
    pushConsentAt: '2026-11-01T10:00:00Z',
    timezone: 'Europe/Paris',
    remindTime: '09:00',
    mode: 'tracking',
    quietStart: '22:00',
    quietEnd: '08:00',
  };

  // Reference now: 2026-11-16 06:00:00 UTC (07:00 Paris)
  const now = new Date('2026-11-16T06:00:00Z');
  const items = buildSchedule(user, null, now);

  assert.equal(items.length, 1);
  assert.equal(items[0].kind, 'daily_log');
  assert.equal(items[0].repeatDaily, true);
  // Paris is UTC+1 in November: 09:00 Paris = 08:00 UTC
  assert.equal(items[0].fireAtUtc, '2026-11-16T08:00:00.000Z');
});

test('Phase 3 — buildSchedule schedules pill reminder in contraception pill mode', () => {
  const user = {
    pushOn: true,
    pushConsentAt: '2026-11-01T10:00:00Z',
    timezone: 'America/New_York',
    remindTime: '21:00',
    mode: 'contraception',
    contraceptionType: 'pill',
    quietStart: '23:00',
    quietEnd: '07:00',
  };

  // Reference now: 2026-11-16 12:00:00 UTC (07:00 NY)
  const now = new Date('2026-11-16T12:00:00Z');
  const items = buildSchedule(user, null, now);

  assert.equal(items.length, 1);
  assert.equal(items[0].kind, 'pill');
  assert.equal(items[0].repeatDaily, true);
  // NY is UTC-5 in November: 21:00 NY = 02:00 UTC next day
  assert.equal(items[0].fireAtUtc, '2026-11-17T02:00:00.000Z');
});

test('Phase 3 — Quiet hours clamp reminders outside quiet window', () => {
  assert.equal(isQuietHour(23, 0, '22:00', '08:00'), true);
  assert.equal(isQuietHour(7, 30, '22:00', '08:00'), true);
  assert.equal(isQuietHour(14, 0, '22:00', '08:00'), false);

  const clamped = clampToQuietHours(23, 30, '22:00', '08:00');
  assert.equal(clamped.hour, 8);
  assert.equal(clamped.minute, 0);

  const userInsideQuiet = {
    pushOn: true,
    pushConsentAt: '2026-11-01T10:00:00Z',
    timezone: 'Europe/London',
    remindTime: '23:30', // Inside quiet hours 22:00-08:00
    quietStart: '22:00',
    quietEnd: '08:00',
  };

  const now = new Date('2026-11-16T06:00:00Z');
  const items = buildSchedule(userInsideQuiet, null, now);
  // Remind time 23:30 is clamped to 08:00 London (08:00 UTC in Nov)
  assert.equal(items[0].fireAtUtc, '2026-11-16T08:00:00.000Z');
});

test('Phase 3 — Cycle prediction items: period_soon, period_late, fertile_start', () => {
  const user = {
    pushOn: true,
    pushConsentAt: '2026-11-01T10:00:00Z',
    timezone: 'UTC',
    remindTime: '09:00',
    remindersOn: true,
    fertileMsgsOn: true,
    remindDaysBefore: 2,
    mode: 'tracking',
  };

  const prediction = {
    nextPeriodRange: {
      start: new Date('2026-11-20T00:00:00Z'),
      end: new Date('2026-11-23T00:00:00Z'),
    },
    fertileRange: {
      start: new Date('2026-11-18T00:00:00Z'),
      end: new Date('2026-11-24T00:00:00Z'),
    },
  };

  const now = new Date('2026-11-16T06:00:00Z');
  const items = buildSchedule(user, prediction, now);

  const kinds = items.map((i) => i.kind);
  assert(kinds.includes('daily_log'));
  assert(kinds.includes('period_soon'));
  assert(kinds.includes('period_late'));
  assert(kinds.includes('fertile_start'));

  const periodSoon = items.find((i) => i.kind === 'period_soon');
  // 2 days before Nov 20 = Nov 18 at 09:00 UTC
  assert.equal(periodSoon.fireAtUtc, '2026-11-18T09:00:00.000Z');

  const periodLate = items.find((i) => i.kind === 'period_late');
  // 1 day after Nov 23 = Nov 24 at 09:00 UTC
  assert.equal(periodLate.fireAtUtc, '2026-11-24T09:00:00.000Z');

  const fertileStart = items.find((i) => i.kind === 'fertile_start');
  assert.equal(fertileStart.fireAtUtc, '2026-11-18T09:00:00.000Z');
});

test('Phase 3 — Suppression: Pregnant mode suppresses cycle predictions from schedule', () => {
  const pregnantUser = {
    pushOn: true,
    pushConsentAt: '2026-11-01T10:00:00Z',
    timezone: 'UTC',
    remindTime: '09:00',
    isPregnant: true,
    mode: 'pregnancy',
    remindersOn: true,
  };

  const prediction = {
    nextPeriodRange: {
      start: new Date('2026-11-20T00:00:00Z'),
      end: new Date('2026-11-23T00:00:00Z'),
    },
  };

  const now = new Date('2026-11-16T06:00:00Z');
  const items = buildSchedule(pregnantUser, prediction, now);

  // Daily log check-in remains, but cycle predictions are strictly suppressed
  assert.equal(items.length, 1);
  assert.equal(items[0].kind, 'daily_log');
});

test('Phase 3 — Privacy Invariant: Schedule items contain ZERO health data', () => {
  const user = {
    pushOn: true,
    pushConsentAt: '2026-11-01T10:00:00Z',
    timezone: 'UTC',
    remindTime: '09:00',
    remindersOn: true,
    fertileMsgsOn: true,
  };

  const prediction = {
    nextPeriodRange: {
      start: new Date('2026-11-20T00:00:00Z'),
      end: new Date('2026-11-23T00:00:00Z'),
    },
  };

  const items = buildSchedule(user, prediction, new Date('2026-11-16T06:00:00Z'));
  for (const item of items) {
    const keys = Object.keys(item);
    assert(keys.every((k) => ['kind', 'fireAtUtc', 'repeatDaily', 'expiresAt'].includes(k)));
    assert(!('flow' in item));
    assert(!('symptoms' in item));
    assert(!('mood' in item));
    assert(!('notes' in item));
    assert(!('cycleDay' in item));
  }
});

test('Phase 3 — HMAC-SHA256 signature generation and consistency', async () => {
  const secret = 'test-secret-key-12345';
  const payload = '1731750000.{"chatId":123456}';

  const sig1 = await signHmac(payload, secret);
  const sig2 = await signHmac(payload, secret);
  assert.equal(sig1, sig2);
  assert.equal(typeof sig1, 'string');
  assert.equal(sig1.length, 64); // SHA-256 hex is 64 chars

  // Modified payload yields different signature
  const sigDiffPayload = await signHmac(payload + 'x', secret);
  assert.notEqual(sig1, sigDiffPayload);

  // Modified secret yields different signature
  const sigDiffSecret = await signHmac(payload, secret + 'x');
  assert.notEqual(sig1, sigDiffSecret);
});

test('Phase 3 — All proactive notification buttons route cleanly and obey 64-byte limit', () => {
  const callbacks = [
    'rm:open',
    'rm:started_today',
    'rm:snooze_1h',
    'rm:mute',
    'rm:toggle_push',
    'rm:toggle_discreet',
    'rm:consent_push',
    'rm:decline_push',
  ];

  for (const cb of callbacks) {
    assert(canRouteCallback(cb), `Callback "${cb}" must be routable`);
    assert(Buffer.byteLength(cb, 'utf-8') <= 64, `Callback "${cb}" exceeds 64 bytes`);
  }

  const consentKb = pushConsentKeyboard();
  for (const row of consentKb.inline_keyboard) {
    for (const btn of row) {
      assert(canRouteCallback(btn.callback_data));
      assert(Buffer.byteLength(btn.callback_data, 'utf-8') <= 64);
    }
  }

  const settingsKb = settingsKeyboard({ pushOn: true, discreet: true });
  for (const row of settingsKb.inline_keyboard) {
    for (const btn of row) {
      assert(canRouteCallback(btn.callback_data));
      assert(Buffer.byteLength(btn.callback_data, 'utf-8') <= 64);
    }
  }
});

test('Phase 3 — getDefaultRemindTime distributes default reminders across 09:00-09:14', () => {
  assert.equal(getDefaultRemindTime(15), '09:00');
  assert.equal(getDefaultRemindTime(22), '09:07');
  assert.equal(getDefaultRemindTime(29), '09:14');

  const user = {
    tgId: 22,
    pushOn: true,
    pushConsentAt: '2026-11-01T10:00:00Z',
    timezone: 'UTC',
    mode: 'tracking',
  };
  const now = new Date('2026-11-16T06:00:00Z');
  const items = buildSchedule(user, null, now);
  assert.equal(items[0].fireAtUtc, '2026-11-16T09:07:00.000Z');
});
