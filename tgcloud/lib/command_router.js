// tgcloud/lib/command_router.js — Command and persistent menu dispatcher.

import { api, InputFile } from 'sdk';
import {
  getUserToday,
  getUserPeriods,
  getUserDailyLogs,
  getDailyLog,
  exportUserData,
  updateOnboardingStep,
  setUserCyclePrefs,
  grantConsent,
  getOwnedPartnerShare,
  redeemPartnerShareCode,
  getPartnerViewedCycle,
  clearFsm,
  predictCycleForUser,
} from './services.js';
import { parseISODate, getCycleDay, getCyclePhase } from './cycle.js';
import {
  quickDateKeyboard,
  settingsKeyboard,
  confirmationKeyboard,
} from './keyboards.js';
import {
  formatDailyLogCard,
  formatHistoryCard,
  formatStatusView,
  formatStatsCard,
  formatGuideCard,
  formatPrivacyHubCard,
  formatModesCard,
  formatPartnerShareManageCard,
  formatPartnerViewerCard,
  sendHome,
  safeSendMessage,
  sendCycleStatusScreen,
} from './ui.js';
import { ce } from './emoji.js';
import { renderStep } from './onboarding.js';
import { t, escapeHtml } from './i18n.js';
import { CARD_DIVIDER } from './strings.js';
import { getEncryptionStatus } from './crypto.js';
import { syncSchedule, cancelSchedule } from './relay.js';

export async function dispatchMenuAction(actionKey, user, chatId) {
  const lang = user?.lang === 'en' ? 'en' : 'fa';
  const copy = t(lang);
  await clearFsm(user);

  if (actionKey === 'periodStart') {
    const today = getUserToday(user);
    await safeSendMessage({
      chat_id: chatId,
      text: lang === 'fa'
        ? `${ce('drop')} <b>ثبت شروع پریود</b>\n${CARD_DIVIDER}\nپریود چه روزی شروع شد؟`
        : `${ce('drop')} <b>Log Period Start</b>\n${CARD_DIVIDER}\nWhen did your period start?`,
      parse_mode: 'HTML',
      reply_markup: quickDateKeyboard('pstart', today, lang),
    });
    return true;
  }

  if (actionKey === 'periodEnd') {
    const periodsList = await getUserPeriods(user.id);
    if (periodsList.length === 0) {
      await safeSendMessage({
        chat_id: chatId,
        text: lang === 'fa'
          ? `${ce('drop')} هنوز تاریخ شروعی ثبت نشده است. ابتدا دکمه «ثبت شروع پریود» را بزنید.`
          : `${ce('drop')} You haven't logged any period starts yet. Tap Log Period Start first.`,
        parse_mode: 'HTML',
      });
      return true;
    }
    const today = getUserToday(user);
    await safeSendMessage({
      chat_id: chatId,
      text: lang === 'fa'
        ? `🛑 <b>ثبت پایان پریود</b>\n${CARD_DIVIDER}\nپریود چه روزی تمام شد؟`
        : `🛑 <b>Log Period End</b>\n${CARD_DIVIDER}\nWhen did your period end?`,
      parse_mode: 'HTML',
      reply_markup: quickDateKeyboard('pend', today, lang),
    });
    return true;
  }

  if (actionKey === 'dailyLog') {
    const todayStr = getUserToday(user);
    const [currentLog, periodsList] = await Promise.all([
      getDailyLog(user.id, todayStr),
      getUserPeriods(user.id),
    ]);
    let cyclePhaseKey = null;
    if (periodsList.length > 0 && !user.predictionsPaused) {
      const pred = predictCycleForUser(periodsList, user, todayStr);
      const last = periodsList[periodsList.length - 1];
      const cDay = getCycleDay(last.startDate, parseISODate(todayStr));
      const rawPhase = getCyclePhase(cDay, pred, parseISODate(todayStr), last.endDate, user?.typicalPeriodLength);
      if (rawPhase.name.includes('Menstrual')) cyclePhaseKey = 'menstrual';
      else if (rawPhase.name.includes('Ovulatory')) cyclePhaseKey = 'ovulatory';
      else if (rawPhase.name.includes('Fertile')) cyclePhaseKey = 'fertile';
      else if (rawPhase.name.includes('Luteal')) cyclePhaseKey = 'luteal';
    }
    const card = formatDailyLogCard(todayStr, currentLog, lang, {
      trackingCategories: user?.trackingCategories,
      cyclePhaseKey,
    });
    await safeSendMessage({
      chat_id: chatId,
      text: card.text,
      parse_mode: 'HTML',
      reply_markup: card.reply_markup,
    });
    return true;
  }

  if (actionKey === 'cycleHistory' || actionKey === 'cycleStatus') {
    const periodsList = await getUserPeriods(user.id);
    const todayStr = getUserToday(user);
    await sendCycleStatusScreen(chatId, user, periodsList, todayStr);
    return true;
  }

  if (actionKey === 'historyStats') {
    const periodsList = await getUserPeriods(user.id);
    const todayStr = getUserToday(user);
    const card = formatHistoryCard(periodsList, todayStr, 0, lang, user);
    await safeSendMessage({
      chat_id: chatId,
      text: card.text,
      parse_mode: 'HTML',
      reply_markup: card.reply_markup,
    });
    return true;
  }

  if (actionKey === 'modes') {
    const card = formatModesCard(user);
    await safeSendMessage({
      chat_id: chatId,
      text: card.text,
      parse_mode: 'HTML',
      reply_markup: card.reply_markup,
    });
    return true;
  }

  if (actionKey === 'guide') {
    const card = formatGuideCard('overview', lang);
    await safeSendMessage({
      chat_id: chatId,
      text: card.text,
      parse_mode: 'HTML',
      reply_markup: card.reply_markup,
    });
    return true;
  }

  if (actionKey === 'settings') {
    await safeSendMessage({
      chat_id: chatId,
      text: copy.settingsMenu,
      parse_mode: 'HTML',
      reply_markup: settingsKeyboard(user),
    });
    return true;
  }

  if (actionKey === 'privacyData') {
    const encStatus = await getEncryptionStatus();
    const card = formatPrivacyHubCard(user, encStatus);
    await safeSendMessage({
      chat_id: chatId,
      text: card.text,
      parse_mode: 'HTML',
      reply_markup: card.reply_markup,
    });
    return true;
  }

  return false;
}

