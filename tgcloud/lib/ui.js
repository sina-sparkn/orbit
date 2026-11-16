// tgcloud/lib/ui.js — Pure UI formatting functions, card builders, and keyboard renderers.

import {
  parseISODate,
  formatISODate,
  formatDisplayDate,
  formatDateRange,
  diffDays,
  addDays,
  computeCycleStats,
  predictCycle,
  getCycleDay,
  getCyclePhase,
  generateSparkline,
} from './cycle.js';
import {
  MESSAGES,
  DISCLAIMER_SHORT,
  escapeHtml,
  PAIN_LEVEL_LABELS,
  MUCUS_LABELS,
  SEX_LABELS,
  PHASE_NAMES,
  PHASE_DESCRIPTIONS,
} from './i18n.js';
import { getCatchUpBanners } from './reminders.js';
import {
  TRACKING_MODES,
  CONTRACEPTION_TYPES,
  calculateGestationalAge,
  calculatePostpartumAge,
  getModeBanner,
} from './modes.js';
import {
  modesMenuKeyboard,
  pregnancySetupKeyboard,
  contraceptionTypeKeyboard,
  quickCaptureKeyboard,
  pushConsentKeyboard,
} from './keyboards.js';

// --- KEYBOARD BUILDERS ---

export function homeKeyboard(user, activePeriod = null) {
  const mode = user.mode || (user.isPregnant ? 'pregnancy' : 'tracking');
  if (mode === 'pregnancy') {
    return {
      inline_keyboard: [
        [{ text: '📝 Daily Log', callback_data: 'menu:log_today' }],
        [
          { text: '🩸 Log Bleeding / Period', callback_data: 'menu:period_start' },
          { text: '🔄 Change Mode', callback_data: 'menu:modes' },
        ],
        [{ text: '⚙️ Settings & Privacy', callback_data: 'menu:settings' }],
      ],
    };
  }

  const periodBtn = activePeriod
    ? [{ text: '🩸 End Period', callback_data: 'menu:period_end' }]
    : [{ text: '🩸 Log Period Start', callback_data: 'menu:period_start' }];

  return {
    inline_keyboard: [
      periodBtn,
      [
        { text: '📝 Daily Log', callback_data: 'menu:log_today' },
        { text: '📊 History & Stats', callback_data: 'menu:history' },
      ],
      [{ text: '⚙️ Settings & Privacy', callback_data: 'menu:settings' }],
    ],
  };
}

export function dailyLogMenuKeyboard(logDate, log = null) {
  const flowText = log?.flow ? `Flow: ${log.flow}` : 'Flow: Not logged';
  const symCount = Array.isArray(log?.symptoms) ? log.symptoms.length : 0;
  const symText = symCount > 0 ? `Symptoms: ${symCount} logged` : 'Symptoms: None';
  const moodText = log?.mood ? `Mood: ${log.mood}` : 'Mood: Not logged';

  const painText = log?.painLevel != null ? `Pain: ${log.painLevel}/5` : 'Pain: Not logged';
  const mucusText = log?.cervicalMucus ? `Fluid: ${log.cervicalMucus}` : 'Fluid: Not logged';
  const noteBtnText = log?.note ? '✏️ Edit Note' : '➕ Add Note';

  return {
    inline_keyboard: [
      [
        { text: flowText, callback_data: `log_flow:${logDate}` },
        { text: symText, callback_data: `log_symptoms:${logDate}` },
      ],
      [
        { text: moodText, callback_data: `log_mood:${logDate}` },
        { text: painText, callback_data: `log_pain:${logDate}` },
      ],
      [
        { text: mucusText, callback_data: `log_mucus:${logDate}` },
        { text: noteBtnText, callback_data: `log_note_prompt:${logDate}` },
      ],
      [
        { text: '🏠 Home', callback_data: 'menu:home' },
        { text: '✅ Done', callback_data: 'log_close' },
      ],
    ],
  };
}

