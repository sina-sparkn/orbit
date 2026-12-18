import test from 'node:test';
import assert from 'node:assert/strict';

import {
  predictCycle,
  assessDailyFertility,
  addDays,
  formatISODate,
} from '../tgcloud/lib/cycle.js';

function mulberry32(seed = 424242) {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function makeRandomPeriods(rng, count, minLen = 15, maxLen = 65, approxProb = 0) {
  const out = [];
  let cur = '2024-01-01';
  for (let i = 0; i < count; i++) {
    out.push({
      id: i + 1,
      startDate: cur,
      isApproximate: rng() < approxProb,
    });
    const len = minLen + Math.floor(rng() * (maxLen - minLen + 1));
    cur = formatISODate(addDays(cur, len));
  }
  return out;
}

test('Property invariants — ordering, determinism, and edge cases across 500 seeded random histories', () => {
  const rng = mulberry32(20261218);

  for (let trial = 0; trial < 500; trial++) {
    const count = 1 + Math.floor(rng() * 14);
    const periods = makeRandomPeriods(rng, count, 14, 70, 0.15);
    const lastStart = periods[periods.length - 1].startDate;
    const today = formatISODate(addDays(lastStart, Math.floor(rng() * 45)));

    const opts = {
      today,
      isTeen: rng() < 0.2,
      mode: rng() < 0.2 ? 'perimenopause' : 'tracking',
      periodFrequency: rng() < 0.25 ? 'irregular' : 'regular',
      pcosDiagnosed: rng() < 0.15,
      isBreastfeeding: rng() < 0.1,
      userTypicalLength: rng() < 0.3 ? 21 + Math.floor(rng() * 20) : null,
    };

    const pred1 = predictCycle(periods, opts);
    const pred2 = predictCycle(periods, opts);

    // Determinism
    assert.equal(formatISODate(pred1.nextPeriodPoint), formatISODate(pred2.nextPeriodPoint));
    assert.equal(formatISODate(pred1.nextPeriodRange.start), formatISODate(pred2.nextPeriodRange.start));
    assert.equal(formatISODate(pred1.nextPeriodRange.end), formatISODate(pred2.nextPeriodRange.end));
    assert.equal(pred1.fertilityLevel, pred2.fertilityLevel);
    assert.equal(pred1.confidenceFactors.isCalibratedProbability, pred2.confidenceFactors.isCalibratedProbability);

    // Ordering invariant whenever fertileRange exists
    if (pred1.fertileRange && pred1.nextPeriodRange) {
      assert(
        pred1.lastStart.getTime() < pred1.fertileRange.start.getTime(),
        `trial=${trial}: lastStart < fertileRange.start violated`,
      );
      assert(
        pred1.fertileRange.start.getTime() <= pred1.fertileRange.end.getTime(),
        `trial=${trial}: fertileRange.start <= fertileRange.end violated`,
      );
      assert(
        pred1.fertileRange.end.getTime() < pred1.nextPeriodRange.start.getTime(),
        `trial=${trial}: fertileRange.end < nextPeriodRange.start violated`,
      );
    }

    if (pred1.ovulationRange && pred1.nextPeriodRange) {
      assert(
        pred1.ovulationRange.start.getTime() <= pred1.ovulationPoint.getTime() &&
          pred1.ovulationPoint.getTime() <= pred1.ovulationRange.end.getTime() &&
          pred1.ovulationRange.end.getTime() < pred1.nextPeriodRange.start.getTime(),
        `trial=${trial}: ovulationRange ordering violated`,
      );
    }
  }
});

test('Property invariants — suppression flags always null ovulation/fertile ranges', () => {
  const periods = makeRandomPeriods(mulberry32(77), 8, 28, 28, 0);
  const today = formatISODate(addDays(periods[periods.length - 1].startDate, 10));
  const suppressors = [
    { isPregnant: true },
    { mode: 'pregnancy' },
    { mode: 'postpartum' },
    { isPostpartum: true },
    { isBreastfeeding: true },
    { breastfeeding: true },
    { mode: 'contraception' },
    { contraceptionType: 'combined_pill' },
    { contraceptionType: 'hormonal_iud' },
    { hormonalContraception: true },
  ];
  for (const s of suppressors) {
    const pred = predictCycle(periods, { today, ...s });
    assert.equal(pred.ovulationRange, null, JSON.stringify(s));
    assert.equal(pred.fertileRange, null, JSON.stringify(s));
    assert.equal(pred.ovulationPoint, null, JSON.stringify(s));
    assert.notEqual(pred.fertilityLevel, 'low', JSON.stringify(s));
  }
});

test('Property invariants — low is NEVER returned under prohibited conditions', () => {
  const reg7 = makeRandomPeriods(mulberry32(101), 7, 28, 28, 0); // n = 6
  const lastStart = reg7[reg7.length - 1].startDate;
  const reg3 = reg7.slice(0, 3); // n = 2
  const reg6 = reg7.slice(0, 6); // n = 5

  // 1. n < 3 (even with sympto or early day)
  for (let d = 0; d < 28; d++) {
    const dt = formatISODate(addDays(reg3[reg3.length - 1].startDate, d));
    assert.notEqual(predictCycle(reg3, { today: dt }).fertilityLevel, 'low', `n=2 d=${d}`);
  }

  // 2. calendar-only n < 6 (n = 5)
  for (let d = 0; d < 28; d++) {
    const dt = formatISODate(addDays(reg6[reg6.length - 1].startDate, d));
    assert.notEqual(predictCycle(reg6, { today: dt }).fertilityLevel, 'low', `n=5 d=${d}`);
  }

  // 3. approximate data
  const approxPeriods = reg7.map((p, i) => (i === 0 ? { ...p, isApproximate: true } : p));
  for (let d = 0; d < 28; d++) {
    const dt = formatISODate(addDays(lastStart, d));
    assert.notEqual(predictCycle(approxPeriods, { today: dt }).fertilityLevel, 'low', `approx d=${d}`);
  }

  // 4. irregular (user-reported and statistical)
  for (let d = 0; d < 28; d++) {
    const dt = formatISODate(addDays(lastStart, d));
    assert.notEqual(predictCycle(reg7, { today: dt, periodFrequency: 'irregular' }).fertilityLevel, 'low');
  }
  const statIrr = [
    { startDate: '2025-01-01' },
    { startDate: '2025-01-23' }, // 22
    { startDate: '2025-03-04' }, // 40
    { startDate: '2025-03-28' }, // 24
    { startDate: '2025-05-12' }, // 45
    { startDate: '2025-06-05' }, // 24
    { startDate: '2025-07-17' }, // 42
  ];
  for (let d = 0; d < 35; d++) {
    const dt = formatISODate(addDays('2025-07-17', d));
    assert.notEqual(predictCycle(statIrr, { today: dt }).fertilityLevel, 'low');
  }

  // 5. PCOS
  for (let d = 0; d < 28; d++) {
    const dt = formatISODate(addDays(lastStart, d));
    assert.notEqual(predictCycle(reg7, { today: dt, pcosDiagnosed: true }).fertilityLevel, 'low', `pcos d=${d}`);
  }

  // 6. Late
  const lateToday = formatISODate(addDays(lastStart, 45));
  assert.notEqual(predictCycle(reg7, { today: lateToday }).fertilityLevel, 'low');

  // 7. Pattern shift
  const shifted = [
    { startDate: '2025-01-01' },
    { startDate: '2025-01-29' }, // 28
    { startDate: '2025-02-26' }, // 28
    { startDate: '2025-03-26' }, // 28
    { startDate: '2025-04-23' }, // 28
    { startDate: '2025-05-29' }, // 36
    { startDate: '2025-07-04' }, // 36
  ];
  assert.equal(predictCycle(shifted, { today: '2025-07-05' }).stats.patternShiftDetected, true);
  for (let d = 0; d < 35; d++) {
    const dt = formatISODate(addDays('2025-07-04', d));
    assert.notEqual(predictCycle(shifted, { today: dt }).fertilityLevel, 'low', `shift d=${d}`);
  }

  // 8. LH positive within 2 days (on day 0, 1, 2 after positive)
  // Test BOTH predictCycle (which narrows fertileRange) AND assessDailyFertility directly against a calendar-only pred
  // so removing the signals.recentPositiveLh guard is caught directly.
  const lhDate = formatISODate(addDays(lastStart, 1));
  const lhLogs = [{ logDate: lhDate, lhResult: 'positive' }];
  const calOnlyPred = predictCycle(reg7, { today: lhDate });
  assert.equal(calOnlyPred.fertilityLevel, 'uncertain', 'Calendar-only day 2 must be uncertain (never low)');
  for (const offset of [0, 1, 2]) {
    const checkDate = formatISODate(addDays(lhDate, offset));
    const directAssess = assessDailyFertility(calOnlyPred, checkDate, { dailyLogs: lhLogs });
    assert.equal(directAssess.level, 'high', `direct LH guard offset=+${offset}`);
    assert.equal(directAssess.reasonKey, 'lh_surge', `direct LH reasonKey offset=+${offset}`);

    const pred = predictCycle(reg7, { today: checkDate, dailyLogs: lhLogs });
    assert.notEqual(pred.fertilityLevel, 'low', `lh offset=+${offset}`);
    assert.equal(assessDailyFertility(pred, checkDate, { dailyLogs: lhLogs }).level, 'high');
  }

  // 9. Fertile mucus logged that day (even on early day 2)
  for (const mucus of ['egg_white', 'watery', 'creamy']) {
    const mDate = formatISODate(addDays(lastStart, 1));
    const mLogs = [{ logDate: mDate, cervicalMucus: mucus }];
    const pred = predictCycle(reg7, { today: mDate, dailyLogs: mLogs });
    assert.notEqual(pred.fertilityLevel, 'low', `mucus=${mucus}`);
    assert.equal(pred.fertilityLevel, 'high', `mucus=${mucus}`);
  }
});

test('Property invariants — adversarial inputs never throw', () => {
  // 1 period
  assert.doesNotThrow(() => predictCycle(['2026-01-01'], { today: '2026-01-10' }));
  // Duplicate dates
  assert.doesNotThrow(() => predictCycle(['2026-01-01', '2026-01-01', '2026-01-29', '2026-01-29'], { today: '2026-02-05' }));
  // Unsorted input
  assert.doesNotThrow(() => predictCycle(['2026-04-01', '2026-01-01', '2026-03-04', '2026-02-01'], { today: '2026-04-10' }));
  // Future-dated periods
  assert.doesNotThrow(() => predictCycle(['2030-01-01', '2030-01-29'], { today: '2026-01-01' }));
  // Periods 400 days apart
  assert.doesNotThrow(() => predictCycle(['2024-01-01', '2025-02-04'], { today: '2025-02-10' }));
});
