import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

import { db } from 'sdk';
import * as schema from '../tgcloud/schema.js';
import {
  buildStatusSummaryModel,
  formatIntervalCalibration,
  formatPredErrorHistory,
  buildRingModel,
} from '../tgcloud/lib/cycle_ring.js';
import { renderRing } from '../tgcloud/lib/ring_image.js';
import {
  formatHomeCard,
  formatStatusCard,
  formatStatusPhotoCaption,
} from '../tgcloud/lib/ui.js';
import {
  getOrCreateUser,
  logPeriodStart,
  exportUserData,
  deleteUserData,
  normalizePredErrorDiffs,
} from '../tgcloud/lib/services.js';
import { addDays, formatISODate } from '../tgcloud/lib/cycle.js';

function makeRegularPeriods(count, startIso = '2026-01-01', len = 28) {
  const out = [];
  let cur = startIso;
  for (let i = 0; i < count; i++) {
    out.push({ id: i + 1, startDate: cur, endDate: formatISODate(addDays(cur, 4)), isApproximate: false });
    cur = formatISODate(addDays(cur, len));
  }
  return out;
}

test('Stage 8 Pure View Model — Interval % gating, 4-level fertility explanation, and error diff formatting', () => {
  const regular7 = makeRegularPeriods(7, '2026-01-01', 28); // n = 6 exact cycles
  const calUser = { id: 1, tgId: 101, lang: 'en', predErrorDiffs: [3, 1, 2, 0] };
  const calSummary = buildStatusSummaryModel(calUser, regular7, '2026-06-22');

  // With CALIBRATION_ENABLED = false, even n = 6 regular exact cycles must show Estimate / تخمین (never a %)
  assert.equal(calSummary.intervalCalibration.isCalibrated, false);
  assert.equal(calSummary.intervalCalibration.nominalCoverage, null);
  assert.equal(calSummary.intervalCalibration.labelEn, 'Estimate');
  assert.equal(calSummary.intervalCalibration.labelFa, 'تخمین');
  assert(!calSummary.intervalCalibration.labelEn.includes('%'));
  assert(!calSummary.intervalCalibration.labelFa.includes('٪'));

  // Dormant formatting code path stays verified when flag is explicitly passed true
  const syntheticCal = formatIntervalCalibration(
    { confidenceFactors: { isCalibratedProbability: true, nominalCoverage: 80, calibrationBasis: 'synthetic_backtest' } },
    'en',
  );
  assert.equal(syntheticCal.isCalibrated, true);
  assert(syntheticCal.labelEn.includes('80%'));
  assert(syntheticCal.labelFa.includes('۸۰٪'));
  assert.deepEqual(calSummary.errorHistory.diffs, [1, 2, 0]);
  assert.equal(calSummary.errorHistory.textEn, '1, 2, 0d diff');
  assert.equal(calSummary.errorHistory.textFa, '۱، ۲، ۰ روز اختلاف');
  assert(['low', 'medium', 'high', 'uncertain'].includes(calSummary.fertility.level));
  assert(calSummary.fertility.explanationEn.length > 10);
  assert(calSummary.fertility.explanationFa.length > 10);

  // Below n = 6 (including n = 0, 1, 3, 5) MUST NOT display percentage
  for (const periodCount of [1, 2, 4, 6]) {
    const p = makeRegularPeriods(periodCount, '2026-01-01', 28);
    const s = buildStatusSummaryModel(calUser, p, formatISODate(addDays(p[p.length - 1].startDate, 5)));
    assert.equal(s.intervalCalibration.isCalibrated, false, `periodCount=${periodCount}`);
    assert.equal(s.intervalCalibration.labelEn, 'Estimate');
    assert.equal(s.intervalCalibration.labelFa, 'تخمین');
    assert(!s.intervalCalibration.labelEn.includes('%'));
    assert(!s.intervalCalibration.labelFa.includes('٪'));
  }

  // Flagged profiles even at n >= 6 MUST NOT display percentage
  const flaggedProfiles = [
    { name: 'irregular', patch: { periodFrequency: 'irregular' } },
    { name: 'approximate', patch: { isApproximatePeriod: true } },
    { name: 'pcos', patch: { pcosDiagnosed: true } },
    { name: 'breastfeeding', patch: { isBreastfeeding: true } },
    { name: 'postpartum', patch: { mode: 'postpartum' } },
    { name: 'hormonal', patch: { contraceptionType: 'combined_pill' } },
  ];
  for (const fp of flaggedProfiles) {
    const s = buildStatusSummaryModel({ ...calUser, ...fp.patch, lang: 'fa' }, regular7, '2026-06-22');
    assert.equal(s.intervalCalibration.isCalibrated, false, fp.name);
    assert.equal(s.intervalCalibration.labelFa, 'تخمین', fp.name);
    assert(!s.intervalCalibration.labelEn.includes('%'), fp.name);
    assert(!s.intervalCalibration.labelFa.includes('٪'), fp.name);
  }

  // Direct formatting helpers clamp at 6 stored / 3 displayed
  assert.deepEqual(normalizePredErrorDiffs([9, 8, 7, 6, 5, 4, 1, 2, 0]), [6, 5, 4, 1, 2, 0]);
  const errHist = formatPredErrorHistory([5, 4, 1, 2, 0], 'fa');
  assert.deepEqual(errHist.diffs, [1, 2, 0]);
  assert.equal(errHist.text, '۱، ۲، ۰ روز اختلاف');
});

