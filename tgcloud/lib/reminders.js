// tgcloud/lib/reminders.js — Pure catch-up banner builder and Cloudflare Worker proactive schedule builder.

import {
  parseISODate,
  formatISODate,
  diffDays,
  formatDisplayDate,
  formatDateRange,
  addDays,
  isHormonalContraceptionActive,
} from './cycle.js';
import { formatLocalizedDate, formatLocalizedDateRange, toPersianDigits } from './i18n.js';

/**
 * Pure function to build active catch-up notification banners.
 *
 * @param {Object} user - User settings ({ remindersOn, fertileMsgsOn, isPregnant, predictionsPaused, lang })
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

  const isFa = user.lang !== 'en';
  const banners = [];

  // 1. Period Late Banner
  if (prediction.isLate && prediction.daysLate > 0) {
    const daysStr = isFa
      ? `${toPersianDigits(prediction.daysLate)} روز`
      : (prediction.daysLate === 1 ? '1 day' : `${prediction.daysLate} days`);
    banners.push({
      type: 'period_late',
      text: isFa
        ? `⚠️ <b>یادآور پریود</b>\nپریود شما حدود ${daysStr} از بازه تخمینی (${formatLocalizedDate(prediction.nextPeriodRange.end, 'fa')}) گذشته است.`
        : `⚠️ <b>Period heads-up:</b>\nYour period is ${daysStr} past estimated range (${formatDisplayDate(prediction.nextPeriodRange.end)}).`,
    });
    return banners; // Late banner takes priority over period soon
  }

  // 2. Period Due Soon Banner (within 2 days of next period range start)
  if (prediction.nextPeriodRange && prediction.nextPeriodRange.start) {
    const daysUntil = diffDays(today, prediction.nextPeriodRange.start);
    if (daysUntil >= 0 && daysUntil <= 2) {
      const rangeStr = isFa
        ? formatLocalizedDateRange(prediction.nextPeriodRange.start, prediction.nextPeriodRange.end, 'fa')
        : formatDateRange(prediction.nextPeriodRange.start, prediction.nextPeriodRange.end);
      let timeText = isFa ? 'حدود امروز' : 'around today';
      if (daysUntil === 1) timeText = isFa ? 'تا حدود ۱ روز آینده' : 'in ~1 day';
      if (daysUntil === 2) timeText = isFa ? 'تا حدود ۲ روز آینده' : 'in ~2 days';

      banners.push({
        type: 'period_soon',
        text: isFa
          ? `🔔 <b>یادآور ملایم</b>\nشروع پریود شما ${timeText} تخمین زده شده است.\n<i>${rangeStr}</i>`
          : `🔔 <b>Heads-up</b>\nYour period is estimated to begin ${timeText}.\n<i>${rangeStr}</i>`,
      });
    }
  }

  const fertileSuppressed =
    isHormonalContraceptionActive({ mode: user?.mode, contraceptionType: user?.contraceptionType }) ||
    user?.mode === 'postpartum' ||
    Boolean(user?.isBreastfeeding) ||
    Boolean(prediction.safetyFlags?.suppressOvulation);

  // 3. Fertile Window Banner (Opt-in only via user.fertileMsgsOn)
  if (!fertileSuppressed && user.fertileMsgsOn && prediction.fertileRange && prediction.fertileRange.start && prediction.fertileRange.end) {
    const isWithinFertile =
      today.getTime() >= prediction.fertileRange.start.getTime() &&
      today.getTime() <= prediction.fertileRange.end.getTime();

    if (isWithinFertile) {
      const rangeStr = isFa
        ? formatLocalizedDateRange(prediction.fertileRange.start, prediction.fertileRange.end, 'fa')
        : formatDateRange(prediction.fertileRange.start, prediction.fertileRange.end);
      banners.push({
        type: 'fertile_window',
        text: isFa
          ? `🌸 <b>پنجره باروری (تخمینی)</b>\n${rangeStr}\n<i>بر اساس ریتم تقویمی — برای پیشگیری از بارداری قابل اتکا نیست.</i>`
          : `🌸 <b>Fertile window (estimated)</b>\n${rangeStr}\n<i>Calendar estimate only — not reliable for contraception.</i>`,
      });
    }
  }

  return banners;
}

/**
 * Converts a specific local date and time in an IANA timezone into a UTC Date.
 */
