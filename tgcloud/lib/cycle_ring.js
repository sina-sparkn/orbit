// tgcloud/lib/cycle_ring.js — Pure view-model builder for the cycle ring image & status screen.
// Reuses predictCycle, getCyclePhase, getCycleDay from ./cycle.js without re-implementing prediction math.

import { parseISODate, diffDays, predictCycle, getCycleDay, getCyclePhase, getPredictionSuppression, isPredictionSuppressed } from './cycle.js';
import { formatFertilityLevelLabel, toPersianDigits } from './i18n.js';

const PHASE_KEY_MAP = {
  'Menstrual Phase': 'menstrual',
  'Follicular Phase': 'follicular',
  'Fertile Window': 'fertile',
  'Ovulatory Phase': 'ovulatory',
  'Luteal Phase': 'luteal',
  'Late Period': 'late',
  Tracking: 'tracking',
};

/**
 * Builds the pure cycle ring view-model for a tracking user.
 * @returns {object|null} { cycleDay, cycleLen, periodLen, fertile: { startDay, endDay }, ovulationDay, nextPeriodInDays, isLate, phaseKey, ... }
 */
export function buildRingModel(user, periodsList, todayStr, options = {}) {
  if (!Array.isArray(periodsList) || periodsList.length === 0) return null;

  const sorted = [...periodsList]
    .filter((p) => p && (p.startDate || typeof p === 'string' || p instanceof Date))
    .sort((a, b) => {
      const sa = typeof a === 'string' ? a : a.startDate || '';
      const sb = typeof b === 'string' ? b : b.startDate || '';
      return String(sa).localeCompare(String(sb));
    });
  if (sorted.length === 0) return null;

  const todayD = parseISODate(todayStr) || parseISODate(new Date());
  const pred = predictCycle(sorted, {
    today: todayD,
    isTeen: Boolean(user?.isTeen),
    isPregnant: Boolean(user?.isPregnant),
    mode: user?.mode || 'tracking',
    contraceptionType: user?.contraceptionType ?? null,
    postpartum: user?.mode === 'postpartum',
    breastfeeding: Boolean(user?.isBreastfeeding),
    pcosDiagnosed: Boolean(user?.pcosDiagnosed),
    userTypicalLength: user?.typicalCycleLength ?? null,
    isApproximate: Boolean(user?.isApproximatePeriod),
    lutealDays: user?.lutealPhaseLength ?? null,
    periodFrequency: user?.periodFrequency ?? null,
    dailyLogs: options.dailyLogs ?? null,
  });

  const lastPeriod = sorted[sorted.length - 1];
  const lastStartInput = typeof lastPeriod === 'string' || lastPeriod instanceof Date ? lastPeriod : lastPeriod.startDate;
  const lastEndInput = typeof lastPeriod === 'object' && lastPeriod !== null ? lastPeriod.endDate : null;

  const rawCycleDay = getCycleDay(lastStartInput, todayD);
  const rawTypical = Math.round(
    pred.stats?.typicalLength || user?.typicalCycleLength || (user?.isTeen ? 31 : 28),
  );
  const cycleLen = Math.max(21, Math.min(45, rawTypical));
  const cycleDay = Math.max(1, Math.min(cycleLen, rawCycleDay));

  let periodLen;
  if (lastEndInput) {
    const dur = diffDays(parseISODate(lastStartInput), parseISODate(lastEndInput)) + 1;
    periodLen = Math.max(1, Math.min(10, dur));
  } else {
    const rawBleed = Number(user?.typicalPeriodLength);
    periodLen = rawBleed >= 1 && rawBleed <= 10 ? Math.round(rawBleed) : 5;
  }
  periodLen = Math.min(periodLen, cycleLen);

  let fertile = null;
  let fertileEnd = periodLen;
  if (pred.fertileRange?.start && pred.fertileRange?.end) {
    const rawFertStart = diffDays(pred.lastStart, pred.fertileRange.start) + 1;
    const rawFertEnd = diffDays(pred.lastStart, pred.fertileRange.end) + 1;
    const fertileStart = Math.max(1, Math.min(cycleLen, rawFertStart));
    fertileEnd = Math.max(fertileStart, Math.min(cycleLen, rawFertEnd));
    fertile = { startDay: fertileStart, endDay: fertileEnd };
  }

  let ovulationDay = null;
  if (pred.ovulationPoint) {
    const rawOvDay = diffDays(pred.lastStart, pred.ovulationPoint) + 1;
    ovulationDay = Math.max(1, Math.min(cycleLen, rawOvDay));
  }

  let pms = null;
  if (pred.pmsRange?.start && pred.pmsRange?.end) {
    const rawPmsStart = diffDays(pred.lastStart, pred.pmsRange.start) + 1;
    const rawPmsEnd = diffDays(pred.lastStart, pred.pmsRange.end) + 1;
    const pmsStart = Math.max(fertileEnd + 1, Math.min(cycleLen, rawPmsStart));
    const pmsEnd = Math.max(pmsStart, Math.min(cycleLen, rawPmsEnd));
    if (pmsStart <= cycleLen && pmsEnd >= pmsStart) {
      pms = { startDay: pmsStart, endDay: pmsEnd };
    }
  }

  const isLate = Boolean(pred.isLate);
  const nextPeriodInDays = isLate ? 0 : Math.max(0, diffDays(todayD, pred.nextPeriodPoint));

  const phase = getCyclePhase(
    rawCycleDay,
    pred,
    todayD,
    lastEndInput,
    user?.typicalPeriodLength,
  );
  const phaseKey = PHASE_KEY_MAP[phase.name] || (isLate ? 'late' : 'follicular');

  const suppression = getPredictionSuppression(user);
  const suppressedAll = isPredictionSuppressed(user);
  if (suppression.paused) {
    return {
      cycleDay,
      rawCycleDay,
      cycleLen,
      periodLen,
      fertile: null,
      ovulationDay: null,
      pms: null,
      isPmsWindow: false,
      nextPeriodInDays: 0,
      isLate: false,
      daysLate: 0,
      phaseKey: 'tracking',
      phase: { name: 'Tracking', description: 'Predictions are paused.' },
      fertilityLevel: 'uncertain',
      fertilityAssessment: {
        level: 'uncertain',
        reasonKey: 'paused',
        explanationEn: 'Cycle predictions are paused; fertility is marked uncertain.',
        explanationFa: 'پیش‌بینی‌های چرخه متوقف هستن؛ سطح باروری نامطمئن در نظر گرفته می‌شه.',
        suppressed: true,
        isCalibrated: false,
      },
      isSuppressed: true,
      suppression,
      intervalCalibration: formatIntervalCalibration(null, options.lang === 'en' ? 'en' : 'fa'),
      errorHistory: formatPredErrorHistory(user?.predErrorDiffs, options.lang === 'en' ? 'en' : 'fa'),
      prediction: pred,
    };
  }

  return {
    cycleDay,
    rawCycleDay,
    cycleLen,
    periodLen,
    fertile: suppressedAll ? null : fertile,
    ovulationDay: suppressedAll ? null : ovulationDay,
    pms: suppressedAll ? null : pms,
    isPmsWindow: suppressedAll ? false : Boolean(pms && !isLate && rawCycleDay >= pms.startDay && rawCycleDay <= pms.endDay),
    nextPeriodInDays,
    isLate,
    daysLate: pred.daysLate || 0,
    phaseKey: suppressedAll ? 'tracking' : phaseKey,
    phase,
    fertilityLevel: suppressedAll ? 'uncertain' : pred.fertilityLevel,
    fertilityAssessment: pred.fertilityAssessment,
    isSuppressed: suppressedAll,
    suppression,
    intervalCalibration: formatIntervalCalibration(suppressedAll ? null : pred, options.lang === 'en' ? 'en' : 'fa'),
    errorHistory: formatPredErrorHistory(user?.predErrorDiffs, options.lang === 'en' ? 'en' : 'fa'),
    prediction: pred,
  };
}

