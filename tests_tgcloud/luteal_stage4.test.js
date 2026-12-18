import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { db } from 'sdk';
import {
  predictCycle,
  extractPersonalLutealLengths,
  addDays,
  formatISODate,
  diffDays,
} from '../tgcloud/lib/cycle.js';
import { getOrCreateUser, exportUserData } from '../tgcloud/lib/services.js';

test('Stage 4 Migration & Nullable Luteal — Copy DB test verifies backup, 14->null reset, manual preservation, and zero DEFAULT 14', async () => {
  const sqlite = new DatabaseSync(':memory:');
  const migrationsDir = path.resolve('migrations/sql');
  const files = fs.readdirSync(migrationsDir).filter((f) => f.endsWith('.sql')).sort();

  // Apply 0001..0009 (pre-Stage-4 state where DEFAULT 14 existed)
  for (const file of files.filter((f) => f < '0010_')) {
    sqlite.exec(fs.readFileSync(path.join(migrationsDir, file), 'utf8'));
  }

  sqlite.exec(`
    INSERT INTO users (tg_id, created_at) VALUES (1001, '2026-01-01T00:00:00Z');
    INSERT INTO users (tg_id, created_at, luteal_phase_length) VALUES (1002, '2026-01-01T00:00:00Z', 11);
    INSERT INTO users (tg_id, created_at, luteal_phase_length) VALUES (1003, '2026-01-01T00:00:00Z', NULL);
  `);

  // Step 1: Backup/export snapshot before running 0010
  const preBackup = sqlite.prepare('SELECT id, tg_id, luteal_phase_length FROM users ORDER BY tg_id').all();
  assert.equal(preBackup[0].luteal_phase_length, 14); // got DEFAULT 14
  assert.equal(preBackup[1].luteal_phase_length, 11);
  assert.equal(preBackup[2].luteal_phase_length, null);
  const expectedChangedCount = preBackup.filter((r) => r.luteal_phase_length === 14).length;
  assert.equal(expectedChangedCount, 1);

  // Step 2: Apply 0010_personal_luteal_nullable.sql
  sqlite.exec(fs.readFileSync(path.join(migrationsDir, '0010_personal_luteal_nullable.sql'), 'utf8'));

  const postRows = sqlite.prepare('SELECT tg_id, luteal_phase_length FROM users ORDER BY tg_id').all();
  assert.equal(postRows[0].luteal_phase_length, null, 'Default 14 row must reset to NULL');
  assert.equal(postRows[1].luteal_phase_length, 11, 'Non-14 manual row must remain 11');
  assert.equal(postRows[2].luteal_phase_length, null);

  // Step 3: Insert new user WITHOUT specifying luteal_phase_length -> must get NULL, not 14
  sqlite.exec(`INSERT INTO users (tg_id, created_at) VALUES (1004, '2026-12-18T00:00:00Z');`);
  const inserted = sqlite.prepare('SELECT luteal_phase_length FROM users WHERE tg_id = 1004').get();
  assert.equal(inserted.luteal_phase_length, null, 'New SQLite row without luteal_phase_length must default to NULL');

  // Step 4: Verify getOrCreateUser explicitly inserts lutealPhaseLength: null and exportUserData keeps null
  const insertedPayloads = [];
  const origDb = { select: db.select, insert: db.insert, update: db.update };
  db.select = () => ({
    from: () => ({
      where: () => ({
        get: async () => undefined,
        all: async () => [],
      }),
    }),
  });
  db.insert = () => ({
    values: (vals) => {
      insertedPayloads.push(vals);
      return { returning: () => ({ run: async () => [{ id: 1, ...vals }] }) };
    },
  });
  db.update = () => ({ set: () => ({ where: () => ({ run: async () => {} }) }) });

  try {
    const created = await getOrCreateUser(55501);
    assert.equal(insertedPayloads[0].lutealPhaseLength, null);
    assert.equal(created.lutealPhaseLength, null);

    const exported = await exportUserData(created);
    assert.equal(exported.userProfile.lutealPhaseLength, null);
  } finally {
    Object.assign(db, origDb);
  }
});

function buildThermalCycleLogs(startIso, fhmOffsetDay, daysCount, tempShift = true) {
  const logs = [];
  for (let i = 0; i < daysCount; i++) {
    const d = formatISODate(addDays(startIso, i));
    const isHigh = tempShift && i >= fhmOffsetDay;
    const isFertileMucus = i >= fhmOffsetDay - 3 && i < fhmOffsetDay;
    logs.push({
      logDate: d,
      flow: i < 4 ? 'medium' : null,
      bbtTemp: isHigh ? 36.7 : 36.2,
      cervicalMucus: isFertileMucus ? 'egg_white' : 'dry',
    });
  }
  return logs;
}

