import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

import {
  predictCycle,
  assessDailyFertility,
  evaluateSymptoThermalForUser,
  extractPersonalLutealLengths,
  isPredictionSuppressed,
  getPredictionSuppression,
  addDays,
  formatISODate,
} from '../tgcloud/lib/cycle.js';
import { buildRingModel } from '../tgcloud/lib/cycle_ring.js';
import {
  formatHomeCard,
  formatStatusCard,
  formatStatusPhotoCaption,
} from '../tgcloud/lib/ui.js';
import {
  addHistoricalPeriod,
  updatePeriod,
  deletePeriod,
  getUserPeriods,
  resolvePeriodGap,
} from '../tgcloud/lib/services.js';
import { db } from 'sdk';
import { generateCycleInsights } from '../tgcloud/lib/insights.js';
import { COPY } from '../tgcloud/lib/strings.js';
import messageHandler from '../tgcloud/handlers/message.js';
import { api } from 'sdk';

function makeRegularPeriods(count, startIso = '2026-01-01', len = 28) {
  const out = [];
  let cur = startIso;
  for (let i = 0; i < count; i++) {
    out.push({ id: i + 1, startDate: cur, endDate: formatISODate(addDays(cur, 4)), isApproximate: false });
    cur = formatISODate(addDays(cur, len));
  }
  return out;
}

function makeConfirmedSymptoCycleLogs(cycleStartIso, follDays = 14, totalDays = 28) {
  const logs = [];
  for (let d = 0; d < totalDays; d++) {
    const iso = formatISODate(addDays(cycleStartIso, d));
    const isHigh = d >= follDays + 1;
    const isPeak = d >= follDays - 2 && d <= follDays;
    logs.push({
      logDate: iso,
      bbtTemp: isHigh ? 36.70 : 36.25,
      cervicalMucus: isPeak ? 'egg_white' : 'dry',
    });
  }
  return logs;
}

test('A2 — assessDailyFertility never returns low on/after nextPeriodRange.start or before lastStart (with confirmed sympto)', () => {
  const periods = makeRegularPeriods(7, '2026-01-01', 28);
  const lastStart = periods[periods.length - 1].startDate; // 2026-06-18
  const logs = makeConfirmedSymptoCycleLogs(lastStart, 14, 24);
  const evalToday = formatISODate(addDays(lastStart, 20)); // post-ovulatory confirmed

  const pred = predictCycle(periods, { today: evalToday, dailyLogs: logs });
  assert.equal(pred.symptoThermal?.available, true);
  assert.equal(pred.symptoThermal?.ovulationConfirmed, true);
  assert.equal(pred.symptoThermal?.phaseKey, 'postOvulatory');

  // Inside confirmed post-ovulatory window before nextPeriodRange.start => low is allowed
  assert.equal(assessDailyFertility(pred, evalToday, { dailyLogs: logs }).level, 'low');

  // At nextPeriodRange.start, +1, +14, +40 => MUST be uncertain with distinct reasonKey
  for (const offset of [0, 1, 14, 40]) {
    const futureDate = addDays(pred.nextPeriodRange.start, offset);
    const res = assessDailyFertility(pred, futureDate, { dailyLogs: logs });
    assert.equal(res.level, 'uncertain', `offset=+${offset} must not return ${res.level}`);
    assert.equal(res.reasonKey, 'date_beyond_cycle', `offset=+${offset} expected date_beyond_cycle`);
    assert(res.explanationEn.length > 10);
    assert(res.explanationFa.length > 10);
  }

  // Before lastStart => MUST be uncertain with distinct reasonKey
  const beforeRes = assessDailyFertility(pred, addDays(lastStart, -1), { dailyLogs: logs });
  assert.equal(beforeRes.level, 'uncertain');
  assert.equal(beforeRes.reasonKey, 'before_current_cycle');

  // Direct sympto_adapter check: postOvulatory must NOT extend past maxCycleEndDate or fallback FHM+18d
  const maxEnd = formatISODate(addDays(pred.nextPeriodRange.start, -1));
  const boundedIn = evaluateSymptoThermalForUser(periods, logs, evalToday, { maxCycleEndDate: maxEnd });
  assert.equal(boundedIn.phaseKey, 'postOvulatory');

  const boundedPast = evaluateSymptoThermalForUser(
    periods,
    logs,
    formatISODate(pred.nextPeriodRange.start),
    { maxCycleEndDate: maxEnd },
  );
  assert.notEqual(boundedPast.phaseKey, 'postOvulatory');

  const unboundedFar = evaluateSymptoThermalForUser(
    periods,
    logs,
    formatISODate(addDays(lastStart, 45)),
  );
  assert.notEqual(unboundedFar.phaseKey, 'postOvulatory');
});

