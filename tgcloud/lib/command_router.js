// tgcloud/lib/command_router.js — Thin command router for bot slash commands.

import { api, InputFile } from 'sdk';
import {
  getUserToday,
  getUserPeriods,
  getDailyLog,
  exportUserData,
  updateOnboardingStep,
} from './services.js';
import {
  computeCycleStats,
  calculateCycleLengths,
  generateSparkline,
  formatDisplayDate,
} from './cycle.js';
import {
  quickDateKeyboard,
  settingsKeyboard,
  confirmationKeyboard,
} from './keyboards.js';
import {
  formatHomeCard,
  formatDailyLogCard,
  formatHistoryCard,
  formatStatusCard,
} from './ui.js';
import { renderStep } from './onboarding.js';
import { MESSAGES, DISCLAIMER_SHORT, escapeHtml } from './i18n.js';

export async function handleCommand(command, user, chatId, text, message) {
  // 1. /start command
  if (command === '/start') {
    if (!user.consentAt || user.onboardingStep === 'welcome') {
      await updateOnboardingStep(user, 'welcome');
      await renderStep('welcome', user, chatId);
      return true;
    }

    if (user.onboardingStep && user.onboardingStep !== 'done') {
      await renderStep(user.onboardingStep, user, chatId, true);
      return true;
    }

    // Fully onboarded user -> Render Home Card
    const todayStr = getUserToday(user);
    const periods = await getUserPeriods(user.id);
    const todayLog = await getDailyLog(user.id, todayStr);
    const card = formatHomeCard(user, periods, todayLog, todayStr);

    await api.sendMessage({
      chat_id: chatId,
      text: card.text,
      parse_mode: 'HTML',
      reply_markup: card.reply_markup,
    });
    return true;
  }

  // Privacy gate: Health commands require consent
  if (!user.consentAt) {
    await api.sendMessage({
      chat_id: chatId,
      text: 'Please send /start to review privacy and provide consent before using Orbit.',
      parse_mode: 'HTML',
    });
    return true;
  }

  // 2. /home
  if (command === '/home') {
    const todayStr = getUserToday(user);
    const periods = await getUserPeriods(user.id);
    const todayLog = await getDailyLog(user.id, todayStr);
    const card = formatHomeCard(user, periods, todayLog, todayStr);

    await api.sendMessage({
      chat_id: chatId,
      text: card.text,
      parse_mode: 'HTML',
      reply_markup: card.reply_markup,
    });
    return true;
  }

  // 3. /status
  if (command === '/status') {
    const periodsList = await getUserPeriods(user.id);
    const todayStr = getUserToday(user);
    const text = formatStatusCard(user, periodsList, todayStr);
    await api.sendMessage({ chat_id: chatId, text, parse_mode: 'HTML' });
    return true;
  }

  // 4. /log
  if (command === '/log') {
    const todayStr = getUserToday(user);
    const currentLog = await getDailyLog(user.id, todayStr);
    const card = formatDailyLogCard(todayStr, currentLog);

    await api.sendMessage({
      chat_id: chatId,
      text: card.text,
      parse_mode: 'HTML',
      reply_markup: card.reply_markup,
    });
    return true;
  }

  // 5. /stats
  if (command === '/stats') {
    const periodsList = await getUserPeriods(user.id);
    if (periodsList.length < 2) {
      await api.sendMessage({
        chat_id: chatId,
        text: '📊 <b>Cycle Statistics</b>\n\nAt least 2 logged periods are needed to compute cycle statistics. Log past periods with /period_start or via /history.',
        parse_mode: 'HTML',
      });
      return true;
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
    return true;
  }

  // 6. /period_start
  if (command === '/period_start') {
    const today = getUserToday(user);
    await api.sendMessage({
      chat_id: chatId,
      text: 'When did your period start?',
      parse_mode: 'HTML',
      reply_markup: quickDateKeyboard('pstart', today),
    });
    return true;
  }

  // 7. /period_end
  if (command === '/period_end') {
    const periodsList = await getUserPeriods(user.id);
    if (periodsList.length === 0) {
      await api.sendMessage({
        chat_id: chatId,
        text: "You haven't logged any period starts yet. Use /period_start first.",
        parse_mode: 'HTML',
      });
      return true;
    }
    const today = getUserToday(user);
    await api.sendMessage({
      chat_id: chatId,
      text: 'When did your period end?',
      parse_mode: 'HTML',
      reply_markup: quickDateKeyboard('pend', today),
    });
    return true;
  }

  // 8. /history
  if (command === '/history') {
    const periodsList = await getUserPeriods(user.id);
    const todayStr = getUserToday(user);
    const card = formatHistoryCard(periodsList, todayStr, 0);

    await api.sendMessage({
      chat_id: chatId,
      text: card.text,
      parse_mode: 'HTML',
      reply_markup: card.reply_markup,
    });
    return true;
  }

  // 9. /settings
  if (command === '/settings') {
    await api.sendMessage({
      chat_id: chatId,
      text: MESSAGES.settings_menu,
      parse_mode: 'HTML',
      reply_markup: settingsKeyboard(user),
    });
    return true;
  }

  // 10. /privacy
  if (command === '/privacy') {
    await api.sendMessage({
      chat_id: chatId,
      text: MESSAGES.privacy_policy,
      parse_mode: 'HTML',
    });
    return true;
  }

  // 11. /export
  if (command === '/export') {
    const data = await exportUserData(user);
    const jsonStr = JSON.stringify(data, null, 2);
    const bytes = new TextEncoder().encode(jsonStr);

    await api.sendDocument({
      chat_id: chatId,
      document: new InputFile(bytes, `orbit_export_${user.tgId}.json`, { type: 'application/json' }),
      caption: '📁 Here is your complete personal health data export in JSON format.',
    });
    return true;
  }

  // 12. /delete_my_data
  if (command === '/delete_my_data') {
    await api.sendMessage({
      chat_id: chatId,
      text: MESSAGES.delete_confirm,
      parse_mode: 'HTML',
      reply_markup: confirmationKeyboard('deldata'),
    });
    return true;
  }

  return false;
}
