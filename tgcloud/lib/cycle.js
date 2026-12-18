// tgcloud/lib/cycle.js — Renewed menstrual cycle engine combining drip & sympto with Orbit's hybrid prediction API.

import { getCycleLengthStats } from './cycle_length.js';
import getNfpMucus, { mapOrbitMucusToNfp } from './nfp_mucus.js';
import createDripCycleEngine, { maybeSetNewCycleStart } from './drip_cycle.js';
import getSymptoThermalStatus from './sympto/index.js';
import {
  buildDripDaysFromOrbit,
  evaluateSymptoThermalForUser,
  extractPersonalLutealLengths,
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
  extractPersonalLutealLengths,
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

/**
 * Central pure suppression helper shared by ring, UI cards, insights, and reminders.
 * Returns detailed suppression state flags plus combined boolean `suppressed`.
 */
export function getPredictionSuppression(user = {}, options = {}) {
  const { includePcos = false } = options;
  const paused = Boolean(user?.predictionsPaused);
  const pregnant = Boolean(user?.isPregnant || user?.mode === 'pregnancy');
  const postpartum = Boolean(user?.postpartum || user?.isPostpartum || user?.mode === 'postpartum');
  const breastfeeding = Boolean(user?.breastfeeding || user?.isBreastfeeding);
  const hormonalContraception = isHormonalContraceptionActive({
    mode: user?.mode,
    contraceptionType: user?.contraceptionType,
    hormonalContraception: user?.hormonalContraception,
  });
  const pcos = Boolean(user?.pcosDiagnosed || user?.pcos);

  const reasons = [];
  if (paused) reasons.push('paused');
  if (pregnant) reasons.push('pregnant');
  if (postpartum) reasons.push('postpartum');
  if (breastfeeding) reasons.push('breastfeeding');
  if (hormonalContraception) reasons.push('hormonal_contraception');
  if (includePcos && pcos) reasons.push('pcos');

  return {
    suppressed: reasons.length > 0,
    paused,
    pregnant,
    postpartum,
    breastfeeding,
    hormonalContraception,
    pcos,
    reasons,
  };
}

/**
 * Returns true if cycle/ovulation predictions should be suppressed for this user profile.
 */
export function isPredictionSuppressed(user = {}, options = {}) {
  return getPredictionSuppression(user, options).suppressed;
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
          id: item.id ?? null,
          startDate: formatISODate(d),
          date: d,
          isApproximate: Boolean(item.isApproximate),
          endDate: item.endDate || null,
          gapStatus: item.gapStatus || null,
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
        id: existing.id ?? entry.id,
        endDate: existing.endDate || entry.endDate,
        isApproximate: existing.isApproximate && entry.isApproximate,
        gapStatus: existing.gapStatus || entry.gapStatus || null,
      });
    }
  }

  return Array.from(byStart.values()).sort((a, b) => a.date.getTime() - b.date.getTime());
}

export function detectSuspiciousGaps(periodsInput, options = {}) {
  const { maxValidLength = 90, userTypicalLength = null } = options;
  const normalized = normalizePeriods(periodsInput);
  if (normalized.length < 2) return [];

  const exactCandidates = [];
  for (let i = 1; i < normalized.length; i++) {
    const prev = normalized[i - 1];
    const curr = normalized[i];
    const len = diffDays(prev.date, curr.date);
    if (prev.isApproximate || curr.isApproximate) continue;
    if (len < 10 || len > maxValidLength) continue;
    exactCandidates.push({ index: i, prev, curr, len });
  }

  const suspicious = [];
  for (const item of exactCandidates) {
    const status = item.curr.gapStatus;
    if (status === 'none_missed' || status === 'missed_confirmed') continue;

    if (status === 'pending') {
      const midDays = Math.round(item.len / 2);
      suspicious.push({
        periodId: item.curr.id ?? null,
        prevStart: item.prev.startDate,
        currStart: item.curr.startDate,
        gapDays: item.len,
        ratio: null,
        status: 'pending',
        suggestedMidpoint: formatISODate(addDays(item.prev.date, midDays)),
      });
      continue;
    }
    if (status === 'unknown') continue;

    const others = exactCandidates
      .filter((o) => o.index !== item.index && o.curr.gapStatus !== 'pending' && o.curr.gapStatus !== 'unknown')
      .map((o) => o.len);

    let refMedian = null;
    if (others.length >= 2) {
      const otherStats = getCycleLengthStats(others);
      refMedian = otherStats.median;
      // Only flag isolated ~2x jumps, not persistently wide alternating cycles
      if (others.some((x) => x >= 1.45 * refMedian)) {
        continue;
      }
    } else if (others.length === 1 && userTypicalLength && userTypicalLength >= 20 && userTypicalLength <= 45) {
      refMedian = (others[0] + Number(userTypicalLength)) / 2;
    } else if (others.length === 1 && others[0] >= 20 && others[0] <= 45) {
      refMedian = others[0];
    }

    if (refMedian && refMedian >= 18) {
      const ratio = item.len / refMedian;
      if (ratio >= 1.8 && ratio <= 2.2) {
        const midDays = Math.round(item.len / 2);
        suspicious.push({
          periodId: item.curr.id ?? null,
          prevStart: item.prev.startDate,
          currStart: item.curr.startDate,
          gapDays: item.len,
          ratio: Math.round(ratio * 100) / 100,
          status: 'pending',
          suggestedMidpoint: formatISODate(addDays(item.prev.date, midDays)),
        });
      }
    }
  }

  return suspicious;
}

export function calculateCycleLengths(periods) {
  const normalized = normalizePeriods(periods);
  const lengths = [];
  for (let i = 1; i < normalized.length; i++) {
    lengths.push(diffDays(normalized[i - 1].date, normalized[i].date));
  }
  return lengths;
}