test('Stage 8 UI Output — Home, Status, and Status Photo Caption in EN/FA respect calibration gating & errors', () => {
  const regular7 = makeRegularPeriods(7, '2026-01-01', 28);
  const userEn = {
    id: 10,
    tgId: 202,
    lang: 'en',
    consentAt: '2026-01-01T00:00:00Z',
    tz: 'UTC',
    predErrorDiffs: [2, 1, 0],
    fertileMsgsOn: true,
  };
  const userFa = { ...userEn, lang: 'fa' };

  const homeEn = formatHomeCard(userEn, regular7, null, '2026-06-22');
  assert(!homeEn.text.includes('80%'));
  assert(homeEn.text.includes('2, 1, 0d diff'));
  assert(homeEn.text.includes("Today's fertility:"));

  const homeFa = formatHomeCard(userFa, regular7, null, '2026-06-22');
  assert(!homeFa.text.includes('۸۰٪'));
  assert(homeFa.text.includes('۲، ۱، ۰ روز اختلاف'));
  assert(homeFa.text.includes('باروری امروز:'));

  const statusEn = formatStatusCard(userEn, regular7, '2026-06-22');
  assert(statusEn.includes('NEXT PERIOD (Estimate)'));
  assert(!statusEn.includes('80%'));
  assert(statusEn.includes('2, 1, 0d diff'));

  const statusFa = formatStatusCard(userFa, regular7, '2026-06-22');
  assert(statusFa.includes('پریود بعدی (تخمین)'));
  assert(!statusFa.includes('۸۰٪'));
  assert(statusFa.includes('۲، ۱، ۰ روز اختلاف'));

  const capEn = formatStatusPhotoCaption(userEn, regular7, '2026-06-22');
  assert(capEn.caption.includes('NEXT PERIOD (Estimate)'));
  assert(!capEn.caption.includes('80%'));
  assert(capEn.caption.includes('2, 1, 0d diff'));
  assert(capEn.caption.replace(/<[^>]+>/g, '').length <= 1024);

  const capFa = formatStatusPhotoCaption(userFa, regular7, '2026-06-22');
  assert(capFa.caption.includes('پریود بعدی (تخمین)'));
  assert(!capFa.caption.includes('۸۰٪'));
  assert(capFa.caption.includes('۲، ۱، ۰ روز اختلاف'));
  assert(capFa.caption.replace(/<[^>]+>/g, '').length <= 1024);

  // Uncalibrated user (n = 3, below n >= 6 gate): NO misleading percentage anywhere in headings
  const belowGatePeriods = makeRegularPeriods(4, '2026-01-01', 28);
  const belowStatusFa = formatStatusCard(userFa, belowGatePeriods, '2026-04-05');
  assert(belowStatusFa.includes('پریود بعدی (تخمین)'));
  assert(!belowStatusFa.includes('۸۰٪'));

  const belowStatusEn = formatStatusCard(userEn, belowGatePeriods, '2026-04-05');
  assert(belowStatusEn.includes('NEXT PERIOD (Estimate)'));
  assert(!belowStatusEn.includes('80%'));
});

