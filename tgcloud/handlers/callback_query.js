// tgcloud/handlers/callback_query.js — Handles all inline button interactions.

import { api } from 'sdk';
import { users } from '../schema.js';
import {
  getOrCreateUser,
  getUserToday,
  grantConsent,
  updateTimezone,
  logPeriodStart,
  logPeriodEnd,
  deletePeriod,
  getDailyLog,
  upsertDailyLog,
  deleteUserData,
  updateOnboardingStep,
  setUserCyclePrefs,
  getUserPeriods,
} from '../lib/services.js';
import {
  settingsKeyboard,
  flowKeyboard,
  symptomsKeyboard,
  moodKeyboard,
  dailyLogMenuKeyboard,
  calendarKeyboard,
  allSetKeyboard,
  citySelectionKeyboard,
  timeSelectionKeyboard,
  confirmationKeyboard,
  recentDatesKeyboard,
} from '../lib/keyboards.js';
import { renderStep, renderAllSetCard } from '../lib/onboarding.js';
import { MESSAGES, DISCLAIMER_SHORT, escapeHtml } from '../lib/strings.js';
import {
  formatDisplayDate,
  parseISODate,
  addDays,
  formatISODate,
  formatDateRange,
  predictCycle,
  getCycleDay,
  getCyclePhase,
} from '../lib/cycle.js';
import { getTimezoneForHour } from '../lib/timezone.js';
import { getCatchUpBanners } from '../lib/reminders.js';
import { formatSafeErrorLog, formatGenericError } from '../lib/errors.js';
import { canRouteCallback } from '../lib/callback_router.js';

