import test from 'node:test';
import assert from 'node:assert/strict';
import module from 'node:module';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const sdkDbUrl = pathToFileURL(path.resolve('node_modules/sdk/db.js')).href;

let mockFetchHandler = async () => ({ status: 200, ok: true, json: async () => ({}), text: async () => '' });

module.registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === 'sdk') {
      return { shortCircuit: true, url: 'mock://orbit2-sdk' };
    }
    return nextResolve(specifier, context);
  },
  load(url, context, nextLoad) {
    if (url === 'mock://orbit2-sdk') {
      return {
        shortCircuit: true,
        format: 'module',
        source: `
          export * from '${sdkDbUrl}';
          export class BotApiError extends Error {
            constructor(message, code, parameters) {
              super(message);
              this.name = 'BotApiError';
              this.code = code;
              this.description = message;
              this.parameters = parameters;
            }
          }
          export class EndpointError extends Error {
            constructor(description, parameters) {
              super(description);
              this.name = 'EndpointError';
              this.description = description;
              this.parameters = parameters;
            }
          }
          export class InputFile {
            constructor(bytes, filename, opts) {
              this.bytes = bytes;
              this.filename = filename;
              this.opts = opts;
            }
          }
          export const api = new Proxy({}, {
            get(target, prop) {
              if (prop in target) return target[prop];
              return async () => ({ ok: true });
            },
          });
          export let fetch = (...args) => globalThis.__orbit2Fetch(...args);
        `,
      };
    }
    return nextLoad(url, context);
  },
});

globalThis.__orbit2Fetch = (...args) => mockFetchHandler(...args);

const { api, db, BotApiError } = await import('sdk');
const {
  deriveAesGcmKey,
  importRawAesKey,
  setEncryptionKeyProvider,
  configureRemoteKmsKeyProvider,
  getEncryptionStatus,
  encryptField,
  decryptField,
  isEncryptedValue,
  computeBlindToken,
} = await import('../tgcloud/lib/crypto.js');
const {
  predictCycle,
  computeCycleStats,
  parseISODate,
  formatISODate,
  diffDays,
} = await import('../tgcloud/lib/cycle.js');
const { generateCycleInsights } = await import('../tgcloud/lib/insights.js');
const {
  renderStructuredCard,
  clampTelegramHtml,
  validateTelegramHtml,
  plainTextLength,
} = await import('../tgcloud/lib/message_format.js');
const { dailyLogMenuKeyboard, calendarKeyboard } = await import('../tgcloud/lib/keyboards.js');
const { formatStatsCard, formatPrivacyHubCard, formatForecastCard, formatHomeCard, formatStatusPhotoCaption, formatFeelPickerCard } = await import('../tgcloud/lib/ui.js');
const { gregorianToJalali, jalaliToGregorian, jalaliMonthLength } = await import('../tgcloud/lib/strings.js');
const { cancelSchedule } = await import('../tgcloud/lib/relay.js');
const {
  upsertDailyLog,
  getDailyLog,
  getUserPeriods,
  exportUserData,
  deleteUserData,
  logPeriodStart,
  migrateUserHealthRecords,
  drainPendingRelayCancellations,
} = await import('../tgcloud/lib/services.js');
const { default: callbackHandler } = await import('../tgcloud/handlers/callback_query.js');
const { default: messageHandler } = await import('../tgcloud/handlers/message.js');

function createInMemoryDbMock(seed = {}) {
  const store = {
    users: [...(seed.users || [])],
    periods: [...(seed.periods || [])],
    daily_logs: [...(seed.daily_logs || [])],
    processed_updates: [...(seed.processed_updates || [])],
    partner_shares: [...(seed.partner_shares || [])],
    pending_relay_cancellations: [...(seed.pending_relay_cancellations || [])],
  };
  let nextId = 500;

  const evalCond = (row, cond) => {
    if (!cond) return true;
    if (cond.op === 'eq') {
      const colName = cond.a?.name || cond.a?.key;
      const prop = Object.keys(row).find((k) => k === colName) ||
        colName?.replace(/_([a-z])/g, (_, c) => c.toUpperCase());
      return row[prop] === cond.b;
    }
    if (cond.op === 'and' && Array.isArray(cond.args)) {
      return cond.args.every((c) => evalCond(row, c));
    }
    return true;
  };

  return {
    store,
    select: () => ({
      from: (table) => {
        const rows = store[table._name] || [];
        const chain = (filtered) => ({
          get: async () => filtered[0] || null,
          all: async () => [...filtered],
        });
        return {
          where: (cond) => chain(rows.filter((r) => evalCond(r, cond))),
          all: async () => [...rows],
          get: async () => rows[0] || null,
        };
      },
    }),
    insert: (table) => ({
      values: (vals) => {
        const row = { id: nextId++, ...vals };
        store[table._name].push(row);
        return {
          returning: () => ({ run: async () => [row] }),
          run: async () => ({ rowsAffected: 1 }),
        };
      },
    }),
    update: (table) => ({
      set: (patch) => ({
        where: (cond) => ({
          run: async () => {
            for (const row of store[table._name]) {
              if (evalCond(row, cond)) Object.assign(row, patch);
            }
            return { rowsAffected: 1 };
          },
        }),
      }),
    }),
    delete: (table) => ({
      where: (cond) => ({
        run: async () => {
          store[table._name] = store[table._name].filter((r) => !evalCond(r, cond));
          return { rowsAffected: 1 };
        },
      }),
    }),
  };
}

