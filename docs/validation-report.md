# OrbitCycleBot Accuracy Overhaul — Independent Validation Report

Branch: `audit/accuracy-overhaul-review` (branched from `main` at `210d164`).
Test suite baseline & final status: **159 / 159 passing** (`npm test`) `[ran]`.
All claims below are tagged **`[ran]`** (executed directly in this session and output inspected) or **`[read]`** (code inspection only).

> **Executive Summary:** All three confirmed defects (**A1**, **A2**, **A3**) and doubts **B1–B4** were fixed or reproduced and covered by automated tests. Independent non-circular backtesting (**20,400 predictions × 2 modes**, 6 cohorts, fixed seed `90012026`) revealed **two critical accuracy findings** that contradict earlier circular claims: (1) BBT-augmented period interval coverage drops to **73.04%** overall (68.46–72.89% for `n >= 6`, well below the nominal 80%) when luteal variance exceeds `N(13, 1.5)`, and (2) calendar-only early-cycle `low` misclassified **2 of 127,050 fertile days** (`0.002%` overall; **0.25%** of `low` days in `gamma_uniform_luteal`). Confirmed Sensiplan post-ovulatory `low` had **0 / 4,869** pre-ovulatory errors. Mutation testing caught a gap in the initial property test suite (removed `LH positive` guard was masked by `predictCycle` shifting `fertileRange`); a direct `assessDailyFertility` test was added and all 3 mutations are now caught.

---

## 1. Findings Table

