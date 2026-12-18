import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { db, api } from 'sdk';
import {
  predictCycle,
  assessDailyFertility,
  addDays,
  formatISODate,
} from '../tgcloud/lib/cycle.js';
import {
  normalizeBbtToCelsius,
  upsertDailyLog,
  getDailyLog,
  migrateUserHealthRecords,
  exportUserData,
} from '../tgcloud/lib/services.js';
import { isEncryptedValue } from '../tgcloud/lib/crypto.js';
import { buildDripDaysFromOrbit, evaluateSymptoThermalForUser } from '../tgcloud/lib/sympto_adapter.js';
import getTemperatureShift from '../tgcloud/lib/sympto/temperature.js';
import {
  dailyLogMenuKeyboard,
  bbtInputKeyboard,
  tempDisturbanceKeyboard,
  lhResultKeyboard,
} from '../tgcloud/lib/keyboards.js';
import { canRouteCallback } from '../tgcloud/lib/callback_router.js';
import { formatDailyLogCard } from '../tgcloud/lib/ui.js';
import callbackHandler from '../tgcloud/handlers/callback_query.js';
import messageHandler from '../tgcloud/handlers/message.js';

function createInMemoryDbMock(seed = {}) {
  const store = {
    users: (seed.users || []).map((r) => ({ ...r })),
    periods: (seed.periods || []).map((r) => ({ ...r })),
    daily_logs: (seed.daily_logs || []).map((r) => ({ ...r })),
    processed_updates: (seed.processed_updates || []).map((r) => ({ ...r })),
    partner_shares: (seed.partner_shares || []).map((r) => ({ ...r })),
    pending_relay_cancellations: (seed.pending_relay_cancellations || []).map((r) => ({ ...r })),
  };
  let nextId = 200;
  const tableFor = (tbl) => store[tbl?._name || tbl?.name || tbl] || [];
  const evalWhere = (row, cond) => {
    if (!cond) return true;
    if (cond.op === 'eq') {
      const colName = cond.a?.name || cond.a?.key;
      const prop = Object.keys(row).find((k) => k === colName) ||
        colName?.replace(/_([a-z])/g, (_, c) => c.toUpperCase());
      return row[prop] === cond.b;
    }
    if (cond.op === 'and' && Array.isArray(cond.args)) {
      return cond.args.every((c) => evalWhere(row, c));
    }
    return true;
  };

  return {
    store,
    select: () => ({
      from: (tbl) => {
        let cond = null;
        const chain = {
          where: (c) => { cond = c; return chain; },
          all: async () => tableFor(tbl).filter((r) => evalWhere(r, cond)).map((r) => ({ ...r })),
          get: async () => {
            const found = tableFor(tbl).find((r) => evalWhere(r, cond));
            return found ? { ...found } : undefined;
          },
        };
        return chain;
      },
    }),
    insert: (tbl) => ({
      values: (vals) => {
        const name = tbl._name || tbl.name;
        const rec = { id: vals.id ?? ++nextId, ...vals };
        store[name].push(rec);
        return {
          returning: () => ({ run: async () => [{ ...rec }] }),
          run: async () => [rec],
        };
      },
    }),
    update: (tbl) => ({
      set: (patch) => ({
        where: (cond) => ({
          run: async () => {
            for (const r of tableFor(tbl)) {
              if (evalWhere(r, cond)) Object.assign(r, patch);
            }
          },
        }),
      }),
    }),
    delete: (tbl) => ({
      where: (cond) => ({
        run: async () => {
          const name = tbl._name || tbl.name;
          store[name] = store[name].filter((r) => !evalWhere(r, cond));
        },
      }),
    }),
  };
}

