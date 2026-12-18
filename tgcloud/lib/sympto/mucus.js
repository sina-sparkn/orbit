// tgcloud/lib/sympto/mucus.js — Sensiplan cervical mucus peak & shift detection (ported from sympto).

export default function getMucusShift(cycleDays, tempEvalEndIndex) {
  const notDetected = { detected: false };
  const mucusDays = cycleDays.filter((day) => typeof day.mucus === 'number');
  let currentBestQuality = 0;

  for (let i = 0; i < mucusDays.length; i++) {
    const day = mucusDays[i];

    if (day.mucus > currentBestQuality) {
      currentBestQuality = day.mucus;
    }

    // If mucus only changes from dry (0) to nothing (1), it doesn't constitute a shift
    if (currentBestQuality < 2) continue;

    if (day.mucus !== currentBestQuality) continue;

    // The three following days must be of lower quality
    const threeFollowingDays = mucusDays.slice(i + 1, i + 4);
    if (threeFollowingDays.length < 3) continue;

    const bestQualityOccursIn3FollowingDays = threeFollowingDays.some(
      (d) => d.mucus >= currentBestQuality,
    );
    if (bestQualityOccursIn3FollowingDays) continue;

    const cycleDayIndex = cycleDays.indexOf(day);

    // No best quality day may occur until temperature evaluation has completed
    const relevantDays = cycleDays
      .slice(cycleDayIndex + 1, tempEvalEndIndex + 1)
      .filter((d) => typeof d.mucus === 'number');

    const noBestQualityUntilEndOfTempEval = relevantDays.every(
      (d) => d.mucus < currentBestQuality,
    );

    if (noBestQualityUntilEndOfTempEval) {
      return {
        detected: true,
        mucusPeak: day,
        evaluationCompleteDay: threeFollowingDays[threeFollowingDays.length - 1],
      };
    }
  }

  return notDetected;
}