test('Crypto — AES-256-GCM encrypts with unique IVs, verifies AAD & tamper resistance, and integrates with services', async () => {
  const key = await deriveAesGcmKey('strong-passphrase-for-unit-test');
  const rawKey = await importRawAesKey('0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef');
  assert(key && rawKey);

  const c1 = await encryptField('cramps and fatigue', key, 'daily_logs:1');
  const c2 = await encryptField('cramps and fatigue', key, 'daily_logs:1');
  assert(isEncryptedValue(c1));
  assert.notEqual(c1, c2, 'Each encryption must use a fresh random IV');
  assert(!c1.includes('cramps'));

  assert.equal(await decryptField(c1, key, 'daily_logs:1'), 'cramps and fatigue');
  await assert.rejects(() => decryptField(c1, key, 'daily_logs:2'), /./, 'Wrong AAD must fail auth tag');

  const tampered = c1.slice(0, -2) + (c1.endsWith('AA') ? 'BB' : 'AA');
  await assert.rejects(() => decryptField(tampered, key, 'daily_logs:1'), /./, 'Tampered ciphertext must fail');

  // Legacy plaintext passes through safely
  assert.equal(await decryptField('legacy plaintext', key, 'daily_logs:1'), 'legacy plaintext');

  // End-to-end service encryption + decryption + export
  const mockDb = createInMemoryDbMock({
    users: [{ id: 1, tgId: 901, tz: 'UTC', lang: 'en', consentAt: '2026-01-01T00:00:00Z', createdAt: '2026-01-01T00:00:00Z' }],
  });
  const origDb = { select: db.select, insert: db.insert, update: db.update, delete: db.delete };
  db.select = mockDb.select;
  db.insert = mockDb.insert;
  db.update = mockDb.update;
  db.delete = mockDb.delete;
  setEncryptionKeyProvider(() => key);

  try {
    await upsertDailyLog(mockDb.store.users[0], '2026-12-01', {
      flow: 'medium',
      symptoms: ['cramps', 'headache'],
      note: 'Sensitive personal note',
    });

    const rawStored = mockDb.store.daily_logs[0];
    assert(isEncryptedValue(rawStored.note), 'Note stored in DB must be encrypted');
    assert(isEncryptedValue(rawStored.symptoms), 'Symptoms stored in DB must be encrypted');
    assert(!String(rawStored.note).includes('Sensitive personal note'));

    const loaded = await getDailyLog(1, '2026-12-01');
    assert.equal(loaded.note, 'Sensitive personal note');
    assert.deepEqual(loaded.symptoms, ['cramps', 'headache']);

    const exported = await exportUserData(mockDb.store.users[0]);
    assert.equal(exported.dailyLogs[0].note, 'Sensitive personal note');
  } finally {
    setEncryptionKeyProvider(null);
    Object.assign(db, origDb);
  }
});

test('Cycle Audit — Separates observed/estimates, independent irregularity flags, pattern shift, leap years, and perimenopause', () => {
  // 1. Independent user-reported irregularity vs statistical regularity
  const regularObserved = ['2026-01-01', '2026-01-29', '2026-02-26', '2026-03-26'];
  const stats = computeCycleStats(regularObserved, { periodFrequency: 'irregular' });
  assert.equal(stats.userReportedIrregular, true);
  assert.equal(stats.statisticallyIrregular, false);
  assert.equal(stats.isRegular, false);

  // 2. Sudden pattern shift detection ([28, 28, 28, 37, 38])
  const shifted = ['2026-01-01', '2026-01-29', '2026-02-26', '2026-03-26', '2026-05-02', '2026-06-09'];
  const shiftPred = predictCycle(shifted, { today: '2026-06-15' });
  assert.equal(shiftPred.stats.patternShiftDetected, true);
  assert(shiftPred.stats.trendDelta >= 6);
  assert.equal(shiftPred.estimates.isCalendarEstimateOnly, true);
  assert.equal(shiftPred.observed.exactIntervalCount, 5);

  // 3. Leap-year boundary (2024-02-15 + 28 days = 2024-03-14, crossing Feb 29)
  const leapDiff = diffDays(parseISODate('2024-02-15'), parseISODate('2024-03-14'));
  assert.equal(leapDiff, 28);
  assert.equal(formatISODate(parseISODate('2024-02-29')), '2024-02-29');
  assert.equal(parseISODate('2025-02-29'), null);

  // 4. Perimenopause mode widens physiological norm (21-60d)
  const periCycles = ['2026-01-01', '2026-02-20', '2026-04-09', '2026-05-29']; // ~49-50d cycles
  const periStats = computeCycleStats(periCycles, { mode: 'perimenopause' });
  assert.equal(periStats.statisticallyIrregular, false);
});

