// tgcloud/lib/drip_cycle.js — Pure UTC cycle engine ported from drip (zero external dependencies).

import { getCycleLengthStats } from './cycle_length.js';

const MS_PER_DAY = 86400000;

/**
 * Parses a strict ISO YYYY-MM-DD date string into a UTC midnight Date.
 * Returns null if invalid.
 */
export function parseStrictISODate(str) {
  if (str instanceof Date) {
    if (Number.isNaN(str.getTime())) return null;
    return new Date(Date.UTC(str.getUTCFullYear(), str.getUTCMonth(), str.getUTCDate()));
  }
  if (typeof str !== 'string') return null;
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(str.trim());
  if (!match) return null;
  const y = Number(match[1]);
  const m = Number(match[2]);
  const d = Number(match[3]);
  const dt = new Date(Date.UTC(y, m - 1, d));
  if (
    dt.getUTCFullYear() !== y ||
    dt.getUTCMonth() !== m - 1 ||
    dt.getUTCDate() !== d
  ) {
    return null;
  }
  return dt;
}

export function formatStrictISODate(d) {
  const dt = parseStrictISODate(d);
  if (!dt) return '';
  const year = dt.getUTCFullYear();
  const month = String(dt.getUTCMonth() + 1).padStart(2, '0');
  const day = String(dt.getUTCDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

export function addISODays(dateStr, deltaDays) {
  const dt = parseStrictISODate(dateStr);
  if (!dt) throw new Error(`Invalid ISO date: ${dateStr}`);
  dt.setUTCDate(dt.getUTCDate() + deltaDays);
  return formatStrictISODate(dt);
}

export function diffISODays(startStr, endStr) {
  const d1 = parseStrictISODate(startStr);
  const d2 = parseStrictISODate(endStr);
  if (!d1 || !d2) throw new Error(`Invalid ISO date range: ${startStr}..${endStr}`);
  return Math.round((d2.getTime() - d1.getTime()) / MS_PER_DAY);
}

/**
 * Port of drip's cycleModule factory without @js-joda/core.
 * Expects arrays sorted descending by date (newest first), matching drip's data convention.
 */
export function createDripCycleEngine(opts = {}) {
  const bleedingDaysSortedByDate = opts.bleedingDaysSortedByDate || [];
  const cycleStartsSortedByDate = opts.cycleStartsSortedByDate || [];
  const cycleDaysSortedByDate = opts.cycleDaysSortedByDate || [];
  const maxBreakInBleeding = opts.maxBreakInBleeding || 1;
  const maxCycleLength = opts.maxCycleLength || 99;
  const minCyclesForPrediction = opts.minCyclesForPrediction || 3;

  function getLastMensesStartForDay(targetDateString) {
    return cycleStartsSortedByDate.find((start) => start.date <= targetDateString);
  }

  function getCycleDayNumber(targetDateString) {
    const lastMensesStart = getLastMensesStartForDay(targetDateString);
    if (!lastMensesStart) return null;
    const diffInDays = diffISODays(lastMensesStart.date, targetDateString);
    // Do not display cycle day numbers >= maxCycleLength (drip keeps <= 99-day cap)
    if (diffInDays >= maxCycleLength) return null;
    // Cycle starts at day 1
    return diffInDays + 1;
  }

  function findIndexOfDay(day, daysSortedByDate) {
    return daysSortedByDate.findIndex((d) => d.date === day.date);
  }

  function getNextCycleStartDay(startDay, starts) {
    const cycleStartIndex = findIndexOfDay(startDay, starts);
    return starts[cycleStartIndex - 1];
  }

  function getTodayDate() {
    return new Date().toISOString().slice(0, 10);
  }

  function getCycleLength(startDate, endDate) {
    return diffISODays(startDate, endDate);
  }

  function isValidCycle(startDate, endDate) {
    return getCycleLength(startDate, endDate) <= maxCycleLength;
  }

  function getCycleByStartDay(startDay, todayDate) {
    let cycleEndDate = todayDate || getTodayDate();
    let cycleEndIndex = 0;

    const nextCycleStart = getNextCycleStartDay(startDay, cycleStartsSortedByDate);

    if (nextCycleStart) {
      const nextCycleIndex = findIndexOfDay(nextCycleStart, cycleDaysSortedByDate);
      cycleEndIndex = nextCycleIndex + 1;
      cycleEndDate = nextCycleStart.date;
    }

    if (isValidCycle(startDay.date, cycleEndDate)) {
      const cycleStartIndex = findIndexOfDay(startDay, cycleDaysSortedByDate);
      return cycleDaysSortedByDate.slice(cycleEndIndex, cycleStartIndex + 1);
    }

    return null;
  }

  function getPreviousCycle(dateString) {
    const cycleStart = getLastMensesStartForDay(dateString);
    if (!cycleStart) return null;
    const i = cycleStartsSortedByDate.indexOf(cycleStart);
    const earlierCycleStart = cycleStartsSortedByDate[i + 1];
    if (!earlierCycleStart) return null;
    return getCycleByStartDay(earlierCycleStart);
  }

  function getCyclesBefore(targetCycleStartDay) {
    const startFromHere = cycleStartsSortedByDate.findIndex(
      (start) => start.date < targetCycleStartDay.date,
    );
    if (startFromHere < 0) return null;
    return cycleStartsSortedByDate
      .slice(startFromHere)
      .map((start) => getCycleByStartDay(start))
      .filter((cycle) => cycle);
  }

  function getCycleForDay(dayOrDate, todayDate) {
    const dateString = typeof dayOrDate === 'string' ? dayOrDate : dayOrDate.date;
    const cycleStart = getLastMensesStartForDay(dateString);
    if (!cycleStart) return null;
    return getCycleByStartDay(cycleStart, todayDate);
  }

  function isMensesStart(cycleDay) {
    if (!cycleDay?.bleeding || cycleDay.bleeding.exclude) return false;
    return noBleedingDayWithinThresholdBefore(cycleDay);

    function noBleedingDayWithinThresholdBefore(day) {
      const threshold = addISODays(day.date, -(maxBreakInBleeding + 1));
      const index = bleedingDaysSortedByDate.findIndex((d) => d.date === day.date);
      const candidates = bleedingDaysSortedByDate.slice(index + 1);
      return !candidates.some((d) => d.date >= threshold && !d.bleeding.exclude);
    }
  }

  function getMensesDaysRightAfter(cycleDay) {
    const bleedingDays = bleedingDaysSortedByDate
      .filter((d) => !d.bleeding?.exclude)
      .reverse();
    const firstFollowingBleedingDayIndex = bleedingDays.findIndex(
      (day) => day.date > cycleDay.date,
    );
    if (firstFollowingBleedingDayIndex < 0) return [];
    return recurse(cycleDay, firstFollowingBleedingDayIndex, []);

    function recurse(day, nextIndex, mensesDays) {
      const next = bleedingDays[nextIndex];
      if (!next) return mensesDays;
      if (!isWithinThreshold(day, next)) return mensesDays;
      mensesDays.unshift(next);
      return recurse(next, nextIndex + 1, mensesDays);
    }

    function isWithinThreshold(bleedingDay, nextBleedingDay) {
      const threshold = addISODays(bleedingDay.date, maxBreakInBleeding + 1);
      return nextBleedingDay.date <= threshold;
    }
  }

  function getAllCycleLengths() {
    return cycleStartsSortedByDate
      .map((day) => day.date)
      .map((cycleStart, i, starts) => {
        if (i === cycleStartsSortedByDate.length - 1) return null;
        const prevCycleStart = starts[i + 1];
        return diffISODays(prevCycleStart, cycleStart);
      })
      .filter((length) => length && length <= maxCycleLength);
  }

  function getPredictedMenses() {
    const cycleLengths = getAllCycleLengths();
    if (cycleLengths.length < minCyclesForPrediction) {
      return [];
    }
    const cycleInfo = getCycleLengthStats(cycleLengths);
    const periodDistance = Math.round(cycleInfo.mean);
    let periodStartVariation;
    if (cycleInfo.stdDeviation === null) {
      periodStartVariation = 2;
    } else if (cycleInfo.stdDeviation < 1.5) {
      periodStartVariation = 1;
    } else {
      periodStartVariation = 2;
    }
    if (periodDistance - 5 < periodStartVariation) {
      return [];
    }
    let lastStart = cycleStartsSortedByDate[0].date;
    const predictedMenses = [];
    for (let i = 0; i < 3; i++) {
      lastStart = addISODays(lastStart, periodDistance);
      const nextPredictedDates = [lastStart];
      for (let j = 0; j < periodStartVariation; j++) {
        nextPredictedDates.push(addISODays(lastStart, -(j + 1)));
        nextPredictedDates.push(addISODays(lastStart, j + 1));
      }
      nextPredictedDates.sort();
      predictedMenses.push(nextPredictedDates);
    }
    return predictedMenses;
  }

  const getStats = () =>
    cycleStartsSortedByDate.map((day, i) => {
      let cycleLength;
      if (i === 0) {
        cycleLength = getCycleDayNumber(getTodayDate());
      } else {
        cycleLength = diffISODays(day.date, cycleStartsSortedByDate[i - 1].date);
      }

      return {
        date: day.date,
        cycleLength,
        bleedingLength: getMensesDaysRightAfter(day).length + 1,
      };
    });

  return {
    getCycleDayNumber,
    getCycleForDay,
    getPreviousCycle,
    getCyclesBefore,
    getAllCycleLengths,
    getPredictedMenses,
    isMensesStart,
    getMensesDaysRightAfter,
    getCycleByStartDay,
    getStats,
  };
}

/**
 * Port of drip's set-new-cycle-start.js.
 * Updates cycleDay.bleeding and cycleDay.isCycleStart, adjusting following menses days.
 */
export function maybeSetNewCycleStart({
  val,
  cycleDay,
  mensesDaysAfter,
  checkIsMensesStart,
}) {
  cycleDay.bleeding = val;

  const bleedingDeleted = !val;
  const bleedingExcluded = Boolean(val && val.exclude);

  if (bleedingDeleted || bleedingExcluded) {
    cycleDay.isCycleStart = false;
    if (!mensesDaysAfter || mensesDaysAfter.length === 0) return;
    const nextOne = mensesDaysAfter[mensesDaysAfter.length - 1];
    if (checkIsMensesStart(nextOne)) {
      nextOne.isCycleStart = true;
    }
  } else {
    cycleDay.isCycleStart = Boolean(checkIsMensesStart(cycleDay));
    if (mensesDaysAfter) {
      mensesDaysAfter.forEach((day) => {
        day.isCycleStart = false;
      });
    }
  }
}

export default createDripCycleEngine;
