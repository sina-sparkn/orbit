// tgcloud/lib/callback_router.js — Formal callback query route definitions and matcher.

/**
 * Route table defining all valid callback patterns accepted by Orbit.
 * Every inline button emitted by keyboards.js MUST match one of these routes.
 */
export const CALLBACK_ROUTES = [
  // 1. Data deletion
  { id: 'deldata_yes', match: (d) => d === 'deldata_yes' },
  { id: 'deldata_no', match: (d) => d === 'deldata_no' },
  { id: 'menu:delete_data', match: (d) => d === 'menu:delete_data' },

  // 2. Settings toggles
  { id: 'set_tz', match: (d) => d === 'set_tz' },
  { id: 'toggle_reminders', match: (d) => d === 'toggle_reminders' },
  { id: 'toggle_fertile', match: (d) => d === 'toggle_fertile' },
  { id: 'toggle_teen', match: (d) => d === 'toggle_teen' },
  { id: 'toggle_pregnancy', match: (d) => d === 'toggle_pregnancy' },

  // 3. Daily symptom / flow / mood / pain / fluid / note logging
  { id: 'log_open', match: (d) => d.startsWith('log_open:') },
  { id: 'log_flow_menu', match: (d) => d.startsWith('log_flow:') },
  { id: 'logflow_set', match: (d) => d.startsWith('logflow_') },
  { id: 'log_symptoms_menu', match: (d) => d.startsWith('log_symptoms:') },
  { id: 'logsymptom_toggle', match: (d) => d.startsWith('logsymptom_') },
  { id: 'log_mood_menu', match: (d) => d.startsWith('log_mood:') },
  { id: 'logmood_set', match: (d) => d.startsWith('logmood_') },
  { id: 'log_pain_menu', match: (d) => d.startsWith('log_pain:') },
  { id: 'logpain_set', match: (d) => d.startsWith('logpain_') },
  { id: 'log_mucus_menu', match: (d) => d.startsWith('log_mucus:') },
  { id: 'logmucus_set', match: (d) => d.startsWith('logmucus_') },
  { id: 'log_note_prompt', match: (d) => d.startsWith('log_note_prompt:') },
  { id: 'log_back', match: (d) => d.startsWith('log_back:') },
  { id: 'log_close', match: (d) => d === 'log_close' },

  // 4. Main menu actions
  { id: 'menu:home', match: (d) => d === 'menu:home' },
  { id: 'menu:log_today', match: (d) => d === 'menu:log_today' },
  { id: 'menu:log_period', match: (d) => d === 'menu:log_period' },
  { id: 'menu:period_start', match: (d) => d === 'menu:period_start' },
  { id: 'menu:period_end', match: (d) => d === 'menu:period_end' },
  { id: 'menu:history', match: (d) => d === 'menu:history' },
  { id: 'menu:status', match: (d) => d === 'menu:status' },
  { id: 'menu:settings', match: (d) => d === 'menu:settings' },
  { id: 'menu:modes', match: (d) => d === 'menu:modes' },

  // 5. Tracking Modes & Pregnancy Setup (mode:*)
  { id: 'mode:set', match: (d) => d.startsWith('mode:set:') },
  { id: 'mode:contra', match: (d) => d.startsWith('mode:contra:') },
  { id: 'mode:preg_lmp', match: (d) => d === 'mode:preg_lmp' },
  { id: 'mode:preg_prompt', match: (d) => d === 'mode:preg_prompt' },

  // 6. Quick Capture confirmation (quick_log:*)
  { id: 'quick_log:confirm', match: (d) => d === 'quick_log:confirm' },
  { id: 'quick_log:cancel', match: (d) => d === 'quick_log:cancel' },

  // 5. Period quick log
  { id: 'pstart', match: (d) => d.startsWith('pstart_') },
  { id: 'pend', match: (d) => d.startsWith('pend_') },

  // 6. History, Period Wizard & Edit/Delete routes (hist:*)
  { id: 'hist:add_wizard', match: (d) => d === 'hist:add_wizard' },
  { id: 'hist_wiz_start', match: (d) => d.startsWith('hist_wiz_start_') },
  { id: 'hist:wiz_start', match: (d) => d.startsWith('hist:wiz_start:') },
  { id: 'hist:wiz_end', match: (d) => d.startsWith('hist:wiz_end:') },
  { id: 'hist:view', match: (d) => d.startsWith('hist:view:') },
  { id: 'hist:page', match: (d) => d.startsWith('hist:page:') },
  { id: 'hist:edit_start', match: (d) => d.startsWith('hist:edit_start:') },
  { id: 'hist:edit_end', match: (d) => d.startsWith('hist:edit_end:') },
  { id: 'hist_edit_s', match: (d) => d.startsWith('hist_edit_s_') },
  { id: 'hist_edit_e', match: (d) => d.startsWith('hist_edit_e_') },
  { id: 'hist:toggle_approx', match: (d) => d.startsWith('hist:toggle_approx:') },
  { id: 'hist:del_confirm', match: (d) => d.startsWith('hist:del_confirm:') },
  { id: 'hist:del_do', match: (d) => d.startsWith('hist:del_do:') },

  // 6. Onboarding step progression (ob:*)
  { id: 'ob:back', match: (d) => d.startsWith('ob:back:') },
  { id: 'ob:welcome', match: (d) => d === 'ob:welcome:next' },
  { id: 'ob:consent', match: (d) => d === 'ob:consent:agree' || d === 'ob:consent:decline' },
  { id: 'ob:age', match: (d) => d.startsWith('ob:age:') },
  {
    id: 'ob:tz',
    match: (d) =>
      d === 'ob:tz:choose_city' ||
      d === 'ob:tz:type_city' ||
      d === 'ob:tz:current_time',
  },
  { id: 'ob:tz_set', match: (d) => d.startsWith('ob:tz_set:') },
  { id: 'ob:tz_hour', match: (d) => d.startsWith('ob:tz_hour:') },
  { id: 'ob:pdate', match: (d) => d.startsWith('ob:pdate:') },
  { id: 'ob:cal_nav', match: (d) => d.startsWith('ob:cal_nav:') },
  { id: 'ob:cal', match: (d) => d === 'ob:cal:noop' },
  { id: 'ob:pdate_pick', match: (d) => d.startsWith('ob:pdate_pick:') },
  { id: 'ob:approx', match: (d) => d.startsWith('ob:approx:') },
  { id: 'ob:clen', match: (d) => d.startsWith('ob:clen:') },
  { id: 'ob:remind', match: (d) => d.startsWith('ob:remind:') },

  // 7. Proactive Reminder & Notification actions (rm:*)
  { id: 'rm:open', match: (d) => d === 'rm:open' },
  { id: 'rm:started_today', match: (d) => d === 'rm:started_today' },
  { id: 'rm:snooze_1h', match: (d) => d === 'rm:snooze_1h' },
  { id: 'rm:mute', match: (d) => d === 'rm:mute' },
  { id: 'rm:toggle_push', match: (d) => d === 'rm:toggle_push' },
  { id: 'rm:toggle_discreet', match: (d) => d === 'rm:toggle_discreet' },
  { id: 'rm:consent_push', match: (d) => d === 'rm:consent_push' },
  { id: 'rm:decline_push', match: (d) => d === 'rm:decline_push' },
];

/**
 * Checks whether a given callback_data has a registered route in the real router table.
 * Used by both runtime dispatch and contract testing.
 */
export function canRouteCallback(callbackData) {
  if (typeof callbackData !== 'string') return false;
  return CALLBACK_ROUTES.some((route) => route.match(callbackData));
}
