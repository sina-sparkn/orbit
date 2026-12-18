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
   - **Conservative safety invariant:** `'low'` is **never** returned when data is insufficient (`n < 3`), approximate, irregular (`userReportedIrregular` or `statisticallyIrregular`), PCOS-flagged, suppressed, late, pattern-shifted, unconfirmed luteal without Sensiplan post-ovulatory confirmation, or when fertile mucus / positive LH (`today` or `yesterday`) / contradictory temperature signals exist.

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
- For `n >= 6` (without pattern shift), Orbit uses weighted empirical quantiles shifted relative to `pointDays`.
- **Separate variance decomposition:** `var(cycle) ≈ var(follicular) + var(luteal)` with default `var_L = 2.25` (`SD ≈ 1.5d`). Ovulation interval uncertainty uses `var_F = max(var_L, var_pred - var_L)` and follicular cycle values `[len_i - lutealDays]`, replacing the older fixed-fraction ovulation spread bug. Irregular / perimenopause histories apply `+1d` `ovulationPadding` (`early` bound) while respecting strict physiological ordering invariants:
  - `lastStart < fertileRange.start <= fertileRange.end < nextPeriodRange.start`
  - `ovulationRange.start <= ovulationPoint <= ovulationRange.end < nextPeriodRange.start`

---

## 4. Temp Disturbances, LH Surge, & Personal Luteal Length (Stages 3–4)

- **BBT normalization & disturbance exclusion:** Fahrenheit entries (`> 45`) convert automatically via `(F - 32) * 5 / 9`. Daily readings with a non-empty `tempDisturbance` (`fever`, `alcohol`, `sleep`, `late_wake`, etc.) are stored encrypted and passed as `exclude: true` to the Sensiplan 3-over-6 engine.
- **LH surge (`lhResult === 'positive'`):** When Sensiplan has not confirmed ovulation, a positive LH test in the current cycle narrows the estimated ovulation window to `[LH, LH + 2d]` (point `LH + 1d`, reflecting `12–36h` surge-to-ovulation lag) and fertile window to `[LH - 1d, ovEnd + 1d]`. **LH alone never confirms post-ovulatory infertility.**
- **Personal luteal inference & priority:** From each prior cycle with Sensiplan-confirmed temperature shift (`FHM`), observed luteal length is `diffDays(FHM - 1, nextPeriodStart)`. After `>= 2` valid personal observations (`8..19d`), Orbit shrinks the personal median toward `13` days (prior variance `2.25`, `nu_0 = 3`) and clamps to `[10, 16]`. Priority order: **manual user `lutealPhaseLength` (when non-null) > personal inferred (`>= 2` cycles) > default `13`**.
- **Current-cycle post-ovulation recalculation:** Once Sensiplan confirms ovulation in the current cycle (`confirmedOv = FHM - 1`), `nextPeriodPoint = confirmedOv + lutealDays`, bounds become `±max(2, round(1.28 * sqrt(var_L)))` (wider for PCOS), and `estimates.source = 'sympto_confirmed'`.

---

## 5. Missing-Period Gaps & Clinical Warnings (Stages 5–6)

- Intervals around `1.8x–2.2x` of the trimmed reference median (`>= 38d` and `<= 90d`) are flagged `pending` in `periods.gap_status` unless the pattern matches repeating alternate-cycle polymorphism. `pending`, `unknown`, and `missed_confirmed` intervals are excluded from statistical summaries and point predictions.
- Non-diagnostic clinician consultation notes are surfaced when patterns exceed screening thresholds (bleeding `> 7d`, repeated `< 21d` or `> 35d` cycles, `>= 90d` amenorrhea outside pregnancy/postpartum/breastfeeding/hormonal contraception, or frequent intermenstrual spotting).

---

## 6. Synthetic Walk-Forward Backtest & Calibration (Stage 7)

