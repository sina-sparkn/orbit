// tools/third_backtest.mjs — THIRD completely independent synthetic validator (never tuned on).
// Distinct PRNG (sfc32), Weibull/mixture/heavy-tail follicular, empirical skewed luteal + FHM jitter,
// step-down shifts, seasonal modulation, and high-missingness BBT.

import {
  predictCycle,
  assessDailyFertility,
  addDays,
  formatISODate,
  diffDays,
} from '../tgcloud/lib/cycle.js';

// sfc32 PRNG (distinct from mulberry32 and xorshift32)
function sfc32(seed = 31415926) {
  let a = 0x9e3779b9 ^ seed;
  let b = 0x243f6a88 ^ (seed << 1);
  let c = 0xb7e15162 ^ (seed >>> 1);
  let d = 1;
  return function rand() {
    a |= 0; b |= 0; c |= 0; d |= 0;
    const t = (((a + b) | 0) + d) | 0;
    d = (d + 1) | 0;
    a = b ^ (b >>> 9);
    b = (c + (c << 3)) | 0;
    c = (c << 21) | (c >>> 11);
    c = (c + t) | 0;
    return (t >>> 0) / 4294967296;
  };
}

function sampleStdNormal(rng) {
  const u1 = Math.max(1e-12, rng());
  const u2 = rng();
  return Math.sqrt(-2 * Math.log(u1)) * Math.cos(2 * Math.PI * u2);
}

// Weibull sampler
function sampleWeibull(rng, k, lambda) {
  const u = Math.max(1e-12, rng());
  return lambda * Math.pow(-Math.log(u), 1 / k);
}

// Student-t sampler (via normal / sqrt(chi2/df))
function sampleStudentT(rng, df = 4) {
  const z = sampleStdNormal(rng);
  let chi2 = 0;
  for (let i = 0; i < df; i++) {
    const g = sampleStdNormal(rng);
    chi2 += g * g;
  }
  return z / Math.sqrt(Math.max(1e-6, chi2 / df));
}

// Empirical skewed discrete luteal PMF (inspired by Bull et al. 2019: ~12.4d mean, heavier left tail)
const LUTEAL_CDF = [
  [9, 0.04],
  [10, 0.11],
  [11, 0.24],
  [12, 0.45],
  [13, 0.69],
  [14, 0.87],
  [15, 0.96],
  [16, 1.00],
];
function sampleEmpiricalLuteal(rng) {
  const u = rng();
  for (const [val, p] of LUTEAL_CDF) {
    if (u <= p) return val;
  }
  return 13;
}

function bucketN(n) {
  if (n >= 12) return '12+';
  if (n >= 8) return '8-11';
  if (n >= 6) return '6-7';
  if (n >= 4) return '4-5';
  if (n === 3) return '3';
  if (n === 2) return '2';
  return '0-1';
}

function makeAcc() {
  return {
    predictions: 0,
    periodAbsErr: 0,
    periodCovered: 0,
    periodWidth: 0,
    ovEvals: 0,
    ovCovered: 0,
    ovWidth: 0,
    fertileDays: 0,
    lowOnFertile: 0,
    lowDays: 0,
    lowThatAreFertile: 0,
    postConfLowDays: 0,
    postConfLowBeforeOv: 0,
  };
}

function finalize(acc) {
  const pN = Math.max(1, acc.predictions);
  const oN = Math.max(1, acc.ovEvals);
  return {
    predictions: acc.predictions,
    periodMae: Number((acc.periodAbsErr / pN).toFixed(2)),
    periodCoverage: Number((acc.periodCovered / pN).toFixed(4)),
    periodWidth: Number((acc.periodWidth / pN).toFixed(2)),
    ovulationEvals: acc.ovEvals,
    ovulationCoverage: Number((acc.ovCovered / oN).toFixed(4)),
    ovulationWidth: Number((acc.ovWidth / oN).toFixed(2)),
    fertileDays: acc.fertileDays,
    lowOnFertileCount: acc.lowOnFertile,
    lowOnFertileRate: acc.fertileDays ? Number((acc.lowOnFertile / acc.fertileDays).toFixed(5)) : 0,
    lowDays: acc.lowDays,
    lowThatAreFertileRate: acc.lowDays ? Number((acc.lowThatAreFertile / acc.lowDays).toFixed(5)) : 0,
    postConfLowDays: acc.postConfLowDays,
    postConfLowBeforeOvCount: acc.postConfLowBeforeOv,
  };
}

const COHORTS = [
  'weibull_skewed',
  'mixture_delayed_ov',
  'student_t_heavy_tail',
  'step_down_shift',
  'seasonal_modulation',
  'high_missing_bbt',
];

