// tgcloud/lib/sympto/cervix.js — Sensiplan cervix peak & shift detection (ported from sympto).

export default function getCervixShift(cycleDays, tempEvalEndIndex) {
  const notDetected = { detected: false };
  const cervixDays = cycleDays
    .filter((day) => day.cervix)
    .filter(
      (day) =>
        typeof day.cervix.opening === 'number' &&
        typeof day.cervix.firmness === 'number',
    );

  for (let i = 0; i < cervixDays.length; i++) {
    const day = cervixDays[i];
    if (isClosedAndHard(day.cervix)) continue;

    // The three following days must be with closed and hard cervix
    const threeFollowingDays = cervixDays.slice(i + 1, i + 4);
    if (threeFollowingDays.length < 3) continue;

    const fertileCervixOccursIn3FollowingDays = threeFollowingDays.some(
      (d) => !isClosedAndHard(d.cervix),
    );
    if (fertileCervixOccursIn3FollowingDays) continue;

    const cycleDayIndex = cycleDays.indexOf(day);

    // No fertile cervix value may occur until temperature evaluation has completed
    const relevantDays = cycleDays
      .slice(cycleDayIndex + 1, tempEvalEndIndex + 1)
      .filter((d) => d.cervix);

    const onlyClosedAndHardUntilEndOfTempEval = relevantDays.every((d) =>
      isClosedAndHard(d.cervix),
    );

    if (onlyClosedAndHardUntilEndOfTempEval) {
      return {
        detected: true,
        cervixPeakBeforeShift: day,
        evaluationCompleteDay: threeFollowingDays[threeFollowingDays.length - 1],
      };
    }
  }

  return notDetected;
}

function isClosedAndHard(cervixDay) {
  return cervixDay.opening === 0 && cervixDay.firmness === 0;
}
