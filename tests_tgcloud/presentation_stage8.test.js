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
  const regular4 = makeRegularPeriods(4, '2026-01-01', 28);
  const calUser = { id: 1, tgId: 101, lang: 'en', predErrorDiffs: [3, 1, 2, 0] };
  const calSummary = buildStatusSummaryModel(calUser, regular4, '2026-04-05');

  assert.equal(calSummary.intervalCalibration.isCalibrated, true);
  assert.equal(calSummary.intervalCalibration.nominalCoverage, 80);
  assert(calSummary.intervalCalibration.labelEn.includes('80%'));
  assert(calSummary.intervalCalibration.labelFa.includes('۸۰٪'));
  assert.deepEqual(calSummary.errorHistory.diffs, [1, 2, 0]);
  assert.equal(calSummary.errorHistory.textEn, '1, 2, 0d diff');
  assert.equal(calSummary.errorHistory.textFa, '۱، ۲، ۰ روز اختلاف');
  assert(['low', 'medium', 'high', 'uncertain'].includes(calSummary.fertility.level));
  assert(calSummary.fertility.explanationEn.length > 10);
  assert(calSummary.fertility.explanationFa.length > 10);

  // Uncalibrated regimes (n=1 cold start, PCOS, irregular) MUST NOT display percentage
  const singlePeriod = makeRegularPeriods(1, '2026-01-01', 28);
  const uncalSummary = buildStatusSummaryModel(calUser, singlePeriod, '2026-01-10');
  assert.equal(uncalSummary.intervalCalibration.isCalibrated, false);
  assert.equal(uncalSummary.intervalCalibration.labelEn, 'Estimate');
  assert.equal(uncalSummary.intervalCalibration.labelFa, 'تخمین');
  assert(!uncalSummary.intervalCalibration.labelEn.includes('%'));
  assert(!uncalSummary.intervalCalibration.labelFa.includes('٪'));

  const pcosSummary = buildStatusSummaryModel(
    { ...calUser, pcosDiagnosed: true, lang: 'fa' },
    regular4,
    '2026-03-27',
  );
  assert.equal(pcosSummary.intervalCalibration.isCalibrated, false);
  assert.equal(pcosSummary.fertility.level, 'uncertain');
  assert.equal(pcosSummary.intervalCalibration.labelFa, 'تخمین');

  // Direct formatting helpers clamp at 6 stored / 3 displayed
  assert.deepEqual(normalizePredErrorDiffs([9, 8, 7, 6, 5, 4, 1, 2, 0]), [6, 5, 4, 1, 2, 0]);
  const errHist = formatPredErrorHistory([5, 4, 1, 2, 0], 'fa');
  assert.deepEqual(errHist.diffs, [1, 2, 0]);
  assert.equal(errHist.text, '۱، ۲، ۰ روز اختلاف');
});

test('Stage 8 UI Output — Home, Status, and Status Photo Caption in EN/FA respect calibration gating & errors', () => {
  const regular4 = makeRegularPeriods(4, '2026-01-01', 28);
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

  const homeEn = formatHomeCard(userEn, regular4, null, '2026-04-05');
  assert(homeEn.text.includes('80% est. interval'));
  assert(homeEn.text.includes('2, 1, 0d diff'));
  assert(homeEn.text.includes("Today's fertility:"));

  const homeFa = formatHomeCard(userFa, regular4, null, '2026-04-05');
  assert(homeFa.text.includes('بازه ~۸۰٪'));
  assert(homeFa.text.includes('۲، ۱، ۰ روز اختلاف'));
  assert(homeFa.text.includes('باروری امروز:'));

  const statusEn = formatStatusCard(userEn, regular4, '2026-04-05');
  assert(statusEn.includes('80% est. interval'));
  assert(statusEn.includes('2, 1, 0d diff'));

  const statusFa = formatStatusCard(userFa, regular4, '2026-04-05');
  assert(statusFa.includes('بازه ~۸۰٪'));
  assert(statusFa.includes('۲، ۱، ۰ روز اختلاف'));

  const capEn = formatStatusPhotoCaption(userEn, regular4, '2026-04-05');
  assert(capEn.caption.includes('80% est. interval'));
  assert(capEn.caption.includes('2, 1, 0d diff'));
  assert(capEn.caption.replace(/<[^>]+>/g, '').length <= 1024);

  const capFa = formatStatusPhotoCaption(userFa, regular4, '2026-04-05');
  assert(capFa.caption.includes('بازه ~۸۰٪'));
  assert(capFa.caption.includes('۲، ۱، ۰ روز اختلاف'));
  assert(capFa.caption.replace(/<[^>]+>/g, '').length <= 1024);

  // Uncalibrated user (n = 1): NO misleading percentage anywhere in headings
  const coldPeriods = makeRegularPeriods(1, '2026-04-01', 28);
  const coldStatusFa = formatStatusCard(userFa, coldPeriods, '2026-04-05');
  assert(coldStatusFa.includes('پریود بعدی (تخمین)'));
  assert(!coldStatusFa.includes('۸۰٪'));

  const coldStatusEn = formatStatusCard(userEn, coldPeriods, '2026-04-05');
  assert(coldStatusEn.includes('NEXT PERIOD (Estimate)'));
  assert(!coldStatusEn.includes('80%'));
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
  const m = buildRingModel({ ...baseUser, predErrorDiffs: [1, 0] }, regular4, '2026-04-05', { lang: 'en' });
  assert.equal(m.intervalCalibration.isCalibrated, true);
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