/**
 * Formats interval calibration state cleanly: shows explicit % ONLY when
 * confidenceFactors.isCalibratedProbability === true; otherwise "Estimate" / "تخمین".
 */
export function formatIntervalCalibration(prediction, lang = 'fa') {
  const isFa = lang === 'fa';
  const cf = prediction?.confidenceFactors || {};
  const isCalibrated = Boolean(cf.isCalibratedProbability);
  const nominalPct = isCalibrated ? Number(cf.nominalCoverage || 80) : null;
  return {
    isCalibrated,
    nominalCoverage: nominalPct,
    basis: isCalibrated ? (cf.calibrationBasis || 'synthetic_backtest') : 'heuristic',
    labelEn: isCalibrated ? `${nominalPct}% est. (sim-based)` : 'Estimate',
    labelFa: isCalibrated ? `تخمین ~${toPersianDigits(nominalPct)}٪ (شبیه‌سازی)` : 'تخمین',
    badge: isFa
      ? (isCalibrated ? `تخمین ~${toPersianDigits(nominalPct)}٪ (شبیه‌سازی)` : 'تخمین')
      : (isCalibrated ? `${nominalPct}% est. (sim-based)` : 'Estimate'),
  };
}

/**
 * Formats up to last 3 derived integer prediction error diffs cleanly without raw dates.
 */
