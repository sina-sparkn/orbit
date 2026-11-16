// tgcloud/handlers/callback_query.js — Handles all inline button interactions.

import { api } from 'sdk';
import { db, eq } from 'sdk/db';
import { users } from '../schema.js';
import {
  getOrCreateUser,
  getUserToday,
  grantConsent,
  updateTimezone,
  logPeriodStart,
  logPeriodEnd,
  deletePeriod,
  getPeriodById,
  updatePeriod,
  addHistoricalPeriod,
  getUserActivePeriod,
  getDailyLog,
  upsertDailyLog,
  deleteUserData,
  updateOnboardingStep,
  setUserCyclePrefs,
  setUserMode,
  getUserPeriods,
  isUpdateProcessed,
  recordProcessedUpdate,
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
  quickDateKeyboard,
} from '../lib/keyboards.js';
import {
  formatHomeCard,
  formatDailyLogCard,
  formatHistoryCard,
  formatPeriodDetailCard,
  formatPeriodDeleteConfirmCard,
  formatStatusCard,
  formatModesCard,
  formatContraceptionSelectCard,
  formatPregnancySetupCard,
  formatPushConsentCard,
  painKeyboard,
  mucusKeyboard,
  wizardDurationKeyboard,
  homeKeyboard,
} from '../lib/ui.js';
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
import { syncSchedule, cancelSchedule } from '../lib/relay.js';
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

    const updateId = ctx?.update?.update_id;
    if (updateId && (await isUpdateProcessed(updateId))) {
      await api.answerCallbackQuery({ callback_query_id: callbackQuery.id });
      return;
    }

    await api.answerCallbackQuery({ callback_query_id: callbackQuery.id });
    const user = await getOrCreateUser(tgId);
    if (updateId) {
      await recordProcessedUpdate(updateId, user.id);
    }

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
    // Phase 3: Proactive Scheduled Reminders & Actions (rm:*)
    // ----------------------------------------------------
    if (data === 'rm:toggle_push') {
      if (!user.pushConsentAt) {
        const card = formatPushConsentCard();
        await api.sendMessage({
          chat_id: chatId,
          text: card.text,
          parse_mode: 'HTML',
          reply_markup: card.reply_markup,
        });
        return;
      }
      const nextVal = !user.pushOn;
      await db.update(users).set({ pushOn: nextVal }).where(eq(users.id, user.id)).run();
      user.pushOn = nextVal;
      if (nextVal) {
        const periodsList = await getUserPeriods(user.id);
        const prediction = predictCycle(periodsList, user);
        await syncSchedule(user, prediction);
      } else {
        await cancelSchedule(user.tgId);
      }
      await api.editMessageReplyMarkup({
        chat_id: chatId,
        message_id: messageId,
        reply_markup: settingsKeyboard(user),
      });
      return;
    }

    if (data === 'rm:toggle_discreet') {
      const nextVal = !user.discreet;
      await db.update(users).set({ discreet: nextVal }).where(eq(users.id, user.id)).run();
      user.discreet = nextVal;
      if (user.pushOn) {
        const periodsList = await getUserPeriods(user.id);
        const prediction = predictCycle(periodsList, user);
        await syncSchedule(user, prediction);
      }
      await api.editMessageReplyMarkup({
        chat_id: chatId,
        message_id: messageId,
        reply_markup: settingsKeyboard(user),
      });
      return;
    }

    if (data === 'rm:consent_push') {
      const nowIso = new Date().toISOString();
      await db
        .update(users)
        .set({
          pushOn: true,
          pushConsentAt: nowIso,
          pushConsentVersion: '1.0',
        })
        .where(eq(users.id, user.id))
        .run();
      user.pushOn = true;
      user.pushConsentAt = nowIso;
      user.pushConsentVersion = '1.0';

      const periodsList = await getUserPeriods(user.id);
      const prediction = predictCycle(periodsList, user);
      await syncSchedule(user, prediction);

      await api.sendMessage({
        chat_id: chatId,
        text: '✅ <b>Proactive reminders enabled.</b> Orbit will send gentle notifications at your scheduled time. You can adjust timing or switch to Discreet mode in Settings.',
        parse_mode: 'HTML',
        reply_markup: settingsKeyboard(user),
      });
      return;
    }

    if (data === 'rm:decline_push') {
      await api.sendMessage({
        chat_id: chatId,
        text: 'Proactive reminders remain disabled. You can check your cycle anytime with /start or /status.',
        reply_markup: settingsKeyboard(user),
      });
      return;
    }

    if (data === 'rm:open') {
      const today = getUserToday(user);
      const periodsList = await getUserPeriods(user.id);
      const dailyLog = await getDailyLog(user.id, today);
      const homeCard = formatHomeCard(user, periodsList, dailyLog, today);
      await api.sendMessage({
        chat_id: chatId,
        text: homeCard.text,
        parse_mode: 'HTML',
        reply_markup: homeCard.reply_markup,
      });
      return;
    }

    if (data === 'rm:started_today') {
      const today = getUserToday(user);
      try {
        await logPeriodStart(user, today);
      } catch {
        // Period might already be active or logged
      }
      const periodsList = await getUserPeriods(user.id);
      const dailyLog = await getDailyLog(user.id, today);
      const homeCard = formatHomeCard(user, periodsList, dailyLog, today);
      await api.sendMessage({
        chat_id: chatId,
        text: `🩸 <b>Period start recorded for today (${today}).</b>\n\n` + homeCard.text,
        parse_mode: 'HTML',
        reply_markup: homeCard.reply_markup,
      });
      return;
    }

    if (data === 'rm:snooze_1h') {
      const snoozeKind =
        user.mode === 'contraception' && user.contraceptionType === 'pill' ? 'pill' : 'daily_log';
      const periodsList = await getUserPeriods(user.id);
      const prediction = predictCycle(periodsList, user);
      await syncSchedule(user, prediction, new Date(), { snoozeKind });
      await api.sendMessage({
        chat_id: chatId,
        text: '⏰ Snoozed for 1 hour. Orbit will send a reminder then.',
      });
      return;
    }

    if (data === 'rm:mute') {
      await db.update(users).set({ pushOn: false }).where(eq(users.id, user.id)).run();
      user.pushOn = false;
      await cancelSchedule(user.tgId);
      await api.sendMessage({
        chat_id: chatId,
        text: '🔕 Proactive reminders paused. You can turn them back on in Settings anytime.',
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

    if (data.startsWith('log_back:') || data.startsWith('log_open:')) {
      const logDate = data.slice(data.indexOf(':') + 1);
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

    if (data.startsWith('log_pain:')) {
      const logDate = data.slice(9);
      await api.editMessageText({
        chat_id: chatId,
        message_id: messageId,
        text: `⚡ <b>Log Pain Level</b> (${formatDisplayDate(logDate)})\n\nSelect your pain level:`,
        parse_mode: 'HTML',
        reply_markup: painKeyboard(logDate),
      });
      return;
    }

    if (data.startsWith('logpain_')) {
      const parts = data.slice(8).split('_');
      const logDate = parts[0];
      const painVal = parseInt(parts[1], 10);
      await upsertDailyLog(user, logDate, { painLevel: painVal });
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

    if (data.startsWith('log_mucus:')) {
      const logDate = data.slice(10);
      await api.editMessageText({
        chat_id: chatId,
        message_id: messageId,
        text: `💧 <b>Log Cervical Fluid</b> (${formatDisplayDate(logDate)})\n\nSelect consistency:`,
        parse_mode: 'HTML',
        reply_markup: mucusKeyboard(logDate),
      });
      return;
    }

    if (data.startsWith('logmucus_')) {
      const parts = data.slice(9).split('_');
      const logDate = parts[0];
      const mucusVal = parts.slice(1).join('_');
      await upsertDailyLog(user, logDate, { cervicalMucus: mucusVal });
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

    if (data.startsWith('log_note_prompt:')) {
      const logDate = data.slice(16);
      await updateOnboardingStep(user, `awaiting_note:${logDate}`);
      await api.editMessageText({
        chat_id: chatId,
        message_id: messageId,
        text: `✍️ <b>Add a daily note for ${formatDisplayDate(logDate)}</b>\n\nPlease type your note as a regular message in chat:`,
        parse_mode: 'HTML',
        reply_markup: {
          inline_keyboard: [[{ text: 'Cancel', callback_data: `log_open:${logDate}` }]],
        },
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
    // 4. Main Menu Buttons & Status
    // ----------------------------------------------------
    if (data === 'menu:home') {
      const todayStr = getUserToday(user);
      const periodsList = await getUserPeriods(user.id);
      const todayLog = await getDailyLog(user.id, todayStr);
      const card = formatHomeCard(user, periodsList, todayLog, todayStr);
      await api.editMessageText({
        chat_id: chatId,
        message_id: messageId,
        text: card.text,
        parse_mode: 'HTML',
        reply_markup: card.reply_markup,
      });
      return;
    }

    if (data === 'menu:log_today') {
      const todayStr = getUserToday(user);
      const todayLog = await getDailyLog(user.id, todayStr);
      await api.editMessageText({
        chat_id: chatId,
        message_id: messageId,
        text: formatDailyLogCard(todayStr, todayLog),
        parse_mode: 'HTML',
        reply_markup: dailyLogMenuKeyboard(todayStr, todayLog),
      });
      return;
    }

    if (data === 'menu:log_period' || data === 'menu:period_start') {
      const today = getUserToday(user);
      await api.editMessageText({
        chat_id: chatId,
        message_id: messageId,
        text: 'When did your period start?',
        parse_mode: 'HTML',
        reply_markup: quickDateKeyboard('pstart', today),
      });
      return;
    }

    if (data === 'menu:period_end') {
      const today = getUserToday(user);
      await api.editMessageText({
        chat_id: chatId,
        message_id: messageId,
        text: 'When did your period end?',
        parse_mode: 'HTML',
        reply_markup: quickDateKeyboard('pend', today),
      });
      return;
    }

    if (data === 'menu:history') {
      const periodsList = await getUserPeriods(user.id);
      const todayStr = getUserToday(user);
      const card = formatHistoryCard(periodsList, todayStr, 0);
      await api.editMessageText({
        chat_id: chatId,
        message_id: messageId,
        text: card.text,
        parse_mode: 'HTML',
        reply_markup: card.reply_markup,
      });
      return;
    }

    if (data === 'menu:status') {
      const periodsList = await getUserPeriods(user.id);
      const todayStr = getUserToday(user);
      const statusText = formatStatusCard(user, periodsList, todayStr);
      await api.editMessageText({
        chat_id: chatId,
        message_id: messageId,
        text: statusText,
        parse_mode: 'HTML',
      });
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

    if (data === 'menu:modes') {
      const card = formatModesCard(user);
      await api.editMessageText({
        chat_id: chatId,
        message_id: messageId,
        text: card.text,
        parse_mode: 'HTML',
        reply_markup: card.reply_markup,
      });
      return;
    }

    if (data.startsWith('mode:set:')) {
      const targetMode = data.slice(9);
      if (targetMode === 'contraception') {
        const card = formatContraceptionSelectCard(user);
        await api.editMessageText({
          chat_id: chatId,
          message_id: messageId,
          text: card.text,
          parse_mode: 'HTML',
          reply_markup: card.reply_markup,
        });
        return;
      }
      if (targetMode === 'pregnancy') {
        const periodsList = await getUserPeriods(user.id);
        const card = formatPregnancySetupCard(user, periodsList.length > 0);
        await api.editMessageText({
          chat_id: chatId,
          message_id: messageId,
          text: card.text,
          parse_mode: 'HTML',
          reply_markup: card.reply_markup,
        });
        return;
      }
      await setUserMode(user, targetMode);
      const periodsList = await getUserPeriods(user.id);
      const todayStr = getUserToday(user);
      const todayLog = await getDailyLog(user.id, todayStr);
      const card = formatHomeCard(user, periodsList, todayLog, todayStr);
      await api.editMessageText({
        chat_id: chatId,
        message_id: messageId,
        text: `✅ <b>Tracking mode updated.</b>\n\n${card.text}`,
        parse_mode: 'HTML',
        reply_markup: card.reply_markup,
      });
      return;
    }

    if (data.startsWith('mode:contra:')) {
      const contraType = data.slice(12);
      await setUserMode(user, 'contraception', { contraceptionType: contraType });
      const periodsList = await getUserPeriods(user.id);
      const todayStr = getUserToday(user);
      const todayLog = await getDailyLog(user.id, todayStr);
      const card = formatHomeCard(user, periodsList, todayLog, todayStr);
      await api.editMessageText({
        chat_id: chatId,
        message_id: messageId,
        text: `✅ <b>Contraception method saved.</b>\n\n${card.text}`,
        parse_mode: 'HTML',
        reply_markup: card.reply_markup,
      });
      return;
    }

    if (data === 'mode:preg_lmp') {
      const periodsList = await getUserPeriods(user.id);
      let dueDate = null;
      if (periodsList.length > 0) {
        const lastPeriod = periodsList[periodsList.length - 1];
        dueDate = formatISODate(addDays(parseISODate(lastPeriod.startDate), 280));
      }
      await setUserMode(user, 'pregnancy', { pregnancyDueDate: dueDate });
      const todayStr = getUserToday(user);
      const todayLog = await getDailyLog(user.id, todayStr);
      const card = formatHomeCard(user, periodsList, todayLog, todayStr);
      await api.editMessageText({
        chat_id: chatId,
        message_id: messageId,
        text: `🤰 <b>Pregnancy mode active!</b> Due date calculated from your last period.\n\n${card.text}`,
        parse_mode: 'HTML',
        reply_markup: card.reply_markup,
      });
      return;
    }

    if (data === 'mode:preg_prompt') {
      await updateOnboardingStep(user, 'awaiting_due_date');
      await api.editMessageText({
        chat_id: chatId,
        message_id: messageId,
        text:
          '🤰 <b>Enter Estimated Due Date</b>\n\n' +
          'Please type your clinician-estimated due date in YYYY-MM-DD format (e.g. 2027-04-15):',
        parse_mode: 'HTML',
        reply_markup: {
          inline_keyboard: [[{ text: 'Cancel', callback_data: 'menu:modes' }]],
        },
      });
      return;
    }

    if (data === 'quick_log:confirm') {
      if (user.onboardingStep && user.onboardingStep.startsWith('quick:')) {
        try {
          const payload = JSON.parse(user.onboardingStep.slice(6));
          if (payload.periodAction === 'start') {
            await logPeriodStart(user, payload.date);
          } else if (payload.periodAction === 'end') {
            await logPeriodEnd(user, payload.date);
          }
          if (payload.dailyLog) {
            await upsertDailyLog(user, payload.date, payload.dailyLog);
          }
        } catch {
          // ignore parse error
        }
        await updateOnboardingStep(user, 'done');
      }
      const periodsList = await getUserPeriods(user.id);
      const todayStr = getUserToday(user);
      const todayLog = await getDailyLog(user.id, todayStr);
      const card = formatHomeCard(user, periodsList, todayLog, todayStr);
      await api.editMessageText({
        chat_id: chatId,
        message_id: messageId,
        text: `✅ <b>Entry confirmed and saved!</b>\n\n${card.text}`,
        parse_mode: 'HTML',
        reply_markup: card.reply_markup,
      });
      return;
    }

    if (data === 'quick_log:cancel') {
      await updateOnboardingStep(user, 'done');
      await api.editMessageText({
        chat_id: chatId,
        message_id: messageId,
        text: '❌ <b>Cancelled.</b> No health entries were recorded.',
        parse_mode: 'HTML',
        reply_markup: {
          inline_keyboard: [[{ text: '🏠 Home Dashboard', callback_data: 'menu:home' }]],
        },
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

    // ----------------------------------------------------
    // 7. History Calendar, Wizard & Period Edit/Delete
    // ----------------------------------------------------
    if (data.startsWith('hist:page:')) {
      const page = parseInt(data.slice(10), 10) || 0;
      const periods = await getUserPeriods(user.id);
      const todayStr = getUserToday(user);
      const card = formatHistoryCard(periods, todayStr, page);
      await api.editMessageText({
        chat_id: chatId,
        message_id: messageId,
        text: card.text,
        parse_mode: 'HTML',
        reply_markup: card.reply_markup,
      });
      return;
    }

    if (data.startsWith('hist:view:')) {
      const periodId = parseInt(data.slice(10), 10);
      const period = await getPeriodById(user.id, periodId);
      if (!period) {
        await api.answerCallbackQuery({ callback_query_id: callbackQuery.id, text: 'Period entry not found.' });
        return;
      }
      const card = formatPeriodDetailCard(period);
      await api.editMessageText({
        chat_id: chatId,
        message_id: messageId,
        text: card.text,
        parse_mode: 'HTML',
        reply_markup: card.reply_markup,
      });
      return;
    }

    if (data.startsWith('hist:toggle_approx:')) {
      const periodId = parseInt(data.slice(19), 10);
      const period = await getPeriodById(user.id, periodId);
      if (period) {
        const updated = await updatePeriod(user.id, periodId, { isApproximate: !period.isApproximate });
        const card = formatPeriodDetailCard(updated);
        await api.editMessageText({
          chat_id: chatId,
          message_id: messageId,
          text: card.text,
          parse_mode: 'HTML',
          reply_markup: card.reply_markup,
        });
      }
      return;
    }

    if (data.startsWith('hist:del_confirm:')) {
      const periodId = parseInt(data.slice(16), 10);
      const period = await getPeriodById(user.id, periodId);
      if (period) {
        const card = formatPeriodDeleteConfirmCard(period);
        await api.editMessageText({
          chat_id: chatId,
          message_id: messageId,
          text: card.text,
          parse_mode: 'HTML',
          reply_markup: card.reply_markup,
        });
      }
      return;
    }

    if (data.startsWith('hist:del_do:')) {
      const periodId = parseInt(data.slice(12), 10);
      await deletePeriod(user.id, periodId);
      await api.answerCallbackQuery({
        callback_query_id: callbackQuery.id,
        text: '✅ Period deleted.',
      });
      const periods = await getUserPeriods(user.id);
      const todayStr = getUserToday(user);
      const card = formatHistoryCard(periods, todayStr, 0);
      await api.editMessageText({
        chat_id: chatId,
        message_id: messageId,
        text: card.text,
        parse_mode: 'HTML',
        reply_markup: card.reply_markup,
      });
      return;
    }

    if (data === 'hist:add_wizard') {
      const today = getUserToday(user);
      await api.editMessageText({
        chat_id: chatId,
        message_id: messageId,
        text: `➕ <b>Add Past Period Wizard</b>\n\nWhen did this past period start?`,
        parse_mode: 'HTML',
        reply_markup: quickDateKeyboard('hist_wiz_start', today),
      });
      return;
    }

    if (data.startsWith('hist_wiz_start_')) {
      let sDate = data.slice(15);
      if (sDate === 'custom') {
        const today = getUserToday(user);
        await api.editMessageText({
          chat_id: chatId,
          message_id: messageId,
          text: 'Select recent start date:',
          parse_mode: 'HTML',
          reply_markup: recentDatesKeyboard('hist_wiz_start', today),
        });
        return;
      }
      await api.editMessageText({
        chat_id: chatId,
        message_id: messageId,
        text: `➕ <b>Add Past Period Wizard</b>\n\nStart date: <b>${formatDisplayDate(sDate)}</b>\n\nHow many days did bleeding last?`,
        parse_mode: 'HTML',
        reply_markup: wizardDurationKeyboard(sDate, user.typicalCycleLength || 5),
      });
      return;
    }

    if (data.startsWith('hist:wiz_end:')) {
      const parts = data.slice(13).split(':');
      const sDate = parts[0];
      const endChoice = parts[1];
      const isApprox = endChoice === 'approx';
      const eDate = isApprox ? null : endChoice;

      try {
        await addHistoricalPeriod(user.id, sDate, eDate, isApprox, 'history_wizard');
        await api.answerCallbackQuery({
          callback_query_id: callbackQuery.id,
          text: '✅ Past period added!',
        });
      } catch (err) {
        await api.answerCallbackQuery({
          callback_query_id: callbackQuery.id,
          text: `⚠️ ${err.userMessage || 'Could not add period.'}`,
        });
      }

      const periods = await getUserPeriods(user.id);
      const todayStr = getUserToday(user);
      const card = formatHistoryCard(periods, todayStr, 0);
      await api.editMessageText({
        chat_id: chatId,
        message_id: messageId,
        text: card.text,
        parse_mode: 'HTML',
        reply_markup: card.reply_markup,
      });
      return;
    }

    if (data.startsWith('hist:edit_start:')) {
      const periodId = data.slice(16);
      const today = getUserToday(user);
      await api.editMessageText({
        chat_id: chatId,
        message_id: messageId,
        text: `✏️ <b>Change Period Start Date</b>\nSelect new start date:`,
        parse_mode: 'HTML',
        reply_markup: quickDateKeyboard(`hist_edit_s_${periodId}`, today),
      });
      return;
    }

    if (data.startsWith('hist_edit_s_')) {
      const rest = data.slice(12);
      const underIdx = rest.indexOf('_');
      const periodId = parseInt(rest.slice(0, underIdx), 10);
      let dateISO = rest.slice(underIdx + 1);
      if (dateISO === 'custom') {
        const today = getUserToday(user);
        await api.editMessageText({
          chat_id: chatId,
          message_id: messageId,
          text: 'Select from recent dates:',
          parse_mode: 'HTML',
          reply_markup: recentDatesKeyboard(`hist_edit_s_${periodId}`, today),
        });
        return;
      }

      try {
        const updated = await updatePeriod(user.id, periodId, { startDate: dateISO });
        const card = formatPeriodDetailCard(updated);
        await api.editMessageText({
          chat_id: chatId,
          message_id: messageId,
          text: `✅ Start date updated.\n\n${card.text}`,
          parse_mode: 'HTML',
          reply_markup: card.reply_markup,
        });
      } catch (err) {
        await api.answerCallbackQuery({
          callback_query_id: callbackQuery.id,
          text: `⚠️ ${err.userMessage || 'Invalid date'}`,
        });
      }
      return;
    }

    if (data.startsWith('hist:edit_end:')) {
      const periodId = data.slice(14);
      const today = getUserToday(user);
      await api.editMessageText({
        chat_id: chatId,
        message_id: messageId,
        text: `✏️ <b>Change Period End Date</b>\nSelect new end date:`,
        parse_mode: 'HTML',
        reply_markup: quickDateKeyboard(`hist_edit_e_${periodId}`, today),
      });
      return;
    }

    if (data.startsWith('hist_edit_e_')) {
      const rest = data.slice(12);
      const underIdx = rest.indexOf('_');
      const periodId = parseInt(rest.slice(0, underIdx), 10);
      let dateISO = rest.slice(underIdx + 1);
      if (dateISO === 'custom') {
        const today = getUserToday(user);
        await api.editMessageText({
          chat_id: chatId,
          message_id: messageId,
          text: 'Select from recent dates:',
          parse_mode: 'HTML',
          reply_markup: recentDatesKeyboard(`hist_edit_e_${periodId}`, today),
        });
        return;
      }

      try {
        const updated = await updatePeriod(user.id, periodId, { endDate: dateISO });
        const card = formatPeriodDetailCard(updated);
        await api.editMessageText({
          chat_id: chatId,
          message_id: messageId,
          text: `✅ End date updated.\n\n${card.text}`,
          parse_mode: 'HTML',
          reply_markup: card.reply_markup,
        });
      } catch (err) {
        await api.answerCallbackQuery({
          callback_query_id: callbackQuery.id,
          text: `⚠️ ${err.userMessage || 'Invalid date'}`,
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

