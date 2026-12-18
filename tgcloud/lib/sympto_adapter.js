// tgcloud/lib/sympto_adapter.js — Bridges Orbit periods/dailyLogs and drip cycle days to sympto.

import createDripCycleEngine, { formatStrictISODate, parseStrictISODate, addISODays } from './drip_cycle.js';
import { mapOrbitMucusToNfp } from './nfp_mucus.js';
import getSymptoThermalStatus from './sympto/index.js';
import getTemperatureShift from './sympto/temperature.js';

const ORBIT_FLOW_TO_BLEEDING = {
  spotting: 1,
  light: 1,
  medium: 2,
  heavy: 3,
};

/**
 * Formats a drip cycle (sorted newest-first) into sympto's expected oldest-first array.
 * Ported from drip's sympto-adapter.js.
 */
export function formatCycleForSympto(cycle) {
  if (!Array.isArray(cycle)) return [];
  const formatted = [];

  for (const oldDay of cycle) {
    if (!oldDay || !oldDay.date) continue;
    const day = { ...oldDay };

    for (const symptomName of ['bleeding', 'temperature', 'mucus', 'cervix']) {
      if (day[symptomName] && typeof day[symptomName] === 'object' && day[symptomName].exclude) {
        delete day[symptomName];
      }
    }

    if (hasIncompleteCervixValue(day)) {
      delete day.cervix;
    } else if (day.cervix) {
      day.cervix = { ...day.cervix };
    }

    if (day.mucus && typeof day.mucus === 'object' && (day.mucus.value === null || day.mucus.value === undefined)) {
      delete day.mucus;
    }

    for (const symptomName of ['bleeding', 'temperature', 'mucus']) {
      if (day[symptomName] && typeof day[symptomName] === 'object') {
        if (typeof day[symptomName].value === 'number') {
          day[symptomName] = day[symptomName].value;
        } else {
          delete day[symptomName];
        }
      }
    }

    formatted.push(day);
  }

  // drip stores newest-first; sympto expects chronological (oldest-first)
  formatted.reverse();
  return formatted;
}

function hasIncompleteCervixValue(day) {
  return Boolean(
    day.cervix &&
      (typeof day.cervix.opening !== 'number' || typeof day.cervix.firmness !== 'number'),
  );
}

/**
 * Evaluates Sensiplan symptothermal status directly from drip-shaped cycle-day arrays.
 */
export function getCycleStatusForDay({
  dateString,
  todayDate = null,
  cycleDaysSortedByDate = [],
  cycleStartsSortedByDate = [],
  bleedingDaysSortedByDate = [],
  secondarySymptom = 'mucus',
  excludeEarlierCycles = false,
  maxCycleLength = 99,
}) {
  const engine = createDripCycleEngine({
    cycleDaysSortedByDate,
    cycleStartsSortedByDate,
    bleedingDaysSortedByDate,
    maxCycleLength,
  });

  const cycle = engine.getCycleForDay(dateString, todayDate || dateString);
  if (!cycle || cycle.length === 0) return null;

  const formattedCycle = formatCycleForSympto(cycle);
  if (formattedCycle.length === 0 || typeof formattedCycle[0].bleeding !== 'number') {
    return null;
  }

  const cycleInfo = {
    cycle: formattedCycle,
    secondarySymptom,
  };

  const previousCycle = engine.getPreviousCycle(dateString);
  if (previousCycle && previousCycle.length > 0) {
    const formattedPrev = formatCycleForSympto(previousCycle);
    if (formattedPrev.length > 0 && typeof formattedPrev[0].bleeding === 'number') {
      cycleInfo.previousCycle = formattedPrev;
    }
  }

  if (previousCycle && previousCycle.length > 0 && !excludeEarlierCycles) {
    const earlierCycles = engine.getCyclesBefore(previousCycle[0]);
    if (earlierCycles && earlierCycles.length > 0) {
      const formattedEarlier = earlierCycles
        .map(formatCycleForSympto)
        .filter((c) => c.length > 0 && typeof c[0].bleeding === 'number');
      if (formattedEarlier.length > 0) {
        cycleInfo.earlierCycles = formattedEarlier;
      }
    }
  }

  return getSymptoThermalStatus(cycleInfo);
}

/**
 * Maps Orbit's `periods` and `dailyLogs` records into drip's newest-first cycleDay structures.
 */
