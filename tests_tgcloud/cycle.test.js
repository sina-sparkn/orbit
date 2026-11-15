import test from 'node:test';
import assert from 'node:assert/strict';

import {
  parseISODate,
  formatISODate,
  formatDisplayDate,
  formatDateRange,
  addDays,
  diffDays,
  computeCycleStats,
  predictCycle,
  getCycleDay,
  getCyclePhase,
  generateSparkline,
} from '../tgcloud/lib/cycle.js';

test('Cycle Math — Regular cycles with tight spread produce high confidence', () => {
  const dates = [
    parseISODate('2025-01-01'),
    parseISODate('2025-01-29'),
    parseISODate('2025-01-29'), // test duplicate filtering
    parseISODate('2025-02-26'),
    parseISODate('2025-03-26'),
  ];
  const pred = predictCycle(dates, { today: parseISODate('2025-04-01') });

  assert.equal(pred.confidence, 'high');
  assert.equal(pred.stats.isRegular, true);
  assert.equal(pred.stats.typicalLength, 28);
  assert.equal(pred.stats.spread, 0);
  assert(pred.nextPeriodRange.start < pred.nextPeriodRange.end);
});

test('Cycle Math — Irregular cycles (> 7 days spread) flag regularity notice', () => {
  const dates = [
    parseISODate('2025-01-01'),
    parseISODate('2025-01-22'), // 21 days
    parseISODate('2025-02-28'), // 37 days
    parseISODate('2025-03-21'), // 21 days
    parseISODate('2025-04-30'), // 40 days
  ];
  const pred = predictCycle(dates, { today: parseISODate('2025-05-01') });

  assert.equal(pred.stats.isRegular, false);
  assert(pred.stats.spread > 7.0);
  assert(pred.stats.regularityNote != null);
  assert(pred.clinicalNotes.length > 0);
});

test('Cycle Math — Outlier cycles (<10d or >90d) are excluded from statistics', () => {
  const dates = [
    parseISODate('2025-01-01'),
    parseISODate('2025-01-05'), // 4 days (outlier)
    parseISODate('2025-02-02'), // 28 days
    parseISODate('2025-03-02'), // 28 days
    parseISODate('2025-06-15'), // 105 days (outlier)
    parseISODate('2025-07-13'), // 28 days
  ];
  const stats = computeCycleStats(dates);

  assert.equal(stats.outliersExcluded.length, 2);
  assert(stats.outliersExcluded.includes(4));
  assert(stats.outliersExcluded.includes(105));
  assert.equal(stats.typicalLength, 28);
});

test('Cycle Math — 1 and 2 cycles apply shrinkage toward user stated typical length', () => {
  // 1 cycle observed: 34 days, user stated 28 days
  const dates1 = [
    parseISODate('2025-01-01'),
    parseISODate('2025-02-04'), // 34 days
  ];
  const stats1 = computeCycleStats(dates1, { userTypicalLength: 28 });
  // (0.5 * 34) + (0.5 * 28) = 31
  assert.equal(stats1.typicalLength, 31);
  assert.equal(stats1.validCycleCount, 1);

  // 2 cycles observed: 30, 32 (mean 31), user stated 28
  const dates2 = [
    parseISODate('2025-01-01'),
    parseISODate('2025-01-31'), // 30 days
    parseISODate('2025-03-04'), // 32 days
  ];
  const stats2 = computeCycleStats(dates2, { userTypicalLength: 28 });
  // (0.7 * 31) + (0.3 * 28) = 21.7 + 8.4 = 30.1
  assert.equal(Math.round(stats2.typicalLength), 30);
  assert.equal(stats2.validCycleCount, 2);
});

test('Cycle Math — Teen mode uses 21–45 day physiological norm window', () => {
  const dates = [
    parseISODate('2025-01-01'),
    parseISODate('2025-02-12'), // 42 days (normal for teen, outside adult 24-38)
    parseISODate('2025-03-26'), // 42 days
    parseISODate('2025-05-07'), // 42 days
  ];

  const adultStats = computeCycleStats(dates, { isTeen: false });
  assert.equal(adultStats.isRegular, false); // 42 > 38 adult max

  const teenStats = computeCycleStats(dates, { isTeen: true });
  assert.equal(teenStats.isRegular, true); // 42 <= 45 teen max
});

