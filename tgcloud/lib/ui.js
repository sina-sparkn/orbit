// tgcloud/lib/ui.js — Safe Telegram message helpers and Orbit 2.0 spacious bilingual card renderers.

import { api, BotApiError, InputFile } from 'sdk';
import { ce, UI_CONFIG } from './emoji.js';
import {
  parseISODate,
  formatISODate,
  addDays,
  formatDisplayDate,
  formatDateRange,
  diffDays,
  computeCycleStats,
  getCycleDay,
  getCyclePhase,
  getPredictionSuppression,
  isPredictionSuppressed,
  generateSparkline,
} from './cycle.js';
import { generateCycleInsights } from './insights.js';
import { buildRingModel, formatIntervalCalibration, formatPredErrorHistory } from './cycle_ring.js';
import { renderRingPng } from './ring_image.js';
import {
  renderStructuredCard,
  clampTelegramHtml,
  SECTION_DIVIDER,
  TELEGRAM_MAX_CAPTION_LEN,
} from './message_format.js';
import {
  getActivePeriodFromList,
  getUserToday,
  predictCycleForUser,
} from './services.js';
import {
  t,
  escapeHtml,
  cycleProgressBar,
  formatLocalizedDate,
  formatLocalizedDateRange,
  formatWeekdayDate,
  formatJalaliDate,
  formatFlowLabel,
  formatMoodLabel,
  formatSymptomList,
  formatPainLabel,
  formatMucusLabel,
  formatEnergyLabel,
  formatSkinLabel,
  formatSexLabel,
  formatPmsList,
  formatTempDisturbanceLabel,
  formatLhLabel,
  formatBbtDisplay,
  formatConfidenceLabel,
  formatFertilityLevelLabel,
  formatCyclePhase,
  getEstimatesFooter,
  toPersianDigits,
  feelMaskFromSymptoms,
  feelOptionsFromMask,
  PHASE_INFO_COPY,
  gregorianToJalali,
} from './i18n.js';
import { getCatchUpBanners } from './reminders.js';
import {
  TRACKING_MODES,
  getTrackingModeMeta,
  getContraceptionLabel,
  calculateGestationalAge,
  calculatePostpartumAge,
  getModeBanner,
} from './modes.js';
import {
  homeKeyboard,
  dailyLogMenuKeyboard,
  painKeyboard,
  mucusKeyboard,
  historyMenuKeyboard,
  periodDetailKeyboard,
  periodDeleteConfirmKeyboard,
  wizardDurationKeyboard,
  modesMenuKeyboard,
  pregnancySetupKeyboard,
  postpartumSetupKeyboard,
  gapResolutionKeyboard,
  contraceptionTypeKeyboard,
  quickCaptureKeyboard,
  pushConsentKeyboard,
  persistentMenuKeyboard,
  statusActionKeyboard,
  statusPhotoKeyboard,
  feelKeyboard,
  feelConfirmationKeyboard,
  phaseInfoKeyboard,
  calendarKeyboard,
  statsActionKeyboard,
  guideKeyboard,
  privacyHubKeyboard,
  partnerShareManageKeyboard,
  partnerViewerKeyboard,
} from './keyboards.js';

export {
  homeKeyboard,
  dailyLogMenuKeyboard,
  painKeyboard,
  mucusKeyboard,
  historyMenuKeyboard,
  periodDetailKeyboard,
  periodDeleteConfirmKeyboard,
  wizardDurationKeyboard,
};

function localizeRegularityNote(stats, user, lang = 'fa') {
  if (!stats?.regularityNote) return null;
  if (lang !== 'fa') return stats.regularityNote;
  const normMin = user?.isTeen || user?.mode === 'perimenopause' ? 21 : 24;
  const normMax = user?.mode === 'perimenopause' ? 60 : (user?.isTeen ? 45 : 38);
  if (user?.periodFrequency === 'irregular' && (stats.validCycleCount || 0) < 3) {
    return 'چرخه‌های شما به‌عنوان نامنظم یا متغیر ثبت شده‌اند، بنابراین بازه پیش‌بینی با احتیاط بیشتری محاسبه می‌شود.';
  }
  if (user?.mode === 'perimenopause' && !stats.isRegular) {
    return `نوسان در طول چرخه‌ها (±${toPersianDigits(Math.round(stats.spread))} روز) در دوران پیش‌یائسگی کاملاً طبیعی است.`;
  }
  if (!stats.isRegular) {
    return `چرخه‌های شما نوسان بیشتری (±${toPersianDigits(Math.round(stats.spread))} روز) دارند یا خارج از بازه معمول ${toPersianDigits(normMin)} تا ${toPersianDigits(normMax)} روز هستند. در صورت تداوم، مشورت با پزشک می‌تواند مفید باشد.`;
  }
  return `طول برخی از چرخه‌ها خارج از بازه معمول ${toPersianDigits(normMin)} تا ${toPersianDigits(normMax)} روز بوده است.`;
}

// --- TELEGRAM API UI HELPERS ---

const MODE_ICON_KEYS = {
  tracking: 'bloom',
  conceive: 'sparkle',
  pregnancy: 'pregnant',
  postpartum: 'baby',
  perimenopause: 'leaf',
  contraception: 'pill',
};

function stripCustomEmojiFromText(text) {
  if (typeof text !== 'string') return text;
  return text.replace(/<tg-emoji\b[^>]*>([\s\S]*?)<\/tg-emoji>/g, '$1');
}

function stripCustomEmojiFromButton(btn) {
  if (!btn || typeof btn !== 'object' || !('icon_custom_emoji_id' in btn)) return btn;
  const copy = { ...btn };
  delete copy.icon_custom_emoji_id;
  return copy;
}

function stripCustomEmojiFromMarkup(replyMarkup) {
  if (!replyMarkup || typeof replyMarkup !== 'object') return replyMarkup;
  const copy = { ...replyMarkup };
  if (Array.isArray(copy.inline_keyboard)) {
    copy.inline_keyboard = copy.inline_keyboard.map((row) =>
      Array.isArray(row) ? row.map(stripCustomEmojiFromButton) : row,
    );
  }
  if (Array.isArray(copy.keyboard)) {
    copy.keyboard = copy.keyboard.map((row) =>
      Array.isArray(row) ? row.map(stripCustomEmojiFromButton) : row,
    );
  }
  return copy;
}

function isEntityOrEmojiError(err) {
  const is400 = (err instanceof BotApiError || err?.name === 'BotApiError') && err?.code === 400;
  if (!is400) return false;
  const desc = String(err?.description || err?.message || '');
  return /entit|emoji/i.test(desc);
}

async function callWithEmojiFallback(apiMethod, params) {
  try {
    return await apiMethod(params);
  } catch (err) {
    if (!isEntityOrEmojiError(err)) throw err;
    const prev = UI_CONFIG.enableCustomEmoji;
    UI_CONFIG.enableCustomEmoji = false;
    try {
      const cleanParams = { ...params };
      if (typeof cleanParams.text === 'string') {
        cleanParams.text = stripCustomEmojiFromText(cleanParams.text);
      }
      if (typeof cleanParams.caption === 'string') {
        cleanParams.caption = stripCustomEmojiFromText(cleanParams.caption);
      }
      if (cleanParams.media && typeof cleanParams.media === 'object') {
        cleanParams.media = { ...cleanParams.media };
        if (typeof cleanParams.media.caption === 'string') {
          cleanParams.media.caption = stripCustomEmojiFromText(cleanParams.media.caption);
        }
      }
      if (cleanParams.reply_markup) {
        cleanParams.reply_markup = stripCustomEmojiFromMarkup(cleanParams.reply_markup);
      }
      return await apiMethod(cleanParams);
    } finally {
      UI_CONFIG.enableCustomEmoji = prev;
    }
  }
}

export async function safeSendMessage(params) {
  return await callWithEmojiFallback((p) => api.sendMessage(p), params);
}

export async function safeEditReplyMarkup(params) {
  return await callWithEmojiFallback((p) => api.editMessageReplyMarkup(p), params);
}

export async function safeEditOrSend(chatId, messageId, text, replyMarkup = undefined) {
  if (messageId) {
    try {
      await callWithEmojiFallback((p) => api.editMessageText(p), {
        chat_id: chatId,
        message_id: messageId,
        text,
        parse_mode: 'HTML',
        reply_markup: replyMarkup,
      });
      return;
    } catch (err) {
      const desc = String(err?.description || err?.message || '');
      if (/message is not modified/i.test(desc)) {
        return;
      }
      if (!(err instanceof BotApiError && err.code === 400)) {
        throw err;
      }
    }
  }

  await safeSendMessage({
    chat_id: chatId,
    text,
    parse_mode: 'HTML',
    reply_markup: replyMarkup,
  });
}

/**
 * Transitions safely to a text screen from either a text message (edit in place) or a photo/media message
 * (sends the new text message and deletes the photo message so no stale media or editMessageText 400 occurs).
 */
export async function safeShowScreen(chatId, sourceMessage, text, replyMarkup = undefined) {
  const isMedia = Boolean(
    sourceMessage &&
      ((Array.isArray(sourceMessage.photo) && sourceMessage.photo.length > 0) ||
        sourceMessage.document ||
        sourceMessage.animation ||
        sourceMessage.video),
  );
  if (isMedia) {
    await safeSendMessage({
      chat_id: chatId,
      text,
      parse_mode: 'HTML',
      reply_markup: replyMarkup,
    });
    await safeDelete(chatId, sourceMessage.message_id);
    return;
  }
  await safeEditOrSend(chatId, sourceMessage?.message_id, text, replyMarkup);
}

export async function safeDelete(chatId, messageId) {
  if (!messageId) return;
  try {
    await api.deleteMessage({ chat_id: chatId, message_id: messageId });
  } catch (err) {
    if (!(err instanceof BotApiError) || err.code !== 400) throw err;
  }
}

export async function sendMenuBar(chatId, user, periodsList = [], customPrompt = null) {
  const lang = user?.lang === 'en' ? 'en' : 'fa';
  const todayStr = getUserToday(user);
  const activePeriod = getActivePeriodFromList(periodsList, todayStr);
  const text =
    customPrompt ||
    (lang === 'fa'
      ? `<b>${ce('bloom')} منوی سریع آماده است.</b>`
      : `<b>${ce('bloom')} Orbit menu is ready.</b>`);

  await safeSendMessage({
    chat_id: chatId,
    text,
    parse_mode: 'HTML',
    reply_markup: persistentMenuKeyboard(user, activePeriod),
  });
}

export async function sendHome(
  chatId,
  user,
  periodsList,
  todayLog,
  todayStr,
  { prefix = '', sourceMessage = null, dailyLogs = null } = {},
) {
  const effectiveTodayStr = todayStr || getUserToday(user);
  if (canRenderCycleRing(user, periodsList)) {
    return await sendCycleStatusScreen(chatId, user, periodsList, effectiveTodayStr, {
      sourceMessage,
      prefix,
      dailyLogs,
    });
  }
  const activePeriod = getActivePeriodFromList(periodsList, effectiveTodayStr);
  const card = formatHomeCard(user, periodsList, todayLog, effectiveTodayStr, dailyLogs);
  const text = prefix ? `${prefix}\n${SECTION_DIVIDER}\n${card.text}` : card.text;
  if (sourceMessage) {
    await safeShowScreen(chatId, sourceMessage, text, card.reply_markup);
    return { usedPhoto: false };
  }
  await safeSendMessage({
    chat_id: chatId,
    text,
    parse_mode: 'HTML',
    reply_markup: persistentMenuKeyboard(user, activePeriod),
  });
  return { usedPhoto: false };
}

// --- CARD RENDERERS (Pure functions returning { text, reply_markup }) ---

