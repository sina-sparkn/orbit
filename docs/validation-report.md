# OrbitCycleBot Accuracy Overhaul — Final Independent Validation Report

Branch: `audit/accuracy-overhaul-review` (branched from `main` at `210d164`).
Final test suite status: **166 / 166 passing** (`npm test`) `[ran]`.
All claims below are tagged **`[ran]`** (executed in this session with output inspected) or **`[read]`** (code inspection only).

> **Executive Summary:** All three confirmed defects (**A1–A3**), all four doubts (**B1–B4**), all Persian informal register drifts, and all 10 follow-up engineering decisions (**Items 1–10**) are implemented on separate commits and passing `npm test` (`166 / 166`) `[ran]`. Calibration is **disabled** (`CALIBRATION_ENABLED = false`), calendar-only early-cycle `low` is **removed** (`low` is reserved exclusively for Sensiplan-confirmed post-ovulatory days), and across **647,640 fertile days** evaluated on **3 independent generators**, **0 fertile days** were classified as `low` and **0 / 7,112** post-confirmation `low` days preceded true ovulation `[ran]`. Several period-interval strata remain outside the strict 77–83% band on the independent & untouched 3rd generators (listed transparently in Section 3.4).

---

## 1. Before / After Table — All Findings & Decisions

| ID | Severity | File:Line | Evidence | Before | After | Status |
|---|---|---|---|---|---|---|
| **A1 / #1** | Blocker | `tgcloud/lib/cycle.js:262,1268,1425` | `[ran]` | `isCalibratedProbability` turned `true` at `n >= 2` from circular sim; UI showed `80% est. interval`; `sympto_confirmed` set `confidence = 'high'`. | `CALIBRATION_ENABLED = false` gates `isCalibratedProbability` permanently `false`. UI always shows `Estimate` / `تخمین` (zero `%`). `sympto_confirmed` caps `confidence` at `'medium'`. Dormant formatter path tested directly. | **fixed** |
| **A2** | Blocker | `tgcloud/lib/sympto_adapter.js:285-305` `tgcloud/lib/cycle.js:900-922,1405` | `[ran]` | `postOvulatory` had no upper bound; future dates in the next cycle returned `low`. | `assessDailyFertility` rejects `< lastStart` (`before_current_cycle`) and `>= nextPeriodRange.start` (`date_beyond_cycle`) as `uncertain`. `evaluateSymptoThermalForUser` bounds `postOvulatory` by `maxCycleEndDate` (fallback `FHM + 18d`). Tested at `+0, +1, +14, +40`. | **fixed** |
| **A3 / #2** | Major | `tgcloud/lib/cycle.js:1055-1085` `tgcloud/lib/i18n.js:233,284` | `[ran]` | Calendar-only days `1..min(4, minLen-22)` returned `low` at `n >= 3` (then `n >= 6`); 2nd-gen `gamma_uniform_luteal` misclassified **2 / 127,050** fertile days as `low`. | Removed `early_cycle_regular` `low` completely. Calendar-only early days return `uncertain` (`calendar_only_early`). `low` is strictly reserved for `sympto_post_ovulatory`. Updated `menstrual.fertility` labels in EN/FA. **0 / 647,640** fertile days marked `low` across all generators. | **fixed** |
| **#3a** | Major | `tgcloud/lib/cycle.js:435-445` | `[ran]` | Weighted empirical quantiles at `n >= 6` under-covered (`n = 6–7`: 75.20%, `n = 8–11`: 74.44%). | Added finite-sample inflation `sqrt((n + 1) / (n - 1))` around `pointDays` for empirical quantiles. 2nd-gen cal `n = 6–7` → **79.66%**, `n = 8–11` → **77.23%**, `n = 12+` → **81.96%**. | **fixed** (some non-empirical & drift strata still outside 77–83%) |
| **#3b** | Major | `tgcloud/lib/cycle.js:260,270,1180,1414` | `[ran]` | Measured luteal shrunk toward `2.25` variance and used `1.28 * sqrt(pooledVar)` (±2d floor); 2nd-gen BBT coverage fell to **73.04%**. | Added `MEASURED_LUTEAL_PRIOR_VAR = 4.0`, two-sided 80% Student-t quantile (`df = max(1, k - 1)`, prior `df = 3`), and `±3d` floor. 2nd-gen BBT overall → **77.32%**, 3rd-gen BBT (untuned) → **78.28%**. | **fixed** (see failing strata in §3.4) |
| **B1** | Minor | `tgcloud/lib/cycle_length.js:10-39` `tgcloud/lib/cycle.js:1172` | `[ran]` | Doubt whether `getCycleLengthStats` dropped luteal values `8–9`; minor 2dp rounding in `sampleVar`. | Confirmed no 10–90 filter or weighting; `[9, 13, 14]` keeps `9` in `k=3`, `median=13`, `mean=12`, `pooledVar=5.2` (with prior `4.0`). `sampleVar` now uses unrounded mean. | **fixed** |
| **B2** | Info | `tgcloud/lib/sympto/temperature.js:36` `tgcloud/lib/sympto_adapter.js:388` `tgcloud/lib/cycle.js:1388` | `[ran]` | Doubt whether `confirmedOv` and `extractPersonalLutealLengths` differed by 1 day. | Both use `FHM - 1`. Zero off-by-one bug. Synthetic cycle regression test confirms exact match. | **fixed** (test added) |
| **B3** | Major | `tests_tgcloud/erasure.test.js` | `[ran]` | Only spied on mocked `db.delete` and checked column existence. | Upgraded to real in-memory SQLite (`0001..0013`), seeds user 42 + bystander 99 across all 6 tables incl. `gap_status`, `bbt_temp`, `temp_disturbance`, `lh_result`, `is_breastfeeding`, `pcos_diagnosed`, `pred_error_diffs`; asserts 0 rows remain, bystander intact, partner revoked, export-after-erasure empty. | **fixed** |
| **B4 / Register** | Major | `tgcloud/lib/strings.js:482-494` + 10 other `tgcloud/` files | `[ran]` | Initial B4 commit mistakenly switched Persian welcome to formal register (`قاعدگی` / `خوش آمدید`). User corrected: **all Persian copy must be informal**. | Reverted welcome to informal (`خوش اومدی`, `قاعدگیتون`), kept English privacy-note parity & removed `U+2800` hack. Standardized informal register across 109 lines in 12 files. Added automated guard test in `tests_tgcloud/strings.test.js`. | **fixed** |
| **C4 / C2-a / #4** | Major | `tgcloud/lib/cycle.js:55-92` `cycle_ring.js` `ui.js` `insights.js` `reminders.js` | `[ran]` | `buildRingModel` & `formatStatusPhotoCaption` leaked `80%` / `medium` when `predictionsPaused: true`. `insights.js` missed `mode:'tracking' + contraceptionType:'combined_pill'`. | Added pure `getPredictionSuppression(user)` & `isPredictionSuppressed(user)` shared across ring, Home, Status, Status Photo Caption, `insights.js`, and `reminders.js`. Tested across paused, pregnant, postpartum, breastfeeding, hormonal (both modes). | **fixed** |
| **C2-b / #5** | Major | `tgcloud/lib/insights.js:184-260,340-390` | `[ran]` | Bleeding/spotting/short/long warnings fired unfiltered during pregnancy, postpartum, lactation, hormonal contraception. | `<21/>35/>90d` suppressed in pregnancy, 6wk postpartum (`<=42d` from `postpartumDate`), lactation, hormonal contraception. Prolonged bleeding suppressed postpartum/lactation; spotting suppressed postpartum/lactation/hormonal. Both emit non-diagnostic provider alert (`clinicianReview: true`) in pregnancy. | **fixed** |
| **C1-a / #6** | Major | `tgcloud/lib/services.js:834-955` | `[ran]` | `logPeriodStart`/`addHistoricalPeriod`/`updatePeriod`/`deletePeriod` didn't recompute neighbor `gapStatus` (and `decodePeriodRow` returned mutable refs when unencrypted). | Added `recomputeGapStatusesForUser(userId, prevSnapshot)` preserving user answers **only** when the same two boundary periods still form the gap; otherwise resets & re-detects. Tested edit, delete, insert-between. | **fixed** |
| **C1-b / #7** | Minor | `tgcloud/lib/sympto_adapter.js:362` | `[ran]` | `extractPersonalLutealLengths` skipped `pending`/`unknown` but not `missed_confirmed`. | Added `next.gapStatus === 'missed_confirmed'` exclusion, matching `computeCycleStats`. Regression test added. | **fixed** |
| **C3-b / #8** | Minor | `tgcloud/handlers/message.js:102-110` | `[ran]` | Unrecognized slash commands left `awaiting_bbt` active. | Clears FSM state when `getFsm(user).state` is active before sending `copy.unrecognized`. Tested. | **fixed** |
| **C6-a** | Major | `migrations/sql/0010_personal_luteal_nullable.sql` | `[ran]` | Rebuilt `users` table without a transaction. | Wrapped in `BEGIN; ... COMMIT;`. Verified row counts (`3 -> 3`), `14 -> NULL`, `12 -> 12`, `NULL -> NULL`, 0 lost columns/indexes. | **fixed** |
| **C6-b / #9** | Minor | `migrations/sql/0013_missing_user_id_indexes.sql` | `[ran]` | `idx_periods_user_id` & `idx_daily_logs_user_id` in `schema.js` were absent from `migrations/sql/0001..0012`. | Added migration `0013` with `CREATE INDEX IF NOT EXISTS`. Verified on fresh & seeded SQLite DBs (including double-apply idempotency). | **fixed** |
| **#10** | Minor | `docs/cycle-math.md` | `[read]`/`[ran]` | Lines 29 (`n < 3`), 67 (`8..19d`), 74 (`missed_confirmed`), and 81–93 (circular `80%` calibration claim) contradicted code & independent data. | Updated all four sections to match code (`8..18d`, no calendar-only `low`, `CALIBRATION_ENABLED = false`, `MEASURED_LUTEAL_PRIOR_VAR = 4.0`, Student-t, empirical inflation, non-circular results). | **fixed** |
| **D-3** | Info | `tests_tgcloud/property_invariants.test.js` | `[ran]` | Mutation `M3` (remove `recentPositiveLh` guard) was initially uncaught because `predictCycle` also shifted `fertileRange`. | Added direct `assessDailyFertility(calOnlyPred, ...)` test for LH surge. All 3 mutations (`M1` PCOS, `M2` `n < 3`, `M3` LH positive) now fail (`caught=true`). | **fixed** |

