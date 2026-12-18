// tools/cycle_simulator.js — Deterministic synthetic menstrual cycle cohort simulator & walk-forward backtest.
// Note: Used strictly for synthetic validation and interval-coverage tuning; never uses real user data.

import {
  predictCycle,
  assessDailyFertility,
  addDays,
  formatISODate,
  diffDays,
} from '../tgcloud/lib/cycle.js';

export function mulberry32(seed = 123456) {
  let a = seed >>> 0;
  return function next() {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function sampleNormal(rng, mean = 0, sd = 1) {
  const u1 = Math.max(1e-12, rng());
  const u2 = rng();
  const z = Math.sqrt(-2 * Math.log(u1)) * Math.cos(2 * Math.PI * u2);
  return mean + z * sd;
}

function sampleRightSkewedShiftedLogNormal(rng, mean, sd, shift = 7) {
  const shiftedMean = Math.max(1.5, mean - shift);
  const v = Math.max(0.25, sd * sd);
  const sigma2 = Math.log(1 + v / (shiftedMean * shiftedMean));
  const sigma = Math.sqrt(sigma2);
  const mu = Math.log(shiftedMean) - 0.5 * sigma2;
  return Math.round(shift + Math.exp(mu + sampleNormal(rng, 0, 1) * sigma));
}

export const SIMULATOR_PROFILES = {
  regular: {
    id: 'regular',
    follicularMean: 15.2,
    follicularSd: 2.3,
    lutealMean: 13.0,
    lutealSd: 1.5,
    anovulatoryRate: 0.04,
    missedPeriodRate: 0.06,
    predictOptions: { mode: 'tracking', isTeen: false, ageGroup: 'adult' },
  },
  irregular: {
    id: 'irregular',
    follicularMean: 20.5,
    follicularSd: 6.5,
    lutealMean: 13.0,
    lutealSd: 1.6,
    anovulatoryRate: 0.16,
    missedPeriodRate: 0.08,
    predictOptions: { mode: 'tracking', isTeen: false, ageGroup: 'adult', periodFrequency: 'irregular' },
  },
  teen: {
    id: 'teen',
    follicularMean: 18.2,
    follicularSd: 4.2,
    lutealMean: 12.8,
    lutealSd: 1.6,
    anovulatoryRate: 0.18,
    missedPeriodRate: 0.08,
    predictOptions: { mode: 'tracking', isTeen: true, ageGroup: 'teen' },
  },
  perimenopause: {
    id: 'perimenopause',
    follicularMean: 21.5,
    follicularSd: 7.2,
    lutealMean: 12.5,
    lutealSd: 1.7,
    anovulatoryRate: 0.25,
    missedPeriodRate: 0.07,
    predictOptions: { mode: 'perimenopause', isTeen: false, ageGroup: 'perimenopause' },
  },
};

/**
 * Generates one synthetic subject's longitudinal cycle sequence starting at startIso.
 */
export function generateSimulatedSubject(profileName, rng, {
  startIso = '2025-01-01',
  cycles = 14,
  withBbtRate = 0,
} = {}) {
  const prof = SIMULATOR_PROFILES[profileName] || SIMULATOR_PROFILES.regular;
  const subjectCycles = [];
  let currStart = startIso;

  // Give each subject slightly personalized baseline around group prior
  const subjFollOffset = sampleNormal(rng, 0, prof.follicularSd * 0.45);
  const subjLutOffset = sampleNormal(rng, 0, 0.9);

  for (let c = 0; c < cycles; c++) {
    const anovulatory = rng() < prof.anovulatoryRate;
    const follicularDays = Math.max(
      7,
      Math.min(
        58,
        sampleRightSkewedShiftedLogNormal(
          rng,
          Math.max(9, prof.follicularMean + subjFollOffset + (anovulatory ? 4 : 0)),
          prof.follicularSd,
          6,
        ),
      ),
    );
    const lutealDays = Math.min(
      17,
      Math.max(9, Math.round(sampleNormal(rng, prof.lutealMean + subjLutOffset, prof.lutealSd))),
    );
    const cycleLen = Math.min(82, follicularDays + lutealDays);
    const nextStart = formatISODate(addDays(currStart, cycleLen));

    const trueOvulationDate = anovulatory ? null : formatISODate(addDays(currStart, follicularDays));
    const trueFertileStart = anovulatory ? null : formatISODate(addDays(trueOvulationDate, -5));
    const trueFertileEnd = anovulatory ? null : formatISODate(addDays(trueOvulationDate, 1));

    // Do not drop the very first anchor cycle or last two cycles back-to-back arbitrarily
    const missedNextLog = c >= 2 && c < cycles - 1 && rng() < prof.missedPeriodRate;

    let dailyLogs = [];
    if (withBbtRate > 0 && rng() < withBbtRate) {
      for (let d = 0; d < cycleLen; d++) {
        const dIso = formatISODate(addDays(currStart, d));
        const isPostOv = !anovulatory && d > follicularDays;
        dailyLogs.push({
          logDate: dIso,
          bbtTemp: isPostOv ? 36.68 : 36.22,
          cervicalMucus: !anovulatory && d >= follicularDays - 3 && d <= follicularDays ? 'egg_white' : 'dry',
        });
      }
    }

    subjectCycles.push({
      cycleIndex: c,
      startDate: currStart,
      nextStartDate: nextStart,
      cycleLength: cycleLen,
      follicularDays,
      lutealDays,
      anovulatory,
      trueOvulationDate,
      trueFertileStart,
      trueFertileEnd,
      missedNextLog,
      dailyLogs,
    });

    currStart = nextStart;
  }

  return { profile: prof, cycles: subjectCycles };
}

/**
 * Walk-forward backtest: at step k, feed ONLY logged periods strictly up to step k,
 * predict cycle k+1, and score against ground truth without data leakage.
 */
export function runWalkForwardBacktest({
  seed = 202604,
  subjectsPerProfile = 40,
  cyclesPerSubject = 12,
  profiles = ['regular', 'irregular', 'teen', 'perimenopause'],
  predictParams = {},
  minHistoryCycles = 2,
  withBbtRate = 0,
} = {}) {
  const rng = mulberry32(seed);
  const byProfile = {};
  const byN = {};
  const eligibleRegularByN = {};

  const bucketForN = (validN) => {
    if (validN >= 12) return '12+';
    if (validN >= 8) return '8';
    if (validN >= 6) return '6';
    if (validN >= 4) return '4';
    if (validN === 3) return '3';
    if (validN === 2) return '2';
    return '0-1';
  };

  const makeAcc = (profile = null) => ({
    ...(profile ? { profile } : {}),
    predictions: 0,
    periodAbsErrSum: 0,
    periodCovered: 0,
    periodWidthSum: 0,
    ovEvalCount: 0,
    ovAbsErrSum: 0,
    ovCovered: 0,
    ovWidthSum: 0,
    fertileDaysEvaluated: 0,
    lowOnFertileDayCount: 0,
  });

  const overall = makeAcc();

  for (const profileName of profiles) {
    const acc = {
      profile: profileName,
      predictions: 0,
      periodAbsErrSum: 0,
      periodCovered: 0,
      periodWidthSum: 0,
      ovEvalCount: 0,
      ovAbsErrSum: 0,
      ovCovered: 0,
      ovWidthSum: 0,
      fertileDaysEvaluated: 0,
      lowOnFertileDayCount: 0,
    };

    for (let s = 0; s < subjectsPerProfile; s++) {
      const sim = generateSimulatedSubject(profileName, rng, {
        startIso: '2025-01-01',
        cycles: cyclesPerSubject,
        withBbtRate,
      });

      const loggedPeriods = [{ id: 1, startDate: sim.cycles[0].startDate, isApproximate: false }];
      let prevWasMissed = false;

      for (let k = 0; k < sim.cycles.length - 1; k++) {
        const cyc = sim.cycles[k];
        if (k > 0) {
          if (!prevWasMissed) {
            loggedPeriods.push({
              id: loggedPeriods.length + 1,
              startDate: cyc.startDate,
              isApproximate: false,
            });
          }
        }
        prevWasMissed = cyc.missedNextLog;

        // Only evaluate from logged history when >= minHistoryCycles completed cycles exist AND this cycle itself was logged
        if (loggedPeriods.length < minHistoryCycles + 1 || cyc.missedNextLog || cyc.startDate !== loggedPeriods[loggedPeriods.length - 1].startDate) {
          continue;
        }

        const evalToday = withBbtRate > 0 && cyc.dailyLogs.length > 0 && !cyc.anovulatory && cyc.trueOvulationDate
          ? addDays(cyc.trueOvulationDate, 3)
          : addDays(cyc.startDate, 1);
        const collectedLogs = [];
        if (withBbtRate > 0) {
          for (let li = 0; li <= k; li++) {
            const cLogs = sim.cycles[li].dailyLogs || [];
            for (const dl of cLogs) {
              if (dl.logDate <= formatISODate(evalToday)) collectedLogs.push(dl);
            }
          }
        }
        const pred = predictCycle(loggedPeriods, {
          today: evalToday,
          dailyLogs: collectedLogs.length > 0 ? collectedLogs : null,
          ...sim.profile.predictOptions,
          ...predictParams,
        });

        const trueNext = cyc.nextStartDate;
        const predPointIso = formatISODate(pred.nextPeriodPoint);
        const predStartIso = formatISODate(pred.nextPeriodRange.start);
        const predEndIso = formatISODate(pred.nextPeriodRange.end);

        const pErr = Math.abs(diffDays(pred.nextPeriodPoint, trueNext));
        const pCov = trueNext >= predStartIso && trueNext <= predEndIso ? 1 : 0;
        const pWidth = diffDays(pred.nextPeriodRange.start, pred.nextPeriodRange.end) + 1;

        const validN = pred.stats.validCycleCount;
        const nBucket = bucketForN(validN);
        if (!byN[nBucket]) byN[nBucket] = makeAcc();
        const isEligibleRegular =
          profileName === 'regular' &&
          !pred.stats.patternShiftDetected &&
          pred.stats.isRegular &&
          !pred.confidenceFactors.hasApproximateData &&
          !pred.safetyFlags.suppressOvulation &&
          !pred.safetyFlags.isBreastfeeding &&
          !pred.safetyFlags.isPcos;
        if (isEligibleRegular && !eligibleRegularByN[nBucket]) {
          eligibleRegularByN[nBucket] = makeAcc();
        }

        acc.predictions++;
        acc.periodAbsErrSum += pErr;
        acc.periodCovered += pCov;
        acc.periodWidthSum += pWidth;

        overall.predictions++;
        overall.periodAbsErrSum += pErr;
        overall.periodCovered += pCov;
        overall.periodWidthSum += pWidth;

        byN[nBucket].predictions++;
        byN[nBucket].periodAbsErrSum += pErr;
        byN[nBucket].periodCovered += pCov;
        byN[nBucket].periodWidthSum += pWidth;
        if (isEligibleRegular) {
          eligibleRegularByN[nBucket].predictions++;
          eligibleRegularByN[nBucket].periodAbsErrSum += pErr;
          eligibleRegularByN[nBucket].periodCovered += pCov;
          eligibleRegularByN[nBucket].periodWidthSum += pWidth;
        }

        if (!cyc.anovulatory && cyc.trueOvulationDate && pred.ovulationPoint && pred.ovulationRange) {
          const ovStartIso = formatISODate(pred.ovulationRange.start);
          const ovEndIso = formatISODate(pred.ovulationRange.end);
          const ovErr = Math.abs(diffDays(pred.ovulationPoint, cyc.trueOvulationDate));
          const ovCov = cyc.trueOvulationDate >= ovStartIso && cyc.trueOvulationDate <= ovEndIso ? 1 : 0;
          const ovWidth = diffDays(pred.ovulationRange.start, pred.ovulationRange.end) + 1;

          acc.ovEvalCount++;
          acc.ovAbsErrSum += ovErr;
          acc.ovCovered += ovCov;
          acc.ovWidthSum += ovWidth;

          overall.ovEvalCount++;
          overall.ovAbsErrSum += ovErr;
          overall.ovCovered += ovCov;
          overall.ovWidthSum += ovWidth;

          byN[nBucket].ovEvalCount++;
          byN[nBucket].ovAbsErrSum += ovErr;
          byN[nBucket].ovCovered += ovCov;
          byN[nBucket].ovWidthSum += ovWidth;
          if (isEligibleRegular) {
            eligibleRegularByN[nBucket].ovEvalCount++;
            eligibleRegularByN[nBucket].ovAbsErrSum += ovErr;
            eligibleRegularByN[nBucket].ovCovered += ovCov;
            eligibleRegularByN[nBucket].ovWidthSum += ovWidth;
          }

          // Evaluate every day inside the ground-truth fertile window [trueOv - 5, trueOv + 1]
          for (let offset = -5; offset <= 1; offset++) {
            const checkDate = addDays(cyc.trueOvulationDate, offset);
            const fAssess = assessDailyFertility(pred, checkDate);
            acc.fertileDaysEvaluated++;
            overall.fertileDaysEvaluated++;
            byN[nBucket].fertileDaysEvaluated++;
            if (isEligibleRegular) eligibleRegularByN[nBucket].fertileDaysEvaluated++;
            if (fAssess.level === 'low') {
              acc.lowOnFertileDayCount++;
              overall.lowOnFertileDayCount++;
              byN[nBucket].lowOnFertileDayCount++;
              if (isEligibleRegular) eligibleRegularByN[nBucket].lowOnFertileDayCount++;
            }
          }
        }
      }
    }

    byProfile[profileName] = finalizeMetrics(acc);
  }

  const finalizedByN = {};
  const finalizedEligibleRegularByN = {};
  for (const key of ['2', '3', '4', '6', '8', '12+']) {
    if (byN[key]) finalizedByN[key] = finalizeMetrics(byN[key]);
    if (eligibleRegularByN[key]) finalizedEligibleRegularByN[key] = finalizeMetrics(eligibleRegularByN[key]);
  }

  return {
    seed,
    nominalCoverage:
      (predictParams.quantileHigh ?? 0.90) - (predictParams.quantileLow ?? 0.10),
    overall: finalizeMetrics(overall),
    byProfile,
    byN: finalizedByN,
    eligibleRegularByN: finalizedEligibleRegularByN,
  };
}

function finalizeMetrics(acc) {
  const n = Math.max(1, acc.predictions);
  const ovN = Math.max(1, acc.ovEvalCount);
  const fertN = Math.max(1, acc.fertileDaysEvaluated);
  return {
    predictions: acc.predictions,
    periodMaeDays: Math.round((acc.periodAbsErrSum / n) * 100) / 100,
    periodCoverage: Math.round((acc.periodCovered / n) * 1000) / 1000,
    meanPeriodWidthDays: Math.round((acc.periodWidthSum / n) * 100) / 100,
    ovulationEvals: acc.ovEvalCount,
    ovulationMaeDays: Math.round((acc.ovAbsErrSum / ovN) * 100) / 100,
    ovulationCoverage: Math.round((acc.ovCovered / ovN) * 1000) / 1000,
    meanOvulationWidthDays: Math.round((acc.ovWidthSum / ovN) * 100) / 100,
    fertileDaysEvaluated: acc.fertileDaysEvaluated,
    lowOnFertileDayCount: acc.lowOnFertileDayCount,
    lowOnFertileDayRate: Math.round((acc.lowOnFertileDayCount / fertN) * 100000) / 100000,
  };
}