export function formatPredErrorHistory(predErrorDiffs, lang = 'fa') {
  const clean = Array.isArray(predErrorDiffs)
    ? predErrorDiffs
        .map((n) => Number(n))
        .filter((n) => Number.isFinite(n) && n >= 0)
        .map((n) => Math.round(n))
        .slice(-6)
    : [];
  const last3 = clean.slice(-3);
  if (last3.length === 0) {
    return { diffs: [], recentAll: [], textEn: null, textFa: null, text: null };
  }
  const textEn = `${last3.join(', ')}d diff`;
  const textFa = `${last3.map((n) => toPersianDigits(n)).join('، ')} روز اختلاف`;
  return {
    diffs: last3,
    recentAll: clean,
    textEn,
    textFa,
    text: lang === 'en' ? textEn : textFa,
  };
}

/**
 * Pure reusable status summary view-model (for bot messages, ring image, and future Mini App use).
 * Combines interval calibration label, 4-level fertility explanation, and last 3 derived prediction errors.
 */
export function buildStatusSummaryModel(user, periodsList, todayStr, options = {}) {
  const lang = options.lang === 'en' || user?.lang === 'en' ? 'en' : 'fa';
  const ringModel = buildRingModel(user, periodsList, todayStr, { ...options, lang });
  const errorHistory = formatPredErrorHistory(user?.predErrorDiffs, lang);
  if (!ringModel) {
    return {
      lang,
      ringModel: null,
      intervalCalibration: formatIntervalCalibration(null, lang),
      fertility: {
        level: 'uncertain',
        reasonKey: 'insufficient_data',
        labelEn: formatFertilityLevelLabel('uncertain', 'en'),
        labelFa: formatFertilityLevelLabel('uncertain', 'fa'),
        label: formatFertilityLevelLabel('uncertain', lang),
        explanationEn: 'Log at least one period start date to begin tracking.',
        explanationFa: 'برای شروع ردیابی، حداقل یک تاریخ شروع پریود ثبت کن.',
        explanation:
          lang === 'en'
            ? 'Log at least one period start date to begin tracking.'
            : 'برای شروع ردیابی، حداقل یک تاریخ شروع پریود ثبت کن.',
      },
      errorHistory,
      prediction: null,
    };
  }

  const fa = ringModel.fertilityAssessment || {};
  const level = ringModel.fertilityLevel || fa.level || 'uncertain';
  const explanationEn = fa.explanationEn || '';
  const explanationFa = fa.explanationFa || '';

  return {
    lang,
    ringModel,
    cycleDay: ringModel.cycleDay,
    rawCycleDay: ringModel.rawCycleDay,
    cycleLen: ringModel.cycleLen,
    phaseKey: ringModel.phaseKey,
    isLate: ringModel.isLate,
    daysLate: ringModel.daysLate,
    intervalCalibration: ringModel.intervalCalibration,
    fertility: {
      level,
      reasonKey: fa.reasonKey || 'uncertain',
      labelEn: formatFertilityLevelLabel(level, 'en'),
      labelFa: formatFertilityLevelLabel(level, 'fa'),
      label: formatFertilityLevelLabel(level, lang),
      explanationEn,
      explanationFa,
      explanation: lang === 'en' ? explanationEn : explanationFa,
    },
    errorHistory,
    prediction: ringModel.prediction,
  };
}