const DEFAULT_HALF_LIFE_CYCLES = 4;
const DEFAULT_LUTEAL_VARIANCE = 2.25; // SD ~ 1.5 days (biological prior)
const MEASURED_LUTEAL_PRIOR_VAR = 4.0; // SD = 2.0 days (includes FHM-1 detection noise)
const EMPIRICAL_QUANTILE_MIN_N = 6;
const CALIBRATION_MIN_N = 6;
export const CALIBRATION_ENABLED = false;
const DEFAULT_QUANTILE_LOW = 0.10;
const DEFAULT_QUANTILE_HIGH = 0.90;

// Two-sided 80% (one-sided p=0.90) Student-t critical values by degrees of freedom
function studentTQuantile90(df) {
  const table = {
    1: 3.0777, 2: 1.8856, 3: 1.6377, 4: 1.5332, 5: 1.4759,
    6: 1.4398, 7: 1.4149, 8: 1.3968, 9: 1.3830, 10: 1.3722,
    11: 1.3634, 12: 1.3562, 13: 1.3502, 14: 1.3450, 15: 1.3406,
    16: 1.3368, 17: 1.3334, 18: 1.3304, 19: 1.3277, 20: 1.3253,
    25: 1.3163, 30: 1.3104,
  };
  const d = Math.max(1, Math.round(df));
  if (table[d]) return table[d];
  if (d > 30) return 1.2816;
  if (d > 25) return 1.3104;
  return 1.3163;
}

export const GROUP_CYCLE_PRIORS = {
  adult: {
    group: 'adult',
    mean: 28.0,
    priorSd: 3.2,
    defaultObsSd: 3.2,
    normMin: 24,
    normMax: 38,
  },
  teen: {
    group: 'teen',
    mean: 31.0,
    priorSd: 4.5,
    defaultObsSd: 4.5,
    normMin: 21,
    normMax: 45,
  },
  perimenopause: {
    group: 'perimenopause',
    mean: 33.0,
    priorSd: 6.5,
    defaultObsSd: 6.5,
    normMin: 21,
    normMax: 60,
  },
};

export function resolveGroupPrior({ isTeen = false, mode = 'tracking', ageGroup = null } = {}) {
  if (ageGroup && GROUP_CYCLE_PRIORS[ageGroup]) return GROUP_CYCLE_PRIORS[ageGroup];
  if (mode === 'perimenopause') return GROUP_CYCLE_PRIORS.perimenopause;
  if (isTeen) return GROUP_CYCLE_PRIORS.teen;
  return GROUP_CYCLE_PRIORS.adult;
}

export function computeExponentialWeights(count, halfLifeCycles = DEFAULT_HALF_LIFE_CYCLES) {
  if (!Number.isFinite(count) || count <= 0) {
    return { weights: [], effectiveSampleSize: 0, v2: 1 };
  }
  const hl = Math.max(0.5, Number(halfLifeCycles) || DEFAULT_HALF_LIFE_CYCLES);
  const raw = [];
  let sum = 0;
  for (let i = 0; i < count; i++) {
    const age = (count - 1) - i;
    const w = Math.pow(0.5, age / hl);
    raw.push(w);
    sum += w;
  }
  const weights = raw.map((w) => w / sum);
  const v2 = weights.reduce((acc, w) => acc + (w * w), 0);
  const effectiveSampleSize = v2 > 0 ? 1 / v2 : count;
  return { weights, effectiveSampleSize, v2 };
}

export function weightedMedian(values, weights) {
  if (!Array.isArray(values) || values.length === 0) return null;
  if (values.length === 1) return values[0];
  const pairs = values
    .map((v, i) => ({ v, w: weights[i] ?? 0 }))
    .sort((a, b) => a.v - b.v);
  let cum = 0;
  for (let i = 0; i < pairs.length; i++) {
    const prevCum = cum;
    cum += pairs[i].w;
    if (cum >= 0.5) {
      if (i > 0 && Math.abs(prevCum - 0.5) < 1e-9) {
        return (pairs[i - 1].v + pairs[i].v) / 2;
      }
      return pairs[i].v;
    }
  }
  return pairs[pairs.length - 1].v;
}

export function weightedMeanAndVariance(values, weights, defaultVariance = 10.24) {
  const n = values.length;
  if (n === 0) return { mean: null, variance: defaultVariance, sd: Math.sqrt(defaultVariance) };
  if (n === 1) return { mean: values[0], variance: defaultVariance, sd: Math.sqrt(defaultVariance) };
  const mean = values.reduce((acc, v, i) => acc + v * weights[i], 0);
  const v2 = weights.reduce((acc, w) => acc + w * w, 0);
  const sqDiffSum = values.reduce((acc, v, i) => acc + weights[i] * ((v - mean) ** 2), 0);
  const denom = 1 - v2;
  const variance = denom > 1e-6 ? sqDiffSum / denom : sqDiffSum;
  return { mean, variance, sd: Math.sqrt(Math.max(0, variance)) };
}

