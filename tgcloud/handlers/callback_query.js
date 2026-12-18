// tgcloud/handlers/callback_query.js — Bilingual (en/fa) callback router with in-place editing & toasts.

import { api, InputFile } from 'sdk';
import { db, eq } from 'sdk/db';
import { users } from '../schema.js';
import {
  getOrCreateUser,
  getUserToday,
  grantConsent,
  updateTimezone,
  logPeriodStart,
  logPeriodEnd,
  resolvePeriodGap,
  deletePeriod,
  getPeriodById,
  updatePeriod,
  addHistoricalPeriod,
  getDailyLog,
  upsertDailyLog,
  deleteUserData,
  exportUserData,
  updateOnboardingStep,
  setUserCyclePrefs,
  setUserMode,
  getUserPeriods,
  getUserDailyLogs,
  getOwnedPartnerShare,
  createOrRotatePartnerShare,
  revokePartnerShare,
  getPartnerViewedCycle,
  unlinkPartnerView,
  isUpdateProcessed,
  recordProcessedUpdate,
  markUserInactive,
  drainPendingRelayCancellations,
  setFsm,
  clearFsm,
  getFsm,
  predictCycleForUser,
} from '../lib/services.js';
import { getEncryptionStatus } from '../lib/crypto.js';
import {
  settingsKeyboard,
  flowKeyboard,
  symptomsKeyboard,
  moodKeyboard,
  pmsKeyboard,
  energyKeyboard,
  skinKeyboard,
  sexActivityKeyboard,
  partnerCodePromptKeyboard,
  calendarKeyboard,
  bbtInputKeyboard,
  tempDisturbanceKeyboard,
  lhResultKeyboard,
  cycleLengthKeyboard,
  citySelectionKeyboard,
  confirmationKeyboard,
  recentDatesKeyboard,
  quickDateKeyboard,
  cancelPromptKeyboard,
  homeBackRow,
  inlineBtn,
  backBtn,
  feelKeyboard,
} from '../lib/keyboards.js';
import {
  safeEditOrSend,
  safeShowScreen,
  safeEditReplyMarkup,
  safeSendMessage,
  safeDelete,
  sendHome,
  sendMenuBar,
  sendCycleStatusScreen,
  formatDailyLogCard,
  formatHistoryCard,
  formatPeriodDetailCard,
  formatPeriodDeleteConfirmCard,
  formatStatusView,
  formatStatsCard,
  formatFeelPickerCard,
  formatFeelConfirmationCard,
  formatForecastCard,
  formatPhaseInfoCard,
  formatGuideCard,
  formatPrivacyHubCard,
  formatModesCard,
  formatContraceptionSelectCard,
  formatPregnancySetupCard,
  formatPostpartumSetupCard,
  formatGapQuestionCard,
  formatPushConsentCard,
  formatPartnerShareManageCard,
  formatPartnerViewerCard,
  painKeyboard,
  mucusKeyboard,
  wizardDurationKeyboard,
} from '../lib/ui.js';
import { renderStep } from '../lib/onboarding.js';
import {
  t,
  escapeHtml,
  formatLocalizedDate,
  formatFlowLabel,
  formatMoodLabel,
  formatSymptomLabel,
  formatEnergyLabel,
  formatSkinLabel,
  formatSexLabel,
  formatTempDisturbanceLabel,
  formatLhLabel,
  formatBbtDisplay,
  toPersianDigits,
  mergeFeelMaskIntoSymptoms,
} from '../lib/i18n.js';
import { parseISODate, addDays, formatISODate } from '../lib/cycle.js';
import { getTimezoneForHour } from '../lib/timezone.js';
import { syncSchedule, cancelSchedule } from '../lib/relay.js';
import { formatSafeErrorLog, formatGenericError, getLocalizedDomainError, isBotBlockedError } from '../lib/errors.js';
import { canRouteCallback } from '../lib/callback_router.js';
import { TRACKING_MODES, isHormonalContraceptionMethod } from '../lib/modes.js';
import { SECTION_DIVIDER } from '../lib/message_format.js';

async function answerCb(id, text = undefined, showAlert = false) {
  await api.answerCallbackQuery({ callback_query_id: id, text, show_alert: showAlert });
}

