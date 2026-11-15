// tgcloud/handlers/message.js — Handles incoming user text messages and commands.

import { api, InputFile } from 'sdk';
import { db } from 'sdk/db';
import { eq } from 'sdk/db';
import { users } from '../schema.js';
import {
  getOrCreateUser,
  getUserToday,
  getUserPeriods,
  getDailyLog,
  exportUserData,
  updateTimezone,
  updateOnboardingStep,
  setUserCyclePrefs,
} from '../lib/services.js';
import {
  computeCycleStats,
  calculateCycleLengths,
  generateSparkline,
  parseISODate,
  formatDisplayDate,
} from '../lib/cycle.js';
import {
  quickDateKeyboard,
  settingsKeyboard,
  confirmationKeyboard,
  dailyLogMenuKeyboard,
} from '../lib/keyboards.js';
import { resolveCityToTimezone } from '../lib/timezone.js';
import { MESSAGES, DISCLAIMER_SHORT, escapeHtml } from '../lib/strings.js';
import { renderStep } from '../lib/onboarding.js';
import { renderStatusCard } from './callback_query.js';
import { formatSafeErrorLog, formatGenericError } from '../lib/errors.js';

export default async function (message, ctx) {
  if (!message || !message.chat) return;

  const chatId = message.chat.id;
  const tgId = message.from?.id || chatId;

  try {
    // Privacy check: Only respond in private chats (refuse in groups/channels)
    if (message.chat.type && message.chat.type !== 'private') {
      await api.sendMessage({
        chat_id: chatId,
        text: 'Orbit is a personal cycle tracking bot designed for privacy. It only works in private 1-on-1 chats.',
        parse_mode: 'HTML',
      });
      return;
    }

    const user = await getOrCreateUser(tgId);

    // 1. Location sharing dropped per privacy & platform rules (Item 8)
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

    // 2. Command Router
    if (text.startsWith('/')) {
      const command = text.split(' ')[0].toLowerCase().replace(/@\w+$/, '');

      // /start command
      if (command === '/start') {
        if (!user.consentAt || user.onboardingStep === 'welcome') {
          await updateOnboardingStep(user, 'welcome');
          await renderStep('welcome', user, chatId);
          return;
        }

        if (user.onboardingStep && user.onboardingStep !== 'done') {
          await renderStep(user.onboardingStep, user, chatId, true);
          return;
        }

        const welcomeBack =
          '👋 <b>Welcome back to Orbit Cycle Tracker</b>\n\n' +
          '• /status — Current cycle day, phase & estimates\n' +
          '• /log — Daily symptoms, flow intensity & mood\n' +
          '• /period_start — Log the start of a period\n' +
          '• /period_end — Log the end of a period\n' +
          '• /history — View past cycle lengths\n' +
          '• /stats — Detailed cycle statistics & variability\n' +
          '• /settings — Timezone, heads-up & preferences\n' +
          '• /privacy — Privacy policy and your rights\n' +
          '• /export — Download all your data as JSON\n' +
          '• /delete_my_data — Permanently erase all records';

        await api.sendMessage({
          chat_id: chatId,
          text: welcomeBack,
          parse_mode: 'HTML',
        });
        return;
      }

      // Health commands require privacy consent
      if (!user.consentAt) {
        await api.sendMessage({
          chat_id: chatId,
          text: 'Please send /start to review privacy and provide consent before using Orbit.',
          parse_mode: 'HTML',
        });
        return;
      }

      // /status (Item 5 & Item 13)
      if (command === '/status') {
        await renderStatusCard(user, chatId);
        return;
      }

      // /log (Item 3)
      if (command === '/log') {
        const todayStr = getUserToday(user);
        const currentLog = await getDailyLog(user.id, todayStr);
        const flowStr = currentLog?.flow ? escapeHtml(currentLog.flow) : '<i>Not logged</i>';
        const symStr = Array.isArray(currentLog?.symptoms) && currentLog.symptoms.length > 0
          ? escapeHtml(currentLog.symptoms.join(', '))
          : '<i>None</i>';
        const moodStr = currentLog?.mood ? escapeHtml(currentLog.mood) : '<i>Not logged</i>';
        const noteStr = currentLog?.note ? `\n\n<b>Note:</b> ${escapeHtml(currentLog.note)}` : '';

        const logMsg =
          `📝 <b>Daily Log · Today (${formatDisplayDate(todayStr)})</b>\n\n` +
          `• <b>Flow:</b> ${flowStr}\n` +
          `• <b>Symptoms:</b> ${symStr}\n` +
          `• <b>Mood:</b> ${moodStr}` +
          noteStr +
          `\n\nTap below to log or edit:`;

        await api.sendMessage({
          chat_id: chatId,
          text: logMsg,
          parse_mode: 'HTML',
          reply_markup: dailyLogMenuKeyboard(todayStr, currentLog),
        });
        return;
      }

      // /stats (Item 3)
      if (command === '/stats') {
        const periodsList = await getUserPeriods(user.id);
        if (periodsList.length < 2) {
          await api.sendMessage({
            chat_id: chatId,
            text: '📊 <b>Cycle Statistics</b>\n\nAt least 2 logged periods are needed to compute cycle statistics. Log past periods with /period_start.',
            parse_mode: 'HTML',
          });
          return;
        }

        const stats = computeCycleStats(periodsList, {
          isTeen: user.isTeen,
          userTypicalLength: user.typicalCycleLength,
        });

        let statsMsg = `📊 <b>Cycle Statistics & Variability</b>\n\n`;
        statsMsg += `• <b>Tracked cycles:</b> ${stats.totalCycleCount}\n`;
        statsMsg += `• <b>Typical cycle length:</b> ~${Math.round(stats.typicalLength)} days\n`;
        if (stats.meanLength != null) {
          statsMsg += `• <b>Average cycle length:</b> ${stats.meanLength.toFixed(1)} days\n`;
        }
        statsMsg += `• <b>Variability:</b> ±${Math.round(stats.spread)} days\n`;
        statsMsg += `• <b>Pattern:</b> ${stats.isRegular ? 'Regular rhythm' : 'Higher variability'}\n\n`;

        if (stats.cycleLengths && stats.cycleLengths.length > 0) {
          statsMsg += `Sparkline: <code>${generateSparkline(stats.cycleLengths)}</code>\n\n`;
        }

        if (stats.regularityNote) {
          statsMsg += `ℹ️ <i>${escapeHtml(stats.regularityNote)}</i>\n\n`;
        }
        statsMsg += `${DISCLAIMER_SHORT}`;

        await api.sendMessage({
          chat_id: chatId,
          text: statsMsg,
          parse_mode: 'HTML',
        });
        return;
      }

      // /period_start
      if (command === '/period_start') {
        const today = getUserToday(user);
        await api.sendMessage({
          chat_id: chatId,
          text: 'When did your period start?',
          parse_mode: 'HTML',
          reply_markup: quickDateKeyboard('pstart', today),
        });
        return;
      }

      // /period_end
      if (command === '/period_end') {
        const periodsList = await getUserPeriods(user.id);
        if (periodsList.length === 0) {
          await api.sendMessage({
            chat_id: chatId,
            text: "You haven't logged any period starts yet. Use /period_start first.",
            parse_mode: 'HTML',
          });
          return;
        }
        const today = getUserToday(user);
        await api.sendMessage({
          chat_id: chatId,
          text: 'When did your period end?',
          parse_mode: 'HTML',
          reply_markup: quickDateKeyboard('pend', today),
        });
        return;
      }

      // /history
      if (command === '/history') {
        const periodsList = await getUserPeriods(user.id);
        if (periodsList.length < 2) {
          await api.sendMessage({
            chat_id: chatId,
            text: MESSAGES.history_empty,
            parse_mode: 'HTML',
          });
          return;
        }

        const lengths = calculateCycleLengths(periodsList);
        let historyMsg = `📜 <b>Cycle History (Recent cycles)</b>\n\n`;
        for (let i = 0; i < lengths.length; i++) {
          const fromD = formatDisplayDate(periodsList[i].startDate, false);
          const toD = formatDisplayDate(periodsList[i + 1].startDate, true);
          const approxTag = periodsList[i].isApproximate ? ' <i>(approx)</i>' : '';
          historyMsg += `• ${fromD} → ${toD}: <b>${lengths[i]} days</b>${approxTag}\n`;
        }
        historyMsg += `\nSparkline: <code>${generateSparkline(lengths)}</code>`;

        await api.sendMessage({
          chat_id: chatId,
          text: historyMsg,
          parse_mode: 'HTML',
        });
        return;
      }

      // /settings
      if (command === '/settings') {
        await api.sendMessage({
          chat_id: chatId,
          text: MESSAGES.settings_menu,
          parse_mode: 'HTML',
          reply_markup: settingsKeyboard(user),
        });
        return;
      }

      // /privacy
      if (command === '/privacy') {
        await api.sendMessage({
          chat_id: chatId,
          text: MESSAGES.privacy_policy,
          parse_mode: 'HTML',
        });
        return;
      }

      // /export
      if (command === '/export') {
        const data = await exportUserData(user);
        const jsonStr = JSON.stringify(data, null, 2);
        const bytes = new TextEncoder().encode(jsonStr);

        await api.sendDocument({
          chat_id: chatId,
          document: new InputFile(bytes, `orbit_export_${tgId}.json`, { type: 'application/json' }),
          caption: '📁 Here is your complete personal health data export in JSON format.',
        });
        return;
      }

      // /delete_my_data (Item 1)
      if (command === '/delete_my_data') {
        await api.sendMessage({
          chat_id: chatId,
          text: MESSAGES.delete_confirm,
          parse_mode: 'HTML',
          reply_markup: confirmationKeyboard('deldata'),
        });
        return;
      }

      // /pause
      if (command === '/pause') {
        await setUserCyclePrefs(user, { remindersOn: false });
        await api.sendMessage({
          chat_id: chatId,
          text: '⏸ Heads-up notices have been paused. Use /settings to re-enable anytime.',
          parse_mode: 'HTML',
        });
        return;
      }

      // /pause_predictions
      if (command === '/pause_predictions') {
        await setUserCyclePrefs(user, { predictionsPaused: true });
        await api.sendMessage({
          chat_id: chatId,
          text: '⏸ Predictions have been paused. Use /resume_predictions to resume.',
          parse_mode: 'HTML',
        });
        return;
      }

      // /resume_predictions
      if (command === '/resume_predictions') {
        await setUserCyclePrefs(user, { predictionsPaused: false });
        await api.sendMessage({
          chat_id: chatId,
          text: '▶️ Predictions have been resumed.',
          parse_mode: 'HTML',
        });
        return;
      }
    }

    // 3. User typed text while in onboarding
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

    // Mid-onboarding general text: resume current step
    if (user.onboardingStep && user.onboardingStep !== 'done') {
      await renderStep(user.onboardingStep, user, chatId, true);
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
