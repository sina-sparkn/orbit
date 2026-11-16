// tgcloud/lib/keyboards.js — Telegram inline keyboard builders.

import { addDays, formatDisplayDate, formatISODate, parseISODate } from './cycle.js';
import { COMMON_CITIES } from './timezone.js';
import { TRACKING_MODES, CONTRACEPTION_TYPES } from './modes.js';

export function privacyKeyboard() {
  return {
    inline_keyboard: [
      [{ text: 'I agree and continue', callback_data: 'ob:consent:agree' }],
      [{ text: 'Not now', callback_data: 'ob:consent:decline' }],
    ],
  };
}

export function ageBandKeyboard() {
  return {
    inline_keyboard: [
      [{ text: 'Under 18 (Teen rhythm, 21–45 days)', callback_data: 'ob:age:under18' }],
      [{ text: '18 and older (Adult rhythm, 24–38 days)', callback_data: 'ob:age:adult' }],
      [{ text: 'Back', callback_data: 'ob:back:privacy' }],
    ],
  };
}

export function citySelectionKeyboard() {
  const rows = [];
  const topCities = COMMON_CITIES.slice(0, 16);
  for (let i = 0; i < topCities.length; i += 2) {
    const row = [{ text: topCities[i][0], callback_data: `ob:tz_set:${topCities[i][1]}` }];
    if (i + 1 < topCities.length) {
      row.push({ text: topCities[i + 1][0], callback_data: `ob:tz_set:${topCities[i + 1][1]}` });
    }
    rows.push(row);
  }
  rows.push([{ text: '✍️ Type city name', callback_data: 'ob:tz:type_city' }]);
  rows.push([{ text: '🕐 What time is it now?', callback_data: 'ob:tz:current_time' }]);
  rows.push([{ text: 'Back', callback_data: 'ob:back:age_band' }]);
  return { inline_keyboard: rows };
}

export function timeSelectionKeyboard() {
  const rows = [];
  let currentRow = [];
  for (let h = 0; h < 24; h++) {
    const label = `${String(h).padStart(2, '0')}:00`;
    currentRow.push({ text: label, callback_data: `ob:tz_hour:${h}` });
    if (currentRow.length === 4) {
      rows.push(currentRow);
      currentRow = [];
    }
  }
  rows.push([{ text: 'Back', callback_data: 'ob:back:timezone_cities' }]);
  return { inline_keyboard: rows };
}

export function timezoneConfirmKeyboard(tzName) {
  return {
    inline_keyboard: [
      [
        { text: 'Yes, that is right', callback_data: `ob:tz_set:${tzName}` },
        { text: 'Choose another', callback_data: 'ob:tz:choose_city' },
      ],
    ],
  };
}

export function periodDateKeyboard() {
  return {
    inline_keyboard: [
      [
        { text: 'Today', callback_data: 'ob:pdate:today' },
        { text: 'Yesterday', callback_data: 'ob:pdate:yesterday' },
      ],
      [
        { text: 'Pick a date', callback_data: 'ob:pdate:calendar' },
        { text: 'I do not remember', callback_data: 'ob:pdate:unknown' },
      ],
      [{ text: 'Not tracking right now', callback_data: 'ob:pdate:not_tracking' }],
      [{ text: 'Back', callback_data: 'ob:back:timezone' }],
    ],
  };
}

export function approxDateKeyboard() {
  return {
    inline_keyboard: [
      [
        { text: 'About 2 weeks ago', callback_data: 'ob:approx:14' },
        { text: 'About 3 weeks ago', callback_data: 'ob:approx:21' },
      ],
      [
        { text: 'About 4 weeks ago', callback_data: 'ob:approx:28' },
        { text: 'More than a month ago', callback_data: 'ob:approx:35' },
      ],
      [{ text: 'Not sure', callback_data: 'ob:approx:placeholder' }],
      [{ text: 'Back', callback_data: 'ob:back:period_date' }],
    ],
  };
}

