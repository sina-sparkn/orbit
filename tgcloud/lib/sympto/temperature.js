// tgcloud/lib/sympto/temperature.js — Sensiplan temperature shift detection (ported from sympto, zero deps).

const ERROR_MARGIN = 0.0001;

export default function getTemperatureShift(cycleDays) {
  const temperatureDays = cycleDays
    .filter(
      (day) =>
        typeof day.temperature === 'number' &&
        !day.excludeTemperature &&
        !day.tempDisturbed &&
        (!day.tempDisturbance || day.tempDisturbance === 'none'),
    )
    .map((day) => ({
      originalCycleDay: day,
      temp: rounded(day.temperature, 0.05),
    }));

  function getLtl(i) {
    const daysBefore = temperatureDays.slice(0, i).slice(-6);
    const temps = daysBefore.map((day) => day.temp);
    return Math.max(...temps);
  }

  for (let i = 0; i < temperatureDays.length; i++) {
    // Need at least 6 low temps before we can detect a first high measurement
    if (i < 6) continue;

    const ltl = getLtl(i);
    const temp = temperatureDays[i].temp;
    if (temp <= ltl) continue;

    const shift = checkIfFirstHighMeasurement(temp, i, temperatureDays, ltl);

    if (shift.detected) {
      shift.firstHighMeasurementDay = temperatureDays[i].originalCycleDay;
      return shift;
    }
  }

  return { detected: false };
}

function checkIfFirstHighMeasurement(_temp, i, temperatureDays, ltl) {
  // Need at least 3 high temps to form a high temperature level
  if (i > temperatureDays.length - 3) {
    return { detected: false };
  }
  const nextDaysAfterPotentialFhm = temperatureDays.slice(i + 1, i + 4);

  return (
    getResultForRegularRule(nextDaysAfterPotentialFhm.slice(0, 2), ltl) ||
    getResultForFirstExceptionRule(nextDaysAfterPotentialFhm, ltl) ||
    getResultForSecondExceptionRule(nextDaysAfterPotentialFhm, ltl) ||
    { detected: false }
  );
}

function getResultForRegularRule(nextDaysAfterPotentialFhm, ltl) {
  if (!nextDaysAfterPotentialFhm.every((day) => day.temp > ltl)) return false;
  const thirdDay = nextDaysAfterPotentialFhm[1];
  if (isLessThan0Point2(thirdDay.temp - ltl)) return false;
  return {
    detected: true,
    rule: 0,
    ltl,
    evaluationCompleteDay: thirdDay.originalCycleDay,
  };
}

function getResultForFirstExceptionRule(nextDaysAfterPotentialFhm, ltl) {
  if (nextDaysAfterPotentialFhm.length < 3) return false;
  if (!nextDaysAfterPotentialFhm.every((day) => day.temp > ltl)) return false;
  const fourthDay = nextDaysAfterPotentialFhm[2];
  if (fourthDay.temp <= ltl) return false;
  return {
    detected: true,
    rule: 1,
    ltl,
    evaluationCompleteDay: fourthDay.originalCycleDay,
  };
}

function getResultForSecondExceptionRule(nextDaysAfterPotentialFhm, ltl) {
  if (nextDaysAfterPotentialFhm.length < 3) return false;
  if (secondOrThirdTempIsAtOrBelowLtl(nextDaysAfterPotentialFhm, ltl)) {
    const fourthDay = nextDaysAfterPotentialFhm[2];
    if (isBiggerOrEqual0Point2(fourthDay.temp - ltl)) {
      return {
        detected: true,
        rule: 2,
        ltl,
        evaluationCompleteDay: fourthDay.originalCycleDay,
      };
    }
  }
  return false;
}

function secondOrThirdTempIsAtOrBelowLtl(nextDaysAfterPotentialFhm, ltl) {
  const secondIsLow = nextDaysAfterPotentialFhm[0].temp <= ltl;
  const thirdIsLow = nextDaysAfterPotentialFhm[1].temp <= ltl;
  return (secondIsLow || thirdIsLow) && !(secondIsLow && thirdIsLow);
}

function rounded(val, step) {
  const inverted = 1 / step;
  return Math.round(val * inverted) / inverted;
}

function isLessThan0Point2(val) {
  return val < 0.2 - ERROR_MARGIN;
}

function isBiggerOrEqual0Point2(val) {
  return val >= 0.2 - ERROR_MARGIN;
}