export default async function (callbackQuery, ctx) {
  if (!callbackQuery || !callbackQuery.message) return;

  const data = callbackQuery.data || '';
  const chatId = callbackQuery.message.chat.id;
  const messageId = callbackQuery.message.message_id;
  const tgId = callbackQuery.from?.id || chatId;

  // Top-level error handling wrapper
  try {
    // Only operate in private chats
    if (callbackQuery.message.chat.type && callbackQuery.message.chat.type !== 'private') {
      await api.answerCallbackQuery({
        callback_query_id: callbackQuery.id,
        text: 'Orbit only works in private 1-on-1 chats.',
      });
      return;
    }

    if (!canRouteCallback(data)) {
      await api.answerCallbackQuery({
        callback_query_id: callbackQuery.id,
        text: 'This button action is no longer active.',
      });
      return;
    }

    await api.answerCallbackQuery({ callback_query_id: callbackQuery.id });
    const user = await getOrCreateUser(tgId);

    // ----------------------------------------------------
    // 1. Data Deletion Confirmation Handlers (Item 1)
    // ----------------------------------------------------
    if (data === 'deldata_yes') {
      await deleteUserData(user);
      await api.editMessageText({
        chat_id: chatId,
        message_id: messageId,
        text: MESSAGES.delete_done,
        parse_mode: 'HTML',
      });
      return;
    }

    if (data === 'deldata_no') {
      await api.editMessageText({
        chat_id: chatId,
        message_id: messageId,
        text: MESSAGES.delete_cancelled,
        parse_mode: 'HTML',
      });
      return;
    }

    if (data === 'menu:delete_data') {
      await api.sendMessage({
        chat_id: chatId,
        text: MESSAGES.delete_confirm,
        parse_mode: 'HTML',
        reply_markup: confirmationKeyboard('deldata'),
      });
      return;
    }

    // ----------------------------------------------------
    // 2. Settings Toggles (Item 2)
    // ----------------------------------------------------
    if (data === 'set_tz') {
      await api.sendMessage({
        chat_id: chatId,
        text: MESSAGES.onboarding_timezone_select_city,
        parse_mode: 'HTML',
        reply_markup: citySelectionKeyboard(),
      });
      return;
    }

    if (data === 'toggle_reminders') {
      const nextVal = !user.remindersOn;
      await setUserCyclePrefs(user, { remindersOn: nextVal });
      await api.editMessageReplyMarkup({
        chat_id: chatId,
        message_id: messageId,
        reply_markup: settingsKeyboard(user),
      });
      return;
    }

    if (data === 'toggle_fertile') {
      const nextVal = !user.fertileMsgsOn;
      await setUserCyclePrefs(user, { fertileMsgsOn: nextVal });
      await api.editMessageReplyMarkup({
        chat_id: chatId,
        message_id: messageId,
        reply_markup: settingsKeyboard(user),
      });
      return;
    }

    if (data === 'toggle_teen') {
      const nextVal = !user.isTeen;
      await setUserCyclePrefs(user, { isTeen: nextVal });
      await api.editMessageReplyMarkup({
        chat_id: chatId,
        message_id: messageId,
        reply_markup: settingsKeyboard(user),
      });
      return;
    }

    if (data === 'toggle_pregnancy') {
      const nextVal = !user.isPregnant;
      await setUserCyclePrefs(user, {
        isPregnant: nextVal,
        predictionsPaused: nextVal,
      });
      await api.editMessageReplyMarkup({
        chat_id: chatId,
        message_id: messageId,
        reply_markup: settingsKeyboard(user),
      });
      return;
    }

    // ----------------------------------------------------
    // 3. Daily Logging Callbacks (Item 3)
    // ----------------------------------------------------
    if (data.startsWith('log_flow:')) {
      const logDate = data.slice(9);
      await api.editMessageText({
        chat_id: chatId,
        message_id: messageId,
        text: `🩸 <b>Log Flow Intensity</b> (${formatDisplayDate(logDate)})`,
        parse_mode: 'HTML',
        reply_markup: flowKeyboard(logDate),
      });
      return;
    }

    if (data.startsWith('logflow_')) {
      const parts = data.slice(8).split('_');
      const logDate = parts[0];
      const flowVal = parts[1];
      await upsertDailyLog(user, logDate, { flow: flowVal === 'none' ? null : flowVal });
      const currentLog = await getDailyLog(user.id, logDate);

      await api.editMessageText({
        chat_id: chatId,
        message_id: messageId,
        text: formatDailyLogCard(logDate, currentLog),
        parse_mode: 'HTML',
        reply_markup: dailyLogMenuKeyboard(logDate, currentLog),
      });
      return;
    }

    if (data.startsWith('log_symptoms:')) {
      const logDate = data.slice(13);
      const currentLog = await getDailyLog(user.id, logDate);
      const active = Array.isArray(currentLog?.symptoms) ? currentLog.symptoms : [];

      await api.editMessageText({
        chat_id: chatId,
        message_id: messageId,
        text: `✨ <b>Log Symptoms</b> (${formatDisplayDate(logDate)})\nTap to toggle symptoms on or off:`,
        parse_mode: 'HTML',
        reply_markup: symptomsKeyboard(logDate, active),
      });
      return;
    }

    if (data.startsWith('logsymptom_')) {
      const rest = data.slice(11);
      const logDate = rest.slice(0, 10);
      const symptomName = rest.slice(11);

      const currentLog = await getDailyLog(user.id, logDate);
      let active = Array.isArray(currentLog?.symptoms) ? [...currentLog.symptoms] : [];

      if (active.includes(symptomName)) {
        active = active.filter((s) => s !== symptomName);
      } else {
        active.push(symptomName);
      }

      await upsertDailyLog(user, logDate, { symptoms: active });
      await api.editMessageReplyMarkup({
        chat_id: chatId,
        message_id: messageId,
        reply_markup: symptomsKeyboard(logDate, active),
      });
      return;
    }

    if (data.startsWith('log_mood:')) {
      const logDate = data.slice(9);
      const currentLog = await getDailyLog(user.id, logDate);

      await api.editMessageText({
        chat_id: chatId,
        message_id: messageId,
        text: `💭 <b>Log Mood</b> (${formatDisplayDate(logDate)})`,
        parse_mode: 'HTML',
        reply_markup: moodKeyboard(logDate, currentLog?.mood),
      });
      return;
    }

    if (data.startsWith('logmood_')) {
      const parts = data.slice(8).split('_');
      const logDate = parts[0];
      const moodVal = parts[1];
      await upsertDailyLog(user, logDate, { mood: moodVal });
      const currentLog = await getDailyLog(user.id, logDate);

      await api.editMessageText({
        chat_id: chatId,
        message_id: messageId,
        text: formatDailyLogCard(logDate, currentLog),
        parse_mode: 'HTML',
        reply_markup: dailyLogMenuKeyboard(logDate, currentLog),
      });
      return;
    }

    if (data.startsWith('log_back:')) {
      const logDate = data.slice(9);
      const currentLog = await getDailyLog(user.id, logDate);

      await api.editMessageText({
        chat_id: chatId,
        message_id: messageId,
        text: formatDailyLogCard(logDate, currentLog),
        parse_mode: 'HTML',
        reply_markup: dailyLogMenuKeyboard(logDate, currentLog),
      });
      return;
    }

    if (data === 'log_close') {
      await api.editMessageText({
        chat_id: chatId,
        message_id: messageId,
        text: '✅ <b>Daily log saved.</b> You can edit or add more anytime with /log.',
        parse_mode: 'HTML',
      });
      return;
    }

    // ----------------------------------------------------
    // 4. Main Menu Buttons & Status (Item 5)
    // ----------------------------------------------------
    if (data === 'menu:log_period') {
      const today = getUserToday(user);
      await api.sendMessage({
        chat_id: chatId,
        text: 'When did your period start?',
        parse_mode: 'HTML',
        reply_markup: quickDateKeyboard('pstart', today),
      });
      return;
    }

    if (data === 'menu:status') {
      await renderStatusCard(user, chatId, messageId);
      return;
    }

    if (data === 'menu:settings') {
      await api.sendMessage({
        chat_id: chatId,
        text: MESSAGES.settings_menu,
        parse_mode: 'HTML',
        reply_markup: settingsKeyboard(user),
      });
      return;
    }

    // ----------------------------------------------------
    // 5. Namespaced Onboarding Callbacks (ob:*) with Step Guards (Item 6)
    // ----------------------------------------------------
    if (data.startsWith('ob:')) {
      const parts = data.split(':');
      const action = parts[1] || '';
      const arg = parts[2] || '';

      // Back navigation
      if (action === 'back') {
        let target = arg;
        if (target === 'language') target = 'privacy';
        await updateOnboardingStep(user, target);
        await renderStep(target, user, chatId);
        return;
      }

      // Welcome -> Privacy
      if (action === 'welcome' && arg === 'next') {
        await updateOnboardingStep(user, 'privacy');
        await renderStep('privacy', user, chatId);
        return;
      }

      // Consent Agree / Decline
      if (action === 'consent') {
        if (arg === 'agree') {
          await grantConsent(user);
          // Advance to age-band question (Item 2)
          await updateOnboardingStep(user, 'age_band');
          await renderStep('age_band', user, chatId);
          return;
        }
        if (arg === 'decline') {
          // Destructive step guard: only wipe if still unconsented
          if (!user.consentAt || user.onboardingStep === 'privacy') {
            await deleteUserData(user);
          }
          await api.editMessageText({
            chat_id: chatId,
            message_id: messageId,
            text: MESSAGES.onboarding_consent_declined,
            parse_mode: 'HTML',
          });
          return;
        }
      }

      // Age-band selection (Item 2)
      if (action === 'age') {
        const isTeen = arg === 'under18';
        await setUserCyclePrefs(user, { isTeen });
        await updateOnboardingStep(user, 'timezone_cities');
        await renderStep('timezone_cities', user, chatId);
        return;
      }

      // Timezone actions
      if (action === 'tz') {
        if (arg === 'choose_city') {
          await updateOnboardingStep(user, 'timezone_cities');
          await renderStep('timezone_cities', user, chatId);
          return;
        }
        if (arg === 'type_city') {
          await updateOnboardingStep(user, 'timezone_city_text');
          await api.editMessageText({
            chat_id: chatId,
            message_id: messageId,
            text: MESSAGES.onboarding_timezone_type_prompt,
            parse_mode: 'HTML',
          });
          return;
        }
        if (arg === 'current_time') {
          await updateOnboardingStep(user, 'timezone_time');
          await renderStep('timezone_time', user, chatId);
          return;
        }
      }

      // Direct Timezone Set
      if (action === 'tz_set') {
        await updateTimezone(user, arg, false);
        await updateOnboardingStep(user, 'period_date');
        await renderStep('period_date', user, chatId);
        return;
      }

      // Fallback hour set (Item 5: flags isApproximateTz and informs user)
      if (action === 'tz_hour') {
        const hour = parseInt(arg, 10);
        const resolvedTz = getTimezoneForHour(hour);
        await updateTimezone(user, resolvedTz, true);
        await api.sendMessage({
          chat_id: chatId,
          text: `ℹ️ <i>Timezone set to ~${escapeHtml(resolvedTz)} based on your current hour. Reminders or dates may shift by an hour during daylight-saving transitions. You can choose an exact city in /settings anytime.</i>`,
          parse_mode: 'HTML',
        });
        await updateOnboardingStep(user, 'period_date');
        await renderStep('period_date', user, chatId);
        return;
      }

      // Period Start Date
      const todayISO = getUserToday(user);
      if (action === 'pdate') {
        if (arg === 'today') {
          await logPeriodStart(user, todayISO);
          await updateOnboardingStep(user, 'cycle_length');
          await renderStep('cycle_length', user, chatId);
          return;
        }
        if (arg === 'yesterday') {
          const yest = formatISODate(addDays(parseISODate(todayISO), -1));
          await logPeriodStart(user, yest);
          await updateOnboardingStep(user, 'cycle_length');
          await renderStep('cycle_length', user, chatId);
          return;
        }
        if (arg === 'calendar') {
          const todayDate = parseISODate(todayISO);
          await api.editMessageText({
            chat_id: chatId,
            message_id: messageId,
            text: 'Pick a date:',
            parse_mode: 'HTML',
            reply_markup: calendarKeyboard(todayDate.getUTCFullYear(), todayDate.getUTCMonth() + 1, todayISO),
          });
          return;
        }
        if (arg === 'unknown') {
          await updateOnboardingStep(user, 'approx_date');
          await renderStep('approx_date', user, chatId);
          return;
        }
        if (arg === 'not_tracking') {
          await setUserCyclePrefs(user, { predictionsPaused: true });
          await updateOnboardingStep(user, 'done');
          await renderStep('done', user, chatId);
          return;
        }
      }

      // Calendar Navigation & Picking
      if (action === 'cal_nav') {
        const navYear = parseInt(parts[2], 10);
        const navMonth = parseInt(parts[3], 10);
        await api.editMessageText({
          chat_id: chatId,
          message_id: messageId,
          text: 'Pick a date:',
          parse_mode: 'HTML',
          reply_markup: calendarKeyboard(navYear, navMonth, todayISO),
        });
        return;
      }

      if (action === 'cal' && arg === 'noop') {
        return;
      }

      if (action === 'pdate_pick') {
        const chosenISO = arg;
        if (chosenISO > todayISO) {
          await api.editMessageText({
            chat_id: chatId,
            message_id: messageId,
            text: MESSAGES.onboarding_future_date_error,
            parse_mode: 'HTML',
          });
          return;
        }
        await logPeriodStart(user, chosenISO);
        await updateOnboardingStep(user, 'cycle_length');
        await renderStep('cycle_length', user, chatId);
        return;
      }

      // Approximate Dates (Item 10)
      if (action === 'approx') {
        let daysAgo = 14;
        if (arg !== 'placeholder') {
          daysAgo = parseInt(arg, 10) || 14;
        }
        const approxDate = formatISODate(addDays(parseISODate(todayISO), -daysAgo));
        await setUserCyclePrefs(user, { isApproximatePeriod: true });
        await logPeriodStart(user, approxDate, { isApproximate: true });
        await updateOnboardingStep(user, 'cycle_length');
        await renderStep('cycle_length', user, chatId);
        return;
      }

      // Usual Cycle Length (Item 9)
      if (action === 'clen') {
        if (arg === 'other') {
          await updateOnboardingStep(user, 'cycle_length_other');
          await renderStep('cycle_length_other', user, chatId);
          return;
        }
        if (arg === 'irregular') {
          // When irregular, we do NOT set typicalCycleLength to an assumed number
          await setUserCyclePrefs(user, { typicalCycleLength: null });
          await updateOnboardingStep(user, 'reminders');
          await renderStep('reminders', user, chatId);
          return;
        }
        let len = 28;
        if (arg !== 'placeholder') {
          len = parseInt(arg, 10) || 28;
        }
        await setUserCyclePrefs(user, { typicalCycleLength: len });
        await updateOnboardingStep(user, 'reminders');
        await renderStep('reminders', user, chatId);
        return;
      }

      // Reminders Selection
      if (action === 'remind') {
        const enabled = arg === 'yes';
        await setUserCyclePrefs(user, { remindersOn: enabled });
        await updateOnboardingStep(user, 'done');
        await renderStep('done', user, chatId);
        return;
      }

      return;
    }

    // ----------------------------------------------------
    // 6. Direct Period Quick Logging Callbacks (Consent Guarded)
    // ----------------------------------------------------
    if (data.startsWith('pstart_') || data.startsWith('pend_')) {
      if (!user.consentAt) {
        await api.sendMessage({
          chat_id: chatId,
          text: 'Please start with /start to review privacy and provide consent before logging period data.',
          parse_mode: 'HTML',
        });
        return;
      }
    }

    if (data.startsWith('pstart_')) {
      const dateISO = data.slice(7);
      if (dateISO === 'custom') {
        const today = getUserToday(user);
        await api.editMessageText({
          chat_id: chatId,
          message_id: messageId,
          text: 'Select from recent dates:',
          parse_mode: 'HTML',
          reply_markup: recentDatesKeyboard('pstart', today),
        });
        return;
      }

      try {
        const { period, promptGap, gapDays, alreadyLogged } = await logPeriodStart(user, dateISO);
        let replyText = alreadyLogged
          ? `ℹ️ Period start was already logged for <b>${formatDisplayDate(parseISODate(period.startDate))}</b>.`
          : `✅ Period start logged for <b>${formatDisplayDate(parseISODate(period.startDate))}</b>.`;

        if (promptGap) {
          replyText += `\n\nℹ️ <i>Notice: short gap of ${gapDays} day(s) since previous period. Gaps under 3 days are typically treated as one continuous cycle.</i>`;
        }
        await api.editMessageText({
          chat_id: chatId,
          message_id: messageId,
          text: replyText,
          parse_mode: 'HTML',
        });
      } catch (err) {
        await api.editMessageText({
          chat_id: chatId,
          message_id: messageId,
          text: `⚠️ ${escapeHtml(err.userMessage || 'Could not log period start.')}`,
          parse_mode: 'HTML',
        });
      }
      return;
    }

    if (data.startsWith('pend_')) {
      const dateISO = data.slice(5);
      if (dateISO === 'custom') {
        const today = getUserToday(user);
        await api.editMessageText({
          chat_id: chatId,
          message_id: messageId,
          text: 'Select from recent dates:',
          parse_mode: 'HTML',
          reply_markup: recentDatesKeyboard('pend', today),
        });
        return;
      }

      try {
        const { period, warning } = await logPeriodEnd(user, dateISO);
        let replyText = `✅ Period end logged for <b>${formatDisplayDate(parseISODate(period.endDate))}</b>.`;
        if (warning) {
          replyText += `\n\nℹ️ <i>${escapeHtml(warning)}</i>`;
        }
        await api.editMessageText({
          chat_id: chatId,
          message_id: messageId,
          text: replyText,
          parse_mode: 'HTML',
        });
      } catch (err) {
        await api.editMessageText({
          chat_id: chatId,
          message_id: messageId,
          text: `⚠️ ${escapeHtml(err.userMessage || 'Could not log period end.')}`,
          parse_mode: 'HTML',
        });
      }
      return;
    }
  } catch (err) {
    console.error(formatSafeErrorLog('callback_query', err));
    try {
      await api.sendMessage({
        chat_id: chatId,
        text: formatGenericError(err),
        parse_mode: 'HTML',
      });
    } catch {
      // ignore secondary failure
    }
  }
}