---

## 2. Persian Informal Register Audit (`fa`) — Separate Finding

**Rule:** All user-facing Persian (`fa`) copy must use warm, natural **informal/colloquial** register (e.g., `قاعدگیتون`, `خوش اومدی`, `مشورت کنی`, `بزن`, `داری`, `می‌تونی`), never stiff formal verb endings (`کنید`, `بفرمایید`, `می‌توانید`, `لطفاً`, `دارید`, `می‌کنید`, etc.). Commit: `33c770e` `[ran]`.

- **Automated guard:** `tests_tgcloud/strings.test.js` (`Strings — Persian (fa) copy maintains informal register`) scans all evaluated `COPY.fa` entries AND every `.js` file under `tgcloud/` against the formal verb pattern with an explicit `ALLOW_LIST` (currently empty). **0 remaining formal hits `[ran]`.**
- **False-positive protection verified:** `"شدید"` (severe flow/pain) and `"ندارد"` (none) preserved untouched in `i18n.js`, `insights.js`, and `keyboards.js`.
- **Changed files & keys/lines (109 lines converted, plus `welcomeBanner`):**
  - `tgcloud/lib/strings.js` (`COPY.fa`): `welcomeBanner` (reverted to informal `خوش اومدی` / `قاعدگیتون` + English privacy parity + no `U+2800`), `partnerCodePrompt` (499), `partnerCodeInvalid` (504), `partnerCodeSelf` (507), `clueGoalsPrompt` (511, 513, 514), `clueTrackPrompt` (529), `clueBleedPrompt` (537, 538), `clueBcPrompt` (545), `clueTzPrompt` (553), `consentDeclined` (583), `onboardingResume` (586), `timezoneSelectCity` (601), `timezoneTypePrompt` (608), `timezoneInvalidCity` (613), `periodPrompt` (626), `futureDateError` (639), `cycleLengthOtherPrompt` (653), `cycleLengthInvalid` (658), `remindersPrompt` (664), `notTracking` (672), `privacyPolicy` (686), `deleteDone` (702), `errorGeneric` (724), `pickActionPrompt` (730), `locationDropped` (736), `unrecognized` (739), `needConsent` (742), `notePrompt` (747), `dueDatePrompt` (753), `dueDateInvalid` (758), `postpartumPrompt` (764), `postpartumInvalid` (769), `bbtPrompt` (774, 775), `bbtInvalid` (777), `lhPrompt` (787).
  - `tgcloud/lib/insights.js`: line 372 (`ثبت می‌کنی`). All warnings keep calm, non-diagnostic `با پزشک مشورت کنی` / `تماس بگیری` tone.
  - `tgcloud/lib/i18n.js`: lines 278, 285, 306, 320, 322 (`PHASE_INFO_COPY.fa`); Item 2 also updated `menstrual.fertility` to `نامطمئن (فقط تقویمی)`.
  - `tgcloud/lib/ui.js`: lines 387, 412, 424, 691, 724, 788, 925, 958, 972, 985, 1405, 1411, 1486, 1714, 1753, 1859, 1888, 2084.
  - `tgcloud/lib/cycle.js`: lines 898, 996, 1008, 1015 (Persian fertility explanations).
  - `tgcloud/lib/cycle_ring.js`: lines 199, 203.
  - `tgcloud/lib/errors.js`: lines 106, 107.
  - `tgcloud/lib/modes.js`: lines 279, 282, 288, 295, 301.
  - `tgcloud/lib/command_router.js`: lines 70, 379, 395.
  - `tgcloud/handlers/callback_query.js`: lines 185, 479, 492, 542, 558, 608, 689, 719, 1470, 1684, 1748, 1774, 1914, 1984, 2035, 2164, 2204, 2255, 2272, 2314, 2345, 2362, 2404.
  - `tgcloud/handlers/message.js`: line 251.