test('A3 — calendar-only low requires n >= 6 exact cycles while confirmed sympto keeps n >= 3 rule', () => {
  // n = 3 (4 periods): calendar-only day 2 => uncertain
  const p3 = makeRegularPeriods(4, '2026-01-01', 28);
  const d2_3 = formatISODate(addDays(p3[p3.length - 1].startDate, 1));
  const pred3 = predictCycle(p3, { today: d2_3 });
  assert.equal(pred3.stats.validCycleCount, 3);
  assert.equal(pred3.fertilityLevel, 'uncertain');
  assert.equal(pred3.fertilityAssessment.reasonKey, 'insufficient_data');

  // n = 5 (6 periods): calendar-only day 2 => still uncertain
  const p5 = makeRegularPeriods(6, '2026-01-01', 28);
  const d2_5 = formatISODate(addDays(p5[p5.length - 1].startDate, 1));
  const pred5 = predictCycle(p5, { today: d2_5 });
  assert.equal(pred5.stats.validCycleCount, 5);
  assert.equal(pred5.fertilityLevel, 'uncertain');
  assert.equal(pred5.fertilityAssessment.reasonKey, 'insufficient_data');

  // n = 6 (7 periods): calendar-only day 2 => NEVER low (early_cycle_regular removed)
  const p6 = makeRegularPeriods(7, '2026-01-01', 28);
  const d2_6 = formatISODate(addDays(p6[p6.length - 1].startDate, 1));
  const pred6 = predictCycle(p6, { today: d2_6 });
  assert.equal(pred6.stats.validCycleCount, 6);
  assert.equal(pred6.fertilityLevel, 'uncertain');
  assert.equal(pred6.fertilityAssessment.reasonKey, 'calendar_only_early');
  for (let d = 0; d < 28; d++) {
    assert.notEqual(assessDailyFertility(pred6, addDays(p6[p6.length - 1].startDate, d)).level, 'low');
  }

  // Confirmed sympto post-ovulatory at n = 3 keeps existing rule (low allowed after confirmed shift)
  const lastStart3 = p3[p3.length - 1].startDate;
  const symptoLogs = makeConfirmedSymptoCycleLogs(lastStart3, 14, 24);
  const postOvDay3 = formatISODate(addDays(lastStart3, 20));
  const pred3Sympto = predictCycle(p3, { today: postOvDay3, dailyLogs: symptoLogs });
  assert.equal(pred3Sympto.symptoThermal?.ovulationConfirmed, true);
  assert.equal(pred3Sympto.fertilityLevel, 'low');
  assert.equal(pred3Sympto.fertilityAssessment.reasonKey, 'sympto_post_ovulatory');

  // Confirmed sympto at n = 2 still stays uncertain (existing n >= 3 rule preserved)
  const p2 = makeRegularPeriods(3, '2026-01-01', 28);
  const lastStart2 = p2[p2.length - 1].startDate;
  const symptoLogs2 = makeConfirmedSymptoCycleLogs(lastStart2, 14, 24);
  const pred2Sympto = predictCycle(p2, { today: formatISODate(addDays(lastStart2, 20)), dailyLogs: symptoLogs2 });
  assert.equal(pred2Sympto.symptoThermal?.ovulationConfirmed, true);
  assert.equal(pred2Sympto.fertilityLevel, 'uncertain');
  assert.equal(pred2Sympto.fertilityAssessment.reasonKey, 'insufficient_data');
});

