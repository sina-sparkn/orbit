// relay/src/templates.js — Fixed, immutable message templates for proactive notifications.
// Security invariant: Caller cannot supply arbitrary text.

export const NOTIFICATION_TEMPLATES = {
  en: {
    daily_log: {
      discreet: '🌙 <b>Orbit check-in</b>',
      detailed: '📝 <b>Daily check-in:</b> Take a moment to log flow, symptoms, or mood.',
      buttons: [
        [{ text: '📝 Log Today', callback_data: 'rm:open' }],
        [
          { text: '⏰ Snooze 1h', callback_data: 'rm:snooze_1h' },
          { text: '🔕 Mute', callback_data: 'rm:mute' },
        ],
      ],
    },
    pill: {
      discreet: '🌙 <b>Daily reminder</b>',
      detailed: '💊 <b>Birth control reminder:</b> Time to take your scheduled pill.',
      buttons: [
        [{ text: '✅ Taken', callback_data: 'rm:open' }],
        [
          { text: '⏰ Snooze 1h', callback_data: 'rm:snooze_1h' },
          { text: '🔕 Mute', callback_data: 'rm:mute' },
        ],
      ],
    },
    period_soon: {
      discreet: '🌙 <b>Orbit notification</b>',
      detailed: '🩸 <b>Heads up:</b> Your period is estimated to start in about 2 days.',
      buttons: [
        [{ text: '🩸 Started Today', callback_data: 'rm:started_today' }],
        [{ text: '🏠 Open Orbit', callback_data: 'rm:open' }],
      ],
    },
    period_late: {
      discreet: '🌙 <b>Orbit notification</b>',
      detailed: '🌸 <b>Orbit update:</b> Your period is past the estimated date range.',
      buttons: [
        [{ text: '🩸 Started Today', callback_data: 'rm:started_today' }],
        [{ text: '📊 Cycle Status', callback_data: 'rm:open' }],
      ],
    },
    fertile_start: {
      discreet: '🌙 <b>Orbit notification</b>',
      detailed: '✨ <b>Fertile window:</b> Estimated fertile window is beginning.',
      buttons: [
        [{ text: '🌸 View Cycle', callback_data: 'rm:open' }],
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