export function formatHomeCard(user, periodsList = [], todayLog = null, todayStr = null, dailyLogs = null) {
  const lang = user?.lang === 'en' ? 'en' : 'fa';
  const isFa = lang === 'fa';
  const effectiveTodayStr = todayStr || getUserToday(user);
  const displayToday = formatLocalizedDate(effectiveTodayStr, lang, true);
  const activePeriod = getActivePeriodFromList(periodsList, effectiveTodayStr);
  const mode = user?.mode || (user?.isPregnant ? 'pregnancy' : 'tracking');

  const sections = [];
  let pred = null;

  // 1. Primary Cycle / Life-Stage Section
  if (mode === 'pregnancy') {
    if (user.pregnancyDueDate) {
      const ga = calculateGestationalAge(user.pregnancyDueDate, effectiveTodayStr, true);
      sections.push({
        heading: isFa ? `${ce('pregnant')} وضعیت بارداری` : `${ce('pregnant')} Pregnancy Status:`,
        lines: isFa
          ? [
              `<b>پیشرفت:</b> ${ga.formattedAgeFa}`,
              `<i>${ga.trimesterNameFa}</i>`,
              `<b>تاریخ زایمان:</b> ${formatLocalizedDate(ga.dueDate, 'fa', true)}`,
              `<i>${toPersianDigits(ga.daysUntilDue)} روز تا موعد تخمینی باقی مانده است.</i>`,
            ]
          : [
              `<b>Progress:</b> ${ga.formattedAge}`,
              `<i>${ga.trimesterName}</i>`,
              `<b>Due Date:</b> ${formatLocalizedDate(ga.dueDate, 'en', true)}`,
              `<i>${ga.daysUntilDue} days remaining until estimated due date.</i>`,
            ],
      });
    } else if (periodsList.length > 0) {
      const lastPeriod = periodsList[periodsList.length - 1];
      const ga = calculateGestationalAge(lastPeriod.startDate, effectiveTodayStr, false);
      sections.push({
        heading: isFa ? `${ce('pregnant')} وضعیت بارداری` : `${ce('pregnant')} Pregnancy Status:`,
        lines: isFa
          ? [
              `<b>پیشرفت:</b> ${ga.formattedAgeFa}`,
              `<i>${ga.trimesterNameFa}</i>`,
              `<b>زایمان تخمینی:</b> ${formatLocalizedDate(ga.dueDate, 'fa', true)}`,
              `<i>${toPersianDigits(ga.daysUntilDue)} روز مانده · بر اساس آخرین پریود.</i>`,
            ]
          : [
              `<b>Progress:</b> ${ga.formattedAge}`,
              `<i>${ga.trimesterName}</i>`,
              `<b>Est. Due Date:</b> ${formatLocalizedDate(ga.dueDate, 'en', true)}`,
              `<i>${ga.daysUntilDue} days remaining · calculated from last period.</i>`,
            ],
      });
    } else {
      sections.push({
        heading: isFa ? `${ce('pregnant')} حالت بارداری فعال است` : `${ce('pregnant')} Pregnancy Mode Active`,
        lines: [
          isFa
            ? '<i>پیش‌بینی چرخه قاعدگی متوقف شده است.</i>'
            : '<i>Cycle predictions are paused during pregnancy.</i>',
          isFa
            ? '<i>تاریخ زایمان خود را از تنظیمات یا حالت‌های ردیابی وارد کن.</i>'
            : '<i>Add your due date in Settings or Tracking Modes anytime.</i>',
        ],
      });
    }
  } else if (mode === 'postpartum') {
    if (user.postpartumDate) {
      const post = calculatePostpartumAge(user.postpartumDate, effectiveTodayStr);
      sections.push({
        heading: isFa ? `${ce('baby')} وضعیت پس از زایمان` : `${ce('baby')} Postpartum Recovery`,
        lines: isFa
          ? [
              `<b>مدت سپری‌شده:</b> ${post.formattedAgeFa}`,
              `<i>پیش‌بینی چرخه تا ثبت اولین پریود طبیعی متوقف است.</i>`,
            ]
          : [
              `<b>Recovery age:</b> ${post.formattedAge}`,
              `<i>Cycle predictions remain paused until your first natural period returns.</i>`,
            ],
      });
    } else {
      sections.push({
        heading: isFa ? `${ce('baby')} حالت پس از زایمان فعال است` : `${ce('baby')} Postpartum Mode Active`,
        lines: [
          isFa
            ? '<i>پیش‌بینی‌ها متوقف‌اند · هر زمان اولین پریود طبیعی شروع شد آن را ثبت کن.</i>'
            : '<i>Cycle predictions are paused while your body recovers.</i>',
        ],
      });
    }
  } else if (mode === 'contraception') {
    const typeLabel = getContraceptionLabel(user.contraceptionType, lang);
    sections.push({
      heading: isFa ? `${ce('pill')} حالت پیشگیری فعال است` : `${ce('pill')} Contraception Mode Active:`,
      lines: isFa
        ? [
            `<b>روش انتخابی:</b> ${escapeHtml(typeLabel)}`,
            `<i>پیش‌بینی تخمک‌گذاری متوقف است · خونریزی‌های دوره‌ای و علائم را ثبت کن.</i>`,
          ]
        : [
            `<b>Method:</b> ${escapeHtml(typeLabel)}`,
            `<i>Natural ovulation estimates are paused · log withdrawal bleeds anytime.</i>`,
          ],
    });
  } else if (periodsList.length === 0) {
    sections.push({
      heading: isFa ? `${ce('drop')} وضعیت چرخه` : `${ce('drop')} Cycle Status`,
      lines: [
        isFa
          ? '<i>هنوز تاریخ پریودی ثبت نشده است.</i>'
          : '<i>No periods logged yet.</i>',
        isFa
          ? '<i>با ثبت شروع آخرین پریود، تقویم و پیش‌بینی‌های شما ساخته می‌شود.</i>'
          : '<i>Log your most recent period start to begin your cycle calendar.</i>',
      ],
    });
  } else if (user.predictionsPaused) {
    sections.push({
      heading: isFa ? `${ce('pause')} پیش‌بینی چرخه متوقف است` : `${ce('pause')} Cycle Predictions Paused`,
      lines: [
        isFa
          ? '<i>ثبت روزانه و تاریخچه همچنان فعال هستند.</i>'
          : '<i>Daily check-ins and period logging remain active.</i>',
      ],
    });
  } else {
    const today = parseISODate(effectiveTodayStr);
    pred = predictCycleForUser(periodsList, user, effectiveTodayStr, { dailyLogs });
    const sortedPeriods = [...periodsList].sort((a, b) => a.startDate.localeCompare(b.startDate));
    const lastPeriod = sortedPeriods[sortedPeriods.length - 1];
    const cycleDay = getCycleDay(lastPeriod.startDate, today);
    const typicalLen = Math.max(1, Math.round(pred.stats?.typicalLength || user.typicalCycleLength || (user.isTeen ? 31 : 28)));
    const rawPhase = getCyclePhase(cycleDay, pred, today, lastPeriod.endDate, user?.typicalPeriodLength);
    const phase = formatCyclePhase(rawPhase, lang, pred.daysLate);
    const bar = cycleProgressBar(cycleDay, typicalLen);
    const barLocalized = isFa ? toPersianDigits(bar) : bar;

    const cal = formatIntervalCalibration(pred, lang);
    const errHist = formatPredErrorHistory(user?.predErrorDiffs, lang);
    const fertAssess = pred.fertilityAssessment || null;
    const fertLabel = fertAssess ? formatFertilityLevelLabel(fertAssess.level, lang) : '';
    const fertExplain = fertAssess ? (isFa ? fertAssess.explanationFa : fertAssess.explanationEn) : '';

    sections.push({
      heading: isFa ? `${ce('drop')} وضعیت چرخه` : `${ce('drop')} YOUR CYCLE`,
      lines: isFa
        ? [
            `<b>روز ${toPersianDigits(cycleDay)}</b>`,
            `${escapeHtml(phase.name)}`,
            `طول معمول چرخه: ~${toPersianDigits(typicalLen)} روز`,
            `${barLocalized}`,
            ...(fertLabel ? [`باروری امروز: <b>${escapeHtml(fertLabel)}</b>`] : []),
            ...(fertExplain ? [`<i>${escapeHtml(fertExplain)}</i>`] : []),
          ]
        : [
            `<b>Day ${cycleDay}</b>`,
            `${escapeHtml(phase.name)}`,
            `Typical cycle: ~${typicalLen} days`,
            `${bar}`,
            ...(fertLabel ? [`Today's fertility: <b>${escapeHtml(fertLabel)}</b>`] : []),
            ...(fertExplain ? [`<i>${escapeHtml(fertExplain)}</i>`] : []),
          ],
    });

    if (pred.isLate) {
      sections.push({
        heading: isFa ? `${ce('warning')} وضعیت زمانی پریود` : `${ce('warning')} PERIOD TIMING`,
        lines: isFa
          ? [
              `<b>تاخیر:</b> ${toPersianDigits(pred.daysLate)} روز گذشته از بازه تخمینی`,
              `<i>نوسان طبیعی چرخه از ماهی به ماه دیگر کاملاً عادی است.</i>`,
            ]
          : [
              `<b>Late:</b> ${pred.daysLate} day${pred.daysLate === 1 ? '' : 's'} past estimated window`,
              `<i>Natural cycle timing can shift from cycle to cycle.</i>`,
            ],
      });
    } else if (pred.nextPeriodRange) {
      const rangeStr = isFa
        ? formatLocalizedDateRange(pred.nextPeriodRange.start, pred.nextPeriodRange.end, 'fa')
        : formatDateRange(pred.nextPeriodRange.start, pred.nextPeriodRange.end);
      const explain = isFa
        ? pred.confidenceFactors.summaryFa
        : pred.confidenceFactors.summaryEn;
      const pmsStr = pred.pmsRange
        ? (isFa
            ? formatLocalizedDateRange(pred.pmsRange.start, pred.pmsRange.end, 'fa')
            : formatDateRange(pred.pmsRange.start, pred.pmsRange.end))
        : '';
      const nextLines = [`<b>${rangeStr}</b>`];
      if (pmsStr) {
        nextLines.push(
          isFa
            ? `${ce('dotOrange')} <b>بازه احتمالی پیش‌قاعدگی (PMS)</b>\n${pmsStr}`
            : `${ce('dotOrange')} <b>Est. PMS:</b> ${pmsStr}`,
        );
      }
      if (errHist.diffs.length > 0) {
        nextLines.push(
          isFa
            ? `<b>خطای ${toPersianDigits(errHist.diffs.length)} پیش‌بینی آخر:</b> ${escapeHtml(errHist.textFa)}`
            : `<b>Recent accuracy:</b> ${escapeHtml(errHist.textEn)}`,
        );
      }
      nextLines.push(`<i>${escapeHtml(explain)}</i>`);
      sections.push({
        heading: isFa
          ? `${ce('calendar')} پریود بعدی (${escapeHtml(cal.labelFa)})`
          : `${ce('calendar')} YOUR NEXT PERIOD (${escapeHtml(cal.labelEn)})`,
        lines: nextLines,
      });
    }
  }

  // 2. Today's Check-in Section (each field cleanly on its own line)
  const symCount = Array.isArray(todayLog?.symptoms) ? todayLog.symptoms.length : 0;
  const pmsCount = Array.isArray(todayLog?.pmsSymptoms) ? todayLog.pmsSymptoms.length : 0;
  const logLines = [];

  if (todayLog?.flow) {
    logLines.push(`<b>${isFa ? 'خونریزی' : 'Flow'}:</b> ${escapeHtml(formatFlowLabel(todayLog.flow, lang))}`);
  }
  if (todayLog?.painLevel != null) {
    const painVal = isFa ? `${toPersianDigits(todayLog.painLevel)}/۵` : `${todayLog.painLevel}/5`;
    logLines.push(`<b>${isFa ? 'درد' : 'Pain'}:</b> ${painVal}`);
  }
  if (symCount > 0) {
    logLines.push(`<b>${isFa ? 'علائم' : 'Symptoms'}:</b> ${escapeHtml(formatSymptomList(todayLog.symptoms, lang))}`);
  }
  if (todayLog?.mood) {
    logLines.push(`<b>${isFa ? 'حال‌وهوا' : 'Mood'}:</b> ${escapeHtml(formatMoodLabel(todayLog.mood, lang))}`);
  }
  if (pmsCount > 0) {
    logLines.push(`<b>${isFa ? 'پیش‌قاعدگی (PMS):' : 'PMS:'}</b> ${escapeHtml(formatPmsList(todayLog.pmsSymptoms, lang))}`);
  }
  if (todayLog?.energyLevel) {
    logLines.push(`<b>${isFa ? 'انرژی' : 'Energy'}:</b> ${escapeHtml(formatEnergyLabel(todayLog.energyLevel, lang))}`);
  }
  if (todayLog?.skinCondition) {
    logLines.push(`<b>${isFa ? 'پوست' : 'Skin'}:</b> ${escapeHtml(formatSkinLabel(todayLog.skinCondition, lang))}`);
  }
  if (todayLog?.cervicalMucus) {
    logLines.push(`<b>${isFa ? 'ترشحات' : 'Cervical Fluid'}:</b> ${escapeHtml(formatMucusLabel(todayLog.cervicalMucus, lang))}`);
  }
  if (todayLog?.sexActivity) {
    logLines.push(`<b>${isFa ? 'رابطه' : 'Sex life'}:</b> ${escapeHtml(formatSexLabel(todayLog.sexActivity, lang))}`);
  }
  if (todayLog?.bbtTemp != null) {
    const distSuffix = todayLog?.tempDisturbance && todayLog.tempDisturbance !== 'none'
      ? ` (${escapeHtml(formatTempDisturbanceLabel(todayLog.tempDisturbance, lang))})`
      : '';
    logLines.push(`<b>${isFa ? 'دمای پایه' : 'BBT'}:</b> ${escapeHtml(formatBbtDisplay(todayLog.bbtTemp, lang))}${distSuffix}`);
  }
  if (todayLog?.lhResult) {
    logLines.push(`<b>${isFa ? 'تست LH' : 'LH Test'}:</b> ${escapeHtml(formatLhLabel(todayLog.lhResult, lang))}`);
  }
  if (todayLog?.note) {
    logLines.push(`<b>${isFa ? 'یادداشت' : 'Note'}:</b> <i>"${escapeHtml(todayLog.note)}"</i>`);
  }

  sections.push({
    heading: isFa ? `${ce('note')} گزارش امروز` : `${ce('note')} YOUR DAILY CHECK-IN`,
    lines: logLines.length > 0
      ? logLines
      : [
          isFa ? '<i>امروز هنوز موردی ثبت نشده است.</i>' : '<i>Nothing logged yet today.</i>',
          isFa
            ? '<i>یک ثبت کوتاه به Orbit کمک می‌کند الگوهای بدن شما را بهتر بشناسد.</i>'
            : '<i>A quick check-in helps Orbit notice your patterns over time.</i>',
        ],
  });

  // 3. Optional Updates / Mode Guidance Section
  const updateLines = [];
  const modeBanner = getModeBanner(user, pred);
  if (modeBanner) {
    updateLines.push(modeBanner);
  }
  if (
    periodsList.length > 0 &&
    mode !== 'pregnancy' &&
    mode !== 'postpartum' &&
    mode !== 'contraception' &&
    !user.predictionsPaused
  ) {
    if (!pred) {
      pred = predictCycleForUser(periodsList, user, effectiveTodayStr);
    }
    const banners = getCatchUpBanners(user, pred, effectiveTodayStr);
    if (banners && banners.length > 0) {
      for (const b of banners) updateLines.push(b.text);
    }
  }
  if (updateLines.length > 0) {
    sections.push({
      heading: isFa ? `${ce('bell')} یادآورها و راهنمایی` : `${ce('bell')} UPDATES & GUIDANCE`,
      lines: [updateLines.join('\n')],
    });
  }

  const text = renderStructuredCard({
    header: isFa ? `${ce('bloom')} <b>خانه · Orbit</b>` : `${ce('bloom')} <b>Orbit · Home</b>`,
    subtitle: `<i>${displayToday}</i>`,
    sections,
  });

  return {
    text,
    reply_markup: homeKeyboard(user, activePeriod),
  };
}