| ID | Severity | File:Line | Evidence | Summary | Status |
|---|---|---|---|---|---|
| **A1** | Blocker | `tgcloud/lib/cycle.js:261,1235` `tgcloud/lib/cycle_ring.js:145` `tgcloud/lib/ui.js:1060,1069` | `[ran]` | Calibration gate raised from `n >= 2` to `n >= 6` exact, regular, unshifted, unsuppressed cycles. Circular simulator over-covered at `n = 2–5` (**86.0%–91.7%**). Labels updated to explicit simulation-based estimate (`80% est. (sim-based)` / `تخمین ~۸۰٪ (شبیه‌سازی)`). Non-circular backtest shows `n >= 6` is still under-covering in some cohorts (**74.44%** at `n = 8–11` cal-only; **73.04%** overall BBT-augmented). | **fixed** (gate raised + label updated) / **needs decision** (keep `n >= 6` sim label vs permanently `false`) |
| **A2** | Blocker | `tgcloud/lib/sympto_adapter.js:285-305` `tgcloud/lib/cycle.js:882-905,1375-1415` | `[ran]` | `postOvulatory` had no upper bound, allowing future dates in the next cycle to return `low`. Fixed in both `assessDailyFertility` (rejects `< lastStart` with `before_current_cycle` and `>= nextPeriodRange.start` with `date_beyond_cycle`, returning `uncertain`) and `evaluateSymptoThermalForUser` (bounds `postOvulatory` by `maxCycleEndDate`, falling back to `FHM + 18d`). Tested at `+0, +1, +14, +40` days past `nextPeriodRange.start`. | **fixed** |
| **A3** | Major | `tgcloud/lib/cycle.js:1054-1080` | `[ran]` | Calendar-only early-cycle `low` previously required only `n >= 3`. Raised to `n >= 6` valid exact cycles while preserving the existing `n >= 3` rule for Sensiplan-confirmed post-ovulatory `low`. Boundary tests added for `n = 2, 3, 5, 6`. | **fixed** |
| **B1** | Minor | `tgcloud/lib/cycle_length.js:10-39` `tgcloud/lib/cycle.js:1172-1179` | `[ran]` | `getCycleLengthStats` has NO 10–90 outlier filter and NO cycle weighting; `[9, 13, 14]` keeps `9` in `k=3`, `median=13`, `mean=12`, and `pooledVar=4.15`. Fixed minor rounding inconsistency in `cycle.js` where `sampleVar` previously subtracted 2dp-rounded `lStats.mean` instead of the unrounded mean. | **fixed** |
| **B2** | Info | `tgcloud/lib/sympto/temperature.js:36` `tgcloud/lib/sympto_adapter.js:388` `tgcloud/lib/cycle.js:1388` | `[ran]` | Confirmed `firstHighMeasurementDay` is the first high day (`temp > ltl`), and both `extractPersonalLutealLengths` (`nextStart - (FHM - 1)`) and `predictCycle` (`confirmedOv = FHM - 1`) share the exact same convention. Zero off-by-one bug. Synthetic test added (FHM=Jan 15 -> ov=Jan 14 -> luteal=14). | **fixed** (regression test added) |
| **B3** | Major | `tests_tgcloud/erasure.test.js:1-250` | `[ran]` | Previous test only spied on mocked `db.delete` and asserted `'predErrorDiffs' in schema.users._columns`. Upgraded to real in-memory SQLite with all migrations `0001..0012` applied, seeding user 42 + bystander user 99 across all 6 tables including `gap_status`, `bbt_temp`, `temp_disturbance`, `lh_result`, `is_breastfeeding`, `pcos_diagnosed`, `pred_error_diffs`; asserts 0 rows remain for user 42, bystander intact, partner view revoked, and export-after-erasure is empty. | **fixed** |
| **B4** | Major | `tgcloud/lib/strings.js:482-494` | `[ran]` | Persian `welcomeBanner` lacked the English privacy note, used colloquial `قاعدگیتون`, and used 7 `U+2800` Braille spaces for centering. Restored full privacy parity, formal Persian register (`چرخه قاعدگی`), and removed `U+2800` padding. | **fixed** |
| **C1-a** | Major | `tgcloud/lib/services.js:834-838,850-898` | `[read]` | `deletePeriod` and `updatePeriod` do NOT re-evaluate `gapStatus` on neighboring periods after edits or deletions. Stale `pending` flags can remain or newly created 1.8–2.2× gaps can go undetected. | **not fixed** |
| **C1-b** | Minor | `tgcloud/lib/sympto_adapter.js:348` | `[ran]` | `extractPersonalLutealLengths` excludes `gapStatus` of `'pending'` and `'unknown'`, but does NOT exclude `'missed_confirmed'` (whereas `computeCycleStats` excludes all three). Reproduced: `missed_confirmed` returned `[15]` instead of `[]`. | **not fixed** |
| **C2-a** | Major | `tgcloud/lib/insights.js:226-231` | `[ran]` | `warning_over_90d_gap` checks `user?.mode === 'contraception'` instead of `isHormonalContraceptionActive(user)`. Reproduced: a user with `mode: 'tracking'` + `contraceptionType: 'combined_pill'` still receives `warning_over_90d_gap`. | **not fixed** |
| **C2-b** | Major | `tgcloud/lib/insights.js:184-224,329-355` | `[ran]` | `warning_prolonged_bleeding`, `warning_short_cycles`, `warning_long_cycles`, and `warning_frequent_spotting` are NOT suppressed during pregnancy, postpartum, lactation, or hormonal contraception. | **not fixed** |
| **C2-c** | Minor | `tgcloud/lib/insights.js:177,193,207,220,245,350` | `[read]` | Persian clinical warning copy uses informal singular `مشورت کنی` instead of formal plural `مشورت کنید` used elsewhere in the UI. No diagnostic claims detected (`[ran]` regex check). | **not fixed** |
| **C2-d** | Info | `tgcloud/lib/ui.js:1806` | `[read]` | `generateCycleInsights` is pull-only (rendered on `/stats` only, never pushed in reminders), so it does not spam push notifications. There is no per-warning dismiss/snooze state (minor UX note). | **not fixed** (design note) |
| **C3-a** | Info | `tgcloud/lib/services.js:48-82` | `[ran]` | `normalizeBbtToCelsius` passed all 28 adversarial cases: Persian/Arabic digits, comma/`٫`, `°F`/`°C`, boundaries (`34.0`, `42.0`, `41.99`, `33.99`, `42.01`, `93.2F`, `93.1F`, `107.6F`, `107.7F`), garbage, empty/null/undefined, 50k-char strings, negatives, multi-dots. Disturbance exclusion before/after confirmed: `beforeShift.detected: true`, `afterShift.detected: false`. | **pass** |
| **C3-b** | Minor | `tgcloud/handlers/message.js:97-110` | `[read]` | Valid commands and menu buttons clear `awaiting_bbt` via `clearFsm(user)` (`command_router.js:49,272`). Unrecognized slash commands (e.g. `/foo`) send `copy.unrecognized` without clearing FSM. | **not fixed** |
| **C4** | Major | `tgcloud/lib/cycle_ring.js:21-48` `tgcloud/lib/ui.js:1185-1245` | `[ran]` | For `predictionsPaused: true`, `formatHomeCard` and `formatStatusCard` suppress `80%`, **but `buildRingModel` does not check `user.predictionsPaused`**, so `buildRingModel` returned `fertilityLevel='medium'`, `isCalibrated=true`, and `formatStatusPhotoCaption` rendered **`NEXT PERIOD (80% est. (sim-based))`**. All other 5 safety states (`hormonal`, `postpartum`, `breastfeeding`, `pcos`, `pregnant`) suppressed calibration `%` and returned `uncertain` with zero safe-day claims. | **not fixed** |
| **C5** | Info | `tgcloud/handlers/callback_query.js:2476` `tgcloud/handlers/message.js:370` `tgcloud/lib/services.js:154-182,409-451` `tgcloud/lib/relay.js:56-62` | `[read]` / `[ran]` | Only 3 logging calls exist in `tgcloud/` + `relay/src/` (two `formatSafeErrorLog`, one `listCustomEmoji` logging only emoji + custom emoji ID). All 5 new sensitive fields (`isBreastfeeding`, `pcosDiagnosed`, `bbtTemp`, `tempDisturbance`, `lhResult`) use `encryptField`/`decryptField` with per-user AAD. `predErrorDiffs` is stored as unencrypted JSON of ≤6 non-negative integers (no dates). Relay schedule items verified `[ran]` to contain only `["kind","fireAtUtc","repeatDaily","expiresAt"]`. | **pass** |
| **C6-a** | Major | `migrations/sql/0010_personal_luteal_nullable.sql` | `[ran]` | Migration 0010 rebuilt the `users` table without a transaction (`BEGIN`/`COMMIT`). Wrapped in `BEGIN; ... COMMIT;`. Seeded test (`14, 12, NULL`) preserved row count (`3 -> 3`), converted `14 -> NULL`, kept `12 -> 12` and `NULL -> NULL`, lost 0 columns and 0 indexes. | **fixed** |
| **C6-b** | Minor | `tgcloud/schema.js:62,85` `migrations/sql/` | `[ran]` | `idx_periods_user_id` and `idx_daily_logs_user_id` are declared in `tgcloud/schema.js` but are NOT created by `migrations/sql/0001..0012` on a fresh SQLite DB. | **not fixed** |
| **D-1** | Blocker / Major | `tgcloud/lib/cycle.js:1054-1080` | `[ran]` | Non-circular independent backtest found **2 fertile days misclassified as `low`** (`gamma_uniform_luteal`, `n = 8–11`), out of 127,050 fertile days evaluated (**0.25%** of `low` days in that cohort cal-only; **0.15%** BBT-augmented). Contradicts `docs/cycle-math.md`'s 0.000% claim from the circular generator. | **needs decision** |
| **D-2** | Major | `tgcloud/lib/cycle.js:1180-1185,1390-1400` | `[ran]` | On the independent non-circular generator, `bbtAugmented` period coverage dropped to **73.04%** overall (**68.46%** at `n = 8–11`, **69.95%** at `n = 6–7`, **72.89%** at `n = 12+`), worse than `calendarOnly` (**79.78%** overall, MAE **3.03d** vs **3.37d**). When true luteal variance exceeds `DEFAULT_LUTEAL_VARIANCE = 2.25` (uniform 10–16 / bimodal 11,15), the post-ovulatory window `±max(2, round(1.28 * sqrt(pooledVar)))` is too narrow. | **needs decision** |
| **D-3** | Info | `tests_tgcloud/property_invariants.test.js` | `[ran]` | Mutation checks: `M1` (remove PCOS guard) caught immediately; `M2` (remove `n < 3` guard) caught immediately; `M3` (disable `signals.recentPositiveLh` guard) **initially NOT caught** because `predictCycle` also shifted `fertileRange` to cover the LH day. Added direct `assessDailyFertility(calOnlyPred, ...)` test; all 3 mutations now fail (`exit=1`, `caught=true`). | **fixed** |

