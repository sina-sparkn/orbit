// tgcloud/handlers/message.js — Message handler supporting persistent menu, FSM prompts, commands, and quick capture.

import { api } from 'sdk';
import {
  getOrCreateUser,
  updateOnboardingStep,
  setUserCyclePrefs,
  setUserMode,
  grantConsent,
  updateTimezone,
  upsertDailyLog,
  normalizeBbtToCelsius,
  getUserToday,
  getUserPeriods,
  getUserDailyLogs,
  getDailyLog,
  resolvePeriodGap,
  redeemPartnerShareCode,
  isUpdateProcessed,
  recordProcessedUpdate,
  markUserInactive,
  drainPendingRelayCancellations,
  predictCycleForUser,
  getFsm,
  clearFsm,
} from '../lib/services.js';
import { resolveCityToTimezone } from '../lib/timezone.js';
import {
  t,
  escapeHtml,
  normalizeDigits,
  formatLocalizedDate,
} from '../lib/i18n.js';
import { parseISODate, formatISODate } from '../lib/cycle.js';
import { renderStep } from '../lib/onboarding.js';
import { handleCommand, dispatchMenuAction } from '../lib/command_router.js';
import { matchMenuKey, cancelPromptKeyboard, partnerCodePromptKeyboard, settingsKeyboard } from '../lib/keyboards.js';
import { formatDailyLogCard, formatQuickCaptureCard, formatPartnerViewerCard, sendHome, safeSendMessage } from '../lib/ui.js';
import { parseQuickCapture } from '../lib/nlp.js';
import { syncSchedule } from '../lib/relay.js';
import { formatSafeErrorLog, formatGenericError, isBotBlockedError } from '../lib/errors.js';