test('Insights Engine — Requires evidence thresholds, cites counts, and avoids diagnostic claims', () => {
  // Insufficient data produces zero insights
  const emptyRes = generateCycleInsights([{ startDate: '2026-10-01' }], [], {});
  assert.equal(emptyRes.hasEnoughData, false);
  assert.equal(emptyRes.insights.length, 0);

  // Sufficient data produces trend, bleeding duration, phase symptom pattern, and tracking consistency
  const periods = [
    { startDate: '2026-06-01', endDate: '2026-06-05' },
    { startDate: '2026-06-29', endDate: '2026-07-03' }, // 28d
    { startDate: '2026-07-27', endDate: '2026-07-31' }, // 28d
    { startDate: '2026-08-30', endDate: '2026-09-03' }, // 34d
    { startDate: '2026-10-04', endDate: '2026-10-08' }, // 35d
  ];
  const logs = [
    { logDate: '2026-08-30', symptoms: ['cramps'] },
    { logDate: '2026-10-04', symptoms: ['cramps'] },
    { logDate: '2026-10-05', symptoms: ['fatigue'] },
    { logDate: '2026-10-06', symptoms: ['fatigue'] },
  ];

  const res = generateCycleInsights(periods, logs, { lang: 'en' }, '2026-10-15');
  assert.equal(res.hasEnoughData, true);
  assert(res.insights.some((i) => i.id === 'cycle_trend'));
  assert(res.insights.some((i) => i.id === 'bleeding_duration'));
  const symInsight = res.insights.find((i) => i.id === 'phase_symptom_pattern');
  assert(symInsight && symInsight.bodyEn.includes('diagnosis'));

  const statsCard = formatStatsCard({ id: 1, lang: 'en' }, periods, logs, '2026-10-15');
  assert(statsCard.text.includes('PERSONAL INSIGHTS'));
});