---

## 2. Part D — Independent Non-Circular Backtest Results

Reproduce exactly:
```bash
node tools/independent_backtest.mjs 90012026 cal
node tools/independent_backtest.mjs 90012026 bbt
```
Parameters: `xorshift32` PRNG (distinct from `mulberry32`), fixed seed **`90012026`**, **200 subjects × 20 cycles × 6 cohorts** (**20,400 predictions** per mode, nominal coverage **80%**). BBT mode simulates **10–40% missing BBT days per subject** and **8% fever-disturbed spikes** (`tempDisturbance: 'fever'`).

### 2.1 Calendar-Only — By Cohort (`[ran]`)

| Cohort | Predictions | Period MAE | Period Cov | Period Width | Ov Cov | Ov Width | Fertile Days | Low on Fertile | Low Days | % of Low Fertile | Post-Conf Low Before Ov |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| **Overall** | 20,400 | 3.03d | **79.78%** | 9.99d | 92.68% | 9.47d | 127,050 | **2 (0.002%)** | 21,523 | 0.009% | 0 / 0 |
| `gamma_uniform_luteal` | 3,400 | 3.75d | 76.03% | 11.75d | 79.56% | 10.81d | 21,917 | **2 (0.009%)** | 794 | **0.252%** | 0 / 0 |
| `normal_bimodal_luteal` | 3,400 | 2.52d | 80.56% | 8.50d | 98.23% | 8.22d | 21,777 | 0 (0%) | 3,774 | 0% | 0 / 0 |
| `autocorrelated_ar1` | 3,400 | 2.14d | 82.56% | 7.71d | 97.76% | 7.44d | 21,896 | 0 (0%) | 3,793 | 0% | 0 / 0 |
| `slow_drift` | 3,400 | 2.71d | 79.03% | 8.73d | 95.05% | 8.42d | 21,924 | 0 (0%) | 6,397 | 0% | 0 / 0 |
| `sudden_shift` | 3,400 | 3.41d | 79.29% | 10.61d | 87.70% | 9.84d | 21,686 | 0 (0%) | 3,167 | 0% | 0 / 0 |
| `perimenopause_widening` | 3,400 | 3.67d | 81.21% | 12.66d | 98.94% | 12.67d | 17,850 | 0 (0%) | 3,598 | 0% | 0 / 0 |