export function cycleLengthKeyboard() {
  const rows = [
    [
      { text: '25', callback_data: 'ob:clen:25' },
      { text: '26', callback_data: 'ob:clen:26' },
      { text: '27', callback_data: 'ob:clen:27' },
      { text: '28', callback_data: 'ob:clen:28' },
    ],
    [
      { text: '29', callback_data: 'ob:clen:29' },
      { text: '30', callback_data: 'ob:clen:30' },
      { text: '31', callback_data: 'ob:clen:31' },
      { text: '32', callback_data: 'ob:clen:32' },
    ],
    [
      { text: '33', callback_data: 'ob:clen:33' },
      { text: '34', callback_data: 'ob:clen:34' },
      { text: '35', callback_data: 'ob:clen:35' },
      { text: 'Other', callback_data: 'ob:clen:other' },
    ],
    [
      { text: 'Irregular cycles', callback_data: 'ob:clen:irregular' },
      { text: 'Not sure', callback_data: 'ob:clen:placeholder' },
    ],
    [{ text: 'Back', callback_data: 'ob:back:period_date' }],
  ];
  return { inline_keyboard: rows };
}

export function remindersKeyboard() {
  return {
    inline_keyboard: [
      [{ text: 'Yes, show heads-up', callback_data: 'ob:remind:yes' }],
      [{ text: 'Not now', callback_data: 'ob:remind:no' }],
      [{ text: 'Back', callback_data: 'ob:back:cycle_length' }],
    ],
  };
}

export function allSetKeyboard() {
  return {
    inline_keyboard: [
      [{ text: '🩸 Log period', callback_data: 'menu:log_period' }],
      [{ text: '📊 My cycle', callback_data: 'menu:status' }],
      [{ text: '⚙️ Settings & Privacy', callback_data: 'menu:settings' }],
    ],
  };
}

export function settingsKeyboard(user) {
  const remindIcon = user.remindersOn ? '🔔 Enabled' : '🔕 Disabled';
  const pushIcon = user.pushOn ? '🔔 Proactive Push: ON' : '🔕 Proactive Push: OFF';
  const discreetIcon = user.discreet ? '🔒 Mode: Discreet (🌙 Orbit)' : '🔓 Mode: Detailed';
  const fertileIcon = user.fertileMsgsOn ? '🌸 Enabled' : '⚪ Disabled';
  const teenIcon = user.isTeen ? '👧 Teen rhythm (21–45d)' : '👩 Adult rhythm (24–38d)';
  const currentMode = user.mode || (user.isPregnant ? 'pregnancy' : 'tracking');
  const modeTitle = TRACKING_MODES[currentMode]?.shortLabel || 'Cycle Tracking';

  const rows = [
    [{ text: `🔄 Tracking Mode: ${modeTitle}`, callback_data: 'menu:modes' }],
    [{ text: `Timezone: ${user.tz || 'UTC'}`, callback_data: 'set_tz' }],
    [{ text: `Heads-up when I open bot: ${remindIcon}`, callback_data: 'toggle_reminders' }],
    [{ text: pushIcon, callback_data: 'rm:toggle_push' }],
  ];

  if (user.pushOn) {
    rows.push([{ text: discreetIcon, callback_data: 'rm:toggle_discreet' }]);
  }

  rows.push(
    [{ text: `Fertile Alerts: ${fertileIcon}`, callback_data: 'toggle_fertile' }],
    [{ text: teenIcon, callback_data: 'toggle_teen' }],
    [{ text: `Pregnancy Mode: ${user.isPregnant ? 'Active' : 'Inactive'}`, callback_data: 'toggle_pregnancy' }],
    [{ text: '🗑 Delete my data', callback_data: 'menu:delete_data' }]
  );

  return {
    inline_keyboard: rows,
  };
}

export function pushConsentKeyboard() {
  return {
    inline_keyboard: [
      [
        { text: '✅ Agree & Enable', callback_data: 'rm:consent_push' },
        { text: '❌ Not Now', callback_data: 'rm:decline_push' },
      ],
    ],
  };
}

export function confirmationKeyboard(prefix) {
  return {
    inline_keyboard: [
      [
        { text: '⚠️ Yes, Confirm', callback_data: `${prefix}_yes` },
        { text: 'Cancel', callback_data: `${prefix}_no` },
      ],
    ],
  };
}

export function quickDateKeyboard(prefix, todayISO) {
  const today = parseISODate(todayISO);
  const yesterday = addDays(today, -1);
  const twoDaysAgo = addDays(today, -2);

  return {
    inline_keyboard: [
      [
        { text: 'Today', callback_data: `${prefix}_${formatISODate(today)}` },
        { text: 'Yesterday', callback_data: `${prefix}_${formatISODate(yesterday)}` },
      ],
      [
        { text: '2 days ago', callback_data: `${prefix}_${formatISODate(twoDaysAgo)}` },
        { text: '📅 Pick a date', callback_data: `${prefix}_custom` },
      ],
    ],
  };
}