export async function handleCommand(command, user, chatId, text, message) {
  const lang = user?.lang === 'en' ? 'en' : 'fa';
  const copy = t(lang);

  // 1. /start command (supports deep-link /start share_ORBIT-XYZ)
  if (command === '/start') {
    const startArg = String(text || '').split(/\s+/).slice(1).join(' ').trim();
    if (/^share[_-]/i.test(startArg)) {
      const redeem = await redeemPartnerShareCode(user, startArg);
      if (redeem.ok) {
        if (!user.consentAt) await grantConsent(user);
        await updateOnboardingStep(user, 'partner_view');
        const ownerToday = getUserToday(redeem.owner);
        const card = formatPartnerViewerCard(user, redeem.owner, redeem.ownerPeriods, ownerToday);
        await safeSendMessage({
          chat_id: chatId,
          text: card.text,
          parse_mode: 'HTML',
          reply_markup: card.reply_markup,
        });
        return true;
      }
      await safeSendMessage({
        chat_id: chatId,
        text: redeem.reason === 'self' ? copy.partnerCodeSelf : copy.partnerCodeInvalid,
        parse_mode: 'HTML',
      });
    }

    if (user.onboardingStep === 'partner_view') {
      const viewed = await getPartnerViewedCycle(user.tgId);
      if (viewed) {
        const card = formatPartnerViewerCard(user, viewed.owner, viewed.ownerPeriods, getUserToday(viewed.owner));
        await safeSendMessage({
          chat_id: chatId,
          text: card.text,
          parse_mode: 'HTML',
          reply_markup: card.reply_markup,
        });
        return true;
      }
    }

    if (!user.consentAt || user.onboardingStep === 'welcome') {
      await updateOnboardingStep(user, 'welcome');
      await renderStep('welcome', user, chatId);
      return true;
    }

    if (user.onboardingStep && user.onboardingStep !== 'done' && !user.onboardingStep.startsWith('fsm:') && !user.onboardingStep.startsWith('awaiting_') && !user.onboardingStep.startsWith('quick:')) {
      await renderStep(user.onboardingStep, user, chatId, true);
      return true;
    }

    await clearFsm(user);
    const todayStr = getUserToday(user);
    const periods = await getUserPeriods(user.id);
    const todayLog = await getDailyLog(user.id, todayStr);
    await sendHome(chatId, user, periods, todayLog, todayStr);
    return true;
  }

  // Partner viewer shortcut when viewing shared cycle
  if (user.onboardingStep === 'partner_view' && (command === '/home' || command === '/menu' || command === '/status')) {
    const viewed = await getPartnerViewedCycle(user.tgId);
    const card = viewed
      ? formatPartnerViewerCard(user, viewed.owner, viewed.ownerPeriods, getUserToday(viewed.owner))
      : formatPartnerViewerCard(user, null, []);
    await safeSendMessage({
      chat_id: chatId,
      text: card.text,
      parse_mode: 'HTML',
      reply_markup: card.reply_markup,
    });
    return true;
  }

  // Privacy gate: Health commands require consent
  if (!user.consentAt) {
    await safeSendMessage({
      chat_id: chatId,
      text: copy.needConsent,
      parse_mode: 'HTML',
    });
    return true;
  }

  await clearFsm(user);

  // 2. /home & /menu
  if (command === '/home' || command === '/menu') {
    const todayStr = getUserToday(user);
    const periods = await getUserPeriods(user.id);
    const todayLog = await getDailyLog(user.id, todayStr);
    await sendHome(chatId, user, periods, todayLog, todayStr);
    return true;
  }

  // 3. /status
  if (command === '/status') {
    return dispatchMenuAction('cycleStatus', user, chatId);
  }

  // 4. /log
  if (command === '/log') {
    return dispatchMenuAction('dailyLog', user, chatId);
  }

  // 5. /stats
  if (command === '/stats') {
    const [periodsList, dailyLogsList] = await Promise.all([
      getUserPeriods(user.id),
      getUserDailyLogs(user.id),
    ]);
    const todayStr = getUserToday(user);
    const card = formatStatsCard(user, periodsList, dailyLogsList, todayStr);
    await safeSendMessage({
      chat_id: chatId,
      text: card.text,
      parse_mode: 'HTML',
      reply_markup: card.reply_markup,
    });
    return true;
  }

  // 6. /period_start
  if (command === '/period_start') {
    return dispatchMenuAction('periodStart', user, chatId);
  }

  // 7. /period_end
  if (command === '/period_end') {
    return dispatchMenuAction('periodEnd', user, chatId);
  }

  // 8. /history & /edit
  if (command === '/history' || command === '/edit') {
    return dispatchMenuAction('historyStats', user, chatId);
  }

  // 9. /settings
  if (command === '/settings') {
    return dispatchMenuAction('settings', user, chatId);
  }

  // 10. /modes
  if (command === '/modes') {
    return dispatchMenuAction('modes', user, chatId);
  }

  // 11. /help
  if (command === '/help') {
    return dispatchMenuAction('guide', user, chatId);
  }

  // 12. /privacy
  if (command === '/privacy') {
    return dispatchMenuAction('privacyData', user, chatId);
  }

  // 13. /export
  if (command === '/export') {
    const data = await exportUserData(user);
    const jsonStr = JSON.stringify(data, null, 2);
    const bytes = new TextEncoder().encode(jsonStr);

    await api.sendDocument({
      chat_id: chatId,
      document: new InputFile(bytes, `orbit_export_${user.tgId}.json`, { type: 'application/json' }),
      caption: lang === 'fa'
        ? '📁 فایل خروجی کامل داده‌های شما با فرمت JSON آماده است.'
        : '📁 Here is your complete personal health data export in JSON format.',
    });
    return true;
  }

  // 14. /delete_my_data
  if (command === '/delete_my_data') {
    await safeSendMessage({
      chat_id: chatId,
      text: copy.deleteConfirm,
      parse_mode: 'HTML',
      reply_markup: confirmationKeyboard('deldata', lang),
    });
    return true;
  }

  // 15. /pause, /pause_predictions, /resume_predictions
  if (command === '/pause') {
    await setUserCyclePrefs(user, { remindersOn: false, pushOn: false });
    if (user.tgId) await cancelSchedule(user.tgId).catch(() => {});
    await safeSendMessage({
      chat_id: chatId,
      text: lang === 'fa'
        ? '🔕 <b>یادآورها متوقف شدند</b>\nداده‌های شما دست‌نخورده باقی ماندند. هر زمان خواستید از تنظیمات دوباره فعال کنید.'
        : '🔕 <b>Reminders paused</b>\nYour logged data remains safely stored. You can re-enable reminders in Settings anytime.',
      parse_mode: 'HTML',
    });
    return true;
  }

  if (command === '/pause_predictions') {
    await setUserCyclePrefs(user, { predictionsPaused: true });
    if (user.pushOn) {
      const periodsList = await getUserPeriods(user.id);
      await syncSchedule(user, periodsList.length ? predictCycleForUser(periodsList, user) : null).catch(() => {});
    }
    await safeSendMessage({
      chat_id: chatId,
      text: lang === 'fa'
        ? '⏸ <b>پیش‌بینی‌های چرخه متوقف شدند</b>\nبرای شروع مجدد دستور /resume_predictions را ارسال کنید.'
        : '⏸ <b>Cycle predictions paused</b>\nSend /resume_predictions whenever you want to resume.',
      parse_mode: 'HTML',
    });
    return true;
  }

  if (command === '/resume_predictions') {
    await setUserCyclePrefs(user, { predictionsPaused: false });
    const periodsList = await getUserPeriods(user.id);
    if (user.pushOn && periodsList.length > 0) {
      await syncSchedule(user, predictCycleForUser(periodsList, user)).catch(() => {});
    }
    const todayStr = getUserToday(user);
    const view = formatStatusView(user, periodsList, todayStr);
    await safeSendMessage({
      chat_id: chatId,
      text: `▶️ <b>${lang === 'fa' ? 'پیش‌بینی چرخه فعال شد' : 'Cycle predictions resumed'}</b>\n${CARD_DIVIDER}\n${view.text}`,
      parse_mode: 'HTML',
      reply_markup: view.reply_markup,
    });
    return true;
  }

  if (command === '/share') {
    const share = await getOwnedPartnerShare(user.id);
    const card = formatPartnerShareManageCard(user, share);
    await safeSendMessage({
      chat_id: chatId,
      text: card.text,
      parse_mode: 'HTML',
      reply_markup: card.reply_markup,
    });
    return true;
  }

  return false;
}
