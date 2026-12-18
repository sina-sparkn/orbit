# Orbit Cycle Prediction & Mathematical Assumptions

This document describes the canonical math implemented in [tgcloud/lib/cycle.js](../tgcloud/lib/cycle.js), [tgcloud/lib/cycle_length.js](../tgcloud/lib/cycle_length.js), [tgcloud/lib/drip_cycle.js](../tgcloud/lib/drip_cycle.js), [tgcloud/lib/sympto_adapter.js](../tgcloud/lib/sympto_adapter.js), [tgcloud/lib/sympto/](../tgcloud/lib/sympto/index.js), and [tools/cycle_simulator.js](../tools/cycle_simulator.js).

> **Important Medical & Safety Notice:** Orbit is a personal tracking and educational companion. Calendar estimates, BBT shifts, LH results, and fertility level indicators are **never** a reliable form of contraception and are **not** medical advice or a medical diagnosis.

---

## 1. Observed Facts vs. Statistical Model vs. Estimates

Orbit strictly separates:
- **`observed`**: User-recorded period start dates (`lastStart`, `recordedPeriodsCount`), count of exact valid intervals (`exactIntervalCount`), approximate interval count (`approximateIntervalCount`), excluded outliers (`outliersExcluded`), and suspicious/excluded missed-period gaps (`suspiciousGaps`, `excludedGapCount`).
- **`stats`**: Cycle-length distribution summary (`typicalLength`, weighted mean/median/variance, posterior SD, `varianceModel`, `effectiveSampleSize`, `halfLifeCycles`, `patternShiftDetected`) derived from valid exact intervals (`10 <= length <= 90` days; up to `120` in `perimenopause`).
- **`estimates`**: Next-period window (`nextPeriodPoint`, `nextPeriodRange`), ovulation window (`ovulationPoint`, `ovulationRange`, `ovulationSpreadDays`), fertile window (`fertileRange`), and `source` (`'cycle_history' | 'lh_surge' | 'sympto_confirmed' | 'suppressed'`).
- **`symptoThermal`**: Sensiplan BBT + secondary mucus/cervix evaluation after excluding disturbed temperature readings (`tempDisturbance`).

---

## 2. Safety Flags & Suppressed Modes (Stage 1)

1. **Ovulation & Fertile Suppression** (`isPregnant`, `hormonalContraception` active, `isPostpartum`, `isBreastfeeding`):
   - `ovulationRange = null`, `fertileRange = null`, and `symptoThermal` evaluation is bypassed (`estimates.source = 'suppressed'`).
   - Non-hormonal contraception (`condom`, `copper_iud`, `fertility_awareness`, `none`) keeps cycle tracking active.
2. **Low-Confidence Period Widening** (`isBreastfeeding`, `pcosDiagnosed`):
   - Period prediction bounds expand at least `+3` days outward with a minimum half-width of `±7` days.
   - `confidence` is capped at `'low'` (`'very low'` when `n === 0`) and `confidenceFactors.isLowConfidenceFlag = true`.
3. **4-Level Daily Fertility Assessment (`assessDailyFertility`)**:
   - Returns `'low' | 'medium' | 'high' | 'uncertain'` plus explicit `reasonKey` and bilingual (`en`/`fa`) 1-sentence explanation.
   - **Conservative safety invariant:** Calendar-only tracking **never** returns `'low'`; `'low'` is returned **only** for Sensiplan-confirmed post-ovulatory days (`sympto_post_ovulatory`) when `n >= 3`, data is exact, regular (`!userReportedIrregular && !statisticallyIrregular`), not PCOS-flagged, not suppressed, not late, not pattern-shifted, and with no fertile mucus / positive LH (`today` or within 2 days) / contradictory temperature signals. Out-of-cycle dates (`< lastStart` or `>= nextPeriodRange.start`) return `'uncertain'`.

---

## 3. Statistical Engine (Stage 2)

### 3.1 Exponential Recency Weighting
Instead of a hard cutoff at 6 cycles, all `n` valid non-gap, non-outlier historical intervals receive exponential recency weights with half-life `H` (default `H = 4` cycles; narrowed to `min(2, H / 2)` when `patternShiftDetected` holds):
- `w_i = 0.5 ^ (age_i / H)`, where `age_i = (n - 1) - i` for chronological index `i in [0 .. n - 1]`, normalized so weights sum to `1` (`tilde_w_i = w_i / sum(w)`), and effective sample size is Kish ESS:
  - `n_eff = 1 / sum(tilde_w_i^2)` (clamped `<= n`).

### 3.2 Principled Empirical-Bayes Shrinkage Posterior
Age/stage group priors (`GROUP_CYCLE_PRIORS`):
- `adult` (`24–38d`): `mu_0 = 28.0`, `sigma_0 = 3.2`, default obs SD `3.2`
- `teen` (`21–45d`): `mu_0 = 31.0`, `sigma_0 = 4.5`, default obs SD `4.5`
- `perimenopause` (`21–60d`): `mu_0 = 33.0`, `sigma_0 = 6.5`, default obs SD `6.5`