function formatDailyLogCard(logDate, log) {
  const dStr = formatDisplayDate(logDate);
  const flowStr = log?.flow ? escapeHtml(log.flow) : '<i>Not logged</i>';
  const symStr = Array.isArray(log?.symptoms) && log.symptoms.length > 0
    ? escapeHtml(log.symptoms.join(', '))
    : '<i>None</i>';
  const moodStr = log?.mood ? escapeHtml(log.mood) : '<i>Not logged</i>';
  const noteStr = log?.note ? `\n\n<b>Note:</b> ${escapeHtml(log.note)}` : '';

  return (
    `📝 <b>Daily Log · ${dStr}</b>\n\n` +
    `• <b>Flow:</b> ${flowStr}\n` +
    `• <b>Symptoms:</b> ${symStr}\n` +
    `• <b>Mood:</b> ${moodStr}` +
    noteStr
  );
}

export async function renderStatusCard(user, chatId, messageId = null) {
  const periodsList = await getUserPeriods(user.id);
  if (periodsList.length === 0) {
    const text = 'No periods logged yet. Use /period_start to record your first period.';
    if (messageId) {
      await api.editMessageText({ chat_id: chatId, message_id: messageId, text, parse_mode: 'HTML' });
    } else {
      await api.sendMessage({ chat_id: chatId, text, parse_mode: 'HTML' });
    }
    return;
  }

  if (user.isPregnant) {
    const text = '🤰 <b>Pregnancy mode is active.</b> Cycle predictions are paused.\nSend /settings to change.';
    if (messageId) {
      await api.editMessageText({ chat_id: chatId, message_id: messageId, text, parse_mode: 'HTML' });
    } else {
      await api.sendMessage({ chat_id: chatId, text, parse_mode: 'HTML' });
    }
    return;
  }

  if (user.predictionsPaused) {
    const text = '⏸ <b>Cycle predictions are paused.</b>\nUse /resume_predictions to resume.';
    if (messageId) {
      await api.editMessageText({ chat_id: chatId, message_id: messageId, text, parse_mode: 'HTML' });
    } else {
      await api.sendMessage({ chat_id: chatId, text, parse_mode: 'HTML' });
    }
    return;
  }

  const todayStr = getUserToday(user);
  const today = parseISODate(todayStr);
  const pred = predictCycle(periodsList, {
    today,
    isTeen: user.isTeen,
    userTypicalLength: user.typicalCycleLength,
    isApproximate: user.isApproximatePeriod,
  });

  const lastPeriod = periodsList[periodsList.length - 1];
  const cycleDay = getCycleDay(lastPeriod.startDate, today);
  const phase = getCyclePhase(cycleDay, pred, today, lastPeriod.endDate);

  const banners = getCatchUpBanners(user, pred, todayStr);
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

  if (messageId) {
    await api.editMessageText({
      chat_id: chatId,
      message_id: messageId,
      text: statusMsg,
      parse_mode: 'HTML',
    });
  } else {
    await api.sendMessage({
      chat_id: chatId,
      text: statusMsg,
      parse_mode: 'HTML',
    });
  }
}