### 2.2 Calendar-Only — Stratified by `n` (`[ran]`)

| `n` Bucket | Predictions | Period MAE | Period Cov | Period Width | Ov Cov | Ov Width | Low on Fertile | Low Days | % of Low Fertile |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| `2` | 1,198 | 2.94d | **88.23%** | 11.31d | 94.32% | 9.51d | 0 | 0 | 0% |
| `3` | 1,201 | 2.92d | **85.35%** | 10.82d | 93.63% | 9.27d | 0 | 0 | 0% |
| `4-5` | 2,400 | 2.83d | **86.50%** | 10.54d | 94.12% | 9.01d | 0 | 0 | 0% |
| `6-7` | 2,399 | 2.91d | 75.20% | 8.90d | 92.89% | 8.78d | 0 | 4,315 | 0% |
| `8-11` | 4,801 | 3.35d | **74.44%** | 9.60d | 87.73% | 9.37d | **2** | 7,124 | 0.028% |
| `12+` | 8,399 | 2.98d | 80.24% | 10.07d | 94.70% | 9.87d | 0 | 10,084 | 0% |

### 2.3 BBT-Augmented (10–40% missing, 8% disturbed) — By Cohort (`[ran]`)

| Cohort | Predictions | Period MAE | Period Cov | Period Width | Ov Cov | Ov Width | Fertile Days | Low on Fertile | Low Days | % of Low Fertile | Post-Conf Low Before Ov |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| **Overall** | 20,400 | 3.37d | **73.04%** | 9.38d | 80.58% | 8.33d | 127,050 | **2 (0.002%)** | 25,773 | 0.008% | **0 / 4,869** |
| `gamma_uniform_luteal` | 3,400 | 3.86d | **71.26%** | 10.96d | 72.63% | 9.59d | 21,917 | **2 (0.009%)** | 1,325 | **0.151%** | 0 / 545 |
| `normal_bimodal_luteal` | 3,400 | 2.79d | **74.59%** | 8.14d | 86.02% | 7.43d | 21,777 | 0 (0%) | 4,632 | 0% | 0 / 932 |
| `autocorrelated_ar1` | 3,400 | 2.43d | 76.41% | 7.43d | 84.69% | 6.71d | 21,896 | 0 (0%) | 4,900 | 0% | 0 / 1,163 |
| `slow_drift` | 3,400 | 3.27d | **70.85%** | 8.24d | 78.70% | 7.34d | 21,924 | 0 (0%) | 7,093 | 0% | 0 / 935 |
| `sudden_shift` | 3,400 | 4.00d | **69.82%** | 9.62d | 74.18% | 8.22d | 21,686 | 0 (0%) | 3,593 | 0% | 0 / 601 |
| `perimenopause_widening` | 3,400 | 3.88d | 75.32% | 11.91d | 88.75% | 11.22d | 17,850 | 0 (0%) | 4,230 | 0% | 0 / 693 |

