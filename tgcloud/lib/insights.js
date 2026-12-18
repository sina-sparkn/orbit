// tgcloud/lib/insights.js — Evidence-based personal cycle insights engine (pure functions, zero medical or causal claims).

import {
  parseISODate,
  diffDays,
  computeCycleStats,
  getPredictionSuppression,
} from './cycle.js';
import { toPersianDigits } from './strings.js';
import { formatSymptomLabel, formatPmsLabel } from './i18n.js';

/**
 * Classifies a daily log strictly separating user-recorded bleeding days from
 * calendar-estimated relative windows. Never treats calendar math as biologically confirmed ovulation.
 */
function classifyLogContext(log, sortedPeriods, typicalLen = 28) {
  const logDateStr = log?.logDate;
  if (!logDateStr || !sortedPeriods || sortedPeriods.length === 0) return null;
  const logD = parseISODate(logDateStr);
  if (!logD) return null;

  let matchingPeriod = null;
  let nextPeriod = null;
  for (let i = sortedPeriods.length - 1; i >= 0; i--) {
    if (sortedPeriods[i].startDate <= logDateStr) {
      matchingPeriod = sortedPeriods[i];
      nextPeriod = sortedPeriods[i + 1] || null;
      break;
    }
  }
  if (!matchingPeriod) return null;

  const cycleId = matchingPeriod.startDate;
  const startD = parseISODate(matchingPeriod.startDate);
  const cycleDay = diffDays(startD, logD) + 1;
  if (cycleDay < 1 || cycleDay > 60) return null;

  // 1. Observed bleeding days: recorded period interval OR explicit menstrual flow log
  if (matchingPeriod.endDate) {
    if (logDateStr >= matchingPeriod.startDate && logDateStr <= matchingPeriod.endDate) {
      return { cycleId, bucket: 'observed_bleeding', isObservedFact: true };
    }
  } else if (log.flow === 'light' || log.flow === 'medium' || log.flow === 'heavy') {
    return { cycleId, bucket: 'observed_bleeding', isObservedFact: true };
  }

  // 2. Calendar-estimated relative windows (only when a completed cycle or reference length exists)
  const cycleLen = nextPeriod
    ? diffDays(startD, parseISODate(nextPeriod.startDate))
    : Math.round(typicalLen || 28);

  if (cycleLen >= 20 && cycleDay >= cycleLen - 7 && cycleDay <= cycleLen) {
    return { cycleId, bucket: 'estimated_pre_period', isObservedFact: false };
  }

  if (cycleLen >= 20 && cycleDay >= Math.max(6, cycleLen - 17) && cycleDay < cycleLen - 7) {
    return { cycleId, bucket: 'estimated_mid_cycle', isObservedFact: false };
  }

  return { cycleId, bucket: 'estimated_post_bleeding', isObservedFact: false };
}

const BUCKET_COPY = {
  observed_bleeding: {
    en: 'recorded bleeding days (observed)',
    fa: 'روزهای خونریزی ثبت‌شده (مشاهده‌شده)',
    noteEn: 'descriptive observation across logged cycles — not a causal link or medical diagnosis',
    noteFa: 'مشاهده توصیفی از ثبت‌های شما — نه رابطه علی یا تشخیص پزشکی',
  },
  estimated_pre_period: {
    en: 'days before your next period (calendar-estimated window)',
    fa: 'روزهای نزدیک به شروع پریود بعدی (بازه تخمینی تقویمی)',
    noteEn: 'calendar estimate only — not a biologically confirmed phase, causal link, or medical diagnosis',
    noteFa: 'صرفاً برآورد تقویمی است — نه تایید بیولوژیکی فاز، رابطه علی یا تشخیص پزشکی',
  },
  estimated_mid_cycle: {
    en: 'mid-cycle days (calendar-estimated window)',
    fa: 'میانه چرخه (بازه تخمینی تقویمی)',
    noteEn: 'calendar estimate only — not a biologically confirmed ovulation window or diagnosis',
    noteFa: 'صرفاً برآورد تقویمی است — نه تایید بیولوژیکی تخمک‌گذاری یا تشخیص پزشکی',
  },
  estimated_post_bleeding: {
    en: 'days following recorded bleeding (calendar-estimated window)',
    fa: 'روزهای پس از خونریزی ثبت‌شده (بازه تخمینی تقویمی)',
    noteEn: 'descriptive pattern only — not a biologically confirmed phase or diagnosis',
    noteFa: 'صرفاً الگوی توصیفی — نه تایید بیولوژیکی فاز یا تشخیص پزشکی',
  },
};

