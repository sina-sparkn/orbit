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

const HORMONAL_CONTRACEPTION_IDS = new Set([
  'pill',
  'combined_pill',
  'progestin_pill',
  'hormonal_iud',
  'implant',
  'patch',
  'ring',
  'injection',
]);

export function isHormonalContraceptionActive({ mode, contraceptionType, hormonalContraception } = {}) {
  if (hormonalContraception === true) return true;
  if (hormonalContraception === false && !contraceptionType) return false;
  if (contraceptionType) {
    if (HORMONAL_CONTRACEPTION_IDS.has(contraceptionType) || String(contraceptionType).includes('pill')) {
      return true;
    }
    return false;
  }
  return mode === 'contraception';
}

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

const FERTILE_MUCUS_PEAK = new Set(['egg_white', 'watery', 'fertile', 'slippery', 'wet']);
const FERTILE_MUCUS_ANY = new Set(['egg_white', 'watery', 'fertile', 'slippery', 'wet', 'creamy']);

function findRecentLogSignals(dailyLogs, targetDate) {
  if (!Array.isArray(dailyLogs) || dailyLogs.length === 0 || !targetDate) {
    return { fertileMucusToday: false, peakMucusToday: false, recentPositiveLh: false };
  }
  const targetIso = formatISODate(targetDate);
  const minus1Iso = formatISODate(addDays(targetDate, -1));
  const minus2Iso = formatISODate(addDays(targetDate, -2));

  let fertileMucusToday = false;
  let peakMucusToday = false;
  let recentPositiveLh = false;

  for (const log of dailyLogs) {
    if (!log || !log.logDate) continue;
    const dIso = formatISODate(log.logDate);
    if (!dIso) continue;
    const mucus = String(log.cervicalMucus || '').toLowerCase();
    const lh = String(log.lhResult ?? log.lhTest ?? log.lh ?? '').toLowerCase();

    if (dIso === targetIso) {
      if (FERTILE_MUCUS_PEAK.has(mucus)) peakMucusToday = true;
      if (FERTILE_MUCUS_ANY.has(mucus)) fertileMucusToday = true;
    }
    if ((dIso === targetIso || dIso === minus1Iso || dIso === minus2Iso) && (lh === 'positive' || lh === 'pos' || lh === '+')) {
      recentPositiveLh = true;
    }
  }

  return { fertileMucusToday, peakMucusToday, recentPositiveLh };
}

/**
 * Pure 4-level daily fertility assessment ('low' | 'medium' | 'high' | 'uncertain').
 * Safety rule: whenever data is insufficient, contradictory, irregular, late, or ovulation is suppressed,
 * defaults to 'uncertain' or 'high' — NEVER 'low'.
 */