### 2.4 BBT-Augmented — Stratified by `n` (`[ran]`)

| `n` Bucket | Predictions | Period MAE | Period Cov | Period Width | Ov Cov | Ov Width | Low on Fertile | Low Days | Post-Conf Low Before Ov |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| `2` | 1,198 | 3.19d | 80.63% | 10.45d | 83.78% | 8.47d | 0 | 0 | 0 / 0 |
| `3` | 1,201 | 3.15d | 78.43% | 10.10d | 84.64% | 8.34d | 0 | 326 | 0 / 326 |
| `4-5` | 2,400 | 3.06d | 79.37% | 9.85d | 83.73% | 8.05d | 0 | 719 | 0 / 719 |
| `6-7` | 2,399 | 3.15d | **69.95%** | 8.47d | 81.36% | 7.92d | 0 | 4,978 | 0 / 730 |
| `8-11` | 4,801 | 3.65d | **68.46%** | 9.01d | 76.88% | 8.24d | **2** | 7,978 | 0 / 1,083 |
| `12+` | 8,399 | 3.42d | **72.89%** | 9.47d | 80.54% | 8.55d | 0 | 11,772 | 0 / 2,011 |

---

## 3. What Could NOT Be Verified (and Why)

1. **Real human clinical calibration & coverage** — No real de-identified human cycle dataset (e.g., Apple Women's Health / Natural Cycles / Clue research cohort) exists in the repo. Both simulators are synthetic.
2. **Live TGCloud deployment behavior & encryption key availability** — No live `npx tgcloud run` calls or production DB reads were performed (outside local sandbox scope; `docs/platform-verification.md` previously noted no native secret store in `app9275228334`).
3. **Live Telegram client rendering of HTML / RTL / custom emoji / ring PNGs** — Cannot visually inspect iOS, Android, Desktop, and Web clients from CLI.
4. **Live Cloudflare Worker D1 relay behavior & cancellation under real network partitions** — Relay tests ran locally against mock D1/fetch only.
5. **End-to-end Telegram Bot API interactive gap-prompt loop over live webhooks** — Verified at pure function and unit level (`detectSuspiciousGaps`, `computeCycleStats`, `extractPersonalLutealLengths`, `resolvePeriodGap` read), not driven interactively through live Bot API callbacks.

---

## 4. Docs vs. Code / Data Discrepancies

1. **`docs/cycle-math.md:29`** still says `n < 3` prevents `'low'` for calendar-only assessments — outdated after **A3** raised calendar-only `low` to `n >= 6`.
2. **`docs/cycle-math.md:67`** states personal luteal observations accept **`8..19d`**, while `tgcloud/lib/sympto_adapter.js:390` filters **`8 <= lutealLen <= 18`**.
3. **`docs/cycle-math.md:81-93` (pre-A1)** claimed calibrated `80%` intervals starting at `n >= 2` and `0.000%` low-on-fertile-day rate; the circular simulator itself over-covered at `n = 2–5` (**86–92%**), and the non-circular validator showed **73.04%** BBT-augmented period coverage and **2 / 127,050** fertile days marked `low`.
4. **`docs/cycle-math.md:74`** says `pending`, `unknown`, and `missed_confirmed` are excluded from statistics; true for `computeCycleStats`, **false for `extractPersonalLutealLengths`**, which still includes `missed_confirmed`.
5. **`tgcloud/schema.js:62,85`** declares `idx_periods_user_id` and `idx_daily_logs_user_id`, which are absent from `migrations/sql/0001..0012`.

---

## 5. Open Decisions Needed From You

1. **Disable `isCalibratedProbability` permanently until real human data exists?**
   Given **73.04%** BBT-augmented coverage and **74.44%** calendar-only `n = 8–11` coverage on the independent generator (even after raising the gate to `n >= 6`), should `isCalibratedProbability` be set permanently `false` (showing `"Estimate"` / `"تخمین"` everywhere) until validated on real clinical data?
2. **Disable or further tighten calendar-only early-cycle `low`?**
   The independent `gamma_uniform_luteal` cohort produced **2 fertile days classified `low`** (`0.25%` of `low` days) even with `n >= 6` exact cycles. Options: (a) remove calendar-only `low` altogether (require confirmed Sensiplan post-ovulatory for `low`), or (b) tighten `safeEarlyDays` / require `minObserved >= 26` and `n >= 12`.
3. **Fix BBT-augmented luteal variance shrinkage?**
   Why did `bbtAugmented` have worse coverage (73.04%) than `calendarOnly` (79.78%)? Personal luteal variance shrinks toward `DEFAULT_LUTEAL_VARIANCE = 2.25` with `nu0 = 3` and uses `1.28 * sqrt(pooledVar)` (normal quantile, thin tails for uniform/bimodal luteals). Should we increase the prior variance / use wider quantiles (e.g., `±max(3, round(1.5 * sqrt(pooledVar)))`)?
4. **Fix Part C findings (`C1-a`, `C1-b`, `C2-a`, `C2-b`, `C2-c`, `C3-b`, `C4`, `C6-b`) in follow-up commits?**
   Highest-priority fixes among them: **`C4`** (`buildRingModel` / `formatStatusPhotoCaption` ignoring `predictionsPaused`), **`C2-a`** (`insights.js` missing `isHormonalContraceptionActive`), and **`C1-a`** (`deletePeriod` / `updatePeriod` not re-evaluating `gapStatus`).
5. **Should `C2-b` suppress prolonged bleeding and frequent spotting warnings during pregnancy/postpartum/lactation/hormonal contraception?**
   Clinically, heavy/prolonged bleeding or spotting *during pregnancy* is a red flag that should NOT be silently suppressed, whereas spotting on hormonal contraception or postpartum lochia can be expected. Please specify desired suppression rules per warning type.
