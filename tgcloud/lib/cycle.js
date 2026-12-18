// tgcloud/lib/cycle.js — Renewed menstrual cycle engine combining drip & sympto with Orbit's hybrid prediction API.

import { getCycleLengthStats } from './cycle_length.js';
import getNfpMucus, { mapOrbitMucusToNfp } from './nfp_mucus.js';
import createDripCycleEngine, { maybeSetNewCycleStart } from './drip_cycle.js';
import getSymptoThermalStatus from './sympto/index.js';
import {
  buildDripDaysFromOrbit,
  evaluateSymptoThermalForUser,
  formatCycleForSympto,
  getCycleStatusForDay,
} from './sympto_adapter.js';

export {
  getCycleLengthStats,
  getNfpMucus,
  mapOrbitMucusToNfp,
  createDripCycleEngine,
  maybeSetNewCycleStart,
  getSymptoThermalStatus,
  buildDripDaysFromOrbit,
  evaluateSymptoThermalForUser,
  formatCycleForSympto,
  getCycleStatusForDay,
};

export function parseISODate(str) {
  if (!str) return null;
  if (str instanceof Date) {
    if (Number.isNaN(str.getTime())) return null;
    return new Date(Date.UTC(str.getUTCFullYear(), str.getUTCMonth(), str.getUTCDate()));
  }
  const parts = String(str).slice(0, 10).split('-').map(Number);
  if (parts.length < 3 || isNaN(parts[0]) || isNaN(parts[1]) || isNaN(parts[2])) {
    return null;
  }
  const dt = new Date(Date.UTC(parts[0], parts[1] - 1, parts[2]));
  if (
    dt.getUTCFullYear() !== parts[0] ||
    dt.getUTCMonth() !== parts[1] - 1 ||
    dt.getUTCDate() !== parts[2]
  ) {
    return null;
  }
  return dt;
}