test('B1 — getCycleLengthStats and personal luteal shrinkage keep short luteals (e.g. [9, 13, 14]) in k, median, mean, and variance', () => {
  // Reproduces the exact [9, 13, 14] doubt: no 10-90 filter or weighting drops 9
  const periods = [
    { id: 1, startDate: '2026-01-01', isApproximate: false },
    { id: 2, startDate: '2026-01-24', isApproximate: false }, // 23d cycle: foll 14 + lut 9 = 23
    { id: 3, startDate: '2026-02-20', isApproximate: false }, // 27d cycle: foll 14 + lut 13 = 27
    { id: 4, startDate: '2026-03-20', isApproximate: false }, // 28d cycle: foll 14 + lut 14 = 28
  ];
  const logs = [
    ...makeConfirmedSymptoCycleLogs('2026-01-01', 14, 23),
    ...makeConfirmedSymptoCycleLogs('2026-01-24', 14, 27),
    ...makeConfirmedSymptoCycleLogs('2026-02-20', 14, 28),
  ];
  const pred = predictCycle(periods, { today: '2026-03-25', dailyLogs: logs });
  const pl = pred.estimates.personalLuteal;
  assert.deepEqual(pl.values, [9, 13, 14]);
  assert.equal(pl.sampleCount, 3);
  assert.equal(pl.rawMedian, 13);
  // Unrounded mean of [9, 13, 14] is 12; sampleVar = ((9-12)^2 + (13-12)^2 + (14-12)^2)/2 = 7
  // pooledVar with MEASURED_LUTEAL_PRIOR_VAR=4.0: (3*4.0 + 2*7)/5 = 5.2
  assert.equal(pl.lutealVariance, 5.2);
  assert.equal(pl.lutealSource, 'personal');
});

test('B2 — confirmedOv and extractPersonalLutealLengths share the exact FHM-1 convention', () => {
  // Construct 3 completed cycles + 1 active cycle with known ovulation on cycle index 13 (day 14)
  // and FHM (first high measurement) on cycle index 14 (day 15), nextStart at index 27 (27d cycle)
  // => true luteal length = 27 - 13 = 14 days
  const periods = [
    { id: 1, startDate: '2026-01-01', isApproximate: false },
    { id: 2, startDate: '2026-01-28', isApproximate: false }, // 27d (foll 13, ov idx 13 = Jan 14, FHM Jan 15, lut 14)
    { id: 3, startDate: '2026-02-24', isApproximate: false }, // 27d
    { id: 4, startDate: '2026-03-23', isApproximate: false }, // active cycle
  ];
  const logs = [
    ...makeConfirmedSymptoCycleLogs('2026-01-01', 13, 27),
    ...makeConfirmedSymptoCycleLogs('2026-01-28', 13, 27),
    ...makeConfirmedSymptoCycleLogs('2026-02-24', 13, 27),
    ...makeConfirmedSymptoCycleLogs('2026-03-23', 13, 20), // FHM = 2026-03-23 + 14 = 2026-04-06
  ];
  const evalToday = '2026-04-11';
  const pred = predictCycle(periods, { today: evalToday, dailyLogs: logs });

  assert.equal(pred.symptoThermal?.temperatureShift?.firstHighMeasurementDay?.date, '2026-04-06');
  // confirmedOv = FHM - 1 = 2026-04-05
  assert.equal(formatISODate(pred.ovulationPoint), '2026-04-05');
  // extractPersonalLutealLengths: nextStart (2026-01-28) - (FHM 2026-01-15 - 1 = 2026-01-14) = 14
  assert.deepEqual(pred.estimates.personalLuteal.values, [14, 14, 14]);
  // With explicit manual lutealDays = 14, nextPeriodPoint = 2026-04-05 + 14 = 2026-04-19 (exact match to 27d cycle)
  const predManual = predictCycle(periods, { today: evalToday, dailyLogs: logs, lutealDays: 14 });
  assert.equal(formatISODate(predManual.nextPeriodPoint), '2026-04-19');
  assert.equal(formatISODate(predManual.ovulationPoint), '2026-04-05');
  // Item 1: sympto_confirmed confidence must not be 'high' (capped at 'medium')
  assert.equal(pred.estimates.source, 'sympto_confirmed');
  assert.equal(pred.confidence, 'medium');
  assert.equal(predManual.confidence, 'medium');
});