export function painKeyboard(logDate) {
  return {
    inline_keyboard: [
      [
        { text: '0: None 🟢', callback_data: `logpain_${logDate}_0` },
        { text: '1: Mild 🟡', callback_data: `logpain_${logDate}_1` },
      ],
      [
        { text: '2: Moderate 🟠', callback_data: `logpain_${logDate}_2` },
        { text: '3: Severe 🔴', callback_data: `logpain_${logDate}_3` },
      ],
      [
        { text: '4: Very Severe 🟣', callback_data: `logpain_${logDate}_4` },
        { text: '5: Debilitating 🚨', callback_data: `logpain_${logDate}_5` },
      ],
      [{ text: '◀ Back to Log', callback_data: `log_open:${logDate}` }],
    ],
  };
}

export function mucusKeyboard(logDate) {
  return {
    inline_keyboard: [
      [
        { text: 'Dry ⚪', callback_data: `logmucus_${logDate}_dry` },
        { text: 'Sticky 🟡', callback_data: `logmucus_${logDate}_sticky` },
      ],
      [
        { text: 'Creamy 🥛', callback_data: `logmucus_${logDate}_creamy` },
        { text: 'Watery 💧', callback_data: `logmucus_${logDate}_watery` },
      ],
      [{ text: 'Egg-white 🥚 (Peak Fertile)', callback_data: `logmucus_${logDate}_egg_white` }],
      [{ text: '◀ Back to Log', callback_data: `log_open:${logDate}` }],
    ],
  };
}

export function historyMenuKeyboard(page = 0, totalPeriods = 0, periods = []) {
  const rows = [];
  rows.push([{ text: '➕ Add Past Period', callback_data: 'hist:add_wizard' }]);

  // Show up to 5 periods per page
  const pageSize = 5;
  const startIdx = page * pageSize;
  const pageItems = periods.slice(startIdx, startIdx + pageSize);

  for (const p of pageItems) {
    const sDate = formatDisplayDate(p.startDate, false);
    const duration = p.endDate ? `${diffDays(parseISODate(p.startDate), parseISODate(p.endDate)) + 1}d` : 'ongoing';
    const approx = p.isApproximate ? ' ~' : '';
    rows.push([{ text: `🩸 ${sDate} (${duration}${approx})`, callback_data: `hist:view:${p.id}` }]);
  }

  const navRow = [];
  if (page > 0) {
    navRow.push({ text: '◀ Prev', callback_data: `hist:page:${page - 1}` });
  }
  if (startIdx + pageSize < totalPeriods) {
    navRow.push({ text: 'Next ▶', callback_data: `hist:page:${page + 1}` });
  }
  if (navRow.length > 0) rows.push(navRow);

  rows.push([
    { text: '🏠 Home', callback_data: 'menu:home' },
    { text: '📊 Detailed Stats', callback_data: 'menu:status' },
  ]);

  return { inline_keyboard: rows };
}

export function periodDetailKeyboard(periodId) {
  return {
    inline_keyboard: [
      [
        { text: '✏️ Edit Start', callback_data: `hist:edit_start:${periodId}` },
        { text: '✏️ Edit End', callback_data: `hist:edit_end:${periodId}` },
      ],
      [{ text: '🔄 Toggle Approximate', callback_data: `hist:toggle_approx:${periodId}` }],
      [{ text: '🗑 Delete This Period', callback_data: `hist:del_confirm:${periodId}` }],
      [{ text: '◀ Back to History', callback_data: 'menu:history' }],
    ],
  };
}

export function periodDeleteConfirmKeyboard(periodId) {
  return {
    inline_keyboard: [
      [
        { text: '⚠️ Yes, Delete', callback_data: `hist:del_do:${periodId}` },
        { text: 'Cancel', callback_data: `hist:view:${periodId}` },
      ],
    ],
  };
}

export function wizardDurationKeyboard(startDateStr, typicalLength = 5) {
  const sDate = parseISODate(startDateStr);
  const d3 = formatISODate(addDays(sDate, 2));
  const d5 = formatISODate(addDays(sDate, 4));
  const d7 = formatISODate(addDays(sDate, 6));

  return {
    inline_keyboard: [
      [
        { text: '3 days', callback_data: `hist:wiz_end:${startDateStr}:${d3}` },
        { text: '5 days (typical)', callback_data: `hist:wiz_end:${startDateStr}:${d5}` },
        { text: '7 days', callback_data: `hist:wiz_end:${startDateStr}:${d7}` },
      ],
      [{ text: "I don't recall exact end", callback_data: `hist:wiz_end:${startDateStr}:approx` }],
      [{ text: 'Cancel Wizard', callback_data: 'menu:history' }],
    ],
  };
}

