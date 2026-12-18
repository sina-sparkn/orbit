import test from 'node:test';
import assert from 'node:assert/strict';

import { getCycleLengthStats } from '../tgcloud/lib/cycle_length.js';
import getNfpMucus, { mapOrbitMucusToNfp } from '../tgcloud/lib/nfp_mucus.js';
import createDripCycleEngine, { maybeSetNewCycleStart } from '../tgcloud/lib/drip_cycle.js';
import getTemperatureShift from '../tgcloud/lib/sympto/temperature.js';
import getMucusShift from '../tgcloud/lib/sympto/mucus.js';
import getCervixShift from '../tgcloud/lib/sympto/cervix.js';
import getSymptoThermalStatus from '../tgcloud/lib/sympto/index.js';
import {
  evaluateSymptoThermalForUser,
  formatCycleForSympto,
} from '../tgcloud/lib/sympto_adapter.js';
import {
  predictCycle,
  computeCycleStats,
  getCyclePhase,
  parseISODate,
} from '../tgcloud/lib/cycle.js';

test('drip cycle-length — computes min, max, mean, median, and sample stdDeviation without mutating input', () => {
  const input = [28, 32, 29, 27, 28, 26, 33, 28, 29, 34, 27, 29];
  const snapshot = [...input];
  const stats = getCycleLengthStats(input);

  assert.deepEqual(input, snapshot, 'Must not mutate caller array');
  assert.deepEqual(stats, {
    minimum: 26,
    maximum: 34,
    mean: 29.17,
    median: 28.5,
    stdDeviation: 2.52,
  });

  assert.deepEqual(getCycleLengthStats([42]), {
    minimum: 42,
    maximum: 42,
    mean: 42,
    median: 42,
    stdDeviation: null,
  });

  assert.throws(() => getCycleLengthStats([]), /empty/);
  assert.throws(() => getCycleLengthStats([28, '29']), /number/);
});

test('drip nfp-mucus — maps feeling/texture and Orbit cervicalMucus strings', () => {
  assert.equal(getNfpMucus(), null);
  assert.equal(getNfpMucus(0, 0), 0); // t
  assert.equal(getNfpMucus(1, 0), 1); // Ø
  assert.equal(getNfpMucus(2, 0), 2); // f
  assert.equal(getNfpMucus(0, 1), 3); // S
  assert.equal(getNfpMucus(3, 0), 4); // +S
  assert.equal(getNfpMucus(2, 2), 4); // +S

  assert.equal(mapOrbitMucusToNfp('dry'), 0);
  assert.equal(mapOrbitMucusToNfp('sticky'), 2);
  assert.equal(mapOrbitMucusToNfp('creamy'), 3);
  assert.equal(mapOrbitMucusToNfp('egg_white'), 4);
  assert.equal(mapOrbitMucusToNfp('unknown'), null);
});

test('drip cycle engine — menses start detection, cycle day numbering, cycle slicing, and multi-cycle predictions', () => {
  const cycleDaysSortedByDate = [
    { date: '2018-08-01', bleeding: { value: 2 } },
    { date: '2018-07-18', bleeding: { value: 2 } },
    { date: '2018-07-05', bleeding: { value: 2 } },
    { date: '2018-06-21', bleeding: { value: 2 } },
    { date: '2018-06-20', bleeding: { value: 2 } },
  ];
  const cycleStarts = ['2018-08-01', '2018-07-18', '2018-07-05', '2018-06-20'];
  const engine = createDripCycleEngine({
    cycleDaysSortedByDate,
    bleedingDaysSortedByDate: cycleDaysSortedByDate.filter((d) => d.bleeding),
    cycleStartsSortedByDate: cycleDaysSortedByDate.filter((d) => cycleStarts.includes(d.date)),
  });

  assert.equal(engine.getCycleDayNumber('2018-08-05'), 5);
  assert.equal(engine.getCycleDayNumber('2018-07-10'), 6);
  assert.equal(engine.getCycleDayNumber('2018-12-20'), null); // > maxCycleLength (99)

  assert.equal(engine.isMensesStart(cycleDaysSortedByDate[4]), true); // 2018-06-20
  assert.equal(engine.isMensesStart(cycleDaysSortedByDate[3]), false); // 2018-06-21 (within break threshold)

  const mensesAfter = engine.getMensesDaysRightAfter(cycleDaysSortedByDate[4]);
  assert.equal(mensesAfter.length, 1);
  assert.equal(mensesAfter[0].date, '2018-06-21');

  const cycle = engine.getCycleForDay('2018-07-10');
  assert.equal(cycle.length, 1);
  assert.equal(cycle[0].date, '2018-07-05');

  const predicted = engine.getPredictedMenses();
  assert.equal(predicted.length, 3);
  assert.deepEqual(predicted[0], ['2018-08-14', '2018-08-15', '2018-08-16']);
});