test('Stage 8 Ring Compatibility — Renders all 4 fertility levels cleanly without misleading green halos', () => {
  const regular4 = makeRegularPeriods(4, '2026-01-01', 28);
  const baseUser = { id: 1, tgId: 303, lang: 'en' };
  const levelsSeen = new Set();

  for (const level of ['low', 'medium', 'high', 'uncertain']) {
    const model = {
      cycleDay: 10,
      rawCycleDay: 10,
      cycleLen: 28,
      periodLen: 5,
      fertile: level === 'uncertain' ? null : { startDay: 10, endDay: 16 },
      ovulationDay: level === 'uncertain' ? null : 15,
      nextPeriodInDays: 18,
      isLate: false,
      phaseKey: 'follicular',
      fertilityLevel: level,
    };
    const img = renderRing(model, { progress: 1, lang: 'en' });
    assert.equal(img.width, 640);
    assert.equal(img.height, 640);
    levelsSeen.add(level);

    // Check Today marker pixel has crisp white core and zero bright green dominance
    const angle = ((10 - 1) / 28) * Math.PI * 2;
    const cx = 320 + Math.round(640 * 0.355) * Math.sin(angle);
    const cy = 320 - Math.round(640 * 0.355) * Math.cos(angle);
    const idx = (Math.round(cy) * 640 + Math.round(cx)) * 3;
    const [r, g, b] = [img.rgb[idx], img.rgb[idx + 1], img.rgb[idx + 2]];
    assert(r > 235 && g > 235 && b > 235, `Expected bright white Today marker for level=${level}`);
    assert(!(g > r + 40 && g > b + 40), `Must not use misleading green marker for level=${level}`);
  }
  assert.equal(levelsSeen.size, 4);

  // Also ensure buildRingModel propagates intervalCalibration + errorHistory
  const regular7 = makeRegularPeriods(7, '2026-01-01', 28);
  const mBelow = buildRingModel({ ...baseUser, predErrorDiffs: [1, 0] }, regular4, '2026-04-05', { lang: 'en' });
  assert.equal(mBelow.intervalCalibration.isCalibrated, false);
  assert.deepEqual(mBelow.errorHistory.diffs, [1, 0]);
  const m = buildRingModel({ ...baseUser, predErrorDiffs: [1, 0] }, regular7, '2026-06-22', { lang: 'en' });
  assert.equal(m.intervalCalibration.isCalibrated, false);
  assert.equal(m.intervalCalibration.labelEn, 'Estimate');
  assert.deepEqual(m.errorHistory.diffs, [1, 0]);
});