test('Security, Deletion Retry & Blocked User (403) — Consent gate, validation, relay retry, and 403 handling', async () => {
  // 1. Input validation rejects impossible dates and out-of-range inputs
  const validUser = { id: 1, tgId: 111, tz: 'UTC', consentAt: '2026-01-01T00:00:00Z' };
  await assert.rejects(() => logPeriodStart(validUser, '2026-02-30'), /valid YYYY-MM-DD/i);
  await assert.rejects(() => upsertDailyLog(validUser, '2026-10-01', { painLevel: 9 }), /0 and 5/);
  await assert.rejects(() => upsertDailyLog(validUser, '2026-10-01', { flow: 'extreme' }), /Invalid flow/);

  // 2. Retry-safe cancelSchedule retries transient 500s and succeeds on 3rd attempt
  let attempts = 0;
  mockFetchHandler = async () => {
    attempts++;
    if (attempts < 3) return { ok: false, status: 500 };
    return { ok: true, status: 200 };
  };
  const retryRes = await cancelSchedule(111, { retries: 3, baseDelayMs: 0 });
  assert.equal(retryRes.ok, true);
  assert.equal(retryRes.attempts, 3);

  // 3. Unconsented user blocked at callback router AND deldata_yes reports partial relay failure honestly
  const mockDb = createInMemoryDbMock({
    users: [{ id: 2, tgId: 222, tz: 'UTC', lang: 'en', consentAt: null, onboardingStep: 'welcome' }],
  });
  const origDb = { select: db.select, insert: db.insert, update: db.update, delete: db.delete };
  const sent = [];
  const edits = [];
  db.select = mockDb.select;
  db.insert = mockDb.insert;
  db.update = mockDb.update;
  db.delete = mockDb.delete;
  api.answerCallbackQuery = async () => true;
  api.sendMessage = async (p) => { sent.push(p); return p; };
  api.editMessageText = async (p) => { edits.push(p); return p; };

  try {
    await callbackHandler(
      {
        id: 'cb-unconsented',
        from: { id: 222 },
        data: 'logflow_2026-10-01_medium',
        message: { chat: { id: 222, type: 'private' }, message_id: 10 },
      },
      { update: { update_id: 5001 } },
    );
    assert.equal(mockDb.store.daily_logs.length, 0, 'Unconsented callback must never write health logs');

    // Persistent relay failure during deletion reports honestly
    mockFetchHandler = async () => ({ ok: false, status: 503 });
    const delResult = await deleteUserData(mockDb.store.users[0]);
    assert.equal(delResult.ok, true);
    assert.equal(delResult.relayCancelled, false);

    // Re-seed user for deldata_yes callback test
    mockDb.store.users.push({ id: 3, tgId: 333, tz: 'UTC', lang: 'en', consentAt: '2026-01-01T00:00:00Z' });
    await callbackHandler(
      {
        id: 'cb-del',
        from: { id: 333 },
        data: 'deldata_yes',
        message: { chat: { id: 333, type: 'private' }, message_id: 11 },
      },
      { update: { update_id: 5002 } },
    );
    assert(edits.some((e) => e.text.includes('external reminder relay could not confirm cancellation')));

    // 4. 403 Forbidden marks user inactive without crashing
    mockDb.store.users.push({ id: 4, tgId: 444, tz: 'UTC', lang: 'en', consentAt: '2026-01-01T00:00:00Z', onboardingStep: 'done', pushOn: true });
    api.sendMessage = async () => {
      throw new BotApiError('Forbidden: bot was blocked by the user', 403);
    };
    await messageHandler(
      { chat: { id: 444, type: 'private' }, from: { id: 444 }, text: '/home' },
      { update: { update_id: 5003 } },
    );
    const blockedUser = mockDb.store.users.find((u) => u.tgId === 444);
    assert.equal(blockedUser.isActive, false);
    assert.equal(blockedUser.pushOn, false);
  } finally {
    mockFetchHandler = async () => ({ status: 200, ok: true, json: async () => ({}), text: async () => '' });
    Object.assign(db, origDb);
    delete api.answerCallbackQuery;
    delete api.sendMessage;
    delete api.editMessageText;
  }
});

test('Message Design System & Adaptive Check-in — Section spacing, caption limits, and phase-aware ordering', () => {
  const longBody = 'Line of calm guidance.\n'.repeat(100);
  const clamped = clampTelegramHtml(`<b>Header</b>\n\n${longBody}`, 200);
  assert(clamped.length <= 200);
  assert(!clamped.endsWith('<'));

  const card = renderStructuredCard({
    header: '🌸 <b>Orbit</b>',
    sections: [
      { heading: 'SECTION A', lines: ['Value 1'] },
      { heading: 'SECTION B', lines: ['Value 2'] },
    ],
  });
  assert.equal(
    card,
    '🌸 <b>Orbit</b>\n➖➖➖➖➖➖➖➖➖➖\n<b>SECTION A</b>\nValue 1\n➖➖➖➖➖➖➖➖➖➖\n<b>SECTION B</b>\nValue 2',
  );
  assert(plainTextLength(card) > 0);

  // Adaptive keyboard prioritizes luteal categories (pms, feelings, energy) + user preferences
  const lutealKb = dailyLogMenuKeyboard('2026-12-10', null, 'en', {
    trackingCategories: ['pms', 'energy'],
    cyclePhaseKey: 'luteal',
  });
  const firstRowCallbacks = lutealKb.inline_keyboard[0].map((b) => b.callback_data);
  assert(firstRowCallbacks.some((c) => c.startsWith('log_pms:')));
  assert(firstRowCallbacks.some((c) => c.startsWith('log_energy:')));
});