test('Stage 3 Inputs — BBT normalization converts °F -> °C, rejects invalid temps, and encrypts fields', async () => {
  assert.equal(normalizeBbtToCelsius('36.45'), 36.45);
  assert.equal(normalizeBbtToCelsius('۳۶٫۵۵'), 36.55);
  assert.equal(normalizeBbtToCelsius('97.7F'), 36.5);
  assert.equal(normalizeBbtToCelsius(98.6), 37);
  assert.equal(normalizeBbtToCelsius(null), null);
  assert.throws(() => normalizeBbtToCelsius('29.5'));
  assert.throws(() => normalizeBbtToCelsius('44.0'));
  assert.throws(() => normalizeBbtToCelsius('warm'));

  const prevKey = globalThis.__ORBIT_ENCRYPTION_KEY__;
  globalThis.__ORBIT_ENCRYPTION_KEY__ = crypto.randomBytes(32).toString('hex');
  const mockDb = createInMemoryDbMock({
    users: [{ id: 1, tgId: 101, tz: 'UTC', lang: 'en', consentAt: '2026-01-01T00:00:00Z' }],
    daily_logs: [{
      id: 99,
      userId: 1,
      logDate: '2026-10-05',
      bbtTemp: '36.35',
      tempDisturbance: 'poor_sleep',
      lhResult: 'negative',
      symptoms: '[]',
      pmsSymptoms: '[]',
    }],
  });
  const origDb = { select: db.select, insert: db.insert, update: db.update, delete: db.delete };
  Object.assign(db, { select: mockDb.select, insert: mockDb.insert, update: mockDb.update, delete: mockDb.delete });

  try {
    // Plaintext migration encrypts BBT, disturbance & LH
    const mig = await migrateUserHealthRecords(1);
    assert.equal(mig.dailyLogs, 1);
    assert(isEncryptedValue(mockDb.store.daily_logs[0].bbtTemp));
    assert(isEncryptedValue(mockDb.store.daily_logs[0].tempDisturbance));
    assert(isEncryptedValue(mockDb.store.daily_logs[0].lhResult));

    // Upsert in °F encrypts °C on disk & decrypts cleanly on read/export
    await upsertDailyLog({ id: 1, tz: 'UTC' }, '2026-10-10', {
      bbtTemp: '97.7F',
      tempDisturbance: 'alcohol',
      lhResult: 'positive',
    });
    const raw2 = mockDb.store.daily_logs[1];
    assert(isEncryptedValue(raw2.bbtTemp));
    assert(isEncryptedValue(raw2.tempDisturbance));
    assert(isEncryptedValue(raw2.lhResult));

    const dec2 = await getDailyLog(1, '2026-10-10');
    assert.equal(dec2.bbtTemp, 36.5);
    assert.equal(dec2.tempDisturbance, 'alcohol');
    assert.equal(dec2.lhResult, 'positive');

    const exp = await exportUserData({ id: 1, tgId: 101, tz: 'UTC', lang: 'en', consentAt: '2026-01-01T00:00:00Z' });
    const expRow = exp.dailyLogs.find((l) => l.logDate === '2026-10-10');
    assert.equal(expRow.bbtTemp, 36.5);
    assert.equal(expRow.tempDisturbance, 'alcohol');
    assert.equal(expRow.lhResult, 'positive');
  } finally {
    if (prevKey === undefined) delete globalThis.__ORBIT_ENCRYPTION_KEY__;
    else globalThis.__ORBIT_ENCRYPTION_KEY__ = prevKey;
    Object.assign(db, origDb);
  }
});

test('Stage 3 Inputs — Disturbed temperatures are excluded from Sensiplan shift evaluation', () => {
  const start = '2026-10-01';
  const periods = [{ startDate: start, endDate: '2026-10-05' }];

  // Direct temperature.js safety guard excludes disturbed days
  const directDays = Array.from({ length: 10 }, (_, i) => ({
    date: formatISODate(addDays(start, i)),
    temperature: i < 6 ? 36.2 : 36.7,
    tempDisturbance: i >= 6 ? 'illness' : null,
  }));
  assert.equal(getTemperatureShift(directDays).detected, false);

  // Full adapter path: days 1..6 low (36.2), days 7..9 disturbed fever (36.8 + 'alcohol'/'illness'),
  // days 10..13 low again -> without exclusion this would trigger a false temp shift; WITH exclusion -> false!
  const dailyLogs = [];
  for (let i = 0; i < 14; i++) {
    const d = formatISODate(addDays(start, i));
    const isFeverSpike = i >= 6 && i <= 8;
    dailyLogs.push({
      logDate: d,
      bbtTemp: isFeverSpike ? 36.85 : 36.2,
      tempDisturbance: isFeverSpike ? 'illness' : null,
      cervicalMucus: i >= 5 && i <= 8 ? 'egg_white' : 'dry',
    });
  }

  const dripDays = buildDripDaysFromOrbit(periods, dailyLogs);
  const feverEntry = dripDays.cycleDaysSortedByDate.find((x) => x.date === '2026-10-07');
  assert.equal(feverEntry.temperature.exclude, true);

  const stFalseGuard = evaluateSymptoThermalForUser(periods, dailyLogs, '2026-10-14');
  assert.equal(stFalseGuard.ovulationConfirmed, false);

  // Remove disturbance on real sustained post-ovulatory rise days 14..18 -> confirms shift cleanly!
  for (let i = 14; i < 19; i++) {
    dailyLogs.push({
      logDate: formatISODate(addDays(start, i)),
      bbtTemp: 36.65,
      tempDisturbance: null,
      cervicalMucus: 'dry',
    });
  }
  const stReal = evaluateSymptoThermalForUser(periods, dailyLogs, '2026-10-19');
  assert.equal(stReal.available, true);
  assert.equal(stReal.ovulationConfirmed, true);
});

