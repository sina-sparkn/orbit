import test from 'node:test';
import assert from 'node:assert/strict';
import {
  predictCycle,
  computeCycleStats,
  addDays,
  formatISODate,
  diffDays,
  GROUP_CYCLE_PRIORS,
} from '../tgcloud/lib/cycle.js';

function buildPeriodsFromLengths(startIso, lengths) {
  const out = [{ startDate: startIso, isApproximate: false }];
  let cursor = startIso;
  for (const len of lengths) {
    cursor = formatISODate(addDays(cursor, len));
    out.push({ startDate: cursor, isApproximate: false });
  }
  return out;
}

test('Stage 2 Stats — Exponential recency weighting uses all valid cycles (>6) with configurable half-life and excludes outliers', () => {
  // 10 valid cycles (6 older ~28d, 4 recent ~34d) + 1 extreme 120d outlier in the middle
  const periods = [
    { startDate: '2025-01-01', isApproximate: false },
    { startDate: '2025-01-29', isApproximate: false }, // 28
    { startDate: '2025-02-26', isApproximate: false }, // 28
    { startDate: '2025-03-26', isApproximate: false }, // 28
    { startDate: '2025-07-24', isApproximate: false }, // 120 (outlier -> excluded)
    { startDate: '2025-08-21', isApproximate: false }, // 28
    { startDate: '2025-09-18', isApproximate: false }, // 28
    { startDate: '2025-10-16', isApproximate: false }, // 28
    { startDate: '2025-11-19', isApproximate: false }, // 34
    { startDate: '2025-12-23', isApproximate: false }, // 34
    { startDate: '2026-01-26', isApproximate: false }, // 34
    { startDate: '2026-03-01', isApproximate: false }, // 34
  ];

  const shortHl = computeCycleStats(periods, { halfLifeCycles: 2 });
  const longHl = computeCycleStats(periods, { halfLifeCycles: 8 });

  assert.equal(shortHl.validCycleCount, 10, 'All 10 valid cycles (>6) must participate');
  assert.deepEqual(shortHl.outliersExcluded, [120]);
  assert(
    shortHl.weightedMean > longHl.weightedMean,
    `Shorter half-life (${shortHl.weightedMean}) should weight recent 34d cycles higher than long half-life (${longHl.weightedMean})`,
  );
  assert(shortHl.effectiveSampleSize > 1 && shortHl.effectiveSampleSize < shortHl.validCycleCount);
});

test('Stage 2 Stats — Principled age/group shrinkage posterior responds to prior & observed variance', () => {
  // 1. Different group priors pull n=1 observations differently when userTypicalLength omitted
  const oneCycle36 = buildPeriodsFromLengths('2026-01-01', [36]);
  const adultStats = computeCycleStats(oneCycle36, { ageGroup: 'adult' });
  const teenStats = computeCycleStats(oneCycle36, { ageGroup: 'teen' });
  const periStats = computeCycleStats(oneCycle36, { mode: 'perimenopause' });

  assert.equal(adultStats.priorGroup, 'adult');
  assert.equal(teenStats.priorGroup, 'teen');
  assert.equal(periStats.priorGroup, 'perimenopause');
  assert(adultStats.typicalLength < teenStats.typicalLength && teenStats.typicalLength < periStats.typicalLength);
  assert.equal(adultStats.typicalLength, Math.round(((GROUP_CYCLE_PRIORS.adult.mean + 36) / 2) * 10) / 10);

  // 2. Variance-aware shrinkage: noisier observed cycles shrink MORE toward prior than tight cycles at same mean
  const tight2 = buildPeriodsFromLengths('2026-01-01', [33, 33]); // mean ~33, var=0
  const noisy2 = buildPeriodsFromLengths('2026-01-01', [25, 41]); // mean ~33, high var=128
  const tightStats = computeCycleStats(tight2, { userTypicalLength: 28 });
  const noisyStats = computeCycleStats(noisy2, { userTypicalLength: 28 });
  assert(
    Math.abs(noisyStats.typicalLength - 28) < Math.abs(tightStats.typicalLength - 28),
    `High-variance observations (${noisyStats.typicalLength}) must shrink more strongly toward prior (28) than low-variance (${tightStats.typicalLength})`,
  );

  // 3. Convergence: more consistent observations move posterior closer to sample mean
  const len34_n2 = buildPeriodsFromLengths('2026-01-01', [34, 34]);
  const len34_n8 = buildPeriodsFromLengths('2026-01-01', [34, 34, 34, 34, 34, 34, 34, 34]);
  const s2 = computeCycleStats(len34_n2, { userTypicalLength: 28 });
  const s8 = computeCycleStats(len34_n8, { userTypicalLength: 28 });
  assert(s8.typicalLength > s2.typicalLength, 'More observations should move posterior closer to 34');
});

