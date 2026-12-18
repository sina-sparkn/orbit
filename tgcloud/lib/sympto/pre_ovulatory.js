// tgcloud/lib/sympto/pre_ovulatory.js — Sensiplan pre-ovulatory phase detection (ported from sympto).

import { addISODays } from '../drip_cycle.js';
import apply8DayRule from './minus_8_day_rule.js';

export default function getPreOvulatoryPhase(
  cycle,
  previousCycles,
  secondarySymptom,
  getNfpStatus,
) {
  let preOvuPhaseLength = 5;

  const minus8DayRuleResult = apply8DayRule(
    previousCycles,
    secondarySymptom,
    getNfpStatus,
  );
  if (typeof minus8DayRuleResult === 'number') {
    preOvuPhaseLength = minus8DayRuleResult;
  }
  if (preOvuPhaseLength <= 0) return null;

  const preOvuEndDate = addISODays(cycle[0].date, preOvuPhaseLength - 1);
  const maybePreOvuDays = cycle
    .slice(0, preOvuPhaseLength)
    .filter((d) => d.date <= preOvuEndDate);

  const preOvulatoryDays = getDaysUntilFertileSecondarySymptom(
    maybePreOvuDays,
    secondarySymptom,
  );

  // If fertile mucus or cervix occurs on the 1st cycle day, there is no pre-ovu phase
  if (!preOvulatoryDays.length) return null;

  const endDate =
    preOvulatoryDays.length === maybePreOvuDays.length
      ? preOvuEndDate
      : preOvulatoryDays[preOvulatoryDays.length - 1].date;

  return {
    cycleDays: preOvulatoryDays,
    start: {
      date: preOvulatoryDays[0].date,
    },
    end: {
      date: endDate,
    },
  };
}

function getDaysUntilFertileSecondarySymptom(days, secondarySymptom = 'mucus') {
  const firstFertileSecondarySymptomDayIndex = days.findIndex((day) => {
    if (secondarySymptom === 'mucus') {
      return day.mucus && day.mucus > 1;
    }
    if (secondarySymptom === 'cervix') {
      return (
        (day.cervix && day.cervix.opening > 0) ||
        (day.cervix && day.cervix.firmness > 0)
      );
    }
    return false;
  });

  if (firstFertileSecondarySymptomDayIndex > -1) {
    return days.slice(0, firstFertileSecondarySymptomDayIndex);
  }
  return days;
}
