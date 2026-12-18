// tgcloud/lib/sympto/minus_8_day_rule.js — Sensiplan minus-8-day rule (ported from sympto).

import { diffISODays } from '../drip_cycle.js';

export default function apply8DayRule(previousCycles, secondarySymptom, getNfpStatus) {
  const fhms = previousCycles
    .map((cycle) => {
      const status = getNfpStatus({
        cycle,
        secondarySymptom,
        excludePreOvu: true,
      });
      if (status.temperatureShift) {
        const day = status.temperatureShift.firstHighMeasurementDay;
        return diffISODays(cycle[0].date, day.date) + 1;
      }
      return null;
    })
    .filter((val) => typeof val === 'number');

  if (fhms.length === 0) return null;

  const preOvuLength = Math.min(...fhms) - 8;

  // Pre-ovu length may only be lengthened if we have >= 12 previous FHMs;
  // if pre-ovu length is < 5, it is shortened immediately even with fewer prev FHMs.
  if (preOvuLength < 5) return preOvuLength;
  if (fhms.length >= 12) return preOvuLength;

  return null;
}
