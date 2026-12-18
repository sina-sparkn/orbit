// relay/src/templates.js — Fixed, immutable message templates for proactive notifications.
// Security invariant: Caller cannot supply arbitrary text.

export const NOTIFICATION_TEMPLATES = {
  en: {
    daily_log: {
      discreet: '🌙 <b>Orbit</b>\n\nTime for your daily check-in.',
      detailed: '📝 <b>Daily Check-in</b>\n\nTake a calm moment to log how you feel today, or skip anytime.',
      buttons: [
        [{ text: '📝 Log Today', callback_data: 'rm:open' }],
        [
          { text: '⏰ Snooze 1h', callback_data: 'rm:snooze_1h' },
          { text: '🔕 Mute', callback_data: 'rm:mute' },
        ],
      ],
    },
    pill: {
      discreet: '🌙 <b>Orbit</b>\n\nTime for your daily reminder.',
      detailed: '💊 <b>Daily Pill Reminder</b>\n\nTime to take your scheduled pill.',
      buttons: [
        [{ text: '✅ Taken', callback_data: 'rm:open' }],
        [
          { text: '⏰ Snooze 1h', callback_data: 'rm:snooze_1h' },
          { text: '🔕 Mute', callback_data: 'rm:mute' },
        ],
      ],
    },
    period_soon: {
      discreet: '🌙 <b>Orbit</b>\n\nA gentle heads-up from Orbit.',
      detailed: '🩸 <b>Cycle Heads-up</b>\n\nYour next period is estimated to begin in about 2 days.',
      buttons: [
        [{ text: '🩸 Started Today', callback_data: 'rm:started_today' }],
        [{ text: '🏠 Open Orbit', callback_data: 'rm:open' }],
      ],
    },
    period_late: {
      discreet: '🌙 <b>Orbit</b>\n\nYou have a cycle update waiting.',
      detailed: '🌸 <b>Cycle Update</b>\n\nYour period is past its estimated window. Log a start date whenever it arrives.',
      buttons: [
        [{ text: '🩸 Started Today', callback_data: 'rm:started_today' }],
        [{ text: '📊 Cycle Status', callback_data: 'rm:open' }],
      ],
    },
    fertile_start: {
      discreet: '🌙 <b>Orbit</b>\n\nYou have a cycle update waiting.',
      detailed: '✨ <b>Estimated Fertile Window</b>\n\nYour estimated fertile window is beginning (calendar estimate only).',
      buttons: [
        [{ text: '🌸 View Cycle', callback_data: 'rm:open' }],
      ],
    },
  },
  fa: {
    daily_log: {
      discreet: '🌙 <b>Orbit</b>\n\nیادآور کوتاه روزانه.',
      detailed: '📝 <b>ثبت روزانه</b>\n\nاگر مایل هستید، وضعیت امروز خود را در چند ثانیه ثبت کنید.',
      buttons: [
        [{ text: '📝 ثبت امروز', callback_data: 'rm:open' }],
        [
          { text: '⏰ تعویق ۱ ساعت', callback_data: 'rm:snooze_1h' },
          { text: '🔕 بی‌صدا کردن', callback_data: 'rm:mute' },
        ],
      ],
    },
    pill: {
      discreet: '🌙 <b>Orbit</b>\n\nیادآور روزانه شما.',
      detailed: '💊 <b>یادآور قرص روزانه</b>\n\nزمان مصرف قرص برنامه‌ریزی‌شده شماست.',
      buttons: [
        [{ text: '✅ مصرف شد', callback_data: 'rm:open' }],
        [
          { text: '⏰ تعویق ۱ ساعت', callback_data: 'rm:snooze_1h' },
          { text: '🔕 بی‌صدا کردن', callback_data: 'rm:mute' },
        ],
      ],
    },
    period_soon: {
      discreet: '🌙 <b>Orbit</b>\n\nیک یادآور ملایم از Orbit.',
      detailed: '🩸 <b>یادآور ملایم چرخه</b>\n\nشروع پریود بعدی شما حدوداً تا ۲ روز آینده تخمین زده شده است.',
      buttons: [
        [{ text: '🩸 امروز شروع شد', callback_data: 'rm:started_today' }],
        [{ text: '🏠 باز کردن Orbit', callback_data: 'rm:open' }],
      ],
    },
    period_late: {
      discreet: '🌙 <b>Orbit</b>\n\nیک به‌روزرسانی چرخه در انتظار شماست.',
      detailed: '🌸 <b>به‌روزرسانی چرخه</b>\n\nپریود شما از بازه تخمینی عبور کرده است. هر زمان شروع شد تاریخ آن را ثبت کنید.',
      buttons: [
        [{ text: '🩸 امروز شروع شد', callback_data: 'rm:started_today' }],
        [{ text: '📊 وضعیت چرخه', callback_data: 'rm:open' }],
      ],
    },
    fertile_start: {
      discreet: '🌙 <b>Orbit</b>\n\nیک به‌روزرسانی چرخه در انتظار شماست.',
      detailed: '✨ <b>پنجره باروری (تخمینی)</b>\n\nبازه تخمینی باروری در حال شروع است (صرفاً تخمین تقویمی).',
      buttons: [
        [{ text: '🌸 مشاهده چرخه', callback_data: 'rm:open' }],
      ],
    },
  },
};

/**
 * Returns `{ text, reply_markup }` for a given kind, lang, and discreet setting.
 */
export function getNotificationPayload(kind, lang = 'en', isDiscreet = true) {
  const langTemplates = NOTIFICATION_TEMPLATES[lang] || NOTIFICATION_TEMPLATES.en;
  const template = langTemplates[kind] || langTemplates.daily_log;

  const text = isDiscreet ? template.discreet : template.detailed;
  const reply_markup = { inline_keyboard: template.buttons };

  return { text, reply_markup };
}
