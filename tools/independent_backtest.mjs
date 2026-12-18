// tools/independent_backtest.mjs — Deliberately non-circular independent synthetic cycle validator.
// Does NOT reuse tools/cycle_simulator.js distributions or helpers.
// Zero external dependencies; fixed deterministic seed for reproducibility.

import {
  predictCycle,
  assessDailyFertility,
  addDays,
  formatISODate,
  diffDays,
} from '../tgcloud/lib/cycle.js';

// Independent xorshift32 PRNG (different PRNG family from mulberry32)
function xorshift32(seed = 90012026) {
  let x = seed >>> 0 || 1;
  return function rand() {
    x ^= x << 13;
    x ^= x >>> 17;
    x ^= x << 5;
    return ((x >>> 0) % 4294967296) / 4294967296;
  };
}

function sampleStandardNormal(rng) {
  const u1 = Math.max(1e-12, rng());
  const u2 = rng();
  return Math.sqrt(-2 * Math.log(u1)) * Math.cos(2 * Math.PI * u2);
}

// Marsaglia-Tsang Gamma sampler (alpha >= 1)
function sampleGamma(rng, shape, scale) {
  if (shape < 1) {
    return sampleGamma(rng, shape + 1, scale) * Math.pow(Math.max(1e-12, rng()), 1 / shape);
  }
  const d = shape - 1 / 3;
  const c = 1 / Math.sqrt(9 * d);
  for (;;) {
    let x;
    let v;
    do {
      x = sampleStandardNormal(rng);
      v = 1 + c * x;
    } while (v <= 0);
    v = v * v * v;
    const u = rng();
    if (u < 1 - 0.0331 * x * x * x * x) return d * v * scale;
    if (Math.log(Math.max(1e-12, u)) < 0.5 * x * x + d * (1 - v + Math.log(v))) return d * v * scale;
  }
}

function sampleUniformInt(rng, lo, hi) {
  return lo + Math.floor(rng() * (hi - lo + 1));
}

function sampleBimodalLuteal(rng) {
  const mode = rng() < 0.5 ? 11.0 : 15.0;
  return Math.max(8, Math.min(18, Math.round(mode + sampleStandardNormal(rng, 0, 0.8))));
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
    ovAbsErr: 0,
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
    lowThatAreFertileCount: acc.lowThatAreFertile,
    lowThatAreFertileRate: acc.lowDays ? Number((acc.lowThatAreFertile / acc.lowDays).toFixed(5)) : 0,
    postConfLowDays: acc.postConfLowDays,
    postConfLowBeforeOvCount: acc.postConfLowBeforeOv,
    postConfLowBeforeOvRate: acc.postConfLowDays ? Number((acc.postConfLowBeforeOv / acc.postConfLowDays).toFixed(5)) : 0,
  };
}

const COHORTS = [
  'gamma_uniform_luteal',
  'normal_bimodal_luteal',
  'autocorrelated_ar1',
  'slow_drift',
  'sudden_shift',
  'perimenopause_widening',
];