export function formatDailyLogCard(logDate, log, lang = 'fa', options = {}) {
  const isFa = lang === 'fa';
  const dStr = formatLocalizedDate(logDate, lang, true);
  const lines = [];
  if (log?.flow) {
    lines.push(`<b>${isFa ? 'خونریزی' : 'Flow'}:</b> ${escapeHtml(formatFlowLabel(log.flow, lang))}`);
  }
  if (log?.painLevel != null) {
    lines.push(`<b>${isFa ? 'شدت درد' : 'Pain'}:</b> ${formatPainLabel(log.painLevel, lang)}`);
  }
  if (Array.isArray(log?.symptoms) && log.symptoms.length > 0) {
    lines.push(`<b>${isFa ? 'علائم' : 'Symptoms'}:</b> ${escapeHtml(formatSymptomList(log.symptoms, lang))}`);
  }
  if (log?.mood) {
    lines.push(`<b>${isFa ? 'حال‌وهوا' : 'Mood'}:</b> ${escapeHtml(formatMoodLabel(log.mood, lang))}`);
  }
  if (Array.isArray(log?.pmsSymptoms) && log.pmsSymptoms.length > 0) {
    lines.push(`<b>${isFa ? 'پیش‌قاعدگی (PMS):' : 'PMS:'}</b> ${escapeHtml(formatPmsList(log.pmsSymptoms, lang))}`);
  }
  if (log?.energyLevel) {
    lines.push(`<b>${isFa ? 'سطح انرژی' : 'Energy'}:</b> ${escapeHtml(formatEnergyLabel(log.energyLevel, lang))}`);
  }
  if (log?.skinCondition) {
    lines.push(`<b>${isFa ? 'وضعیت پوست' : 'Skin'}:</b> ${escapeHtml(formatSkinLabel(log.skinCondition, lang))}`);
  }
  if (log?.cervicalMucus) {
    lines.push(`<b>${isFa ? 'ترشحات دهانه رحم' : 'Cervical Fluid'}:</b> ${escapeHtml(formatMucusLabel(log.cervicalMucus, lang))}`);
  }
  if (log?.sexActivity) {
    lines.push(`<b>${isFa ? 'رابطه جنسی' : 'Sex life'}:</b> ${escapeHtml(formatSexLabel(log.sexActivity, lang))}`);
  }
  if (log?.bbtTemp != null) {
    const distNote = log?.tempDisturbance && log.tempDisturbance !== 'none'
      ? (isFa
          ? ` · <i>اختلال: ${escapeHtml(formatTempDisturbanceLabel(log.tempDisturbance, lang))} (حذف از جهش دما)</i>`
          : ` · <i>Disturbed: ${escapeHtml(formatTempDisturbanceLabel(log.tempDisturbance, lang))} (excluded)</i>`)
      : '';
    lines.push(`<b>${isFa ? 'دمای پایه (BBT)' : 'Basal Temp (BBT)'}:</b> ${escapeHtml(formatBbtDisplay(log.bbtTemp, lang))}${distNote}`);
  } else if (log?.tempDisturbance && log.tempDisturbance !== 'none') {
    lines.push(`<b>${isFa ? 'اختلال دما' : 'Temp Factor'}:</b> ${escapeHtml(formatTempDisturbanceLabel(log.tempDisturbance, lang))}`);
  }
  if (log?.lhResult) {
    lines.push(`<b>${isFa ? 'تست تخمک‌گذاری (LH)' : 'LH Test'}:</b> ${escapeHtml(formatLhLabel(log.lhResult, lang))}`);
  }

  const sections = [
    {
      heading: isFa ? 'موارد ثبت‌شده' : 'RECORDED TODAY',
      lines: lines.length > 0
        ? lines
        : [
            isFa ? '<i>هنوز موردی برای این روز ثبت نشده است.</i>' : '<i>Nothing logged for this date yet.</i>',
            isFa ? '<i>هر موردی را که دوست داری از دکمه‌های زیر انتخاب کن.</i>' : '<i>Tap any category below to record how you feel.</i>',
          ],
    },
  ];

  if (log?.note) {
    sections.push({
      heading: isFa ? 'یادداشت خصوصی' : 'PRIVATE NOTE',
      lines: [`<i>"${escapeHtml(log.note)}"</i>`],
    });
  }

  const text = renderStructuredCard({
    header: isFa ? `${ce('note')} <b>گزارش روزانه · ${dStr}</b>` : `${ce('note')} <b>Daily Log · ${dStr}</b>`,
    sections,
  });

  return {
    text,
    reply_markup: dailyLogMenuKeyboard(logDate, log, lang, options),
  };
}

export function formatHistoryCard(periods, todayStr, page = 0, lang = 'fa', user = null) {
  const isFa = lang === 'fa';
  if (!periods || periods.length === 0) {
    const text = renderStructuredCard({
      header: isFa ? `${ce('chart')} <b>تاریخچه چرخه</b>` : `${ce('chart')} <b>Cycle History</b>`,
      sections: [
        {
          lines: [
            isFa ? 'هنوز دوره‌ای ثبت نشده است.' : 'No periods logged yet.',
            isFa
              ? '<i>از دکمه زیر می‌تونی پریودهای قبلی رو وارد کنی تا پیش‌بینی‌ها دقیق‌تر بشن.</i>'
              : '<i>Tap below to add past periods so Orbit can learn your natural rhythm.</i>',
          ],
        },
      ],
    });
    return {
      text,
      reply_markup: historyMenuKeyboard(0, 0, [], lang),
    };
  }

  const sorted = [...periods].sort((a, b) => b.startDate.localeCompare(a.startDate));
  const stats = computeCycleStats(periods, {
    isTeen: Boolean(user?.isTeen),
    mode: user?.mode || 'tracking',
    userTypicalLength: user?.typicalCycleLength ?? 28,
    periodFrequency: user?.periodFrequency ?? null,
  });

  const sparkline = stats.cycleLengths.length > 0 ? generateSparkline(stats.cycleLengths) : '·';
  const lengthsStr = stats.cycleLengths.length > 0
    ? (isFa
        ? stats.cycleLengths.map((l) => toPersianDigits(l)).join('، ') + ' روز'
        : stats.cycleLengths.join(', ') + ' days')
    : (isFa ? 'هنوز چرخه کاملی ثبت نشده' : 'No completed cycles yet');

  const summaryLines = isFa
    ? [
        `<b>تعداد دوره‌های ثبت‌شده:</b> ${toPersianDigits(periods.length)}`,
        `<b>طول چرخه‌ها:</b> ${lengthsStr}`,
        `<b>روند کلی:</b> <code>${sparkline}</code>`,
      ]
    : [
        `<b>Total Cycles Recorded:</b> ${periods.length}`,
        `<b>Cycle Lengths:</b> ${lengthsStr}`,
        `<b>Rhythm Trend:</b> <code>${sparkline}</code>`,
      ];

  const pageSize = 5;
  const startIdx = page * pageSize;
  const pageItems = sorted.slice(startIdx, startIdx + pageSize);
  const periodLines = [];

  for (const p of pageItems) {
    const sStr = formatLocalizedDate(p.startDate, lang, true);
    const daysNum = p.endDate ? diffDays(parseISODate(p.startDate), parseISODate(p.endDate)) + 1 : null;
    const duration = daysNum != null
      ? (isFa ? `${toPersianDigits(daysNum)} روز` : `${daysNum} days`)
      : (isFa ? 'در جریان' : 'ongoing');
    const approxTag = p.isApproximate ? (isFa ? ' · <i>تقریبی</i>' : ' · <i>approx.</i>') : '';
    periodLines.push(`• ${sStr} — ${duration}${approxTag}`);
  }

  const text = renderStructuredCard({
    header: isFa ? `${ce('chart')} <b>تاریخچه و سوابق چرخه</b>` : `${ce('chart')} <b>Cycle History & Records</b>`,
    sections: [
      {
        heading: isFa ? 'خلاصه سوابق' : 'SUMMARY',
        lines: summaryLines,
      },
      {
        heading: isFa ? 'پریودهای ثبت‌شده' : 'Past Periods',
        lines: [
          isFa ? '<i>برای مشاهده یا ویرایش روی هر دوره بزن:</i>' : '<i>Tap any entry below to view or edit:</i>',
          ...periodLines,
        ],
      },
    ],
  });

  return {
    text,
    reply_markup: historyMenuKeyboard(page, sorted.length, sorted, lang),
  };
}

export function formatPeriodDetailCard(period, lang = 'fa') {
  const isFa = lang === 'fa';
  const sStr = formatLocalizedDate(period.startDate, lang, true);
  const eStr = period.endDate
    ? formatLocalizedDate(period.endDate, lang, true)
    : (isFa ? '<i>در جریان</i>' : '<i>Ongoing</i>');
  const daysNum = period.endDate
    ? diffDays(parseISODate(period.startDate), parseISODate(period.endDate)) + 1
    : null;
  const duration = daysNum != null
    ? (isFa ? `${toPersianDigits(daysNum)} days`.replace('days', 'روز') : `${daysNum} days`)
    : (isFa ? 'فعال' : 'Active');

  const approxStr = period.isApproximate
    ? (isFa ? `${ce('warning')} بله (تاریخ تقریبی)` : `${ce('warning')} Yes (approximate entry)`)
    : (isFa ? `${ce('check')} خیر (تاریخ دقیق)` : `${ce('check')} No (exact date)`);
  const sourceStr = period.source === 'history_wizard'
    ? (isFa ? 'ثبت‌شده با راهنمای تاریخچه' : 'Added via History Wizard')
    : (isFa ? 'ثبت دستی' : 'Manually logged');

  const sections = [
    {
      heading: isFa ? 'اطلاعات دوره' : 'DETAILS',
      lines: isFa
        ? [
            `<b>تاریخ شروع:</b> ${sStr}`,
            `<b>تاریخ پایان:</b> ${eStr}`,
            `<b>مدت:</b> ${duration}`,
            `<b>دقت تاریخ:</b> ${approxStr}`,
            `<b>منبع:</b> ${sourceStr}`,
          ]
        : [
            `<b>Start Date:</b> ${sStr}`,
            `<b>End Date:</b> ${eStr}`,
            `<b>Duration:</b> ${duration}`,
            `<b>Approximate:</b> ${approxStr}`,
            `<b>Source:</b> ${sourceStr}`,
          ],
    },
  ];

  if (period.note) {
    sections.push({
      heading: isFa ? 'یادداشت' : 'NOTE',
      lines: [`<i>"${escapeHtml(period.note)}"</i>`],
    });
  }

  const text = renderStructuredCard({
    header: isFa ? `${ce('drop')} <b>جزئیات دوره ثبت‌شده</b>` : `${ce('drop')} <b>Period Entry Details</b>`,
    subtitle: `<i>${sStr} ${isFa ? 'تا' : '–'} ${eStr}</i>`,
    sections,
  });

  return {
    text,
    reply_markup: periodDetailKeyboard(period.id, lang),
  };
}

export function formatPeriodDeleteConfirmCard(period, lang = 'fa') {
  const isFa = lang === 'fa';
  const sStr = formatLocalizedDate(period.startDate, lang, true);
  const text = renderStructuredCard({
    header: isFa ? `${ce('warning')} <b>حذف دوره ثبت‌شده</b>` : `${ce('warning')} <b>Delete Period Entry</b>`,
    sections: [
      {
        lines: isFa
          ? [
              `آیا دوره شروع‌شده در تاریخ <b>${sStr}</b> حذف شود؟`,
              '<i>پس از حذف، طول چرخه‌ها و بازه‌های تخمینی دوباره محاسبه می‌شوند.</i>',
            ]
          : [
              `Delete the period starting on <b>${sStr}</b>?`,
              '<i>This will recalculate your cycle lengths and prediction windows.</i>',
            ],
      },
    ],
  });

  return {
    text,
    reply_markup: periodDeleteConfirmKeyboard(period.id, lang),
  };
}

