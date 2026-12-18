---
name: cycle-prediction
description: Use when implementing or testing menstrual cycle math, next-period, ovulation, or fertile-window predictions, confidence labels, or cycle statistics for the Orbit bot.
---

# Cycle prediction

All logic lives in `services/cycle.py` as **pure functions** (no Telegram, no database).

## Principles
1. Never treat 28 days as truth. It is only a cold-start placeholder.
2. Predictions are **ranges plus a confidence label**, never one exact date.
3. Ovulation is counted **backwards from the next period**, because the luteal phase is more stable than the follicular phase.
4. Calendar-based estimates cannot confirm ovulation. Never label any day "safe".

## Real-world reference (verify sources before showing statistics to users)
- Large app dataset: mean cycle about 29.3 days, only about 13% exactly 28 days; follicular phase mean about 16.9 days (SD about 5), luteal about 12.4 days (SD about 2). Source: Bull et al. 2019, npj Digital Medicine.
- Adult normal range 24 to 38 days; period up to about 8 days; variation up to about 7 to 9 days between shortest and longest cycles. Source: FIGO 2018.
- Adolescents in the first years after menarche: 21 to 45 days can be normal (ACOG).
- Fertile window: about 6 days ending on ovulation day (Wilcox et al. 1995, NEJM). Only about 30% of women have it fully inside days 10 to 17 (Wilcox et al. 2000, BMJ).

## Algorithm
1. `cycle_lengths` = differences between consecutive period start dates.
2. Exclude cycles over 90 days from statistics (keep them in history).
3. Use the most recent 6 valid cycles; `n` = how many.
4. Typical length: `n == 0` use 28 (confidence "very low"); `n` of 1 to 2 use the mean ("low"); `n >= 3` use the median ("medium" or "high").
5. Spread: `n >= 3` sample SD; otherwise assume 5 days. Minimum 2 days.
6. `next_period_range` = last start + typical, plus or minus spread. Keep a point estimate internally.
7. `ovulation_estimate` = next period point minus `luteal_days` (default 13, configurable 10 to 16). `ovulation_range` = estimate plus or minus max(2, spread).
8. `fertile_range` = (ovulation range start minus 5 days) to (ovulation range end plus 1 day).
9. If today is past the end of the next-period range, status is "late". Do not imply pregnancy.
10. If SD is above about 7 days, or most cycles fall outside 24 to 38 days, show an irregular-cycles note and suggest talking to a clinician. Do not diagnose.

## Gentle "consider seeing a doctor" cases
No period for 90+ days (not pregnant); cycles consistently under 21 or over 35 to 38 days; periods regularly over 7 to 8 days; very heavy bleeding; severe disruptive pain; a sudden major change from the user's own pattern. Phrase as information, never alarm.

## Edge cases
Pregnancy mode, contraception, breastfeeding, and perimenopause should allow pausing predictions.

## Test fixtures (cycle lengths)
- `regular_28`: 28,28,28,28,28 gives a narrow range and high confidence
- `typical_29`: 27,30,29,31,28,29 gives median 29
- `irregular`: 24,38,29,45,26,33 gives a wide range and an irregularity note
- `one_cycle`: 31 gives low confidence
- `no_history`: placeholder 28, "very low" confidence
- `with_outlier`: 28,29,120,28,30 excludes 120 from stats
- `late_period`: status "late", no pregnancy wording

Property test: ovulation range precedes the next-period range, and the fertile range sits inside the cycle.
