// tgcloud/lib/reminders.js — Pure catch-up banner builder for in-bot reminders.

import { parseISODate, formatISODate, diffDays, formatDisplayDate, formatDateRange } from './cycle.js';

/**
 * Pure function to build active catch-up notification banners.
 *
 * @param {Object} user - User settings ({ remindersOn, fertileMsgsOn, isPregnant, predictionsPaused })
 * @param {Object} prediction - Prediction object from predictCycle()
 * @param {string|Date} todayInput - User's local date
 * @returns {Array<{ type: string, text: string }>} Array of banner objects
 */
export function getCatchUpBanners(user, prediction, todayInput = new Date()) {
  if (!user || !prediction) return [];
  if (user.isPregnant || user.predictionsPaused) return [];
  if (!user.remindersOn) return [];

  const today = parseISODate(formatISODate(todayInput));
  if (!today) return [];

  const banners = [];

  // 1. Period Late Banner
  if (prediction.isLate && prediction.daysLate > 0) {
    const daysStr = prediction.daysLate === 1 ? '1 day' : `${prediction.daysLate} days`;
    banners.push({
      type: 'period_late',
      text: `⚠️ <b>Period heads-up:</b> your period was estimated around ${formatDisplayDate(prediction.nextPeriodRange.end)} (${daysStr} past estimated range).`,
    });
    return banners; // Late banner takes priority over period soon
  }

  // 2. Period Due Soon Banner (within 2 days of next period range start)
  if (prediction.nextPeriodRange && prediction.nextPeriodRange.start) {
    const daysUntil = diffDays(today, prediction.nextPeriodRange.start);
    if (daysUntil >= 0 && daysUntil <= 2) {
      const rangeStr = formatDateRange(prediction.nextPeriodRange.start, prediction.nextPeriodRange.end);
      let timeText = 'around today';
      if (daysUntil === 1) timeText = 'in ~1 day';
      if (daysUntil === 2) timeText = 'in ~2 days';

      banners.push({
        type: 'period_soon',
        text: `🔔 <b>Heads-up:</b> your period is expected ${timeText} (${rangeStr}).`,
      });
    }
  }

  // 3. Fertile Window Banner (Opt-in only via user.fertileMsgsOn)
  if (user.fertileMsgsOn && prediction.fertileRange && prediction.fertileRange.start && prediction.fertileRange.end) {
    const isWithinFertile =
      today.getTime() >= prediction.fertileRange.start.getTime() &&
      today.getTime() <= prediction.fertileRange.end.getTime();

    if (isWithinFertile) {
      const rangeStr = formatDateRange(prediction.fertileRange.start, prediction.fertileRange.end);
      banners.push({
        type: 'fertile_window',
        text: `🌸 <b>Fertile window:</b> estimated ${rangeStr}.`,
      });
    }
  }

  return banners;
}
