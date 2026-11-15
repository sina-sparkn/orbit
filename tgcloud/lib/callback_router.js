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

  // 3. Daily symptom / flow / mood logging
  { id: 'log_flow_menu', match: (d) => d.startsWith('log_flow:') },
  { id: 'logflow_set', match: (d) => d.startsWith('logflow_') },
  { id: 'log_symptoms_menu', match: (d) => d.startsWith('log_symptoms:') },
  { id: 'logsymptom_toggle', match: (d) => d.startsWith('logsymptom_') },
  { id: 'log_mood_menu', match: (d) => d.startsWith('log_mood:') },
  { id: 'logmood_set', match: (d) => d.startsWith('logmood_') },
  { id: 'log_back', match: (d) => d.startsWith('log_back:') },
  { id: 'log_close', match: (d) => d === 'log_close' },

  // 4. Main menu actions
  { id: 'menu:log_period', match: (d) => d === 'menu:log_period' },
  { id: 'menu:status', match: (d) => d === 'menu:status' },
  { id: 'menu:settings', match: (d) => d === 'menu:settings' },

  // 5. Period quick log
  { id: 'pstart', match: (d) => d.startsWith('pstart_') },
  { id: 'pend', match: (d) => d.startsWith('pend_') },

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
];

/**
 * Checks whether a given callback_data has a registered route in the real router table.
 * Used by both runtime dispatch and contract testing.
 */
export function canRouteCallback(callbackData) {
  if (typeof callbackData !== 'string') return false;
  return CALLBACK_ROUTES.some((route) => route.match(callbackData));
}