function generateThirdSubject(cohort, rng, cycles = 20, startIso = '2023-03-01') {
  const subjMeanFoll = 15.5 + sampleStdNormal(rng, 0, 2.0);
  const missingRate = cohort === 'high_missing_bbt' ? (0.30 + rng() * 0.20) : (0.10 + rng() * 0.25);
  const distRate = cohort === 'high_missing_bbt' ? 0.12 : 0.06;
  const anovRate = cohort === 'mixture_delayed_ov' ? 0.15 : 0.07;

  const out = [];
  let curStart = startIso;

  for (let c = 0; c < cycles; c++) {
    const anov = rng() < anovRate;
    let foll = 15;
    const lut = sampleEmpiricalLuteal(rng);

    if (cohort === 'weibull_skewed') {
      foll = Math.round(7 + sampleWeibull(rng, 2.8, Math.max(4, subjMeanFoll - 7)) + (anov ? 5 : 0));
    } else if (cohort === 'mixture_delayed_ov') {
      const delayed = rng() < 0.22;
      foll = Math.round(
        delayed
          ? subjMeanFoll + 9 + sampleStdNormal(rng, 0, 3.0)
          : subjMeanFoll + sampleStdNormal(rng, 0, 2.0),
      );
      if (anov) foll += 4;
    } else if (cohort === 'student_t_heavy_tail') {
      foll = Math.round(subjMeanFoll + sampleStudentT(rng, 4) * 2.2 + (anov ? 5 : 0));
    } else if (cohort === 'step_down_shift') {
      const shift = c >= 9 ? -5 : 0;
      foll = Math.round(subjMeanFoll + 3 + shift + sampleStdNormal(rng, 0, 2.1) + (anov ? 4 : 0));
    } else if (cohort === 'seasonal_modulation') {
      const seasonal = 3.0 * Math.sin((2 * Math.PI * c) / 12);
      foll = Math.round(subjMeanFoll + seasonal + sampleStdNormal(rng, 0, 2.0) + (anov ? 4 : 0));
    } else if (cohort === 'high_missing_bbt') {
      foll = Math.round(subjMeanFoll + sampleStdNormal(rng, 0, 2.6) + (anov ? 5 : 0));
    }

    foll = Math.max(8, Math.min(55, foll));
    const cycleLen = Math.min(82, Math.max(18, foll + lut));
    const nextStart = formatISODate(addDays(curStart, cycleLen));
    const trueOv = anov ? null : formatISODate(addDays(curStart, foll));

    // Include occasional +1d FHM detection lag jitter (post-ovulatory temp rise isn't always instant)
    const riseLag = rng() < 0.25 ? 2 : 1;
    const logs = [];
    for (let d = 0; d < cycleLen; d++) {
      const iso = formatISODate(addDays(curStart, d));
      const log = { logDate: iso };
      if (rng() >= missingRate) {
        const isDist = rng() < distRate;
        const isHigh = !anov && d >= foll + riseLag;
        log.bbtTemp = Number(((isHigh ? 36.66 : 36.20) + sampleStdNormal(rng, 0, 0.07) + (isDist ? 0.55 : 0)).toFixed(2));
        if (isDist) log.tempDisturbance = 'alcohol';
      }
      log.cervicalMucus = !anov && d >= foll - 3 && d <= foll ? 'egg_white' : 'dry';
      logs.push(log);
    }

    out.push({ startDate: curStart, nextStartDate: nextStart, cycleLen, foll, lut, anov, trueOv, logs });
    curStart = nextStart;
  }
  return out;
}

