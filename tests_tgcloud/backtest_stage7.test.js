import test from 'node:test';
import assert from 'node:assert/strict';

import { runWalkForwardBacktest } from '../tools/cycle_simulator.js';
import { predictCycle, addDays, formatISODate } from '../tgcloud/lib/cycle.js';

function makeRegularPeriods(count, len = 28) {
  const out = [];
  let cur = '2026-01-01';
  for (let i = 0; i < count; i++) {
    out.push({ id: i + 1, startDate: cur, endDate: formatISODate(addDays(cur, 4)), isApproximate: false });
    cur = formatISODate(addDays(cur, len));
  }
  return out;
}

test('Stage 7 Backtest — fixed-seed walk-forward coverage & zero fertile low-risk false negatives', () => {
  const res = runWalkForwardBacktest({
    seed: 202604,
    subjectsPerProfile: 50,
    cyclesPerSubject: 14,
  });

  assert.equal(res.nominalCoverage, 0.8);
  assert.equal(res.overall.lowOnFertileDayCount, 0, 'Must NEVER classify an actual fertile day as low');
  assert.equal(res.overall.lowOnFertileDayRate, 0);

  assert(
    res.overall.periodCoverage >= 0.75 && res.overall.periodCoverage <= 0.86,
    `Expected overall period coverage ~0.80, got ${res.overall.periodCoverage}`,
  );
  assert(
    res.byProfile.regular.periodCoverage >= 0.76 && res.byProfile.regular.periodCoverage <= 0.88,
    `Expected regular period coverage ~0.80, got ${res.byProfile.regular.periodCoverage}`,
  );
  assert(
    res.byProfile.teen.periodCoverage >= 0.74 && res.byProfile.teen.periodCoverage <= 0.86,
    `Expected teen period coverage ~0.80, got ${res.byProfile.teen.periodCoverage}`,
  );
  assert(
    res.byProfile.irregular.periodCoverage >= 0.72 && res.byProfile.irregular.periodCoverage <= 0.86,
    `Expected irregular period coverage ~0.79, got ${res.byProfile.irregular.periodCoverage}`,
  );
  assert(
    res.byProfile.perimenopause.periodCoverage >= 0.72 && res.byProfile.perimenopause.periodCoverage <= 0.86,
    `Expected perimenopause period coverage ~0.79, got ${res.byProfile.perimenopause.periodCoverage}`,
  );

  assert(
    res.byProfile.regular.ovulationCoverage >= 0.80,
    `Expected regular ovulation coverage >= 0.80, got ${res.byProfile.regular.ovulationCoverage}`,
  );
  assert(
    res.byProfile.teen.ovulationCoverage >= 0.78,
    `Expected teen ovulation coverage >= 0.78, got ${res.byProfile.teen.ovulationCoverage}`,
  );
  assert(
    res.overall.ovulationCoverage >= 0.74,
    `Expected overall ovulation coverage >= 0.74, got ${res.overall.ovulationCoverage}`,
  );

  // Verify BBT-augmented walk-forward strictly reduces error while keeping low-on-fertile = 0
  const bbtRes = runWalkForwardBacktest({
    seed: 202604,
    subjectsPerProfile: 50,
    cyclesPerSubject: 14,
    withBbtRate: 0.35,
  });
  assert.equal(bbtRes.overall.lowOnFertileDayCount, 0);
  assert(bbtRes.overall.periodMaeDays < res.overall.periodMaeDays);
  assert(bbtRes.overall.ovulationMaeDays < res.overall.ovulationMaeDays);
  assert(bbtRes.overall.periodCoverage >= 0.75 && bbtRes.overall.periodCoverage <= 0.86);
});

test('Stage 7 Calibration Flag — isCalibratedProbability gates cleanly on verified regimes only', () => {
  const regular4 = makeRegularPeriods(4, 28);
  const calPred = predictCycle(regular4, { today: '2026-04-05' });
  assert.equal(calPred.confidenceFactors.isCalibratedProbability, true);
  assert.equal(calPred.confidenceFactors.nominalCoverage, 80);
  assert.equal(calPred.confidenceFactors.calibrationBasis, 'synthetic_backtest');

  // Uncalibrated regimes must remain false
  const coldStart = predictCycle(makeRegularPeriods(1, 28), { today: '2026-01-10' });
  assert.equal(coldStart.confidenceFactors.isCalibratedProbability, false);
  assert.equal(coldStart.confidenceFactors.calibrationBasis, 'heuristic');

  const approxPred = predictCycle(regular4, { today: '2026-04-05', isApproximate: true });
  assert.equal(approxPred.confidenceFactors.isCalibratedProbability, false);

  const pcosPred = predictCycle(regular4, { today: '2026-04-05', pcosDiagnosed: true });
  assert.equal(pcosPred.confidenceFactors.isCalibratedProbability, false);

  const bfPred = predictCycle(regular4, { today: '2026-04-05', isBreastfeeding: true });
  assert.equal(bfPred.confidenceFactors.isCalibratedProbability, false);

  const irrPred = predictCycle(regular4, { today: '2026-04-05', periodFrequency: 'irregular' });
  assert.equal(irrPred.confidenceFactors.isCalibratedProbability, false);
});
