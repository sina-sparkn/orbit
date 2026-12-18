// tgcloud/lib/callback_router.js — Formal callback query route definitions and matcher.

/**
 * Route table defining all valid callback patterns accepted by Orbit.
 * Every inline button emitted by keyboards.js MUST match one of these routes.
 */
export const CALLBACK_ROUTES = [
  // 0. Generic navigation & prompts
  { id: 'home:back', match: (d) => d === 'home:back' },
  { id: 'prompt:cancel', match: (d) => d === 'prompt:cancel' },

  // 1. Data deletion
  { id: 'deldata_yes', match: (d) => d === 'deldata_yes' },
  { id: 'deldata_no', match: (d) => d === 'deldata_no' },
  { id: 'menu:delete_data', match: (d) => d === 'menu:delete_data' },

  // 2. Settings toggles & language
  { id: 'set_tz', match: (d) => d === 'set_tz' },
  { id: 'set:lang', match: (d) => d === 'set:lang' },
  { id: 'set:clen', match: (d) => d === 'set:clen' },
  { id: 'toggle_reminders', match: (d) => d === 'toggle_reminders' },
  { id: 'toggle_fertile', match: (d) => d === 'toggle_fertile' },
  { id: 'toggle_teen', match: (d) => d === 'toggle_teen' },
  { id: 'toggle_pregnancy', match: (d) => d === 'toggle_pregnancy' },
  { id: 'toggle_breastfeeding', match: (d) => d === 'toggle_breastfeeding' },
  { id: 'toggle_pcos', match: (d) => d === 'toggle_pcos' },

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
  { id: 'log_energy_menu', match: (d) => d.startsWith('log_energy:') },
  { id: 'logenergy_set', match: (d) => d.startsWith('logenergy_') },
  { id: 'log_skin_menu', match: (d) => d.startsWith('log_skin:') },
  { id: 'logskin_set', match: (d) => d.startsWith('logskin_') },
  { id: 'log_pms_menu', match: (d) => d.startsWith('log_pms:') },
  { id: 'logpms_toggle', match: (d) => d.startsWith('logpms_') },
  { id: 'log_sex_menu', match: (d) => d.startsWith('log_sex:') },
  { id: 'logsex_set', match: (d) => d.startsWith('logsex_') },
  { id: 'log_bbt_menu', match: (d) => d.startsWith('log_bbt:') },
  { id: 'log_bbt_prompt', match: (d) => d.startsWith('log_bbt_prompt:') },
  { id: 'logbbt_set', match: (d) => d.startsWith('logbbt_') },
  { id: 'log_tdist_menu', match: (d) => d.startsWith('log_tdist:') },
  { id: 'logdist_set', match: (d) => d.startsWith('logdist_') },
  { id: 'log_lh_menu', match: (d) => d.startsWith('log_lh:') },
  { id: 'loglh_set', match: (d) => d.startsWith('loglh_') },
  { id: 'log_note_prompt', match: (d) => d.startsWith('log_note_prompt:') },
  { id: 'log_back', match: (d) => d.startsWith('log_back:') },
  { id: 'log_close', match: (d) => d === 'log_close' },

  // 4. Main menu & guide actions
  { id: 'menu:home', match: (d) => d === 'menu:home' },
  { id: 'menu:log_today', match: (d) => d === 'menu:log_today' },
  { id: 'menu:log_period', match: (d) => d === 'menu:log_period' },
  { id: 'menu:period_start', match: (d) => d === 'menu:period_start' },
  { id: 'menu:period_end', match: (d) => d === 'menu:period_end' },
  { id: 'menu:history', match: (d) => d === 'menu:history' },
  { id: 'menu:status', match: (d) => d === 'menu:status' },
  { id: 'menu:feel', match: (d) => d === 'menu:feel' },
  { id: 'menu:forecast', match: (d) => d === 'menu:forecast' },
  { id: 'phase:info', match: (d) => d === 'phase:info' },
  { id: 'forecast:nav', match: (d) => d.startsWith('forecast:nav:') },
  { id: 'forecast:noop', match: (d) => d === 'forecast:noop' },
  { id: 'feel:edit', match: (d) => d.startsWith('feel:edit:') },
  { id: 'feel:save', match: (d) => d.startsWith('feel:save:') },
  { id: 'feel:cancel', match: (d) => d === 'feel:cancel' },
  { id: 'feel:toggle', match: (d) => /^feel:\d{8}:\d+:\d+$/.test(d) },
  { id: 'menu:stats', match: (d) => d === 'menu:stats' },
  { id: 'menu:settings', match: (d) => d === 'menu:settings' },
  { id: 'menu:modes', match: (d) => d === 'menu:modes' },
  { id: 'menu:help', match: (d) => d === 'menu:help' },
  { id: 'menu:privacy', match: (d) => d === 'menu:privacy' },
  { id: 'menu:export', match: (d) => d === 'menu:export' },
  { id: 'menu:resume_predictions', match: (d) => d === 'menu:resume_predictions' },
  { id: 'menu:partner_share', match: (d) => d === 'menu:partner_share' },
  { id: 'help:topic', match: (d) => d.startsWith('help:') },

  // 5. Tracking Modes, Pregnancy & Postpartum Setup (mode:*)
  { id: 'mode:set', match: (d) => d.startsWith('mode:set:') },
  { id: 'mode:contra', match: (d) => d.startsWith('mode:contra:') },
  { id: 'mode:preg_lmp', match: (d) => d === 'mode:preg_lmp' },
  { id: 'mode:preg_prompt', match: (d) => d === 'mode:preg_prompt' },
  { id: 'mode:post_prompt', match: (d) => d === 'mode:post_prompt' },
  { id: 'mode:post_skip', match: (d) => d === 'mode:post_skip' },

  // 6. Quick Capture confirmation (quick_log:*)
  { id: 'quick_log:confirm', match: (d) => d === 'quick_log:confirm' },
  { id: 'quick_log:cancel', match: (d) => d === 'quick_log:cancel' },

  // 7. Period quick log & suspicious gap recovery
  { id: 'pstart', match: (d) => d.startsWith('pstart_') },
  { id: 'pend', match: (d) => d.startsWith('pend_') },
  { id: 'gap_yes', match: (d) => d.startsWith('gap_yes:') },
  { id: 'gap_pick', match: (d) => d.startsWith('gap_pick:') },
  { id: 'gap_no', match: (d) => d.startsWith('gap_no:') },
  { id: 'gap_unk', match: (d) => d.startsWith('gap_unk:') },

  // 8. History, Period Wizard & Edit/Delete routes (hist:*)
  { id: 'hist:add_wizard', match: (d) => d === 'hist:add_wizard' },
  { id: 'hist_wiz_start', match: (d) => d.startsWith('hist_wiz_start_') },
  { id: 'hist:wiz_start', match: (d) => d.startsWith('hist:wiz_start:') },
  { id: 'hist:wiz_cal', match: (d) => d.startsWith('hist:wiz_cal:') },
  { id: 'hist:wiz_pick', match: (d) => d.startsWith('hist:wiz_pick:') },
  { id: 'hist:wiz_end', match: (d) => d.startsWith('hist:wiz_end:') },
  { id: 'hist:cal_noop', match: (d) => d === 'hist:cal_noop' },
  { id: 'hist:view', match: (d) => d.startsWith('hist:view:') },
  { id: 'hist:page', match: (d) => d.startsWith('hist:page:') },
  { id: 'hist:edit_start', match: (d) => d.startsWith('hist:edit_start:') },
  { id: 'hist:edit_end', match: (d) => d.startsWith('hist:edit_end:') },
  { id: 'hist_edit_s', match: (d) => d.startsWith('hist_edit_s_') },
  { id: 'hist_edit_e', match: (d) => d.startsWith('hist_edit_e_') },
  { id: 'hist:es_cal', match: (d) => d.startsWith('hist:es_cal:') },
  { id: 'hist:es_pick', match: (d) => d.startsWith('hist:es_pick:') },
  { id: 'hist:ee_cal', match: (d) => d.startsWith('hist:ee_cal:') },
  { id: 'hist:ee_pick', match: (d) => d.startsWith('hist:ee_pick:') },
  { id: 'hist:toggle_approx', match: (d) => d.startsWith('hist:toggle_approx:') },
  { id: 'hist:del_confirm', match: (d) => d.startsWith('hist:del_confirm:') },
  { id: 'hist:del_do', match: (d) => d.startsWith('hist:del_do:') },

  // 9. Onboarding step progression (ob:*)
  { id: 'ob:back', match: (d) => d.startsWith('ob:back:') },
  { id: 'ob:welcome', match: (d) => d === 'ob:welcome:next' },
  { id: 'ob:self', match: (d) => d === 'ob:self:yes' || d === 'ob:self:partner' },
  { id: 'ob:lang', match: (d) => d === 'ob:lang:toggle' },
  { id: 'ob:consent', match: (d) => d === 'ob:consent:agree' || d === 'ob:consent:decline' },
  { id: 'ob:goal', match: (d) => d.startsWith('ob:goal:') },
  { id: 'ob:freq', match: (d) => d.startsWith('ob:freq:') },
  { id: 'ob:track', match: (d) => d.startsWith('ob:track:') },
  { id: 'ob:bleed', match: (d) => d.startsWith('ob:bleed:') },
  { id: 'ob:bc', match: (d) => d.startsWith('ob:bc:') },
  { id: 'ob:safety', match: (d) => d.startsWith('ob:safety:') },
  { id: 'ob:rem_opt', match: (d) => d.startsWith('ob:rem_opt:') },
  { id: 'ob:age', match: (d) => d.startsWith('ob:age:') },
  {
    id: 'ob:tz',
    match: (d) =>
      d === 'ob:tz:choose_city' ||
      d === 'ob:tz:type_city' ||
      d === 'ob:tz:current_time',
  },
  { id: 'ob:tz_set', match: (d) => d.startsWith('ob:tz_set:') },
  { id: 'ob:tz_skip', match: (d) => d === 'ob:tz_skip' },
  { id: 'ob:tz_hour', match: (d) => d.startsWith('ob:tz_hour:') },
  { id: 'ob:pdate', match: (d) => d.startsWith('ob:pdate:') },
  { id: 'ob:cal_nav', match: (d) => d.startsWith('ob:cal_nav:') },
  { id: 'ob:cal', match: (d) => d === 'ob:cal:noop' },
  { id: 'ob:pdate_pick', match: (d) => d.startsWith('ob:pdate_pick:') },
  { id: 'ob:approx', match: (d) => d.startsWith('ob:approx:') },
  { id: 'ob:clen', match: (d) => d.startsWith('ob:clen:') },
  { id: 'ob:remind', match: (d) => d.startsWith('ob:remind:') },

  // 10. Proactive Reminder & Notification actions (rm:*)
  { id: 'rm:open', match: (d) => d === 'rm:open' },
  { id: 'rm:started_today', match: (d) => d === 'rm:started_today' },
  { id: 'rm:snooze_1h', match: (d) => d === 'rm:snooze_1h' },
  { id: 'rm:mute', match: (d) => d === 'rm:mute' },
  { id: 'rm:toggle_push', match: (d) => d === 'rm:toggle_push' },
  { id: 'rm:toggle_discreet', match: (d) => d === 'rm:toggle_discreet' },
  { id: 'rm:consent_push', match: (d) => d === 'rm:consent_push' },
  { id: 'rm:decline_push', match: (d) => d === 'rm:decline_push' },

  // 11. Partner Sharing (partner:*)
  { id: 'partner:create', match: (d) => d === 'partner:create' },
  { id: 'partner:revoke', match: (d) => d === 'partner:revoke' },
  { id: 'partner:refresh', match: (d) => d === 'partner:refresh' },
  { id: 'partner:enter_code', match: (d) => d === 'partner:enter_code' },
  { id: 'partner:switch_self', match: (d) => d === 'partner:switch_self' },
];

/**
 * Checks whether a given callback_data has a registered route in the real router table.
 * Used by both runtime dispatch and contract testing.
 */
export function canRouteCallback(callbackData) {
  if (typeof callbackData !== 'string') return false;
  return CALLBACK_ROUTES.some((route) => route.match(callbackData));
}
