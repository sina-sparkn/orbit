import test from 'node:test';
import assert from 'node:assert/strict';

import {
  predictCycle,
  assessDailyFertility,
  evaluateSymptoThermalForUser,
  addDays,
  formatISODate,
} from '../tgcloud/lib/cycle.js';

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