test('Second-Pass Audit — Key Status, Full Field Encryption, Blind Index & Legacy Migration', async () => {
  // 1. Honest status when no key provider / runtime secret is configured
  setEncryptionKeyProvider(null);
  configureRemoteKmsKeyProvider(null);
  delete globalThis.__ORBIT_ENCRYPTION_KEY__;
  const inactive = await getEncryptionStatus();
  assert.equal(inactive.active, false);
  assert.equal(inactive.mode, 'inactive_no_secret_store');

  const unconfiguredPrivacy = formatPrivacyHubCard({ id: 1, lang: 'en' }, inactive);
  assert(unconfiguredPrivacy.text.includes('inactive on this runtime'));
  assert(!unconfiguredPrivacy.text.includes('is active'));

  // 2. Runtime secret & Remote KMS key providers activate full encryption
  globalThis.__ORBIT_ENCRYPTION_KEY__ = '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';
  const runtimeStatus = await getEncryptionStatus();
  assert.equal(runtimeStatus.active, true);
  assert.equal(runtimeStatus.mode, 'runtime_env');

  const activePrivacy = formatPrivacyHubCard({ id: 1, lang: 'fa' }, runtimeStatus);
  assert(activePrivacy.text.includes('AES-256-GCM'));

  delete globalThis.__ORBIT_ENCRYPTION_KEY__;

  // Remote KMS key provider mock
  mockFetchHandler = async () => ({
    ok: true,
    status: 200,
    json: async () => ({ key: 'fedcba9876543210fedcba9876543210fedcba9876543210fedcba9876543210' }),
    text: async () => '',
  });
  configureRemoteKmsKeyProvider({ url: 'https://kms.example.invalid/key', authToken: 'Bearer test' });
  const kmsStatus = await getEncryptionStatus();
  assert.equal(kmsStatus.active, true);
  assert.equal(kmsStatus.mode, 'remote_kms');

  // 3. Legacy plaintext record migration + blind token indexing + mixed compatibility
  const mockDb = createInMemoryDbMock({
    users: [{
      id: 10,
      tgId: 910,
      tz: 'UTC',
      lang: 'en',
      consentAt: '2026-01-01T00:00:00Z',
      mode: 'pregnancy',
      pregnancyDueDate: '2026-09-15',
      postpartumDate: null,
      contraceptionType: 'pill',
    }],
    periods: [{
      id: 1,
      userId: 10,
      startDate: '2026-01-05',
      endDate: '2026-01-09',
      note: 'Legacy plaintext period note',
      isApproximate: false,
    }],
    daily_logs: [{
      id: 1,
      userId: 10,
      logDate: '2026-01-05',
      flow: 'heavy',
      symptoms: '["cramps"]',
      mood: '["tired"]',
      note: 'Legacy plaintext log note',
      painLevel: 4,
      cervicalMucus: 'none',
      sexActivity: 'none',
      energyLevel: 'low',
      skinCondition: 'clear',
      pmsSymptoms: '[]',
    }],
  });
  const origDb = { select: db.select, insert: db.insert, update: db.update, delete: db.delete };
  Object.assign(db, { select: mockDb.select, insert: mockDb.insert, update: mockDb.update, delete: mockDb.delete });

  try {
    const migRes = await migrateUserHealthRecords(10);
    assert.equal(migRes.migrated, true);
    assert.equal(migRes.users, 1);
    assert.equal(migRes.periods, 1);
    assert.equal(migRes.dailyLogs, 1);

    // Raw rows on disk must now be ciphertext + blind tokens
    const rawUser = mockDb.store.users[0];
    const rawPeriod = mockDb.store.periods[0];
    const rawLog = mockDb.store.daily_logs[0];
    assert(isEncryptedValue(rawUser.pregnancyDueDate));
    assert(isEncryptedValue(rawUser.contraceptionType));
    assert(isEncryptedValue(rawPeriod.startDate));
    assert(isEncryptedValue(rawPeriod.endDate));
    assert(isEncryptedValue(rawPeriod.note));
    assert.equal(rawPeriod.startDateToken, await computeBlindToken('2026-01-05', null, 'periods_start:10'));
    assert(isEncryptedValue(rawLog.logDate));
    assert(isEncryptedValue(rawLog.flow));
    assert(isEncryptedValue(rawLog.painLevel));
    assert.equal(rawLog.logDateToken, await computeBlindToken('2026-01-05', null, 'daily_logs_date:10'));

    // Service reads decrypt transparently, and migration is idempotent
    const decPeriods = await getUserPeriods(10);
    assert.equal(decPeriods[0].startDate, '2026-01-05');
    assert.equal(decPeriods[0].note, 'Legacy plaintext period note');
    const decLog = await getDailyLog(10, '2026-01-05');
    assert.equal(decLog.flow, 'heavy');
    assert.equal(decLog.painLevel, 4);

    const migRes2 = await migrateUserHealthRecords(10);
    assert.equal(migRes2.users, 0);
    assert.equal(migRes2.periods, 0);
    assert.equal(migRes2.dailyLogs, 0);
  } finally {
    configureRemoteKmsKeyProvider(null);
    setEncryptionKeyProvider(null);
    delete globalThis.__ORBIT_ENCRYPTION_KEY__;
    mockFetchHandler = async () => ({ status: 200, ok: true, json: async () => ({}), text: async () => '' });
    Object.assign(db, origDb);
  }
});