> **Crucial Disclosure:** Calibration and coverage checks were evaluated strictly on **synthetic simulated cohorts** generated by [tools/cycle_simulator.js](../tools/cycle_simulator.js) (right-skewed log-normal follicular lengths, `N(13, 1.5)` luteal lengths, anovulatory cycles, and missed period logs) — **NOT real human clinical cohorts** (and therefore circular with the model's parametric assumptions). `isCalibratedProbability` is enabled (`true`, nominal `80%`, `calibrationBasis: 'synthetic_backtest'`) **only** when `n >= 6` (switching to weighted empirical quantiles), cycle data is exact, regular (`!userReportedIrregular && !statisticallyIrregular`), unshifted, not suppressed, and without PCOS/breastfeeding flags. In all cold-start (`n < 6`), irregular, shifted, approximate, or safety-flagged regimes, `isCalibratedProbability` stays `false` (`calibrationBasis: 'heuristic'`).

Walk-forward simulation results (`tools/run_backtest.mjs`, fixed `seed = 202604`, `50` subjects/profile × `14` cycles, nominal coverage `80%`):

| Mode / Cohort | Predictions | Period MAE | Period Coverage | Mean Period Width | Ovulation Coverage | Mean Ovulation Width | Low-on-Fertile-Day Rate |
|---|---:|---:|---:|---:|---:|---:|---:|
| **Calendar-only Overall** | 1,917 | 4.71d | **80.1%** | 16.88d | 77.0% | 11.51d | **0.000% (0 / 11,361)** |
| — Regular | 502 | 2.51d | **82.3%** | 10.05d | **86.0%** | 8.67d | **0.000% (0 / 3,395)** |
| — Teen | 470 | 4.27d | **80.0%** | 16.31d | **80.9%** | 11.91d | **0.000% (0 / 2,569)** |
| — Irregular | 472 | 5.87d | **78.8%** | 20.55d | 70.6% | 12.90d | **0.000% (0 / 2,807)** |
| — Perimenopause | 473 | 6.33d | **79.1%** | 21.01d | 68.1% | 13.31d | **0.000% (0 / 2,590)** |
| **BBT-augmented (35% logs)** | 1,891 | 3.98d | **80.1%** | 13.43d | **83.0%** | 8.60d | **0.000% (0 / 11,172)** |

Stratified by completed valid cycle count `n` (`tools/run_backtest.mjs`, `seed = 202604`, `50` subjects/profile × `14` cycles):

| `n` Bucket | All Profiles N | All Period Cov | Eligible Regular N | Eligible Regular Period Cov | Eligible Regular Mean Width | Eligible Regular Ov Cov |
|---|---:|---:|---:|---:|---:|---:|
| `2` | 195 | 82.6% | 50 | **86.0%** (above 85%) | 10.04d | 82.0% |
| `3` | 193 | 78.2% | 48 | **85.4%** (above 85%) | 9.60d | 89.1% |
| `4` (`4–5`) | 382 | 80.9% | 87 | **89.7%** (above 85%) | 9.17d | 85.9% |
| `6` (`6–7`) | 371 | 79.8% | 82 | **80.5%** | 7.84d | 84.6% |
| `8` (`8–11`) | 683 | 79.8% | 154 | 74.0% | 8.05d | 84.9% |
| `12+` | 91 | 79.1% | 29 | 72.4% | 8.55d | 75.9% |

At larger sample size (`seed = 202604`, `200` regular subjects × `16` cycles, exact/unshifted): `n=2` **87.4%** (N=198), `n=3` 84.8% (N=191), `n=4` 84.7% (N=183), `n=5` **91.7%** (N=181), `n=6` **76.0%** (N=171), `n=7` **75.4%** (N=171), `n=8` **76.7%** (N=159), `n=9` **80.0%** (N=160), `n=10` **78.9%** (N=152), `n=11` **80.8%** (N=151), `n=12+` **79.0%** (N=329). Because the shifted log-normal interval over-covers at `n = 2–5` (85–92%) while `n >= 6` (weighted empirical quantiles) stabilizes inside 75–85%, the calibration gate is raised to `n >= 6`. See [validation-report.md](validation-report.md) for non-circular independent generator results.

*Note on Irregular / Perimenopause Ovulation Coverage:* Period coverage stays near nominal (`~79%`) across all profiles. Ovulation coverage in high-variance profiles (`~68–71%`) is constrained by the safety invariant `ovulationRange.end < nextPeriodRange.start` (since the 90th-percentile ovulation tail mathematically overlaps the 10th-percentile earliest next period bound when follicular spread is large). Consequently, `isCalibratedProbability` remains `false` for irregular cycles.

---

## 7. Output Presentation & Derived Prediction Errors (Stage 8)

- **Calibration-Gated Interval Labels (`formatIntervalCalibration`):** Home, Status, and Status Photo headings display explicit simulation-based percentage coverage (`80% est. (sim-based)` / `تخمین ~۸۰٪ (شبیه‌سازی)`) **only** when `confidenceFactors.isCalibratedProbability === true` (`n >= 6` exact, regular, unshifted, unsuppressed). All uncalibrated/irregular/cold-start/flagged predictions display `Estimate` / `تخمین` with no percentage claim.
- **4-Level Daily Fertility Display & Visual Ring (`buildStatusSummaryModel`, `ring_image.js`):** Daily status surfaces `'low' | 'medium' | 'high' | 'uncertain'` alongside its 1-sentence explanation (`assessDailyFertility`). Ring Today halo hues distinguish fertility levels (`high` magenta-pink, `medium` warm amber, `uncertain` lavender, `low` cool periwinkle) without misleading green safe-day colors.
- **Derived Prediction Error History (`users.pred_error_diffs`):** On each newly logged non-approximate, non-gap period (`logPeriodStart`), Orbit stores only `|predictedNextPeriodPoint - actualStartDate|` (non-negative integer days, capped at max `6` integers) in `users.pred_error_diffs` — never storing extra historical prediction dates. UI cards display up to the last 3 values (e.g., `1, 2, 0d diff` / `۱، ۲، ۰ روز اختلاف`). Deleted with the `users` record on `deleteUserData()`.

---

## 8. Calendar Arithmetic & Timezones

- All cycle date math uses strict UTC midnight (`Date.UTC`) with calendar validation (rejecting impossible dates such as `2025-02-29` while honoring leap years such as `2024-02-29`), isolating cycle-day math from DST hour transitions.
- User local "today" and reminder wall-clock times use `Intl.DateTimeFormat` with the user's IANA timezone (`tz`).
