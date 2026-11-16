// tgcloud/lib/i18n.js — Centralized text, clinical copy, disclaimers, and UI labels.

import { MESSAGES, DISCLAIMER_SHORT, escapeHtml } from './strings.js';
import { formatDisplayDate, formatDateRange } from './cycle.js';

export { MESSAGES, DISCLAIMER_SHORT, escapeHtml, formatDisplayDate, formatDateRange };

export const PAIN_LEVEL_LABELS = {
  0: 'None (0/5) 🟢',
  1: 'Mild (1/5) 🟡',
  2: 'Moderate (2/5) 🟠',
  3: 'Severe (3/5) 🔴',
  4: 'Very Severe (4/5) 🟣',
  5: 'Debilitating (5/5) 🚨',
};

export const MUCUS_LABELS = {
  dry: 'Dry ⚪',
  sticky: 'Sticky 🟡',
  creamy: 'Creamy 🥛',
  watery: 'Watery 💧',
  egg_white: 'Egg-white 🥚 (Peak fertile)',
};

export const SEX_LABELS = {
  none: 'None ⚪',
  protected: 'Protected 🛡️',
  unprotected: 'Unprotected ❤️',
};

export const PHASE_NAMES = {
  menstrual: 'Menstrual Phase 🩸',
  follicular: 'Follicular Phase 🌿',
  ovulatory: 'Ovulatory Phase 🌸',
  luteal: 'Luteal Phase 🌙',
};

export const PHASE_DESCRIPTIONS = {
  menstrual: 'Uterine lining sheds. Flow and cramps may peak early.',
  follicular: 'Follicles mature; estrogen rises as energy and mood build.',
  ovulatory: 'Peak fertility window; an egg is released into the fallopian tube.',
  luteal: 'Progesterone dominates; body prepares for implantation or next cycle.',
};

export const UI_STRINGS = {
  home_title: '<b>Orbit Cycle Tracker</b>',
  today_log_title: '📝 <b>Daily Health Log</b>',
  history_title: '📊 <b>Cycle History & Records</b>',
  wizard_title: '➕ <b>Add Past Period Wizard</b>',
  wizard_step1: 'Select the <b>start date</b> of the past period:',
  wizard_step2: 'Select the <b>end date</b> of the period (or typical 5 days):',
  wizard_success: '✅ <b>Past period added successfully!</b> Cycle calculations and confidence intervals have been updated.',
  period_detail_title: '🩸 <b>Period Details</b>',
  period_delete_confirm: '⚠️ <b>Delete this period?</b>\n\nThis will permanently remove this period entry and recalculate your cycle statistics.',
  period_deleted_success: '✅ Period entry deleted. Cycle statistics updated.',
  note_prompt: '✍️ <b>Add a daily note</b>\n\nType your note for today as a regular message (e.g. <i>"feeling mild lower back pain after workout"</i>):',
  note_saved: '✅ Note saved for today!',
};