export function assessDailyFertility(prediction, targetDate = null, options = {}) {
  const mk = (level, reasonKey, explanationEn, explanationFa, suppressed = false) => ({
    level,
    reasonKey,
    explanationEn,
    explanationFa,
    suppressed,
    isCalibrated: Boolean(prediction?.confidenceFactors?.isCalibratedProbability),
  });

  if (!prediction || !prediction.lastStart) {
    return mk(
      'uncertain',
      'no_data',
      'Not enough cycle history yet to estimate fertility; never treat as low-fertility.',
      'داده کافی برای برآورد باروری ثبت نشده است؛ هرگز به‌عنوان احتمال پایین در نظر نگیرید.',
    );
  }

  const targetD = parseISODate(formatISODate(targetDate || prediction.today || new Date()));
  if (!targetD) {
    return mk(
      'uncertain',
      'invalid_date',
      'Unable to evaluate fertility for this date.',
      'امکان ارزیابی باروری برای این تاریخ وجود ندارد.',
    );
  }

  const safety = prediction.safetyFlags || {};
  const stats = prediction.stats || {};
  const st = prediction.symptoThermal || null;
  const dailyLogs = options.dailyLogs ?? prediction._dailyLogs ?? null;
  const signals = findRecentLogSignals(dailyLogs, targetD);

  // 1. Suppressed ovulation / life-stage modes — ovulation & fertile windows disabled
  if (safety.suppressOvulation || !prediction.fertileRange || !prediction.ovulationRange) {
    if (safety.isPregnant) {
      return mk(
        'uncertain',
        'pregnant',
        'Fertility and cycle estimates are paused during Pregnancy mode.',
        'تخمین‌های باروری و چرخه در حالت بارداری متوقف شده‌اند.',
        true,
      );
    }
    if (safety.isHormonalContraception) {
      return mk(
        'uncertain',
        'hormonal_contraception',
        'Natural ovulation tracking is disabled while hormonal contraception is active; follow guidance for your method.',
        'پیش‌بینی تخمک‌گذاری در روش‌های هورمونی غیرفعال است؛ بر اساس راهنمای روش خود عمل کنید.',
        true,
      );
    }
    if (safety.isPostpartum || safety.isBreastfeeding) {
      return mk(
        'uncertain',
        safety.isBreastfeeding ? 'breastfeeding' : 'postpartum',
        'Ovulation can return unpredictably before your first postpartum bleeding — fertility is marked uncertain (never rely on estimates for contraception).',
        'تخمک‌گذاری پیش از اولین خونریزی پس از زایمان یا در شیردهی می‌تواند غیرقابل‌پیش‌بینی بازگردد؛ سطح باروری نامطمئن است.',
        true,
      );
    }
    return mk(
      'uncertain',
      'suppressed',
      'Fertility estimation is disabled for the active profile state.',
      'برآورد باروری برای وضعیت فعلی پروفایل غیرفعال است.',
      true,
    );
  }

  // 2. Active physiological biomarkers override calendar safety upward (never downward)
  if (signals.recentPositiveLh) {
    return mk(
      'high',
      'lh_surge',
      'A recent positive LH test suggests ovulation may occur within ~12–36 hours (not contraception).',
      'نتیجه مثبت اخیر تست LH نشان‌دهنده احتمال تخمک‌گذاری طی حدود ۱۲ تا ۳۶ ساعت آینده است.',
    );
  }
  if (signals.peakMucusToday) {
    return mk(
      'high',
      'fertile_mucus',
      'Fertile cervical fluid logged today indicates higher fertility potential.',
      'ثبت ترشحات بارور امروز نشان‌دهنده احتمال بالای باروری است.',
    );
  }

  // Contradiction check: temperature shift seen without Sensiplan double-check agreement,
  // or fertile cervical fluid logged when outside predicted fertile window / after shift.
  const hasPartialTempShift = Boolean(st?.available && (st?.temperature?.shift?.detected || st?.tempShiftDetected) && !st?.ovulationConfirmed);
  const fStart = prediction.fertileRange.start;
  const fEnd = prediction.fertileRange.end;
  const ovStart = prediction.ovulationRange.start;
  const ovEnd = prediction.ovulationRange.end;
  const tMs = targetD.getTime();

  const inOvRange = tMs >= ovStart.getTime() && tMs <= ovEnd.getTime();
  const inFertileRange = tMs >= fStart.getTime() && tMs <= fEnd.getTime();

  if (signals.fertileMucusToday) {
    return mk(
      inOvRange ? 'high' : 'high',
      inFertileRange ? 'fertile_mucus_window' : 'contradictory_fertile_mucus',
      'Fertile cervical fluid is logged — treating today as high fertility regardless of calendar stage.',
      'ثبت ترشحات دهانه رحم نشان‌دهنده احتمال باروری است و سطح بالا در نظر گرفته می‌شود.',
    );
  }

  if (hasPartialTempShift && !inFertileRange) {
    return mk(
      'uncertain',
      'contradictory_signals',
      'Temperature shift and cervical observations do not yet agree, so fertility remains uncertain.',
      'داده‌های دما و ترشحات هنوز هم‌خوانی کامل ندارند؛ بنابراین سطح باروری نامطمئن است.',
    );
  }

  // 3. Inside predicted ovulation / fertile windows
  if (inOvRange) {
    return mk(
      'high',
      'ovulation_window',
      'Inside the estimated ovulation window; calendar estimates are not contraception.',
      'در بازه تخمینی تخمک‌گذاری قرار دارید؛ تخمین تقویمی روش پیشگیری نیست.',
    );
  }

  if (inFertileRange) {
    const peakBufferStart = addDays(ovStart, -2).getTime();
    const peakBufferEnd = addDays(ovEnd, 1).getTime();
    if (tMs >= peakBufferStart && tMs <= peakBufferEnd) {
      return mk(
        'high',
        'fertile_peak_window',
        'Close to the estimated ovulation window; fertility is likely elevated.',
        'نزدیک به بازه تخمینی تخمک‌گذاری هستید و احتمال باروری بالا تخمین زده می‌شود.',
      );
    }
    return mk(
      'medium',
      'fertile_window',
      'Inside the outer estimated fertile window; sperm survival can overlap ovulation.',
      'در بخش ابتدایی پنجره باروری تخمینی هستید؛ احتمال هم‌زمانی وجود دارد.',
    );
  }

  // 4. Outside predicted fertile range: check uncertainty / irregularity / insufficient data
  const cf = prediction.confidenceFactors || {};
  const cannotBeLow =
    (stats.validCycleCount || 0) < 3 ||
    Boolean(cf.hasApproximateData) ||
    Boolean(stats.userReportedIrregular) ||
    Boolean(stats.statisticallyIrregular) ||
    Boolean(stats.patternShiftDetected) ||
    Boolean(safety.isPcos) ||
    Boolean(prediction.isLate);

  if (cannotBeLow) {
    let reasonKey = 'uncertain_cycle';
    let explanationEn = 'Cycle history is still limited or variable, so non-fertile days cannot be reliably assumed.';
    let explanationFa = 'اطلاعات چرخه محدود یا متغیر است؛ روزهای خارج از پنجره نیز نامطمئن محسوب می‌شوند.';
    if (safety.isPcos) {
      reasonKey = 'pcos_variability';
      explanationEn = 'With PCOS, ovulation timing can shift unpredictably — days outside the estimated window remain uncertain.';
      explanationFa = 'با وجود PCOS زمان تخمک‌گذاری می‌تواند به‌طور غیرقابل‌پیش‌بینی جابه‌جا شود؛ این روز نامطمئن است.';
    } else if (prediction.isLate) {
      reasonKey = 'late_period';
      explanationEn = 'Your period is past its estimated window; late ovulation cannot be ruled out.';
      explanationFa = 'پریود از بازه تخمینی گذشته است و امکان تخمک‌گذاری دیرهنگام منتفی نیست.';
    } else if ((stats.validCycleCount || 0) < 3) {
      reasonKey = 'insufficient_data';
      explanationEn = 'Fewer than 3 exact completed cycles are logged, so calendar fertility outside the window stays uncertain.';
      explanationFa = 'کمتر از ۳ چرخه کامل دقیق ثبت شده است؛ بنابراین سطح باروری در این روز نامطمئن است.';
    } else if (stats.userReportedIrregular || stats.statisticallyIrregular) {
      reasonKey = 'irregular_cycle';
      explanationEn = 'Cycle lengths vary too widely to treat any day as low fertility from calendar math alone.';
      explanationFa = 'نوسان طول چرخه‌ها بالاست و نمی‌توان هیچ روزی را صرفاً با تقویم کم‌احتمال دانست.';
    }
    return mk('uncertain', reasonKey, explanationEn, explanationFa);
  }

  // 5. Regular history (n >= 3 exact, regular, no PCOS, not late)
  if (tMs < fStart.getTime()) {
    const cycleDay = diffDays(prediction.lastStart, targetD) + 1;
    const minObserved = stats.minLength || 28;
    const safeEarlyDays = minObserved >= 25 ? Math.min(4, Math.max(0, minObserved - 22)) : 0;
    if (cycleDay >= 1 && cycleDay <= safeEarlyDays) {
      return mk(
        'low',
        'early_cycle_regular',
        'Early cycle day with consistent >=25d history and no fertile signs logged; still not guaranteed contraception.',
        'روزهای ابتدایی چرخه با سابقه منظم و بدون علائم بارور؛ با این حال روش پیشگیری قطعی نیست.',
      );
    }
    return mk(
      'medium',
      'pre_fertile_transition',
      'Approaching the fertile window; early ovulation cannot be excluded by calendar math alone.',
      'نزدیک به پنجره باروری؛ با تقویم به‌تنهایی نمی‌توان تخمک‌گذاری زودرس را رد کرد.',
    );
  }

  // Past estimated fertile window
  if (st?.available && st?.ovulationConfirmed && st?.phaseKey === 'postOvulatory') {
    return mk(
      'low',
      'sympto_post_ovulatory',
      'Temperature rise and cervical observations agree that ovulation has likely passed (still not a contraception guarantee).',
      'افزایش دما و ترشحات نشان می‌دهند تخمک‌گذاری احتمالاً گذشته است (جایگزین پیشگیری مطمئن نیست).',
    );
  }

  return mk(
    'uncertain',
    'unconfirmed_luteal',
    'Estimated post-ovulatory days, but ovulation is not confirmed by temperature/fluid tracking so late ovulation remains possible.',
    'روزهای تخمینی پس از تخمک‌گذاری؛ بدون پایش دما و ترشحات، امکان تخمک‌گذاری دیرهنگام همچنان هست.',
  );
}