export function formatISODate(d) {
  if (!d) return '';
  const dateObj = d instanceof Date ? d : parseISODate(d);
  if (!dateObj) return '';
  const year = dateObj.getUTCFullYear();
  const month = String(dateObj.getUTCMonth() + 1).padStart(2, '0');
  const day = String(dateObj.getUTCDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

export function formatDisplayDate(d, includeYear = true) {
  if (!d) return '';
  const dateObj = d instanceof Date ? d : parseISODate(d);
  if (!dateObj) return '';
  const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const m = months[dateObj.getUTCMonth()];
  const day = dateObj.getUTCDate();
  const year = dateObj.getUTCFullYear();
  return includeYear ? `${m} ${day}, ${year}` : `${m} ${day}`;
}

export function formatDateRange(start, end) {
  if (!start || !end) return '';
  const s = start instanceof Date ? start : parseISODate(start);
  const e = end instanceof Date ? end : parseISODate(end);
  if (!s || !e) return '';

  if (s.getTime() === e.getTime()) {
    return formatDisplayDate(s, true);
  }
  if (s.getUTCFullYear() === e.getUTCFullYear()) {
    if (s.getUTCMonth() === e.getUTCMonth()) {
      const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
      return `${months[s.getUTCMonth()]} ${s.getUTCDate()}–${e.getUTCDate()}, ${s.getUTCFullYear()}`;
    }
    return `${formatDisplayDate(s, false)} – ${formatDisplayDate(e, true)}`;
  }
  return `${formatDisplayDate(s, true)} – ${formatDisplayDate(e, true)}`;
}

export function addDays(d, days) {
  const dateObj = d instanceof Date ? d : parseISODate(d);
  const result = new Date(dateObj.getTime());
  result.setUTCDate(result.getUTCDate() + days);
  return result;
}

export function diffDays(d1, d2) {
  const date1 = d1 instanceof Date ? d1 : parseISODate(d1);
  const date2 = d2 instanceof Date ? d2 : parseISODate(d2);
  return Math.round((date2.getTime() - date1.getTime()) / 86400000);
}

/**
 * Normalize periods input: accepts array of Date objects, ISO strings,
 * or period row objects `{ startDate, isApproximate, endDate }`.
 */
function normalizePeriods(periods) {
  if (!periods || periods.length === 0) return [];
  const byStart = new Map();

  for (const item of periods) {
    if (!item) continue;
    let entry = null;
    if (item instanceof Date) {
      const iso = formatISODate(item);
      if (iso) entry = { startDate: iso, date: parseISODate(iso), isApproximate: false, endDate: null };
    } else if (typeof item === 'string') {
      const d = parseISODate(item);
      if (d) entry = { startDate: formatISODate(d), date: d, isApproximate: false, endDate: null };
    } else if (typeof item === 'object' && item.startDate) {
      const d = parseISODate(item.startDate);
      if (d) {
        entry = {
          startDate: formatISODate(d),
          date: d,
          isApproximate: Boolean(item.isApproximate),
          endDate: item.endDate || null,
        };
      }
    }
    if (!entry) continue;

    const existing = byStart.get(entry.startDate);
    if (!existing) {
      byStart.set(entry.startDate, entry);
    } else {
      // Prefer exact dates and records that have an endDate when deduplicating
      byStart.set(entry.startDate, {
        ...existing,
        endDate: existing.endDate || entry.endDate,
        isApproximate: existing.isApproximate && entry.isApproximate,
      });
    }
  }

  return Array.from(byStart.values()).sort((a, b) => a.date.getTime() - b.date.getTime());
}

export function calculateCycleLengths(periods) {
  const normalized = normalizePeriods(periods);
  const lengths = [];
  for (let i = 1; i < normalized.length; i++) {
    lengths.push(diffDays(normalized[i - 1].date, normalized[i].date));
  }
  return lengths;
}

export function computeCycleStats(periodsInput, options = {}) {
  const {
    isTeen = false,
    mode = 'tracking',
    maxCyclesToUse = 6,
    maxValidLength = 90,
    userTypicalLength = 28,
    periodFrequency = null,
  } = options;

  const normalized = normalizePeriods(periodsInput);
  if (normalized.length === 0) {
    throw new Error('At least one period start date is required');
  }

  const lastPeriod = normalized[normalized.length - 1];
  const lastStart = lastPeriod.date;

  const rawLengths = [];
  const validLengths = [];
  const outliers = [];
  let approximateIntervalCount = 0;

  for (let i = 1; i < normalized.length; i++) {
    const prev = normalized[i - 1];
    const curr = normalized[i];
    const len = diffDays(prev.date, curr.date);
    rawLengths.push(len);

    // If either boundary was an approximate guessed date, exclude it from statistics
    if (prev.isApproximate || curr.isApproximate) {
      approximateIntervalCount++;
      continue;
    }

    if (len > maxValidLength || len < 10) {
      outliers.push(len);
    } else {
      validLengths.push(len);
    }
  }

  const totalCycleCount = rawLengths.length;
  const recentValid = validLengths.slice(-maxCyclesToUse);
  const n = recentValid.length;

  const prior = userTypicalLength && userTypicalLength >= 20 && userTypicalLength <= 60
    ? userTypicalLength
    : null;

  let typical = prior || 28.0;
  let median = null;
  let mean = null;
  let minLength = null;
  let maxLength = null;
  let spread = 5.0;
  let recentMean = null;
  let earlierMean = null;
  let trendDelta = 0;
  let patternShiftDetected = false;

  if (n === 0) {
    typical = prior || 28.0;
    spread = 5.0;
  } else {
    const dripStats = getCycleLengthStats(recentValid);
    mean = dripStats.mean;
    median = dripStats.median;
    minLength = dripStats.minimum;
    maxLength = dripStats.maximum;

    if (n === 1) {
      typical = prior != null ? (0.5 * recentValid[0]) + (0.5 * prior) : recentValid[0];
      spread = 4.0;
    } else if (n === 2) {
      typical = prior != null ? (0.7 * mean) + (0.3 * prior) : mean;
      spread = Math.max(2.0, Math.abs(recentValid[0] - recentValid[1]) / 2);
    } else {
      typical = median;
      spread = dripStats.stdDeviation ?? 0;

      if (n >= 4) {
        const recentSlice = recentValid.slice(-2);
        const earlierSlice = recentValid.slice(0, n - 2);
        recentMean = Math.round((recentSlice.reduce((a, b) => a + b, 0) / recentSlice.length) * 10) / 10;
        earlierMean = Math.round((earlierSlice.reduce((a, b) => a + b, 0) / earlierSlice.length) * 10) / 10;
        trendDelta = Math.round((recentMean - earlierMean) * 10) / 10;
        // Require a sustained shift across BOTH recent cycles in the same direction (not a single outlier)
        const sustainedLonger = Math.min(...recentSlice) > earlierMean + 3;
        const sustainedShorter = Math.max(...recentSlice) < earlierMean - 3;
        if (Math.abs(trendDelta) >= 6 && (sustainedLonger || sustainedShorter)) {
          patternShiftDetected = true;
          typical = Math.round(((0.6 * median) + (0.4 * recentMean)) * 10) / 10;
        }
      }
    }
  }

  const isPerimenopause = mode === 'perimenopause';
  const normMin = isTeen || isPerimenopause ? 21 : 24;
  const normMax = isPerimenopause ? 60 : (isTeen ? 45 : 38);

  // Separate user-reported irregularity from statistically inferred irregularity
  const userReportedIrregular = periodFrequency === 'irregular';
  let statisticallyIrregular = false;
  let regularityNote = null;

  if (n >= 3) {
    const outsideNorm = recentValid.filter((x) => x < normMin || x > normMax).length;
    if (spread > 7.0 || outsideNorm > n / 2) {
      statisticallyIrregular = true;
      regularityNote = isPerimenopause
        ? `Your recent cycles vary (±${Math.round(spread)} days), which is common during perimenopause. Tracking helps spot long-term shifts.`
        : `Your cycles show higher variability (±${Math.round(spread)} days) or fall outside the typical ${normMin}–${normMax} day range. Discussing your pattern with a healthcare provider can be helpful.`;
    }
  } else if (userReportedIrregular) {
    spread = n === 2 ? Math.max(7.0, spread) : 7.0;
    regularityNote = 'Your cycles are marked as irregular or variable, so predictions use a wider range.';
  } else if (n > 0) {
    if (recentValid.some((x) => x < normMin || x > normMax)) {
      regularityNote = `Some cycle lengths fall outside the typical ${normMin}–${normMax} day range.`;
    }
  }

  const isRegular = !userReportedIrregular && !statisticallyIrregular;

  return {
    lastStart,
    lastPeriod,
    recordedPeriodsCount: normalized.length,
    validCycleCount: n,
    totalCycleCount,
    cycleLengths: recentValid,
    typicalLength: typical,
    medianLength: median,
    meanLength: mean,
    minLength,
    maxLength,
    spread,
    recentMean,
    earlierMean,
    trendDelta,
    patternShiftDetected,
    userReportedIrregular,
    statisticallyIrregular,
    isRegular,
    regularityNote,
    outliersExcluded: outliers,
    approximateIntervalCount,
  };
}

function buildDripPredictedMenses(lastStart, validLengths, maxValidLength = 90) {
  if (!Array.isArray(validLengths) || validLengths.length < 3) {
    return [];
  }

  let cursor = formatISODate(lastStart);
  const startsDesc = [{ date: cursor }];
  for (let i = validLengths.length - 1; i >= 0; i--) {
    const prevDate = addDays(parseISODate(cursor), -validLengths[i]);
    cursor = formatISODate(prevDate);
    startsDesc.push({ date: cursor });
  }

  const engine = createDripCycleEngine({
    cycleStartsSortedByDate: startsDesc,
    cycleDaysSortedByDate: startsDesc,
    bleedingDaysSortedByDate: startsDesc,
    maxCycleLength: maxValidLength,
    minCyclesForPrediction: 3,
  });

  return engine.getPredictedMenses().map((dates) => {
    const start = parseISODate(dates[0]);
    const end = parseISODate(dates[dates.length - 1]);
    const point = parseISODate(dates[Math.floor(dates.length / 2)]);
    return { dates, start, end, point };
  });
}

function buildConfidenceAssessment(stats, hasApproximate) {
  const n = stats.validCycleCount;
  const spread = stats.spread;
  const shifted = stats.patternShiftDetected;

  let confidence = 'very low';
  if (n === 0) {
    confidence = hasApproximate ? 'low' : 'very low';
  } else if (n === 1 || n === 2) {
    confidence = 'low';
  } else if (!stats.isRegular || spread > 7.0) {
    confidence = 'low';
  } else if (spread <= 3.0) {
    confidence = hasApproximate || shifted ? 'medium' : 'high';
  } else {
    confidence = shifted ? 'low' : 'medium';
  }

  const summaryEn =
    n === 0
      ? 'Heuristic cold-start estimate from a single logged start date (not clinically calibrated).'
      : n < 3
        ? `Heuristic estimate from ${n} completed cycle${n === 1 ? '' : 's'}; not statistically calibrated.`
        : shifted
          ? `Heuristic estimate from ${n} cycles with a sustained recent shift of ${stats.trendDelta > 0 ? '+' : ''}${stats.trendDelta}d.`
          : `Heuristic estimate from ${n} recorded cycles (±${Math.round(spread)}d variation; not clinically calibrated).`;

  const summaryFa =
    n === 0
      ? 'برآورد اولیه بر اساس یک تاریخ شروع ثبت‌شده (تخمین آماری کالیبره‌شده نیست).'
      : n < 3
        ? `برآورد اولیه بر اساس ${n} چرخه کامل (با ثبت دوره‌های بیشتر دقیق‌تر می‌شود).`
        : shifted
          ? `برآورد بر اساس ${n} چرخه همراه با تغییر پایدار اخیر حدود ${Math.abs(stats.trendDelta)} روز.`
          : `برآورد بر اساس ${n} چرخه ثبت‌شده (نوسان ±${Math.round(spread)} روز؛ جایگزین ارزیابی بالینی نیست).`;

  return {
    confidence,
    confidenceFactors: {
      isCalibratedProbability: false,
      sampleCount: n,
      spread,
      hasApproximateData: hasApproximate,
      patternShiftDetected: shifted,
      userReportedIrregular: stats.userReportedIrregular,
      statisticallyIrregular: stats.statisticallyIrregular,
      summaryEn,
      summaryFa,
    },
  };
}

export function predictCycle(periodsInput, options = {}) {
  const {
    today = new Date(),
    isTeen = false,
    isPregnant = false,
    mode = 'tracking',
    userTypicalLength: rawTypicalLength = null,
    typicalCycleLength = null,
    isApproximate: rawIsApproximate = false,
    isApproximatePeriod = false,
    periodFrequency = null,
    dailyLogs = null,
    secondarySymptom = 'mucus',
  } = options;

  const userTypicalLength = rawTypicalLength ?? typicalCycleLength;
  const isApproximate = Boolean(rawIsApproximate || isApproximatePeriod);
  const rawLuteal = options.lutealDays ?? options.lutealPhaseLength;
  const lutealDays =
    rawLuteal != null && Number.isFinite(Number(rawLuteal))
      ? Math.min(16, Math.max(10, Math.round(Number(rawLuteal))))
      : 13;

  const normalized = normalizePeriods(periodsInput);
  if (normalized.length === 0) {
    throw new Error('At least one period start date is required');
  }

  const stats = computeCycleStats(normalized, {
    isTeen,
    mode,
    userTypicalLength,
    periodFrequency,
  });

  const n = stats.validCycleCount;
  const lastStart = stats.lastStart;
  const hasApproximate = isApproximate || normalized.some((p) => p.isApproximate);

  const { confidence, confidenceFactors } = buildConfidenceAssessment(stats, hasApproximate);

  const baseSpread = n >= 3
    ? stats.spread
    : n === 2
      ? Math.max(5.0, stats.spread, periodFrequency === 'irregular' ? 7.0 : 0)
      : (periodFrequency === 'irregular' ? 7.0 : 5.0);
  const shiftPadding = stats.patternShiftDetected ? 2.0 : 0;
  const spreadDays = Math.max(2, Math.round(baseSpread + shiftPadding));

  const typicalDays = Math.round(stats.typicalLength);
  const nextPeriodPoint = addDays(lastStart, typicalDays);

  let nextPeriodStart = addDays(nextPeriodPoint, -spreadDays);
  let nextPeriodEnd = addDays(nextPeriodPoint, spreadDays);

  if (nextPeriodStart.getTime() <= lastStart.getTime()) {
    nextPeriodStart = addDays(lastStart, 1);
  }
  if (nextPeriodEnd.getTime() < nextPeriodStart.getTime()) {
    nextPeriodEnd = addDays(nextPeriodStart, 2);
  }

  // Ovulation prediction counted backwards from nextPeriodPoint
  const ovulationPoint = addDays(nextPeriodPoint, -lutealDays);
  const maxLutealSpread = Math.max(2, Math.floor((lutealDays - 2) / 2));
  const ovulationSpread = n >= 3
    ? Math.max(2, Math.min(spreadDays, maxLutealSpread))
    : Math.min(2, maxLutealSpread);

  let ovStart = addDays(ovulationPoint, -ovulationSpread);
  let ovEnd = addDays(ovulationPoint, ovulationSpread);

  // Invariant: ovulation strictly precedes next period range start
  const maxOvEnd = addDays(nextPeriodStart, -1);
  if (ovEnd.getTime() > maxOvEnd.getTime()) {
    ovEnd = maxOvEnd;
  }
  if (ovStart.getTime() > ovEnd.getTime()) {
    ovStart = addDays(ovEnd, -2);
  }
  const minOvStart = addDays(lastStart, 5);
  if (ovStart.getTime() < minOvStart.getTime()) {
    ovStart = minOvStart.getTime() <= maxOvEnd.getTime() ? minOvStart : addDays(lastStart, 1);
  }
  if (ovEnd.getTime() < ovStart.getTime()) {
    ovEnd = ovStart.getTime() <= maxOvEnd.getTime() ? ovStart : maxOvEnd;
  }
  if (ovStart.getTime() > ovEnd.getTime()) {
    ovStart = ovEnd;
  }

  // Fertile window: (ovulation.start - 5 days) to (ovulation.end + 1 day)
  let fStart = addDays(ovStart, -5);
  let fEnd = addDays(ovEnd, 1);

  if (fStart.getTime() <= lastStart.getTime()) {
    fStart = addDays(lastStart, 1);
  }
  if (fEnd.getTime() >= nextPeriodStart.getTime()) {
    fEnd = addDays(nextPeriodStart, -1);
  }
  if (fEnd.getTime() < fStart.getTime()) {
    fEnd = fStart;
  }

  // Late evaluation
  let isLate = false;
  let daysLate = 0;
  const todayUtc = parseISODate(formatISODate(today));
  if (todayUtc.getTime() > nextPeriodEnd.getTime()) {
    isLate = true;
    daysLate = diffDays(nextPeriodEnd, todayUtc);
  }

  const clinicalNotes = [];
  const daysSinceLast = diffDays(lastStart, todayUtc);
  if (daysSinceLast >= 90 && !isPregnant) {
    clinicalNotes.push(
      "It has been 90+ days since your last logged period. If you haven't logged recently, please update your log. If your period hasn't arrived, consider consulting a healthcare professional.",
    );
  }
  if (!stats.isRegular && stats.regularityNote) {
    clinicalNotes.push(stats.regularityNote);
  }

  const predictedMenses = buildDripPredictedMenses(lastStart, stats.cycleLengths);

  const symptoThermal = Array.isArray(dailyLogs) && dailyLogs.length > 0
    ? evaluateSymptoThermalForUser(normalized, dailyLogs, formatISODate(todayUtc), { secondarySymptom })
    : null;

  const observed = {
    lastStart,
    lastPeriod: stats.lastPeriod,
    recordedPeriodsCount: stats.recordedPeriodsCount,
    exactIntervalCount: stats.validCycleCount,
    approximateIntervalCount: stats.approximateIntervalCount,
    outliersExcluded: stats.outliersExcluded,
  };

  const rawPmsStart = addDays(nextPeriodPoint, -5);
  const pmsEnd = addDays(nextPeriodPoint, -1);
  const minAfterFertile = addDays(fEnd, 1);
  const pmsStart = rawPmsStart.getTime() < minAfterFertile.getTime() ? minAfterFertile : rawPmsStart;
  const pmsRange = pmsStart.getTime() <= pmsEnd.getTime()
    ? { start: pmsStart, end: pmsEnd }
    : null;

  const estimates = {
    nextPeriodRange: { start: nextPeriodStart, end: nextPeriodEnd },
    nextPeriodPoint,
    ovulationRange: { start: ovStart, end: ovEnd },
    ovulationPoint,
    fertileRange: { start: fStart, end: fEnd },
    pmsRange,
    lutealDays,
    predictedMenses,
    isCalendarEstimateOnly: !(symptoThermal?.available && symptoThermal?.ovulationConfirmed),
  };

  return {
    lastStart,
    nextPeriodRange: estimates.nextPeriodRange,
    nextPeriodPoint,
    predictedMenses,
    ovulationRange: estimates.ovulationRange,
    ovulationPoint,
    fertileRange: estimates.fertileRange,
    pmsRange,
    confidence,
    confidenceFactors,
    isLate,
    daysLate,
    stats,
    observed,
    estimates,
    clinicalNotes,
    symptoThermal,
  };
}

/**
 * Calculates current cycle day (1-indexed from last period start).
 */
export function getCycleDay(lastStartDate, today = new Date()) {
  const lastStart = parseISODate(formatISODate(lastStartDate));
  const now = parseISODate(formatISODate(today));
  if (!lastStart || !now) return 1;
  const diff = diffDays(lastStart, now);
  return Math.max(1, diff + 1);
}

/**
 * Determines physiological cycle phase.
 */
export function getCyclePhase(
  cycleDay,
  pred,
  today = new Date(),
  lastPeriodEndDate = null,
  typicalPeriodLength = null,
) {
  if (!pred) return { name: 'Tracking', description: '' };
  const todayD = parseISODate(formatISODate(today));
  const defaultBleedDays = typicalPeriodLength && typicalPeriodLength >= 1 && typicalPeriodLength <= 10
    ? Math.round(typicalPeriodLength)
    : 5;

  // If ongoing period or within user's typical period bleeding duration (default 5 days)
  const endD = lastPeriodEndDate ? parseISODate(lastPeriodEndDate) : null;
  const isBleeding = endD
    ? (todayD.getTime() >= pred.lastStart.getTime() && todayD.getTime() <= endD.getTime())
    : cycleDay <= defaultBleedDays;

  if (isBleeding) {
    return { name: 'Menstrual Phase', description: 'Your body is shedding the uterine lining.' };
  }

  // Only confirm post-ovulatory phase when actual BBT + mucus/cervix observations confirm it
  if (
    pred.symptoThermal?.available &&
    pred.symptoThermal?.ovulationConfirmed &&
    pred.symptoThermal?.phaseKey === 'postOvulatory'
  ) {
    return {
      name: 'Luteal Phase',
      description: 'Temperature and cervical observations indicate the post-ovulatory phase.',
    };
  }

  // If in estimated fertile/ovulatory window
  if (pred.fertileRange && todayD.getTime() >= pred.fertileRange.start.getTime() && todayD.getTime() <= pred.fertileRange.end.getTime()) {
    if (pred.ovulationRange && todayD.getTime() >= pred.ovulationRange.start.getTime() && todayD.getTime() <= pred.ovulationRange.end.getTime()) {
      return { name: 'Ovulatory Phase', description: 'Ovulation is estimated around this window.' };
    }
    return { name: 'Fertile Window', description: 'Estimated higher fertility window based on calendar rhythm.' };
  }

  if (pred.fertileRange && todayD.getTime() < pred.fertileRange.start.getTime()) {
    return { name: 'Follicular Phase', description: 'Follicles are maturing in preparation for ovulation.' };
  }

  const inPmsWindow = Boolean(
    pred.pmsRange?.start &&
    pred.pmsRange?.end &&
    todayD.getTime() >= pred.pmsRange.start.getTime() &&
    todayD.getTime() <= pred.pmsRange.end.getTime(),
  );

  if (pred.nextPeriodRange && todayD.getTime() <= pred.nextPeriodRange.end.getTime()) {
    return {
      name: 'Luteal Phase',
      isPmsWindow: inPmsWindow,
      description: inPmsWindow
        ? 'Late luteal / estimated PMS window ahead of your next period.'
        : 'Progesterone rises to support the uterine lining.',
    };
  }

  if (pred.isLate) {
    return { name: 'Late Period', description: `${pred.daysLate} day(s) past estimated range.` };
  }

  return { name: 'Luteal Phase', isPmsWindow: inPmsWindow, description: 'Awaiting next period.' };
}

export function generateSparkline(lengths) {
  if (!lengths || lengths.length === 0) return '';
  const ticks = [' ', '▂', '▃', '▄', '▅', '▆', '▇', '█'];
  const minV = Math.min(...lengths);
  const maxV = Math.max(...lengths);
  if (minV === maxV) {
    return ticks[3].repeat(lengths.length);
  }
  const span = maxV - minV;
  return lengths
    .map((v) => {
      const idx = Math.min(ticks.length - 1, Math.floor(((v - minV) / span) * (ticks.length - 1)));
      return ticks[idx];
    })
    .join('');
}