export function formatStatusCard(user, periodsList = [], todayStr = null, dailyLogs = null) {
  const lang = user?.lang === 'en' ? 'en' : 'fa';
  const isFa = lang === 'fa';
  const mode = user?.mode || (user?.isPregnant ? 'pregnancy' : 'tracking');

  if (mode === 'pregnancy' || user?.isPregnant) {
    if (user?.pregnancyDueDate) {
      const ga = calculateGestationalAge(user.pregnancyDueDate, todayStr || formatISODate(new Date()), true);
      return renderStructuredCard({
        header: isFa ? `${ce('pregnant')} <b>حالت بارداری</b>` : `${ce('pregnant')} <b>Pregnancy Mode Active</b>`,
        sections: [
          {
            heading: isFa ? 'وضعیت بارداری' : 'PROGRESS',
            lines: isFa
              ? [
                  `<b>پیشرفت:</b> ${ga.formattedAgeFa}`,
                  `<i>${ga.trimesterNameFa}</i>`,
                  `<b>تاریخ زایمان:</b> ${formatLocalizedDate(ga.dueDate, 'fa', true)}`,
                  `<i>${toPersianDigits(ga.daysUntilDue)} روز باقی‌مانده</i>`,
                ]
              : [
                  `<b>Progress:</b> ${ga.formattedAge}`,
                  `<i>${ga.trimesterName}</i>`,
                  `<b>Due Date:</b> ${formatLocalizedDate(ga.dueDate, 'en', true)}`,
                  `<i>${ga.daysUntilDue} days remaining</i>`,
                ],
          },
        ],
        footer: isFa
          ? '<i>پیش‌بینی‌های قاعدگی در دوران بارداری متوقف هستند.</i>'
          : '<i>Cycle predictions are paused during pregnancy.</i>',
      });
    }
    return renderStructuredCard({
      header: isFa ? `${ce('pregnant')} <b>حالت بارداری فعال است</b>` : `${ce('pregnant')} <b>Pregnancy mode is active</b>`,
      sections: [
        {
          lines: isFa
            ? ['پیش‌بینی چرخه متوقف شده است.', '<i>برای تغییر یا ثبت تاریخ زایمان به تنظیمات یا حالت‌های ردیابی برو.</i>']
            : ['Cycle predictions are paused.', '<i>Open Settings or Tracking Modes anytime to update.</i>'],
        },
      ],
    });
  }

  if (mode === 'postpartum') {
    return renderStructuredCard({
      header: isFa ? `${ce('baby')} <b>حالت پس از زایمان</b>` : `${ce('baby')} <b>Postpartum mode is active</b>`,
      sections: [
        {
          lines: [
            isFa
              ? 'پیش‌بینی چرخه تا ثبت اولین پریود طبیعی متوقف است.'
              : 'Cycle predictions are paused while your body recovers.',
          ],
        },
      ],
    });
  }

  if (mode === 'contraception') {
    const typeLabel = getContraceptionLabel(user?.contraceptionType, lang);
    return renderStructuredCard({
      header: isFa ? `${ce('pill')} <b>حالت پیشگیری · ${escapeHtml(typeLabel)}</b>` : `${ce('pill')} <b>Contraception Mode · ${escapeHtml(typeLabel)}</b>`,
      sections: [
        {
          lines: [
            isFa
              ? 'پیش‌بینی تخمک‌گذاری متوقف است.'
              : 'Ovulation predictions are paused while using hormonal contraception.',
            isFa
              ? '<i>می‌تونی خونریزی‌های دوره‌ای و علائم روزانه رو ثبت کنی.</i>'
              : '<i>Track withdrawal bleeds and daily symptoms anytime.</i>',
          ],
        },
      ],
    });
  }

  if (!periodsList || periodsList.length === 0) {
    return renderStructuredCard({
      header: isFa ? `${ce('drop')} <b>وضعیت چرخه</b>` : `${ce('drop')} <b>Cycle Status</b>`,
      sections: [
        {
          lines: isFa
            ? ['هنوز پریودی ثبت نشده است.', '<i>دکمه «ثبت شروع پریود» را بزن تا شروع کنیم.</i>']
            : ['No periods logged yet.', '<i>Tap Log Period Start or send /period_start to begin.</i>'],
        },
      ],
    });
  }

  if (user?.predictionsPaused) {
    return renderStructuredCard({
      header: isFa ? `${ce('pause')} <b>پیش‌بینی چرخه متوقف است</b>` : `${ce('pause')} <b>Cycle predictions paused</b>`,
      sections: [
        {
          lines: isFa
            ? ['دکمه ادامه یا دستور /resume_predictions را بزن.']
            : ['Tap Resume below or send /resume_predictions anytime.'],
        },
      ],
    });
  }

  const effectiveTodayStr = todayStr || getUserToday(user);
  const today = parseISODate(effectiveTodayStr);
  const pred = predictCycleForUser(periodsList, user, effectiveTodayStr, { dailyLogs });

  const sortedPeriods = [...periodsList].sort((a, b) => a.startDate.localeCompare(b.startDate));
  const lastPeriod = sortedPeriods[sortedPeriods.length - 1];
  const cycleDay = getCycleDay(lastPeriod.startDate, today);
  const typicalLen = Math.max(1, Math.round(pred.stats?.typicalLength || user.typicalCycleLength || (user.isTeen ? 31 : 28)));
  const rawPhase = getCyclePhase(cycleDay, pred, today, lastPeriod.endDate, user?.typicalPeriodLength);
  const phase = formatCyclePhase(rawPhase, lang, pred.daysLate);
  const bar = cycleProgressBar(cycleDay, typicalLen);
  const barDisplay = isFa ? toPersianDigits(bar) : bar;

  const banners = getCatchUpBanners(user, pred, effectiveTodayStr);
  const hasLateBanner = banners.some((b) => b.type === 'period_late');

  const sections = [];
  if (banners.length > 0) {
    sections.push({
      lines: [banners.map((b) => b.text).join('\n')],
    });
  }

  sections.push({
    heading: isFa ? `${ce('crystal')} وضعیت چرخه` : `${ce('crystal')} YOUR CYCLE`,
    lines: isFa
      ? [
          `<b>روز ${toPersianDigits(cycleDay)}</b> (از ~${toPersianDigits(typicalLen)} روز)`,
          `${escapeHtml(phase.name)}`,
          `${barDisplay}`,
          ...(phase.description ? [`<i>${escapeHtml(phase.description)}</i>`] : []),
        ]
      : [
          `<b>Day ${cycleDay}</b> (of ~${typicalLen} days)`,
          `${escapeHtml(phase.name)}`,
          `${barDisplay}`,
          ...(phase.description ? [`<i>${escapeHtml(phase.description)}</i>`] : []),
        ],
  });

  if (pred.isLate) {
    if (!hasLateBanner) {
      sections.push({
        heading: isFa ? `${ce('warning')} تاخیر پریود` : `${ce('warning')} PERIOD TIMING`,
        lines: isFa
          ? [
              `<b>Late period:</b> ${formatLocalizedDate(pred.nextPeriodRange.end, 'fa', true)} (${toPersianDigits(pred.daysLate)} روز گذشته از بازه تخمینی)`.replace('Late period:', 'تاخیر پریود:'),
              `<i>نوسان طبیعی در شروع دوره می‌تواند کاملاً عادی باشد.</i>`,
            ]
          : [
              `<b>Late period:</b> Expected around ${formatDisplayDate(pred.nextPeriodRange.end)} (${pred.daysLate}d past estimated range)`,
              `<i>Natural cycle variation can shift timing by several days.</i>`,
            ],
      });
    }
  } else {
    const cal = formatIntervalCalibration(pred, lang);
    const pmsStr = pred.pmsRange
      ? (isFa
          ? formatLocalizedDateRange(pred.pmsRange.start, pred.pmsRange.end, 'fa')
          : formatDateRange(pred.pmsRange.start, pred.pmsRange.end))
      : '';
    const statusNextLines = isFa
      ? [
          `<b>${formatLocalizedDateRange(pred.nextPeriodRange.start, pred.nextPeriodRange.end, 'fa')}</b>`,
          ...(pmsStr ? [`${ce('dotOrange')} <b>بازه احتمالی پیش‌قاعدگی (PMS)</b>`, pmsStr] : []),
          `<i>${
            cal.isCalibrated
              ? 'تخمین ~۸۰٪ بر اساس شبیه‌سازی از تاریخ‌های ثبت‌شده (داده بالینی نیست؛ جایگزین پیشگیری نیست).'
              : 'تخمین بر اساس تاریخ‌های ثبت‌شده شما (نه یک روز قطعی).'
          }</i>`,
        ]
      : [
          `<b>${formatDateRange(pred.nextPeriodRange.start, pred.nextPeriodRange.end)}</b>`,
          ...(pmsStr ? [`${ce('dotOrange')} <b>Est. PMS window:</b> ${pmsStr}`] : []),
          `<i>${
            cal.isCalibrated
              ? 'Estimated ~80% range from your history (simulation-based estimate; not clinical data or contraception).'
              : 'An estimated date range based on your recorded history.'
          }</i>`,
        ];
    sections.push({
      heading: isFa
        ? `${ce('drop')} پریود بعدی (${escapeHtml(cal.labelFa)})`
        : `${ce('drop')} NEXT PERIOD (${escapeHtml(cal.labelEn)})`,
      lines: statusNextLines,
    });
  }

  if ((user.fertileMsgsOn || user.mode === 'conceive') && pred.fertileRange) {
    const isConfirmedSympto = Boolean(pred.symptoThermal?.available && pred.symptoThermal?.ovulationConfirmed);
    sections.push({
      heading: isFa ? `${ce('sparkle')} پنجره باروری (تخمینی)` : `${ce('sparkle')} ESTIMATED FERTILE WINDOW`,
      lines: isFa
        ? [
            `<b>${formatLocalizedDateRange(pred.fertileRange.start, pred.fertileRange.end, 'fa')}</b>`,
            `<i>${
              isConfirmedSympto
                ? 'پایش دما و ترشحات نشان‌دهنده ورود به فاز پس از تخمک‌گذاری است.'
                : 'تخمین تقویمی فقط برای آگاهی عمومی است و روش پیشگیری محسوب نمی‌شود.'
            }</i>`,
          ]
        : [
            `<b>${formatDateRange(pred.fertileRange.start, pred.fertileRange.end)}</b>`,
            `<i>${
              isConfirmedSympto
                ? 'Temperature and cervical observations indicate post-ovulatory shift.'
                : 'Calendar estimate for informational awareness only — never reliable for contraception.'
            }</i>`,
          ],
    });
  }

  const confExplain = isFa ? pred.confidenceFactors.summaryFa : pred.confidenceFactors.summaryEn;
  const fertAssess = pred.fertilityAssessment || null;
  const fertLabel = fertAssess ? formatFertilityLevelLabel(fertAssess.level, lang) : '';
  const fertExplain = fertAssess ? (isFa ? fertAssess.explanationFa : fertAssess.explanationEn) : '';
  const confLines = [
    isFa
      ? `<b>سطح اطمینان:</b> ${formatConfidenceLabel(pred.confidence, 'fa')}`
      : `<b>Confidence:</b> ${pred.confidence}`,
    `<i>${escapeHtml(confExplain)}</i>`,
  ];
  if (fertLabel) {
    confLines.push(
      isFa
        ? `<b>باروری امروز:</b> ${escapeHtml(fertLabel)}`
        : `<b>Today's fertility:</b> ${escapeHtml(fertLabel)}`,
    );
    if (fertExplain) confLines.push(`<i>${escapeHtml(fertExplain)}</i>`);
  }
  const regNote = localizeRegularityNote(pred.stats, user, lang);
  if (regNote) {
    confLines.push(`${ce('info')} <i>${escapeHtml(regNote)}</i>`);
  }
  const errHist = formatPredErrorHistory(user?.predErrorDiffs, lang);
  if (errHist.diffs.length > 0) {
    confLines.push(
      isFa
        ? `<b>خطای ${toPersianDigits(errHist.diffs.length)} پیش‌بینی آخر:</b> ${escapeHtml(errHist.textFa)}`
        : `<b>Last ${errHist.diffs.length} prediction error${errHist.diffs.length === 1 ? '' : 's'}:</b> ${escapeHtml(errHist.textEn)}`,
    );
  }
  sections.push({
    heading: isFa ? `${ce('target')} دقت تخمین` : `${ce('target')} PREDICTION CONFIDENCE`,
    lines: confLines,
  });

  return renderStructuredCard({
    header: isFa ? `${ce('crystal')} <b>وضعیت چرخه</b>` : `${ce('crystal')} <b>Cycle Status</b>`,
    sections,
    footer: getEstimatesFooter(lang),
  });
}