// Acklam inverse standard normal CDF (accurate ~1e-9, zero dependencies)
export function normalQuantile(p) {
  if (p <= 0) return -6;
  if (p >= 1) return 6;
  if (p === 0.5) return 0;

  const a = [-3.969683028665376e+01, 2.209460984245205e+02, -2.759285104469687e+02, 1.383577518672690e+02, -3.066479806614716e+01, 2.506628277459239e+00];
  const b = [-5.447609879822406e+01, 1.615858368580409e+02, -1.556989798598866e+02, 6.680131188771972e+01, -1.328068155288572e+01];
  const c = [-7.784894002430293e-03, -3.223964580411365e-01, -2.400758277161838e+00, -2.549732539343734e+00, 4.374664141464968e+00, 2.938163982698783e+00];
  const d = [7.784695709041462e-03, 3.224671290700398e-01, 2.445134137142996e+00, 3.754408661907416e+00];

  const pLow = 0.02425;
  const pHigh = 1 - pLow;
  if (p < pLow) {
    const q = Math.sqrt(-2 * Math.log(p));
    return (((((c[0] * q + c[1]) * q + c[2]) * q + c[3]) * q + c[4]) * q + c[5]) /
      ((((d[0] * q + d[1]) * q + d[2]) * q + d[3]) * q + 1);
  }
  if (p <= pHigh) {
    const q = p - 0.5;
    const r = q * q;
    return ((((((a[0] * r + a[1]) * r + a[2]) * r + a[3]) * r + a[4]) * r + a[5]) * q) /
      (((((b[0] * r + b[1]) * r + b[2]) * r + b[3]) * r + b[4]) * r + 1);
  }
  const q = Math.sqrt(-2 * Math.log(1 - p));
  return -(((((c[0] * q + c[1]) * q + c[2]) * q + c[3]) * q + c[4]) * q + c[5]) /
    ((((d[0] * q + d[1]) * q + d[2]) * q + d[3]) * q + 1);
}

export function shiftedLogNormalQuantile(mean, variance, p, shift = 12) {
  const shiftedMean = Math.max(1.0, mean - shift);
  const v = Math.max(0.25, variance);
  const sigma2 = Math.log(1 + (v / (shiftedMean * shiftedMean)));
  const sigma = Math.sqrt(sigma2);
  const mu = Math.log(shiftedMean) - 0.5 * sigma2;
  return shift + Math.exp(mu + normalQuantile(p) * sigma);
}

export function weightedEmpiricalQuantile(values, weights, p) {
  if (!Array.isArray(values) || values.length === 0) return null;
  if (values.length === 1) return values[0];
  const pairs = values
    .map((v, i) => ({ v, w: weights[i] ?? 0 }))
    .sort((a, b) => a.v - b.v);
  const points = [];
  let cum = 0;
  for (const pair of pairs) {
    const mid = cum + (0.5 * pair.w);
    points.push({ q: mid, v: pair.v });
    cum += pair.w;
  }
  if (p <= points[0].q) return points[0].v;
  const last = points[points.length - 1];
  if (p >= last.q) return last.v;
  for (let i = 1; i < points.length; i++) {
    if (p <= points[i].q) {
      const span = points[i].q - points[i - 1].q;
      if (span <= 1e-9) return points[i].v;
      const alpha = (p - points[i - 1].q) / span;
      return points[i - 1].v + alpha * (points[i].v - points[i - 1].v);
    }
  }
  return last.v;
}

export function computeAsymmetricInterval({
  pointDays,
  mean,
  predictiveVar,
  values = [],
  weights = [],
  minShift = 12,
  qLow = DEFAULT_QUANTILE_LOW,
  qHigh = DEFAULT_QUANTILE_HIGH,
  minHalfWidth = 2,
  empiricalThreshold = EMPIRICAL_QUANTILE_MIN_N,
  padding = 0,
  forceParametric = false,
}) {
  const useEmpirical = !forceParametric && Array.isArray(values) && values.length >= empiricalThreshold;
  let rawLow;
  let rawHigh;
  let method;
  if (useEmpirical) {
    rawLow = weightedEmpiricalQuantile(values, weights, qLow);
    rawHigh = weightedEmpiricalQuantile(values, weights, qHigh);
    method = 'weighted_empirical';
  } else {
    rawLow = shiftedLogNormalQuantile(mean, predictiveVar, qLow, minShift);
    rawHigh = shiftedLogNormalQuantile(mean, predictiveVar, qHigh, minShift);
    method = 'shifted_log_normal';
  }

  const nObs = Array.isArray(values) ? values.length : 0;
  const infl = useEmpirical && nObs > 1 ? Math.sqrt((nObs + 1) / (nObs - 1)) : 1;
  let lowerDays = Math.round(pointDays - (pointDays - rawLow) * infl) - padding;
  let upperDays = Math.round(pointDays + (rawHigh - pointDays) * infl) + padding;

  if (lowerDays > pointDays - minHalfWidth) {
    lowerDays = pointDays - minHalfWidth;
  }
  if (upperDays < pointDays + minHalfWidth) {
    upperDays = pointDays + minHalfWidth;
  }
  return {
    lowerDays,
    upperDays,
    lowerOffset: Math.max(0, pointDays - lowerDays),
    upperOffset: Math.max(0, upperDays - pointDays),
    method,
    rawLow,
    rawHigh,
  };
}