export function recentDatesKeyboard(prefix, todayISO, daysBack = 14) {
  const today = parseISODate(todayISO);
  const rows = [];
  for (let i = 0; i < daysBack; i++) {
    const d = addDays(today, -i);
    rows.push([
      {
        text: formatDisplayDate(d, true),
        callback_data: `${prefix}_${formatISODate(d)}`,
      },
    ]);
  }
  return { inline_keyboard: rows };
}

export const COMMON_SYMPTOMS = [
  'cramps',
  'headache',
  'bloating',
  'fatigue',
  'tender breasts',
  'backache',
  'acne',
  'nausea',
];

export const COMMON_MOODS = ['calm', 'happy', 'energetic', 'anxious', 'irritable', 'sad'];

export function dailyLogMenuKeyboard(logDate, log = null) {
  const flowText = log?.flow ? `Flow: ${log.flow}` : 'Flow: Not logged';
  const symCount = Array.isArray(log?.symptoms) ? log.symptoms.length : 0;
  const symText = symCount > 0 ? `Symptoms: ${symCount} logged` : 'Symptoms: None';
  const moodText = log?.mood ? `Mood: ${log.mood}` : 'Mood: Not logged';

  return {
    inline_keyboard: [
      [{ text: flowText, callback_data: `log_flow:${logDate}` }],
      [{ text: symText, callback_data: `log_symptoms:${logDate}` }],
      [{ text: moodText, callback_data: `log_mood:${logDate}` }],
      [{ text: '✅ Done', callback_data: 'log_close' }],
    ],
  };
}

export function flowKeyboard(logDate) {
  return {
    inline_keyboard: [
      [
        { text: 'None', callback_data: `logflow_${logDate}_none` },
        { text: 'Spotting', callback_data: `logflow_${logDate}_spotting` },
      ],
      [
        { text: 'Light', callback_data: `logflow_${logDate}_light` },
        { text: 'Medium', callback_data: `logflow_${logDate}_medium` },
        { text: 'Heavy', callback_data: `logflow_${logDate}_heavy` },
      ],
      [{ text: 'Back', callback_data: `log_back:${logDate}` }],
    ],
  };
}

export function symptomsKeyboard(logDate, activeSymptoms = []) {
  const activeSet = new Set(activeSymptoms || []);
  const rows = [];
  for (let i = 0; i < COMMON_SYMPTOMS.length; i += 2) {
    const sym1 = COMMON_SYMPTOMS[i];
    const check1 = activeSet.has(sym1) ? '✓ ' : '';
    const label1 = check1 + sym1[0].toUpperCase() + sym1.slice(1);
    const row = [{ text: label1, callback_data: `logsymptom_${logDate}_${sym1}` }];

    if (i + 1 < COMMON_SYMPTOMS.length) {
      const sym2 = COMMON_SYMPTOMS[i + 1];
      const check2 = activeSet.has(sym2) ? '✓ ' : '';
      const label2 = check2 + sym2[0].toUpperCase() + sym2.slice(1);
      row.push({ text: label2, callback_data: `logsymptom_${logDate}_${sym2}` });
    }
    rows.push(row);
  }
  rows.push([{ text: 'Done', callback_data: `log_back:${logDate}` }]);
  return { inline_keyboard: rows };
}

export function moodKeyboard(logDate, activeMood = null) {
  const rows = [];
  for (let i = 0; i < COMMON_MOODS.length; i += 2) {
    const m1 = COMMON_MOODS[i];
    const check1 = activeMood === m1 ? '✓ ' : '';
    const label1 = check1 + m1[0].toUpperCase() + m1.slice(1);
    const row = [{ text: label1, callback_data: `logmood_${logDate}_${m1}` }];

    if (i + 1 < COMMON_MOODS.length) {
      const m2 = COMMON_MOODS[i + 1];
      const check2 = activeMood === m2 ? '✓ ' : '';
      const label2 = check2 + m2[0].toUpperCase() + m2.slice(1);
      row.push({ text: label2, callback_data: `logmood_${logDate}_${m2}` });
    }
    rows.push(row);
  }
  rows.push([{ text: 'Back', callback_data: `log_back:${logDate}` }]);
  return { inline_keyboard: rows };
}