export function formatStatusView(user, periodsList = [], todayStr = null, dailyLogs = null) {
  const lang = user?.lang === 'en' ? 'en' : 'fa';
  const isFa = lang === 'fa';
  const effectiveTodayStr = todayStr || getUserToday(user);
  const activePeriod = getActivePeriodFromList(periodsList, effectiveTodayStr);
  let text = formatStatusCard(user, periodsList, effectiveTodayStr, dailyLogs);

  if (periodsList && periodsList.length > 0) {
    const recent = [...periodsList].sort((a, b) => b.startDate.localeCompare(a.startDate)).slice(0, 3);
    const lines = recent.map((p) => {
      const sStr = formatLocalizedDate(p.startDate, lang, true);
      const daysNum = p.endDate ? diffDays(parseISODate(p.startDate), parseISODate(p.endDate)) + 1 : null;
      const dur = daysNum != null
        ? (isFa ? `${toPersianDigits(daysNum)} روز` : `${daysNum}d`)
        : (isFa ? 'در جریان' : 'ongoing');
      return `• ${sStr} — ${dur}`;
    });
    text += `\n${SECTION_DIVIDER}\n${ce('scroll')} <b>${isFa ? 'آخرین دوره‌ها' : 'Recent Periods'}</b>\n${lines.join('\n')}`;
  }

  return {
    text,
    reply_markup: statusActionKeyboard(user, activePeriod),
  };
}

export function canRenderCycleRing(user, periodsList = []) {
  if (isPredictionSuppressed(user)) {
    const sup = getPredictionSuppression(user);
    if (sup.paused || sup.pregnant || sup.postpartum || sup.hormonalContraception) return false;
  }
  return Array.isArray(periodsList) && periodsList.length > 0;
}

export function formatStatusPhotoCaption(
  user,
  periodsList = [],
  todayStr = null,
  precomputedModel = null,
  { prefix = '' } = {},
) {
  const lang = user?.lang === 'en' ? 'en' : 'fa';
  const isFa = lang === 'fa';
  const effectiveTodayStr = todayStr || getUserToday(user);
  if (isPredictionSuppressed(user) && getPredictionSuppression(user).paused) {
    const view = formatStatusView(user, periodsList, effectiveTodayStr);
    return { caption: view.text, reply_markup: view.reply_markup, model: null };
  }
  const model = precomputedModel || buildRingModel(user, periodsList, effectiveTodayStr);
  const activePeriod = getActivePeriodFromList(periodsList, effectiveTodayStr);

  if (!model) {
    const view = formatStatusView(user, periodsList, effectiveTodayStr);
    return { caption: view.text, reply_markup: view.reply_markup, model: null };
  }

  const phaseCatalog = PHASE_INFO_COPY[lang] || PHASE_INFO_COPY.en;
  const phaseCopy = phaseCatalog[model.phaseKey] || phaseCatalog.follicular;
  const dateLabel = formatWeekdayDate(effectiveTodayStr, lang);
  const expectedDate = model.prediction?.nextPeriodPoint || model.prediction?.nextPeriodRange?.end;
  const nextDateStr = isFa
    ? formatLocalizedDate(expectedDate, 'fa', false)
    : formatDisplayDate(expectedDate, false);

  const pmsRange = model.prediction?.pmsRange;
  const pmsStr = pmsRange?.start && pmsRange?.end
    ? (isFa
        ? formatLocalizedDateRange(pmsRange.start, pmsRange.end, 'fa')
        : formatDateRange(pmsRange.start, pmsRange.end))
    : '';

  const cal = model.intervalCalibration || formatIntervalCalibration(model.prediction, lang);
  const errHist = model.errorHistory || formatPredErrorHistory(user?.predErrorDiffs, lang);
  const nextSection = model.isLate
    ? {
        heading: isFa ? `${ce('warning')} تاخیر پریود` : `${ce('warning')} PERIOD TIMING`,
        lines: isFa
          ? [`حدود ${nextDateStr}`, `~${toPersianDigits(model.daysLate)} روز گذشته از بازه تخمینی`]
          : [`Estimated around ${nextDateStr}`, `~${model.daysLate}d past estimated window`],
      }
    : {
        heading: isFa
          ? `${ce('drop')} پریود بعدی (${escapeHtml(cal.labelFa)})`
          : `${ce('drop')} NEXT PERIOD (${escapeHtml(cal.labelEn)})`,
        lines: isFa
          ? [
              `حدود ${nextDateStr} (~${toPersianDigits(model.nextPeriodInDays)} روز باقی‌مانده)`,
              ...(pmsStr ? [`${ce('dotOrange')} <b>بازه احتمالی پیش‌قاعدگی (PMS)</b>`, pmsStr] : []),
              ...(errHist.diffs.length > 0
                ? [`خطای ${toPersianDigits(errHist.diffs.length)} پیش‌بینی آخر: ${escapeHtml(errHist.textFa)}`]
                : []),
            ]
          : [
              `Around ${nextDateStr} (~${model.nextPeriodInDays}d left)`,
              ...(pmsStr ? [`${ce('dotOrange')} Est. PMS: ${pmsStr}`] : []),
              ...(errHist.diffs.length > 0
                ? [`Last ${errHist.diffs.length} prediction error${errHist.diffs.length === 1 ? '' : 's'}: ${escapeHtml(errHist.textEn)}`]
                : []),
            ],
      };

  const fertilityLevelStr = model.fertilityAssessment
    ? formatFertilityLevelLabel(model.fertilityAssessment.level, lang)
    : phaseCopy.fertility;
  const fertExplain = model.fertilityAssessment
    ? (isFa ? model.fertilityAssessment.explanationFa : model.fertilityAssessment.explanationEn)
    : '';
  const lowConfNoteLine = model.prediction?.confidenceFactors?.isLowConfidenceFlag
    ? [isFa ? `⚠️ <i>پیش‌بینی کم‌اعتماد (بازه پهن‌تر)</i>` : `⚠️ <i>Low-confidence prediction (widened window)</i>`]
    : [];

  const rawCaption = renderStructuredCard({
    header: isFa ? `${ce('sparkle')} <b>وضعیت فعلی چرخه · Orbit</b>` : `${ce('sparkle')} <b>OrbitCycleBot · Current Cycle Status</b>`,
    subtitle: `<i>${escapeHtml(dateLabel)}</i>`,
    sections: [
      {
        heading: isFa ? `${ce('bloom')} چرخه فعلی` : `${ce('bloom')} YOUR CYCLE`,
        lines: isFa
          ? [
              `<b>روز ${toPersianDigits(model.rawCycleDay)}</b> از ~${toPersianDigits(model.cycleLen)} روز`,
              `${escapeHtml(phaseCopy.title)}${model.isPmsWindow ? ' · 🟠 پنجره PMS' : ''}`,
              `باروری امروز: ${escapeHtml(fertilityLevelStr)}`,
              ...(fertExplain ? [`<i>${escapeHtml(fertExplain)}</i>`] : []),
              ...lowConfNoteLine,
            ]
          : [
              `<b>Day ${model.rawCycleDay}</b> of ~${model.cycleLen} days`,
              `${escapeHtml(phaseCopy.title)}${model.isPmsWindow ? ' · 🟠 PMS window' : ''}`,
              `Today's fertility: ${escapeHtml(fertilityLevelStr)}`,
              ...(fertExplain ? [`<i>${escapeHtml(fertExplain)}</i>`] : []),
              ...lowConfNoteLine,
            ],
      },
      nextSection,
      {
        lines: [`${ce('bulb')} <i>${escapeHtml(phaseCopy.tip)}</i>`],
      },
    ],
    footer: getEstimatesFooter(lang),
    maxLength: TELEGRAM_MAX_CAPTION_LEN,
  });

  const caption = prefix
    ? clampTelegramHtml(`${prefix}\n${SECTION_DIVIDER}\n${rawCaption}`, TELEGRAM_MAX_CAPTION_LEN, { countVisibleOnly: true })
    : rawCaption;

  return {
    caption,
    reply_markup: statusPhotoKeyboard(user, activePeriod, model.phaseKey),
    model,
  };
}

export async function sendCycleStatusScreen(
  chatId,
  user,
  periodsList = [],
  todayStr = null,
  { sourceMessage = null, prefix = '', dailyLogs = null } = {},
) {
  const lang = user?.lang === 'en' ? 'en' : 'fa';
  const effectiveTodayStr = todayStr || getUserToday(user);
  const withPrefix = (txt) => (prefix ? `${prefix}\n${SECTION_DIVIDER}\n${txt}` : txt);

  if (!canRenderCycleRing(user, periodsList)) {
    const view = formatStatusView(user, periodsList, effectiveTodayStr, dailyLogs);
    await safeShowScreen(chatId, sourceMessage, withPrefix(view.text), view.reply_markup);
    return { usedPhoto: false };
  }

  const model = buildRingModel(user, periodsList, effectiveTodayStr, { dailyLogs });
  if (!model) {
    const view = formatStatusView(user, periodsList, effectiveTodayStr, dailyLogs);
    await safeShowScreen(chatId, sourceMessage, withPrefix(view.text), view.reply_markup);
    return { usedPhoto: false };
  }

  await api.sendChatAction({ chat_id: chatId, action: 'upload_photo' }).catch(() => {});

  const { caption, reply_markup } = formatStatusPhotoCaption(user, periodsList, effectiveTodayStr, model, { prefix });
  const buildCaption = t(lang).buildingCycleCaption;

  let sentPhoto = null;
  try {
    const f1Bytes = await renderRingPng(model, { progress: 0.25, lang });
    sentPhoto = await callWithEmojiFallback((p) => api.sendPhoto(p), {
      chat_id: chatId,
      photo: new InputFile(f1Bytes, 'cycle_ring_1.png', { type: 'image/png' }),
      caption: buildCaption,
      parse_mode: 'HTML',
    });
  } catch {
    const view = formatStatusView(user, periodsList, effectiveTodayStr, dailyLogs);
    await safeShowScreen(chatId, sourceMessage, withPrefix(view.text), view.reply_markup);
    return { usedPhoto: false, fallback: true };
  }

  if (sourceMessage?.message_id) {
    await safeDelete(chatId, sourceMessage.message_id).catch(() => {});
  }

  for (const progress of [0.5, 0.75]) {
    try {
      const stepBytes = await renderRingPng(model, { progress, lang });
      await callWithEmojiFallback((p) => api.editMessageMedia(p), {
        chat_id: chatId,
        message_id: sentPhoto.message_id,
        media: {
          type: 'photo',
          media: new InputFile(stepBytes, 'cycle_ring_step.png', { type: 'image/png' }),
          caption: buildCaption,
          parse_mode: 'HTML',
        },
      });
    } catch {
      break;
    }
  }

  try {
    const finalBytes = await renderRingPng(model, { progress: 1.0, lang });
    await callWithEmojiFallback((p) => api.editMessageMedia(p), {
      chat_id: chatId,
      message_id: sentPhoto.message_id,
      media: {
        type: 'photo',
        media: new InputFile(finalBytes, 'cycle_ring_final.png', { type: 'image/png' }),
        caption,
        parse_mode: 'HTML',
      },
      reply_markup,
    });
    return { usedPhoto: true, messageId: sentPhoto.message_id };
  } catch {
    await safeDelete(chatId, sentPhoto.message_id).catch(() => {});
    const view = formatStatusView(user, periodsList, effectiveTodayStr);
    await safeSendMessage({
      chat_id: chatId,
      text: withPrefix(view.text),
      parse_mode: 'HTML',
      reply_markup: view.reply_markup,
    });
    return { usedPhoto: false, fallback: true };
  }
}

export function formatFeelPickerCard(user, periodsList = [], todayLog = null, dateStr = null) {
  const lang = user?.lang === 'en' ? 'en' : 'fa';
  const isFa = lang === 'fa';
  const effectiveDateStr = dateStr || getUserToday(user);
  const yyyymmdd = effectiveDateStr.replace(/-/g, '');
  const mask = feelMaskFromSymptoms(todayLog?.symptoms || []);
  const shortDate = isFa ? formatLocalizedDate(effectiveDateStr, 'fa', false) : formatDisplayDate(effectiveDateStr, false);

  let dayPart = '';
  if (Array.isArray(periodsList) && periodsList.length > 0) {
    const sorted = [...periodsList].sort((a, b) => a.startDate.localeCompare(b.startDate));
    const latest = sorted[sorted.length - 1];
    const cDay = getCycleDay(latest.startDate, effectiveDateStr);
    dayPart = isFa ? `روز ${toPersianDigits(cDay)} · ` : `Day ${cDay} · `;
  }

  const text = renderStructuredCard({
    header: isFa ? `${ce('orangeHeart')} <b>امروز چه حسی داری؟</b>` : `${ce('orangeHeart')} <b>How do you feel today?</b>`,
    subtitle: `<i>${dayPart}${escapeHtml(shortDate)}</i>`,
    sections: [
      {
        lines: [
          isFa
            ? `علائم یا حال‌وهوای خود را انتخاب کن و سپس <b>${ce('check')} ذخیره ثبت</b> را بزن.`
            : `Select any symptoms or moods below, then tap <b>${ce('check')} Save Log</b>.`,
        ],
      },
    ],
  });

  return {
    text,
    reply_markup: feelKeyboard(yyyymmdd, mask, lang),
    mask,
    yyyymmdd,
    dateStr: effectiveDateStr,
  };
}