---

## 3. Backtest Experiments & Independent Validation (`[ran]`)

Reproduce commands:
```bash
node tools/independent_backtest.mjs 90012026 cal
node tools/independent_backtest.mjs 90012026 bbt
node tools/third_backtest.mjs 31415926 cal
node tools/third_backtest.mjs 27182818 cal
node tools/third_backtest.mjs 31415926 bbt
```

### 3.1 Item 3a Hypothesis Test (2nd Generator Calendar-Only, seed `90012026`)

| Variant | Overall Cov | Mean Width | `n=2` | `n=3` | `n=4-5` | `n=6-7` | `n=8-11` | `n=12+` |
|---|---:|---:|---:|---:|---:|---:|---:|---:|
| `current` (`EMPIRICAL_QUANTILE_MIN_N = 6`) | 79.78% | 9.99d | 88.23% | 85.35% | 86.50% | 75.20% | 74.44% | 80.24% |
| `emp12` (`EMPIRICAL_QUANTILE_MIN_N = 12`) | 81.89% | 10.36d | 88.23% | 85.35% | 86.50% | 83.45% | 79.30% | 80.24% |
| **`emp6_finite_infl` (selected)** | **81.67%** | **10.43d** | 88.23% | 85.35% | 86.50% | **79.66%** | **77.23%** | **81.96%** |