test('Stage 3 Inputs — Positive LH narrows current ovulation/fertile window (12-36h) without confirming infertile luteal phase', () => {
  const periods = [
    { startDate: '2026-08-01' },
    { startDate: '2026-08-29' },
    { startDate: '2026-09-26' },
    { startDate: '2026-10-24' }, // typical 28d -> base ovulation ~Nov 8 (day 16)
  ];

  const base = predictCycle(periods, { today: '2026-11-03' });
  const lhDate = '2026-11-04'; // Positive LH on Nov 4 -> ovulation expected Nov 4..Nov 6 (~Nov 5)
  const withLhPos = predictCycle(periods, {
    today: '2026-11-04',
    dailyLogs: [{ logDate: lhDate, lhResult: 'positive' }],
  });

  assert.equal(withLhPos.estimates.lhSurgeDetected, true);
  assert.equal(withLhPos.estimates.lhPositiveDate, lhDate);
  assert.equal(formatISODate(withLhPos.ovulationRange.start), '2026-11-04');
  assert.equal(formatISODate(withLhPos.ovulationPoint), '2026-11-05');
  assert.equal(formatISODate(withLhPos.ovulationRange.end), '2026-11-06');
  assert(
    (withLhPos.fertileRange.end - withLhPos.fertileRange.start) <= (base.fertileRange.end - base.fertileRange.start),
    'Positive LH should narrow or bound fertile window around the surge',
  );

  // LH alone NEVER confirms post-ovulatory infertility:
  assert.equal(withLhPos.estimates.isCalendarEstimateOnly, true);
  assert.equal(withLhPos.fertilityLevel, 'high');
  const postLhNoBbt = assessDailyFertility(withLhPos, '2026-11-12');
  assert.notEqual(postLhNoBbt.level, 'low', 'LH alone must never mark post-ovulatory days as low fertility');
  assert.equal(postLhNoBbt.level, 'uncertain');

  // Negative LH does not trigger LH surge narrowing
  const withLhNeg = predictCycle(periods, {
    today: '2026-11-04',
    dailyLogs: [{ logDate: lhDate, lhResult: 'negative' }],
  });
  assert.equal(withLhNeg.estimates.lhSurgeDetected, false);
});

test('Stage 3 Inputs — Daily Log keyboards, routes, callbacks, and awaiting_bbt °F -> °C flow', async () => {
  for (const lang of ['en', 'fa']) {
    const menus = [
      dailyLogMenuKeyboard('2026-12-18', null, lang),
      bbtInputKeyboard('2026-12-18', 36.5, lang),
      tempDisturbanceKeyboard('2026-12-18', 'poor_sleep', lang),
      lhResultKeyboard('2026-12-18', 'positive', lang),
    ];
    for (const kb of menus) {
      for (const btn of kb.inline_keyboard.flat()) {
        assert(Buffer.byteLength(btn.callback_data, 'utf8') <= 64);
        assert(canRouteCallback(btn.callback_data), `Unroutable button: ${btn.callback_data}`);
      }
    }
  }

  const mockDb = createInMemoryDbMock({
    users: [{
      id: 77,
      tgId: 7777,
      tz: 'UTC',
      lang: 'fa',
      consentAt: '2026-01-01T00:00:00Z',
      onboardingStep: 'done',
    }],
  });
  const origDb = { select: db.select, insert: db.insert, update: db.update, delete: db.delete };
  Object.assign(db, { select: mockDb.select, insert: mockDb.insert, update: mockDb.update, delete: mockDb.delete });
  const sent = [];
  const edits = [];
  api.answerCallbackQuery = async () => true;
  api.sendMessage = async (p) => { sent.push(p); return { message_id: 50 }; };
  api.editMessageText = async (p) => { edits.push(p); return true; };

  try {
    // Open BBT prompt -> submit Fahrenheit via text message
    await callbackHandler(
      { id: 'b1', from: { id: 7777 }, data: 'log_bbt_prompt:2026-12-18', message: { chat: { id: 7777, type: 'private' }, message_id: 10 } },
      { update: { update_id: 1 } },
    );
    await messageHandler(
      { chat: { id: 7777, type: 'private' }, from: { id: 7777 }, text: '97.7F' },
      { update: { update_id: 2 } },
    );
    assert.equal(mockDb.store.daily_logs.length, 1);
    assert.equal(mockDb.store.daily_logs[0].bbtTemp, 36.5);

    // Mark disturbance and positive LH via callbacks
    await callbackHandler(
      { id: 'b2', from: { id: 7777 }, data: 'logdist_2026-12-18_poor_sleep', message: { chat: { id: 7777, type: 'private' }, message_id: 10 } },
      { update: { update_id: 3 } },
    );
    await callbackHandler(
      { id: 'b3', from: { id: 7777 }, data: 'loglh_2026-12-18_positive', message: { chat: { id: 7777, type: 'private' }, message_id: 10 } },
      { update: { update_id: 4 } },
    );
    const saved = await getDailyLog(77, '2026-12-18');
    assert.equal(saved.tempDisturbance, 'poor_sleep');
    assert.equal(saved.lhResult, 'positive');

    const cardFa = formatDailyLogCard('2026-12-18', saved, 'fa');
    assert(cardFa.text.includes('حذف از جهش دما'));
    assert(cardFa.text.includes('مثبت'));
  } finally {
    Object.assign(db, origDb);
    delete api.answerCallbackQuery;
    delete api.sendMessage;
    delete api.editMessageText;
  }
});
