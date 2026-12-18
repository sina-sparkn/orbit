// tgcloud/lib/onboarding.js — Streamlined 3-step onboarding renderers.

import {
  welcomeKeyboard,
  partnerCodePromptKeyboard,
  clueGoalsKeyboard,
  clueFreqKeyboard,
  clueTrackCategoriesKeyboard,
  clueBleedDaysKeyboard,
  clueBirthControlKeyboard,
  clueReminderPreviewKeyboard,
  privacyKeyboard,
  ageBandKeyboard,
  citySelectionKeyboard,
  timeSelectionKeyboard,
  periodDateKeyboard,
  approxDateKeyboard,
  cycleLengthKeyboard,
  remindersKeyboard,
  persistentMenuKeyboard,
} from './keyboards.js';
import { getContraceptionLabel, CONTRACEPTION_DESCRIPTIONS, CLUE_BIRTH_CONTROL_METHODS } from './modes.js';
import {
  getUserPeriods,
  getUserToday,
  getActivePeriodFromList,
  predictCycleForUser,
} from './services.js';
import { parseISODate, formatDateRange, getCycleDay, getCyclePhase } from './cycle.js';
import { getCatchUpBanners } from './reminders.js';
import {
  t,
  formatLocalizedDate,
  formatCyclePhase,
  toPersianDigits,
  escapeHtml,
} from './i18n.js';
import { safeEditOrSend, safeSendMessage } from './ui.js';
import { CARD_DIVIDER } from './strings.js';
import { ce } from './emoji.js';

export async function renderStep(step, user, chatId, isResume = false, messageId = null) {
  const lang = user?.lang === 'en' ? 'en' : 'fa';
  const copy = t(lang);
  const prefix = isResume ? `<i>${escapeHtml(copy.onboardingResume)}</i>\n\n` : '';

  const render = async (text, replyMarkup) => {
    if (messageId) {
      await safeEditOrSend(chatId, messageId, text, replyMarkup);
    } else {
      await safeSendMessage({
        chat_id: chatId,
        text,
        parse_mode: 'HTML',
        reply_markup: replyMarkup,
      });
    }
  };

  if (step === 'welcome') {
    await render(prefix + copy.welcomeBanner, welcomeKeyboard(lang));
  } else if (step === 'partner_code') {
    await render(prefix + copy.partnerCodePrompt, partnerCodePromptKeyboard(lang));
  } else if (step === 'clue_goals') {
    await render(prefix + copy.clueGoalsPrompt, clueGoalsKeyboard(user?.goals, lang));
  } else if (step === 'clue_freq') {
    await render(prefix + copy.clueFreqPrompt, clueFreqKeyboard(user?.periodFrequency, lang));
  } else if (step === 'clue_track') {
    await render(prefix + copy.clueTrackPrompt, clueTrackCategoriesKeyboard(user?.trackingCategories, lang));
  } else if (step === 'clue_bleed_days') {
    await render(prefix + copy.clueBleedPrompt, clueBleedDaysKeyboard(user?.typicalPeriodLength || 4, lang));
  } else if (step === 'clue_bc') {
    const descs = lang === 'fa' ? CONTRACEPTION_DESCRIPTIONS.fa : CONTRACEPTION_DESCRIPTIONS.en;
    const selectedId = user?.contraceptionType;
    const activeDesc = selectedId && descs[selectedId]
      ? `\n\n📌 <b>${escapeHtml(getContraceptionLabel(selectedId, lang))}:</b> ${escapeHtml(descs[selectedId])}`
      : '';
    await render(
      prefix + copy.clueBcPrompt + activeDesc,
      clueBirthControlKeyboard(selectedId, lang, {
        isPostpartum: user?.mode === 'postpartum',
        isBreastfeeding: Boolean(user?.isBreastfeeding),
        pcosDiagnosed: Boolean(user?.pcosDiagnosed),
      }),
    );
  } else if (step === 'privacy') {
    await render(prefix + copy.privacyStep, privacyKeyboard(lang));
  } else if (step === 'age_band') {
    await render(prefix + copy.ageBandPrompt, ageBandKeyboard(lang));
  } else if (step === 'timezone_cities' || step === 'timezone' || step === 'clue_tz') {
    await render(prefix + (copy.clueTzPrompt || copy.timezoneSelectCity), citySelectionKeyboard(lang));
  } else if (step === 'timezone_time') {
    await render(prefix + copy.timezoneTimePrompt, timeSelectionKeyboard(lang));
  } else if (step === 'clue_reminder') {
    const days = user?.remindDaysBefore ?? 1;
    const timeStr = user?.remindTime || '12:00';
    const discreet = user?.discreet !== false;
    await render(prefix + copy.clueReminderPrompt(days, timeStr, discreet), clueReminderPreviewKeyboard(user));
  } else if (step === 'period_date') {
    await render(prefix + copy.periodPrompt, periodDateKeyboard(lang));
  } else if (step === 'approx_date') {
    await render(prefix + copy.approxPrompt, approxDateKeyboard(lang));
  } else if (step === 'cycle_length') {
    await render(prefix + copy.cycleLengthPrompt, cycleLengthKeyboard(lang));
  } else if (step === 'cycle_length_other') {
    await render(prefix + copy.cycleLengthOtherPrompt);
  } else if (step === 'reminders') {
    await render(prefix + copy.remindersPrompt, remindersKeyboard(lang));
  } else if (step === 'done') {
    await renderAllSetCard(user, chatId);
  }
}