Hypothesis **confirmed**: the `n = 6–11` drop came from switching to raw weighted empirical quantiles without finite-sample inflation. `emp6_finite_infl` puts all three empirical buckets (`6-7`, `8-11`, `12+`) inside **77–83%**.

### 3.2 2nd Generator Results — After Items 2 & 3 (`seed 90012026`, 20,400 preds/mode)

| Mode | Overall MAE | Period Cov (Before → After) | Width | Ov Cov | Low on Fertile | Post-Conf Low Before Ov |
|---|---:|---:|---:|---:|---:|---:|
| Calendar-only | 3.03d | 79.78% → **81.67%** | 10.43d | 93.23% | 2 → **0 / 127,050** | 0 / 0 |
| BBT-augmented | 3.37d | 73.04% → **77.32%** | 10.30d | 80.86% | 2 → **0 / 127,050** | **0 / 2,902** |

By cohort (BBT-augmented): `gamma_uniform_luteal` **75.65%**, `normal_bimodal_luteal` **78.82%**, `autocorrelated_ar1` **80.44%**, `slow_drift` **75.24%**, `sudden_shift` **74.00%**, `perimenopause_widening` **79.79%**.
By `n` (BBT-augmented): `n=2` **82.72%**, `n=3` **80.52%**, `n=4-5` **81.96%**, `n=6-7` **76.91%**, `n=8-11` **73.63%**, `n=12+` **77.01%**.