// --- CARD RENDERERS (Pure functions returning { text, reply_markup }) ---

export function formatHomeCard(user, periodsList, todayLog, todayStr) {
  const displayToday = formatDisplayDate(todayStr);
  const activePeriod = periodsList.find((p) => !p.endDate);
  const mode = user.mode || (user.isPregnant ? 'pregnancy' : 'tracking');

  let cycleSection = '';
  let pred = null;

  if (mode === 'pregnancy') {
    if (user.pregnancyDueDate) {
      const ga = calculateGestationalAge(user.pregnancyDueDate, todayStr, true);
      cycleSection =
        `🤰 <b>Pregnancy Status:</b>\n` +
        `• <b>Progress:</b> ${ga.formattedAge} (<i>${ga.trimesterName}</i>)\n` +
        `• <b>Due Date:</b> ${formatDisplayDate(ga.dueDate)} (${ga.daysUntilDue} days remaining)\n`;
    } else if (periodsList.length > 0) {
      const lastPeriod = periodsList[periodsList.length - 1];
      const ga = calculateGestationalAge(lastPeriod.startDate, todayStr, false);
      cycleSection =
        `🤰 <b>Pregnancy Status:</b>\n` +
        `• <b>Progress:</b> ${ga.formattedAge} (<i>${ga.trimesterName}</i>)\n` +
        `• <b>Est. Due Date:</b> ${formatDisplayDate(ga.dueDate)} (${ga.daysUntilDue} days remaining)\n`;
    } else {
      cycleSection =
        '🤰 <b>Pregnancy Mode Active</b>\n' +
        '<i>Cycle predictions are paused. Send /settings to update due date.</i>\n';
    }
  } else if (mode === 'contraception') {
    const typeLabel = CONTRACEPTION_TYPES[user.contraceptionType] || 'Hormonal Contraception';
    cycleSection =
      `💊 <b>Contraception Mode Active:</b>\n` +
      `• <b>Method:</b> ${typeLabel}\n` +
      `• <i>Ovulation estimates paused. Use /period_start to log withdrawal bleeds.</i>\n`;
  } else if (periodsList.length === 0) {
    cycleSection =
      '🩸 <b>Cycle Status:</b>\n' +
      '<i>No periods logged yet. Tap below to log your first period or add past cycles.</i>\n';
  } else if (user.predictionsPaused) {
    cycleSection =
      '⏸ <b>Cycle Predictions Paused</b>\n' +
      '<i>Predictions are paused. Tap Settings to resume.</i>\n';
  } else {
    const today = parseISODate(todayStr);
    pred = predictCycle(periodsList, {
      today,
      isTeen: user.isTeen,
      userTypicalLength: user.typicalCycleLength,
      isApproximate: user.isApproximatePeriod,
    });
    const lastPeriod = periodsList[periodsList.length - 1];
    const cycleDay = getCycleDay(lastPeriod.startDate, today);
    const phase = getCyclePhase(cycleDay, pred, today, lastPeriod.endDate);

    const nextRangeStr = pred.nextPeriodRange
      ? `${formatDisplayDate(pred.nextPeriodRange.start, false)} – ${formatDisplayDate(pred.nextPeriodRange.end, false)}`
      : 'Calculating...';

    const confidenceLabel = pred.confidence ? pred.confidence.toUpperCase() : 'ESTIMATE';

    cycleSection =
      `🩸 <b>Cycle Status:</b>\n` +
      `• <b>Day ${cycleDay}</b> of cycle\n` +
      `• <b>Phase:</b> ${escapeHtml(phase.name)}\n` +
      `• <b>Next Period:</b> ${nextRangeStr} (<i>${confidenceLabel}</i>)\n`;
  }

  // Today's log summary
  const flowStr = todayLog?.flow ? escapeHtml(todayLog.flow) : '<i>None</i>';
  const symCount = Array.isArray(todayLog?.symptoms) ? todayLog.symptoms.length : 0;
  const symStr = symCount > 0 ? escapeHtml(todayLog.symptoms.join(', ')) : '<i>None</i>';
  const moodStr = todayLog?.mood ? escapeHtml(todayLog.mood) : '<i>Not logged</i>';
  const painStr = todayLog?.painLevel != null ? `${todayLog.painLevel}/5` : '<i>0/5</i>';
  const noteStr = todayLog?.note ? `\n• <b>Note:</b> <i>"${escapeHtml(todayLog.note)}"</i>` : '';

  const logSection =
    `📝 <b>Today's Log:</b>\n` +
    `• <b>Flow:</b> ${flowStr} · <b>Pain:</b> ${painStr}\n` +
    `• <b>Symptoms:</b> ${symStr}\n` +
    `• <b>Mood:</b> ${moodStr}` +
    noteStr;

  // Reminders catch-up banner if applicable
  let bannerSection = '';
  if (periodsList.length > 0 && mode !== 'pregnancy' && !user.predictionsPaused) {
    if (!pred) {
      const today = parseISODate(todayStr);
      pred = predictCycle(periodsList, {
        today,
        isTeen: user.isTeen,
        userTypicalLength: user.typicalCycleLength,
        isApproximate: user.isApproximatePeriod,
      });
    }
    const banners = getCatchUpBanners(user, pred, todayStr);
    if (banners && banners.length > 0) {
      bannerSection = banners.map((b) => b.text).join('\n') + '\n\n';
    }
  }

  // Active mode guidance banner
  const modeBanner = getModeBanner(user, pred);
  if (modeBanner) {
    bannerSection = `${modeBanner}\n\n` + bannerSection;
  }

  const text =
    `🌸 <b>Orbit · Home</b>\n` +
    `📅 <b>Today:</b> ${displayToday}\n\n` +
    cycleSection +
    `\n` +
    logSection +
    bannerSection +
    `\n\n${DISCLAIMER_SHORT}`;

  return {
    text,
    reply_markup: homeKeyboard(user, activePeriod),
  };
}