test('Stage 8 Persistence & Erasure — Derived predErrorDiffs cap at 6, export cleanly, and wipe on deleteUserData', async () => {
  // Verify migration 0012 creates pred_error_diffs column on SQLite
  const sqlite = new DatabaseSync(':memory:');
  const migrationsDir = path.resolve('migrations/sql');
  const files = fs.readdirSync(migrationsDir).filter((f) => f.endsWith('.sql')).sort();
  for (const file of files) {
    sqlite.exec(fs.readFileSync(path.join(migrationsDir, file), 'utf8'));
  }
  const cols = sqlite.prepare("PRAGMA table_info('users')").all().map((c) => c.name);
  assert(cols.includes('pred_error_diffs'));

  // In-memory store wiring db calls so logPeriodStart + exportUserData + deleteUserData run end-to-end
  const origDb = { select: db.select, insert: db.insert, update: db.update, delete: db.delete };
  const store = { users: [], periods: [], daily_logs: [], partner_shares: [], processed_updates: [], pending_relay_cancellations: [] };
  let nextId = 1;

  const tableRows = (tbl) => store[tbl._name] || [];
  const evalWhere = (cond, row) => {
    if (!cond) return true;
    if (cond.op === 'eq') {
      const colName = cond.a?.name || cond.a;
      const camel = colName.replace(/_([a-z])/g, (_, ch) => ch.toUpperCase());
      return row[colName] === cond.b || row[camel] === cond.b;
    }
    if (cond.op === 'and') {
      return (cond.conditions || []).every((c) => evalWhere(c, row));
    }
    return true;
  };

  db.select = () => ({
    from: (tbl) => ({
      where: (cond) => ({
        get: async () => tableRows(tbl).find((r) => evalWhere(cond, r)),
        all: async () => tableRows(tbl).filter((r) => evalWhere(cond, r)),
      }),
      all: async () => [...tableRows(tbl)],
    }),
  });
  db.insert = (tbl) => ({
    values: (vals) => ({
      returning: () => ({
        run: async () => {
          const row = { id: nextId++, ...vals };
          tableRows(tbl).push(row);
          return [row];
        },
      }),
      run: async () => {
        const row = { id: nextId++, ...vals };
        tableRows(tbl).push(row);
        return { lastInsertRowid: row.id };
      },
    }),
  });
  db.update = (tbl) => ({
    set: (patch) => ({
      where: (cond) => ({
        run: async () => {
          for (const row of tableRows(tbl)) {
            if (evalWhere(cond, row)) Object.assign(row, patch);
          }
          return { rowsAffected: 1 };
        },
      }),
    }),
  });
  db.delete = (tbl) => ({
    where: (cond) => ({
      run: async () => {
        const arr = tableRows(tbl);
        store[tbl._name] = arr.filter((r) => !evalWhere(cond, r));
        return { rowsAffected: 1 };
      },
    }),
  });

  try {
    const u = await getOrCreateUser(777888);
    assert.deepEqual(u.predErrorDiffs, []);
    u.consentAt = '2026-01-01T00:00:00Z';
    u.tz = 'UTC';

    // Log 8 sequential periods starting 2026-01-01 (periods #2..#8 produce 7 error diffs -> capped to 6!)
    const lengths = [28, 29, 27, 28, 30, 28, 28];
    let curDate = '2025-01-01';
    await logPeriodStart(u, curDate);
    assert.deepEqual(u.predErrorDiffs, []);

    for (const len of lengths) {
      curDate = formatISODate(addDays(curDate, len));
      await logPeriodStart(u, curDate);
    }

    assert.equal(u.predErrorDiffs.length, 6, 'predErrorDiffs must be capped at max 6 derived integers');
    for (const val of u.predErrorDiffs) {
      assert(Number.isInteger(val) && val >= 0);
    }

    const exported = await exportUserData(u);
    assert.equal(exported.userProfile.predErrorDiffs.length, 6);
    assert.deepEqual(exported.userProfile.predErrorDiffs, u.predErrorDiffs);

    // Confirm no date strings leaked into predErrorDiffs
    assert(!JSON.stringify(exported.userProfile.predErrorDiffs).includes('2025-'));

    // Erasure must wipe the user record (including predErrorDiffs)
    const delRes = await deleteUserData(u);
    assert.equal(delRes.ok, true);
    assert.equal(delRes.completelyDeleted, true);
    assert.equal(store.users.length, 0);
    assert.equal(store.periods.length, 0);
    assert('predErrorDiffs' in schema.users._columns);
  } finally {
    Object.assign(db, origDb);
  }
});