export function computeCycleStats(periodsInput, options = {}) {
  const {
    isTeen = false,
    mode = 'tracking',
    ageGroup = null,
    halfLifeCycles = DEFAULT_HALF_LIFE_CYCLES,
    maxValidLength = 90,
    userTypicalLength = undefined,
    periodFrequency = null,
    lutealVariance = DEFAULT_LUTEAL_VARIANCE,
  } = options;

  const normalized = normalizePeriods(periodsInput);
  if (normalized.length === 0) {
    throw new Error('At least one period start date is required');
  }

  const lastPeriod = normalized[normalized.length - 1];
  const lastStart = lastPeriod.date;

  const suspiciousGaps = detectSuspiciousGaps(normalized, { maxValidLength, userTypicalLength });
  const suspiciousCurrSet = new Set(suspiciousGaps.map((g) => g.currStart));

  const rawLengths = [];
  const validLengths = [];
  const outliers = [];
  let approximateIntervalCount = 0;
  let excludedGapCount = 0;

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
    } else if (
      curr.gapStatus === 'pending' ||
      curr.gapStatus === 'unknown' ||
      curr.gapStatus === 'missed_confirmed' ||
      suspiciousCurrSet.has(curr.startDate)
    ) {
      excludedGapCount++;
    } else {
      validLengths.push(len);
    }
  }

  const totalCycleCount = rawLengths.length;
  const n = validLengths.length;
  const groupPrior = resolveGroupPrior({ isTeen, mode, ageGroup });

  const explicitPrior =
    userTypicalLength != null && userTypicalLength >= 20 && userTypicalLength <= 60
      ? Number(userTypicalLength)
      : null;

  // Preserve explicit irregular/null behavior:
  // - periodFrequency === 'irregular' never shrinks toward a fixed number
  // - direct calls passing explicit userTypicalLength: null (without teen/perimenopause/ageGroup/regular) disable shrinkage
  const passedExplicitNullWithoutGroup =
    Object.prototype.hasOwnProperty.call(options, 'userTypicalLength') &&
    options.userTypicalLength === null &&
    !ageGroup &&
    !isTeen &&
    mode === 'tracking' &&
    periodFrequency !== 'regular';
  const disablePriorShrinkage = periodFrequency === 'irregular' || passedExplicitNullWithoutGroup;

  let recentMean = null;
  let earlierMean = null;
  let trendDelta = 0;
  let patternShiftDetected = false;

  if (n >= 4) {
    const recentSlice = validLengths.slice(-2);
    const earlierSlice = validLengths.slice(0, n - 2);
    recentMean = Math.round((recentSlice.reduce((a, b) => a + b, 0) / recentSlice.length) * 10) / 10;
    earlierMean = Math.round((earlierSlice.reduce((a, b) => a + b, 0) / earlierSlice.length) * 10) / 10;
    trendDelta = Math.round((recentMean - earlierMean) * 10) / 10;
    const sustainedLonger = Math.min(...recentSlice) > earlierMean + 3;
    const sustainedShorter = Math.max(...recentSlice) < earlierMean - 3;
    if (Math.abs(trendDelta) >= 6 && (sustainedLonger || sustainedShorter)) {
      patternShiftDetected = true;
    }
  }

  const effectiveHalfLife = patternShiftDetected ? Math.min(2, halfLifeCycles / 2) : halfLifeCycles;
  const { weights, effectiveSampleSize } = computeExponentialWeights(n, effectiveHalfLife);

  const priorMean = explicitPrior ?? groupPrior.mean;
  const priorVar = groupPrior.priorSd ** 2;
  const defaultObsVar = groupPrior.defaultObsSd ** 2;

  let typical = explicitPrior ?? groupPrior.mean;
  let median = null;
  let mean = null;
  let weightedMean = null;
  let minLength = null;
  let maxLength = null;
  let spread = 5.0;
  let weightedVariance = defaultObsVar;
  let predictiveVar = priorVar;
  let posteriorSd = groupPrior.priorSd;

  if (n === 0) {
    const coldPriorSd = explicitPrior != null && periodFrequency !== 'irregular' ? 2.4 : groupPrior.priorSd;
    typical = explicitPrior ?? (isTeen ? 31 : mode === 'perimenopause' ? 33 : 28);
    spread = periodFrequency === 'irregular' ? 7.0 : 5.0;
    posteriorSd = coldPriorSd;
    predictiveVar = periodFrequency === 'irregular' ? 49.0 : (coldPriorSd ** 2);
  } else {
    const dripStats = getCycleLengthStats(validLengths);
    mean = dripStats.mean;
    minLength = dripStats.minimum;
    maxLength = dripStats.maximum;

    const weightedStats = weightedMeanAndVariance(validLengths, weights, defaultObsVar);
    weightedMean = Math.round(weightedStats.mean * 100) / 100;
    median = weightedMedian(validLengths, weights);

    if (n === 1) {
      weightedVariance = defaultObsVar;
      spread = 4.0;
      if (disablePriorShrinkage) {
        typical = validLengths[0];
        predictiveVar = defaultObsVar * 1.5;
      } else {
        const wPrior = defaultObsVar / priorVar; // = 1.0 when priorSd === defaultObsSd
        typical = ((wPrior * priorMean) + (effectiveSampleSize * weightedStats.mean)) / (wPrior + effectiveSampleSize);
        const postMeanVar = (defaultObsVar * priorVar) / (defaultObsVar + priorVar);
        predictiveVar = postMeanVar + defaultObsVar;
      }
    } else {
      weightedVariance = weightedStats.variance;
      spread = Math.round(weightedStats.sd * 100) / 100;

      // Empirical-Bayes variance pooling with nu_0 = 3 prior degrees of freedom
      const nu0 = 3;
      const pooledObsVar =
        ((nu0 * defaultObsVar) + (Math.max(0, effectiveSampleSize - 1) * weightedVariance)) /
        (nu0 + Math.max(0, effectiveSampleSize - 1));

      if (disablePriorShrinkage) {
        typical = n === 2 ? mean : median;
        predictiveVar = Math.max(pooledObsVar, weightedVariance) * (1 + (1 / Math.max(1, effectiveSampleSize)));
      } else {
        const wPrior = pooledObsVar / priorVar;
        const postWeightSum = wPrior + effectiveSampleSize;
        typical = ((wPrior * priorMean) + (effectiveSampleSize * weightedStats.mean)) / postWeightSum;
        const postMeanVar = pooledObsVar / postWeightSum;
        predictiveVar = pooledObsVar + postMeanVar;
      }
    }
    typical = Math.round(typical * 10) / 10;
    posteriorSd = Math.round(Math.sqrt(Math.max(0.25, predictiveVar)) * 100) / 100;
  }

  if (patternShiftDetected) {
    predictiveVar += 9.0; // additional variance uncertainty under recent pattern shift
  }

  const normMin = groupPrior.normMin;
  const normMax = groupPrior.normMax;

  const userReportedIrregular = periodFrequency === 'irregular';
  let statisticallyIrregular = false;
  let regularityNote = null;

  if (n >= 3) {
    const outsideNorm = validLengths.filter((x) => x < normMin || x > normMax).length;
    if (spread > 7.0 || outsideNorm > n / 2) {
      statisticallyIrregular = true;
      regularityNote = mode === 'perimenopause'
        ? `Your recent cycles vary (±${Math.round(spread)} days), which is common during perimenopause. Tracking helps spot long-term shifts.`
        : `Your cycles show higher variability (±${Math.round(spread)} days) or fall outside the typical ${normMin}–${normMax} day range. Discussing your pattern with a healthcare provider can be helpful.`;
    }
  } else if (userReportedIrregular) {
    spread = n === 2 ? Math.max(7.0, spread) : 7.0;
    predictiveVar = Math.max(predictiveVar, 49.0);
    regularityNote = 'Your cycles are marked as irregular or variable, so predictions use a wider range.';
  } else if (n > 0) {
    if (validLengths.some((x) => x < normMin || x > normMax)) {
      regularityNote = `Some cycle lengths fall outside the typical ${normMin}–${normMax} day range.`;
    }
  }

  const isRegular = !userReportedIrregular && !statisticallyIrregular;

  const safeLutealVar = Math.max(0.5, Number(lutealVariance) || DEFAULT_LUTEAL_VARIANCE);
  const follicularVar = Math.max(safeLutealVar, predictiveVar - safeLutealVar);
  const varianceModel = {
    totalVar: Math.round(predictiveVar * 100) / 100,
    follicularVar: Math.round(follicularVar * 100) / 100,
    lutealVar: Math.round(safeLutealVar * 100) / 100,
    totalSd: Math.round(Math.sqrt(predictiveVar) * 100) / 100,
    follicularSd: Math.round(Math.sqrt(follicularVar) * 100) / 100,
    lutealSd: Math.round(Math.sqrt(safeLutealVar) * 100) / 100,
  };

  return {
    lastStart,
    lastPeriod,
    recordedPeriodsCount: normalized.length,
    validCycleCount: n,
    totalCycleCount,
    cycleLengths: validLengths,
    weights,
    effectiveSampleSize: Math.round(effectiveSampleSize * 100) / 100,
    halfLifeCycles: effectiveHalfLife,
    priorGroup: groupPrior.group,
    priorMean,
    priorSd: groupPrior.priorSd,
    posteriorSd,
    typicalLength: typical,
    medianLength: median,
    meanLength: mean,
    weightedMean,
    minLength,
    maxLength,
    spread,
    predictiveVar,
    varianceModel,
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
    suspiciousGaps,
    excludedGapCount,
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
      ? 'تخمین heuristic اولیه بر اساس یک تاریخ شروع ثبت‌شده (کالیبره‌شده نیست).'
      : n < 3
        ? `تخمین heuristic بر اساس ${n} چرخه کامل (با ثبت دوره‌های بیشتر دقیق‌تر می‌شود).`
        : shifted
          ? `تخمین heuristic بر اساس ${n} چرخه همراه با تغییر پایدار اخیر حدود ${Math.abs(stats.trendDelta)} روز.`
          : `تخمین heuristic بر اساس ${n} چرخه ثبت‌شده (نوسان ±${Math.round(spread)} روز؛ جایگزین ارزیابی بالینی نیست).`;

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

function findLatestLhPositiveInCycle(dailyLogs, cycleStartDate, upToDate) {
  if (!Array.isArray(dailyLogs) || dailyLogs.length === 0 || !cycleStartDate || !upToDate) {
    return null;
  }
  const startIso = formatISODate(cycleStartDate);
  const endIso = formatISODate(upToDate);
  let latestIso = null;
  for (const log of dailyLogs) {
    if (!log || !log.logDate) continue;
    const dIso = formatISODate(log.logDate);
    if (!dIso || dIso < startIso || dIso > endIso) continue;
    const lh = String(log.lhResult ?? log.lhTest ?? log.lh ?? '').toLowerCase();
    if (lh === 'positive' || lh === 'pos' || lh === '+') {
      if (!latestIso || dIso > latestIso) latestIso = dIso;
    }
  }
  return latestIso ? parseISODate(latestIso) : null;
}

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
        'پیش‌بینی تخمک‌گذاری در روش‌های هورمونی غیرفعال است؛ بر اساس راهنمای روش خود عمل کن.',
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

  // 1b. Date outside the current predicted cycle bounds (before lastStart or on/after nextPeriodRange.start)
  const lastStartD = parseISODate(formatISODate(prediction.lastStart));
  const nextPeriodStartD = prediction.nextPeriodRange?.start
    ? parseISODate(formatISODate(prediction.nextPeriodRange.start))
    : null;
  if (lastStartD && targetD.getTime() < lastStartD.getTime()) {
    return mk(
      'uncertain',
      'before_current_cycle',
      'This date is before the current logged cycle; fertility cannot be inferred from the current cycle estimate.',
      'این تاریخ قبل از چرخه ثبت‌شده فعلی است؛ سطح باروری از تخمین چرخه فعلی قابل استنباط نیست.',
    );
  }
  if (nextPeriodStartD && targetD.getTime() >= nextPeriodStartD.getTime()) {
    return mk(
      'uncertain',
      'date_beyond_cycle',
      'This date falls inside the next cycle window, where current-cycle tracking cannot rule out fertility.',
      'این تاریخ در بازه چرخه بعدی قرار دارد و داده‌های چرخه فعلی نمی‌توانند باروری آن را رد کنند.',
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
      'در بازه تخمینی تخمک‌گذاری قرار داری؛ تخمین تقویمی روش پیشگیری نیست.',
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
        'نزدیک به بازه تخمینی تخمک‌گذاری هستی و احتمال باروری بالا تخمین زده می‌شود.',
      );
    }
    return mk(
      'medium',
      'fertile_window',
      'Inside the outer estimated fertile window; sperm survival can overlap ovulation.',
      'در بخش ابتدایی پنجره باروری تخمینی هستی؛ احتمال هم‌زمانی وجود دارد.',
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
  // Calendar-only tracking NEVER returns 'low'; 'low' is strictly reserved for
  // Sensiplan-confirmed post-ovulatory days below.
  if (tMs < fStart.getTime()) {
    const cycleDay = diffDays(prediction.lastStart, targetD) + 1;
    const minObserved = stats.minLength || 28;
    const earlyDays = minObserved >= 25 ? Math.min(4, Math.max(0, minObserved - 22)) : 0;
    if ((stats.validCycleCount || 0) < 6) {
      return mk(
        'uncertain',
        'insufficient_data',
        'Fewer than 6 exact completed cycles are logged, so calendar-only fertility stays uncertain.',
        'کمتر از ۶ چرخه کامل دقیق ثبت شده است؛ بنابراین برآورد تقویمی در این روز نامطمئن می‌ماند.',
      );
    }
    if (cycleDay >= 1 && cycleDay <= earlyDays) {
      return mk(
        'uncertain',
        'calendar_only_early',
        'Calendar-only tracking cannot confirm low fertility, even in early cycle days (not contraception).',
        'پایش صرفاً تقویمی نمی‌تونه باروری پایین رو تأیید کنه، حتی در روزهای اول چرخه (روش پیشگیری نیست).',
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
    ageGroup = null,
    halfLifeCycles = DEFAULT_HALF_LIFE_CYCLES,
    quantileLow = DEFAULT_QUANTILE_LOW,
    quantileHigh = DEFAULT_QUANTILE_HIGH,
    intervalPadding = 0,
    ovulationPadding = 0,
    lutealVariance = DEFAULT_LUTEAL_VARIANCE,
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

  const normalized = normalizePeriods(periodsInput);
  if (normalized.length === 0) {
    throw new Error('At least one period start date is required');
  }

  const extractedLutealValues =
    !suppressOvulationAndFertility && Array.isArray(dailyLogs) && dailyLogs.length > 0 && normalized.length >= 2
      ? extractPersonalLutealLengths(normalized, dailyLogs, { secondarySymptom })
      : [];

  let personalLuteal = {
    sampleCount: extractedLutealValues.length,
    values: extractedLutealValues,
    rawMedian: null,
    shrunkMean: null,
    effectiveDays: null,
    lutealVariance: lutealVariance,
    lutealSource: 'default',
  };

  if (extractedLutealValues.length >= 2) {
    const lStats = getCycleLengthStats(extractedLutealValues);
    const k = extractedLutealValues.length;
    const rawMedian = lStats.median;
    const unroundedMean = extractedLutealValues.reduce((acc, v) => acc + v, 0) / k;
    const sampleVar = k >= 2
      ? extractedLutealValues.reduce((acc, v) => acc + ((v - unroundedMean) ** 2), 0) / (k - 1)
      : DEFAULT_LUTEAL_VARIANCE;
    const pooledVar = ((3 * MEASURED_LUTEAL_PRIOR_VAR) + ((k - 1) * sampleVar)) / (3 + (k - 1));
    const wPrior = Math.max(1.0, pooledVar / MEASURED_LUTEAL_PRIOR_VAR);
    const shrunkMean = ((wPrior * 13) + (k * rawMedian)) / (wPrior + k);
    const effectiveDays = Math.min(16, Math.max(10, Math.round(shrunkMean)));
    personalLuteal = {
      sampleCount: k,
      values: extractedLutealValues,
      rawMedian,
      shrunkMean: Math.round(shrunkMean * 100) / 100,
      effectiveDays,
      lutealVariance: Math.round(pooledVar * 100) / 100,
      lutealSource: 'personal',
    };
  }

  const userTypicalLength = rawTypicalLength ?? typicalCycleLength;
  const isApproximate = Boolean(rawIsApproximate || isApproximatePeriod);
  const rawLuteal = options.lutealDays ?? options.lutealPhaseLength;
  let lutealDays = 13;
  let effectiveLutealVar = personalLuteal.lutealVariance;
  let lutealSource = 'default';
  if (rawLuteal != null && Number.isFinite(Number(rawLuteal))) {
    lutealDays = Math.min(16, Math.max(10, Math.round(Number(rawLuteal))));
    lutealSource = 'manual';
  } else if (personalLuteal.sampleCount >= 2 && personalLuteal.effectiveDays != null) {
    lutealDays = personalLuteal.effectiveDays;
    lutealSource = 'personal';
  }
  personalLuteal.lutealSource = lutealSource;

  const statsOpts = {
    isTeen,
    mode,
    ageGroup,
    halfLifeCycles,
    periodFrequency,
    lutealVariance: effectiveLutealVar,
  };
  if (userTypicalLength != null) {
    statsOpts.userTypicalLength = userTypicalLength;
  }
  const stats = computeCycleStats(normalized, statsOpts);

  const n = stats.validCycleCount;
  const lastStart = stats.lastStart;
  const hasApproximate = isApproximate || normalized.some((p) => p.isApproximate);

  const isUsingDefaultCalibratedParams =
    Math.abs(halfLifeCycles - DEFAULT_HALF_LIFE_CYCLES) < 0.01 &&
    Math.abs(quantileLow - DEFAULT_QUANTILE_LOW) < 0.001 &&
    Math.abs(quantileHigh - DEFAULT_QUANTILE_HIGH) < 0.001 &&
    intervalPadding === 0 &&
    ovulationPadding === 0;

  const isSyntheticCalibrated =
    CALIBRATION_ENABLED &&
    isUsingDefaultCalibratedParams &&
    n >= CALIBRATION_MIN_N &&
    !hasApproximate &&
    !stats.patternShiftDetected &&
    !suppressOvulationAndFertility &&
    !isBreastfeedingActive &&
    !isPcosActive &&
    stats.isRegular;

  const assessed = buildConfidenceAssessment(stats, hasApproximate);
  let confidence = assessed.confidence;
  const confidenceFactors = {
    ...assessed.confidenceFactors,
    isCalibratedProbability: isSyntheticCalibrated,
    nominalCoverage: isSyntheticCalibrated ? Math.round((quantileHigh - quantileLow) * 100) : null,
    calibrationBasis: isSyntheticCalibrated ? 'synthetic_backtest' : 'heuristic',
    isLowConfidenceFlag: Boolean(isBreastfeedingActive || isPcosActive),
  };
  if (isSyntheticCalibrated) {
    confidenceFactors.summaryEn =
      `~80% simulation-based estimate from ${n} cycles (not clinical data or contraception).`;
    confidenceFactors.summaryFa =
      `تخمین ~۸۰٪ بر اساس شبیه‌سازی از ${n} چرخه (داده بالینی نیست و جایگزین پیشگیری نیست).`;
  }

  const typicalDays = Math.max(15, Math.round(stats.typicalLength));
  let nextPeriodPoint = addDays(lastStart, typicalDays);

  const periodInterval = computeAsymmetricInterval({
    pointDays: typicalDays,
    mean: stats.typicalLength,
    predictiveVar: stats.predictiveVar,
    values: stats.cycleLengths,
    weights: stats.weights,
    minShift: 12,
    qLow: quantileLow,
    qHigh: quantileHigh,
    minHalfWidth: periodFrequency === 'irregular' ? 4 : 2,
    empiricalThreshold: EMPIRICAL_QUANTILE_MIN_N,
    padding: intervalPadding + (hasApproximate ? 1 : 0),
    forceParametric: stats.patternShiftDetected,
  });

  let periodLowerDays = periodInterval.lowerDays;
  let periodUpperDays = periodInterval.upperDays;
  if (isBreastfeedingActive || isPcosActive) {
    const curLower = typicalDays - periodLowerDays;
    const curUpper = periodUpperDays - typicalDays;
    periodLowerDays = typicalDays - Math.max(curLower + 3, 7);
    periodUpperDays = typicalDays + Math.max(curUpper + 3, 7);
    confidence = n === 0 ? 'very low' : 'low';
  }
  if (isHormonal || isPostpartumActive || isPregnantActive) {
    confidence = 'very low';
  }

  let nextPeriodStart = addDays(lastStart, periodLowerDays);
  let nextPeriodEnd = addDays(lastStart, periodUpperDays);

  if (nextPeriodStart.getTime() <= lastStart.getTime()) {
    nextPeriodStart = addDays(lastStart, 1);
  }
  if (nextPeriodEnd.getTime() < nextPeriodStart.getTime()) {
    nextPeriodEnd = addDays(nextPeriodStart, 2);
  }

  let ovulationRange = null;
  let ovulationPoint = null;
  let fertileRange = null;
  let ovulationInterval = null;

  if (!suppressOvulationAndFertility) {
    // Ovulation counted backwards from nextPeriodPoint; uncertainty derived from follicular variance (var_C - var_L)
    const follicularPointDays = Math.max(5, typicalDays - lutealDays);
    ovulationPoint = addDays(lastStart, follicularPointDays);
    const follicularValues = stats.cycleLengths.map((len) => Math.max(5, len - lutealDays));
    const follicularMean = Math.max(7, stats.typicalLength - lutealDays);

    ovulationInterval = computeAsymmetricInterval({
      pointDays: follicularPointDays,
      mean: follicularMean,
      predictiveVar: stats.varianceModel.follicularVar,
      values: follicularValues,
      weights: stats.weights,
      minShift: 5,
      qLow: quantileLow,
      qHigh: quantileHigh,
      minHalfWidth: 2,
      empiricalThreshold: EMPIRICAL_QUANTILE_MIN_N,
      padding: ovulationPadding + (!stats.isRegular || mode === 'perimenopause' ? 1 : 0),
      forceParametric: stats.patternShiftDetected,
    });

    let ovStart = addDays(lastStart, ovulationInterval.lowerDays);
    let ovEnd = addDays(lastStart, ovulationInterval.upperDays);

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
    if (ovulationPoint.getTime() > ovEnd.getTime()) ovulationPoint = ovEnd;
    if (ovulationPoint.getTime() < ovStart.getTime()) ovulationPoint = ovStart;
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

  const todayUtc = parseISODate(formatISODate(today));
  let lhPositiveDate = null;
  let predictionSource = suppressOvulationAndFertility ? 'suppressed' : 'cycle_history';

  const symptoThermal = !suppressOvulationAndFertility && Array.isArray(dailyLogs) && dailyLogs.length > 0
    ? evaluateSymptoThermalForUser(normalized, dailyLogs, formatISODate(todayUtc), {
        secondarySymptom,
        maxCycleEndDate: formatISODate(addDays(nextPeriodStart, -1)),
      })
    : null;

  if (
    !suppressOvulationAndFertility &&
    symptoThermal?.available &&
    symptoThermal?.ovulationConfirmed &&
    symptoThermal?.temperatureShift?.firstHighMeasurementDay?.date
  ) {
    const fhmDate = parseISODate(symptoThermal.temperatureShift.firstHighMeasurementDay.date);
    if (fhmDate) {
      let confirmedOv = addDays(fhmDate, -1);
      const minOv = addDays(lastStart, 5);
      if (confirmedOv.getTime() < minOv.getTime()) confirmedOv = minOv;
      if (confirmedOv.getTime() > todayUtc.getTime()) confirmedOv = todayUtc;

      nextPeriodPoint = addDays(confirmedOv, lutealDays);
      const tDf = personalLuteal.sampleCount >= 2 ? Math.max(1, personalLuteal.sampleCount - 1) : 3;
      const tCrit = studentTQuantile90(tDf);
      const measuredLutVar = personalLuteal.sampleCount >= 2 ? effectiveLutealVar : MEASURED_LUTEAL_PRIOR_VAR;
      let lutealSpread = Math.max(3, Math.round(tCrit * Math.sqrt(Math.max(1.0, measuredLutVar))));
      if (isPcosActive) {
        lutealSpread = Math.max(lutealSpread + 2, 5);
      }
      nextPeriodStart = addDays(nextPeriodPoint, -lutealSpread);
      nextPeriodEnd = addDays(nextPeriodPoint, lutealSpread);
      if (nextPeriodStart.getTime() <= lastStart.getTime()) {
        nextPeriodStart = addDays(lastStart, 1);
      }
      if (nextPeriodEnd.getTime() < nextPeriodStart.getTime()) {
        nextPeriodEnd = addDays(nextPeriodStart, 2);
      }

      const maxOvEnd = addDays(nextPeriodStart, -1);
      let ovStart = addDays(confirmedOv, -1);
      let ovEnd = fhmDate;
      if (ovEnd.getTime() > maxOvEnd.getTime()) ovEnd = maxOvEnd;
      if (ovStart.getTime() <= lastStart.getTime()) ovStart = addDays(lastStart, 1);
      if (ovEnd.getTime() < ovStart.getTime()) ovEnd = ovStart;
      ovulationPoint = confirmedOv.getTime() <= ovEnd.getTime() ? confirmedOv : ovEnd;
      ovulationRange = { start: ovStart, end: ovEnd };

      let fStart = addDays(ovStart, -5);
      const postStartIso = symptoThermal.status?.phases?.postOvulatory?.start?.date;
      let fEnd = postStartIso ? parseISODate(postStartIso) : addDays(ovEnd, 1);
      if (!fEnd || fEnd.getTime() < ovEnd.getTime()) fEnd = addDays(ovEnd, 1);
      if (fStart.getTime() <= lastStart.getTime()) fStart = addDays(lastStart, 1);
      if (fEnd.getTime() >= nextPeriodStart.getTime()) fEnd = addDays(nextPeriodStart, -1);
      if (fEnd.getTime() < fStart.getTime()) fEnd = fStart;
      fertileRange = { start: fStart, end: fEnd };

      // Re-bound postOvulatory phaseKey against the recomputed cycle end (strictly before nextPeriodStart)
      if (symptoThermal.phaseKey === 'postOvulatory' && todayUtc.getTime() >= nextPeriodStart.getTime()) {
        symptoThermal.phaseKey = null;
      }

      predictionSource = 'sympto_confirmed';
      if (!isPcosActive && !stats.userReportedIrregular && !stats.statisticallyIrregular) {
        confidence = 'medium';
      }
      confidenceFactors.summaryEn =
        `Post-ovulation period window from confirmed Sensiplan shift + ${lutealDays}d ${lutealSource} luteal length (±${lutealSpread}d).`;
      confidenceFactors.summaryFa =
        `پنجره پریود بعدی بر اساس جهش دمای تأییدشده + فاز لوتئال ${lutealDays} روزه (±${lutealSpread} روز) بازمحاسبه شد.`;
    }
  } else if (!suppressOvulationAndFertility) {
    lhPositiveDate = findLatestLhPositiveInCycle(dailyLogs, lastStart, todayUtc);
    if (lhPositiveDate && lhPositiveDate.getTime() < addDays(nextPeriodStart, -1).getTime()) {
      const maxOvEnd = addDays(nextPeriodStart, -1);
      let lhOvStart = lhPositiveDate;
      let lhOvEnd = addDays(lhPositiveDate, 2);
      if (lhOvEnd.getTime() > maxOvEnd.getTime()) lhOvEnd = maxOvEnd;
      if (lhOvStart.getTime() <= lastStart.getTime()) lhOvStart = addDays(lastStart, 1);
      if (lhOvEnd.getTime() < lhOvStart.getTime()) lhOvEnd = lhOvStart;
      let lhOvPoint = addDays(lhPositiveDate, 1);
      if (lhOvPoint.getTime() > lhOvEnd.getTime()) lhOvPoint = lhOvEnd;
      if (lhOvPoint.getTime() < lhOvStart.getTime()) lhOvPoint = lhOvStart;

      ovulationPoint = lhOvPoint;
      ovulationRange = { start: lhOvStart, end: lhOvEnd };

      let lhFStart = addDays(lhPositiveDate, -1);
      let lhFEnd = addDays(lhOvEnd, 1);
      if (lhFStart.getTime() <= lastStart.getTime()) lhFStart = addDays(lastStart, 1);
      if (lhFEnd.getTime() >= nextPeriodStart.getTime()) lhFEnd = addDays(nextPeriodStart, -1);
      if (lhFEnd.getTime() < lhFStart.getTime()) lhFEnd = lhFStart;
      fertileRange = { start: lhFStart, end: lhFEnd };
      predictionSource = 'lh_surge';
    }
  }

  // Late evaluation
  let isLate = false;
  let daysLate = 0;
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
    source: predictionSource,
    nextPeriodRange: { start: nextPeriodStart, end: nextPeriodEnd },
    nextPeriodPoint,
    ovulationRange,
    ovulationPoint,
    fertileRange,
    pmsRange,
    lutealDays,
    personalLuteal,
    predictedMenses,
    isCalendarEstimateOnly: !(symptoThermal?.available && symptoThermal?.ovulationConfirmed),
    isSuppressed: suppressOvulationAndFertility,
    periodIntervalMethod: periodInterval.method,
    ovulationIntervalMethod: ovulationInterval ? ovulationInterval.method : null,
    quantiles: { low: quantileLow, high: quantileHigh },
    lhSurgeDetected: Boolean(lhPositiveDate),
    lhPositiveDate: lhPositiveDate ? formatISODate(lhPositiveDate) : null,
    ovulationSpreadDays: ovulationRange && ovulationPoint
      ? {
          lower: diffDays(ovulationRange.start, ovulationPoint),
          upper: diffDays(ovulationPoint, ovulationRange.end),
        }
      : null,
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