function generateIndependentSubject(cohort, rng, cycles = 20, startIso = '2024-01-01') {
  const subjMeanFoll = 15 + sampleStandardNormal(rng, 0, 1.8);
  const bbtMissingRate = 0.10 + rng() * 0.30; // 10% - 40% missing BBT days per subject
  const disturbedRate = 0.08;
  const anovRate = cohort === 'perimenopause_widening' ? 0.25 : 0.08;

  const out = [];
  let curStart = startIso;
  let prevFollNoise = 0;

  for (let c = 0; c < cycles; c++) {
    const anov = rng() < anovRate;
    let foll = 15;
    let lut = 13;

    if (cohort === 'gamma_uniform_luteal') {
      const targetMean = Math.max(11, subjMeanFoll + (anov ? 5 : 0));
      const shape = 16; // variance = targetMean^2 / 16
      const scale = targetMean / shape;
      foll = Math.round(sampleGamma(rng, shape, scale));
      lut = sampleUniformInt(rng, 10, 16);
    } else if (cohort === 'normal_bimodal_luteal') {
      foll = Math.round(subjMeanFoll + sampleStandardNormal(rng, 0, 3.0) + (anov ? 6 : 0));
      lut = sampleBimodalLuteal(rng);
    } else if (cohort === 'autocorrelated_ar1') {
      const eps = sampleStandardNormal(rng, 0, 2.5);
      const noise = 0.55 * prevFollNoise + eps;
      prevFollNoise = noise;
      foll = Math.round(subjMeanFoll + noise + (anov ? 4 : 0));
      lut = sampleUniformInt(rng, 10, 16);
    } else if (cohort === 'slow_drift') {
      foll = Math.round(subjMeanFoll + c * 0.4 + sampleStandardNormal(rng, 0, 2.2) + (anov ? 4 : 0));
      lut = sampleBimodalLuteal(rng);
    } else if (cohort === 'sudden_shift') {
      const shift = c >= 9 ? 8 : 0;
      foll = Math.round(subjMeanFoll + shift + sampleStandardNormal(rng, 0, 2.0) + (anov ? 4 : 0));
      lut = sampleUniformInt(rng, 10, 16);
    } else if (cohort === 'perimenopause_widening') {
      const sd = 2.0 + c * 0.45;
      foll = Math.round(subjMeanFoll + sampleStandardNormal(rng, 0, sd) + (anov ? 8 : 0));
      lut = rng() < 0.5 ? sampleUniformInt(rng, 10, 16) : sampleBimodalLuteal(rng);
    }

    foll = Math.max(8, Math.min(55, foll));
    const cycleLen = Math.min(80, Math.max(18, foll + lut));
    const nextStart = formatISODate(addDays(curStart, cycleLen));
    const trueOv = anov ? null : formatISODate(addDays(curStart, foll));

    // Generate daily BBT + mucus logs with 10-40% missing BBT and disturbed spikes
    const logs = [];
    for (let d = 0; d < cycleLen; d++) {
      const iso = formatISODate(addDays(curStart, d));
      const log = { logDate: iso };
      if (rng() >= bbtMissingRate) {
        const isDist = rng() < disturbedRate;
        const isHigh = !anov && d >= foll + 1;
        const baseTemp = isHigh ? 36.68 : 36.22;
        const jitter = sampleStandardNormal(rng, 0, 0.06);
        log.bbtTemp = Number((baseTemp + jitter + (isDist ? 0.55 : 0)).toFixed(2));
        if (isDist) log.tempDisturbance = 'fever';
      }
      if (!anov && d >= foll - 3 && d <= foll) {
        log.cervicalMucus = 'egg_white';
      } else {
        log.cervicalMucus = 'dry';
      }
      logs.push(log);
    }

    out.push({
      cycleIndex: c,
      startDate: curStart,
      nextStartDate: nextStart,
      cycleLen,
      foll,
      lut,
      anov,
      trueOv,
      logs,
    });
    curStart = nextStart;
  }
  return out;
}

export function runIndependentBacktest({
  seed = 90012026,
  subjectsPerCohort = 200,
  cyclesPerSubject = 20,
  withBbt = true,
} = {}) {
  const rng = xorshift32(seed);
  const byCohort = {};
  const byN = {};
  const overall = makeAcc();

  for (const cohort of COHORTS) {
    const cAcc = makeAcc();
    const predictOptions = cohort === 'perimenopause_widening'
      ? { mode: 'perimenopause', ageGroup: 'perimenopause' }
      : { mode: 'tracking', ageGroup: 'adult' };

    for (let s = 0; s < subjectsPerCohort; s++) {
      const cycs = generateIndependentSubject(cohort, rng, cyclesPerSubject);
      const loggedPeriods = [{ id: 1, startDate: cycs[0].startDate, isApproximate: false }];

      for (let k = 0; k < cycs.length - 1; k++) {
        const cyc = cycs[k];
        if (k > 0) {
          loggedPeriods.push({ id: loggedPeriods.length + 1, startDate: cyc.startDate, isApproximate: false });
        }
        if (loggedPeriods.length < 3) continue; // need >= 2 completed intervals

        const evalDayOffset = !cyc.anov && cyc.trueOv ? Math.min(cyc.cycleLen - 1, cyc.foll + 4) : Math.min(cyc.cycleLen - 1, 2);
        const evalToday = addDays(cyc.startDate, evalDayOffset);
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
          // findRecentLogSignals only inspects [d-2, d]; passing only current cycle (+ prev 2d) is mathematically identical and ~10x faster.
          const prevTail = k > 0 ? cycs[k - 1].logs.slice(-2) : [];
          currentCycleLogs = [
            ...prevTail,
            ...cyc.logs.filter((dl) => dl.logDate <= evalTodayIso),
          ];
        }

        const pred = predictCycle(loggedPeriods, {
          today: evalToday,
          dailyLogs,
          ...predictOptions,
        });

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

          // Evaluate every day of this cycle up to evalToday (and check fertile window)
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

  return {
    seed,
    subjectsPerCohort,
    cyclesPerSubject,
    withBbt,
    nominalCoverage: 0.80,
    overall: finalize(overall),
    byCohort,
    byN: finalizedByN,
  };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const args = process.argv.slice(2);
  const seed = args[0] ? Number(args[0]) : 90012026;
  const mode = args[1] || 'both';
  const out = {};
  if (mode === 'cal' || mode === 'both') {
    out.calendarOnly = runIndependentBacktest({ seed, subjectsPerCohort: 200, cyclesPerSubject: 20, withBbt: false });
  }
  if (mode === 'bbt' || mode === 'both') {
    out.bbtAugmented = runIndependentBacktest({ seed, subjectsPerCohort: 200, cyclesPerSubject: 20, withBbt: true });
  }
  console.log(JSON.stringify(out, null, 2));
}