test('B4 — Persian welcomeBanner keeps English privacy parity, informal register, and has no U+2800 padding', () => {
  const en = COPY.en.welcomeBanner;
  const fa = COPY.fa.welcomeBanner;
  assert(!fa.includes('\u2800'), 'Must not contain Braille space padding hack');
  assert(fa.includes('قاعدگیتون'), 'Must use informal register (قاعدگیتون)');
  assert(en.includes('not end-to-end encrypted') && fa.includes('رمزنگاری سرتاسری نیستن'));
  assert(en.includes('export or erase') && fa.includes('خروجی بگیری یا پاک کنی'));
  assert(en.includes('GPS') && fa.includes('GPS'));
});

test('Item 4 (C4 + C2-a) — central isPredictionSuppressed across every renderer and insights', () => {
  const periods = makeRegularPeriods(7, '2026-01-01', 28);
  const states = [
    ['paused', { predictionsPaused: true }],
    ['pregnant', { isPregnant: true, mode: 'pregnancy' }],
    ['postpartum', { mode: 'postpartum' }],
    ['breastfeeding', { isBreastfeeding: true }],
    ['hormonal_mode', { mode: 'contraception', contraceptionType: 'combined_pill' }],
    ['hormonal_tracking_pill', { mode: 'tracking', contraceptionType: 'combined_pill' }],
  ];
  for (const [name, patch] of states) {
    const u = { id: 1, tgId: 1, lang: 'en', consentAt: '2026-01-01', tz: 'UTC', ...patch };
    assert.equal(isPredictionSuppressed(u), true, name);
    assert(getPredictionSuppression(u).reasons.length >= 1, name);

    const ring = buildRingModel(u, periods, '2026-06-22', { lang: 'en' });
    assert.equal(ring.fertilityLevel, 'uncertain', `ring fertilityLevel for ${name}`);
    assert.equal(ring.fertile, null, `ring fertile for ${name}`);
    assert.equal(ring.ovulationDay, null, `ring ovulationDay for ${name}`);
    assert.equal(ring.intervalCalibration.isCalibrated, false, `ring cal for ${name}`);

    const home = formatHomeCard(u, periods, null, '2026-06-22').text;
    const status = formatStatusCard(u, periods, '2026-06-22');
    const cap = formatStatusPhotoCaption(u, periods, '2026-06-22').caption;
    assert(!/80%|۸۰٪/.test(home + status + cap), `no % for ${name}`);

    // C2-a: >90d amenorrhea warning suppressed in pregnancy/postpartum/lactation/hormonal (incl. tracking+pill)
    if (name !== 'paused') {
      const oldP = [{ id: 1, startDate: '2025-01-01', endDate: '2025-01-05' }];
      const ins = generateCycleInsights(oldP, [], u, '2025-06-01');
      assert(!ins.insights.some((i) => i.id === 'warning_over_90d_gap'), `90d warning suppressed for ${name}`);
    }
  }
  // PCOS is NOT suppressed for cycle tracking by default, but IS included when includePcos: true
  const pcosU = { id: 1, tgId: 1, lang: 'en', consentAt: '2026-01-01', tz: 'UTC', pcosDiagnosed: true };
  assert.equal(isPredictionSuppressed(pcosU), false);
  assert.equal(isPredictionSuppressed(pcosU, { includePcos: true }), true);
});