test('Stage 2 Stats — Asymmetric quantile intervals (log-normal for small n, weighted empirical for large n) preserve invariants', () => {
  // Small n (<6): shifted log-normal parametric fallback exhibits right skew when variance is substantial
  const smallVar = buildPeriodsFromLengths('2026-01-01', [26, 36, 28, 38]);
  const predSmall = predictCycle(smallVar, { today: '2026-05-15' });
  assert.equal(predSmall.estimates.periodIntervalMethod, 'shifted_log_normal');
  const lowerSmall = diffDays(predSmall.nextPeriodRange.start, predSmall.nextPeriodPoint);
  const upperSmall = diffDays(predSmall.nextPeriodPoint, predSmall.nextPeriodRange.end);
  assert(upperSmall >= lowerSmall, `Expected right-skewed upper tail (${upperSmall}d) >= lower tail (${lowerSmall}d)`);

  // Larger n (>=6) without step-shift: weighted empirical quantiles with stationary right-skewed lengths
  const skewedHistory = buildPeriodsFromLengths('2025-01-01', [27, 36, 28, 27, 39, 28, 27, 36]);
  const predEmp = predictCycle(skewedHistory, { today: '2025-10-05' });
  assert.equal(predEmp.stats.patternShiftDetected, false);
  assert.equal(predEmp.estimates.periodIntervalMethod, 'weighted_empirical');
  const lowerEmp = diffDays(predEmp.nextPeriodRange.start, predEmp.nextPeriodPoint);
  const upperEmp = diffDays(predEmp.nextPeriodPoint, predEmp.nextPeriodRange.end);
  assert(upperEmp > lowerEmp, `Expected weighted empirical upper tail (${upperEmp}d) > lower tail (${lowerEmp}d)`);

  // Strict invariants: lastStart < fertileRange.start <= fertileRange.end < nextPeriodRange.start
  for (const pred of [predSmall, predEmp]) {
    assert(pred.lastStart < pred.fertileRange.start);
    assert(pred.fertileRange.start <= pred.fertileRange.end);
    assert(pred.fertileRange.end < pred.nextPeriodRange.start);
    assert(pred.ovulationRange.start <= pred.ovulationPoint);
    assert(pred.ovulationPoint <= pred.ovulationRange.end);
    assert(pred.ovulationRange.end < pred.nextPeriodRange.start);
  }
});

test('Stage 2 Stats & Bugfix #7 — Separate variance model & ovulationSpread scales with follicular variance', () => {
  // Variable cycles (n=2 and n=4) previously hit the old ovulationSpread bug (2d for n=2, max 5d for n>=3)
  const var2 = buildPeriodsFromLengths('2026-01-01', [24, 36]);
  const predVar2 = predictCycle(var2, { today: '2026-03-05' });
  const ovHalfWidthVar2 = predVar2.estimates.ovulationSpreadDays.lower + predVar2.estimates.ovulationSpreadDays.upper;
  assert(
    ovHalfWidthVar2 > 4,
    `Expected n=2 variable ovulation interval width (${ovHalfWidthVar2}d) to reflect follicular variance instead of old ±2d cap`,
  );

  const var4 = buildPeriodsFromLengths('2026-01-01', [23, 37, 24, 38]);
  const predVar4 = predictCycle(var4, { today: '2026-05-10' });
  const vm = predVar4.stats.varianceModel;
  assert(vm.follicularVar > vm.lutealVar, 'High-variability cycles must attribute larger share of variance to follicular phase');
  assert(Math.abs((vm.follicularVar + vm.lutealVar) - vm.totalVar) <= 0.1 || vm.follicularVar >= vm.lutealVar);
  assert(
    predVar4.estimates.ovulationSpreadDays.upper >= 6 || predVar4.estimates.ovulationSpreadDays.lower >= 6,
    `Expected ovulation spread (${JSON.stringify(predVar4.estimates.ovulationSpreadDays)}) not artificially capped at <=5d`,
  );

  // Calibrated flag remains false until Stage 7 backtest verification
  assert.equal(predVar4.confidenceFactors.isCalibratedProbability, false);
  assert(predVar4.confidenceFactors.summaryEn.toLowerCase().includes('heuristic'));
  assert(predVar4.confidenceFactors.summaryFa.includes('تخمین heuristic'));
});
