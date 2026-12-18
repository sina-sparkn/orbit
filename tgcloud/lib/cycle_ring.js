// tgcloud/lib/cycle_ring.js — Pure view-model builder for the cycle ring image & status screen.
// Reuses predictCycle, getCyclePhase, getCycleDay from ./cycle.js without re-implementing prediction math.

import { parseISODate, diffDays, predictCycle, getCycleDay, getCyclePhase } from './cycle.js';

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

  return {
    cycleDay,
    rawCycleDay,
    cycleLen,
    periodLen,
    fertile,
    ovulationDay,
    pms,
    isPmsWindow: Boolean(pms && !isLate && rawCycleDay >= pms.startDay && rawCycleDay <= pms.endDay),
    nextPeriodInDays,
    isLate,
    daysLate: pred.daysLate || 0,
    phaseKey,
    phase,
    fertilityLevel: pred.fertilityLevel,
    fertilityAssessment: pred.fertilityAssessment,
    prediction: pred,
  };
}