export function formatFeelConfirmationCard(user, periodsList = [], dateStr, mask = 0) {
  const lang = user?.lang === 'en' ? 'en' : 'fa';
  const isFa = lang === 'fa';
  const yyyymmdd = String(dateStr).replace(/-/g, '');
  const picked = feelOptionsFromMask(mask);

  if (picked.length === 0) {
    return {
      text: isFa
        ? `${ce('note')} <b>موردی انتخاب نشد — چیزی ذخیره نشد.</b>`
        : `${ce('note')} <b>Nothing selected - nothing saved.</b>`,
      reply_markup: feelConfirmationKeyboard(yyyymmdd, lang),
    };
  }

  const dateLabel = formatWeekdayDate(dateStr, lang);
  const bullets = picked.map((opt) => `• ${ce(opt.emojiKey)} ${escapeHtml(isFa ? opt.fa : opt.en)}`);

  const sections = [
    {
      heading: isFa ? 'موارد ثبت‌شده' : 'SAVED ENTRIES',
      lines: bullets,
    },
  ];

  if (canRenderCycleRing(user, periodsList)) {
    const pred = predictCycleForUser(periodsList, user, dateStr);
    if (pred) {
      const targetDate = pred.nextPeriodPoint || pred.nextPeriodRange?.end;
      const dateDisp = isFa
        ? formatLocalizedDate(targetDate, 'fa', false)
        : formatDisplayDate(targetDate, false);
      const predLines = [];
      if (pred.isLate) {
        predLines.push(
          isFa
            ? `${ce('warning')} پریود شما حدود ${toPersianDigits(pred.daysLate)} روز از بازه تخمینی (${dateDisp}) گذشته است.`
            : `${ce('warning')} Your period is ~${pred.daysLate} day${pred.daysLate === 1 ? '' : 's'} past its estimated window (${dateDisp}).`,
        );
      } else {
        const daysLeft = Math.max(0, diffDays(parseISODate(dateStr), targetDate));
        predLines.push(
          isFa
            ? `${ce('crystal')} پریود بعدی همچنان حدود <b>${dateDisp}</b> (~${toPersianDigits(daysLeft)} روز مانده) تخمین زده می‌شود.`
            : `${ce('crystal')} Your next period is still estimated around <b>${dateDisp}</b> (~${daysLeft} day${daysLeft === 1 ? '' : 's'} left).`,
        );
      }

      if (user.fertileMsgsOn && pred.fertileRange?.start) {
        const fertileDaysAway = diffDays(parseISODate(dateStr), pred.fertileRange.start);
        if (fertileDaysAway > 0) {
          predLines.push(
            isFa
              ? `${ce('sparkle')} پنجره باروری تخمینی در حدود <b>~${toPersianDigits(fertileDaysAway)} روز</b> دیگر.`
              : `${ce('sparkle')} Estimated fertile window begins in ~${fertileDaysAway} day${fertileDaysAway === 1 ? '' : 's'}.`,
          );
        } else if (fertileDaysAway <= 0 && pred.fertileRange?.end && parseISODate(dateStr) <= pred.fertileRange.end) {
          predLines.push(
            isFa
              ? `${ce('sparkle')} شما اکنون در بازه تخمینی باروری هستی.`
              : `${ce('sparkle')} You are currently within your estimated fertile window.`,
          );
        }
      }
      sections.push({
        heading: isFa ? 'چشم‌انداز چرخه' : 'CYCLE OUTLOOK',
        lines: predLines,
      });
    }
  }

  const text = renderStructuredCard({
    header: isFa ? `${ce('check')} <b>ثبت شد</b>` : `${ce('check')} <b>Logged for ${escapeHtml(dateLabel)}</b>`,
    subtitle: isFa ? `<i>${escapeHtml(dateLabel)}</i>` : '',
    sections,
  });

  return {
    text,
    reply_markup: feelConfirmationKeyboard(yyyymmdd, lang),
  };
}

export function formatForecastCard(
  user,
  periodsList = [],
  year = null,
  month = null,
  todayStr = null,
  dailyLogsList = [],
) {
  const lang = user?.lang === 'en' ? 'en' : 'fa';
  const isFa = lang === 'fa';
  const effectiveTodayStr = todayStr || getUserToday(user);
  const todayD = parseISODate(effectiveTodayStr);
  let targetYear = year;
  let targetMonth = month;
  if (targetYear == null || targetMonth == null) {
    if (isFa) {
      const [jy, jm] = gregorianToJalali(
        todayD.getUTCFullYear(),
        todayD.getUTCMonth() + 1,
        todayD.getUTCDate(),
      );
      targetYear = jy;
      targetMonth = jm;
    } else {
      targetYear = todayD.getUTCFullYear();
      targetMonth = todayD.getUTCMonth() + 1;
    }
  }

  const dayMarkers = new Map();
  const setMarkerPriority = (iso, emoji) => {
    if (!dayMarkers.has(iso)) dayMarkers.set(iso, emoji);
  };

  setMarkerPriority(effectiveTodayStr, '📍');

  for (const p of periodsList || []) {
    const startD = parseISODate(p.startDate);
    const endD = parseISODate(p.endDate || p.startDate);
    if (!startD) continue;
    const maxEnd = endD && endD >= startD ? endD : startD;
    const span = Math.min(14, diffDays(startD, maxEnd));
    for (let i = 0; i <= span; i++) {
      setMarkerPriority(formatISODate(addDays(startD, i)), '🩸');
    }
  }

  const pred = periodsList?.length ? predictCycleForUser(periodsList, user, effectiveTodayStr) : null;
  const sections = [];

  if (pred && !user?.predictionsPaused) {
    if (pred.ovulationPoint) {
      setMarkerPriority(formatISODate(pred.ovulationPoint), '🥚');
    }
    // Historical logged PMS days take visual priority over pure estimates
    for (const log of dailyLogsList || []) {
      if (log?.logDate && Array.isArray(log.pmsSymptoms) && log.pmsSymptoms.length > 0) {
        setMarkerPriority(log.logDate, '🟠');
      }
    }
    // Core predicted bleeding window (expected start point onward)
    if (pred.nextPeriodPoint && pred.nextPeriodRange?.end) {
      const span = Math.max(0, Math.min(12, diffDays(pred.nextPeriodPoint, pred.nextPeriodRange.end)));
      for (let i = 0; i <= span; i++) {
        setMarkerPriority(formatISODate(addDays(pred.nextPeriodPoint, i)), '🌸');
      }
    }
    // Estimated pre-period PMS window (right before nextPeriodPoint)
    if (pred.pmsRange?.start && pred.pmsRange?.end) {
      const span = Math.min(10, diffDays(pred.pmsRange.start, pred.pmsRange.end));
      for (let i = 0; i <= span; i++) {
        setMarkerPriority(formatISODate(addDays(pred.pmsRange.start, i)), '🟠');
      }
    }
    // Remaining earlier uncertainty tail of predicted period range
    if (pred.nextPeriodRange?.start && pred.nextPeriodRange?.end) {
      const span = Math.min(12, diffDays(pred.nextPeriodRange.start, pred.nextPeriodRange.end));
      for (let i = 0; i <= span; i++) {
        setMarkerPriority(formatISODate(addDays(pred.nextPeriodRange.start, i)), '🌸');
      }
    }
    if (pred.fertileRange?.start && pred.fertileRange?.end) {
      const span = Math.min(14, diffDays(pred.fertileRange.start, pred.fertileRange.end));
      for (let i = 0; i <= span; i++) {
        setMarkerPriority(formatISODate(addDays(pred.fertileRange.start, i)), '✨');
      }
    }

    const nextStr = isFa
      ? formatLocalizedDateRange(pred.nextPeriodRange.start, pred.nextPeriodRange.end, 'fa')
      : formatDateRange(pred.nextPeriodRange.start, pred.nextPeriodRange.end);
    const fertStr = isFa
      ? formatLocalizedDateRange(pred.fertileRange.start, pred.fertileRange.end, 'fa')
      : formatDateRange(pred.fertileRange.start, pred.fertileRange.end);
    const pmsStr = pred.pmsRange
      ? (isFa
          ? formatLocalizedDateRange(pred.pmsRange.start, pred.pmsRange.end, 'fa')
          : formatDateRange(pred.pmsRange.start, pred.pmsRange.end))
      : '';

    sections.push({
      heading: isFa ? 'بازه‌های تخمینی پیش رو' : 'UPCOMING ESTIMATES',
      lines: isFa
        ? [
            `${ce('drop')} <b>پریود بعدی:</b> ${nextStr}`,
            `${ce('sparkle')} <b>پنجره باروری:</b> ${fertStr}`,
            ...(pmsStr ? [`${ce('dotOrange')} <b>پیش‌قاعدگی (PMS):</b> حدود ${pmsStr}`] : []),
          ]
        : [
            `${ce('drop')} <b>Next period:</b> ${nextStr}`,
            `${ce('sparkle')} <b>Fertile window:</b> ${fertStr}`,
            ...(pmsStr ? [`${ce('dotOrange')} <b>Est. PMS window:</b> ${pmsStr}`] : []),
          ],
    });
  } else {
    for (const log of dailyLogsList || []) {
      if (log?.logDate && Array.isArray(log.pmsSymptoms) && log.pmsSymptoms.length > 0) {
        setMarkerPriority(log.logDate, '🟠');
      }
    }
  }

  const legend = isFa
    ? `${ce('pin')} امروز · ${ce('drop')} پریود ثبت‌شده · ${ce('bloom')} پیش‌بینی · ${ce('dotOrange')} PMS · ${ce('sparkle')} باروری · ${ce('egg')} تخمک‌گذاری`
    : `${ce('pin')} Today · ${ce('drop')} Logged period · ${ce('bloom')} Predicted · ${ce('dotOrange')} PMS · ${ce('sparkle')} Fertile · ${ce('egg')} Ovulation`;

  sections.push({
    heading: isFa ? 'راهنمای علامت‌ها' : 'CALENDAR LEGEND',
    lines: [legend],
  });

  const text = renderStructuredCard({
    header: isFa ? `${ce('calendar')} <b>تقویم و پیش‌بینی چرخه</b>` : `${ce('calendar')} <b>Forecast & Cycle Calendar</b>`,
    sections,
    footer: getEstimatesFooter(lang),
  });

  return {
    text,
    reply_markup: calendarKeyboard(targetYear, targetMonth, effectiveTodayStr, lang, {
      navPrefix: 'forecast:nav',
      pickPrefix: 'forecast:noop',
      backCallback: 'menu:status',
      noopCallback: 'forecast:noop',
      allowFuture: true,
      dayMarkers,
    }),
  };
}

export function formatPhaseInfoCard(user, periodsList = [], todayStr = null) {
  const lang = user?.lang === 'en' ? 'en' : 'fa';
  const isFa = lang === 'fa';
  const effectiveTodayStr = todayStr || getUserToday(user);
  const model = buildRingModel(user, periodsList, effectiveTodayStr);
  const phaseKey = model?.phaseKey || 'follicular';
  const catalog = PHASE_INFO_COPY[lang] || PHASE_INFO_COPY.en;
  const info = catalog[phaseKey] || catalog.follicular;

  const dayStr = model
    ? (isFa
        ? `روز ${toPersianDigits(model.rawCycleDay)} از ~${toPersianDigits(model.cycleLen)}`
        : `Day ${model.rawCycleDay} of ~${model.cycleLen}`)
    : '';

  const text = renderStructuredCard({
    header: `${ce('info')} <b>${escapeHtml(info.title)}</b>`,
    subtitle: dayStr ? `<i>${dayStr}</i>` : '',
    sections: [
      {
        heading: isFa ? `${ce('bloom')} چه اتفاقی می‌افتد؟` : `${ce('bloom')} What's happening`,
        lines: [escapeHtml(info.happening)],
      },
      {
        heading: isFa ? `${ce('energy')} انرژی و حال‌وهوا` : `${ce('energy')} Typical energy & mood`,
        lines: [escapeHtml(info.energy)],
      },
      {
        heading: isFa ? `${ce('bulb')} نکته ملایم` : `${ce('bulb')} Gentle tip`,
        lines: [escapeHtml(info.tip)],
      },
    ],
    footer: getEstimatesFooter(lang),
  });

  return {
    text,
    reply_markup: phaseInfoKeyboard(lang),
  };
}