test('Item 5 (C2-b) — warning suppression rules across pregnancy, 6wk postpartum, lactation, hormonal contraception', () => {
  const shortPeriods = [
    { id: 1, startDate: '2026-01-01', endDate: '2026-01-10' },
    { id: 2, startDate: '2026-01-20', endDate: '2026-01-29' },
    { id: 3, startDate: '2026-02-08', endDate: '2026-02-17' },
  ];
  const spotLogs = [
    { logDate: '2026-01-14', flow: 'spotting' },
    { logDate: '2026-02-02', flow: 'spotting' },
    { logDate: '2026-02-22', flow: 'spotting' },
  ];

  // Pregnancy: short/long/90d suppressed, bleeding/spotting show provider message with clinicianReview: true
  const preg = generateCycleInsights(shortPeriods, spotLogs, { isPregnant: true, mode: 'pregnancy' }, '2026-03-01');
  const pregWarnIds = preg.insights.filter((i) => i.category === 'clinical_warning').map((i) => i.id);
  assert(!pregWarnIds.includes('warning_short_cycles'));
  assert(!pregWarnIds.includes('warning_over_90d_gap'));
  const pregBleed = preg.insights.find((i) => i.id === 'warning_bleeding_pregnancy');
  assert(pregBleed && pregBleed.clinicianReview === true);
  assert(pregBleed.bodyEn.toLowerCase().includes('contact your provider'));
  assert(pregBleed.bodyFa.includes('بارداری'));

  // Postpartum within 6 weeks of postpartumDate: suppress all
  const ppWithin = generateCycleInsights(
    shortPeriods,
    spotLogs,
    { mode: 'postpartum', postpartumDate: '2026-02-01' },
    '2026-03-01', // 28 days <= 42
  );
  assert.equal(ppWithin.insights.filter((i) => i.category === 'clinical_warning').length, 0);

  // Postpartum AFTER 6 weeks: warnings resume
  const ppAfter = generateCycleInsights(
    shortPeriods,
    spotLogs,
    { mode: 'postpartum', postpartumDate: '2026-01-01' },
    '2026-03-01', // 59 days > 42
  );
  assert(ppAfter.insights.some((i) => i.id === 'warning_short_cycles'));
  assert(ppAfter.insights.some((i) => i.id === 'warning_prolonged_bleeding'));

  // Lactation: suppress all
  const bf = generateCycleInsights(shortPeriods, spotLogs, { isBreastfeeding: true }, '2026-03-01');
  assert.equal(bf.insights.filter((i) => i.category === 'clinical_warning').length, 0);

  // Hormonal contraception (tracking+pill): suppress cycle length & spotting, NOT prolonged bleeding
  const hc = generateCycleInsights(shortPeriods, spotLogs, { mode: 'tracking', contraceptionType: 'combined_pill' }, '2026-03-01');
  const hcIds = hc.insights.filter((i) => i.category === 'clinical_warning').map((i) => i.id);
  assert(!hcIds.includes('warning_short_cycles'));
  assert(!hcIds.includes('warning_frequent_spotting'));
  assert(hcIds.includes('warning_prolonged_bleeding'));
});

