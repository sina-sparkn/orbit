# Orbit Cycle Prediction & Mathematical Assumptions

This document describes the exact math implemented in [tgcloud/lib/cycle.js](../tgcloud/lib/cycle.js), [tgcloud/lib/cycle_length.js](../tgcloud/lib/cycle_length.js), [tgcloud/lib/drip_cycle.js](../tgcloud/lib/drip_cycle.js), and [tgcloud/lib/sympto/](../tgcloud/lib/sympto/index.js).

## 1. Observed Facts vs. Estimates
Orbit separates:
- **`observed`**: User-recorded start dates (`lastStart`, `recordedPeriodsCount`), count of exact completed intervals (`exactIntervalCount`), count of intervals involving approximate dates (`approximateIntervalCount`), and excluded interval outliers (`outliersExcluded`).
- **`stats`**: Descriptive cycle-length statistics computed from up to the 6 most recent valid exact intervals (`10 <= length <= 90` days).
- **`estimates`**: Heuristic future windows (`nextPeriodRange`, `ovulationRange`, `fertileRange`, `predictedMenses`) derived from `stats` and `lutealDays`.
- **`symptoThermal`**: Sensiplan BBT + mucus/cervix confirmation (`available: true` only when `>= 9` BBT temperature readings and `>= 4` secondary symptom observations exist in the active cycle).

## 2. Cycle Length Statistics & Hybrid Cold-Start
- **`n == 0` valid cycles**: Cold-start fallback uses `userTypicalLength` (if between `20` and `60`) or `28` days; heuristic spread `5` days (`7` if user reported `irregular`).
- **`n == 1` valid cycle**: Shrinkage `0.5 * observed + 0.5 * prior` when `userTypicalLength` is provided, otherwise pure `observed`; spread `4` days (`7` if `irregular`).
- **`n == 2` valid cycles**: `0.7 * mean + 0.3 * prior` when `userTypicalLength` is provided, otherwise `mean`; spread `max(5, |l0 - l1| / 2)` (`max(7, ...)` if `irregular`).
- **`n >= 3` valid cycles**: Delegates `minimum`, `maximum`, `mean`, `median`, and unbiased sample `stdDeviation` (`n - 1` denominator) to `getCycleLengthStats()` ([cycle_length.js](../tgcloud/lib/cycle_length.js)). `typicalLength` uses `median` unless a sustained pattern shift is detected.

## 3. Sustained Pattern Shift & Irregularity Separation
- `userReportedIrregular` (`periodFrequency === 'irregular'`) is tracked independently from `statisticallyIrregular` (`spread > 7.0` or more than half of cycles outside physiological norm: `24–38` adult, `21–45` teen, `21–60` perimenopause).
- `patternShiftDetected` triggers when `n >= 4`, `|recentMean(last 2) - earlierMean| >= 6`, and **both** of the last 2 cycles shift in the same direction (`min(recent2) > earlierMean + 3` or `max(recent2) < earlierMean - 3`). When triggered, `typicalLength` shifts `0.6 * median + 0.4 * recentMean` and `spreadDays` widens by `+2` days.

## 4. Ovulation, Luteal Assumption & Invariants
- Luteal phase assumption defaults to `13` days (user-configurable and clamped to `[10, 16]` days).
- Estimated ovulation is counted backward from `nextPeriodPoint` (`nextPeriodPoint - lutealDays`), bounded strictly so `lastStart < fertileRange.start <= fertileRange.end < nextPeriodRange.start` and `ovulationRange.end < nextPeriodRange.start`.
- Calendar-based predictions are **heuristic estimates**, not statistically calibrated probability intervals (`confidenceFactors.isCalibratedProbability === false`), and **never** reliable for contraception.

## 5. Calendar Arithmetic & Timezones
- All cycle date math uses strict UTC midnight (`Date.UTC` in [drip_cycle.js](../tgcloud/lib/drip_cycle.js) and [cycle.js](../tgcloud/lib/cycle.js)) with exact calendar validation (rejecting impossible dates like `2025-02-29` while honoring leap years like `2024-02-29`), isolating cycle-day math from DST hour transitions.
- User local "today" and reminder wall-clock times use `Intl.DateTimeFormat` with the user's IANA timezone (`tz`).