test('Second-Pass Audit — Durable Relay Cancellation Queue & Eventual Drain', async () => {
  const mockDb = createInMemoryDbMock({
    users: [{ id: 20, tgId: 920, tz: 'UTC', lang: 'en', consentAt: '2026-01-01T00:00:00Z' }],
    periods: [{ id: 2, userId: 20, startDate: '2026-10-01', endDate: '2026-10-05' }],
    daily_logs: [{ id: 2, userId: 20, logDate: '2026-10-01', flow: 'medium' }],
    partner_shares: [{ id: 1, userId: 20, code: 'PART1234', active: true }],
  });
  const origDb = { select: db.select, insert: db.insert, update: db.update, delete: db.delete };
  Object.assign(db, { select: mockDb.select, insert: mockDb.insert, update: mockDb.update, delete: mockDb.delete });

  try {
    // Fail relay cancellation on deletion
    mockFetchHandler = async () => ({ ok: false, status: 503 });
    const delRes = await deleteUserData(mockDb.store.users[0]);
    assert.equal(delRes.ok, true);
    assert.equal(delRes.relayCancelled, false);
    assert.equal(delRes.completelyDeleted, false);
    assert.equal(mockDb.store.users.length, 0);
    assert.equal(mockDb.store.periods.length, 0);
    assert.equal(mockDb.store.partner_shares.length, 0);
    assert.equal(mockDb.store.pending_relay_cancellations.length, 1);

    // Retry while still failing bumps attempt count and preserves queue item
    const initialAttempts = mockDb.store.pending_relay_cancellations[0].attempts;
    const drainFail = await drainPendingRelayCancellations({ nowMs: Date.now() + 60_000 });
    assert.equal(drainFail.processed, 1);
    assert.equal(drainFail.cancelled, 0);
    assert.equal(mockDb.store.pending_relay_cancellations[0].attempts, initialAttempts + 1);

    // Once relay recovers after backoff, retry removes pending queue entry
    mockFetchHandler = async () => ({ ok: true, status: 200 });
    const drainOk = await drainPendingRelayCancellations({ nowMs: Date.now() + 600_000 });
    assert.equal(drainOk.processed, 1);
    assert.equal(drainOk.cancelled, 1);
    assert.equal(mockDb.store.pending_relay_cancellations.length, 0);
  } finally {
    mockFetchHandler = async () => ({ status: 200, ok: true, json: async () => ({}), text: async () => '' });
    Object.assign(db, origDb);
  }
});

test('Second-Pass Audit — Insights Cross-Cycle Evidence & Prediction Edge Cases', () => {
  // 1. Multiple logs inside ONE cycle must NOT trigger recurring phase_symptom_pattern
  const periods = [
    { startDate: '2026-07-01', endDate: '2026-07-05' },
    { startDate: '2026-07-29', endDate: '2026-08-02' },
    { startDate: '2026-08-26', endDate: '2026-08-30' },
  ];
  const singleCycleLogs = [
    { logDate: '2026-08-26', symptoms: ['cramps'] },
    { logDate: '2026-08-27', symptoms: ['cramps'] },
    { logDate: '2026-08-28', symptoms: ['cramps'] },
  ];
  const oneCycleRes = generateCycleInsights(periods, singleCycleLogs, { lang: 'en' }, '2026-09-05');
  assert(!oneCycleRes.insights.some((i) => i.id === 'phase_symptom_pattern'), 'Same-cycle cluster must not claim recurring multi-cycle pattern');

  // Across >= 2 distinct cycles SHOULD trigger, and wording explicitly avoids biological/causal claims
  const twoCycleLogs = [
    { logDate: '2026-07-29', symptoms: ['cramps'] },
    { logDate: '2026-08-26', symptoms: ['cramps'] },
  ];
  const twoCycleRes = generateCycleInsights(periods, twoCycleLogs, { lang: 'en' }, '2026-09-05');
  const sym = twoCycleRes.insights.find((i) => i.id === 'phase_symptom_pattern');
  assert(sym);
  assert(sym.bodyEn.includes('2 distinct cycles') && sym.bodyEn.includes('diagnosis'));

  // 2. Single outlier does NOT trigger patternShiftDetected ([28, 28, 42, 28])
  const outlierDates = ['2026-01-01', '2026-01-29', '2026-02-26', '2026-04-09', '2026-05-07'];
  const outlierStats = computeCycleStats(outlierDates);
  assert.equal(outlierStats.patternShiftDetected, false);

  // Directional recent shift [28, 28, 36, 37] DOES trigger patternShiftDetected
  const shiftDates = ['2026-01-01', '2026-01-29', '2026-02-26', '2026-04-03', '2026-05-10'];
  const shiftPred = predictCycle(shiftDates, { today: '2026-05-15' });
  assert.equal(shiftPred.stats.patternShiftDetected, true);
  assert.equal(shiftPred.confidenceFactors.isCalibratedProbability, false);

  // 3. n === 2 high spread [24, 40] preserves wide prediction uncertainty (>= 8d span)
  const twoHighSpread = ['2026-01-01', '2026-01-25', '2026-03-06']; // intervals 24, 40
  const twoPred = predictCycle(twoHighSpread, { today: '2026-03-10' });
  const twoSpanDays = diffDays(twoPred.nextPeriodRange.start, twoPred.nextPeriodRange.end);
  assert(twoSpanDays >= 8, `Expected wide uncertainty for [24, 40], got ${twoSpanDays}d`);
});