test('drip maybeSetNewCycleStart — promotes next bleeding day when first day is excluded/deleted', () => {
  const startDay = { date: '2020-01-01', isCycleStart: true, bleeding: { value: 2, exclude: false } };
  const nextDay = { date: '2020-01-02', isCycleStart: false, bleeding: { value: 2, exclude: false } };
  maybeSetNewCycleStart({
    val: null,
    cycleDay: startDay,
    mensesDaysAfter: [nextDay],
    checkIsMensesStart: (d) => d.date === '2020-01-02',
  });
  assert.equal(startDay.isCycleStart, false);
  assert.equal(nextDay.isCycleStart, true);
});

test('sympto temperature — regular rule (0), 1st exception rule (1), and 2nd exception rule (2)', () => {
  // Regular rule (0): 6 low (max 36.6), then 3 high with 3rd >= LTL + 0.2
  const regular = [36.5, 36.55, 36.45, 36.5, 36.6, 36.55, 36.7, 36.75, 36.85].map((t, i) => ({
    date: `2025-01-0${i + 1}`,
    temperature: t,
  }));
  const res0 = getTemperatureShift(regular);
  assert.equal(res0.detected, true);
  assert.equal(res0.rule, 0);
  assert.equal(res0.ltl, 36.6);
  assert.equal(res0.firstHighMeasurementDay.date, '2025-01-07');
  assert.equal(res0.evaluationCompleteDay.date, '2025-01-09');

  // 1st exception rule (1): 3rd high < LTL + 0.2, 4th > LTL
  const exc1 = [36.5, 36.55, 36.45, 36.5, 36.6, 36.55, 36.7, 36.75, 36.7, 36.75].map((t, i) => ({
    date: `2025-01-${String(i + 1).padStart(2, '0')}`,
    temperature: t,
  }));
  const res1 = getTemperatureShift(exc1);
  assert.equal(res1.detected, true);
  assert.equal(res1.rule, 1);

  // 2nd exception rule (2): 2nd or 3rd <= LTL, 4th >= LTL + 0.2
  const exc2 = [36.5, 36.55, 36.45, 36.5, 36.6, 36.55, 36.7, 36.6, 36.75, 36.85].map((t, i) => ({
    date: `2025-01-${String(i + 1).padStart(2, '0')}`,
    temperature: t,
  }));
  const res2 = getTemperatureShift(exc2);
  assert.equal(res2.detected, true);
  assert.equal(res2.rule, 2);
});

test('sympto mucus & cervix — peak shift detection and combined Sensiplan phase evaluation', () => {
  const mucusCycle = [
    { date: '2025-01-01', bleeding: 2, temperature: 36.5, mucus: 0 },
    { date: '2025-01-02', bleeding: 2, temperature: 36.5, mucus: 0 },
    { date: '2025-01-03', temperature: 36.45, mucus: 1 },
    { date: '2025-01-04', temperature: 36.5, mucus: 2 },
    { date: '2025-01-05', temperature: 36.55, mucus: 3 },
    { date: '2025-01-06', temperature: 36.5, mucus: 4 }, // mucus peak
    { date: '2025-01-07', temperature: 36.7, mucus: 2 }, // FHM
    { date: '2025-01-08', temperature: 36.75, mucus: 1 },
    { date: '2025-01-09', temperature: 36.85, mucus: 0 }, // both temp & mucus complete
  ];

  const mucusShift = getMucusShift(mucusCycle, 8);
  assert.equal(mucusShift.detected, true);
  assert.equal(mucusShift.mucusPeak.date, '2025-01-06');

  const status = getSymptoThermalStatus({ cycle: mucusCycle, secondarySymptom: 'mucus' });
  assert.equal(status.temperatureShift.detected, true);
  assert.equal(status.mucusShift.detected, true);
  assert.equal(status.phases.postOvulatory.start.date, '2025-01-09');
  assert.equal(status.phases.postOvulatory.start.time, '18:00');

  // Cervix shift
  const cervixDays = [
    { date: '2025-01-01', cervix: { opening: 0, firmness: 0 } },
    { date: '2025-01-02', cervix: { opening: 1, firmness: 1 } },
    { date: '2025-01-03', cervix: { opening: 0, firmness: 0 } },
    { date: '2025-01-04', cervix: { opening: 0, firmness: 0 } },
    { date: '2025-01-05', cervix: { opening: 0, firmness: 0 } },
  ];
  const cervixShift = getCervixShift(cervixDays, 4);
  assert.equal(cervixShift.detected, true);
  assert.equal(cervixShift.cervixPeakBeforeShift.date, '2025-01-02');
});