const MONTH_NAMES = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
];

export function calendarKeyboard(year, month, todayISO) {
  const today = parseISODate(todayISO);
  const firstDay = new Date(Date.UTC(year, month - 1, 1));
  const monthName = MONTH_NAMES[month - 1];

  const rows = [
    [{ text: `${monthName} ${year}`, callback_data: 'ob:cal:noop' }],
    ['Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa', 'Su'].map((d) => ({ text: d, callback_data: 'ob:cal:noop' })),
  ];

  let startCol = firstDay.getUTCDay();
  startCol = startCol === 0 ? 7 : startCol;

  const daysInMonth = new Date(Date.UTC(year, month, 0)).getUTCDate();
  let currentWeek = [];

  for (let i = 1; i < startCol; i++) {
    currentWeek.push({ text: ' ', callback_data: 'ob:cal:noop' });
  }

  for (let day = 1; day <= daysInMonth; day++) {
    const d = new Date(Date.UTC(year, month - 1, day));
    if (d > today) {
      currentWeek.push({ text: '·', callback_data: 'ob:cal:noop' });
    } else {
      const iso = formatISODate(d);
      currentWeek.push({ text: String(day), callback_data: `ob:pdate_pick:${iso}` });
    }

    if (currentWeek.length === 7) {
      rows.push(currentWeek);
      currentWeek = [];
    }
  }

  if (currentWeek.length > 0) {
    while (currentWeek.length < 7) {
      currentWeek.push({ text: ' ', callback_data: 'ob:cal:noop' });
    }
    rows.push(currentWeek);
  }

  const prevMonth = month > 1 ? month - 1 : 12;
  const prevYear = month > 1 ? year : year - 1;
  const nextMonth = month < 12 ? month + 1 : 1;
  const nextYear = month < 12 ? year : year + 1;

  const navRow = [{ text: '<', callback_data: `ob:cal_nav:${prevYear}:${prevMonth}` }];
  if (new Date(Date.UTC(nextYear, nextMonth - 1, 1)) <= today) {
    navRow.push({ text: '>', callback_data: `ob:cal_nav:${nextYear}:${nextMonth}` });
  }
  navRow.push({ text: 'Back', callback_data: 'ob:back:period_date' });
  rows.push(navRow);

  return { inline_keyboard: rows };
}

export function welcomeKeyboard() {
  return {
    inline_keyboard: [[{ text: 'Continue', callback_data: 'ob:welcome:next' }]],
  };
}

export function modesMenuKeyboard(currentMode = 'tracking') {
  const rows = [];
  for (const [key, meta] of Object.entries(TRACKING_MODES)) {
    const isCurrent = key === currentMode;
    const check = isCurrent ? ' (Active)' : '';
    rows.push([{ text: `${meta.icon} ${meta.title}${check}`, callback_data: `mode:set:${key}` }]);
  }
  rows.push([{ text: 'Back to Settings', callback_data: 'menu:settings' }]);
  return { inline_keyboard: rows };
}

export function pregnancySetupKeyboard(hasLmp = false) {
  const rows = [];
  if (hasLmp) {
    rows.push([{ text: 'Calculate from Last Period', callback_data: 'mode:preg_lmp' }]);
  }
  rows.push([{ text: 'Type Estimated Due Date', callback_data: 'mode:preg_prompt' }]);
  rows.push([{ text: 'Back to Modes', callback_data: 'menu:modes' }]);
  return { inline_keyboard: rows };
}

export function contraceptionTypeKeyboard(currentType = null) {
  const rows = [];
  for (const [key, label] of Object.entries(CONTRACEPTION_TYPES)) {
    const active = key === currentType ? ' (Selected)' : '';
    rows.push([{ text: `${label}${active}`, callback_data: `mode:contra:${key}` }]);
  }
  rows.push([{ text: 'Back to Modes', callback_data: 'menu:modes' }]);
  return { inline_keyboard: rows };
}

export function quickCaptureKeyboard() {
  return {
    inline_keyboard: [
      [
        { text: '✅ Confirm & Save', callback_data: 'quick_log:confirm' },
        { text: '❌ Cancel', callback_data: 'quick_log:cancel' },
      ],
    ],
  };
}