test('Item 6 (C1-a) — edit, delete, and insert-between recompute gap_status and preserve only unchanged boundaries', async () => {
  const store = {
    users: [{ id: 1, tgId: 1001, tz: 'UTC', lang: 'en', consentAt: '2025-01-01T00:00:00Z' }],
    periods: [],
  };
  let nextId = 1;
  const origDb = { select: db.select, insert: db.insert, update: db.update, delete: db.delete };
  const match = (cond, row) => {
    if (!cond) return true;
    if (cond.op === 'eq') {
      const k = cond.a?.name || cond.a;
      const camel = k.replace(/_([a-z])/g, (_, ch) => ch.toUpperCase());
      return row[k] === cond.b || row[camel] === cond.b;
    }
    if (cond.op === 'and') return (cond.args || cond.conditions || []).every((c) => match(c, row));
    return true;
  };
  db.select = () => ({
    from: (tbl) => ({
      where: (cond) => ({
        get: async () => (store[tbl._name] || []).find((r) => match(cond, r)),
        all: async () => (store[tbl._name] || []).filter((r) => match(cond, r)),
      }),
      all: async () => [...(store[tbl._name] || [])],
    }),
  });
  db.insert = (tbl) => ({
    values: (vals) => ({
      returning: () => ({
        run: async () => {
          const row = { id: nextId++, ...vals };
          store[tbl._name].push(row);
          return [row];
        },
      }),
      run: async () => {
        const row = { id: nextId++, ...vals };
        store[tbl._name].push(row);
        return { lastInsertRowid: row.id };
      },
    }),
  });
  db.update = (tbl) => ({
    set: (patch) => ({
      where: (cond) => ({
        run: async () => {
          for (const r of store[tbl._name] || []) if (match(cond, r)) Object.assign(r, patch);
          return { rowsAffected: 1 };
        },
      }),
    }),
  });
  db.delete = (tbl) => ({
    where: (cond) => ({
      run: async () => {
        store[tbl._name] = (store[tbl._name] || []).filter((r) => !match(cond, r));
        return { rowsAffected: 1 };
      },
    }),
  });

  try {
    await addHistoricalPeriod(1, '2025-01-01', null, false, 'manual', '2025-12-01');
    await addHistoricalPeriod(1, '2025-01-29', null, false, 'manual', '2025-12-01'); // 28
    await addHistoricalPeriod(1, '2025-02-26', null, false, 'manual', '2025-12-01'); // 28
    const pGap = await addHistoricalPeriod(1, '2025-04-23', null, false, 'manual', '2025-12-01'); // 56 (2x)
    assert.equal((await getUserPeriods(1)).find((p) => p.id === pGap.id).gapStatus, 'pending');

    // Answer none_missed -> editing unrelated note preserves answer
    await resolvePeriodGap(store.users[0], pGap.id, 'none_missed');
    await updatePeriod(1, pGap.id, { note: 'updated note' }, '2025-12-01');
    assert.equal((await getUserPeriods(1)).find((p) => p.id === pGap.id).gapStatus, 'none_missed');

    // Insert-between breaks the old boundary -> resets gapStatus on pGap
    await addHistoricalPeriod(1, '2025-03-26', null, false, 'manual', '2025-12-01');
    assert.equal((await getUserPeriods(1)).find((p) => p.id === pGap.id).gapStatus, null);

    // Delete the middle period -> re-creates 56d gap -> marks pGap pending again
    const mid = (await getUserPeriods(1)).find((p) => p.startDate === '2025-03-26');
    await deletePeriod(1, mid.id);
    assert.equal((await getUserPeriods(1)).find((p) => p.id === pGap.id).gapStatus, 'pending');

    // Edit pGap startDate earlier to 28d -> gap disappears -> cleared to null
    await updatePeriod(1, pGap.id, { startDate: '2025-03-26' }, '2025-12-01');
    assert.equal((await getUserPeriods(1)).find((p) => p.id === pGap.id).gapStatus, null);
  } finally {
    Object.assign(db, origDb);
  }
});

test('Item 7 (C1-b) — extractPersonalLutealLengths excludes missed_confirmed, pending, and unknown gaps', () => {
  const logs = makeConfirmedSymptoCycleLogs('2025-02-26', 41, 56);
  for (const status of ['pending', 'unknown', 'missed_confirmed']) {
    const ps = [
      { id: 1, startDate: '2025-02-26', isApproximate: false },
      { id: 2, startDate: '2025-04-23', isApproximate: false, gapStatus: status },
    ];
    assert.deepEqual(extractPersonalLutealLengths(ps, logs), [], `gapStatus=${status} must be excluded`);
  }
});

