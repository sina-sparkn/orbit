// tgcloud/lib/sympto/index.js — Sensiplan symptothermal phase evaluator (ported from sympto, zero npm deps).

import getTemperatureShift from './temperature.js';
import getMucusShift from './mucus.js';
import getCervixShift from './cervix.js';
import getPreOvulatoryPhase from './pre_ovulatory.js';
import { addISODays, parseStrictISODate } from '../drip_cycle.js';

export default function getSymptoThermalStatus(cycleInfo) {
  if (!cycleInfo || typeof cycleInfo !== 'object') {
    throw new Error('Cycle info must be an object.');
  }
  const {
    cycle,
    previousCycle,
    earlierCycles = [],
    secondarySymptom = 'mucus',
    excludePreOvu = false,
  } = cycleInfo;

  throwIfArgsAreNotInRequiredFormat([cycle, ...earlierCycles]);

  const status = {
    phases: {},
  };

  // If there was no first higher measurement in the previous cycle,
  // no infertile pre-ovulatory phase may be assumed.
  if (!excludePreOvu && previousCycle) {
    const statusForLast = getSymptoThermalStatus({
      cycle: previousCycle,
      secondarySymptom,
    });
    if (statusForLast.temperatureShift) {
      const preOvuPhase = getPreOvulatoryPhase(
        cycle,
        [previousCycle, ...earlierCycles],
        secondarySymptom,
        getSymptoThermalStatus,
      );
      if (preOvuPhase) {
        status.phases.preOvulatory = preOvuPhase;
        if (status.phases.preOvulatory.cycleDays.length === cycle.length) {
          return status;
        }
      }
    }
  }

  status.phases.periOvulatory = {
    start: { date: null },
    cycleDays: [],
  };
  const periPhase = status.phases.periOvulatory;

  if (status.phases.preOvulatory) {
    const prePhase = status.phases.preOvulatory;
    const startDate = addISODays(prePhase.end.date, 1);
    periPhase.start.date = startDate;
    const lastPreDay = prePhase.cycleDays[prePhase.cycleDays.length - 1];
    periPhase.cycleDays = cycle.slice(cycle.indexOf(lastPreDay) + 1);
  } else {
    periPhase.start.date = cycle[0].date;
    periPhase.cycleDays = [...cycle];
  }

  const temperatureShift = getTemperatureShift(cycle);
  if (!temperatureShift.detected) return status;

  const tempEvalEndIndex = cycle.indexOf(temperatureShift.evaluationCompleteDay);

  let secondaryShift;
  if (secondarySymptom === 'mucus') {
    secondaryShift = getMucusShift(cycle, tempEvalEndIndex);
  } else if (secondarySymptom === 'cervix') {
    secondaryShift = getCervixShift(cycle, tempEvalEndIndex);
  } else {
    throw new Error(`Unsupported secondarySymptom: ${secondarySymptom}`);
  }

  if (!secondaryShift.detected) return status;

  let periOvulatoryEnd;
  const tempOver = temperatureShift.evaluationCompleteDay.date;
  const secondarySymptomOver = secondaryShift.evaluationCompleteDay.date;

  if (tempOver >= secondarySymptomOver) {
    periOvulatoryEnd = temperatureShift.evaluationCompleteDay;
  } else {
    periOvulatoryEnd = secondaryShift.evaluationCompleteDay;
  }

  const previousPeriDays = periPhase.cycleDays;
  const previousPeriEndIndex = previousPeriDays.indexOf(periOvulatoryEnd);

  status.phases.postOvulatory = {
    start: {
      date: periOvulatoryEnd.date,
      time: '18:00',
    },
    cycleDays: previousPeriDays.slice(previousPeriEndIndex),
  };

  periPhase.cycleDays = previousPeriDays.slice(0, previousPeriEndIndex + 1);
  periPhase.end = status.phases.postOvulatory.start;

  if (secondarySymptom === 'mucus') {
    status.mucusShift = secondaryShift;
  } else if (secondarySymptom === 'cervix') {
    status.cervixShift = secondaryShift;
  }

  status.temperatureShift = temperatureShift;

  return status;
}

function assertOk(condition, message) {
  if (!condition) {
    throw new Error(message);
  }
}

function throwIfArgsAreNotInRequiredFormat(cycles) {
  cycles.forEach((cycle) => {
    assertOk(Array.isArray(cycle), 'Cycles must be arrays.');
    assertOk(cycle.length > 0, 'Cycle must not be empty.');
    assertOk(
      typeof cycle[0].bleeding === 'number',
      'First cycle day should have bleeding.',
    );
    cycle.forEach((day) => {
      assertOk(typeof day.date === 'string', 'Date must be given as a string.');
      assertOk(
        parseStrictISODate(day.date) !== null,
        'Date must be given in right string format.',
      );
      if (day.temperature !== undefined && day.temperature !== null) {
        assertOk(
          typeof day.temperature === 'number' && !Number.isNaN(day.temperature),
          'Temperature value must be a number.',
        );
      }
      if (day.mucus !== undefined && day.mucus !== null) {
        assertOk(
          typeof day.mucus === 'number' && !Number.isNaN(day.mucus),
          'Mucus value must be a number.',
        );
        assertOk(day.mucus >= 0, 'Mucus value must greater or equal to 0.');
        assertOk(day.mucus <= 4, 'Mucus value must be below 5.');
      }
      if (day.cervix !== undefined && day.cervix !== null) {
        assertOk(
          typeof day.cervix.opening === 'number',
          'Cervix opening value must be a number.',
        );
        assertOk(
          typeof day.cervix.firmness === 'number',
          'Cervix firmness value must be a number.',
        );
        assertOk(
          day.cervix.opening >= 0,
          'Cervix opening value must be 0 or bigger',
        );
        assertOk(
          day.cervix.opening <= 2,
          'Cervix opening value must be 2 or smaller',
        );
        assertOk(
          day.cervix.firmness >= 0,
          'Cervix firmness value must be 0 or bigger',
        );
        assertOk(
          day.cervix.firmness <= 1,
          'Cervix firmness value must be 1 or smaller',
        );
      }
    });
  });
}