export function formatStatsCard(user, periodsList = [], dailyLogsList = [], todayStr = null) {
  const lang = user?.lang === 'en' ? 'en' : 'fa';
  const isFa = lang === 'fa';
  const effectiveTodayStr = todayStr || getUserToday(user);

  if (!periodsList || periodsList.length < 2) {
    const text = renderStructuredCard({
      header: isFa ? `${ce('chart')} <b>آمار چرخه</b>` : `${ce('chart')} <b>Cycle Statistics</b>`,
      sections: [
        {
          lines: isFa
            ? [
                'برای محاسبه آمار و الگوها حداقل ۲ دوره ثبت‌شده نیاز است.',
                '<i>از بخش تاریخچه می‌تونی دوره‌های قبلی‌ت رو اضافه کنی.</i>',
              ]
            : [
                'At least 2 logged periods are needed to compute variability and trends.',
                `<i>${ce('pointDown')} Open History to backfill past periods.</i>`,
              ],
        },
      ],
    });
    return {
      text,
      reply_markup: statsActionKeyboard(lang),
    };
  }

  const stats = computeCycleStats(periodsList, {
    isTeen: Boolean(user?.isTeen),
    mode: user?.mode || 'tracking',
    userTypicalLength: user?.typicalCycleLength ?? 28,
    periodFrequency: user?.periodFrequency ?? null,
  });

  if (stats.validCycleCount === 0) {
    const hasExcluded =
      (Array.isArray(stats.outliersExcluded) && stats.outliersExcluded.length > 0) ||
      (stats.approximateIntervalCount || 0) > 0;
    const text = renderStructuredCard({
      header: isFa ? `${ce('chart')} <b>آمار چرخه</b>` : `${ce('chart')} <b>Cycle Statistics</b>`,
      sections: [
        {
          lines: [
            isFa
              ? (hasExcluded
                  ? 'چرخه‌های ثبت‌شده کمتر از ۱۰ یا بیش از ۹۰ روز فاصله دارند یا تقریبی هستند.'
                  : 'برای محاسبه آمار حداقل ۲ دوره در تاریخ‌های متفاوت لازم است.')
              : (hasExcluded
                  ? 'Logged periods had intervals under 10 days, gaps over 90 days, or approximate dates that were excluded.'
                  : 'At least 2 periods on distinct start dates are needed to compute variability and trends.'),
            isFa
              ? '<i>حداقل دو دوره متوالی با تاریخ دقیق در تاریخچه ثبت کن.</i>'
              : '<i>Add at least 2 consecutive dated periods in History to compute trends.</i>',
          ],
        },
      ],
    });
    return {
      text,
      reply_markup: statsActionKeyboard(lang),
    };
  }

  const rhythmBadge = stats.isRegular
    ? (isFa ? `${ce('dotGreen')} ریتم منظم` : `${ce('dotGreen')} Regular rhythm`)
    : (isFa ? `${ce('dotYellow')} تنوع بالاتر` : `${ce('dotYellow')} Higher variability`);

  const overviewLines = isFa
    ? [
        `<b>تعداد چرخه‌های معتبر:</b> ${toPersianDigits(stats.validCycleCount)} (${rhythmBadge})`,
        `<b>طول معمول:</b> ~${toPersianDigits(Math.round(stats.typicalLength))} روز`,
        ...(stats.meanLength != null
          ? [`<b>میانگین:</b> ${toPersianDigits(stats.meanLength.toFixed(1))} روز (بازه ${toPersianDigits(stats.minLength)} تا ${toPersianDigits(stats.maxLength)} روز)`]
          : []),
        `<b>نوسان:</b> ±${toPersianDigits(Math.round(stats.spread))} روز`,
        ...(stats.cycleLengths?.length > 0
          ? [`<b>نمودار روند:</b> <code>${generateSparkline(stats.cycleLengths)}</code>`]
          : []),
      ]
    : [
        `<b>Tracked cycles:</b> ${stats.validCycleCount} (${rhythmBadge})`,
        `<b>Typical length:</b> ~${Math.round(stats.typicalLength)}d`,
        ...(stats.meanLength != null
          ? [`<b>Average:</b> ${stats.meanLength.toFixed(1)}d (range ${stats.minLength}–${stats.maxLength}d)`]
          : []),
        `<b>Variability:</b> ±${Math.round(stats.spread)}d`,
        ...(stats.cycleLengths?.length > 0
          ? [`<b>Trend Sparkline:</b> <code>${generateSparkline(stats.cycleLengths)}</code>`]
          : []),
      ];

  const regNote = localizeRegularityNote(stats, user, lang);
  if (regNote) {
    overviewLines.push(`${ce('info')} <i>${escapeHtml(regNote)}</i>`);
  }

  const sections = [
    {
      heading: isFa ? 'خلاصه آماری' : 'CYCLE OVERVIEW',
      lines: overviewLines,
    },
  ];

  // Evidence-based Personal Insights (surface clinical warnings first so they aren't truncated)
  const { insights } = generateCycleInsights(periodsList, dailyLogsList, user, effectiveTodayStr);
  const prioritizedInsights = [...insights].sort((a, b) =>
    (a.category === 'clinical_warning' ? 0 : 1) - (b.category === 'clinical_warning' ? 0 : 1),
  );
  if (prioritizedInsights.length > 0) {
    const insightLines = [];
    for (const item of prioritizedInsights.slice(0, 4)) {
      const title = isFa ? item.titleFa : item.titleEn;
      const body = isFa ? item.bodyFa : item.bodyEn;
      insightLines.push(`• <b>${escapeHtml(title)}</b>`);
      insightLines.push(`  <i>${escapeHtml(body)}</i>`);
    }
    sections.push({
      heading: isFa ? `${ce('sparkle')} الگوهای شخصی شما` : `${ce('sparkle')} PERSONAL INSIGHTS`,
      lines: insightLines,
    });
  }

  const recent = [...periodsList].sort((a, b) => b.startDate.localeCompare(a.startDate)).slice(0, 3);
  const recentLines = recent.map((p) => {
    const sStr = formatLocalizedDate(p.startDate, lang, true);
    const daysNum = p.endDate ? diffDays(parseISODate(p.startDate), parseISODate(p.endDate)) + 1 : null;
    const dur = daysNum != null
      ? (isFa ? `${toPersianDigits(daysNum)} روز` : `${daysNum}d`)
      : (isFa ? 'در جریان' : 'ongoing');
    return `• ${sStr} — ${dur}`;
  });
  sections.push({
    heading: isFa ? `${ce('scroll')} آخرین دوره‌ها` : `${ce('scroll')} Recent Periods`,
    lines: recentLines,
  });

  const text = renderStructuredCard({
    header: isFa ? `${ce('chart')} <b>آمار و تنوع چرخه</b>` : `${ce('chart')} <b>Cycle Statistics & Variability</b>`,
    sections,
  });

  return {
    text,
    reply_markup: statsActionKeyboard(lang),
  };
}

export function formatGuideCard(topic = 'overview', lang = 'fa') {
  const isFa = lang === 'fa';
  const topics = isFa
    ? {
        overview: renderStructuredCard({
          header: `${ce('book')} <b>راهنمای سریع Orbit</b>`,
          sections: [
            {
              heading: 'ثبت سریع با پیام متنی',
              lines: [
                'از دکمه‌های منو استفاده کن یا مستقیماً بنویس:',
                '• <code>امروز شروع پریود</code>',
                '• <code>خونریزی متوسط، دل درد ۳/۵</code>',
                '• <code>یادداشت: امروز خسته بودم</code>',
              ],
            },
          ],
        }),
        predictions: renderStructuredCard({
          header: `${ce('crystal')} <b>نحوه کار پیش‌بینی‌ها</b>`,
          sections: [
            {
              heading: 'شفافیت و دقت',
              lines: [
                '• Orbit از چرخه‌های واقعی ثبت‌شده شما می‌آموزد و فرض ۲۸ روزه ندارد.',
                '• پیش‌بینی‌ها همیشه به‌صورت بازه‌ای همراه با سطح اطمینان نمایش داده می‌شوند.',
                '• تخمین‌های تقویمی برای پیشگیری از بارداری قابل اتکا نیستند.',
              ],
            },
          ],
        }),
        privacy: renderStructuredCard({
          header: `${ce('lock')} <b>حریم خصوصی و امنیت</b>`,
          sections: [
            {
              heading: 'اصول حفاظت از داده',
              lines: [
                '• بدون ذخیره نام، شماره تماس یا موقعیت GPS.',
                '• اعلان‌های خودکار بدون هیچ‌گونه داده سلامتی ارسال می‌شوند.',
                `• از بخش ${ce('lock')} حریم خصوصی می‌تونی خروجی JSON بگیری یا کل داده‌ها رو پاک کنی.`,
              ],
            },
          ],
        }),
      }
    : {
        overview: renderStructuredCard({
          header: `${ce('book')} <b>Orbit Quick Guide</b>`,
          sections: [
            {
              heading: 'NATURAL QUICK LOGGING',
              lines: [
                'Use the menu buttons below or simply write to Orbit:',
                '• <code>period started yesterday</code>',
                '• <code>medium flow, cramps 3/5 today</code>',
                '• <code>note: slept well</code>',
              ],
            },
          ],
        }),
        predictions: renderStructuredCard({
          header: `${ce('crystal')} <b>How Predictions Work</b>`,
          sections: [
            {
              heading: 'TRANSPARENCY & UNCERTAINTY',
              lines: [
                '• Orbit learns from your logged cycles (no 28-day assumption).',
                '• Predictions are always shown as date ranges with a confidence explanation.',
                '• Calendar estimates are never medical advice or contraception.',
              ],
            },
          ],
        }),
        privacy: renderStructuredCard({
          header: `${ce('lock')} <b>Privacy & Zero-Health Relay</b>`,
          sections: [
            {
              heading: 'DATA PROTECTION',
              lines: [
                '• No names, phone numbers, or GPS stored.',
                '• Push alerts never send dates, symptoms, or notes.',
                `• Open ${ce('lock')} Privacy anytime to export JSON or erase all data.`,
              ],
            },
          ],
        }),
      };

  return {
    text: topics[topic] || topics.overview,
    reply_markup: guideKeyboard(lang),
  };
}

export function formatPrivacyHubCard(user, encryptionStatus = null) {
  const lang = user?.lang === 'en' ? 'en' : 'fa';
  const isFa = lang === 'fa';
  let statusLine = '';
  if (encryptionStatus) {
    if (encryptionStatus.active) {
      statusLine = isFa
        ? `\n${SECTION_DIVIDER}\n${ce('shield')} <b>وضعیت رمزنگاری:</b> رمزنگاری میدانی <code>${escapeHtml(encryptionStatus.algorithm)}</code> فعال است (${escapeHtml(encryptionStatus.mode)}).`
        : `\n${SECTION_DIVIDER}\n${ce('shield')} <b>Encryption Status:</b> Field-level <code>${escapeHtml(encryptionStatus.algorithm)}</code> is active (${escapeHtml(encryptionStatus.mode)}).`;
    } else {
      statusLine = isFa
        ? `\n${SECTION_DIVIDER}\n${ce('info')} <b>وضعیت رمزنگاری:</b> رمزنگاری میدانی در این محیط سرورلس فعال نیست (زیرساخت TGCloud متغیر محیطی مخفی ندارد؛ داده‌ها در SQLite مدیریت‌شده ذخیره می‌شوند).`
        : `\n${SECTION_DIVIDER}\n${ce('info')} <b>Encryption Status:</b> Field-level encryption is inactive on this runtime (TGCloud isolates do not inject a platform secret store; records sit in managed SQLite).`;
    }
  }
  return {
    text: `${t(lang).privacyPolicy}${statusLine}`,
    reply_markup: privacyHubKeyboard(lang),
  };
}

export function formatQuickCaptureCard(parsed, lang = 'fa') {
  const isFa = lang === 'fa';
  const dStr = formatLocalizedDate(parsed.date, lang, true);

  const text = renderStructuredCard({
    header: `${ce('sparkle')} <b>${isFa ? 'ثبت سریع هوشمند' : 'Quick Health Log Detected'}</b>`,
    subtitle: `<i>${dStr}</i>`,
    sections: [
      {
        heading: isFa ? 'موارد شناسایی‌شده' : 'DETECTED ITEMS',
        lines: parsed.summaryLines,
      },
      {
        lines: [`<i>${isFa ? 'آیا این موارد در سوابق شما ذخیره شوند؟' : 'Save this entry to your records?'}</i>`],
      },
    ],
  });

  return {
    text,
    reply_markup: quickCaptureKeyboard(lang),
  };
}

export function formatModesCard(user) {
  const lang = user?.lang === 'en' ? 'en' : 'fa';
  const isFa = lang === 'fa';
  const currentMode = user?.mode || (user?.isPregnant ? 'pregnancy' : 'tracking');
  const currentTitle = getTrackingModeMeta(currentMode, lang).title;

  const modeLines = [];
  for (const key of Object.keys(TRACKING_MODES)) {
    const m = getTrackingModeMeta(key, lang);
    const isCurrent = key === currentMode ? (isFa ? ' · <i>فعال</i>' : ' · <i>Active</i>') : '';
    const iconHtml = MODE_ICON_KEYS[key] ? ce(MODE_ICON_KEYS[key]) : m.icon;
    modeLines.push(`${iconHtml} <b>${m.title}</b>${isCurrent}`);
    modeLines.push(`<i>${m.description}</i>`);
  }

  const text = renderStructuredCard({
    header: isFa ? `${ce('refresh')} <b>حالت‌های ردیابی</b>` : `${ce('refresh')} <b>Tracking Modes & Life Stages</b>`,
    subtitle: isFa ? `فعال: <b>${currentTitle}</b>` : `Active: <b>${currentTitle}</b>`,
    sections: [
      {
        heading: isFa ? 'گزینه‌های موجود' : 'AVAILABLE MODES',
        lines: modeLines,
      },
    ],
  });

  return {
    text,
    reply_markup: modesMenuKeyboard(currentMode, lang),
  };
}