export function buildDripDaysFromOrbit(periodsList = [], dailyLogsList = []) {
  const dayMap = new Map();

  const ensureDay = (iso) => {
    if (!dayMap.has(iso)) {
      dayMap.set(iso, { date: iso, isCycleStart: false });
    }
    return dayMap.get(iso);
  };

  for (const log of dailyLogsList || []) {
    if (!log || !log.logDate) continue;
    const iso = formatStrictISODate(log.logDate);
    if (!iso) continue;
    const day = ensureDay(iso);

    if (log.bleeding && typeof log.bleeding === 'object') {
      day.bleeding = { ...log.bleeding };
    } else if (log.flow && ORBIT_FLOW_TO_BLEEDING[log.flow] !== undefined) {
      day.bleeding = {
        value: ORBIT_FLOW_TO_BLEEDING[log.flow],
        exclude: log.flow === 'spotting',
      };
    }

    const tempVal =
      typeof log.temperature === 'number'
        ? log.temperature
        : log.temperature && typeof log.temperature.value === 'number'
          ? log.temperature.value
          : typeof log.bbtTemp === 'number'
            ? log.bbtTemp
            : typeof log.bbt === 'number'
              ? log.bbt
              : null;
    const isDisturbed =
      Boolean(log.temperature?.exclude) ||
      Boolean(log.tempDisturbed || log.temperatureDisturbed) ||
      (Boolean(log.tempDisturbance) && log.tempDisturbance !== 'none');
    if (tempVal !== null && Number.isFinite(tempVal)) {
      day.temperature = {
        value: tempVal,
        exclude: isDisturbed,
      };
    }

    const mucusVal =
      typeof log.mucus === 'number'
        ? log.mucus
        : log.mucus && typeof log.mucus.value === 'number'
          ? log.mucus.value
          : mapOrbitMucusToNfp(log.cervicalMucus);
    if (mucusVal !== null) {
      day.mucus = {
        value: mucusVal,
        exclude: Boolean(log.mucus?.exclude),
      };
    }

    if (
      log.cervix &&
      typeof log.cervix.opening === 'number' &&
      typeof log.cervix.firmness === 'number'
    ) {
      day.cervix = {
        opening: log.cervix.opening,
        firmness: log.cervix.firmness,
        exclude: Boolean(log.cervix.exclude),
      };
    }
  }

  for (const period of periodsList || []) {
    const startRaw = typeof period === 'string' || period instanceof Date ? period : period?.startDate;
    const iso = formatStrictISODate(startRaw);
    if (!iso) continue;
    const day = ensureDay(iso);
    day.isCycleStart = true;
    if (!day.bleeding || day.bleeding.exclude) {
      day.bleeding = { value: 2, exclude: false };
    }
  }

  const cycleDaysSortedByDate = Array.from(dayMap.values()).sort((a, b) =>
    b.date.localeCompare(a.date),
  );
  const cycleStartsSortedByDate = cycleDaysSortedByDate.filter((d) => d.isCycleStart);
  const bleedingDaysSortedByDate = cycleDaysSortedByDate.filter((d) => d.bleeding);

  return {
    cycleDaysSortedByDate,
    cycleStartsSortedByDate,
    bleedingDaysSortedByDate,
  };
}

/**
 * Evaluates symptothermal confirmation only when the current cycle actually contains
 * sufficient BBT temperature (>= 9 readings) and secondary symptom observations.
 * Calendar-only users receive `{ available: false, ovulationConfirmed: false }`.
 */
export function evaluateSymptoThermalForUser(
  periodsList = [],
  dailyLogsList = [],
  targetDate = new Date().toISOString().slice(0, 10),
  options = {},
) {
  const targetIso = formatStrictISODate(targetDate);
  if (!targetIso || !Array.isArray(periodsList) || periodsList.length === 0) {
    return { available: false, ovulationConfirmed: false, status: null, phaseKey: null };
  }

  const {
    secondarySymptom = 'mucus',
    excludeEarlierCycles = false,
    maxCycleEndDate = null,
  } = options;

  const {
    cycleDaysSortedByDate,
    cycleStartsSortedByDate,
    bleedingDaysSortedByDate,
  } = buildDripDaysFromOrbit(periodsList, dailyLogsList);

  const engine = createDripCycleEngine({
    cycleDaysSortedByDate,
    cycleStartsSortedByDate,
    bleedingDaysSortedByDate,
  });
  const currentCycle = engine.getCycleForDay(targetIso, targetIso);
  if (!currentCycle || currentCycle.length === 0) {
    return { available: false, ovulationConfirmed: false, status: null, phaseKey: null };
  }

  const formattedCurrent = formatCycleForSympto(currentCycle);
  const tempCount = formattedCurrent.filter((d) => typeof d.temperature === 'number').length;
  const secondaryCount = formattedCurrent.filter((d) =>
    secondarySymptom === 'cervix' ? Boolean(d.cervix) : typeof d.mucus === 'number',
  ).length;

  // Sensiplan requires at least 6 low + 3 high temps (9) plus secondary symptom observations
  if (tempCount < 9 || secondaryCount < 4) {
    return { available: false, ovulationConfirmed: false, status: null, phaseKey: null };
  }

  const status = getCycleStatusForDay({
    dateString: targetIso,
    cycleDaysSortedByDate,
    cycleStartsSortedByDate,
    bleedingDaysSortedByDate,
    secondarySymptom,
    excludeEarlierCycles,
  });

  if (!status || !status.phases) {
    return { available: false, ovulationConfirmed: false, status: null, phaseKey: null };
  }

  const maxCycleEndIso = formatStrictISODate(maxCycleEndDate);
  let phaseKey = null;
  for (const name of ['preOvulatory', 'periOvulatory', 'postOvulatory']) {
    const phase = status.phases[name];
    if (!phase || !phase.start?.date) continue;
    const afterStart = targetIso >= phase.start.date;
    let beforeEnd = true;
    if (phase.end?.date) {
      beforeEnd = targetIso <= phase.end.date;
    } else if (name === 'postOvulatory') {
      if (maxCycleEndIso) {
        beforeEnd = targetIso <= maxCycleEndIso;
      } else if (status.temperatureShift?.firstHighMeasurementDay?.date) {
        const fallbackEnd = addISODays(status.temperatureShift.firstHighMeasurementDay.date, 18);
        beforeEnd = fallbackEnd ? targetIso <= fallbackEnd : false;
      } else {
        beforeEnd = false;
      }
    }
    if (afterStart && beforeEnd) {
      phaseKey = name;
      break;
    }
  }

  const ovulationConfirmed = Boolean(
    status.temperatureShift?.detected &&
      (status.mucusShift?.detected || status.cervixShift?.detected),
  );

  return {
    available: true,
    ovulationConfirmed,
    phaseKey,
    status,
    temperatureShift: status.temperatureShift || null,
    secondaryShift: status.mucusShift || status.cervixShift || null,
  };
}

