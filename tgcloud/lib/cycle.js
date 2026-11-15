// tgcloud/lib/cycle.js — Pure menstrual cycle prediction logic, phase math, and statistics.

export function parseISODate(str) {
  if (!str) return null;
  if (str instanceof Date) {
    return new Date(Date.UTC(str.getUTCFullYear(), str.getUTCMonth(), str.getUTCDate()));
  }
  const parts = String(str).slice(0, 10).split('-').map(Number);
  if (parts.length < 3 || isNaN(parts[0]) || isNaN(parts[1]) || isNaN(parts[2])) {
    return null;
  }
  return new Date(Date.UTC(parts[0], parts[1] - 1, parts[2]));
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
  const normalized = [];

  for (const item of periods) {
    if (!item) continue;
    if (item instanceof Date) {
      normalized.push({
        startDate: formatISODate(item),
        date: parseISODate(formatISODate(item)),
        isApproximate: false,
      });
    } else if (typeof item === 'string') {
      const d = parseISODate(item);
      if (d) {
        normalized.push({
          startDate: formatISODate(d),
          date: d,
          isApproximate: false,
        });
      }
    } else if (typeof item === 'object' && item.startDate) {
      const d = parseISODate(item.startDate);
      if (d) {
        normalized.push({
          startDate: formatISODate(d),
          date: d,
          isApproximate: Boolean(item.isApproximate),
          endDate: item.endDate || null,
        });
      }
    }
  }

  normalized.sort((a, b) => a.date.getTime() - b.date.getTime());
  return normalized;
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
    maxCyclesToUse = 6,
    maxValidLength = 90,
    userTypicalLength = 28,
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
  let spread = 5.0;

  if (n === 0) {
    typical = prior || 28.0;
    spread = 5.0;
  } else if (n === 1) {
    mean = recentValid[0];
    median = recentValid[0];
    // If user specified a prior typical length, shrink toward it; if irregular/null, use pure observed length
    typical = prior != null ? (0.5 * recentValid[0]) + (0.5 * prior) : recentValid[0];
    spread = 4.0;
  } else if (n === 2) {
    const sum = recentValid[0] + recentValid[1];
    mean = sum / 2;
    median = mean;
    // If user specified a prior typical length, shrink toward it; if irregular/null, use pure observed length
    typical = prior != null ? (0.7 * mean) + (0.3 * prior) : mean;
    spread = Math.max(2.0, Math.abs(recentValid[0] - recentValid[1]) / 2);
  } else {
    const sum = recentValid.reduce((acc, val) => acc + val, 0);
    mean = sum / n;
    const sortedSlice = [...recentValid].sort((a, b) => a - b);
    const mid = Math.floor(n / 2);
    median = n % 2 !== 0 ? sortedSlice[mid] : (sortedSlice[mid - 1] + sortedSlice[mid]) / 2;
    typical = median;

    // Sample standard deviation
    const variance = recentValid.reduce((acc, val) => acc + Math.pow(val - mean, 2), 0) / (n - 1);
    spread = Math.sqrt(variance);
  }

  const normMin = isTeen ? 21 : 24;
  const normMax = isTeen ? 45 : 38;

  let isRegular = true;
  let regularityNote = null;

  if (n >= 3) {
    const outsideNorm = recentValid.filter((x) => x < normMin || x > normMax).length;
    if (spread > 7.0 || outsideNorm > n / 2) {
      isRegular = false;
      regularityNote = `Your cycles show higher variability (±${Math.round(spread)} days) or fall outside the typical ${normMin}–${normMax} day range. Discussing your pattern with a healthcare provider can be helpful.`;
    }
  } else if (n > 0) {
    if (recentValid.some((x) => x < normMin || x > normMax)) {
      regularityNote = `Some cycle lengths fall outside the typical ${normMin}–${normMax} day range.`;
    }
  }

  return {
    lastStart,
    lastPeriod,
    validCycleCount: n,
    totalCycleCount,
    cycleLengths: recentValid,
    typicalLength: typical,
    medianLength: median,
    meanLength: mean,
    spread,
    isRegular,
    regularityNote,
    outliersExcluded: outliers,
    approximateIntervalCount,
  };
}