export async function renderAllSetCard(user, chatId) {
  const lang = user?.lang === 'en' ? 'en' : 'fa';
  const copy = t(lang);
  const pList = await getUserPeriods(user.id);
  const todayStr = getUserToday(user);
  const activePeriod = getActivePeriodFromList(pList, todayStr);
  const menuMarkup = persistentMenuKeyboard(user, activePeriod);

  if (user.predictionsPaused || pList.length === 0) {
    await safeSendMessage({
      chat_id: chatId,
      text: copy.notTracking,
      parse_mode: 'HTML',
      reply_markup: menuMarkup,
    });
    return;
  }

  const today = parseISODate(todayStr);
  const pred = predictCycleForUser(pList, user, todayStr);

  const lastPeriod = pList[pList.length - 1];
  const cycleDay = getCycleDay(lastPeriod.startDate, today);
  const rawPhase = getCyclePhase(
    cycleDay,
    pred,
    today,
    lastPeriod.endDate,
    user?.typicalPeriodLength,
  );
  const phase = formatCyclePhase(rawPhase, lang, pred.daysLate);

  const rangeStr = lang === 'fa'
    ? `${formatLocalizedDate(pred.nextPeriodRange.start, 'fa')} تا ${formatLocalizedDate(pred.nextPeriodRange.end, 'fa')}`
    : formatDateRange(pred.nextPeriodRange.start, pred.nextPeriodRange.end);

  const banners = getCatchUpBanners(user, pred, todayStr);
  let bannerText = '';
  if (banners.length > 0) {
    bannerText = banners.map((b) => b.text).join('\n') + `\n${CARD_DIVIDER}\n`;
  }

  const dayLabel = lang === 'fa' ? `روز ${toPersianDigits(cycleDay)}` : `Day ${cycleDay}`;
  const nextLine = pred.isLate
    ? (lang === 'fa'
        ? `<b>تاخیر پریود</b>\n${ce('warning')} ${toPersianDigits(pred.daysLate)} روز گذشته از بازه تخمینی`
        : `<b>PERIOD TIMING</b>\n${ce('warning')} ${pred.daysLate} day${pred.daysLate === 1 ? '' : 's'} past estimated window`)
    : (lang === 'fa'
        ? `<b>پریود بعدی (تخمینی)</b>\n${ce('drop')} ${rangeStr}`
        : `<b>NEXT PERIOD (ESTIMATED)</b>\n${ce('drop')} ${rangeStr}`);

  // Single welcome-done message with the 6-button persistent menu attached directly
  const msg =
    (lang === 'fa'
      ? `🎉 <b>همه چیز آماده است</b>\n${CARD_DIVIDER}\n`
      : `🎉 <b>All set</b>\n${CARD_DIVIDER}\n`) +
    bannerText +
    `<b>${lang === 'fa' ? 'چرخه شما' : 'YOUR CYCLE'}</b>\n` +
    `<b>${dayLabel}</b> · ${escapeHtml(phase.name)}\n` +
    `${CARD_DIVIDER}\n` +
    `${nextLine}\n` +
    `<i>${escapeHtml(
      lang === 'fa'
        ? 'پیش‌بینی‌ها تخمین ریاضی هستند و با ثبت چرخه‌های بیشتر دقیق‌تر می‌شوند.'
        : 'Predictions are mathematical estimates and improve as you log more cycles.',
    )}</i>`;

  await safeSendMessage({
    chat_id: chatId,
    text: msg,
    parse_mode: 'HTML',
    reply_markup: menuMarkup,
  });
}