test('sympto pre-ovulatory — 5-day rule & early fertile mucus cutoff with previous FHM cycle', () => {
  const prevCycle = [
    { date: '2025-01-01', bleeding: 2, temperature: 36.5, mucus: 0 },
    { date: '2025-01-02', temperature: 36.5, mucus: 0 },
    { date: '2025-01-03', temperature: 36.45, mucus: 1 },
    { date: '2025-01-04', temperature: 36.5, mucus: 2 },
    { date: '2025-01-05', temperature: 36.55, mucus: 3 },
    { date: '2025-01-06', temperature: 36.5, mucus: 4 },
    { date: '2025-01-07', temperature: 36.7, mucus: 2 }, // FHM day 7 -> 7 - 8 = -1 (<5)!
    { date: '2025-01-08', temperature: 36.75, mucus: 1 },
    { date: '2025-01-09', temperature: 36.85, mucus: 0 },
  ];
  // Use prevCycle with FHM on day 14 so minus-8 rule gives 6 (>5, requires 12 cycles, so stays 5)
  const prevCycleDay14 = [
    { date: '2025-01-01', bleeding: 2, temperature: 36.5 },
    ...Array.from({ length: 12 }, (_, i) => ({
      date: `2025-01-${String(i + 2).padStart(2, '0')}`,
      temperature: 36.5,
      mucus: i >= 10 ? 4 : 1,
    })),
    { date: '2025-01-14', temperature: 36.75, mucus: 2 },
    { date: '2025-01-15', temperature: 36.8, mucus: 1 },
    { date: '2025-01-16', temperature: 36.85, mucus: 0 },
  ];

  const currCycle = [
    { date: '2025-02-01', bleeding: 2, temperature: 36.5, mucus: 0 },
    { date: '2025-02-02', temperature: 36.5, mucus: 0 },
    { date: '2025-02-03', temperature: 36.5, mucus: 3 }, // fertile mucus on day 3 cuts preOvu to days 1-2
    { date: '2025-02-04', temperature: 36.5, mucus: 3 },
  ];

  const status = getSymptoThermalStatus({
    cycle: currCycle,
    previousCycle: prevCycleDay14,
  });
  assert.equal(status.phases.preOvulatory.start.date, '2025-02-01');
  assert.equal(status.phases.preOvulatory.end.date, '2025-02-02');
  assert.equal(status.phases.periOvulatory.start.date, '2025-02-03');

  // Validation rejects invalid cycle day format
  assert.throws(() => getSymptoThermalStatus({ cycle: [] }), /empty/);
  assert.deepEqual(formatCycleForSympto(null), []);
  assert.throws(
    () => getSymptoThermalStatus({ cycle: [{ date: '2025-01-01' }] }),
    /bleeding/,
  );
  // Suppress unused variable warning while verifying prevCycle is valid
  assert.equal(getSymptoThermalStatus({ cycle: prevCycle }).temperatureShift.detected, true);
});

test('Hybrid cycle.js & sympto_adapter — calendar-only never confirms ovulation; BBT + mucus does; 3+ cycles populate drip predictedMenses', () => {
  const periods = [
    { startDate: '2025-01-01', endDate: '2025-01-05' },
    { startDate: '2025-01-29', endDate: '2025-02-02' },
    { startDate: '2025-02-26', endDate: '2025-03-02' },
    { startDate: '2025-03-26', endDate: '2025-03-30' },
  ];

  // Calendar-only logs (no BBT): symptoThermal must remain unavailable
  const calOnly = evaluateSymptoThermalForUser(
    periods,
    [{ logDate: '2025-04-05', cervicalMucus: 'egg_white' }],
    '2025-04-08',
  );
  assert.equal(calOnly.available, false);
  assert.equal(calOnly.ovulationConfirmed, false);

  // Full BBT + mucus observations in current cycle
  const bbtLogs = [
    { logDate: '2025-03-26', flow: 'medium', temperature: 36.45, cervicalMucus: 'none' },
    { logDate: '2025-03-27', flow: 'medium', temperature: 36.5, cervicalMucus: 'none' },
    { logDate: '2025-03-28', flow: 'light', temperature: 36.45, cervicalMucus: 'dry' },
    { logDate: '2025-03-31', temperature: 36.5, cervicalMucus: 'sticky' },
    { logDate: '2025-04-01', temperature: 36.55, cervicalMucus: 'creamy' },
    { logDate: '2025-04-02', temperature: 36.5, cervicalMucus: 'egg_white' },
    { logDate: '2025-04-03', temperature: 36.75, cervicalMucus: 'sticky' },
    { logDate: '2025-04-04', temperature: 36.8, cervicalMucus: 'none' },
    { logDate: '2025-04-05', temperature: 36.85, cervicalMucus: 'dry' },
  ];

  const stats = computeCycleStats(periods);
  assert.equal(stats.minLength, 28);
  assert.equal(stats.maxLength, 28);

  const pred = predictCycle(periods, {
    today: parseISODate('2025-04-06'),
    dailyLogs: bbtLogs,
  });

  assert.equal(pred.predictedMenses.length, 3);
  assert.equal(pred.symptoThermal.available, true);
  assert.equal(pred.symptoThermal.ovulationConfirmed, true);
  assert.equal(pred.symptoThermal.phaseKey, 'postOvulatory');

  const phase = getCyclePhase(12, pred, parseISODate('2025-04-06'));
  assert.equal(phase.name, 'Luteal Phase');
});