/**
 * Generates personal insights strictly from observed periods and daily logs.
 * Requires cross-cycle evidence for symptom patterns and clearly separates observed facts from calendar estimates.
 */
export function generateCycleInsights(periodsList = [], dailyLogsList = [], user = {}, todayStr = null) {
  const sortedPeriods = [...(periodsList || [])]
    .filter((p) => p && p.startDate)
    .sort((a, b) => a.startDate.localeCompare(b.startDate));

  const insights = [];
  let stats = null;

  if (sortedPeriods.length >= 2) {
    stats = computeCycleStats(sortedPeriods, {
      isTeen: Boolean(user?.isTeen),
      mode: user?.mode || 'tracking',
      userTypicalLength: user?.typicalCycleLength ?? null,
      periodFrequency: user?.periodFrequency ?? null,
    });
  }

  // 1. Sustained cycle length trend (requires >= 4 valid cycles & consistent shift)
  if (stats && stats.validCycleCount >= 4 && stats.recentMean != null && stats.earlierMean != null) {
    const delta = stats.trendDelta;
    if (Math.abs(delta) >= 3 && (stats.patternShiftDetected || Math.abs(delta) >= 4)) {
      const directionEn = delta > 0 ? 'longer' : 'shorter';
      const directionFa = delta > 0 ? 'بلندتر' : 'کوتاه‌تر';
      const absDelta = Math.abs(delta);
      insights.push({
        id: 'cycle_trend',
        category: 'trend',
        titleEn: `Recent cycles have been ${directionEn}`,
        titleFa: `چرخه‌های اخیر ${directionFa} شده‌اند`,
        bodyEn: `Your last 2 observed cycles averaged ${stats.recentMean}d compared with ${stats.earlierMean}d across earlier cycles (${delta > 0 ? '+' : ''}${delta}d difference).`,
        bodyFa: `میانگین ۲ چرخه ثبت‌شده اخیر شما ${toPersianDigits(stats.recentMean)} روز بوده، در حالی که چرخه‌های قبلی به‌طور میانگین ${toPersianDigits(stats.earlierMean)} روز بوده‌اند (تفاوت ${toPersianDigits(absDelta)} روز).`,
        evidenceCount: stats.validCycleCount,
      });
    }
  }

  // 2. Cycle variability summary (requires >= 3 valid cycles)
  if (stats && stats.validCycleCount >= 3 && stats.minLength != null && stats.maxLength != null) {
    const span = stats.maxLength - stats.minLength;
    const n = stats.validCycleCount;
    if (span <= 4) {
      insights.push({
        id: 'cycle_consistency',
        category: 'variability',
        titleEn: 'Consistent cycle lengths observed',
        titleFa: 'ثبات نسبی در طول چرخه‌ها',
        bodyEn: `Across your last ${n} observed cycles, lengths stayed within a ${stats.minLength}–${stats.maxLength}d range.`,
        bodyFa: `در ${toPersianDigits(n)} چرخه ثبت‌شده اخیر، طول دوره‌ها در بازه ${toPersianDigits(stats.minLength)} تا ${toPersianDigits(stats.maxLength)} روز بوده است.`,
        evidenceCount: n,
      });
    } else {
      insights.push({
        id: 'cycle_variability',
        category: 'variability',
        titleEn: 'Cycle length variation observed',
        titleFa: 'تنوع در طول چرخه‌های ثبت‌شده',
        bodyEn: `Your last ${n} observed cycles ranged from ${stats.minLength}d to ${stats.maxLength}d (±${Math.round(stats.spread)}d sample spread).`,
        bodyFa: `در ${toPersianDigits(n)} چرخه اخیر، طول دوره‌ها بین ${toPersianDigits(stats.minLength)} تا ${toPersianDigits(stats.maxLength)} روز متغیر بوده است (±${toPersianDigits(Math.round(stats.spread))} روز).`,
        evidenceCount: n,
      });
    }
  }

  // 3. Observed bleeding duration pattern (requires >= 3 completed periods with endDate)
  const allPeriods = sortedPeriods;
  const completedBleeds = sortedPeriods
    .filter((p) => p.endDate && p.endDate >= p.startDate)
    .slice(-6)
    .map((p) => diffDays(parseISODate(p.startDate), parseISODate(p.endDate)) + 1)
    .filter((d) => d >= 1 && d <= 21);

  if (completedBleeds.length >= 3) {
    const minB = Math.min(...completedBleeds);
    const maxB = Math.max(...completedBleeds);
    const avgB = Math.round((completedBleeds.reduce((a, b) => a + b, 0) / completedBleeds.length) * 10) / 10;
    insights.push({
      id: 'bleeding_duration',
      category: 'bleeding',
      titleEn: `Observed bleeding length: ~${Math.round(avgB)} days`,
      titleFa: `مدت خونریزی ثبت‌شده: حدود ${toPersianDigits(Math.round(avgB))} روز`,
      bodyEn: avgB > 7
        ? `Across ${completedBleeds.length} recorded periods, bleeding lasted ${minB}–${maxB} days (avg ${avgB}d). For bleeding lasting more than 7 days, consider consulting a healthcare professional.`
        : `Across ${completedBleeds.length} recorded periods, bleeding lasted ${minB}–${maxB} days (avg ${avgB}d).`,
      bodyFa: avgB > 7
        ? `بر اساس ${toPersianDigits(completedBleeds.length)} دوره ثبت‌شده، خونریزی بین ${toPersianDigits(minB)} تا ${toPersianDigits(maxB)} روز بوده است (میانگین ${toPersianDigits(avgB)} روز). در خونریزی بیش از ۷ روز، بهتر است با پزشک مشورت کنی.`
        : `بر اساس ${toPersianDigits(completedBleeds.length)} دوره ثبت‌شده، خونریزی بین ${toPersianDigits(minB)} تا ${toPersianDigits(maxB)} روز بوده است (میانگین ${toPersianDigits(avgB)} روز).`,
      evidenceCount: completedBleeds.length,
    });
  }

  // Compute suppression flags per warning type (Item 5)
  const sup = getPredictionSuppression(user);
  const todayDRef = todayStr ? parseISODate(todayStr) : null;
  let inPostpartum6Weeks = sup.postpartum;
  if (sup.postpartum && user?.postpartumDate && todayDRef) {
    const ppD = parseISODate(user.postpartumDate);
    if (ppD) {
      const daysPostpartum = diffDays(ppD, todayDRef);
      inPostpartum6Weeks = daysPostpartum >= 0 && daysPostpartum <= 42;
    }
  }
  const suppressCycleLengthWarnings =
    sup.pregnant || inPostpartum6Weeks || sup.breastfeeding || sup.hormonalContraception;
  const suppressProlongedBleed = inPostpartum6Weeks || sup.breastfeeding;
  const suppressSpotting = inPostpartum6Weeks || sup.breastfeeding || sup.hormonalContraception;

  // Non-diagnostic clinical consult nudges (never diagnose; purely advise speaking with a clinician)
  const prolongedBleeds = completedBleeds.filter((d) => d > 7);
  if (prolongedBleeds.length >= 1 && !suppressProlongedBleed) {
    if (sup.pregnant) {
      insights.push({
        id: 'warning_bleeding_pregnancy',
        category: 'clinical_warning',
        clinicianReview: true,
        titleEn: 'Bleeding logged during pregnancy',
        titleFa: 'خونریزی در بارداری ثبت شده',
        bodyEn: 'Bleeding during pregnancy: contact your provider to check in.',
        bodyFa: 'خونریزی در بارداری: بهتره با پزشک یا ماما تماس بگیری تا بررسی بشه.',
        evidenceCount: prolongedBleeds.length,
      });
    } else {
      const maxBleed = Math.max(...prolongedBleeds);
      insights.push({
        id: 'warning_prolonged_bleeding',
        category: 'clinical_warning',
        titleEn: `Bleeding over 7 days logged (${maxBleed}d)`,
        titleFa: `خونریزی بیش از ۷ روز ثبت شده (${toPersianDigits(maxBleed)} روز)`,
        bodyEn: `${prolongedBleeds.length} logged period${prolongedBleeds.length === 1 ? '' : 's'} lasted more than 7 days (up to ${maxBleed}d). It may be best to consult a healthcare professional.`,
        bodyFa: `${toPersianDigits(prolongedBleeds.length)} دوره ثبت‌شده بیش از ۷ روز طول کشیده است (تا ${toPersianDigits(maxBleed)} روز). در این شرایط بهتر است با پزشک مشورت کنی.`,
        evidenceCount: prolongedBleeds.length,
      });
    }
  }

  if (!suppressCycleLengthWarnings && stats && Array.isArray(stats.cycleLengths)) {
    const shortCycles = stats.cycleLengths.filter((l) => l < 21);
    if (shortCycles.length >= 2) {
      insights.push({
        id: 'warning_short_cycles',
        category: 'clinical_warning',
        titleEn: `Repeated cycles under 21 days (${shortCycles.length} logged)`,
        titleFa: `چرخه‌های مکرر زیر ۲۱ روز (${toPersianDigits(shortCycles.length)} مورد)`,
        bodyEn: `${shortCycles.length} recorded cycles were shorter than 21 days (${Math.min(...shortCycles)}–${Math.max(...shortCycles)}d). It may be best to consult a healthcare professional.`,
        bodyFa: `${toPersianDigits(shortCycles.length)} چرخه ثبت‌شده کوتاه‌تر از ۲۱ روز بوده است (${toPersianDigits(Math.min(...shortCycles))} تا ${toPersianDigits(Math.max(...shortCycles))} روز). بهتر است با پزشک مشورت کنی.`,
        evidenceCount: shortCycles.length,
      });
    }

    const longCycles = stats.cycleLengths.filter((l) => l > 35);
    if (longCycles.length >= 2) {
      insights.push({
        id: 'warning_long_cycles',
        category: 'clinical_warning',
        titleEn: `Repeated cycles over 35 days (${longCycles.length} logged)`,
        titleFa: `چرخه‌های مکرر بالای ۳۵ روز (${toPersianDigits(longCycles.length)} مورد)`,
        bodyEn: `${longCycles.length} recorded cycles lasted over 35 days (${Math.min(...longCycles)}–${Math.max(...longCycles)}d). It may be best to consult a healthcare professional.`,
        bodyFa: `${toPersianDigits(longCycles.length)} چرخه ثبت‌شده بلندتر از ۳۵ روز بوده است (${toPersianDigits(Math.min(...longCycles))} تا ${toPersianDigits(Math.max(...longCycles))} روز). بهتر است با پزشک مشورت کنی.`,
        evidenceCount: longCycles.length,
      });
    }
  }

  if (!suppressCycleLengthWarnings && allPeriods.length >= 1) {
    const latestStart = allPeriods[allPeriods.length - 1].startDate;
    const todayD = todayStr ? parseISODate(todayStr) : null;
    const daysSinceLast = todayD ? diffDays(parseISODate(latestStart), todayD) : 0;
    const longOutlier = (stats?.outliersExcluded || []).find((len) => len > 90) || 0;
    if (daysSinceLast > 90 || longOutlier > 90) {
      const observedGap = Math.max(daysSinceLast, longOutlier);
      insights.push({
        id: 'warning_over_90d_gap',
        category: 'clinical_warning',
        titleEn: `Over 90 days without a logged period (${observedGap}d)`,
        titleFa: `بیش از ۹۰ روز بدون پریود ثبت‌شده (${toPersianDigits(observedGap)} روز)`,
        bodyEn: `An interval of ${observedGap} days without a period was observed in your logs. If you haven't missed a log entry, consider consulting a healthcare professional.`,
        bodyFa: `فاصله ${toPersianDigits(observedGap)} روزه بدون پریود در گزارش‌های شما دیده شده است. اگر تاریخ دوره‌ای جا نمانده، بهتر است با پزشک مشورت کنی.`,
        evidenceCount: 1,
      });
    }
  }

  // 4. Cross-cycle recurring symptoms / PMS / pain (requires >= 2 DISTINCT cycles, never 1 cycle!)
  const logs = [...(dailyLogsList || [])]
    .filter((l) => l && l.logDate)
    .sort((a, b) => a.logDate.localeCompare(b.logDate));

  if (sortedPeriods.length >= 2 && logs.length >= 2) {
    const typicalLen = stats?.typicalLength || user?.typicalCycleLength || 28;
    const statsByKey = new Map();

    for (const log of logs) {
      const ctx = classifyLogContext(log, sortedPeriods, typicalLen);
      if (!ctx) continue;

      const recordItem = (kind, key) => {
        const mapKey = `${kind}:${key}:${ctx.bucket}`;
        let entry = statsByKey.get(mapKey);
        if (!entry) {
          entry = { kind, key, bucket: ctx.bucket, count: 0, cycles: new Set() };
          statsByKey.set(mapKey, entry);
        }
        entry.count++;
        entry.cycles.add(ctx.cycleId);
      };

      if (Array.isArray(log.symptoms)) {
        for (const s of log.symptoms) recordItem('sym', s);
      }
      if (Array.isArray(log.pmsSymptoms)) {
        for (const p of log.pmsSymptoms) recordItem('pms', p);
      }
      if (log.painLevel != null && Number(log.painLevel) >= 3) {
        recordItem('pain', 'moderate_severe_pain');
      }
    }

    let topPattern = null;
    for (const entry of statsByKey.values()) {
      // Strictly require recurrence across at least 2 distinct cycles
      if (entry.cycles.size < 2) continue;
      if (
        !topPattern ||
        entry.cycles.size > topPattern.cycles.size ||
        (entry.cycles.size === topPattern.cycles.size && entry.count > topPattern.count)
      ) {
        topPattern = entry;
      }
    }

    if (topPattern) {
      const bucketMeta = BUCKET_COPY[topPattern.bucket] || BUCKET_COPY.estimated_pre_period;
      const cycleCount = topPattern.cycles.size;
      const itemEn =
        topPattern.kind === 'sym'
          ? formatSymptomLabel(topPattern.key, 'en')
          : topPattern.kind === 'pms'
            ? formatPmsLabel(topPattern.key, 'en')
            : 'Notable pain (3+/5)';
      const itemFa =
        topPattern.kind === 'sym'
          ? formatSymptomLabel(topPattern.key, 'fa')
          : topPattern.kind === 'pms'
            ? formatPmsLabel(topPattern.key, 'fa')
            : 'درد متوسط تا شدید (۳+/۵)';

      insights.push({
        id: 'phase_symptom_pattern',
        category: 'symptoms',
        isCalendarEstimated: topPattern.bucket !== 'observed_bleeding',
        titleEn: `Recurring log: ${itemEn}`,
        titleFa: `ثبت تکرارشونده: ${itemFa}`,
        bodyEn: `Logged ${topPattern.count} times across ${cycleCount} distinct cycles during ${bucketMeta.en} (${bucketMeta.noteEn}).`,
        bodyFa: `این مورد ${toPersianDigits(topPattern.count)} بار در ${toPersianDigits(cycleCount)} چرخه مجزا در ${bucketMeta.fa} ثبت شده است (${bucketMeta.noteFa}).`,
        evidenceCount: cycleCount,
      });
    }
  }

  // 4.5 Frequent spotting pattern (outside immediate bleeding start or repeated across >=3 days / >=2 cycles)
  if (logs.length >= 3 && !suppressSpotting) {
    const spottingLogs = logs.filter((l) => l.flow === 'spotting');
    if (spottingLogs.length >= 3) {
      const spottingDates = new Set(spottingLogs.map((l) => l.logDate));
      const nonBleedStartSpotting = spottingLogs.filter((l) => {
        if (sortedPeriods.length === 0) return true;
        return !sortedPeriods.some((p) => {
          const d = parseISODate(l.logDate);
          const s = parseISODate(p.startDate);
          if (!d || !s) return false;
          const off = diffDays(s, d);
          return off >= 0 && off <= 1;
        });
      });
      if (spottingDates.size >= 4 || nonBleedStartSpotting.length >= 3) {
        if (sup.pregnant) {
          if (!insights.some((i) => i.id === 'warning_bleeding_pregnancy')) {
            insights.push({
              id: 'warning_bleeding_pregnancy',
              category: 'clinical_warning',
              clinicianReview: true,
              titleEn: 'Spotting logged during pregnancy',
              titleFa: 'لکه‌بینی در بارداری ثبت شده',
              bodyEn: 'Bleeding during pregnancy: contact your provider to check in.',
              bodyFa: 'خونریزی در بارداری: بهتره با پزشک یا ماما تماس بگیری تا بررسی بشه.',
              evidenceCount: spottingDates.size,
            });
          }
        } else {
          insights.push({
            id: 'warning_frequent_spotting',
            category: 'clinical_warning',
            titleEn: `Frequent spotting logged (${spottingDates.size} days)`,
            titleFa: `لکه‌بینی مکرر ثبت شده (${toPersianDigits(spottingDates.size)} روز)`,
            bodyEn: `Spotting was logged on ${spottingDates.size} separate days. If this is new or recurring for you, it may be best to consult a healthcare professional.`,
            bodyFa: `در ${toPersianDigits(spottingDates.size)} روز مجزا لکه‌بینی ثبت شده است. اگر این الگو برای شما تکراری است، بهتر است با پزشک مشورت کنی.`,
            evidenceCount: spottingDates.size,
          });
        }
      }
    }
  }

  // 5. Supportive tracking consistency (only when >= 3 logs exist in last 30 days)
  if (todayStr && logs.length >= 3) {
    const todayD = parseISODate(todayStr);
    if (todayD) {
      const recentLogs = logs.filter((l) => {
        const d = parseISODate(l.logDate);
        return d && diffDays(d, todayD) >= 0 && diffDays(d, todayD) <= 30;
      });
      if (recentLogs.length >= 3) {
        insights.push({
          id: 'tracking_consistency',
          category: 'consistency',
          titleEn: `${recentLogs.length} check-ins in the last 30 days`,
          titleFa: `${toPersianDigits(recentLogs.length)} ثبت در ۳۰ روز گذشته`,
          bodyEn: 'Each note or symptom you record adds clearer historical context over time.',
          bodyFa: 'هر یادداشت یا علامتی که ثبت می‌کنی به ثبت دقیق‌تر سابقه شخصی شما کمک می‌کند.',
          evidenceCount: recentLogs.length,
        });
      }
    }
  }

  return {
    hasEnoughData: insights.length > 0,
    insights,
  };
}