test('Stage 4 Personal Luteal — Priority manual > personal (>=2 confirmed cycles shrunk to 13) > 13, clamped [10,16]', () => {
  // 2 historical 26d cycles where FHM occurs at day index 15 (ovulation day index 14 -> 12d luteal each)
  const periods = [
    { startDate: '2026-08-01', endDate: '2026-08-05' },
    { startDate: '2026-08-27', endDate: '2026-08-31' }, // +26d
    { startDate: '2026-09-22', endDate: '2026-09-26' }, // +26d
  ];

  // Only 1 confirmed past shift -> not enough (>=2 required) -> stays default 13
  const logsOne = buildThermalCycleLogs('2026-08-01', 15, 26, true);
  const oneExtracted = extractPersonalLutealLengths(periods, logsOne);
  assert.deepEqual(oneExtracted, [12]);
  const predOne = predictCycle(periods, { today: '2026-09-25', dailyLogs: logsOne });
  assert.equal(predOne.estimates.lutealDays, 13);
  assert.equal(predOne.estimates.personalLuteal.lutealSource, 'default');

  // 3 confirmed short luteal shifts (10d each across 26d cycles: FHM index 17 -> ov index 16 -> luteal 10d)
  const periodsShort = [
    { startDate: '2026-07-01', endDate: '2026-07-05' },
    { startDate: '2026-07-27', endDate: '2026-07-31' },
    { startDate: '2026-08-22', endDate: '2026-08-26' },
    { startDate: '2026-09-17', endDate: '2026-09-21' },
  ];
  const logsThreeShort = [
    ...buildThermalCycleLogs('2026-07-01', 17, 26, true),
    ...buildThermalCycleLogs('2026-07-27', 17, 26, true),
    ...buildThermalCycleLogs('2026-08-22', 17, 26, true),
  ];
  const predPersonal = predictCycle(periodsShort, {
    today: '2026-09-20',
    lutealPhaseLength: null,
    dailyLogs: logsThreeShort,
  });
  assert.deepEqual(predPersonal.estimates.personalLuteal.values, [10, 10, 10]);
  assert.equal(predPersonal.estimates.personalLuteal.rawMedian, 10);
  // Shrunk toward 13: (1.0*13 + 3*10)/4 = 10.75 -> rounds to 11 (< 13!)
  assert.equal(predPersonal.estimates.lutealDays, 11);
  assert.equal(predPersonal.estimates.personalLuteal.lutealSource, 'personal');
  assert(predPersonal.estimates.lutealDays >= 10 && predPersonal.estimates.lutealDays <= 16);

  // Manual non-null override ALWAYS beats personal inferred luteal & clamps [10, 16]
  const predManual = predictCycle(periodsShort, {
    today: '2026-09-20',
    lutealPhaseLength: 15,
    dailyLogs: logsThreeShort,
  });
  assert.equal(predManual.estimates.lutealDays, 15);
  assert.equal(predManual.estimates.personalLuteal.lutealSource, 'manual');

  const predClamped = predictCycle(periodsShort, {
    today: '2026-09-20',
    lutealPhaseLength: 8,
    dailyLogs: logsThreeShort,
  });
  assert.equal(predClamped.estimates.lutealDays, 10);
});

test('Stage 4 Post-Ovulation Recalculation — Confirmed shift overrides calendar nextPeriod with ~±2d and sets estimates.source', () => {
  // History of 28d cycles (calendar expects Nov 21 from Oct 24 start)
  const periods = [
    { startDate: '2026-07-04' },
    { startDate: '2026-08-01' },
    { startDate: '2026-08-29' },
    { startDate: '2026-09-26' },
    { startDate: '2026-10-24' },
  ];

  // Without current-cycle temp shift -> source is cycle_history
  const predCal = predictCycle(periods, { today: '2026-11-18' });
  assert.equal(predCal.estimates.source, 'cycle_history');
  assert.equal(formatISODate(predCal.nextPeriodPoint), '2026-11-21');

  // In current cycle (Oct 24 start), ovulation delayed until day index 21 (Nov 14 -> FHM Nov 15)!
  // By Nov 19, Sensiplan confirms shift -> nextPeriod = Nov 14 + 13 = Nov 27 (±2d -> Nov 25..Nov 29)
  const delayedCurrentLogs = buildThermalCycleLogs('2026-10-24', 22, 27, true);
  const predSympto = predictCycle(periods, {
    today: '2026-11-19',
    dailyLogs: delayedCurrentLogs,
  });

  assert.equal(predSympto.symptoThermal.ovulationConfirmed, true);
  assert.equal(predSympto.estimates.source, 'sympto_confirmed');
  assert.equal(formatISODate(predSympto.ovulationPoint), '2026-11-14');
  assert.equal(formatISODate(predSympto.nextPeriodPoint), '2026-11-27');
  assert.equal(diffDays(predSympto.nextPeriodRange.start, predSympto.nextPeriodPoint), 2);
  assert.equal(diffDays(predSympto.nextPeriodPoint, predSympto.nextPeriodRange.end), 2);

  // Check invariants remain intact after recalculation
  assert(predSympto.lastStart < predSympto.fertileRange.start);
  assert(predSympto.fertileRange.start <= predSympto.fertileRange.end);
  assert(predSympto.fertileRange.end < predSympto.nextPeriodRange.start);
});