export function localToUtc(year, month, day, hour, minute, tz = 'UTC') {
  const targetUtcGuess = new Date(Date.UTC(year, month - 1, day, hour, minute));
  let formatter;
  try {
    formatter = new Intl.DateTimeFormat('en-US', {
      timeZone: tz,
      year: 'numeric',
      month: 'numeric',
      day: 'numeric',
      hour: 'numeric',
      minute: 'numeric',
      second: 'numeric',
      hour12: false,
    });
  } catch {
    formatter = new Intl.DateTimeFormat('en-US', {
      timeZone: 'UTC',
      year: 'numeric',
      month: 'numeric',
      day: 'numeric',
      hour: 'numeric',
      minute: 'numeric',
      second: 'numeric',
      hour12: false,
    });
  }

  function getTzParts(d) {
    const parts = formatter.formatToParts(d);
    const p = {};
    for (const part of parts) p[part.type] = parseInt(part.value, 10);
    return Date.UTC(p.year, p.month - 1, p.day, p.hour % 24, p.minute, p.second);
  }

  const guessInTz = getTzParts(targetUtcGuess);
  const offset = guessInTz - targetUtcGuess.getTime();
  return new Date(targetUtcGuess.getTime() - offset);
}

/**
 * Extracts year, month, day, hour, minute for a Date in a specific IANA timezone.
 */
export function getUserLocalParts(date, tz = 'UTC') {
  let formatter;
  try {
    formatter = new Intl.DateTimeFormat('en-US', {
      timeZone: tz,
      year: 'numeric',
      month: 'numeric',
      day: 'numeric',
      hour: 'numeric',
      minute: 'numeric',
      hour12: false,
    });
  } catch {
    formatter = new Intl.DateTimeFormat('en-US', {
      timeZone: 'UTC',
      year: 'numeric',
      month: 'numeric',
      day: 'numeric',
      hour: 'numeric',
      minute: 'numeric',
      hour12: false,
    });
  }

  const parts = formatter.formatToParts(date);
  const p = {};
  for (const part of parts) p[part.type] = parseInt(part.value, 10);
  return {
    year: p.year,
    month: p.month,
    day: p.day,
    hour: p.hour % 24,
    minute: p.minute,
  };
}

/**
 * Checks if a given hour and minute falls within quiet hours.
 */
export function isQuietHour(hour, minute, quietStart = '22:00', quietEnd = '08:00') {
  if (!quietStart || !quietEnd) return false;
  const [qsH, qsM] = quietStart.split(':').map(Number);
  const [qeH, qeM] = quietEnd.split(':').map(Number);
  const currentMinutes = hour * 60 + minute;
  const startMinutes = (qsH || 0) * 60 + (qsM || 0);
  const endMinutes = (qeH || 0) * 60 + (qeM || 0);

  if (startMinutes <= endMinutes) {
    return currentMinutes >= startMinutes && currentMinutes < endMinutes;
  }
  return currentMinutes >= startMinutes || currentMinutes < endMinutes;
}

/**
 * Clamps hour & minute outside quiet hours to quietEnd if necessary.
 */
export function clampToQuietHours(hour, minute, quietStart = '22:00', quietEnd = '08:00') {
  if (!isQuietHour(hour, minute, quietStart, quietEnd)) {
    return { hour, minute };
  }
  const [qeH, qeM] = quietEnd.split(':').map(Number);
  return { hour: qeH || 8, minute: qeM || 0 };
}

export function getDefaultRemindTime(tgId) {
  const offsetMin = Math.abs(Math.trunc(Number(tgId) || 0)) % 15;
  return `09:${String(offsetMin).padStart(2, '0')}`;
}

/**
 * Pure function to build the proactive reminder schedule for Cloudflare Worker.
 *
 * Privacy Invariant: Schedule items contain ZERO health data (no flow, symptoms, moods, or notes).
 * Only fixed kinds ('daily_log', 'pill', 'period_soon', 'period_late', 'fertile_start') and UTC timestamps.
 *
 * @param {Object} user - User settings from database
 * @param {Object} prediction - Prediction object from predictCycle()
 * @param {Date} [now=new Date()] - Reference timestamp
 * @returns {Array<{ kind: string, fireAtUtc: string, repeatDaily: boolean, expiresAt: string }>}
 */
