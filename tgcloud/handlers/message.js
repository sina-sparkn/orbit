// tgcloud/handlers/message.js — Thin message handler delegating to command router and UI.

import { api } from 'sdk';
import {
  getOrCreateUser,
  updateOnboardingStep,
  setUserCyclePrefs,
  setUserMode,
  updateTimezone,
  upsertDailyLog,
  getUserToday,
  getUserPeriods,
  getDailyLog,
  isUpdateProcessed,
  recordProcessedUpdate,
} from '../lib/services.js';
import { resolveCityToTimezone } from '../lib/timezone.js';
import { MESSAGES, escapeHtml } from '../lib/i18n.js';
import { formatDisplayDate, parseISODate, formatISODate } from '../lib/cycle.js';
import { renderStep } from '../lib/onboarding.js';
import { handleCommand } from '../lib/command_router.js';
import { formatDailyLogCard, formatQuickCaptureCard, formatHomeCard } from '../lib/ui.js';
import { parseQuickCapture } from '../lib/nlp.js';
import { formatSafeErrorLog, formatGenericError } from '../lib/errors.js';

export default async function (message, ctx) {
  if (!message || !message.chat) return;

  const chatId = message.chat.id;
  const tgId = message.from?.id || chatId;

  try {
    // 1. Privacy check: Only respond in private chats
    if (message.chat.type && message.chat.type !== 'private') {
      await api.sendMessage({
        chat_id: chatId,
        text: 'Orbit is a personal cycle tracking bot designed for privacy. It only works in private 1-on-1 chats.',
        parse_mode: 'HTML',
      });
      return;
    }

    // 2. Update deduplication check
    const updateId = ctx?.update?.update_id;
    if (updateId && (await isUpdateProcessed(updateId))) {
      return;
    }

    const user = await getOrCreateUser(tgId);
    if (updateId) {
      await recordProcessedUpdate(updateId, user.id);
    }

    // 3. Location sharing dropped per privacy rules
    if (message.location) {
      try {
        await api.deleteMessage({ chat_id: chatId, message_id: message.message_id });
      } catch {
        // ignore
      }
      await api.sendMessage({
        chat_id: chatId,
        text: 'Orbit does not use or store GPS location. You can configure your timezone anytime with /settings.',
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

      // Unrecognized command
      if (user.consentAt && user.onboardingStep === 'done') {
        await api.sendMessage({
          chat_id: chatId,
          text: 'Unrecognized command. Send /home for your dashboard or /status for your current cycle state.',
          parse_mode: 'HTML',
        });
        return;
      }
    }

    // 5. Note capture: User was prompted to type a note for a daily log
    if (user.onboardingStep && user.onboardingStep.startsWith('awaiting_note:')) {
      const logDate = user.onboardingStep.replace('awaiting_note:', '');
      const updatedLog = await upsertDailyLog(user, logDate, { note: text });
      await updateOnboardingStep(user, 'done');

      const card = formatDailyLogCard(logDate, updatedLog);
      await api.sendMessage({
        chat_id: chatId,
        text: `✅ <b>Note saved for ${formatDisplayDate(logDate)}:</b>\n<i>"${escapeHtml(text)}"</i>\n\n${card.text}`,
        parse_mode: 'HTML',
        reply_markup: card.reply_markup,
      });
      return;
    }

    // 6. Onboarding text inputs
    if (user.onboardingStep === 'timezone_city_text') {
      const resolved = resolveCityToTimezone(text);
      if (resolved) {
        await updateTimezone(user, resolved);
        await updateOnboardingStep(user, 'period_date');
        await renderStep('period_date', user, chatId);
      } else {
        await api.sendMessage({
          chat_id: chatId,
          text: MESSAGES.onboarding_timezone_invalid_city,
          parse_mode: 'HTML',
        });
      }
      return;
    }

    if (user.onboardingStep === 'cycle_length_other') {
      const parsedDays = parseInt(text, 10);
      if (!isNaN(parsedDays) && parsedDays >= 20 && parsedDays <= 60) {
        await setUserCyclePrefs(user, { typicalCycleLength: parsedDays });
        await updateOnboardingStep(user, 'reminders');
        await renderStep('reminders', user, chatId);
      } else {
        await api.sendMessage({
          chat_id: chatId,
          text: 'Please type a number between 20 and 60 for your typical cycle length in days.',
          parse_mode: 'HTML',
        });
      }
      return;
    }

    if (user.onboardingStep === 'awaiting_due_date') {
      const parsedDate = parseISODate(text);
      if (parsedDate) {
        const iso = formatISODate(parsedDate);
        await setUserMode(user, 'pregnancy', { pregnancyDueDate: iso });
        await updateOnboardingStep(user, 'done');
        const periodsList = await getUserPeriods(user.id);
        const todayStr = getUserToday(user);
        const todayLog = await getDailyLog(user.id, todayStr);
        const card = formatHomeCard(user, periodsList, todayLog, todayStr);
        await api.sendMessage({
          chat_id: chatId,
          text: `🤰 <b>Due date set to ${formatDisplayDate(iso)}!</b>\n\n${card.text}`,
          parse_mode: 'HTML',
          reply_markup: card.reply_markup,
        });
      } else {
        await api.sendMessage({
          chat_id: chatId,
          text: 'Please enter your estimated due date in YYYY-MM-DD format (for example 2027-04-15):',
          parse_mode: 'HTML',
        });
      }
      return;
    }

    // Mid-onboarding general text: resume current step
    if (user.onboardingStep && user.onboardingStep !== 'done') {
      await renderStep(user.onboardingStep, user, chatId, true);
      return;
    }

    // General text from an onboarded user: check natural language quick capture first
    if (user.consentAt) {
      const todayStr = getUserToday(user);
      const parsed = parseQuickCapture(text, todayStr);
      if (parsed.isMatch) {
        await updateOnboardingStep(user, `quick:${JSON.stringify(parsed)}`);
        const card = formatQuickCaptureCard(parsed);
        await api.sendMessage({
          chat_id: chatId,
          text: card.text,
          parse_mode: 'HTML',
          reply_markup: card.reply_markup,
        });
        return;
      }

      await handleCommand('/home', user, chatId, '/home', message);
    }
  } catch (err) {
    console.error(formatSafeErrorLog('message', err));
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