export function predictCycle(periodsInput, options = {}) {
  const {
    today = new Date(),
    lutealDays = 13,
    isTeen = false,
    isPregnant = false,
    userTypicalLength = null,
    isApproximate = false,
  } = options;

  const normalized = normalizePeriods(periodsInput);
  if (normalized.length === 0) {
    throw new Error('At least one period start date is required');
  }

  const stats = computeCycleStats(normalized, {
    isTeen,
    userTypicalLength,
  });

  const n = stats.validCycleCount;
  const lastStart = stats.lastStart;
  const hasApproximate = isApproximate || normalized.some((p) => p.isApproximate);

  let confidence = 'very low';
  if (n === 0) {
    confidence = 'very low';
  } else if (n === 1 || n === 2) {
    confidence = 'low';
  } else {
    confidence = stats.spread <= 3.0 ? 'high' : 'medium';
  }

  if (hasApproximate && n < 3) {
    confidence = 'low';
  }

  const rawSpread = n >= 3 ? stats.spread : 5.0;
  const spreadDays = Math.max(2, Math.round(rawSpread));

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
  const ovulationSpread = Math.max(2, Math.min(spreadDays, Math.floor((lutealDays - 2) / 2)));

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
    ovStart = minOvStart;
  }
  if (ovEnd.getTime() < ovStart.getTime()) {
    ovEnd = addDays(ovStart, 1);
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
      "It has been 90+ days since your last logged period. If you haven't logged recently, please update your log. If your period hasn't arrived, consider consulting a healthcare professional."
    );
  }
  if (!stats.isRegular && stats.regularityNote) {
    clinicalNotes.push(stats.regularityNote);
  }

  return {
    lastStart,
    nextPeriodRange: { start: nextPeriodStart, end: nextPeriodEnd },
    nextPeriodPoint,
    ovulationRange: { start: ovStart, end: ovEnd },
    ovulationPoint,
    fertileRange: { start: fStart, end: fEnd },
    confidence,
    isLate,
    daysLate,
    stats,
    clinicalNotes,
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
export function getCyclePhase(cycleDay, pred, today = new Date(), lastPeriodEndDate = null) {
  if (!pred) return { name: 'Tracking', description: '' };
  const todayD = parseISODate(formatISODate(today));

  // If ongoing period or within typical period bleeding duration (days 1-5 unless ended earlier)
  const isBleeding = lastPeriodEndDate
    ? todayD.getTime() <= parseISODate(lastPeriodEndDate).getTime()
    : cycleDay <= 5;

  if (isBleeding) {
    return { name: 'Menstrual Phase', description: 'Your body is shedding the uterine lining.' };
  }

  // If in fertile/ovulatory window
  if (pred.fertileRange && todayD.getTime() >= pred.fertileRange.start.getTime() && todayD.getTime() <= pred.fertileRange.end.getTime()) {
    if (pred.ovulationRange && todayD.getTime() >= pred.ovulationRange.start.getTime() && todayD.getTime() <= pred.ovulationRange.end.getTime()) {
      return { name: 'Ovulatory Phase', description: 'Ovulation is likely around this time.' };
    }
    return { name: 'Fertile Window', description: 'High probability of fertility.' };
  }

  // If before fertile window
  if (pred.fertileRange && todayD.getTime() < pred.fertileRange.start.getTime()) {
    return { name: 'Follicular Phase', description: 'Follicles are maturing in preparation for ovulation.' };
  }

  // If after fertile window and before next period
  if (pred.nextPeriodRange && todayD.getTime() <= pred.nextPeriodRange.end.getTime()) {
    return { name: 'Luteal Phase', description: 'Progesterone rises to support the uterine lining.' };
  }

  if (pred.isLate) {
    return { name: 'Late Period', description: `${pred.daysLate} day(s) past estimated range.` };
  }

  return { name: 'Luteal Phase', description: 'Awaiting next period.' };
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