### 3.3 Untouched 3rd Generator (`tools/third_backtest.mjs`, never tuned on)

| Seed & Mode | Overall MAE | Period Cov | Width | Ov Cov | Low on Fertile | Post-Conf Low Before Ov |
|---|---:|---:|---:|---:|---:|---:|
| `31415926` Calendar-only | 2.75d | **81.21%** | 9.71d | 88.46% | **0 / 131,320** | 0 / 0 |
| `27182818` Calendar-only | 2.78d | **81.16%** | 9.80d | 88.20% | **0 / 130,900** | 0 / 0 |
| `31415926` BBT-augmented | 2.97d | **78.28%** | 9.61d | 76.82% | **0 / 131,320** | **0 / 4,210** |

3rd-gen `31415926` Calendar-only by cohort: `weibull_skewed` **80.26%**, `mixture_delayed_ov` **79.21%**, `student_t_heavy_tail` **79.50%**, `step_down_shift` **81.79%**, `seasonal_modulation` **80.91%**, `high_missing_bbt` **85.56%**.
3rd-gen `31415926` Calendar-only by `n`: `n=2` **83.82%**, `n=3` **84.50%**, `n=4-5` **85.26%**, `n=6-7` **79.71%**, `n=8-11` **76.44%**, `n=12+` **82.37%**.
3rd-gen `31415926` BBT-augmented by cohort: `weibull_skewed` **76.91%**, `mixture_delayed_ov` **76.03%**, `student_t_heavy_tail` **77.26%**, `step_down_shift` **78.26%**, `seasonal_modulation` **77.50%**, `high_missing_bbt` **83.74%**.
3rd-gen `31415926` BBT-augmented by `n`: `n=2` **78.82%**, `n=3` **79.08%**, `n=4-5` **80.67%**, `n=6-7` **76.96%**, `n=8-11` **75.04%**, `n=12+` **79.65%**.

### 3.4 Strata Still Failing the 77–83% Target Band (NOT retuned)

- **2nd gen cal (`90012026`):** `n=3` (**85.35%**), `n=4-5` (**86.50%**), `autocorrelated_ar1` (**84.06%**), `perimenopause_widening` (**83.47%**) — all over-covering.
- **2nd gen BBT (`90012026`):** `n=6-7` (**76.91%**), `n=8-11` (**73.63%**), `gamma_uniform_luteal` (**75.65%**), `slow_drift` (**75.24%**), `sudden_shift` (**74.00%**) — under-covering during shifts/drift/wide uniform luteals.
- **3rd gen cal (`31415926`):** `n=3` (**84.50%**), `n=4-5` (**85.26%**), `n=8-11` (**76.44%**), `high_missing_bbt` (**85.56%**).
- **3rd gen cal (`27182818`):** `n=3` (**84.03%**), `n=4-5` (**85.00%**), `high_missing_bbt` (**85.38%**).
- **3rd gen BBT (`31415926`):** `n=6-7` (**76.96%**), `n=8-11` (**75.04%**), `weibull_skewed` (**76.91%**), `mixture_delayed_ov` (**76.03%**), `high_missing_bbt` (**83.74%**).

This directly reinforces keeping **`CALIBRATION_ENABLED = false`** until real human clinical data is available.

---

## 4. What Could NOT Be Verified (and Why)

1. **Real human clinical calibration & coverage** — No real de-identified human cycle dataset exists in the repository; all validation uses synthetic generators.
2. **Live TGCloud deployment & encryption key availability** — No live `npx tgcloud run` calls or production DB reads were performed (`docs/platform-verification.md` previously reported no native secret store in `app9275228334`).
3. **Live Telegram client rendering** — Cannot visually inspect RTL/informal Persian copy, HTML formatting, custom emoji, or ring PNGs on iOS/Android/Desktop/Web from CLI.
4. **Live Cloudflare Worker D1 relay behavior** — Tested against local mock D1/fetch only.
5. **Live Bot API webhook gap-prompt round-trip** — Verified via unit/service tests (`recomputeGapStatusesForUser`, `resolvePeriodGap`, `extractPersonalLutealLengths`), not live Telegram button clicks.