test('Cycle Math — Irregular cycle setting does NOT shrink toward 28 or any number', () => {
  // 1 observed cycle: 38 days; user selected irregular (userTypicalLength = null)
  const dates1 = [
    parseISODate('2025-01-01'),
    parseISODate('2025-02-08'), // 38 days
  ];
  const stats1 = computeCycleStats(dates1, { userTypicalLength: null });
  assert.equal(stats1.typicalLength, 38, 'Must not shrink toward 28 when user marked irregular/null');

  // 2 observed cycles: 36, 40 (mean 38); user selected irregular (userTypicalLength = null)
  const dates2 = [
    parseISODate('2025-01-01'),
    parseISODate('2025-02-06'), // 36 days
    parseISODate('2025-03-18'), // 40 days
  ];
  const stats2 = computeCycleStats(dates2, { userTypicalLength: null });
  assert.equal(stats2.typicalLength, 38, 'Must equal observed mean without shrinking toward 28');
});

test('Cycle Math — Invariants: ovulation strictly precedes next period & fertile window is valid', () => {
  // Test across varied cycle lengths (21 to 45 days)
  for (const cycleLen of [21, 24, 28, 32, 35, 40, 45]) {
    const anchor = parseISODate('2025-01-01');
    const dates = [
      anchor,
      addDays(anchor, cycleLen),
      addDays(anchor, cycleLen * 2),
    ];
    const pred = predictCycle(dates, { today: addDays(anchor, cycleLen * 2) });

    // Ovulation strictly precedes next period start
    assert(
      pred.ovulationRange.end.getTime() < pred.nextPeriodRange.start.getTime(),
      `Ovulation end must be before next period start for cycle length ${cycleLen}`
    );
    // Fertile window starts before it ends
    assert(
      pred.fertileRange.start.getTime() < pred.fertileRange.end.getTime(),
      `Fertile window must be positive span for cycle length ${cycleLen}`
    );
    // Fertile window precedes next period start
    assert(
      pred.fertileRange.end.getTime() < pred.nextPeriodRange.start.getTime(),
      `Fertile end must precede next period start for cycle length ${cycleLen}`
    );
    // Fertile start strictly after last period start
    assert(
      pred.fertileRange.start.getTime() > pred.lastStart.getTime(),
      `Fertile start must be after last period start for cycle length ${cycleLen}`
    );
  }
});

test('Cycle Math — Late period detection accurately evaluates days late', () => {
  const anchor = parseISODate('2025-01-01');
  const dates = [anchor, addDays(anchor, 28), addDays(anchor, 56)];
  // Next period point is around day 84 with range ending around day 89
  // If today is day 98, it is late by 9 days (> 5)
  const pred = predictCycle(dates, { today: addDays(anchor, 98) });

  assert.equal(pred.isLate, true);
  assert(pred.daysLate > 5);
});

test('Cycle Math — Approximate periods are down-weighted and excluded from stats', () => {
  const periods = [
    { startDate: '2025-01-01', isApproximate: false },
    { startDate: '2025-01-15', isApproximate: true },  // 14 days guessed
    { startDate: '2025-02-12', isApproximate: false }, // interval from approx excluded
    { startDate: '2025-03-12', isApproximate: false }, // 28 days real
    { startDate: '2025-04-09', isApproximate: false }, // 28 days real
  ];

  const stats = computeCycleStats(periods, { userTypicalLength: 28 });
  assert.equal(stats.approximateIntervalCount, 2);
  assert.equal(stats.typicalLength, 28);
});

test('Cycle Math — Cycle day and physiological phase calculation', () => {
  const start = parseISODate('2025-01-01');
  assert.equal(getCycleDay(start, parseISODate('2025-01-01')), 1);
  assert.equal(getCycleDay(start, parseISODate('2025-01-14')), 14);

  const pred = predictCycle([start], { userTypicalLength: 28 });

  // Day 3: Menstrual phase
  const phase1 = getCyclePhase(3, pred, parseISODate('2025-01-03'));
  assert.equal(phase1.name, 'Menstrual Phase');

  // Day 14 (ovulation point): Ovulatory Phase or Fertile Window
  const phaseOv = getCyclePhase(14, pred, pred.ovulationPoint);
  assert(phaseOv.name.includes('Ovulatory') || phaseOv.name.includes('Fertile'));

  // Day 22: Luteal Phase
  const phaseLuteal = getCyclePhase(22, pred, addDays(start, 22));
  assert.equal(phaseLuteal.name, 'Luteal Phase');
});

test('Cycle Math — Sparkline generation handles uniform and variable cycles', () => {
  assert.equal(generateSparkline([]), '');
  assert.equal(generateSparkline([28, 28, 28]), '▄▄▄');
  const spark = generateSparkline([24, 28, 32]);
  assert.equal(spark.length, 3);
  assert(spark[0] < spark[2]);
});