export function formatContraceptionSelectCard(user) {
  const lang = user?.lang === 'en' ? 'en' : 'fa';
  const isFa = lang === 'fa';
  const currentType = user?.contraceptionType;
  const currentLabel = currentType
    ? getContraceptionLabel(currentType, lang)
    : (isFa ? 'انتخاب نشده' : 'None selected');

  const text = renderStructuredCard({
    header: isFa ? `${ce('pill')} <b>انتخاب روش پیشگیری</b>` : `${ce('pill')} <b>Select Contraception Method</b>`,
    subtitle: isFa ? `فعلی: <b>${currentLabel}</b>` : `Current: <b>${currentLabel}</b>`,
    sections: [
      {
        lines: [
          isFa
            ? '<i>در روش‌های هورمونی پیش‌بینی تخمک‌گذاری متوقف می‌شود و خونریزی‌های دوره‌ای همچنان ثبت می‌شوند.</i>'
            : '<i>Ovulation predictions pause while withdrawal bleeds & symptoms stay tracked.</i>',
        ],
      },
    ],
  });

  return {
    text,
    reply_markup: contraceptionTypeKeyboard(currentType, lang),
  };
}

export function formatPregnancySetupCard(user, hasLmp = false) {
  const lang = user?.lang === 'en' ? 'en' : 'fa';
  const isFa = lang === 'fa';
  const text = renderStructuredCard({
    header: isFa ? `${ce('pregnant')} <b>راه‌اندازی حالت بارداری</b>` : `${ce('pregnant')} <b>Pregnancy Mode Setup</b>`,
    sections: [
      {
        lines: isFa
          ? [
              '• محاسبه خودکار بر اساس آخرین پریود ثبت‌شده',
              '• یا وارد کردن تاریخ احتمالی اعلام‌شده توسط پزشک',
            ]
          : [
              '• Calculate automatically from your most recent period',
              '• Or enter your clinician-estimated due date',
            ],
      },
    ],
  });

  return {
    text,
    reply_markup: pregnancySetupKeyboard(hasLmp, lang),
  };
}

export function formatPostpartumSetupCard(user) {
  const lang = user?.lang === 'en' ? 'en' : 'fa';
  const isFa = lang === 'fa';
  const text = renderStructuredCard({
    header: isFa ? `${ce('baby')} <b>راه‌اندازی حالت پس از زایمان</b>` : `${ce('baby')} <b>Postpartum & Recovery Setup</b>`,
    sections: [
      {
        lines: isFa
          ? [
              'پیش‌بینی چرخه در دوران بهبودی متوقف می‌شود.',
              '<i>تاریخ زایمان را وارد کن یا بدون تاریخ ادامه بده:</i>',
            ]
          : [
              'Cycle predictions pause while your body recovers.',
              '<i>Enter your delivery date or continue right away:</i>',
            ],
      },
    ],
  });

  return {
    text,
    reply_markup: postpartumSetupKeyboard(lang),
  };
}

export function formatGapQuestionCard(user, pendingGap) {
  const lang = user?.lang === 'en' ? 'en' : 'fa';
  const isFa = lang === 'fa';
  const prevStr = formatLocalizedDate(pendingGap.prevStart, lang, true);
  const currStr = formatLocalizedDate(pendingGap.currStart, lang, true);
  const gapDaysStr = isFa ? toPersianDigits(pendingGap.gapDays) : String(pendingGap.gapDays);

  const text = renderStructuredCard({
    header: isFa ? `${ce('think')} <b>بررسی فاصله زمانی بین دو پریود</b>` : `${ce('think')} <b>Check Long Gap Between Periods</b>`,
    sections: [
      {
        heading: isFa ? 'پرسش کوتاه' : 'QUICK CHECK',
        lines: isFa
          ? [
              `<b>بین ${prevStr} تا ${currStr} پریودی داشتی؟</b>`,
              `فاصله این دو تاریخ (${gapDaysStr} روز) حدود دو برابر طول معمول چرخه شماست.`,
              `<i>این بازه تا پاسخ شما وارد آمار نمی‌شود تا دقت پیش‌بینی‌ها حفظ شود.</i>`,
            ]
          : [
              `<b>Did you have a period between ${prevStr} and ${currStr}?</b>`,
              `This ${gapDaysStr}-day gap is roughly twice your usual cycle length.`,
              `<i>This interval is excluded from statistics until you confirm, keeping predictions clean.</i>`,
            ],
      },
    ],
  });

  return {
    text,
    reply_markup: gapResolutionKeyboard(pendingGap.periodId, pendingGap.suggestedMidpoint, lang),
  };
}

export function formatPushConsentCard(lang = 'fa') {
  const isFa = lang === 'fa';
  const text = renderStructuredCard({
    header: isFa ? `${ce('bell')} <b>اعلان‌های خودکار (Push Reminders)</b>` : `${ce('bell')} <b>Proactive Scheduled Reminders</b>`,
    sections: [
      {
        heading: isFa ? 'انواع یادآور' : 'WHAT ORBIT CAN SEND',
        lines: isFa
          ? [
              '• یادآور روزانه ثبت علائم یا مصرف قرص',
              '• اطلاع پیش از تاریخ تخمینی شروع پریود',
              '• یادآوری ملایم در صورت تاخیر',
            ]
          : [
              '• Daily check-in or pill reminder',
              '• Heads-up before your estimated period window',
              '• Gentle notice if your period is late',
            ],
      },
      {
        heading: isFa ? `${ce('shield')} حریم خصوصی سرویس اعلان` : `${ce('shield')} RELAY PRIVACY`,
        lines: isFa
          ? [
              'سرور واسط (Cloudflare Worker) <b>فقط</b> شناسه چت، زبان و زمان UTC را دریافت می‌کند — <b>صفر داده سلامتی</b>.',
            ]
          : [
              'The Cloudflare Worker relay receives <b>ONLY</b> your chat ID, language, discreet flag & UTC timestamps — <b>ZERO health data</b>.',
            ],
      },
    ],
  });

  return {
    text,
    reply_markup: pushConsentKeyboard(lang),
  };
}

export function formatPartnerShareManageCard(user, share = null) {
  const isFa = user?.lang !== 'en';
  const linkedStatus = share?.partnerTgId
    ? (isFa ? `${ce('check')} متصل (۱ پارتنر در حال مشاهده است)` : `${ce('check')} Connected (1 partner viewing)`)
    : (isFa ? `${ce('dotWhite')} هنوز کسی متصل نشده است` : `${ce('dotWhite')} Waiting for partner to enter code`);

  const text = share?.code
    ? renderStructuredCard({
        header: isFa ? `${ce('handshake')} <b>اشتراک‌گذاری با پارتنر (فقط‌خواندنی)</b>` : `${ce('handshake')} <b>Partner Sharing (Read-Only)</b>`,
        subtitle: isFa ? `کد فعال: <code>${escapeHtml(share.code)}</code>` : `Active code: <code>${escapeHtml(share.code)}</code>`,
        sections: [
          {
            heading: isFa ? 'وضعیت و دسترسی' : 'STATUS & BOUNDARIES',
            lines: isFa
              ? [
                  `<b>وضعیت:</b> ${linkedStatus}`,
                  `<b>قابل مشاهده:</b> روز چرخه، فاز و بازه پریود بعدی`,
                  `<b>همیشه مخفی:</b> علائم، یادداشت‌ها، خونریزی و خلق‌وخو`,
                ]
              : [
                  `<b>Status:</b> ${linkedStatus}`,
                  `<b>Shared:</b> Cycle day, phase & next period range`,
                  `<b>Always private:</b> Symptoms, notes, flow & mood`,
                ],
          },
        ],
      })
    : renderStructuredCard({
        header: isFa ? `${ce('handshake')} <b>اشتراک‌گذاری با پارتنر (فقط‌خواندنی)</b>` : `${ce('handshake')} <b>Partner Sharing (Read-Only)</b>`,
        sections: [
          {
            lines: isFa
              ? [
                  'یک کد خصوصی بسازید تا پارتنر فقط <b>روز چرخه، فاز و بازه پریود بعدی</b> را ببیند.',
                  `${ce('lock')} <i>علائم، یادداشت‌ها و جزئیات هرگز به اشتراک گذاشته نمی‌شوند و دسترسی هر زمان قابل لغو است.</i>`,
                ]
              : [
                  'Generate a private code so a partner sees <b>only your cycle day, phase & next period range</b>.',
                  `${ce('lock')} <i>Symptoms, moods, and notes are never shared and access revokes anytime.</i>`,
                ],
          },
        ],
      });

  return {
    text,
    reply_markup: partnerShareManageKeyboard(share, user?.lang === 'en' ? 'en' : 'fa'),
  };
}

export function formatPartnerViewerCard(viewerUser, owner, ownerPeriods = [], todayStr = null) {
  const lang = viewerUser?.lang === 'en' ? 'en' : 'fa';
  const isFa = lang === 'fa';
  const effectiveToday = todayStr || formatISODate(new Date());
  const today = parseISODate(effectiveToday);

  if (!owner) {
    return {
      text: renderStructuredCard({
        header: isFa ? `${ce('link')} <b>اشتراک چرخه</b>` : `${ce('link')} <b>Shared Cycle View</b>`,
        sections: [
          {
            lines: [
              isFa
                ? 'این لینک اشتراک چرخه یافت نشد یا توسط مالک لغو شده است.'
                : 'This shared cycle link is no longer active.',
            ],
          },
        ],
      }),
      reply_markup: partnerViewerKeyboard(lang),
    };
  }

  let bodyLines;
  if (owner.isPregnant || owner.predictionsPaused) {
    bodyLines = [
      isFa
        ? `${ce('pause')} <i>پیش‌بینی‌های چرخه در حال حاضر متوقف است.</i>`
        : `${ce('pause')} <i>Cycle predictions are currently paused for this cycle.</i>`,
    ];
  } else if (!ownerPeriods || ownerPeriods.length === 0) {
    bodyLines = [
      isFa
        ? `${ce('info')} <i>هنوز تاریخی توسط مالک چرخه ثبت نشده است.</i>`
        : `${ce('info')} <i>No cycle dates have been logged yet.</i>`,
    ];
  } else {
    const pred = predictCycleForUser(ownerPeriods, owner, effectiveToday);
    const sortedOwnerPeriods = [...ownerPeriods].sort((a, b) => a.startDate.localeCompare(b.startDate));
    const lastPeriod = sortedOwnerPeriods[sortedOwnerPeriods.length - 1];
    const cycleDay = getCycleDay(lastPeriod.startDate, today);
    const rawPhase = getCyclePhase(cycleDay, pred, today, lastPeriod.endDate, owner?.typicalPeriodLength);
    const phase = formatCyclePhase(rawPhase, lang, pred.daysLate);
    const timingLabel = pred.isLate
      ? (isFa ? 'وضعیت' : 'Status')
      : (isFa ? 'پریود بعدی (تخمینی)' : 'Next Period (est.)');
    const nextRange = pred.isLate
      ? (isFa
          ? `تاخیر (${toPersianDigits(pred.daysLate)} روز گذشته از بازه تخمینی)`
          : `Late (${pred.daysLate} day${pred.daysLate === 1 ? '' : 's'} past estimated window)`)
      : pred.nextPeriodRange
        ? formatLocalizedDateRange(pred.nextPeriodRange.start, pred.nextPeriodRange.end, lang)
        : (isFa ? 'نامشخص' : 'Calculating');
    const dayStr = isFa ? `روز ${toPersianDigits(cycleDay)}` : `Day ${cycleDay}`;

    bodyLines = isFa
      ? [
          `<b>روز چرخه:</b> ${dayStr}`,
          `<b>فاز:</b> ${escapeHtml(phase.name)}`,
          `<b>${timingLabel}:</b> ${nextRange}`,
        ]
      : [
          `<b>Cycle Day:</b> ${dayStr}`,
          `<b>Phase:</b> ${escapeHtml(phase.name)}`,
          `<b>${timingLabel}:</b> ${nextRange}`,
        ];

    if (owner.fertileMsgsOn && pred.fertileRange) {
      bodyLines.push(
        `<b>${isFa ? 'پنجره باروری (تخمینی)' : 'Fertile window (est.)'}:</b> ${formatLocalizedDateRange(pred.fertileRange.start, pred.fertileRange.end, lang)}`,
      );
    }
  }

  const text = renderStructuredCard({
    header: isFa ? `${ce('handshake')} <b>نمای چرخه اشتراک‌گذاری‌شده (فقط‌خواندنی)</b>` : `${ce('handshake')} <b>Shared Cycle View (Read-Only)</b>`,
    sections: [
      {
        heading: isFa ? 'خلاصه فعلی' : 'CURRENT SUMMARY',
        lines: bodyLines,
      },
    ],
    footer: isFa
      ? `${ce('lock')} <i>فقط خلاصه فاز و تاریخ‌های تخمینی؛ جزئیات و علائم خصوصی هستند.</i>`
      : `${ce('lock')} <i>Minimal phase and predicted range only; symptoms & private notes are hidden.</i>`,
  });

  return {
    text,
    reply_markup: partnerViewerKeyboard(lang),
  };
}
