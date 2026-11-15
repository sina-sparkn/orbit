// tgcloud/lib/onboarding.js — Shared onboarding renderers and step progression.

import { api } from 'sdk';
import {
  welcomeKeyboard,
  privacyKeyboard,
  ageBandKeyboard,
  citySelectionKeyboard,
  timeSelectionKeyboard,
  periodDateKeyboard,
  approxDateKeyboard,
  cycleLengthKeyboard,
  remindersKeyboard,
  allSetKeyboard,
} from './keyboards.js';
import { getUserPeriods, getUserToday } from './services.js';
import { predictCycle, parseISODate, formatDisplayDate, formatDateRange, getCycleDay, getCyclePhase } from './cycle.js';
import { getCatchUpBanners } from './reminders.js';
import { MESSAGES, DISCLAIMER_SHORT, escapeHtml } from './strings.js';

export async function renderStep(step, user, chatId, isResume = false) {
  const prefix = isResume ? `<i>${escapeHtml(MESSAGES.onboarding_resume)}</i>\n\n` : '';

  if (step === 'welcome') {
    await api.sendMessage({
      chat_id: chatId,
      text: prefix + MESSAGES.onboarding_welcome,
      parse_mode: 'HTML',
      reply_markup: welcomeKeyboard(),
    });
  } else if (step === 'privacy') {
    await api.sendMessage({
      chat_id: chatId,
      text: prefix + MESSAGES.onboarding_privacy,
      parse_mode: 'HTML',
      reply_markup: privacyKeyboard(),
    });
  } else if (step === 'age_band') {
    await api.sendMessage({
      chat_id: chatId,
      text: prefix + MESSAGES.onboarding_age_band_prompt,
      parse_mode: 'HTML',
      reply_markup: ageBandKeyboard(),
    });
  } else if (step === 'timezone_cities' || step === 'timezone') {
    await api.sendMessage({
      chat_id: chatId,
      text: prefix + MESSAGES.onboarding_timezone_select_city,
      parse_mode: 'HTML',
      reply_markup: citySelectionKeyboard(),
    });
  } else if (step === 'timezone_time') {
    await api.sendMessage({
      chat_id: chatId,
      text: prefix + MESSAGES.onboarding_timezone_time_prompt,
      parse_mode: 'HTML',
      reply_markup: timeSelectionKeyboard(),
    });
  } else if (step === 'period_date') {
    await api.sendMessage({
      chat_id: chatId,
      text: prefix + MESSAGES.onboarding_period_prompt,
      parse_mode: 'HTML',
      reply_markup: periodDateKeyboard(),
    });
  } else if (step === 'approx_date') {
    await api.sendMessage({
      chat_id: chatId,
      text: prefix + MESSAGES.onboarding_approx_prompt,
      parse_mode: 'HTML',
      reply_markup: approxDateKeyboard(),
    });
  } else if (step === 'cycle_length') {
    await api.sendMessage({
      chat_id: chatId,
      text: prefix + MESSAGES.onboarding_cycle_length_prompt,
      parse_mode: 'HTML',
      reply_markup: cycleLengthKeyboard(),
    });
  } else if (step === 'cycle_length_other') {
    await api.sendMessage({
      chat_id: chatId,
      text: prefix + MESSAGES.onboarding_cycle_length_other_prompt,
      parse_mode: 'HTML',
    });
  } else if (step === 'reminders') {
    await api.sendMessage({
      chat_id: chatId,
      text: prefix + MESSAGES.onboarding_reminders_prompt,
      parse_mode: 'HTML',
      reply_markup: remindersKeyboard(),
    });
  } else if (step === 'done') {
    await renderAllSetCard(user, chatId);
  }
}

export async function renderAllSetCard(user, chatId) {
  if (user.predictionsPaused) {
    await api.sendMessage({
      chat_id: chatId,
      text: MESSAGES.onboarding_not_tracking,
      parse_mode: 'HTML',
      reply_markup: allSetKeyboard(),
    });
    return;
  }

  const pList = await getUserPeriods(user.id);
  if (pList.length === 0) {
    await api.sendMessage({
      chat_id: chatId,
      text: MESSAGES.onboarding_not_tracking,
      parse_mode: 'HTML',
      reply_markup: allSetKeyboard(),
    });
    return;
  }

  const todayStr = getUserToday(user);
  const today = parseISODate(todayStr);
  const pred = predictCycle(pList, {
    today,
    isTeen: user.isTeen,
    userTypicalLength: user.typicalCycleLength,
    isApproximate: user.isApproximatePeriod,
  });

  const lastPeriod = pList[pList.length - 1];
  const cycleDay = getCycleDay(lastPeriod.startDate, today);
  const phase = getCyclePhase(cycleDay, pred, today, lastPeriod.endDate);

  const rangeStr = formatDateRange(pred.nextPeriodRange.start, pred.nextPeriodRange.end);
  const confidenceText = (user.isApproximatePeriod || pred.confidence === 'very low' || pred.confidence === 'low')
    ? 'Low confidence — gets more accurate and personalized with each cycle you log.'
    : `Confidence: ${pred.confidence}.`;

  const banners = getCatchUpBanners(user, pred, todayStr);
  let bannerText = '';
  if (banners.length > 0) {
    bannerText = banners.map((b) => b.text).join('\n') + '\n\n';
  }

  const msg =
    '<b>All set. Orbit is ready.</b>\n\n' +
    bannerText +
    `<b>Day ${cycleDay}</b> · ${escapeHtml(phase.name)}\n` +
    `Next period expected:\n<b>${rangeStr}</b>\n\n` +
    `<i>${confidenceText}</i>\n\n` +
    `${DISCLAIMER_SHORT}`;

  await api.sendMessage({
    chat_id: chatId,
    text: msg,
    parse_mode: 'HTML',
    reply_markup: allSetKeyboard(),
  });
}