export function formatDailyLogCard(logDate, log) {
  const dStr = formatDisplayDate(logDate);
  const flowStr = log?.flow ? escapeHtml(log.flow) : '<i>Not logged</i>';
  const symStr = Array.isArray(log?.symptoms) && log.symptoms.length > 0
    ? escapeHtml(log.symptoms.join(', '))
    : '<i>None</i>';
  const moodStr = log?.mood ? escapeHtml(log.mood) : '<i>Not logged</i>';
  const painStr = log?.painLevel != null ? PAIN_LEVEL_LABELS[log.painLevel] || `${log.painLevel}/5` : '<i>Not logged</i>';
  const mucusStr = log?.cervicalMucus ? MUCUS_LABELS[log.cervicalMucus] || escapeHtml(log.cervicalMucus) : '<i>Not logged</i>';
  const noteStr = log?.note ? `\n\n<b>Note:</b> ${escapeHtml(log.note)}` : '';

  const text =
    `📝 <b>Daily Log · ${dStr}</b>\n\n` +
    `• <b>Flow:</b> ${flowStr}\n` +
    `• <b>Symptoms:</b> ${symStr}\n` +
    `• <b>Mood:</b> ${moodStr}\n` +
    `• <b>Pain:</b> ${painStr}\n` +
    `• <b>Cervical Fluid:</b> ${mucusStr}` +
    noteStr +
    `\n\nTap below to edit:`;

  return {
    text,
    reply_markup: dailyLogMenuKeyboard(logDate, log),
  };
}