With pooled observation variance (`nu_0 = 3` prior degrees of freedom):
- `var_pooled = (nu_0 * var_default + max(0, n_eff - 1) * var_w) / (nu_0 + max(0, n_eff - 1))`
- Prior weight `w_prior = var_pooled / var_prior`
- Posterior mean `mu_post = (w_prior * priorMean + n_eff * weightedMean) / (w_prior + n_eff)`
- Predictive variance `var_pred = var_pooled + (var_pooled / (w_prior + n_eff))` (`+ 9.0` under `patternShiftDetected`).
- Prior shrinkage is disabled (`disablePriorShrinkage`) when `periodFrequency === 'irregular'` or explicit `userTypicalLength === null` without an age/teen/perimenopause group.

### 3.3 Asymmetric Quantile Intervals & Separate Variance Model
- Quantile bounds default to `q_low = 0.10`, `q_high = 0.90` (**80% nominal interval**).
- For `n < 6`, or when `patternShiftDetected` holds, Orbit uses a **right-skewed shifted Log-Normal** parametric model centered at `mu_post` / `var_pred` (`minShift = 12d` for total cycle length, `5d` for follicular phase).
- **For `n >= 6` (without pattern shift):** Orbit uses weighted empirical quantiles with finite-sample inflation `sqrt((n + 1) / (n - 1))` around `pointDays` (fixes the `n = 6–11` under-coverage cliff observed in non-circular testing).
- **Separate variance decomposition:** `var(cycle) ≈ var(follicular) + var(luteal)` with default `var_L = 2.25` (`SD ≈ 1.5d`). Ovulation interval uncertainty uses `var_F = max(var_L, var_pred - var_L)` and follicular cycle values `[len_i - lutealDays]`, replacing the older fixed-fraction ovulation spread bug. Irregular / perimenopause histories apply `+1d` `ovulationPadding` (`early` bound) while respecting strict physiological ordering invariants:
  - `lastStart < fertileRange.start <= fertileRange.end < nextPeriodRange.start`
  - `ovulationRange.start <= ovulationPoint <= ovulationRange.end < nextPeriodRange.start`

---

## 4. Temp Disturbances, LH Surge, & Personal Luteal Length (Stages 3–4)

- **BBT normalization & disturbance exclusion:** Fahrenheit entries (`> 45`) convert automatically via `(F - 32) * 5 / 9`. Daily readings with a non-empty `tempDisturbance` (`fever`, `alcohol`, `sleep`, `late_wake`, etc.) are stored encrypted and passed as `exclude: true` to the Sensiplan 3-over-6 engine.
- **LH surge (`lhResult === 'positive'`):** When Sensiplan has not confirmed ovulation, a positive LH test in the current cycle narrows the estimated ovulation window to `[LH, LH + 2d]` (point `LH + 1d`, reflecting `12–36h` surge-to-ovulation lag) and fertile window to `[LH - 1d, ovEnd + 1d]`. **LH alone never confirms post-ovulatory infertility.**
- **Personal luteal inference & priority:** From each prior cycle with Sensiplan-confirmed temperature shift (`FHM`), observed luteal length is `diffDays(FHM - 1, nextPeriodStart)`. After `>= 2` valid personal observations (`8..18d`), Orbit shrinks the personal median toward `13` days using **measured luteal prior variance `4.0` (`SD = 2.0d`, reflecting FHM-1 detection noise, `nu_0 = 3`)** and clamps to `[10, 16]`. Priority order: **manual user `lutealPhaseLength` (when non-null) > personal inferred (`>= 2` cycles) > default `13`**.
- **Current-cycle post-ovulation recalculation:** Once Sensiplan confirms ovulation in the current cycle (`confirmedOv = FHM - 1`), `nextPeriodPoint = confirmedOv + lutealDays`, bounds use a **two-sided 80% Student-t quantile (`df = max(1, k - 1)`, or `df = 3` prior when `k < 2`)** times `sqrt(max(1.0, measuredLutealVar))` with a **`±3d` floor** (wider for PCOS), `estimates.source = 'sympto_confirmed'`, and `confidence` is capped at **`'medium'`** (never `'high'`).

---

## 5. Missing-Period Gaps & Clinical Warnings (Stages 5–6)