export function buildSchedule(user, prediction, now = new Date(), options = {}) {
  if (!user || !user.pushOn || !user.pushConsentAt) return [];

  const tz = user.timezone || user.tz || 'UTC';
  const quietStart = user.quietStart || '22:00';
  const quietEnd = user.quietEnd || '08:00';
  const remindTime = user.remindTime || getDefaultRemindTime(user.tgId);
  let [rHour, rMin] = remindTime.split(':').map(Number);
  if (isNaN(rHour)) rHour = 9;
  if (isNaN(rMin)) rMin = 0;

  // Clamp remindTime if inside quiet hours
  const clamped = clampToQuietHours(rHour, rMin, quietStart, quietEnd);
  rHour = clamped.hour;
  rMin = clamped.minute;

  const nowParts = getUserLocalParts(now, tz);
  const items = [];
  const maxHorizonMs = 45 * 86400000;
  const maxUtc = new Date(now.getTime() + maxHorizonMs);

  // 1. Daily check-in / Pill reminder
  const isPillMode =
    user.mode === 'contraception' &&
    (user.contraceptionType === 'pill' || String(user.contraceptionType || '').includes('pill'));
  const dailyKind = isPillMode ? 'pill' : 'daily_log';

  let firstDailyUtc = localToUtc(nowParts.year, nowParts.month, nowParts.day, rHour, rMin, tz);
  if (firstDailyUtc <= now) {
    const tomorrowLocal = new Date(Date.UTC(nowParts.year, nowParts.month - 1, nowParts.day + 1));
    firstDailyUtc = localToUtc(
      tomorrowLocal.getUTCFullYear(),
      tomorrowLocal.getUTCMonth() + 1,
      tomorrowLocal.getUTCDate(),
      rHour,
      rMin,
      tz
    );
  }

  items.push({
    kind: dailyKind,
    fireAtUtc: firstDailyUtc.toISOString(),
    repeatDaily: true,
    expiresAt: maxUtc.toISOString(),
  });

  // Optional 1-hour snooze item
  if (options.snoozeKind) {
    items.push({
      kind: options.snoozeKind,
      fireAtUtc: new Date(now.getTime() + 3600000).toISOString(),
      repeatDaily: false,
      expiresAt: new Date(now.getTime() + 7200000).toISOString(),
    });
  }

  // 2. Cycle-related predictions
  const isPregnantMode = user.isPregnant || user.mode === 'pregnancy';
  const isFertileSuppressed =
    isPregnantMode ||
    user.mode === 'postpartum' ||
    Boolean(user.isBreastfeeding) ||
    isHormonalContraceptionActive({ mode: user.mode, contraceptionType: user.contraceptionType }) ||
    Boolean(prediction?.safetyFlags?.suppressOvulation);
  if (!isPregnantMode && !user.predictionsPaused && user.remindersOn && prediction) {
    // A. Period Soon
    if (prediction.nextPeriodRange?.start) {
      const daysBefore = typeof user.remindDaysBefore === 'number' ? user.remindDaysBefore : 2;
      const targetDate = addDays(prediction.nextPeriodRange.start, -daysBefore);
      const soonUtc = localToUtc(
        targetDate.getUTCFullYear(),
        targetDate.getUTCMonth() + 1,
        targetDate.getUTCDate(),
        rHour,
        rMin,
        tz,
      );

      if (soonUtc > now && soonUtc < maxUtc) {
        items.push({
          kind: 'period_soon',
          fireAtUtc: soonUtc.toISOString(),
          repeatDaily: false,
          expiresAt: new Date(soonUtc.getTime() + 2 * 86400000).toISOString(),
        });
      }
    }

    // B. Period Late
    if (prediction.nextPeriodRange?.end) {
      const targetDate = addDays(prediction.nextPeriodRange.end, 1);
      const lateUtc = localToUtc(
        targetDate.getUTCFullYear(),
        targetDate.getUTCMonth() + 1,
        targetDate.getUTCDate(),
        rHour,
        rMin,
        tz,
      );

      if (lateUtc > now && lateUtc < maxUtc) {
        items.push({
          kind: 'period_late',
          fireAtUtc: lateUtc.toISOString(),
          repeatDaily: false,
          expiresAt: new Date(lateUtc.getTime() + 5 * 86400000).toISOString(),
        });
      }
    }

    // C. Fertile Window Start (Opt-in via user.fertileMsgsOn)
    if (!isFertileSuppressed && user.fertileMsgsOn && prediction.fertileRange?.start) {
      const targetDate = prediction.fertileRange.start;
      const fertileUtc = localToUtc(
        targetDate.getUTCFullYear(),
        targetDate.getUTCMonth() + 1,
        targetDate.getUTCDate(),
        rHour,
        rMin,
        tz,
      );

      if (fertileUtc > now && fertileUtc < maxUtc) {
        items.push({
          kind: 'fertile_start',
          fireAtUtc: fertileUtc.toISOString(),
          repeatDaily: false,
          expiresAt: new Date(fertileUtc.getTime() + 2 * 86400000).toISOString(),
        });
      }
    }
  }

  return items;
}