test('Second-Pass Audit — HTML Tag Balance, Entities, RTL/ZWNJ & Caption Truncation', () => {
  // Nested tags & entities + Persian ZWNJ (\u200C) and emoji surrogate pairs
  const richFa = `<b>🌸 وضعیت چرخه</b>\n\n` +
    `<i>یادداشت: شما در روزهای «می\u200Cتوانید» &amp; <b>پایش</b> «آرامش\u200Cبخش» قرار دارید. ` +
    'توضیحات بیشتر برای آزمایش برش دقیق کاراکترهای یونیکد و ایموجی 🌸🩸✨ '.repeat(35) +
    '</b></i>';

  const clampedMsg = clampTelegramHtml(richFa, 240);
  const checkMsg = validateTelegramHtml(clampedMsg);
  assert.equal(checkMsg.valid, true, `Clamped HTML must have balanced tags: ${checkMsg.errors.join('; ')}`);
  assert(clampedMsg.length <= 240);

  // Photo caption visible-char clamp (<= 1024 visible chars)
  const longCaption = `<b>Caption Title</b>\n\n` + '<b>Bold</b> and <i>Italic &lt;sample&gt;</i>. '.repeat(90);
  const clampedCaption = clampTelegramHtml(longCaption, 1024, { countVisibleOnly: true });
  assert(plainTextLength(clampedCaption) <= 1024);
  assert.equal(validateTelegramHtml(clampedCaption).valid, true);
});

test('Jalali Calendar in Persian Mode & PMS across Forecast Calendar and Circle Ring', () => {
  // 1. Roundtrip equivalence across regular & Jalali leap year (1403 Esfand 30)
  assert.equal(jalaliMonthLength(1403, 12), 30);
  assert.equal(jalaliMonthLength(1404, 12), 29);
  for (const [gy, gm, gd] of [
    [2025, 3, 20], // 1403/12/30 leap day
    [2025, 3, 21], // 1404/01/01 Nowruz
    [2026, 12, 17], // 1405/09/26
    [2027, 2, 20], // 1405/12/01
  ]) {
    const [jy, jm, jd] = gregorianToJalali(gy, gm, gd);
    assert.deepEqual(jalaliToGregorian(jy, jm, jd), [gy, gm, gd]);
  }

  // 2. calendarKeyboard in 'fa' renders Jalali header, Saturday-first weekdays, and exact ISO callbacks
  const kbFa = calendarKeyboard(2026, 12, '2026-12-17', 'fa', { allowFuture: true });
  assert.equal(kbFa.inline_keyboard[0][0].text, '📅 آذر ۱۴۰۵');
  assert.deepEqual(kbFa.inline_keyboard[1].map((b) => b.text), ['ش', 'ی', 'د', 'س', 'چ', 'پ', 'ج']);
  const cell26 = kbFa.inline_keyboard.flat().find((b) => b.callback_data === 'ob:pdate_pick:2026-12-17');
  assert(cell26 && cell26.text.includes('۲۶'));

  // 3. PMS appears in predictCycle, Forecast calendar (🟠), Home card, and Photo caption
  const periods = [{ startDate: '2026-12-01', endDate: '2026-12-05' }];
  const faUser = { id: 1, lang: 'fa', tz: 'Asia/Tehran', typicalCycleLength: 28, consentAt: '2026-01-01T00:00:00Z' };
  const dailyLogs = [{ logDate: '2026-12-15', pmsSymptoms: ['bloating'] }];

  // Navigate to Dey 1405 (1405-10) where next period & PMS fall
  const forecastFa = formatForecastCard(faUser, periods, 1405, 10, '2026-12-17', dailyLogs);
  assert(forecastFa.text.includes('پیش‌قاعدگی (PMS)') && forecastFa.text.includes('دی'));
  assert(forecastFa.text.includes('🟠 PMS'));
  assert(forecastFa.reply_markup.inline_keyboard[0][0].text.includes('دی ۱۴۰۵'));
  assert(
    forecastFa.reply_markup.inline_keyboard.flat().some((b) => b.text.includes('🟠')),
    'Forecast calendar cells must display 🟠 for PMS window',
  );

  // Logged PMS day in Azar 1405 (2026-12-15 -> ۲۵ آذر) is also marked with 🟠
  const forecastAzar = formatForecastCard(faUser, periods, 1405, 9, '2026-12-17', dailyLogs);
  const loggedPmsBtn = forecastAzar.reply_markup.inline_keyboard.flat().find((b) => b.text.includes('۲۴') && b.text.includes('🟠'));
  assert(loggedPmsBtn, 'Historical logged PMS day (2026-12-15 = 24 Azar) must show 🟠 marker');

  // Home card, Status photo caption, & Feel picker (FA) use natural Jalali dates ('۲۶ آذر') & unscrambled RTL PMS
  const homeFa = formatHomeCard(faUser, periods, { logDate: '2026-12-25', pmsSymptoms: ['bloating'] }, '2026-12-25');
  assert(homeFa.text.includes('بازه احتمالی پیش‌قاعدگی (PMS)'));
  assert(homeFa.text.includes('پیش‌قاعدگی (PMS):'));
  const statusCap = formatStatusPhotoCaption(faUser, periods, '2026-12-25');
  assert(statusCap.caption.includes('بازه احتمالی پیش‌قاعدگی (PMS)') && statusCap.caption.includes('پنجره PMS'));
  assert(statusCap.caption.includes('دی'));
  const feelFa = formatFeelPickerCard(faUser, periods, null, '2026-12-17');
  assert(feelFa.text.includes('۲۶ آذر'));
});