export default async function (callbackQuery, ctx) {
  if (!callbackQuery || !callbackQuery.message) return;

  const data = callbackQuery.data || '';
  const chatId = callbackQuery.message.chat.id;
  const messageId = callbackQuery.message.message_id;
  const tgId = callbackQuery.from?.id || chatId;
  let lang = 'fa';
  let user = null;

  try {
    // 1. Only operate in private chats
    if (callbackQuery.message.chat.type && callbackQuery.message.chat.type !== 'private') {
      await answerCb(callbackQuery.id, '🔒 اوربیت فقط در گفتگوی خصوصی یک‌به‌یک کار می‌کند.');
      return;
    }

    if (!canRouteCallback(data)) {
      await answerCb(callbackQuery.id, '⚠️ این دکمه دیگر فعال نیست.');
      return;
    }

    const updateId = ctx?.update?.update_id;
    if (updateId && (await isUpdateProcessed(updateId))) {
      await answerCb(callbackQuery.id);
      return;
    }

    user = await getOrCreateUser(tgId);
    if (updateId) {
      await recordProcessedUpdate(updateId, user.id);
    }

    // Best-effort non-blocking drain of any pending remote relay cancellations
    drainPendingRelayCancellations({ maxItems: 3 }).catch(() => {});

    lang = user.lang === 'en' ? 'en' : 'fa';
    const isFa = lang === 'fa';
    const copy = t(lang);
    const showScreen = (text, replyMarkup = undefined) =>
      safeShowScreen(chatId, callbackQuery.message, text, replyMarkup);

    // Enforce explicit consent before any health data read, write, export, or mode mutation
    const isPreConsentAllowed =
      data.startsWith('ob:') ||
      data === 'deldata_yes' ||
      data === 'deldata_no' ||
      data === 'menu:delete_data' ||
      data === 'menu:privacy' ||
      data === 'menu:help' ||
      data.startsWith('help:') ||
      data === 'menu:home' ||
      data === 'home:back' ||
      data === 'prompt:cancel';

    if (!user.consentAt && !isPreConsentAllowed) {
      await answerCb(callbackQuery.id, isFa ? '⚠️ ابتدا با /start شروع کنید' : '⚠️ Please start with /start first', true);
      await safeSendMessage({
        chat_id: chatId,
        text: copy.needConsent,
        parse_mode: 'HTML',
      });
      return;
    }

    // ----------------------------------------------------
    // 1. Data Deletion Confirmation & Export
    // ----------------------------------------------------
    if (data === 'deldata_yes') {
      const delRes = await deleteUserData(user);
      await answerCb(callbackQuery.id, isFa ? '🗑 داده‌ها حذف شدند' : '🗑 Data deleted');
      await safeEditOrSend(
        chatId,
        messageId,
        delRes.completelyDeleted ? copy.deleteDone : copy.deleteDonePartialRelay,
      );
      return;
    }

    if (data === 'deldata_no') {
      await answerCb(callbackQuery.id, isFa ? '❌ لغو شد' : '❌ Cancelled');
      await safeEditOrSend(chatId, messageId, copy.deleteCancelled, {
        inline_keyboard: [homeBackRow(lang)],
      });
      return;
    }

    if (data === 'menu:delete_data') {
      await answerCb(callbackQuery.id);
      await safeEditOrSend(
        chatId,
        messageId,
        copy.deleteConfirm,
        confirmationKeyboard('deldata', lang),
      );
      return;
    }

    if (data === 'menu:export') {
      await answerCb(callbackQuery.id, isFa ? '📁 در حال آماده‌سازی فایل...' : '📁 Preparing export...');
      const exported = await exportUserData(user);
      const jsonStr = JSON.stringify(exported, null, 2);
      const bytes = new TextEncoder().encode(jsonStr);
      await api.sendDocument({
        chat_id: chatId,
        document: new InputFile(bytes, `orbit_export_${user.tgId}.json`, { type: 'application/json' }),
        caption: isFa
          ? '📁 فایل خروجی کامل داده‌های شما آماده است.'
          : '📁 Here is your complete personal health data export in JSON format.',
      });
      return;
    }

    // ----------------------------------------------------
    // 2. Settings Toggles & Language
    // ----------------------------------------------------
    if (data === 'set_tz') {
      await answerCb(callbackQuery.id);
      await showScreen(copy.timezoneSelectCity, citySelectionKeyboard(lang));
      return;
    }

    if (data === 'set:clen') {
      await answerCb(callbackQuery.id);
      await showScreen(copy.cycleLengthPrompt, cycleLengthKeyboard(lang, { backCallback: 'menu:settings' }));
      return;
    }

    if (data === 'set:lang') {
      const nextLang = lang === 'fa' ? 'en' : 'fa';
      await setUserCyclePrefs(user, { lang: nextLang });
      if (user.pushOn) {
        const periodsList = await getUserPeriods(user.id);
        await syncSchedule(user, predictCycleForUser(periodsList, user)).catch(() => {});
      }
      await answerCb(
        callbackQuery.id,
        nextLang === 'fa' ? 'زبان به فارسی تغییر یافت ✅' : 'Language set to English ✅',
      );
      await safeEditOrSend(
        chatId,
        messageId,
        t(nextLang).settingsMenu,
        settingsKeyboard(user),
      );
      const periodsList = await getUserPeriods(user.id);
      await sendMenuBar(chatId, user, periodsList);
      return;
    }

    if (data === 'toggle_reminders') {
      const nextVal = !user.remindersOn;
      await setUserCyclePrefs(user, { remindersOn: nextVal });
      await answerCb(
        callbackQuery.id,
        isFa
          ? (nextVal ? 'هشدار داخل ربات فعال شد 🔔' : 'هشدار داخل ربات خاموش شد 🔕')
          : (nextVal ? 'Heads-up enabled 🔔' : 'Heads-up paused 🔕'),
      );
      await safeEditReplyMarkup({
        chat_id: chatId,
        message_id: messageId,
        reply_markup: settingsKeyboard(user),
      });
      return;
    }

    if (data === 'toggle_fertile') {
      const nextVal = !user.fertileMsgsOn;
      await setUserCyclePrefs(user, { fertileMsgsOn: nextVal });
      await answerCb(
        callbackQuery.id,
        isFa
          ? (nextVal ? 'هشدار باروری فعال شد 🌸' : '⚪ هشدار باروری غیرفعال شد')
          : (nextVal ? 'Fertile alerts enabled 🌸' : '⚪ Fertile alerts disabled'),
      );
      await safeEditReplyMarkup({
        chat_id: chatId,
        message_id: messageId,
        reply_markup: settingsKeyboard(user),
      });
      return;
    }

    if (data === 'toggle_teen') {
      const nextVal = !user.isTeen;
      await setUserCyclePrefs(user, { isTeen: nextVal });
      await answerCb(
        callbackQuery.id,
        isFa
          ? (nextVal ? '👧 ریتم نوجوانی (۲۱–۴۵ روز)' : '👩 ریتم بزرگسال (۲۴–۳۸ روز)')
          : (nextVal ? '👧 Teen rhythm (21–45d)' : '👩 Adult rhythm (24–38d)'),
      );
      await safeEditReplyMarkup({
        chat_id: chatId,
        message_id: messageId,
        reply_markup: settingsKeyboard(user),
      });
      return;
    }

    if (data === 'toggle_pregnancy') {
      const nextVal = !user.isPregnant;
      const nextMode = nextVal ? 'pregnancy' : (user.mode === 'pregnancy' ? 'tracking' : user.mode);
      await setUserCyclePrefs(user, {
        isPregnant: nextVal,
        predictionsPaused: nextVal,
        mode: nextMode,
      });
      if (user.pushOn) {
        const periodsList = await getUserPeriods(user.id);
        await syncSchedule(user, predictCycleForUser(periodsList, user)).catch(() => {});
      }
      await answerCb(
        callbackQuery.id,
        isFa
          ? (nextVal ? 'حالت بارداری فعال شد 🤰' : '🌸 حالت بارداری غیرفعال شد')
          : (nextVal ? 'Pregnancy mode active 🤰' : '🌸 Pregnancy mode off'),
      );
      await safeEditReplyMarkup({
        chat_id: chatId,
        message_id: messageId,
        reply_markup: settingsKeyboard(user),
      });
      return;
    }

    if (data === 'toggle_breastfeeding') {
      const nextVal = !user.isBreastfeeding;
      await setUserCyclePrefs(user, { isBreastfeeding: nextVal });
      if (user.pushOn) {
        const periodsList = await getUserPeriods(user.id);
        await syncSchedule(user, predictCycleForUser(periodsList, user)).catch(() => {});
      }
      await answerCb(
        callbackQuery.id,
        isFa
          ? (nextVal ? '🤱 شیردهی فعال شد (تخمین تخمک‌گذاری خاموش)' : 'وضعیت شیردهی خاموش شد')
          : (nextVal ? '🤱 Breastfeeding ON (ovulation disabled)' : 'Breastfeeding OFF'),
      );
      await safeEditReplyMarkup({
        chat_id: chatId,
        message_id: messageId,
        reply_markup: settingsKeyboard(user),
      });
      return;
    }

    if (data === 'toggle_pcos') {
      const nextVal = !user.pcosDiagnosed;
      await setUserCyclePrefs(user, { pcosDiagnosed: nextVal });
      if (user.pushOn) {
        const periodsList = await getUserPeriods(user.id);
        await syncSchedule(user, predictCycleForUser(periodsList, user)).catch(() => {});
      }
      await answerCb(
        callbackQuery.id,
        isFa
          ? (nextVal ? '🩺 وضعیت PCOS فعال شد (بازه پهن‌تر)' : 'وضعیت PCOS خاموش شد')
          : (nextVal ? '🩺 PCOS profile ON (wider intervals)' : 'PCOS profile OFF'),
      );
      await safeEditReplyMarkup({
        chat_id: chatId,
        message_id: messageId,
        reply_markup: settingsKeyboard(user),
      });
      return;
    }

    // ----------------------------------------------------
    // 3. Proactive Scheduled Reminders & Actions (rm:*)
    // ----------------------------------------------------
    if (data === 'rm:toggle_push') {
      if (!user.pushConsentAt) {
        await answerCb(callbackQuery.id);
        const card = formatPushConsentCard(lang);
        await showScreen(card.text, card.reply_markup);
        return;
      }
      const nextVal = !user.pushOn;
      await db.update(users).set({ pushOn: nextVal }).where(eq(users.id, user.id)).run();
      user.pushOn = nextVal;
      if (nextVal) {
        const periodsList = await getUserPeriods(user.id);
        const prediction = predictCycleForUser(periodsList, user);
        await syncSchedule(user, prediction);
      } else {
        await cancelSchedule(user.tgId);
      }
      await answerCb(
        callbackQuery.id,
        isFa
          ? (nextVal ? 'اعلان خودکار روشن شد 🔔' : 'اعلان خودکار خاموش شد 🔕')
          : (nextVal ? 'Proactive Push ON 🔔' : 'Proactive Push OFF 🔕'),
      );
      await safeEditReplyMarkup({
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
        const prediction = predictCycleForUser(periodsList, user);
        await syncSchedule(user, prediction);
      }
      await answerCb(
        callbackQuery.id,
        isFa
          ? (nextVal ? 'حالت محرمانه 🔒' : 'حالت با جزئیات 🔓')
          : (nextVal ? 'Discreet mode 🔒' : 'Detailed mode 🔓'),
      );
      await safeEditReplyMarkup({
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
      const prediction = predictCycleForUser(periodsList, user);
      await syncSchedule(user, prediction);

      await answerCb(callbackQuery.id, isFa ? 'اعلان خودکار فعال شد ✅' : 'Proactive reminders enabled ✅');
      await safeEditOrSend(
        chatId,
        messageId,
        isFa
          ? '✅ <b>اعلان‌های خودکار فعال شدند</b>\nOrbit در زمان انتخابی پیام ملایمی ارسال می‌کند.\nاز دکمه‌های زیر می‌توانید حالت محرمانه را تنظیم کنید.'
          : '✅ <b>Proactive reminders enabled</b>\nOrbit will send gentle notifications at your scheduled time.\nYou can adjust Discreet mode below.',
        settingsKeyboard(user),
      );
      return;
    }

    if (data === 'rm:decline_push') {
      await answerCb(callbackQuery.id);
      await safeEditOrSend(
        chatId,
        messageId,
        isFa
          ? '🔕 <b>اعلان‌های خودکار غیرفعال باقی ماندند</b>\nهر زمان خواستید از تنظیمات فعال کنید.'
          : '🔕 <b>Proactive reminders remain disabled</b>\nYou can enable them in Settings anytime.',
        settingsKeyboard(user),
      );
      return;
    }

    if (data === 'rm:open') {
      await answerCb(callbackQuery.id);
      const today = getUserToday(user);
      const periodsList = await getUserPeriods(user.id);
      const dailyLog = await getDailyLog(user.id, today);
      if (user.pushOn) {
        const prediction = predictCycleForUser(periodsList, user);
        await syncSchedule(user, prediction).catch(() => {});
      }
      await sendHome(chatId, user, periodsList, dailyLog, today, { sourceMessage: callbackQuery.message });
      return;
    }

    if (data === 'rm:started_today') {
      const today = getUserToday(user);
      try {
        await logPeriodStart(user, today);
      } catch {
        // Period might already be active or logged
      }
      await answerCb(callbackQuery.id, isFa ? '🩸 شروع پریود ثبت شد ✅' : '🩸 Period start recorded ✅');
      const periodsList = await getUserPeriods(user.id);
      const dailyLog = await getDailyLog(user.id, today);
      const prefix = isFa
        ? `🩸 <b>شروع پریود برای امروز (${formatLocalizedDate(today, 'fa', true)}) ثبت شد.</b>`
        : `🩸 <b>Period start recorded for today (${formatLocalizedDate(today, 'en', true)}).</b>`;
      await sendHome(chatId, user, periodsList, dailyLog, today, { prefix, sourceMessage: callbackQuery.message });
      return;
    }

    if (data === 'rm:snooze_1h') {
      const isPill =
        user.mode === 'contraception' &&
        (user.contraceptionType === 'pill' || String(user.contraceptionType || '').includes('pill'));
      const snoozeKind = isPill ? 'pill' : 'daily_log';
      const periodsList = await getUserPeriods(user.id);
      const prediction = predictCycleForUser(periodsList, user);
      await syncSchedule(user, prediction, new Date(), { snoozeKind });
      await answerCb(callbackQuery.id, isFa ? '⏰ ۱ ساعت به تعویق افتاد' : '⏰ Snoozed 1 hour');
      await safeEditOrSend(
        chatId,
        messageId,
        isFa
          ? '⏰ <b>یادآور به مدت ۱ ساعت به تعویق افتاد</b>\nحدود یک ساعت دیگر پیام ملایمی دریافت می‌کنید.'
          : '⏰ <b>Snoozed for 1 hour</b>\nOrbit will send a gentle reminder then.',
        { inline_keyboard: [homeBackRow(lang)] },
      );
      return;
    }

    if (data === 'rm:mute') {
      await db.update(users).set({ pushOn: false }).where(eq(users.id, user.id)).run();
      user.pushOn = false;
      await cancelSchedule(user.tgId);
      await answerCb(callbackQuery.id, isFa ? '🔕 اعلان‌ها متوقف شدند' : '🔕 Push reminders paused');
      await safeEditOrSend(
        chatId,
        messageId,
        isFa
          ? '🔕 <b>اعلان‌های خودکار متوقف شدند</b>\nهر زمان خواستید از تنظیمات دوباره روشن کنید.'
          : '🔕 <b>Proactive reminders paused</b>\nYou can turn them back on in Settings anytime.',
        settingsKeyboard(user),
      );
      return;
    }

    // ----------------------------------------------------
    // 4. Daily Logging Callbacks
    // ----------------------------------------------------
    if (data.startsWith('log_flow:')) {
      await answerCb(callbackQuery.id);
      const logDate = data.slice(9);
      const dStr = formatLocalizedDate(logDate, lang, true);
      await safeEditOrSend(
        chatId,
        messageId,
        isFa ? `🩸 <b>ثبت شدت خونریزی</b> (${dStr})` : `🩸 <b>Log Flow Intensity</b> (${dStr})`,
        flowKeyboard(logDate, lang),
      );
      return;
    }

    if (data.startsWith('logflow_')) {
      const parts = data.slice(8).split('_');
      const logDate = parts[0];
      const flowVal = parts[1];
      await upsertDailyLog(user, logDate, { flow: flowVal === 'none' ? null : flowVal });
      const currentLog = await getDailyLog(user.id, logDate);
      const card = formatDailyLogCard(logDate, currentLog, lang);
      await answerCb(
        callbackQuery.id,
        flowVal === 'none'
          ? (isFa ? '🩸 خونریزی پاک شد' : '🩸 Flow cleared')
          : `${isFa ? 'خونریزی' : 'Flow'}: ${formatFlowLabel(flowVal, lang)} ✅`,
      );
      await safeEditOrSend(chatId, messageId, card.text, card.reply_markup);
      return;
    }

    if (data.startsWith('log_symptoms:')) {
      await answerCb(callbackQuery.id);
      const logDate = data.slice(13);
      const currentLog = await getDailyLog(user.id, logDate);
      const active = Array.isArray(currentLog?.symptoms) ? currentLog.symptoms : [];
      const dStr = formatLocalizedDate(logDate, lang, true);
      await safeEditOrSend(
        chatId,
        messageId,
        isFa
          ? `✨ <b>ثبت علائم</b> (${dStr})\nبرای انتخاب یا حذف روی هر علامت بزنید:`
          : `✨ <b>Log Symptoms</b> (${dStr})\nTap any symptom to toggle on or off:`,
        symptomsKeyboard(logDate, active, lang),
      );
      return;
    }

    if (data.startsWith('logsymptom_')) {
      const rest = data.slice(11);
      const logDate = rest.slice(0, 10);
      const symptomName = rest.slice(11);

      const currentLog = await getDailyLog(user.id, logDate);
      let active = Array.isArray(currentLog?.symptoms) ? [...currentLog.symptoms] : [];
      let added = false;

      if (active.includes(symptomName)) {
        active = active.filter((s) => s !== symptomName);
      } else {
        active.push(symptomName);
        added = true;
      }

      await upsertDailyLog(user, logDate, { symptoms: active });
      const symLabel = formatSymptomLabel(symptomName, lang);
      await answerCb(
        callbackQuery.id,
        isFa ? `${added ? '✓ اضافه شد:' : 'حذف شد:'} ${symLabel}` : `${added ? '✓ Added' : 'Removed'} ${symLabel}`,
      );
      await safeEditReplyMarkup({
        chat_id: chatId,
        message_id: messageId,
        reply_markup: symptomsKeyboard(logDate, active, lang),
      });
      return;
    }

    if (data.startsWith('log_mood:')) {
      await answerCb(callbackQuery.id);
      const logDate = data.slice(9);
      const currentLog = await getDailyLog(user.id, logDate);
      const dStr = formatLocalizedDate(logDate, lang, true);
      await safeEditOrSend(
        chatId,
        messageId,
        isFa ? `💭 <b>ثبت حال‌وهوا</b> (${dStr})` : `💭 <b>Log Mood</b> (${dStr})`,
        moodKeyboard(logDate, currentLog?.mood, lang),
      );
      return;
    }

    if (data.startsWith('logmood_')) {
      const parts = data.slice(8).split('_');
      const logDate = parts[0];
      const moodVal = parts[1];
      await upsertDailyLog(user, logDate, { mood: moodVal });
      const currentLog = await getDailyLog(user.id, logDate);
      const card = formatDailyLogCard(logDate, currentLog, lang);
      await answerCb(callbackQuery.id, `${isFa ? 'حال‌وهوا' : 'Mood'}: ${formatMoodLabel(moodVal, lang)} ✅`);
      await safeEditOrSend(chatId, messageId, card.text, card.reply_markup);
      return;
    }

    if (data.startsWith('log_back:') || data.startsWith('log_open:')) {
      await answerCb(callbackQuery.id);
      await clearFsm(user);
      const logDate = data.slice(data.indexOf(':') + 1);
      const currentLog = await getDailyLog(user.id, logDate);
      const card = formatDailyLogCard(logDate, currentLog, lang);
      await safeEditOrSend(chatId, messageId, card.text, card.reply_markup);
      return;
    }

    if (data.startsWith('log_pain:')) {
      await answerCb(callbackQuery.id);
      const logDate = data.slice(9);
      const dStr = formatLocalizedDate(logDate, lang, true);
      await safeEditOrSend(
        chatId,
        messageId,
        isFa
          ? `⚡ <b>ثبت شدت درد</b> (${dStr})\n\nمیزان درد خود را انتخاب کنید:`
          : `⚡ <b>Log Pain Level</b> (${dStr})\n\nSelect your pain level:`,
        painKeyboard(logDate, lang),
      );
      return;
    }

    if (data.startsWith('logpain_')) {
      const parts = data.slice(8).split('_');
      const logDate = parts[0];
      const painVal = parseInt(parts[1], 10);
      await upsertDailyLog(user, logDate, { painLevel: painVal });
      const currentLog = await getDailyLog(user.id, logDate);
      const card = formatDailyLogCard(logDate, currentLog, lang);
      await answerCb(
        callbackQuery.id,
        isFa ? `شدت درد ${toPersianDigits(painVal)}/۵ ثبت شد ✅` : `Pain ${painVal}/5 saved ✅`,
      );
      await safeEditOrSend(chatId, messageId, card.text, card.reply_markup);
      return;
    }

    if (data.startsWith('log_mucus:')) {
      await answerCb(callbackQuery.id);
      const logDate = data.slice(10);
      const dStr = formatLocalizedDate(logDate, lang, true);
      await safeEditOrSend(
        chatId,
        messageId,
        isFa
          ? `💧 <b>ثبت ترشحات دهانه رحم</b> (${dStr})\n\nوضعیت را انتخاب کنید:`
          : `💧 <b>Log Cervical Fluid</b> (${dStr})\n\nSelect consistency:`,
        mucusKeyboard(logDate, lang),
      );
      return;
    }

    if (data.startsWith('logmucus_')) {
      const parts = data.slice(9).split('_');
      const logDate = parts[0];
      const mucusVal = parts.slice(1).join('_');
      await upsertDailyLog(user, logDate, { cervicalMucus: mucusVal });
      const currentLog = await getDailyLog(user.id, logDate);
      const card = formatDailyLogCard(logDate, currentLog, lang);
      await answerCb(callbackQuery.id, isFa ? 'ترشحات ثبت شد ✅' : 'Cervical fluid saved ✅');
      await safeEditOrSend(chatId, messageId, card.text, card.reply_markup);
      return;
    }

    if (data.startsWith('log_pms:')) {
      await answerCb(callbackQuery.id);
      const logDate = data.slice(8);
      const currentLog = await getDailyLog(user.id, logDate);
      const dStr = formatLocalizedDate(logDate, lang, true);
      await safeEditOrSend(
        chatId,
        messageId,
        isFa ? `🟠 <b>ثبت علائم پیش‌قاعدگی (PMS)</b> (${dStr})` : `🟠 <b>Log PMS Symptoms</b> (${dStr})`,
        pmsKeyboard(logDate, currentLog?.pmsSymptoms || [], lang),
      );
      return;
    }

    if (data.startsWith('logpms_')) {
      const parts = data.slice(7).split('_');
      const logDate = parts[0];
      const pmsKey = parts.slice(1).join('_');
      const currentLog = await getDailyLog(user.id, logDate);
      const existing = Array.isArray(currentLog?.pmsSymptoms) ? [...currentLog.pmsSymptoms] : [];
      const idx = existing.indexOf(pmsKey);
      let statusMsg;
      if (idx !== -1) {
        existing.splice(idx, 1);
        statusMsg = isFa ? '➖ حذف شد' : '➖ Removed';
      } else {
        existing.push(pmsKey);
        statusMsg = isFa ? 'اضافه شد ✅' : 'Added ✅';
      }
      const updated = await upsertDailyLog(user, logDate, { pmsSymptoms: existing });
      await answerCb(callbackQuery.id, statusMsg);
      const dStr = formatLocalizedDate(logDate, lang, true);
      await safeEditOrSend(
        chatId,
        messageId,
        isFa ? `🟠 <b>ثبت علائم پیش‌قاعدگی (PMS)</b> (${dStr})` : `🟠 <b>Log PMS Symptoms</b> (${dStr})`,
        pmsKeyboard(logDate, updated.pmsSymptoms || [], lang),
      );
      return;
    }

    if (data.startsWith('log_energy:')) {
      await answerCb(callbackQuery.id);
      const logDate = data.slice(11);
      const currentLog = await getDailyLog(user.id, logDate);
      const dStr = formatLocalizedDate(logDate, lang, true);
      await safeEditOrSend(
        chatId,
        messageId,
        isFa ? `⚡ <b>ثبت سطح انرژی</b> (${dStr})` : `⚡ <b>Log Energy Level</b> (${dStr})`,
        energyKeyboard(logDate, currentLog?.energyLevel, lang),
      );
      return;
    }

    if (data.startsWith('logenergy_')) {
      const parts = data.slice(10).split('_');
      const logDate = parts[0];
      const energyVal = parts.slice(1).join('_');
      await upsertDailyLog(user, logDate, { energyLevel: energyVal });
      const currentLog = await getDailyLog(user.id, logDate);
      const card = formatDailyLogCard(logDate, currentLog, lang);
      await answerCb(callbackQuery.id, `${isFa ? 'انرژی' : 'Energy'}: ${formatEnergyLabel(energyVal, lang)} ✅`);
      await safeEditOrSend(chatId, messageId, card.text, card.reply_markup);
      return;
    }

    if (data.startsWith('log_skin:')) {
      await answerCb(callbackQuery.id);
      const logDate = data.slice(9);
      const currentLog = await getDailyLog(user.id, logDate);
      const dStr = formatLocalizedDate(logDate, lang, true);
      await safeEditOrSend(
        chatId,
        messageId,
        isFa ? `✨ <b>ثبت وضعیت پوست</b> (${dStr})` : `✨ <b>Log Skin Condition</b> (${dStr})`,
        skinKeyboard(logDate, currentLog?.skinCondition, lang),
      );
      return;
    }

    if (data.startsWith('logskin_')) {
      const parts = data.slice(8).split('_');
      const logDate = parts[0];
      const skinVal = parts.slice(1).join('_');
      await upsertDailyLog(user, logDate, { skinCondition: skinVal });
      const currentLog = await getDailyLog(user.id, logDate);
      const card = formatDailyLogCard(logDate, currentLog, lang);
      await answerCb(callbackQuery.id, `${isFa ? 'پوست' : 'Skin'}: ${formatSkinLabel(skinVal, lang)} ✅`);
      await safeEditOrSend(chatId, messageId, card.text, card.reply_markup);
      return;
    }

    if (data.startsWith('log_sex:')) {
      await answerCb(callbackQuery.id);
      const logDate = data.slice(8);
      const currentLog = await getDailyLog(user.id, logDate);
      const dStr = formatLocalizedDate(logDate, lang, true);
      await safeEditOrSend(
        chatId,
        messageId,
        isFa ? `❤️ <b>ثبت وضعیت رابطه</b> (${dStr})` : `❤️ <b>Log Sex Life</b> (${dStr})`,
        sexActivityKeyboard(logDate, currentLog?.sexActivity, lang),
      );
      return;
    }

    if (data.startsWith('logsex_')) {
      const parts = data.slice(7).split('_');
      const logDate = parts[0];
      const sexVal = parts.slice(1).join('_');
      await upsertDailyLog(user, logDate, { sexActivity: sexVal });
      const currentLog = await getDailyLog(user.id, logDate);
      const card = formatDailyLogCard(logDate, currentLog, lang);
      await answerCb(callbackQuery.id, `${formatSexLabel(sexVal, lang)} ✅`);
      await safeEditOrSend(chatId, messageId, card.text, card.reply_markup);
      return;
    }

    if (data.startsWith('log_bbt:')) {
      await answerCb(callbackQuery.id);
      const logDate = data.slice(8);
      const currentLog = await getDailyLog(user.id, logDate);
      const dStr = formatLocalizedDate(logDate, lang, true);
      await safeEditOrSend(
        chatId,
        messageId,
        copy.bbtPrompt(dStr),
        bbtInputKeyboard(logDate, currentLog?.bbtTemp ?? null, lang),
      );
      return;
    }

    if (data.startsWith('log_bbt_prompt:')) {
      await answerCb(callbackQuery.id);
      const logDate = data.slice(15);
      await setFsm(user, 'awaiting_bbt', { logDate });
      const dStr = formatLocalizedDate(logDate, lang, true);
      await safeEditOrSend(
        chatId,
        messageId,
        copy.bbtPrompt(dStr),
        {
          inline_keyboard: [
            [inlineBtn(isFa ? 'انصراف' : 'Cancel', { callbackData: `log_open:${logDate}`, style: 'danger', icon: 'cross' })],
          ],
        },
      );
      return;
    }

    if (data.startsWith('logbbt_')) {
      const parts = data.slice(7).split('_');
      const logDate = parts[0];
      const rawVal = parts[1];
      const bbtTemp = rawVal === 'clear' ? null : Number(rawVal);
      await upsertDailyLog(user, logDate, { bbtTemp });
      const currentLog = await getDailyLog(user.id, logDate);
      const card = formatDailyLogCard(logDate, currentLog, lang);
      await answerCb(
        callbackQuery.id,
        bbtTemp === null
          ? (isFa ? 'دما پاک شد' : 'Temperature cleared')
          : `${formatBbtDisplay(bbtTemp, lang)} ✅`,
      );
      await safeEditOrSend(chatId, messageId, card.text, card.reply_markup);
      return;
    }

    if (data.startsWith('log_tdist:')) {
      await answerCb(callbackQuery.id);
      const logDate = data.slice(10);
      const currentLog = await getDailyLog(user.id, logDate);
      const dStr = formatLocalizedDate(logDate, lang, true);
      await safeEditOrSend(
        chatId,
        messageId,
        copy.tempDisturbancePrompt(dStr),
        tempDisturbanceKeyboard(logDate, currentLog?.tempDisturbance, lang),
      );
      return;
    }

    if (data.startsWith('logdist_')) {
      const parts = data.slice(8).split('_');
      const logDate = parts[0];
      const distKey = parts.slice(1).join('_');
      await upsertDailyLog(user, logDate, { tempDisturbance: distKey });
      const currentLog = await getDailyLog(user.id, logDate);
      const card = formatDailyLogCard(logDate, currentLog, lang);
      await answerCb(callbackQuery.id, `${formatTempDisturbanceLabel(distKey, lang)} ✅`);
      await safeEditOrSend(chatId, messageId, card.text, card.reply_markup);
      return;
    }

    if (data.startsWith('log_lh:')) {
      await answerCb(callbackQuery.id);
      const logDate = data.slice(7);
      const currentLog = await getDailyLog(user.id, logDate);
      const dStr = formatLocalizedDate(logDate, lang, true);
      await safeEditOrSend(
        chatId,
        messageId,
        copy.lhPrompt(dStr),
        lhResultKeyboard(logDate, currentLog?.lhResult, lang),
      );
      return;
    }

    if (data.startsWith('loglh_')) {
      const parts = data.slice(6).split('_');
      const logDate = parts[0];
      const rawVal = parts[1];
      const lhResult = rawVal === 'clear' ? null : rawVal;
      await upsertDailyLog(user, logDate, { lhResult });
      const currentLog = await getDailyLog(user.id, logDate);
      const card = formatDailyLogCard(logDate, currentLog, lang);
      await answerCb(
        callbackQuery.id,
        lhResult === null
          ? (isFa ? 'نتیجه LH پاک شد' : 'LH result cleared')
          : `${formatLhLabel(lhResult, lang)} ✅`,
      );
      await safeEditOrSend(chatId, messageId, card.text, card.reply_markup);
      return;
    }

    if (data.startsWith('log_note_prompt:')) {
      await answerCb(callbackQuery.id);
      const logDate = data.slice(16);
      await setFsm(user, 'awaiting_note', { logDate });
      await safeEditOrSend(
        chatId,
        messageId,
        copy.notePrompt(formatLocalizedDate(logDate, lang, true)),
        {
          inline_keyboard: [
            [inlineBtn(isFa ? 'انصراف' : 'Cancel', { callbackData: `log_open:${logDate}`, style: 'danger', icon: 'cross' })],
          ],
        },
      );
      return;
    }

    if (data === 'log_close') {
      await clearFsm(user);
      await answerCb(callbackQuery.id, isFa ? 'ذخیره شد ✅' : 'Daily log saved ✅');
      const todayStr = getUserToday(user);
      const [periodsList, todayLog, dailyLogs] = await Promise.all([
        getUserPeriods(user.id),
        getDailyLog(user.id, todayStr),
        getUserDailyLogs(user.id),
      ]);
      const prefix = `✅ <b>${isFa ? 'گزارش روزانه ذخیره شد' : 'Daily log saved'}</b>`;
      await sendHome(chatId, user, periodsList, todayLog, todayStr, {
        prefix,
        sourceMessage: callbackQuery.message,
        dailyLogs,
      });
      return;
    }

    // ----------------------------------------------------
    // 5. Main Menu Buttons, Guide, Status, Stats, Modes
    // ----------------------------------------------------
    if (data === 'menu:home' || data === 'home:back' || data === 'prompt:cancel') {
      await clearFsm(user);
      await answerCb(callbackQuery.id);
      const todayStr = getUserToday(user);
      const [periodsList, todayLog, dailyLogs] = await Promise.all([
        getUserPeriods(user.id),
        getDailyLog(user.id, todayStr),
        getUserDailyLogs(user.id),
      ]);
      await sendHome(chatId, user, periodsList, todayLog, todayStr, {
        sourceMessage: callbackQuery.message,
        dailyLogs,
      });
      return;
    }

    if (data === 'menu:log_today') {
      await answerCb(callbackQuery.id);
      const todayStr = getUserToday(user);
      const todayLog = await getDailyLog(user.id, todayStr);
      const card = formatDailyLogCard(todayStr, todayLog, lang, {
        trackingCategories: user?.trackingCategories,
      });
      await showScreen(card.text, card.reply_markup);
      return;
    }

    if (data === 'menu:log_period' || data === 'menu:period_start') {
      await answerCb(callbackQuery.id);
      const today = getUserToday(user);
      await showScreen(
        isFa ? '🩸 <b>ثبت شروع پریود</b>\n\nپریود چه روزی شروع شد؟' : '🩸 <b>Log Period Start</b>\n\nWhen did your period start?',
        quickDateKeyboard('pstart', today, lang),
      );
      return;
    }

    if (data === 'menu:period_end') {
      await answerCb(callbackQuery.id);
      const today = getUserToday(user);
      await showScreen(
        isFa ? '🛑 <b>ثبت پایان پریود</b>\n\nپریود چه روزی تمام شد؟' : '🛑 <b>Log Period End</b>\n\nWhen did your period end?',
        quickDateKeyboard('pend', today, lang),
      );
      return;
    }

    if (data === 'menu:history') {
      await answerCb(callbackQuery.id);
      const periodsList = await getUserPeriods(user.id);
      const todayStr = getUserToday(user);
      const card = formatHistoryCard(periodsList, todayStr, 0, lang, user);
      await showScreen(card.text, card.reply_markup);
      return;
    }

    if (data === 'menu:status') {
      await answerCb(callbackQuery.id);
      const [periodsList, dailyLogs] = await Promise.all([
        getUserPeriods(user.id),
        getUserDailyLogs(user.id),
      ]);
      const todayStr = getUserToday(user);
      await sendCycleStatusScreen(chatId, user, periodsList, todayStr, {
        sourceMessage: callbackQuery.message,
        dailyLogs,
      });
      return;
    }

    if (data === 'menu:feel') {
      if (!user.consentAt) {
        await answerCb(callbackQuery.id);
        await showScreen(copy.needConsent, { inline_keyboard: [homeBackRow(lang)] });
        return;
      }
      await answerCb(callbackQuery.id);
      const todayStr = getUserToday(user);
      const [periodsList, todayLog] = await Promise.all([
        getUserPeriods(user.id),
        getDailyLog(user.id, todayStr),
      ]);
      const card = formatFeelPickerCard(user, periodsList, todayLog, todayStr);
      await showScreen(card.text, card.reply_markup);
      return;
    }

    if (data.startsWith('feel:edit:')) {
      if (!user.consentAt) {
        await answerCb(callbackQuery.id);
        await showScreen(copy.needConsent, { inline_keyboard: [homeBackRow(lang)] });
        return;
      }
      await answerCb(callbackQuery.id);
      const ymd = data.slice(10);
      const dateStr = `${ymd.slice(0, 4)}-${ymd.slice(4, 6)}-${ymd.slice(6, 8)}`;
      const [periodsList, logRow] = await Promise.all([
        getUserPeriods(user.id),
        getDailyLog(user.id, dateStr),
      ]);
      const card = formatFeelPickerCard(user, periodsList, logRow, dateStr);
      await showScreen(card.text, card.reply_markup);
      return;
    }

    if (data === 'feel:cancel') {
      await answerCb(callbackQuery.id, isFa ? '❌ لغو شد' : '❌ Cancelled');
      const periodsList = await getUserPeriods(user.id);
      const todayStr = getUserToday(user);
      await sendCycleStatusScreen(chatId, user, periodsList, todayStr, {
        sourceMessage: callbackQuery.message,
      });
      return;
    }

    if (data.startsWith('feel:save:')) {
      if (!user.consentAt) {
        await answerCb(callbackQuery.id, isFa ? '⚠️ ابتدا ثبت‌نام / رضایت لازم است' : '⚠️ Consent required first', true);
        return;
      }
      const rest = data.slice(10);
      const [ymd, maskStr] = rest.split(':');
      const dateStr = `${ymd.slice(0, 4)}-${ymd.slice(4, 6)}-${ymd.slice(6, 8)}`;
      const mask = parseInt(maskStr, 10) || 0;

      if (mask > 0) {
        const existingLog = await getDailyLog(user.id, dateStr);
        const merged = mergeFeelMaskIntoSymptoms(existingLog?.symptoms || [], mask);
        await upsertDailyLog(user, dateStr, { symptoms: merged });
      }

      const periodsList = await getUserPeriods(user.id);
      const card = formatFeelConfirmationCard(user, periodsList, dateStr, mask);
      await answerCb(callbackQuery.id, mask > 0 ? (isFa ? '✅ ذخیره شد' : '✅ Saved') : (isFa ? '📝 موردی انتخاب نشد' : '📝 Nothing selected'));
      await showScreen(card.text, card.reply_markup);
      return;
    }

    if (/^feel:\d{8}:\d+:\d+$/.test(data)) {
      const parts = data.split(':');
      const ymd = parts[1];
      const mask = parseInt(parts[2], 10) || 0;
      const idx = parseInt(parts[3], 10);
      const nextMask = mask ^ (1 << idx);
      await answerCb(callbackQuery.id);
      await safeEditReplyMarkup({
        chat_id: chatId,
        message_id: messageId,
        reply_markup: feelKeyboard(ymd, nextMask, lang),
      });
      return;
    }

    if (data === 'menu:forecast') {
      await answerCb(callbackQuery.id);
      const [periodsList, dailyLogsList] = await Promise.all([
        getUserPeriods(user.id),
        getUserDailyLogs(user.id),
      ]);
      const card = formatForecastCard(user, periodsList, null, null, null, dailyLogsList);
      await showScreen(card.text, card.reply_markup);
      return;
    }

    if (data.startsWith('forecast:nav:')) {
      await answerCb(callbackQuery.id);
      const parts = data.split(':');
      const navYear = parseInt(parts[2], 10);
      const navMonth = parseInt(parts[3], 10);
      const [periodsList, dailyLogsList] = await Promise.all([
        getUserPeriods(user.id),
        getUserDailyLogs(user.id),
      ]);
      const card = formatForecastCard(user, periodsList, navYear, navMonth, null, dailyLogsList);
      await showScreen(card.text, card.reply_markup);
      return;
    }

    if (data === 'forecast:noop') {
      await answerCb(callbackQuery.id);
      return;
    }

    if (data === 'phase:info') {
      await answerCb(callbackQuery.id);
      const periodsList = await getUserPeriods(user.id);
      const card = formatPhaseInfoCard(user, periodsList);
      await showScreen(card.text, card.reply_markup);
      return;
    }

    if (data === 'menu:stats') {
      await answerCb(callbackQuery.id);
      const [periodsList, dailyLogsList] = await Promise.all([
        getUserPeriods(user.id),
        getUserDailyLogs(user.id),
      ]);
      const todayStr = getUserToday(user);
      const card = formatStatsCard(user, periodsList, dailyLogsList, todayStr);
      await showScreen(card.text, card.reply_markup);
      return;
    }

    if (data === 'menu:resume_predictions') {
      await setUserCyclePrefs(user, { predictionsPaused: false });
      const periodsList = await getUserPeriods(user.id);
      if (user.pushOn && periodsList.length > 0) {
        await syncSchedule(user, predictCycleForUser(periodsList, user)).catch(() => {});
      }
      await answerCb(callbackQuery.id, isFa ? 'پیش‌بینی‌ها فعال شدند ▶️' : 'Predictions resumed ▶️');
      const todayStr = getUserToday(user);
      await sendCycleStatusScreen(chatId, user, periodsList, todayStr, {
        sourceMessage: callbackQuery.message,
      });
      return;
    }

    if (data === 'menu:settings') {
      await clearFsm(user);
      await answerCb(callbackQuery.id);
      await showScreen(copy.settingsMenu, settingsKeyboard(user));
      return;
    }

    if (data === 'menu:privacy') {
      await answerCb(callbackQuery.id);
      const encStatus = await getEncryptionStatus();
      const card = formatPrivacyHubCard(user, encStatus);
      await showScreen(card.text, card.reply_markup);
      return;
    }

    if (data === 'menu:partner_share') {
      await answerCb(callbackQuery.id);
      const share = await getOwnedPartnerShare(user.id);
      const card = formatPartnerShareManageCard(user, share);
      await showScreen(card.text, card.reply_markup);
      return;
    }

    if (data === 'menu:help' || data.startsWith('help:')) {
      await answerCb(callbackQuery.id);
      const topic = data === 'menu:help' ? 'overview' : data.slice(5);
      const card = formatGuideCard(topic, lang);
      await showScreen(card.text, card.reply_markup);
      return;
    }

    if (data === 'menu:modes') {
      await answerCb(callbackQuery.id);
      const card = formatModesCard(user);
      await showScreen(card.text, card.reply_markup);
      return;
    }

    if (data.startsWith('mode:set:')) {
      const targetMode = data.slice(9);
      if (targetMode === 'avoid' || !TRACKING_MODES[targetMode]) {
        await answerCb(
          callbackQuery.id,
          isFa
            ? '⚠️ محاسبات تقویمی روش پیشگیری نیستند؛ حالت ردیابی طبیعی فعال است.'
            : '⚠️ Calendar estimates are not contraception; using standard Cycle Tracking.',
          true,
        );
        const card = formatModesCard(user);
        await safeEditOrSend(chatId, messageId, card.text, card.reply_markup);
        return;
      }
      if (targetMode === 'contraception') {
        await answerCb(callbackQuery.id);
        const card = formatContraceptionSelectCard(user);
        await safeEditOrSend(chatId, messageId, card.text, card.reply_markup);
        return;
      }
      if (targetMode === 'pregnancy') {
        await answerCb(callbackQuery.id);
        const periodsList = await getUserPeriods(user.id);
        const card = formatPregnancySetupCard(user, periodsList.length > 0);
        await safeEditOrSend(chatId, messageId, card.text, card.reply_markup);
        return;
      }
      if (targetMode === 'postpartum') {
        await answerCb(callbackQuery.id);
        const card = formatPostpartumSetupCard(user);
        await safeEditOrSend(chatId, messageId, card.text, card.reply_markup);
        return;
      }
      const extra = {};
      if ((targetMode === 'tracking' || targetMode === 'conceive') && isHormonalContraceptionMethod(user.contraceptionType)) {
        extra.contraceptionType = null;
      }
      await setUserMode(user, targetMode, extra);
      const periodsList = await getUserPeriods(user.id);
      if (user.pushOn) {
        await syncSchedule(user, predictCycleForUser(periodsList, user)).catch(() => {});
      }
      await answerCb(callbackQuery.id, isFa ? 'حالت ردیابی تغییر کرد ✅' : 'Tracking mode updated ✅');
      const todayStr = getUserToday(user);
      const todayLog = await getDailyLog(user.id, todayStr);
      const prefix = isFa ? '✅ <b>حالت ردیابی به‌روزرسانی شد.</b>' : '✅ <b>Tracking mode updated.</b>';
      await sendHome(chatId, user, periodsList, todayLog, todayStr, {
        prefix,
        sourceMessage: callbackQuery.message,
      });
      return;
    }

    if (data.startsWith('mode:contra:')) {
      const contraType = data.slice(12);
      const nextMode = isHormonalContraceptionMethod(contraType) || contraType === 'pill' ? 'contraception' : 'tracking';
      await setUserMode(user, nextMode, { contraceptionType: contraType });
      const periodsList = await getUserPeriods(user.id);
      if (user.pushOn) {
        await syncSchedule(user, null).catch(() => {});
      }
      await answerCb(callbackQuery.id, isFa ? 'روش پیشگیری ذخیره شد ✅' : 'Contraception method saved ✅');
      const todayStr = getUserToday(user);
      const todayLog = await getDailyLog(user.id, todayStr);
      const prefix = isFa ? '✅ <b>روش پیشگیری ذخیره شد.</b>' : '✅ <b>Contraception method saved.</b>';
      await sendHome(chatId, user, periodsList, todayLog, todayStr, {
        prefix,
        sourceMessage: callbackQuery.message,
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
      if (user.pushOn) await syncSchedule(user, null).catch(() => {});
      await answerCb(callbackQuery.id, isFa ? 'حالت بارداری فعال شد 🤰' : 'Pregnancy mode active 🤰');
      const todayStr = getUserToday(user);
      const todayLog = await getDailyLog(user.id, todayStr);
      const prefix = isFa
        ? '🤰 <b>حالت بارداری فعال شد!</b> تاریخ زایمان بر اساس آخرین پریود محاسبه شد.'
        : '🤰 <b>Pregnancy mode active!</b> Due date calculated from your last period.';
      await sendHome(chatId, user, periodsList, todayLog, todayStr, {
        prefix,
        sourceMessage: callbackQuery.message,
      });
      return;
    }

    if (data === 'mode:preg_prompt') {
      await answerCb(callbackQuery.id);
      await setFsm(user, 'awaiting_due_date');
      await safeEditOrSend(
        chatId,
        messageId,
        copy.dueDatePrompt,
        cancelPromptKeyboard('menu:modes', lang),
      );
      return;
    }

    if (data === 'mode:post_prompt') {
      await answerCb(callbackQuery.id);
      await setFsm(user, 'awaiting_postpartum_date');
      await safeEditOrSend(
        chatId,
        messageId,
        copy.postpartumPrompt,
        cancelPromptKeyboard('menu:modes', lang),
      );
      return;
    }

    if (data === 'mode:post_skip') {
      await setUserMode(user, 'postpartum', { postpartumDate: null });
      if (user.pushOn) await syncSchedule(user, null).catch(() => {});
      await answerCb(callbackQuery.id, isFa ? 'حالت پس از زایمان فعال شد 🍼' : 'Postpartum mode active 🍼');
      const periodsList = await getUserPeriods(user.id);
      const todayStr = getUserToday(user);
      const todayLog = await getDailyLog(user.id, todayStr);
      const prefix = isFa ? '🍼 <b>حالت پس از زایمان فعال شد.</b>' : '🍼 <b>Postpartum mode active.</b>';
      await sendHome(chatId, user, periodsList, todayLog, todayStr, {
        prefix,
        sourceMessage: callbackQuery.message,
      });
      return;
    }

    if (data === 'quick_log:confirm') {
      const fsm = getFsm(user);
      if (fsm.state === 'quick' && fsm.data) {
        const payload = fsm.data;
        if (payload.periodAction === 'start') {
          await logPeriodStart(user, payload.date);
        } else if (payload.periodAction === 'end') {
          await logPeriodEnd(user, payload.date);
        }
        if (payload.dailyLog && Object.keys(payload.dailyLog).length > 0) {
          const logUpdate = { ...payload.dailyLog };
          if (Array.isArray(logUpdate.symptoms) && logUpdate.symptoms.length > 0) {
            const existing = await getDailyLog(user.id, payload.date);
            const merged = new Set([...(Array.isArray(existing?.symptoms) ? existing.symptoms : []), ...logUpdate.symptoms]);
            logUpdate.symptoms = Array.from(merged);
          }
          await upsertDailyLog(user, payload.date, logUpdate);
        }
        await clearFsm(user);
      }
      await answerCb(callbackQuery.id, isFa ? 'ذخیره شد ✅' : 'Entry saved ✅');
      const periodsList = await getUserPeriods(user.id);
      const todayStr = getUserToday(user);
      const todayLog = await getDailyLog(user.id, todayStr);
      const prefix = isFa ? '✅ <b>اطلاعات با موفقیت ثبت شد!</b>' : '✅ <b>Entry confirmed and saved!</b>';
      await sendHome(chatId, user, periodsList, todayLog, todayStr, {
        prefix,
        sourceMessage: callbackQuery.message,
      });
      return;
    }

    if (data === 'quick_log:cancel') {
      await clearFsm(user);
      await answerCb(callbackQuery.id, isFa ? '❌ لغو شد' : '❌ Cancelled');
      await safeEditOrSend(
        chatId,
        messageId,
        isFa ? '❌ <b>لغو شد.</b> هیچ موردی ذخیره نشد.' : '❌ <b>Cancelled.</b> No health entries were recorded.',
        { inline_keyboard: [homeBackRow(lang)] },
      );
      return;
    }

    // ----------------------------------------------------
    // 6. Namespaced Onboarding Callbacks (ob:*)
    // ----------------------------------------------------
    if (data.startsWith('ob:')) {
      const parts = data.split(':');
      const action = parts[1] || '';
      const arg = parts[2] || '';

      if (action === 'lang' && arg === 'toggle') {
        const nextLang = lang === 'fa' ? 'en' : 'fa';
        await setUserCyclePrefs(user, { lang: nextLang });
        await answerCb(callbackQuery.id, nextLang === 'fa' ? '🌐 زبان: فارسی' : '🌐 Language: English');
        await renderStep('welcome', user, chatId, false, messageId);
        return;
      }

      if (action === 'back') {
        await answerCb(callbackQuery.id);
        let target = arg;
        if (target === 'language') target = 'welcome';
        if (target === 'clue_bleed_days' && user.periodFrequency === 'none') {
          target = 'clue_track';
        }
        await updateOnboardingStep(user, target);
        await renderStep(target, user, chatId, false, messageId);
        return;
      }

      if (action === 'self') {
        if (arg === 'yes') {
          if (!user.consentAt) await grantConsent(user);
          await setUserCyclePrefs(user, {
            remindTime: user.remindTime || '12:00',
            remindDaysBefore: user.remindDaysBefore ?? 1,
          });
          await answerCb(callbackQuery.id, isFa ? 'عالی! بیایید شروع کنیم 🌸' : 'Great! Let’s personalize Orbit 🌸');
          await updateOnboardingStep(user, 'clue_goals');
          await renderStep('clue_goals', user, chatId, false, messageId);
          return;
        }
        if (arg === 'partner') {
          await answerCb(callbackQuery.id);
          await updateOnboardingStep(user, 'partner_code');
          await renderStep('partner_code', user, chatId, false, messageId);
          return;
        }
      }

      if (action === 'goal') {
        if (arg === 'next') {
          await answerCb(callbackQuery.id);
          await updateOnboardingStep(user, 'clue_freq');
          await renderStep('clue_freq', user, chatId, false, messageId);
          return;
        }
        const currentGoals = Array.isArray(user.goals) ? [...user.goals] : [];
        let updatedGoals;
        if (arg === 'none') {
          updatedGoals = currentGoals.includes('none') ? [] : ['none'];
        } else {
          const withoutNone = currentGoals.filter((g) => g !== 'none');
          const idx = withoutNone.indexOf(arg);
          if (idx !== -1) withoutNone.splice(idx, 1);
          else withoutNone.push(arg);
          updatedGoals = withoutNone;
        }
        let targetMode = 'tracking';
        if (updatedGoals.includes('pregnancy')) targetMode = 'pregnancy';
        else if (updatedGoals.includes('perimenopause')) targetMode = 'perimenopause';
        else if (updatedGoals.includes('conceive')) targetMode = 'conceive';
        await setUserMode(user, targetMode, { goals: updatedGoals });
        await answerCb(callbackQuery.id);
        await renderStep('clue_goals', user, chatId, false, messageId);
        return;
      }

      if (action === 'freq') {
        const prefs = { periodFrequency: arg };
        if (arg === 'irregular') prefs.typicalCycleLength = null;
        if (arg === 'none') prefs.predictionsPaused = true;
        else if (user.mode !== 'pregnancy') prefs.predictionsPaused = false;
        await setUserCyclePrefs(user, prefs);
        await answerCb(callbackQuery.id);
        await updateOnboardingStep(user, 'clue_track');
        await renderStep('clue_track', user, chatId, false, messageId);
        return;
      }

      if (action === 'track') {
        if (arg === 'skip' || arg === 'next') {
          if (arg === 'skip') {
            await setUserCyclePrefs(user, { trackingCategories: [] });
          }
          await answerCb(callbackQuery.id);
          const nextStep = user.periodFrequency === 'none' ? 'clue_bc' : 'clue_bleed_days';
          await updateOnboardingStep(user, nextStep);
          await renderStep(nextStep, user, chatId, false, messageId);
          return;
        }
        const currentCats = Array.isArray(user.trackingCategories) ? [...user.trackingCategories] : [];
        const idx = currentCats.indexOf(arg);
        if (idx !== -1) currentCats.splice(idx, 1);
        else currentCats.push(arg);
        await setUserCyclePrefs(user, { trackingCategories: currentCats });
        await answerCb(callbackQuery.id);
        await renderStep('clue_track', user, chatId, false, messageId);
        return;
      }

      if (action === 'bleed') {
        if (arg === 'skip' || arg === 'next') {
          const periodLen = arg === 'skip' ? null : (user.typicalPeriodLength || 4);
          await setUserCyclePrefs(user, { typicalPeriodLength: periodLen });
          await answerCb(callbackQuery.id);
          await updateOnboardingStep(user, 'clue_bc');
          await renderStep('clue_bc', user, chatId, false, messageId);
          return;
        }
        const days = Math.min(10, Math.max(1, parseInt(arg, 10) || 4));
        await setUserCyclePrefs(user, { typicalPeriodLength: days });
        await answerCb(callbackQuery.id, isFa ? `🩸 ${toPersianDigits(days)} روز` : `🩸 ${days} days`);
        await renderStep('clue_bleed_days', user, chatId, false, messageId);
        return;
      }

      if (action === 'bc') {
        if (arg === 'skip' || arg === 'next') {
          if (arg === 'skip') {
            await setUserCyclePrefs(user, { contraceptionType: null });
          } else if (
            user.contraceptionType &&
            isHormonalContraceptionMethod(user.contraceptionType) &&
            user.mode !== 'pregnancy' &&
            user.mode !== 'postpartum'
          ) {
            await setUserMode(user, 'contraception', { contraceptionType: user.contraceptionType });
          }
          await answerCb(callbackQuery.id);
          await updateOnboardingStep(user, 'timezone_cities');
          await renderStep('timezone_cities', user, chatId, false, messageId);
          return;
        }
        const nextType = user.contraceptionType === arg ? null : arg;
        await setUserCyclePrefs(user, { contraceptionType: nextType });
        await answerCb(callbackQuery.id);
        await renderStep('clue_bc', user, chatId, false, messageId);
        return;
      }

      if (action === 'safety') {
        if (arg === 'postpartum') {
          const nextMode = user.mode === 'postpartum' ? 'tracking' : 'postpartum';
          await setUserMode(user, nextMode);
        } else if (arg === 'breastfeeding') {
          await setUserCyclePrefs(user, { isBreastfeeding: !user.isBreastfeeding });
        } else if (arg === 'pcos') {
          await setUserCyclePrefs(user, { pcosDiagnosed: !user.pcosDiagnosed });
        }
        await answerCb(callbackQuery.id);
        await renderStep('clue_bc', user, chatId, false, messageId);
        return;
      }

      if (action === 'welcome' && arg === 'next') {
        await answerCb(callbackQuery.id);
        await updateOnboardingStep(user, 'clue_goals');
        await renderStep('clue_goals', user, chatId, false, messageId);
        return;
      }

      if (action === 'consent') {
        if (arg === 'agree') {
          await grantConsent(user);
          await answerCb(callbackQuery.id, isFa ? 'تأیید ثبت شد ✅' : 'Consent saved ✅');
          await updateOnboardingStep(user, 'clue_goals');
          await renderStep('clue_goals', user, chatId, false, messageId);
          return;
        }
        if (arg === 'decline') {
          await answerCb(callbackQuery.id);
          if (!user.consentAt || user.onboardingStep === 'privacy' || user.onboardingStep === 'welcome') {
            await deleteUserData(user);
          }
          await safeEditOrSend(chatId, messageId, copy.consentDeclined);
          return;
        }
      }

      if (action === 'age') {
        await answerCb(callbackQuery.id);
        const isTeen = arg === 'under18';
        await setUserCyclePrefs(user, { isTeen });
        await updateOnboardingStep(user, 'timezone_cities');
        await renderStep('timezone_cities', user, chatId, false, messageId);
        return;
      }

      if (action === 'tz') {
        await answerCb(callbackQuery.id);
        if (arg === 'choose_city') {
          await updateOnboardingStep(user, 'timezone_cities');
          await renderStep('timezone_cities', user, chatId, false, messageId);
          return;
        }
        if (arg === 'type_city') {
          await updateOnboardingStep(user, 'timezone_city_text');
          await safeEditOrSend(chatId, messageId, copy.timezoneTypePrompt, {
            inline_keyboard: [
              [backBtn(isFa ? 'بازگشت' : 'Back', 'ob:back:timezone_cities')],
            ],
          });
          return;
        }
        if (arg === 'current_time') {
          await updateOnboardingStep(user, 'timezone_time');
          await renderStep('timezone_time', user, chatId, false, messageId);
          return;
        }
      }

      if (action === 'tz_set') {
        await updateTimezone(user, arg, false);
        await answerCb(callbackQuery.id, isFa ? `منطقه زمانی: ${arg} ✅` : `Timezone: ${arg} ✅`);
        if (user.onboardingStep === 'done') {
          await safeEditOrSend(chatId, messageId, copy.settingsMenu, settingsKeyboard(user));
        } else {
          await updateOnboardingStep(user, 'clue_reminder');
          await renderStep('clue_reminder', user, chatId, false, messageId);
        }
        return;
      }

      if (action === 'tz_skip') {
        const defaultTz = isFa ? 'Asia/Tehran' : 'UTC';
        await updateTimezone(user, defaultTz, true);
        await answerCb(callbackQuery.id, `🌍 ${defaultTz}`);
        await updateOnboardingStep(user, 'clue_reminder');
        await renderStep('clue_reminder', user, chatId, false, messageId);
        return;
      }

      if (action === 'tz_hour') {
        const hour = parseInt(arg, 10);
        const resolvedTz = getTimezoneForHour(hour);
        await updateTimezone(user, resolvedTz, true);
        await answerCb(callbackQuery.id, `🌍 ~${resolvedTz}`);
        await safeSendMessage({
          chat_id: chatId,
          text: isFa
            ? `ℹ️ <i>منطقه زمانی شما حدوداً روی ~${escapeHtml(resolvedTz)} تنظیم شد. از بخش ⚙️ تنظیمات می‌توانید شهر دقیق را انتخاب کنید.</i>`
            : `ℹ️ <i>Timezone set to ~${escapeHtml(resolvedTz)} based on your current hour. You can choose an exact city in ⚙️ Settings anytime.</i>`,
          parse_mode: 'HTML',
        });
        await updateOnboardingStep(user, 'clue_reminder');
        await renderStep('clue_reminder', user, chatId);
        return;
      }

      if (action === 'rem_opt') {
        if (arg === 'days') {
          const cycle = [1, 2, 3];
          const cur = user.remindDaysBefore ?? 1;
          const nextDays = cycle[(cycle.indexOf(cur) + 1) % cycle.length];
          await setUserCyclePrefs(user, { remindDaysBefore: nextDays });
        } else if (arg === 'time') {
          const times = ['09:00', '12:00', '18:00', '21:00'];
          const cur = user.remindTime || '12:00';
          const nextTime = times[(times.indexOf(cur) + 1) % times.length];
          await setUserCyclePrefs(user, { remindTime: nextTime });
        } else if (arg === 'discreet') {
          await setUserCyclePrefs(user, { discreet: !(user.discreet !== false) });
        }
        await answerCb(callbackQuery.id);
        await renderStep('clue_reminder', user, chatId, false, messageId);
        return;
      }

      const todayISO = getUserToday(user);
      const advanceAfterPeriodDate = async () => {
        const shouldAskCycleLen =
          user.periodFrequency !== 'irregular' &&
          user.periodFrequency !== 'none' &&
          user.mode !== 'pregnancy' &&
          user.mode !== 'contraception' &&
          user.mode !== 'postpartum';
        if (shouldAskCycleLen) {
          await updateOnboardingStep(user, 'cycle_length');
          await renderStep('cycle_length', user, chatId, false, messageId);
          return;
        }
        await updateOnboardingStep(user, 'done');
        await safeDelete(chatId, messageId);
        await renderStep('done', user, chatId);
      };

      if (action === 'pdate') {
        await answerCb(callbackQuery.id);
        if (arg === 'today') {
          await logPeriodStart(user, todayISO);
          await advanceAfterPeriodDate();
          return;
        }
        if (arg === 'yesterday') {
          const yest = formatISODate(addDays(parseISODate(todayISO), -1));
          await logPeriodStart(user, yest);
          await advanceAfterPeriodDate();
          return;
        }
        if (arg === 'calendar') {
          const todayDate = parseISODate(todayISO);
          await safeEditOrSend(
            chatId,
            messageId,
            isFa ? '📅 <b>یک تاریخ انتخاب کنید:</b>' : '📅 <b>Pick a date:</b>',
            calendarKeyboard(todayDate.getUTCFullYear(), todayDate.getUTCMonth() + 1, todayISO, lang),
          );
          return;
        }
        if (arg === 'unknown') {
          await updateOnboardingStep(user, 'approx_date');
          await renderStep('approx_date', user, chatId, false, messageId);
          return;
        }
        if (arg === 'not_tracking') {
          await setUserCyclePrefs(user, { predictionsPaused: true });
          await updateOnboardingStep(user, 'done');
          await safeDelete(chatId, messageId);
          await renderStep('done', user, chatId);
          return;
        }
      }

      if (action === 'cal_nav') {
        await answerCb(callbackQuery.id);
        const navYear = parseInt(parts[2], 10);
        const navMonth = parseInt(parts[3], 10);
        await safeEditOrSend(
          chatId,
          messageId,
          isFa ? '📅 <b>یک تاریخ انتخاب کنید:</b>' : '📅 <b>Pick a date:</b>',
          calendarKeyboard(navYear, navMonth, todayISO, lang),
        );
        return;
      }

      if (action === 'cal' && arg === 'noop') {
        await answerCb(callbackQuery.id);
        return;
      }

      if (action === 'pdate_pick') {
        const chosenISO = arg;
        if (chosenISO > todayISO) {
          await answerCb(callbackQuery.id, copy.futureDateError, true);
          return;
        }
        await answerCb(callbackQuery.id, isFa ? 'تاریخ ثبت شد ✅' : 'Date logged ✅');
        await logPeriodStart(user, chosenISO);
        await advanceAfterPeriodDate();
        return;
      }

      if (action === 'approx') {
        await answerCb(callbackQuery.id);
        let daysAgo = 14;
        if (arg !== 'placeholder') {
          daysAgo = parseInt(arg, 10) || 14;
        }
        const approxDate = formatISODate(addDays(parseISODate(todayISO), -daysAgo));
        await setUserCyclePrefs(user, { isApproximatePeriod: true });
        await logPeriodStart(user, approxDate, { isApproximate: true });
        await advanceAfterPeriodDate();
        return;
      }

      if (action === 'clen') {
        await answerCb(callbackQuery.id);
        const fromSettings = user.onboardingStep === 'done';
        if (arg === 'other') {
          if (fromSettings) {
            await setFsm(user, 'awaiting_cycle_length', {});
            await safeEditOrSend(
              chatId,
              messageId,
              copy.cycleLengthOtherPrompt,
              cancelPromptKeyboard('menu:settings', lang),
            );
          } else {
            await updateOnboardingStep(user, 'cycle_length_other');
            await renderStep('cycle_length_other', user, chatId, false, messageId);
          }
          return;
        }

        if (arg === 'irregular') {
          await setUserCyclePrefs(user, { periodFrequency: 'irregular', typicalCycleLength: null });
        } else if (arg === 'placeholder') {
          await setUserCyclePrefs(user, { typicalCycleLength: null });
        } else {
          const parsed = parseInt(arg, 10);
          const len = !Number.isNaN(parsed) && parsed >= 15 && parsed <= 90 ? parsed : 28;
          const prefs = { typicalCycleLength: len };
          if (user.periodFrequency === 'irregular') {
            prefs.periodFrequency = 'regular';
          }
          await setUserCyclePrefs(user, prefs);
        }

        if (user.pushOn) {
          const periodsList = await getUserPeriods(user.id);
          await syncSchedule(user, predictCycleForUser(periodsList, user)).catch(() => {});
        }

        if (fromSettings) {
          await safeEditOrSend(chatId, messageId, copy.settingsMenu, settingsKeyboard(user));
        } else {
          await updateOnboardingStep(user, 'done');
          await safeDelete(chatId, messageId);
          await renderStep('done', user, chatId);
        }
        return;
      }

      if (action === 'remind') {
        const enabled = arg === 'yes';
        if (enabled) {
          const nowIso = new Date().toISOString();
          await setUserCyclePrefs(user, {
            remindersOn: true,
            pushOn: true,
            pushConsentAt: user.pushConsentAt || nowIso,
            pushConsentVersion: '1.0',
          });
          await syncSchedule(user, null).catch(() => {});
        } else {
          await setUserCyclePrefs(user, { remindersOn: false, pushOn: false });
        }

        if (user.periodFrequency === 'none' || user.mode === 'pregnancy') {
          await updateOnboardingStep(user, 'done');
          await answerCb(callbackQuery.id, isFa ? 'راه‌اندازی کامل شد 🎉' : 'Setup complete 🎉');
          await safeDelete(chatId, messageId);
          await renderStep('done', user, chatId);
          return;
        }

        await answerCb(callbackQuery.id, enabled ? (isFa ? 'یادآور روشن شد 🔔' : 'Reminders enabled 🔔') : undefined);
        await updateOnboardingStep(user, 'period_date');
        await renderStep('period_date', user, chatId, false, messageId);
        return;
      }

      await answerCb(callbackQuery.id);
      return;
    }

    // ----------------------------------------------------
    // 7. Direct Period Quick Logging Callbacks (Consent Guarded)
    // ----------------------------------------------------
    if (data.startsWith('pstart_') || data.startsWith('pend_')) {
      if (!user.consentAt) {
        await answerCb(callbackQuery.id);
        await safeSendMessage({
          chat_id: chatId,
          text: copy.needConsent,
          parse_mode: 'HTML',
        });
        return;
      }
    }

    if (data.startsWith('pstart_')) {
      const dateISO = data.slice(7);
      if (dateISO === 'custom') {
        await answerCb(callbackQuery.id);
        const today = getUserToday(user);
        await safeEditOrSend(
          chatId,
          messageId,
          isFa ? '📅 <b>از تاریخ‌های اخیر انتخاب کنید:</b>' : '📅 <b>Select from recent dates:</b>',
          recentDatesKeyboard('pstart', today, 14, lang),
        );
        return;
      }

      try {
        const { period, promptGap, gapDays, pendingGap, alreadyLogged } = await logPeriodStart(user, dateISO);
        await answerCb(
          callbackQuery.id,
          alreadyLogged
            ? (isFa ? 'قبلاً ثبت شده بود ℹ️' : 'Already logged ℹ️')
            : (isFa ? 'شروع پریود ثبت شد ✅' : 'Period start saved ✅'),
        );
        const formatted = formatLocalizedDate(period.startDate, lang, true);
        let replyText = alreadyLogged
          ? (isFa
              ? `ℹ️ شروع پریود برای تاریخ <b>${formatted}</b> قبلاً ثبت شده بود.`
              : `ℹ️ Period start was already logged for <b>${formatted}</b>.`)
          : (isFa
              ? `✅ <b>شروع پریود برای تاریخ ${formatted} ثبت شد.</b>`
              : `✅ <b>Period start logged for ${formatted}.</b>`);

        if (promptGap) {
          replyText += isFa
            ? `\n\nℹ️ <i>توجه: فاصله کوتاه ${toPersianDigits(gapDays)} روز از پریود قبلی. فاصله‌های کمتر از ۳ روز معمولاً یک چرخه پیوسته محسوب می‌شوند.</i>`
            : `\n\nℹ️ <i>Notice: short gap of ${gapDays} day(s) since previous period. Gaps under 3 days are typically treated as one continuous cycle.</i>`;
        }
        if (pendingGap && !alreadyLogged) {
          const gapCard = formatGapQuestionCard(user, pendingGap);
          await safeEditOrSend(
            chatId,
            messageId,
            `${replyText}\n➖➖➖➖➖➖➖➖➖➖\n${gapCard.text}`,
            gapCard.reply_markup,
          );
          return;
        }
        const [periodsList, dailyLogs] = await Promise.all([
          getUserPeriods(user.id),
          getUserDailyLogs(user.id),
        ]);
        const todayStr = getUserToday(user);
        const todayLog = await getDailyLog(user.id, todayStr);
        await safeDelete(chatId, messageId);
        await sendHome(chatId, user, periodsList, todayLog, todayStr, { prefix: replyText, dailyLogs });
      } catch (err) {
        const errMsg = getLocalizedDomainError(err, lang, 'Could not log period start.', 'امکان ثبت تاریخ شروع وجود نداشت.');
        await answerCb(callbackQuery.id, errMsg, true);
        await safeEditOrSend(
          chatId,
          messageId,
          `⚠️ ${escapeHtml(errMsg)}`,
          { inline_keyboard: [homeBackRow(lang)] },
        );
      }
      return;
    }

    if (data.startsWith('gap_yes:') || data.startsWith('gap_no:') || data.startsWith('gap_unk:') || data.startsWith('gap_pick:')) {
      const parts = data.split(':');
      const action = parts[0];
      const periodId = Number(parts[1]);
      if (action === 'gap_pick') {
        await answerCb(callbackQuery.id);
        await setFsm(user, 'awaiting_gap_date', { periodId });
        await safeEditOrSend(
          chatId,
          messageId,
          isFa
            ? '📅 تاریخ تقریبی شروع پریود میانی را به فرمت <code>YYYY-MM-DD</code> ارسال کنید (مثلاً <code>2026-10-15</code>):'
            : '📅 Send the approximate start date of the missed period in <code>YYYY-MM-DD</code> format (e.g. <code>2026-10-15</code>):',
          cancelPromptKeyboard('prompt:cancel', lang),
        );
        return;
      }

      try {
        let prefix;
        if (action === 'gap_yes') {
          const approxIso = parts[2];
          await resolvePeriodGap(user, periodId, 'missed_confirmed', approxIso);
          const disp = formatLocalizedDate(approxIso, lang, true);
          prefix = isFa
            ? `✅ پریود از قلم‌افتاده به‌صورت تقریبی (${disp}) ثبت شد و آمار به‌روزرسانی گردید.`
            : `✅ Missed period logged as approximate (${disp}) and statistics updated.`;
        } else if (action === 'gap_no') {
          await resolvePeriodGap(user, periodId, 'none_missed');
          prefix = isFa
            ? `✅ ثبت شد: این فاصله طولانی وارد آمار چرخه می‌شود.`
            : `✅ Noted: this longer cycle is now included in your statistics.`;
        } else {
          await resolvePeriodGap(user, periodId, 'unknown');
          prefix = isFa
            ? `✅ ثبت شد: این فاصله نامشخص از محاسبه آمار کنار گذاشته می‌شود.`
            : `✅ Noted: this uncertain interval stays excluded from your statistics.`;
        }
        await answerCb(callbackQuery.id, isFa ? 'ثبت شد ✅' : 'Saved ✅');
        const [periodsList, dailyLogs] = await Promise.all([
          getUserPeriods(user.id),
          getUserDailyLogs(user.id),
        ]);
        const todayStr = getUserToday(user);
        const todayLog = await getDailyLog(user.id, todayStr);
        await safeDelete(chatId, messageId);
        await sendHome(chatId, user, periodsList, todayLog, todayStr, { prefix, dailyLogs });
      } catch (err) {
        const errMsg = getLocalizedDomainError(err, lang, 'Could not save response.', 'امکان ذخیره پاسخ وجود نداشت.');
        await answerCb(callbackQuery.id, errMsg, true);
      }
      return;
    }

    if (data.startsWith('pend_')) {
      const dateISO = data.slice(5);
      if (dateISO === 'custom') {
        await answerCb(callbackQuery.id);
        const today = getUserToday(user);
        await safeEditOrSend(
          chatId,
          messageId,
          isFa ? '📅 <b>از تاریخ‌های اخیر انتخاب کنید:</b>' : '📅 <b>Select from recent dates:</b>',
          recentDatesKeyboard('pend', today, 14, lang),
        );
        return;
      }

      try {
        const { period, warning } = await logPeriodEnd(user, dateISO);
        await answerCb(callbackQuery.id, isFa ? 'پایان پریود ثبت شد ✅' : 'Period end saved ✅');
        const formatted = formatLocalizedDate(period.endDate, lang, true);
        let replyText = isFa
          ? `✅ <b>پایان پریود برای تاریخ ${formatted} ثبت شد.</b>`
          : `✅ <b>Period end logged for ${formatted}.</b>`;
        if (warning) {
          replyText += `\n\nℹ️ <i>${escapeHtml(warning)}</i>`;
        }
        const periodsList = await getUserPeriods(user.id);
        const todayStr = getUserToday(user);
        const todayLog = await getDailyLog(user.id, todayStr);
        await safeDelete(chatId, messageId);
        await sendHome(chatId, user, periodsList, todayLog, todayStr, { prefix: replyText });
      } catch (err) {
        const errMsg = getLocalizedDomainError(err, lang, 'Could not log period end.', 'امکان ثبت تاریخ پایان وجود نداشت.');
        await answerCb(callbackQuery.id, errMsg, true);
        await safeEditOrSend(
          chatId,
          messageId,
          `⚠️ ${escapeHtml(errMsg)}`,
          { inline_keyboard: [homeBackRow(lang)] },
        );
      }
      return;
    }

    // ----------------------------------------------------
    // 8. History Calendar, Wizard & Period Edit/Delete
    // ----------------------------------------------------
    if (data.startsWith('hist:page:')) {
      await answerCb(callbackQuery.id);
      const page = parseInt(data.slice(10), 10) || 0;
      const periods = await getUserPeriods(user.id);
      const todayStr = getUserToday(user);
      const card = formatHistoryCard(periods, todayStr, page, lang, user);
      await safeEditOrSend(chatId, messageId, card.text, card.reply_markup);
      return;
    }

    if (data.startsWith('hist:view:')) {
      const periodId = parseInt(data.slice(10), 10);
      const period = await getPeriodById(user.id, periodId);
      if (!period) {
        await answerCb(callbackQuery.id, isFa ? '⚠️ دوره یافت نشد.' : '⚠️ Period entry not found.', true);
        return;
      }
      await answerCb(callbackQuery.id);
      const card = formatPeriodDetailCard(period, lang);
      await safeEditOrSend(chatId, messageId, card.text, card.reply_markup);
      return;
    }

    if (data.startsWith('hist:toggle_approx:')) {
      const periodId = parseInt(data.slice(19), 10);
      const period = await getPeriodById(user.id, periodId);
      if (period) {
        const updated = await updatePeriod(user.id, periodId, { isApproximate: !period.isApproximate });
        await answerCb(
          callbackQuery.id,
          updated.isApproximate
            ? (isFa ? '🔄 علامت‌گذاری به‌عنوان تقریبی ~' : '🔄 Marked approximate ~')
            : (isFa ? 'علامت‌گذاری به‌عنوان دقیق ✅' : 'Marked exact ✅'),
        );
        const card = formatPeriodDetailCard(updated, lang);
        await safeEditOrSend(chatId, messageId, card.text, card.reply_markup);
      } else {
        await answerCb(callbackQuery.id);
      }
      return;
    }

    if (data.startsWith('hist:del_confirm:')) {
      await answerCb(callbackQuery.id);
      const periodId = parseInt(data.slice(16), 10);
      const period = await getPeriodById(user.id, periodId);
      if (period) {
        const card = formatPeriodDeleteConfirmCard(period, lang);
        await safeEditOrSend(chatId, messageId, card.text, card.reply_markup);
      }
      return;
    }

    if (data.startsWith('hist:del_do:')) {
      const periodId = parseInt(data.slice(12), 10);
      await deletePeriod(user.id, periodId);
      await answerCb(callbackQuery.id, isFa ? '✅ دوره حذف شد.' : '✅ Period deleted.');
      const periods = await getUserPeriods(user.id);
      const todayStr = getUserToday(user);
      const card = formatHistoryCard(periods, todayStr, 0, lang, user);
      await safeEditOrSend(chatId, messageId, card.text, card.reply_markup);
      return;
    }

    if (data === 'hist:add_wizard') {
      await answerCb(callbackQuery.id);
      const today = getUserToday(user);
      await safeEditOrSend(
        chatId,
        messageId,
        isFa
          ? '➕ <b>افزودن دوره گذشته</b>\n\nاین پریود چه روزی شروع شد؟'
          : '➕ <b>Add Past Period Wizard</b>\n\nWhen did this past period start?',
        quickDateKeyboard('hist_wiz_start', today, lang),
      );
      return;
    }

    if (data === 'hist:cal_noop') {
      await answerCb(callbackQuery.id);
      return;
    }

    if (data.startsWith('hist:wiz_cal:')) {
      await answerCb(callbackQuery.id);
      const parts = data.split(':');
      const navYear = parseInt(parts[2], 10);
      const navMonth = parseInt(parts[3], 10);
      const todayISO = getUserToday(user);
      await safeEditOrSend(
        chatId,
        messageId,
        isFa ? '📅 <b>تاریخ شروع پریود گذشته را انتخاب کنید:</b>' : '📅 <b>Select past period start date:</b>',
        calendarKeyboard(navYear, navMonth, todayISO, lang, {
          navPrefix: 'hist:wiz_cal',
          pickPrefix: 'hist:wiz_pick',
          backCallback: 'hist:add_wizard',
          noopCallback: 'hist:cal_noop',
        }),
      );
      return;
    }

    if (data.startsWith('hist:wiz_pick:')) {
      const sDate = data.slice(14);
      const todayISO = getUserToday(user);
      if (sDate > todayISO) {
        await answerCb(callbackQuery.id, copy.futureDateError, true);
        return;
      }
      await answerCb(callbackQuery.id);
      const dStr = formatLocalizedDate(sDate, lang, true);
      await safeEditOrSend(
        chatId,
        messageId,
        isFa
          ? `➕ <b>افزودن دوره گذشته</b>\n\nتاریخ شروع: <b>${dStr}</b>\n\nخونریزی چند روز طول کشید؟`
          : `➕ <b>Add Past Period Wizard</b>\n\nStart date: <b>${dStr}</b>\n\nHow many days did bleeding last?`,
        wizardDurationKeyboard(sDate, user.typicalPeriodLength || 5, lang),
      );
      return;
    }

    if (data.startsWith('hist_wiz_start_')) {
      await answerCb(callbackQuery.id);
      const sDate = data.slice(15);
      if (sDate === 'custom') {
        const todayISO = getUserToday(user);
        const todayDate = parseISODate(todayISO);
        await safeEditOrSend(
          chatId,
          messageId,
          isFa ? '📅 <b>تاریخ شروع پریود گذشته را انتخاب کنید:</b>' : '📅 <b>Select past period start date:</b>',
          calendarKeyboard(todayDate.getUTCFullYear(), todayDate.getUTCMonth() + 1, todayISO, lang, {
            navPrefix: 'hist:wiz_cal',
            pickPrefix: 'hist:wiz_pick',
            backCallback: 'hist:add_wizard',
            noopCallback: 'hist:cal_noop',
          }),
        );
        return;
      }
      const dStr = formatLocalizedDate(sDate, lang, true);
      await safeEditOrSend(
        chatId,
        messageId,
        isFa
          ? `➕ <b>افزودن دوره گذشته</b>\n\nتاریخ شروع: <b>${dStr}</b>\n\nخونریزی چند روز طول کشید؟`
          : `➕ <b>Add Past Period Wizard</b>\n\nStart date: <b>${dStr}</b>\n\nHow many days did bleeding last?`,
        wizardDurationKeyboard(sDate, user.typicalPeriodLength || 5, lang),
      );
      return;
    }

    if (data.startsWith('hist:wiz_end:')) {
      const parts = data.slice(13).split(':');
      const sDate = parts[0];
      const endChoice = parts[1];
      const todayStr = getUserToday(user);
      const isApprox = endChoice === 'approx';
      const eDate = isApprox || endChoice > todayStr ? null : endChoice;

      try {
        await addHistoricalPeriod(user.id, sDate, eDate, isApprox, 'history_wizard', todayStr);
        await answerCb(callbackQuery.id, isFa ? '✅ دوره گذشته اضافه شد!' : '✅ Past period added!');
      } catch (err) {
        await answerCb(callbackQuery.id, `⚠️ ${getLocalizedDomainError(err, lang, 'Could not add period.', 'خطا در افزودن دوره.')}`, true);
      }

      const periods = await getUserPeriods(user.id);
      const card = formatHistoryCard(periods, todayStr, 0, lang, user);
      await safeEditOrSend(chatId, messageId, card.text, card.reply_markup);
      return;
    }

    if (data.startsWith('hist:edit_start:')) {
      await answerCb(callbackQuery.id);
      const periodId = data.slice(16);
      const today = getUserToday(user);
      await safeEditOrSend(
        chatId,
        messageId,
        isFa
          ? '✏️ <b>تغییر تاریخ شروع پریود</b>\nتاریخ جدید را انتخاب کنید:'
          : '✏️ <b>Change Period Start Date</b>\nSelect new start date:',
        quickDateKeyboard(`hist_edit_s_${periodId}`, today, lang),
      );
      return;
    }

    if (data.startsWith('hist:es_cal:')) {
      await answerCb(callbackQuery.id);
      const parts = data.split(':');
      const periodId = parts[2];
      const navYear = parseInt(parts[3], 10);
      const navMonth = parseInt(parts[4], 10);
      const todayISO = getUserToday(user);
      await safeEditOrSend(
        chatId,
        messageId,
        isFa ? '📅 <b>تاریخ جدید شروع را انتخاب کنید:</b>' : '📅 <b>Select new start date:</b>',
        calendarKeyboard(navYear, navMonth, todayISO, lang, {
          navPrefix: `hist:es_cal:${periodId}`,
          pickPrefix: `hist:es_pick:${periodId}`,
          backCallback: `hist:edit_start:${periodId}`,
          noopCallback: 'hist:cal_noop',
        }),
      );
      return;
    }

    if (data.startsWith('hist:es_pick:')) {
      const rest = data.slice(13);
      const colonIdx = rest.indexOf(':');
      const periodId = parseInt(rest.slice(0, colonIdx), 10);
      const dateISO = rest.slice(colonIdx + 1);
      const todayISO = getUserToday(user);

      try {
        const updated = await updatePeriod(user.id, periodId, { startDate: dateISO }, todayISO);
        await answerCb(callbackQuery.id, isFa ? 'تاریخ شروع ویرایش شد ✅' : 'Start date updated ✅');
        const card = formatPeriodDetailCard(updated, lang);
        const prefix = isFa ? '✅ تاریخ شروع به‌روزرسانی شد.' : '✅ Start date updated.';
        await safeEditOrSend(chatId, messageId, `${prefix}\n\n${card.text}`, card.reply_markup);
      } catch (err) {
        await answerCb(callbackQuery.id, `⚠️ ${getLocalizedDomainError(err, lang, 'Invalid date', 'تاریخ نامعتبر')}`, true);
      }
      return;
    }

    if (data.startsWith('hist_edit_s_')) {
      const rest = data.slice(12);
      const underIdx = rest.indexOf('_');
      const periodId = parseInt(rest.slice(0, underIdx), 10);
      const dateISO = rest.slice(underIdx + 1);
      const todayISO = getUserToday(user);
      if (dateISO === 'custom') {
        await answerCb(callbackQuery.id);
        const todayDate = parseISODate(todayISO);
        await safeEditOrSend(
          chatId,
          messageId,
          isFa ? '📅 <b>تاریخ جدید شروع را انتخاب کنید:</b>' : '📅 <b>Select new start date:</b>',
          calendarKeyboard(todayDate.getUTCFullYear(), todayDate.getUTCMonth() + 1, todayISO, lang, {
            navPrefix: `hist:es_cal:${periodId}`,
            pickPrefix: `hist:es_pick:${periodId}`,
            backCallback: `hist:edit_start:${periodId}`,
            noopCallback: 'hist:cal_noop',
          }),
        );
        return;
      }

      try {
        const updated = await updatePeriod(user.id, periodId, { startDate: dateISO }, todayISO);
        await answerCb(callbackQuery.id, isFa ? 'تاریخ شروع ویرایش شد ✅' : 'Start date updated ✅');
        const card = formatPeriodDetailCard(updated, lang);
        const prefix = isFa ? '✅ تاریخ شروع به‌روزرسانی شد.' : '✅ Start date updated.';
        await safeEditOrSend(chatId, messageId, `${prefix}\n\n${card.text}`, card.reply_markup);
      } catch (err) {
        await answerCb(callbackQuery.id, `⚠️ ${getLocalizedDomainError(err, lang, 'Invalid date', 'تاریخ نامعتبر')}`, true);
      }
      return;
    }

    if (data.startsWith('hist:edit_end:')) {
      await answerCb(callbackQuery.id);
      const periodId = data.slice(14);
      const today = getUserToday(user);
      await safeEditOrSend(
        chatId,
        messageId,
        isFa
          ? '✏️ <b>تغییر تاریخ پایان پریود</b>\nتاریخ جدید را انتخاب کنید:'
          : '✏️ <b>Change Period End Date</b>\nSelect new end date:',
        quickDateKeyboard(`hist_edit_e_${periodId}`, today, lang),
      );
      return;
    }

    if (data.startsWith('hist:ee_cal:')) {
      await answerCb(callbackQuery.id);
      const parts = data.split(':');
      const periodId = parts[2];
      const navYear = parseInt(parts[3], 10);
      const navMonth = parseInt(parts[4], 10);
      const todayISO = getUserToday(user);
      await safeEditOrSend(
        chatId,
        messageId,
        isFa ? '📅 <b>تاریخ جدید پایان را انتخاب کنید:</b>' : '📅 <b>Select new end date:</b>',
        calendarKeyboard(navYear, navMonth, todayISO, lang, {
          navPrefix: `hist:ee_cal:${periodId}`,
          pickPrefix: `hist:ee_pick:${periodId}`,
          backCallback: `hist:edit_end:${periodId}`,
          noopCallback: 'hist:cal_noop',
        }),
      );
      return;
    }

    if (data.startsWith('hist:ee_pick:')) {
      const rest = data.slice(13);
      const colonIdx = rest.indexOf(':');
      const periodId = parseInt(rest.slice(0, colonIdx), 10);
      const dateISO = rest.slice(colonIdx + 1);
      const todayISO = getUserToday(user);

      try {
        const updated = await updatePeriod(user.id, periodId, { endDate: dateISO }, todayISO);
        await answerCb(callbackQuery.id, isFa ? 'تاریخ پایان ویرایش شد ✅' : 'End date updated ✅');
        const card = formatPeriodDetailCard(updated, lang);
        const prefix = isFa ? '✅ تاریخ پایان به‌روزرسانی شد.' : '✅ End date updated.';
        await safeEditOrSend(chatId, messageId, `${prefix}\n\n${card.text}`, card.reply_markup);
      } catch (err) {
        await answerCb(callbackQuery.id, `⚠️ ${getLocalizedDomainError(err, lang, 'Invalid date', 'تاریخ نامعتبر')}`, true);
      }
      return;
    }

    if (data.startsWith('hist_edit_e_')) {
      const rest = data.slice(12);
      const underIdx = rest.indexOf('_');
      const periodId = parseInt(rest.slice(0, underIdx), 10);
      const dateISO = rest.slice(underIdx + 1);
      const todayISO = getUserToday(user);
      if (dateISO === 'custom') {
        await answerCb(callbackQuery.id);
        const todayDate = parseISODate(todayISO);
        await safeEditOrSend(
          chatId,
          messageId,
          isFa ? '📅 <b>تاریخ جدید پایان را انتخاب کنید:</b>' : '📅 <b>Select new end date:</b>',
          calendarKeyboard(todayDate.getUTCFullYear(), todayDate.getUTCMonth() + 1, todayISO, lang, {
            navPrefix: `hist:ee_cal:${periodId}`,
            pickPrefix: `hist:ee_pick:${periodId}`,
            backCallback: `hist:edit_end:${periodId}`,
            noopCallback: 'hist:cal_noop',
          }),
        );
        return;
      }

      try {
        const updated = await updatePeriod(user.id, periodId, { endDate: dateISO }, todayISO);
        await answerCb(callbackQuery.id, isFa ? 'تاریخ پایان ویرایش شد ✅' : 'End date updated ✅');
        const card = formatPeriodDetailCard(updated, lang);
        const prefix = isFa ? '✅ تاریخ پایان به‌روزرسانی شد.' : '✅ End date updated.';
        await safeEditOrSend(chatId, messageId, `${prefix}\n\n${card.text}`, card.reply_markup);
      } catch (err) {
        await answerCb(callbackQuery.id, `⚠️ ${getLocalizedDomainError(err, lang, 'Invalid date', 'تاریخ نامعتبر')}`, true);
      }
      return;
    }

    // ----------------------------------------------------
    // 8. Partner Sharing Callbacks (partner:*)
    // ----------------------------------------------------
    if (data === 'partner:create') {
      const share = await createOrRotatePartnerShare(user);
      await answerCb(callbackQuery.id, isFa ? 'کد جدید ساخته شد 🔗' : 'Share code created 🔗');
      const card = formatPartnerShareManageCard(user, share);
      await safeEditOrSend(chatId, messageId, card.text, card.reply_markup);
      return;
    }

    if (data === 'partner:revoke') {
      await revokePartnerShare(user);
      await answerCb(callbackQuery.id, isFa ? 'دسترسی لغو شد 🗑' : 'Access revoked 🗑');
      const card = formatPartnerShareManageCard(user, null);
      await safeEditOrSend(chatId, messageId, card.text, card.reply_markup);
      return;
    }

    if (data === 'partner:refresh') {
      await answerCb(callbackQuery.id, isFa ? 'به‌روزرسانی شد 🔄' : 'Refreshed 🔄');
      const viewed = await getPartnerViewedCycle(user.tgId);
      const card = viewed
        ? formatPartnerViewerCard(user, viewed.owner, viewed.ownerPeriods, getUserToday(viewed.owner))
        : formatPartnerViewerCard(user, null, []);
      await safeEditOrSend(chatId, messageId, card.text, card.reply_markup);
      return;
    }

    if (data === 'partner:enter_code') {
      await answerCb(callbackQuery.id);
      await updateOnboardingStep(user, 'partner_code');
      await safeEditOrSend(chatId, messageId, copy.partnerCodePrompt, partnerCodePromptKeyboard(lang));
      return;
    }

    if (data === 'partner:switch_self') {
      await unlinkPartnerView(user.tgId);
      if (!user.consentAt) await grantConsent(user);
      await setUserCyclePrefs(user, {
        remindTime: user.remindTime || '12:00',
        remindDaysBefore: user.remindDaysBefore ?? 1,
      });
      await answerCb(callbackQuery.id, isFa ? 'شروع ردیابی شخصی 🌸' : 'Starting personal tracker 🌸');
      await updateOnboardingStep(user, 'clue_goals');
      await renderStep('clue_goals', user, chatId, false, messageId);
      return;
    }
  } catch (err) {
    console.error(formatSafeErrorLog('callback_query', err));
    if (isBotBlockedError(err)) {
      if (user) await markUserInactive(user);
      return;
    }
    try {
      await answerCb(callbackQuery.id, lang === 'fa' ? '⚠️ خطایی رخ داد' : '⚠️ An error occurred');
    } catch {
      // ignore
    }
    try {
      await safeSendMessage({
        chat_id: chatId,
        text: formatGenericError(err, lang),
        parse_mode: 'HTML',
      });
    } catch {
      // ignore secondary failure
    }
  }
}