export default async function (message, ctx) {
  if (!message || !message.chat) return;

  const chatId = message.chat.id;
  const tgId = message.from?.id || chatId;
  let lang = 'fa';
  let user = null;

  try {
    // 1. Privacy check: Only respond in private chats
    if (message.chat.type && message.chat.type !== 'private') {
      await safeSendMessage({
        chat_id: chatId,
        text: t('fa').privateChatOnly,
        parse_mode: 'HTML',
      });
      return;
    }

    // 2. Update deduplication check
    const updateId = ctx?.update?.update_id;
    if (updateId && (await isUpdateProcessed(updateId))) {
      return;
    }

    user = await getOrCreateUser(tgId);
    if (updateId) {
      await recordProcessedUpdate(updateId, user.id);
    }

    // Best-effort non-blocking drain of any pending remote relay cancellations
    drainPendingRelayCancellations({ maxItems: 3 }).catch(() => {});

    lang = user.lang === 'en' ? 'en' : 'fa';
    const copy = t(lang);

    // 3. Location sharing dropped per privacy rules
    if (message.location) {
      try {
        await api.deleteMessage({ chat_id: chatId, message_id: message.message_id });
      } catch {
        // ignore
      }
      await safeSendMessage({
        chat_id: chatId,
        text: copy.locationDropped,
        parse_mode: 'HTML',
      });
      return;
    }

    const text = (message.text || '').trim();

    // 4. Command Router
    if (text.startsWith('/')) {
      const command = text.split(' ')[0].toLowerCase().replace(/@\w+$/, '');
      const handled = await handleCommand(command, user, chatId, text, message);
      if (handled) return;

      if (user.consentAt && (user.onboardingStep === 'done' || getFsm(user).state)) {
        if (getFsm(user).state) {
          await clearFsm(user);
        }
        await safeSendMessage({
          chat_id: chatId,
          text: copy.unrecognized,
          parse_mode: 'HTML',
        });
        return;
      }
    }

    // 5. Persistent Bottom Reply Keyboard Routing (clears any stale FSM immediately)
    const menuKey = matchMenuKey(text);
    if (menuKey) {
      if (!user.consentAt) {
        await safeSendMessage({
          chat_id: chatId,
          text: copy.needConsent,
          parse_mode: 'HTML',
        });
        return;
      }
      const dispatched = await dispatchMenuAction(menuKey, user, chatId);
      if (dispatched) return;
    }

    // 6. Active runtime FSM capture (daily note, pregnancy due date, postpartum date)
    const fsm = getFsm(user);
    if (fsm.state === 'awaiting_note') {
      const logDate = fsm.data.logDate || getUserToday(user);
      const updatedLog = await upsertDailyLog(user, logDate, { note: text });
      await clearFsm(user);

      const card = formatDailyLogCard(logDate, updatedLog, lang);
      await safeSendMessage({
        chat_id: chatId,
        text: `✅ <b>${lang === 'fa' ? 'یادداشت ذخیره شد' : 'Note saved'}</b> (${formatLocalizedDate(logDate, lang, true)})\n<i>"${escapeHtml(text)}"</i>\n➖➖➖➖➖➖➖➖➖➖\n${card.text}`,
        parse_mode: 'HTML',
        reply_markup: card.reply_markup,
      });
      return;
    }

    if (fsm.state === 'awaiting_bbt') {
      const logDate = fsm.data.logDate || getUserToday(user);
      try {
        const celsius = normalizeBbtToCelsius(text);
        if (celsius === null) throw new Error('empty');
        const updatedLog = await upsertDailyLog(user, logDate, { bbtTemp: celsius });
        await clearFsm(user);

        const card = formatDailyLogCard(logDate, updatedLog, lang);
        await safeSendMessage({
          chat_id: chatId,
          text: card.text,
          parse_mode: 'HTML',
          reply_markup: card.reply_markup,
        });
      } catch {
        await safeSendMessage({
          chat_id: chatId,
          text: copy.bbtInvalid,
          parse_mode: 'HTML',
          reply_markup: cancelPromptKeyboard(`log_open:${logDate}`, lang),
        });
      }
      return;
    }

    if (fsm.state === 'awaiting_due_date') {
      const normalized = normalizeDigits(text);
      const parsedDate = /^\d{4}-\d{2}-\d{2}$/.test(normalized) ? parseISODate(normalized) : null;
      if (parsedDate) {
        const iso = formatISODate(parsedDate);
        await setUserMode(user, 'pregnancy', { pregnancyDueDate: iso });
        await clearFsm(user);
        const periodsList = await getUserPeriods(user.id);
        const todayStr = getUserToday(user);
        const todayLog = await getDailyLog(user.id, todayStr);
        await safeSendMessage({
          chat_id: chatId,
          text: `🤰 <b>${lang === 'fa' ? 'تاریخ زایمان ثبت شد' : 'Due date set'}</b>\n${formatLocalizedDate(iso, lang, true)}`,
          parse_mode: 'HTML',
        });
        await sendHome(chatId, user, periodsList, todayLog, todayStr);
      } else {
        await safeSendMessage({
          chat_id: chatId,
          text: copy.dueDateInvalid,
          parse_mode: 'HTML',
          reply_markup: cancelPromptKeyboard('prompt:cancel', lang),
        });
      }
      return;
    }

    if (fsm.state === 'awaiting_postpartum_date') {
      const normalized = normalizeDigits(text);
      const parsedDate = /^\d{4}-\d{2}-\d{2}$/.test(normalized) ? parseISODate(normalized) : null;
      if (parsedDate) {
        const iso = formatISODate(parsedDate);
        await setUserMode(user, 'postpartum', { postpartumDate: iso });
        await clearFsm(user);
        const periodsList = await getUserPeriods(user.id);
        const todayStr = getUserToday(user);
        const todayLog = await getDailyLog(user.id, todayStr);
        await safeSendMessage({
          chat_id: chatId,
          text: `🍼 <b>${lang === 'fa' ? 'تاریخ زایمان ثبت شد' : 'Delivery date saved'}</b>\n${formatLocalizedDate(iso, lang, true)}`,
          parse_mode: 'HTML',
        });
        await sendHome(chatId, user, periodsList, todayLog, todayStr);
      } else {
        await safeSendMessage({
          chat_id: chatId,
          text: copy.postpartumInvalid,
          parse_mode: 'HTML',
          reply_markup: cancelPromptKeyboard('prompt:cancel', lang),
        });
      }
      return;
    }

    if (fsm.state === 'awaiting_gap_date') {
      const normalized = normalizeDigits(text);
      const parsedDate = /^\d{4}-\d{2}-\d{2}$/.test(normalized) ? parseISODate(normalized) : null;
      if (parsedDate && fsm.data?.periodId) {
        try {
          const iso = formatISODate(parsedDate);
          await resolvePeriodGap(user, fsm.data.periodId, 'missed_confirmed', iso);
          await clearFsm(user);
          const [periodsList, dailyLogs] = await Promise.all([
            getUserPeriods(user.id),
            getUserDailyLogs(user.id),
          ]);
          const todayStr = getUserToday(user);
          const todayLog = await getDailyLog(user.id, todayStr);
          const disp = formatLocalizedDate(iso, lang, true);
          const prefix = lang === 'fa'
            ? `✅ پریود از قلم‌افتاده به‌صورت تقریبی (${disp}) ثبت شد.`
            : `✅ Missed period logged as approximate (${disp}).`;
          await sendHome(chatId, user, periodsList, todayLog, todayStr, { prefix, dailyLogs });
          return;
        } catch {
          // Fall through to retry prompt
        }
      }
      await safeSendMessage({
        chat_id: chatId,
        text: lang === 'fa'
          ? '⚠️ تاریخ نامعتبر است یا بین دو پریود قرار ندارد. فرمت <code>YYYY-MM-DD</code> بفرست.'
          : '⚠️ Invalid date or outside the gap between those two periods. Please send <code>YYYY-MM-DD</code>.',
        parse_mode: 'HTML',
        reply_markup: cancelPromptKeyboard('prompt:cancel', lang),
      });
      return;
    }

    if (fsm.state === 'awaiting_cycle_length') {
      const parsedDays = parseInt(normalizeDigits(text), 10);
      if (!isNaN(parsedDays) && parsedDays >= 20 && parsedDays <= 60) {
        const freq = user.periodFrequency === 'irregular' ? 'regular' : user.periodFrequency;
        await setUserCyclePrefs(user, { typicalCycleLength: parsedDays, periodFrequency: freq });
        await clearFsm(user);
        if (user.pushOn) {
          const periodsList = await getUserPeriods(user.id);
          await syncSchedule(user, periodsList.length ? predictCycleForUser(periodsList, user) : null).catch(() => {});
        }
        await safeSendMessage({
          chat_id: chatId,
          text: copy.settingsMenu,
          parse_mode: 'HTML',
          reply_markup: settingsKeyboard(user),
        });
      } else {
        await safeSendMessage({
          chat_id: chatId,
          text: copy.cycleLengthInvalid,
          parse_mode: 'HTML',
          reply_markup: cancelPromptKeyboard('menu:settings', lang),
        });
      }
      return;
    }

    // 7. Onboarding text inputs
    if (user.onboardingStep === 'partner_code') {
      const redeem = await redeemPartnerShareCode(user, text);
      if (!redeem.ok) {
        await safeSendMessage({
          chat_id: chatId,
          text: redeem.reason === 'self' ? copy.partnerCodeSelf : copy.partnerCodeInvalid,
          parse_mode: 'HTML',
          reply_markup: partnerCodePromptKeyboard(lang),
        });
        return;
      }
      if (!user.consentAt) await grantConsent(user);
      await updateOnboardingStep(user, 'partner_view');
      const card = formatPartnerViewerCard(user, redeem.owner, redeem.ownerPeriods, getUserToday(redeem.owner));
      await safeSendMessage({
        chat_id: chatId,
        text: card.text,
        parse_mode: 'HTML',
        reply_markup: card.reply_markup,
      });
      return;
    }

    if (user.onboardingStep === 'timezone_city_text') {
      const resolved = resolveCityToTimezone(text);
      if (resolved) {
        await updateTimezone(user, resolved);
        await updateOnboardingStep(user, 'clue_reminder');
        await renderStep('clue_reminder', user, chatId);
      } else {
        await safeSendMessage({
          chat_id: chatId,
          text: copy.timezoneInvalidCity,
          parse_mode: 'HTML',
        });
      }
      return;
    }

    if (user.onboardingStep === 'cycle_length_other') {
      const parsedDays = parseInt(normalizeDigits(text), 10);
      if (!isNaN(parsedDays) && parsedDays >= 20 && parsedDays <= 60) {
        const freq = user.periodFrequency === 'irregular' ? 'regular' : user.periodFrequency;
        await setUserCyclePrefs(user, { typicalCycleLength: parsedDays, periodFrequency: freq });
        await updateOnboardingStep(user, 'done');
        await renderStep('done', user, chatId);
      } else {
        await safeSendMessage({
          chat_id: chatId,
          text: copy.cycleLengthInvalid,
          parse_mode: 'HTML',
        });
      }
      return;
    }

    // 8. Mid-onboarding general text: resume current step
    if (user.onboardingStep && user.onboardingStep !== 'done' && !fsm.state) {
      await renderStep(user.onboardingStep, user, chatId, true);
      return;
    }

    // 9. General text from onboarded user: deterministic NLP quick capture or Home Dashboard
    if (user.consentAt) {
      const todayStr = getUserToday(user);
      const parsed = parseQuickCapture(text, todayStr, lang);
      if (parsed.isMatch) {
        await updateOnboardingStep(user, `quick:${JSON.stringify(parsed)}`);
        const card = formatQuickCaptureCard(parsed, lang);
        await safeSendMessage({
          chat_id: chatId,
          text: card.text,
          parse_mode: 'HTML',
          reply_markup: card.reply_markup,
        });
        return;
      }

      const periods = await getUserPeriods(user.id);
      const todayLog = await getDailyLog(user.id, todayStr);
      await sendHome(chatId, user, periods, todayLog, todayStr);
    }
  } catch (err) {
    console.error(formatSafeErrorLog('message', err));
    if (isBotBlockedError(err)) {
      if (user) await markUserInactive(user);
      return;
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