/**
 * Extracts verified historical luteal lengths (in days from estimated ovulation ~FHM-1 to next cycle start)
 * from past completed cycles that exhibit a valid Sensiplan temperature shift (and agree with mucus/cervix
 * when secondary symptom logs exist). Disturbed temperatures are automatically excluded.
 */
export function extractPersonalLutealLengths(
  periodsList = [],
  dailyLogsList = [],
  options = {},
) {
  if (!Array.isArray(periodsList) || periodsList.length < 2 || !Array.isArray(dailyLogsList) || dailyLogsList.length === 0) {
    return [];
  }
  const { secondarySymptom = 'mucus', minValidLength = 10, maxValidLength = 90 } = options;

  const sortedPeriods = periodsList
    .map((p) => {
      const startIso = formatStrictISODate(typeof p === 'string' || p instanceof Date ? p : p?.startDate);
      if (!startIso) return null;
      return {
        startDate: startIso,
        isApproximate: Boolean(typeof p === 'object' && p !== null && p.isApproximate),
        gapStatus: typeof p === 'object' && p !== null ? p.gapStatus || null : null,
      };
    })
    .filter(Boolean)
    .sort((a, b) => a.startDate.localeCompare(b.startDate));

  if (sortedPeriods.length < 2) return [];

  const { cycleDaysSortedByDate } = buildDripDaysFromOrbit(sortedPeriods, dailyLogsList);
  const extracted = [];

  for (let i = 0; i < sortedPeriods.length - 1; i++) {
    const curr = sortedPeriods[i];
    const next = sortedPeriods[i + 1];
    if (curr.isApproximate || next.isApproximate) continue;
    if (
      next.gapStatus === 'pending' ||
      next.gapStatus === 'unknown' ||
      next.gapStatus === 'missed_confirmed'
    ) continue;

    const currDt = parseStrictISODate(curr.startDate);
    const nextDt = parseStrictISODate(next.startDate);
    const cycleLen = Math.round((nextDt.getTime() - currDt.getTime()) / 86400000);
    if (cycleLen < minValidLength || cycleLen > maxValidLength) continue;

    const cycleDaysDesc = cycleDaysSortedByDate.filter(
      (d) => d.date >= curr.startDate && d.date < next.startDate,
    );
    if (cycleDaysDesc.length < 9) continue;

    const formatted = formatCycleForSympto(cycleDaysDesc);
    const validTemps = formatted.filter((d) => typeof d.temperature === 'number').length;
    if (validTemps < 9) continue;

    const tempShift = getTemperatureShift(formatted);
    if (!tempShift?.detected || !tempShift.firstHighMeasurementDay?.date) continue;

    const secCount = formatted.filter((d) =>
      secondarySymptom === 'cervix' ? Boolean(d.cervix) : typeof d.mucus === 'number',
    ).length;

    if (secCount >= 4 && typeof formatted[0]?.bleeding === 'number') {
      try {
        const status = getSymptoThermalStatus({
          cycle: formatted,
          secondarySymptom,
          excludePreOvu: true,
        });
        const secDetected = Boolean(status?.mucusShift?.detected || status?.cervixShift?.detected);
        if (!status?.temperatureShift?.detected || !secDetected) continue;
      } catch {
        continue;
      }
    }

    const fhmDt = parseStrictISODate(tempShift.firstHighMeasurementDay.date);
    if (!fhmDt) continue;
    // Ovulation typically occurs ~1 day before the first high thermal measurement (FHM)
    const ovDt = new Date(fhmDt.getTime() - 86400000);
    const lutealLen = Math.round((nextDt.getTime() - ovDt.getTime()) / 86400000);
    if (lutealLen >= 8 && lutealLen <= 18) {
      extracted.push(lutealLen);
    }
  }

  return extracted;
}