export function runThirdBacktest({
  seed = 31415926,
  subjectsPerCohort = 200,
  cyclesPerSubject = 20,
  withBbt = false,
} = {}) {
  const rng = sfc32(seed);
  const byCohort = {};
  const byN = {};
  const overall = makeAcc();

  for (const cohort of COHORTS) {
    const cAcc = makeAcc();
    for (let s = 0; s < subjectsPerCohort; s++) {
      const cycs = generateThirdSubject(cohort, rng, cyclesPerSubject);
      const loggedPeriods = [{ id: 1, startDate: cycs[0].startDate, isApproximate: false }];

      for (let k = 0; k < cycs.length - 1; k++) {
        const cyc = cycs[k];
        if (k > 0) loggedPeriods.push({ id: loggedPeriods.length + 1, startDate: cyc.startDate, isApproximate: false });
        if (loggedPeriods.length < 3) continue;

        const evalOffset = !cyc.anov && cyc.trueOv ? Math.min(cyc.cycleLen - 1, cyc.foll + 5) : Math.min(cyc.cycleLen - 1, 2);
        const evalToday = addDays(cyc.startDate, evalOffset);
        const evalTodayIso = formatISODate(evalToday);

        let dailyLogs = null;
        let currentCycleLogs = null;
        if (withBbt) {
          dailyLogs = [];
          for (let li = 0; li <= k; li++) {
            for (const dl of cycs[li].logs) {
              if (dl.logDate <= evalTodayIso) dailyLogs.push(dl);
            }
          }
          const prevTail = k > 0 ? cycs[k - 1].logs.slice(-2) : [];
          currentCycleLogs = [...prevTail, ...cyc.logs.filter((dl) => dl.logDate <= evalTodayIso)];
        }

        const pred = predictCycle(loggedPeriods, { today: evalToday, dailyLogs, mode: 'tracking', ageGroup: 'adult' });
        const nBucket = bucketN(pred.stats.validCycleCount);
        if (!byN[nBucket]) byN[nBucket] = makeAcc();

        const pStartIso = formatISODate(pred.nextPeriodRange.start);
        const pEndIso = formatISODate(pred.nextPeriodRange.end);
        const pErr = Math.abs(diffDays(pred.nextPeriodPoint, cyc.nextStartDate));
        const pCov = cyc.nextStartDate >= pStartIso && cyc.nextStartDate <= pEndIso ? 1 : 0;
        const pW = diffDays(pred.nextPeriodRange.start, pred.nextPeriodRange.end) + 1;

        for (const acc of [overall, cAcc, byN[nBucket]]) {
          acc.predictions++;
          acc.periodAbsErr += pErr;
          acc.periodCovered += pCov;
          acc.periodWidth += pW;
        }

        if (!cyc.anov && cyc.trueOv && pred.ovulationRange) {
          const ovStartIso = formatISODate(pred.ovulationRange.start);
          const ovEndIso = formatISODate(pred.ovulationRange.end);
          const ovCov = cyc.trueOv >= ovStartIso && cyc.trueOv <= ovEndIso ? 1 : 0;
          const ovW = diffDays(pred.ovulationRange.start, pred.ovulationRange.end) + 1;

          for (const acc of [overall, cAcc, byN[nBucket]]) {
            acc.ovEvals++;
            acc.ovCovered += ovCov;
            acc.ovWidth += ovW;
          }

          const trueFertStart = formatISODate(addDays(cyc.trueOv, -5));
          const trueFertEnd = formatISODate(addDays(cyc.trueOv, 1));
          const evalConfirmed = Boolean(
            pred.symptoThermal?.available &&
            pred.symptoThermal?.ovulationConfirmed &&
            pred.symptoThermal?.phaseKey === 'postOvulatory',
          );

          for (let d = 0; d < cyc.cycleLen; d++) {
            const dIso = formatISODate(addDays(cyc.startDate, d));
            const isFertile = dIso >= trueFertStart && dIso <= trueFertEnd;
            const fa = assessDailyFertility(pred, dIso, { dailyLogs: currentCycleLogs });
            const isLow = fa.level === 'low';
            for (const acc of [overall, cAcc, byN[nBucket]]) {
              if (isFertile) {
                acc.fertileDays++;
                if (isLow) acc.lowOnFertile++;
              }
              if (isLow) {
                acc.lowDays++;
                if (isFertile) acc.lowThatAreFertile++;
                if (evalConfirmed && fa.reasonKey === 'sympto_post_ovulatory') {
                  acc.postConfLowDays++;
                  if (dIso < cyc.trueOv) acc.postConfLowBeforeOv++;
                }
              }
            }
          }
        }
      }
    }
    byCohort[cohort] = finalize(cAcc);
  }

  const finalizedByN = {};
  for (const k of ['2', '3', '4-5', '6-7', '8-11', '12+']) {
    if (byN[k]) finalizedByN[k] = finalize(byN[k]);
  }
  return { seed, subjectsPerCohort, cyclesPerSubject, withBbt, nominalCoverage: 0.80, overall: finalize(overall), byCohort, byN: finalizedByN };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const args = process.argv.slice(2);
  const seed = args[0] ? Number(args[0]) : 31415926;
  const mode = args[1] || 'both';
  const out = {};
  if (mode === 'cal' || mode === 'both') {
    out.calendarOnly = runThirdBacktest({ seed, subjectsPerCohort: 200, cyclesPerSubject: 20, withBbt: false });
  }
  if (mode === 'bbt' || mode === 'both') {
    out.bbtAugmented = runThirdBacktest({ seed, subjectsPerCohort: 200, cyclesPerSubject: 20, withBbt: true });
  }
  console.log(JSON.stringify(out, null, 2));
}