- Intervals around `1.8x–2.2x` of the trimmed reference median (`>= 38d` and `<= 90d`) are flagged `pending` in `periods.gap_status` unless the pattern matches repeating alternate-cycle polymorphism. `pending`, `unknown`, and `missed_confirmed` intervals are excluded from **both** `computeCycleStats` and `extractPersonalLutealLengths`. Any period create/update/delete recomputes `gap_status` for affected neighbors, preserving a user's answer only when the same two boundary periods still form the gap.
- Non-diagnostic clinician consultation notes are surfaced when patterns exceed screening thresholds (`> 7d` bleeding, repeated `< 21d` or `> 35d` cycles, `>= 90d` amenorrhea, or frequent intermenstrual spotting). Suppression uses `getPredictionSuppression(user)`: cycle-length & `>90d` warnings suppress in pregnancy, 6-week postpartum (`<= 42d` from `postpartumDate`), lactation, and hormonal contraception; prolonged bleeding suppresses postpartum/lactation and flags pregnancy bleeding for clinician review (`clinicianReview: true`); spotting suppresses postpartum/lactation/hormonal contraception and flags pregnancy spotting for clinician review.

---

## 6. Calibration Disabled & Independent Backtests (Stage 7 + Audit)

> **Calibration Status: DISABLED (`CALIBRATION_ENABLED = false`).** No real de-identified human clinical dataset exists in this repository. Earlier calibration relied strictly on a circular synthetic simulator (`tools/cycle_simulator.js`), which over-covered at `n = 2–5` (86–92%). On independent non-circular generators (`tools/independent_backtest.mjs`, `tools/third_backtest.mjs`), several cohorts/strata still fall outside the 77–83% target band. Consequently, `isCalibratedProbability` is gated **permanently `false`** (`calibrationBasis: 'heuristic'`, UI displays **`Estimate` / `تخمین`** with no percentage) until validated on real clinical data.

Independent non-circular validation summary (200 subjects × 20 cycles × 6 cohorts = **20,400 predictions** per run, nominal `80%`, after empirical finite-sample inflation + BBT Student-t + measured luteal prior variance `4.0` + removal of calendar-only `low`):

| Generator & Seed | Mode | Period MAE | Period Cov | Period Width | Ov Cov | Low on Fertile | Post-Conf Low Before Ov |
|---|---|---:|---:|---:|---:|---:|---:|
| `independent_backtest.mjs 90012026` | Calendar-only | 3.03d | **81.67%** | 10.43d | 93.23% | **0 / 127,050** | 0 / 0 |
| `independent_backtest.mjs 90012026` | BBT-aug (10–40% miss) | 3.37d | **77.32%** | 10.30d | 80.86% | **0 / 127,050** | **0 / 2,902** |
| `third_backtest.mjs 31415926` (untuned) | Calendar-only | 2.75d | **81.21%** | 9.71d | 88.46% | **0 / 131,320** | 0 / 0 |
| `third_backtest.mjs 27182818` (untuned) | Calendar-only | 2.78d | **81.16%** | 9.80d | 88.20% | **0 / 130,900** | 0 / 0 |
| `third_backtest.mjs 31415926` (untuned) | BBT-aug (10–50% miss) | 2.97d | **78.28%** | 9.61d | 76.82% | **0 / 131,320** | **0 / 4,210** |

See [validation-report.md](validation-report.md) for full cohort-level and `n`-stratified tables, including every stratum still outside 77–83%.

---

## 7. Output Presentation & Derived Prediction Errors (Stage 8)

- **Calibration-Gated Interval Labels (`formatIntervalCalibration`):** Because `CALIBRATION_ENABLED = false`, Home, Status, and Status Photo headings always display **`Estimate` / `تخمین`** with no percentage claim. The formatting code path remains tested in isolation for future clinical calibration.
- **4-Level Daily Fertility Display & Visual Ring (`buildStatusSummaryModel`, `ring_image.js`):** Daily status surfaces `'low' | 'medium' | 'high' | 'uncertain'` alongside its 1-sentence explanation (`assessDailyFertility`). Ring Today halo hues distinguish fertility levels (`high` magenta-pink, `medium` warm amber, `uncertain` lavender, `low` cool periwinkle) without misleading green safe-day colors.
- **Derived Prediction Error History (`users.pred_error_diffs`):** On each newly logged non-approximate, non-gap period (`logPeriodStart`), Orbit stores only `|predictedNextPeriodPoint - actualStartDate|` (non-negative integer days, capped at max `6` integers) in `users.pred_error_diffs` — never storing extra historical prediction dates. UI cards display up to the last 3 values (e.g., `1, 2, 0d diff` / `۱، ۲، ۰ روز اختلاف`). Deleted with the `users` record on `deleteUserData()`.

---

## 8. Calendar Arithmetic & Timezones

- All cycle date math uses strict UTC midnight (`Date.UTC`) with calendar validation (rejecting impossible dates such as `2025-02-29` while honoring leap years such as `2024-02-29`), isolating cycle-day math from DST hour transitions.
- User local "today" and reminder wall-clock times use `Intl.DateTimeFormat` with the user's IANA timezone (`tz`).