test('Item 8 (C3-b) — unrecognized slash command clears awaiting_bbt FSM state', async () => {
  const userRow = {
    id: 1,
    tgId: 5555,
    tz: 'UTC',
    lang: 'en',
    consentAt: '2026-01-01T00:00:00Z',
    onboardingStep: 'fsm:awaiting_bbt:{"logDate":"2026-06-22"}',
  };
  const origDb = { select: db.select, insert: db.insert, update: db.update };
  const origSend = api.sendMessage;
  db.select = () => ({
    from: (tbl) => ({
      where: () => ({
        get: async () => (tbl._name === 'users' ? userRow : undefined),
        all: async () => [],
      }),
    }),
  });
  db.insert = () => ({ values: () => ({ run: async () => ({}) }) });
  db.update = () => ({
    set: (patch) => ({
      where: () => ({
        run: async () => { Object.assign(userRow, patch); return { rowsAffected: 1 }; },
      }),
    }),
  });
  api.sendMessage = async () => ({ message_id: 1 });
  try {
    await messageHandler({ chat: { id: 5555, type: 'private' }, from: { id: 5555 }, text: '/unknown_cmd' }, {});
    assert.equal(userRow.onboardingStep, 'done');
  } finally {
    Object.assign(db, origDb);
    api.sendMessage = origSend;
  }
});

test('Item 9 (C6-b) — migration 0013 creates idx_periods_user_id and idx_daily_logs_user_id on fresh and seeded DBs', () => {
  const migDir = path.resolve('migrations/sql');
  const files = fs.readdirSync(migDir).filter((f) => f.endsWith('.sql')).sort();
  assert(files.includes('0013_missing_user_id_indexes.sql'));

  // Fresh DB
  const fresh = new DatabaseSync(':memory:');
  for (const f of files) fresh.exec(fs.readFileSync(path.join(migDir, f), 'utf8'));
  const freshIdx = fresh.prepare("SELECT name FROM sqlite_master WHERE type='index' AND name NOT LIKE 'sqlite_%'").all().map((r) => r.name);
  assert(freshIdx.includes('idx_periods_user_id'));
  assert(freshIdx.includes('idx_daily_logs_user_id'));

  // Seeded DB (apply 0001..0012, seed rows, then apply 0013 twice for IF NOT EXISTS idempotency)
  const seeded = new DatabaseSync(':memory:');
  for (const f of files.filter((x) => x < '0013_')) seeded.exec(fs.readFileSync(path.join(migDir, f), 'utf8'));
  seeded.prepare("INSERT INTO users (id, tg_id, tz, lang, created_at) VALUES (1, 1001, 'UTC', 'fa', '2026-01-01')").run();
  seeded.prepare("INSERT INTO periods (user_id, start_date) VALUES (1, '2026-01-01')").run();
  seeded.prepare("INSERT INTO daily_logs (user_id, log_date, bbt_temp) VALUES (1, '2026-01-05', '36.45')").run();
  const mig13 = fs.readFileSync(path.join(migDir, '0013_missing_user_id_indexes.sql'), 'utf8');
  seeded.exec(mig13);
  seeded.exec(mig13); // idempotent
  const seededIdx = seeded.prepare("SELECT name FROM sqlite_master WHERE type='index' AND name NOT LIKE 'sqlite_%'").all().map((r) => r.name);
  assert(seededIdx.includes('idx_periods_user_id'));
  assert(seededIdx.includes('idx_daily_logs_user_id'));
  assert.equal(seeded.prepare('SELECT COUNT(*) AS c FROM periods').get().c, 1);
  assert.equal(seeded.prepare('SELECT COUNT(*) AS c FROM daily_logs').get().c, 1);
});