test('Home Is Status — /home, menu:home, and log_close render the Cycle Ring photo with Status caption & prefix', async () => {
  const mockDb = createInMemoryDbMock({
    users: [{
      id: 30,
      tgId: 930,
      tz: 'Asia/Tehran',
      lang: 'fa',
      consentAt: '2026-01-01T00:00:00Z',
      onboardingStep: 'done',
      typicalCycleLength: 28,
      mode: 'tracking',
    }],
    periods: [{ id: 5, userId: 30, startDate: '2026-12-08', endDate: null }],
  });
  const origDb = { select: db.select, insert: db.insert, update: db.update, delete: db.delete };
  Object.assign(db, { select: mockDb.select, insert: mockDb.insert, update: mockDb.update, delete: mockDb.delete });

  const photosSent = [];
  const mediaEdits = [];
  const messagesSent = [];
  const deleted = [];
  api.sendPhoto = async (p) => { photosSent.push(p); return { message_id: 880 }; };
  api.editMessageMedia = async (p) => { mediaEdits.push(p); return { ok: true }; };
  api.sendMessage = async (p) => { messagesSent.push(p); return { message_id: 881 }; };
  api.deleteMessage = async (p) => { deleted.push(p.message_id); return true; };
  api.answerCallbackQuery = async () => true;

  try {
    // 1. /home sends Cycle Ring photo (not plain text card)
    await messageHandler(
      { chat: { id: 930, type: 'private' }, from: { id: 930 }, text: '/home' },
      { update: { update_id: 7001 } },
    );
    assert.equal(photosSent.length, 1);
    assert.equal(messagesSent.length, 0);
    assert(mediaEdits.length >= 1);
    const finalHomeCap = mediaEdits[mediaEdits.length - 1].media.caption;
    assert(finalHomeCap.includes('وضعیت فعلی چرخه') && finalHomeCap.includes('بازه احتمالی پیش‌قاعدگی (PMS)'));

    // 2. log_close deletes text log menu and opens Cycle Ring photo with saved prefix
    photosSent.length = 0;
    mediaEdits.length = 0;
    deleted.length = 0;
    await callbackHandler(
      {
        id: 'cb-log-close',
        from: { id: 930 },
        data: 'log_close',
        message: { chat: { id: 930, type: 'private' }, message_id: 777, text: 'Log' },
      },
      { update: { update_id: 7002 } },
    );
    assert.equal(photosSent.length, 1);
    assert(deleted.includes(777));
    const finalLogCap = mediaEdits[mediaEdits.length - 1].media.caption;
    assert(finalLogCap.includes('گزارش روزانه ذخیره شد'));
    assert(finalLogCap.includes('وضعیت فعلی چرخه'));
    assert(plainTextLength(finalLogCap) <= 1024);
  } finally {
    Object.assign(db, origDb);
    delete api.sendPhoto;
    delete api.editMessageMedia;
    delete api.sendMessage;
    delete api.deleteMessage;
    delete api.answerCallbackQuery;
  }
});