export function formatHistoryCard(periods, todayStr, page = 0) {
  if (!periods || periods.length === 0) {
    return {
      text:
        `📊 <b>Cycle History</b>\n\n` +
        `No periods logged yet.\n\n` +
        `You can tap below to backfill past period dates to establish your cycle baseline.`,
      reply_markup: historyMenuKeyboard(0, 0, []),
    };
  }

  // Sorted reverse chronologically for display
  const sorted = [...periods].sort((a, b) => b.startDate.localeCompare(a.startDate));
  const stats = computeCycleStats(periods);

  const sparkline = stats.cycleLengths.length > 0 ? generateSparkline(stats.cycleLengths) : '·';
  const lengthsStr = stats.cycleLengths.length > 0 ? stats.cycleLengths.join(', ') + ' days' : 'No completed cycles';

  let summaryText =
    `📊 <b>Cycle History & Records</b>\n\n` +
    `• <b>Total Cycles Recorded:</b> ${periods.length}\n` +
    `• <b>Cycle Lengths:</b> ${lengthsStr}\n` +
    `• <b>Rhythm Trend:</b> ${sparkline}\n\n` +
    `<b>Past Periods:</b> (tap any to edit/view details)\n`;

  const pageSize = 5;
  const startIdx = page * pageSize;
  const pageItems = sorted.slice(startIdx, startIdx + pageSize);

  for (const p of pageItems) {
    const sStr = formatDisplayDate(p.startDate);
    const duration = p.endDate
      ? `${diffDays(parseISODate(p.startDate), parseISODate(p.endDate)) + 1} days`
      : 'ongoing';
    const approxTag = p.isApproximate ? ' <i>(approximate)</i>' : '';
    summaryText += `• ${sStr} · ${duration}${approxTag}\n`;
  }

  return {
    text: summaryText,
    reply_markup: historyMenuKeyboard(page, sorted.length, sorted),
  };
}

export function formatPeriodDetailCard(period) {
  const sStr = formatDisplayDate(period.startDate);
  const eStr = period.endDate ? formatDisplayDate(period.endDate) : '<i>Ongoing</i>';
  const duration = period.endDate
    ? `${diffDays(parseISODate(period.startDate), parseISODate(period.endDate)) + 1} days`
    : 'Active';

  const approxStr = period.isApproximate ? '⚠️ Yes (approximate entry)' : '✅ No (exact date)';
  const sourceStr = period.source === 'history_wizard' ? 'Added via History Wizard' : 'Manually logged';
  const noteStr = period.note ? `\n• <b>Note:</b> <i>"${escapeHtml(period.note)}"</i>` : '';

  const text =
    `🩸 <b>Period Entry Details</b>\n\n` +
    `• <b>Start Date:</b> ${sStr}\n` +
    `• <b>End Date:</b> ${eStr}\n` +
    `• <b>Duration:</b> ${duration}\n` +
    `• <b>Approximate:</b> ${approxStr}\n` +
    `• <b>Source:</b> ${sourceStr}` +
    noteStr +
    `\n\nChoose an action below:`;

  return {
    text,
    reply_markup: periodDetailKeyboard(period.id),
  };
}

export function formatPeriodDeleteConfirmCard(period) {
  const sStr = formatDisplayDate(period.startDate);
  const text =
    `⚠️ <b>Delete Period Entry</b>\n\n` +
    `Are you sure you want to delete the period starting on <b>${sStr}</b>?\n\n` +
    `This will recalculate your cycle lengths and prediction intervals.`;

  return {
    text,
    reply_markup: periodDeleteConfirmKeyboard(period.id),
  };
}

export function formatStatusCard(user, periodsList = [], todayStr = null) {
  if (!periodsList || periodsList.length === 0) {
    return 'No periods logged yet. Use /period_start to record your first period.';
  }

  if (user.isPregnant) {
    return '🤰 <b>Pregnancy mode is active.</b> Cycle predictions are paused.\nSend /settings to change.';
  }

  if (user.predictionsPaused) {
    return '⏸ <b>Cycle predictions are paused.</b>\nUse /resume_predictions to resume.';
  }

  const effectiveTodayStr = todayStr || formatISODate(new Date());
  const today = parseISODate(effectiveTodayStr);
  const pred = predictCycle(periodsList, {
    today,
    isTeen: user.isTeen,
    userTypicalLength: user.typicalCycleLength,
    isApproximate: user.isApproximatePeriod,
  });

  const lastPeriod = periodsList[periodsList.length - 1];
  const cycleDay = getCycleDay(lastPeriod.startDate, today);
  const phase = getCyclePhase(cycleDay, pred, today, lastPeriod.endDate);

  const banners = getCatchUpBanners(user, pred, effectiveTodayStr);
  let bannerText = '';
  if (banners.length > 0) {
    bannerText = banners.map((b) => b.text).join('\n') + '\n\n';
  }

  let statusMsg = `📊 <b>Cycle Status</b>\n\n`;
  statusMsg += bannerText;
  statusMsg += `<b>Day ${cycleDay}</b> · ${escapeHtml(phase.name)}\n`;
  if (phase.description) {
    statusMsg += `<i>${escapeHtml(phase.description)}</i>\n\n`;
  }

  if (pred.isLate) {
    statusMsg += `⚠️ <b>Late period:</b> Expected around ${formatDisplayDate(pred.nextPeriodRange.end)} (${pred.daysLate} day${pred.daysLate === 1 ? '' : 's'} past estimated range).\n\n`;
  } else {
    statusMsg += `Next period expected:\n<b>${formatDateRange(pred.nextPeriodRange.start, pred.nextPeriodRange.end)}</b>\n\n`;
  }

  if (user.fertileMsgsOn) {
    statusMsg += `Estimated fertile window:\n${formatDateRange(pred.fertileRange.start, pred.fertileRange.end)}\n\n`;
  }

  statusMsg += `Confidence: <b>${pred.confidence}</b>\n\n`;
  if (pred.stats.regularityNote) {
    statusMsg += `ℹ️ <i>${escapeHtml(pred.stats.regularityNote)}</i>\n\n`;
  }
  statusMsg += `${DISCLAIMER_SHORT}`;

  return statusMsg;
}