export function predictCycle(periodsInput, options = {}) {
  const {
    today = new Date(),
    isTeen = false,
    isPregnant = false,
    mode = 'tracking',
    contraceptionType = null,
    hormonalContraception = undefined,
    postpartum = false,
    isPostpartum = false,
    breastfeeding = false,
    isBreastfeeding = false,
    pcosDiagnosed = false,
    pcos = false,
    userTypicalLength: rawTypicalLength = null,
    typicalCycleLength = null,
    isApproximate: rawIsApproximate = false,
    isApproximatePeriod = false,
    periodFrequency = null,
    dailyLogs = null,
    secondarySymptom = 'mucus',
  } = options;

  const isHormonal = isHormonalContraceptionActive({ mode, contraceptionType, hormonalContraception });
  const isPostpartumActive = Boolean(postpartum || isPostpartum || mode === 'postpartum');
  const isBreastfeedingActive = Boolean(breastfeeding || isBreastfeeding);
  const isPcosActive = Boolean(pcosDiagnosed || pcos);
  const isPregnantActive = Boolean(isPregnant || mode === 'pregnancy');
  const suppressOvulationAndFertility =
    isPregnantActive || isHormonal || isPostpartumActive || isBreastfeedingActive;

  const safetyFlags = {
    isPregnant: isPregnantActive,
    isHormonalContraception: isHormonal,
    isPostpartum: isPostpartumActive,
    isBreastfeeding: isBreastfeedingActive,
    isPcos: isPcosActive,
    suppressOvulation: suppressOvulationAndFertility,
    lowConfidencePeriod: Boolean(isBreastfeedingActive || isPcosActive),
  };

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

  const assessed = buildConfidenceAssessment(stats, hasApproximate);
  let confidence = assessed.confidence;
  const confidenceFactors = {
    ...assessed.confidenceFactors,
    isLowConfidenceFlag: Boolean(isBreastfeedingActive || isPcosActive),
  };

  const baseSpread = n >= 3
    ? stats.spread
    : n === 2
      ? Math.max(5.0, stats.spread, periodFrequency === 'irregular' ? 7.0 : 0)
      : (periodFrequency === 'irregular' ? 7.0 : 5.0);
  const shiftPadding = stats.patternShiftDetected ? 2.0 : 0;
  let spreadDays = Math.max(2, Math.round(baseSpread + shiftPadding));
  if (isBreastfeedingActive || isPcosActive) {
    spreadDays = Math.max(spreadDays + 3, 7);
    confidence = n === 0 ? 'very low' : 'low';
  }
  if (isHormonal || isPostpartumActive || isPregnantActive) {
    confidence = 'very low';
  }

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

  let ovulationRange = null;
  let ovulationPoint = null;
  let fertileRange = null;

  if (!suppressOvulationAndFertility) {
    // Ovulation prediction counted backwards from nextPeriodPoint
    ovulationPoint = addDays(nextPeriodPoint, -lutealDays);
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
    ovulationRange = { start: ovStart, end: ovEnd };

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
    fertileRange = { start: fStart, end: fEnd };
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
  if (daysSinceLast >= 90 && !isPregnantActive) {
    clinicalNotes.push(
      "It has been 90+ days since your last logged period. If you haven't logged recently, please update your log. If your period hasn't arrived, consider consulting a healthcare professional.",
    );
  }
  if (!stats.isRegular && stats.regularityNote) {
    clinicalNotes.push(stats.regularityNote);
  }
  if (isBreastfeedingActive) {
    clinicalNotes.push(
      'Low-confidence prediction: Breastfeeding suppresses or varies ovulation and cycle timing; ovulation/fertile estimates are disabled and period windows are widened.',
    );
    confidenceFactors.summaryEn =
      'Low-confidence prediction: Breastfeeding makes bleeding return variable (ovulation estimates disabled).';
    confidenceFactors.summaryFa =
      'پیش‌بینی کم‌اعتماد: در دوران شیردهی بازگشت و نظم پریود بسیار متغیر است (تخمین تخمک‌گذاری غیرفعال شد).';
  } else if (isPcosActive) {
    clinicalNotes.push(
      'Low-confidence prediction: PCOS often causes irregular ovulation and wider cycle variation, so the period window is widened.',
    );
    confidenceFactors.summaryEn =
      'Low-confidence prediction: PCOS increases cycle variability, so estimated windows are intentionally widened.';
    confidenceFactors.summaryFa =
      'پیش‌بینی کم‌اعتماد: در PCOS نوسان چرخه بیشتر است و بازه پیش‌بینی عمداً پهن‌تر در نظر گرفته شد.';
  } else if (isHormonal) {
    confidenceFactors.summaryEn =
      'Natural ovulation and fertile estimates are disabled while hormonal contraception is active.';
    confidenceFactors.summaryFa =
      'در زمان استفاده از روش پیشگیری هورمونی، تخمین تخمک‌گذاری و پنجره باروری غیرفعال است.';
  } else if (isPostpartumActive) {
    confidenceFactors.summaryEn =
      'Ovulation and fertile estimates are disabled during postpartum recovery until natural cycles stabilize.';
    confidenceFactors.summaryFa =
      'در دوران پس از زایمان، تخمین تخمک‌گذاری و پنجره باروری غیرفعال است.';
  }

  const predictedMenses = buildDripPredictedMenses(lastStart, stats.cycleLengths);

  const symptoThermal = !suppressOvulationAndFertility && Array.isArray(dailyLogs) && dailyLogs.length > 0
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

  let pmsRange = null;
  if (!suppressOvulationAndFertility && fertileRange) {
    const rawPmsStart = addDays(nextPeriodPoint, -5);
    const pmsEnd = addDays(nextPeriodPoint, -1);
    const minAfterFertile = addDays(fertileRange.end, 1);
    const pmsStart = rawPmsStart.getTime() < minAfterFertile.getTime() ? minAfterFertile : rawPmsStart;
    if (pmsStart.getTime() <= pmsEnd.getTime()) {
      pmsRange = { start: pmsStart, end: pmsEnd };
    }
  }

  const estimates = {
    nextPeriodRange: { start: nextPeriodStart, end: nextPeriodEnd },
    nextPeriodPoint,
    ovulationRange,
    ovulationPoint,
    fertileRange,
    pmsRange,
    lutealDays,
    predictedMenses,
    isCalendarEstimateOnly: !(symptoThermal?.available && symptoThermal?.ovulationConfirmed),
    isSuppressed: suppressOvulationAndFertility,
  };

  const result = {
    today: todayUtc,
    lastStart,
    nextPeriodRange: estimates.nextPeriodRange,
    nextPeriodPoint,
    predictedMenses,
    ovulationRange,
    ovulationPoint,
    fertileRange,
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
    safetyFlags,
    _dailyLogs: dailyLogs || null,
  };

  const fertilityAssessment = assessDailyFertility(result, todayUtc, { dailyLogs });
  result.fertilityLevel = fertilityAssessment.level;
  result.fertilityAssessment = fertilityAssessment;
  estimates.fertilityLevel = fertilityAssessment.level;
  estimates.fertilityAssessment = fertilityAssessment;
  delete result._dailyLogs;

  return result;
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

  if (pred.safetyFlags?.suppressOvulation) {
    if (pred.isLate) {
      return { name: 'Late Period', description: `${pred.daysLate} day(s) past estimated range.` };
    }
    return {
      name: 'Tracking',
      description: pred.confidenceFactors?.summaryEn || 'Ovulation estimates are disabled for your current profile mode.',
    };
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