export function formatQuickCaptureCard(parsed) {
  const dStr = formatDisplayDate(parsed.date);
  const itemsText = parsed.summaryLines.join('\n');

  const text =
    `✨ <b>Quick Health Log Detected</b> (${dStr})\n\n` +
    `Orbit understood the following:\n` +
    `${itemsText}\n\n` +
    `Would you like to save this to your records?`;

  return {
    text,
    reply_markup: quickCaptureKeyboard(),
  };
}

export function formatModesCard(user) {
  const currentMode = user.mode || (user.isPregnant ? 'pregnancy' : 'tracking');
  const currentTitle = TRACKING_MODES[currentMode]?.title || 'Cycle Tracking';

  let text =
    `🔄 <b>Tracking Modes & Life Stages</b>\n\n` +
    `Current Mode: <b>${currentTitle}</b>\n\n` +
    `Select a mode below to tailor Orbit's predictions, reminders, and daily questions:\n\n`;

  for (const [key, m] of Object.entries(TRACKING_MODES)) {
    const isCurrent = key === currentMode ? ' <i>(Active)</i>' : '';
    text += `${m.icon} <b>${m.title}</b>${isCurrent}\n${m.description}\n\n`;
  }

  return {
    text,
    reply_markup: modesMenuKeyboard(currentMode),
  };
}

export function formatContraceptionSelectCard(user) {
  const currentType = user.contraceptionType;
  const currentLabel = CONTRACEPTION_TYPES[currentType] || 'None selected';

  const text =
    `💊 <b>Select Contraception Method</b>\n\n` +
    `Current: <b>${currentLabel}</b>\n\n` +
    `Select your method below. Ovulation predictions will be paused and Orbit will track withdrawal bleeds and side effects:`;

  return {
    text,
    reply_markup: contraceptionTypeKeyboard(currentType),
  };
}

export function formatPregnancySetupCard(user, hasLmp = false) {
  const text =
    `🤰 <b>Pregnancy Mode Setup</b>\n\n` +
    `Orbit can calculate your gestational progress and estimated due date:\n\n` +
    `• Calculate from your most recent period\n` +
    `• Or type your clinician-estimated due date`;

  return {
    text,
    reply_markup: pregnancySetupKeyboard(hasLmp),
  };
}



export function formatPushConsentCard() {
  const text =
    `🔔 <b>Proactive Scheduled Reminders</b>\n\n` +
    `Orbit can send gentle notifications even when the bot is closed:\n` +
    `• Daily check-in or pill reminder at your chosen time\n` +
    `• Heads-up 2 days before your predicted period\n` +
    `• Notice if your period is late\n\n` +
    `🛡 <b>Privacy Architecture:</b>\n` +
    `Proactive notifications are scheduled via an isolated Cloudflare Worker relay. ` +
    `The relay receives <b>ONLY</b> your anonymous Telegram chat ID, language, and timestamp.\n` +
    `<b>ZERO health data</b> (dates, flow, symptoms, moods, or notes) is ever shared with or stored on the relay.\n\n` +
    `Would you like to enable proactive push notifications?`;

  return {
    text,
    reply_markup: pushConsentKeyboard(),
  };
}
