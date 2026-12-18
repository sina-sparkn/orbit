// tgcloud/lib/keyboards.js — Styled bilingual (en/fa) Telegram inline & persistent reply keyboards.

import { addDays, diffDays, formatISODate, parseISODate } from './cycle.js';
import { getCommonCities } from './timezone.js';
import { CE, UI_CONFIG, resolveCustomEmojiId } from './emoji.js';
export { UI_CONFIG };
import {
  TRACKING_MODES,
  CONTRACEPTION_TYPES,
  CLUE_BIRTH_CONTROL_METHODS,
  getTrackingModeMeta,
  getContraceptionLabel,
} from './modes.js';
import {
  formatLocalizedDate,
  formatFlowLabel,
  formatMoodLabel,
  formatMucusLabel,
  formatSymptomLabel,
  formatEnergyLabel,
  formatSkinLabel,
  formatSexLabel,
  formatTempDisturbanceLabel,
  formatLhLabel,
  formatBbtDisplay,
  ENERGY_LABELS,
  SKIN_LABELS,
  PMS_LABELS,
  SEX_LABELS,
  SEX_LABELS_FA,
  CLUE_GOALS,
  CLUE_TRACK_CATEGORIES,
  FEEL_OPTIONS,
  PHASE_INFO_COPY,
  toPersianDigits,
  gregorianToJalali,
  jalaliToGregorian,
  jalaliMonthLength,
  JALALI_MONTH_NAMES,
} from './i18n.js';

// UI_CONFIG (enableButtonStyles: true, enableCustomEmoji: true) is re-exported from ./emoji.js

export function replyBtn(text, { style = null, icon = null } = {}) {
  const btn = { text };
  if (UI_CONFIG.enableButtonStyles && style) btn.style = style;
  const iconId = resolveCustomEmojiId(icon);
  if (iconId) btn.icon_custom_emoji_id = iconId;
  return btn;
}

export function inlineBtn(
  text,
  { callbackData = null, url = null, copyText = null, style = null, icon = null } = {},
) {
  const btn = { text };
  if (callbackData !== null) btn.callback_data = callbackData;
  if (url !== null) btn.url = url;
  if (copyText !== null) btn.copy_text = { text: copyText };
  if (UI_CONFIG.enableButtonStyles && style) btn.style = style;
  const iconId = resolveCustomEmojiId(icon);
  if (iconId) btn.icon_custom_emoji_id = iconId;
  return btn;
}

/**
 * Builds an inline button that puts the CE Unicode fallback in `text` when no custom emoji ID is set,
 * and sets `icon_custom_emoji_id` without duplicating the emoji in `text` when configured.
 */
export function eBtn(
  text,
  { callbackData = null, url = null, copyText = null, style = null, icon = null } = {},
) {
  const customId = resolveCustomEmojiId(icon);
  if (customId) {
    return inlineBtn(text, { callbackData, url, copyText, style, icon: customId });
  }
  const entry = icon && Object.prototype.hasOwnProperty.call(CE, icon) ? CE[icon] : null;
  const fallback = entry?.fallback || '';
  const finalText = fallback && !String(text).includes(fallback) ? `${fallback} ${text}` : text;
  return inlineBtn(finalText, { callbackData, url, copyText, style, icon: null });
}

/** Red-styled back navigation button shared across inline keyboards. */
export function backBtn(text, callbackData) {
  return eBtn(text, { callbackData, style: 'danger', icon: 'back' });
}

export const MENU_KEYS = {
  periodStart: { en: '🩸 Period Started', fa: '🩸 ثبت شروع پریود' },
  periodEnd: { en: '🩸 End Period', fa: '🩸 پایان پریود' },
  dailyLog: { en: '📝 Log Today', fa: '📝 ثبت امروز' },
  cycleHistory: { en: '🔮 Cycle & History', fa: '🔮 چرخه و تاریخچه' },
  guide: { en: '📚 Help', fa: '📚 راهنما' },
  settings: { en: '⚙️ Settings', fa: '⚙️ تنظیمات' },
  privacyData: { en: '🔒 Privacy', fa: '🔒 حریم خصوصی' },
};

const LEGACY_MENU_ALIASES = {
  '🩸 Log Period Start': 'periodStart',
  '🩸 ثبت پایان پریود': 'periodEnd',
  '📝 Daily Log': 'dailyLog',
  '📝 ثبت روزانه': 'dailyLog',
  '🔮 Cycle Status': 'cycleHistory',
  '🔮 وضعیت چرخه': 'cycleHistory',
  '📊 History & Stats': 'cycleHistory',
  '📊 تاریخچه و آمار': 'cycleHistory',
  '📚 Guide': 'guide',
  '🔒 Privacy & Data': 'privacyData',
  '🔒 حریم خصوصی و داده‌ها': 'privacyData',
  '🔄 Tracking Mode': 'settings',
  '🔄 حالت ردیابی': 'settings',
};

export function matchMenuKey(text) {
  const cleaned = String(text || '').trim();
  for (const [key, labels] of Object.entries(MENU_KEYS)) {
    if (cleaned === labels.en || cleaned === labels.fa) return key;
  }
  return LEGACY_MENU_ALIASES[cleaned] || null;
}

export function persistentMenuKeyboard(user, activePeriod = null) {
  const lang = user?.lang === 'en' ? 'en' : 'fa';
  const periodBtn = activePeriod
    ? replyBtn(MENU_KEYS.periodEnd[lang], { style: 'primary', icon: 'drop' })
    : replyBtn(MENU_KEYS.periodStart[lang], { style: 'success', icon: 'drop' });

  return {
    keyboard: [
      [periodBtn, replyBtn(MENU_KEYS.dailyLog[lang], { style: 'primary', icon: 'note' })],
      [
        replyBtn(MENU_KEYS.cycleHistory[lang], { icon: 'crystal' }),
        replyBtn(MENU_KEYS.guide[lang], { icon: 'book' }),
      ],
      [
        replyBtn(MENU_KEYS.settings[lang], { icon: 'gear' }),
        replyBtn(MENU_KEYS.privacyData[lang], { icon: 'lock' }),
      ],
    ],
    resize_keyboard: true,
    is_persistent: true,
  };
}

export function homeBackRow(lang = 'fa') {
  return [
    eBtn(lang === 'fa' ? 'بازگشت به خانه' : 'Home', {
      callbackData: 'home:back',
      style: 'primary',
      icon: 'home',
    }),
  ];
}

export function cancelPromptKeyboard(callbackData = 'prompt:cancel', lang = 'fa') {
  return {
    inline_keyboard: [
      [
        eBtn(lang === 'fa' ? 'انصراف' : 'Cancel', {
          callbackData,
          style: 'danger',
          icon: 'cross',
        }),
      ],
    ],
  };
}

export function welcomeKeyboard(lang = 'fa') {
  const isFa = lang === 'fa';
  return {
    inline_keyboard: [
      [
        eBtn(isFa ? 'بله، برای خودم' : 'Yes, for myself', {
          callbackData: 'ob:self:yes',
          style: 'success',
          icon: 'check',
        }),
      ],
      [
        eBtn(isFa ? 'نه، کد مشاهده چرخه دارم' : "No, I have a partner's code", {
          callbackData: 'ob:self:partner',
          style: 'primary',
          icon: 'link',
        }),
      ],
      [
        eBtn(isFa ? 'Switch to English' : 'تغییر زبان به فارسی', {
          callbackData: 'ob:lang:toggle',
          icon: 'lang',
        }),
      ],
    ],
  };
}

export function partnerCodePromptKeyboard(lang = 'fa') {
  const isFa = lang === 'fa';
  return {
    inline_keyboard: [
      [backBtn(isFa ? 'بازگشت' : 'Back', 'ob:back:welcome')],
    ],
  };
}

const GOAL_ICON_KEYS = {
  period_timing: 'drop',
  understand_body: 'search',
  track_symptoms: 'clipboard',
  doctor_report: 'stethoscope',
  conceive: 'sparkle',
  pregnancy: 'pregnant',
  perimenopause: 'leaf',
  none: 'ban',
};

export function clueGoalsKeyboard(selectedGoals = [], lang = 'fa') {
  const isFa = lang === 'fa';
  const activeSet = new Set(Array.isArray(selectedGoals) ? selectedGoals : []);
  const rows = [];
  for (let i = 0; i < CLUE_GOALS.length; i += 2) {
    const row = [];
    for (const goal of [CLUE_GOALS[i], CLUE_GOALS[i + 1]]) {
      if (!goal) continue;
      const isSelected = activeSet.has(goal.id);
      const label = `${isSelected ? '✓ ' : ''}${isFa ? goal.fa : goal.en}`;
      row.push(
        eBtn(label, {
          callbackData: `ob:goal:${goal.id}`,
          style: isSelected ? 'success' : null,
          icon: GOAL_ICON_KEYS[goal.id] || null,
        }),
      );
    }
    rows.push(row);
  }
  rows.push([
    backBtn(isFa ? 'بازگشت' : 'Back', 'ob:back:welcome'),
    eBtn(isFa ? 'ادامه' : 'Next', { callbackData: 'ob:goal:next', style: 'primary', icon: 'next' }),
  ]);
  return { inline_keyboard: rows };
}

export function clueFreqKeyboard(currentFreq = null, lang = 'fa') {
  const isFa = lang === 'fa';
  const options = [
    { id: 'regular', icon: 'drop', en: "They're regular", fa: 'منظم هستند' },
    { id: 'irregular', icon: 'wavy', en: "They're irregular or unpredictable", fa: 'نامنظم یا غیرقابل پیش‌بینی' },
    { id: 'none', icon: 'pause', en: "I don't have periods", fa: 'پریود نمی‌شوم' },
    { id: 'unknown', icon: 'question', en: "I don't know", fa: 'مطمئن نیستم / نمی‌دانم' },
  ];
  const rows = options.map((opt) => [
    eBtn(`${currentFreq === opt.id ? '✓ ' : ''}${isFa ? opt.fa : opt.en}`, {
      callbackData: `ob:freq:${opt.id}`,
      style: currentFreq === opt.id ? 'success' : null,
      icon: opt.icon,
    }),
  ]);
  rows.push([backBtn(isFa ? 'بازگشت' : 'Back', 'ob:back:clue_goals')]);
  return { inline_keyboard: rows };
}

const TRACK_CAT_ICON_KEYS = {
  flow: 'drop',
  pms: 'dotOrange',
  feelings: 'mood',
  energy: 'energy',
  sex: 'heart',
  skin: 'sparkle',
  pain: 'pain',
};

export function clueTrackCategoriesKeyboard(selectedCats = [], lang = 'fa') {
  const isFa = lang === 'fa';
  const activeSet = new Set(Array.isArray(selectedCats) ? selectedCats : []);
  const rows = [];
  for (let i = 0; i < CLUE_TRACK_CATEGORIES.length; i += 2) {
    const row = [];
    for (const cat of [CLUE_TRACK_CATEGORIES[i], CLUE_TRACK_CATEGORIES[i + 1]]) {
      if (!cat) continue;
      const isSelected = activeSet.has(cat.id);
      const label = `${isSelected ? '✓ ' : ''}${isFa ? cat.fa : cat.en}`;
      row.push(
        eBtn(label, {
          callbackData: `ob:track:${cat.id}`,
          style: isSelected ? 'success' : null,
          icon: TRACK_CAT_ICON_KEYS[cat.id] || null,
        }),
      );
    }
    rows.push(row);
  }
  rows.push([
    eBtn(isFa ? 'مطمئن نیستم' : 'Not sure', { callbackData: 'ob:track:skip', icon: 'question' }),
    eBtn(isFa ? 'ادامه' : 'Next', { callbackData: 'ob:track:next', style: 'primary', icon: 'next' }),
  ]);
  rows.push([backBtn(isFa ? 'بازگشت' : 'Back', 'ob:back:clue_freq')]);
  return { inline_keyboard: rows };
}

export function clueBleedDaysKeyboard(selectedDays = 4, lang = 'fa') {
  const isFa = lang === 'fa';
  const cur = Number(selectedDays) || 4;
  const makeDayBtn = (d) => {
    const dStr = isFa ? toPersianDigits(d) : String(d);
    const label = d === 8
      ? (isFa ? `${dStr}+ روز` : `${dStr}+ days`)
      : (isFa ? `${dStr} روز` : `${dStr} day${d === 1 ? '' : 's'}`);
    const isSelected = cur === d;
    return eBtn(`${isSelected ? '✓ ' : ''}${label}`, {
      callbackData: `ob:bleed:${d}`,
      style: isSelected ? 'success' : null,
      icon: isSelected ? 'check' : 'drop',
    });
  };
  return {
    inline_keyboard: [
      [1, 2, 3, 4].map(makeDayBtn),
      [5, 6, 7, 8].map(makeDayBtn),
      [
        eBtn(isFa ? 'مطمئن نیستم' : 'Not sure', { callbackData: 'ob:bleed:skip', icon: 'question' }),
        eBtn(isFa ? 'ادامه' : 'Next', { callbackData: 'ob:bleed:next', style: 'primary', icon: 'next' }),
      ],
      [backBtn(isFa ? 'بازگشت' : 'Back', 'ob:back:clue_track')],
    ],
  };
}

export function clueBirthControlKeyboard(currentBc = null, lang = 'fa', safety = {}) {
  const isFa = lang === 'fa';
  const rows = [];
  for (let i = 0; i < CLUE_BIRTH_CONTROL_METHODS.length; i += 2) {
    const row = [];
    for (const m of [CLUE_BIRTH_CONTROL_METHODS[i], CLUE_BIRTH_CONTROL_METHODS[i + 1]]) {
      if (!m) continue;
      const isSelected = currentBc === m.id;
      const shortLabel = getContraceptionLabel(m.id, lang).replace(/\s*\(.*?\)/g, '');
      row.push(
        eBtn(`${isSelected ? '✓ ' : ''}${shortLabel}`, {
          callbackData: `ob:bc:${m.id}`,
          style: isSelected ? 'success' : null,
          icon: isSelected ? 'checkBox' : 'pill',
        }),
      );
    }
    rows.push(row);
  }
  const isPostpartum = Boolean(safety?.isPostpartum);
  const isBreastfeeding = Boolean(safety?.isBreastfeeding);
  const isPcos = Boolean(safety?.pcosDiagnosed);
  rows.push([
    eBtn(`${isPostpartum ? '✓ ' : ''}${isFa ? 'پس از زایمان' : 'Postpartum'}`, {
      callbackData: 'ob:safety:postpartum',
      style: isPostpartum ? 'success' : null,
      icon: 'baby',
    }),
    eBtn(`${isBreastfeeding ? '✓ ' : ''}${isFa ? 'شیردهی' : 'Breastfeeding'}`, {
      callbackData: 'ob:safety:breastfeeding',
      style: isBreastfeeding ? 'success' : null,
      icon: 'baby',
    }),
  ]);
  rows.push([
    eBtn(`${isPcos ? '✓ ' : ''}${isFa ? 'تشخیص PCOS (تخمدان پلی‌کیستیک)' : 'PCOS diagnosed'}`, {
      callbackData: 'ob:safety:pcos',
      style: isPcos ? 'success' : null,
      icon: 'stethoscope',
    }),
  ]);
  rows.push([
    eBtn(isFa ? 'ترجیح می‌دهم نگویم' : 'Prefer not to share', { callbackData: 'ob:bc:skip', icon: 'lock' }),
    eBtn(isFa ? 'ادامه' : 'Next', { callbackData: 'ob:bc:next', style: 'primary', icon: 'next' }),
  ]);
  rows.push([backBtn(isFa ? 'بازگشت' : 'Back', 'ob:back:clue_bleed_days')]);
  return { inline_keyboard: rows };
}

export function clueReminderPreviewKeyboard(user = {}) {
  const isFa = user?.lang !== 'en';
  const days = user?.remindDaysBefore ?? 1;
  const timeStr = user?.remindTime || '12:00';
  const discreet = user?.discreet !== false;
  const daysLabel = isFa
    ? `${toPersianDigits(days)} روز قبل`
    : `${days} day${days === 1 ? '' : 's'} before`;
  const timeLabel = isFa ? toPersianDigits(timeStr) : timeStr;
  const msgLabel = isFa
    ? (discreet ? 'متن محرمانه' : 'متن واضح')
    : (discreet ? 'Discreet message' : 'Detailed message');

  return {
    inline_keyboard: [
      [
        eBtn(daysLabel, { callbackData: 'ob:rem_opt:days', icon: 'calendar' }),
        eBtn(timeLabel, { callbackData: 'ob:rem_opt:time', icon: 'alarm' }),
      ],
      [eBtn(msgLabel, { callbackData: 'ob:rem_opt:discreet', icon: discreet ? 'lock' : 'unlock' })],
      [
        eBtn(isFa ? 'شاید بعداً' : 'Maybe later', { callbackData: 'ob:remind:later', icon: 'pause' }),
        eBtn(isFa ? 'بله، روشن کن' : 'Yes, turn on', { callbackData: 'ob:remind:yes', style: 'success', icon: 'check' }),
      ],
      [backBtn(isFa ? 'بازگشت' : 'Back', 'ob:back:timezone_cities')],
    ],
  };
}

export function privacyKeyboard(lang = 'fa') {
  const isFa = lang === 'fa';
  return {
    inline_keyboard: [
      [
        eBtn(isFa ? 'موافقم و ادامه' : 'I agree and continue', {
          callbackData: 'ob:consent:agree',
          style: 'success',
          icon: 'check',
        }),
      ],
      [
        eBtn(isFa ? 'فعلاً نه' : 'Not now', {
          callbackData: 'ob:consent:decline',
          style: 'danger',
          icon: 'cross',
        }),
      ],
    ],
  };
}

export function ageBandKeyboard(lang = 'fa') {
  const isFa = lang === 'fa';
  return {
    inline_keyboard: [
      [
        eBtn(
          isFa ? 'زیر ۱۸ سال (ریتم نوجوانی ۲۱–۴۵ روز)' : 'Under 18 (Teen rhythm, 21–45 days)',
          { callbackData: 'ob:age:under18', style: 'primary', icon: 'girl' },
        ),
      ],
      [
        eBtn(
          isFa ? '۱۸ سال به بالا (ریتم بزرگسال ۲۴–۳۸ روز)' : '18 and older (Adult rhythm, 24–38 days)',
          { callbackData: 'ob:age:adult', style: 'primary', icon: 'woman' },
        ),
      ],
      [backBtn(isFa ? 'بازگشت' : 'Back', 'ob:back:privacy')],
    ],
  };
}

export function citySelectionKeyboard(lang = 'fa') {
  const isFa = lang === 'fa';
  const rows = [];
  const topCities = getCommonCities(lang).slice(0, 8);
  for (let i = 0; i < topCities.length; i += 2) {
    const row = [eBtn(topCities[i][0], { callbackData: `ob:tz_set:${topCities[i][1]}`, icon: 'globe' })];
    if (i + 1 < topCities.length) {
      row.push(eBtn(topCities[i + 1][0], { callbackData: `ob:tz_set:${topCities[i + 1][1]}`, icon: 'globe' }));
    }
    rows.push(row);
  }
  rows.push([
    eBtn(isFa ? 'نام شهر دیگر' : 'Type city', {
      callbackData: 'ob:tz:type_city',
      style: 'primary',
      icon: 'write',
    }),
    eBtn(isFa ? 'ساعت فعلی' : 'Pick hour', {
      callbackData: 'ob:tz:current_time',
      icon: 'clock',
    }),
  ]);
  rows.push([
    eBtn(isFa ? 'رد شدن' : 'Skip', { callbackData: 'ob:tz_skip', icon: 'skip' }),
    backBtn(isFa ? 'بازگشت' : 'Back', 'ob:back:clue_bc'),
  ]);
  return { inline_keyboard: rows };
}

export function timeSelectionKeyboard(lang = 'fa') {
  const isFa = lang === 'fa';
  const rows = [];
  let currentRow = [];
  for (let h = 0; h < 24; h++) {
    const raw = `${String(h).padStart(2, '0')}:00`;
    const label = isFa ? toPersianDigits(raw) : raw;
    currentRow.push({ text: label, callback_data: `ob:tz_hour:${h}` });
    if (currentRow.length === 4) {
      rows.push(currentRow);
      currentRow = [];
    }
  }
  rows.push([backBtn(isFa ? 'بازگشت' : 'Back', 'ob:back:timezone_cities')]);
  return { inline_keyboard: rows };
}

export function timezoneConfirmKeyboard(tzName, lang = 'fa') {
  const isFa = lang === 'fa';
  return {
    inline_keyboard: [
      [
        eBtn(isFa ? 'بله، درسته' : 'Yes, that is right', {
          callbackData: `ob:tz_set:${tzName}`,
          style: 'success',
          icon: 'check',
        }),
        eBtn(isFa ? 'تغییر شهر' : 'Choose another', { callbackData: 'ob:tz:choose_city', icon: 'globe' }),
      ],
    ],
  };
}

export function periodDateKeyboard(lang = 'fa') {
  const isFa = lang === 'fa';
  return {
    inline_keyboard: [
      [
        eBtn(isFa ? 'امروز' : 'Today', { callbackData: 'ob:pdate:today', style: 'primary', icon: 'calendar' }),
        eBtn(isFa ? 'دیروز' : 'Yesterday', { callbackData: 'ob:pdate:yesterday', style: 'primary', icon: 'calendar' }),
      ],
      [
        eBtn(isFa ? 'انتخاب از تقویم' : 'Pick a date', { callbackData: 'ob:pdate:calendar', icon: 'calendar' }),
        eBtn(isFa ? 'یادم نیست' : 'I do not remember', { callbackData: 'ob:pdate:unknown', icon: 'question' }),
      ],
      [eBtn(isFa ? 'فعلاً ثبت نمی‌کنم' : 'Skip for now', { callbackData: 'ob:pdate:not_tracking', icon: 'pause' })],
      [backBtn(isFa ? 'بازگشت' : 'Back', 'ob:back:clue_reminder')],
    ],
  };
}

export function approxDateKeyboard(lang = 'fa') {
  const isFa = lang === 'fa';
  return {
    inline_keyboard: [
      [
        { text: isFa ? 'حدود ۲ هفته پیش' : 'About 2 weeks ago', callback_data: 'ob:approx:14' },
        { text: isFa ? 'حدود ۳ هفته پیش' : 'About 3 weeks ago', callback_data: 'ob:approx:21' },
      ],
      [
        { text: isFa ? 'حدود ۴ هفته پیش' : 'About 4 weeks ago', callback_data: 'ob:approx:28' },
        { text: isFa ? 'بیش از یک ماه پیش' : 'More than a month ago', callback_data: 'ob:approx:35' },
      ],
      [{ text: isFa ? 'مطمئن نیستم' : 'Not sure', callback_data: 'ob:approx:placeholder' }],
      [backBtn(isFa ? 'بازگشت' : 'Back', 'ob:back:period_date')],
    ],
  };
}

export function cycleLengthKeyboard(lang = 'fa', { backCallback = 'ob:back:period_date' } = {}) {
  const isFa = lang === 'fa';
  const num = (n) => (isFa ? toPersianDigits(n) : String(n));
  const rows = [
    [
      { text: num(25), callback_data: 'ob:clen:25' },
      { text: num(26), callback_data: 'ob:clen:26' },
      { text: num(27), callback_data: 'ob:clen:27' },
      { text: num(28), callback_data: 'ob:clen:28' },
    ],
    [
      { text: num(29), callback_data: 'ob:clen:29' },
      { text: num(30), callback_data: 'ob:clen:30' },
      { text: num(31), callback_data: 'ob:clen:31' },
      { text: num(32), callback_data: 'ob:clen:32' },
    ],
    [
      { text: num(33), callback_data: 'ob:clen:33' },
      { text: num(34), callback_data: 'ob:clen:34' },
      { text: num(35), callback_data: 'ob:clen:35' },
      eBtn(isFa ? 'سایر' : 'Other', { callbackData: 'ob:clen:other', icon: 'numbers' }),
    ],
    [
      eBtn(isFa ? 'چرخه‌های نامنظم' : 'Irregular cycles', { callbackData: 'ob:clen:irregular', icon: 'wavy' }),
      eBtn(isFa ? 'مطمئن نیستم' : 'Not sure', { callbackData: 'ob:clen:placeholder', icon: 'question' }),
    ],
    [backBtn(isFa ? 'بازگشت' : 'Back', backCallback)],
  ];
  return { inline_keyboard: rows };
}

export function remindersKeyboard(lang = 'fa') {
  const isFa = lang === 'fa';
  return {
    inline_keyboard: [
      [
        eBtn(isFa ? 'بله، نمایش بده' : 'Yes, show heads-up', {
          callbackData: 'ob:remind:yes',
          style: 'success',
          icon: 'bell',
        }),
      ],
      [eBtn(isFa ? 'فعلاً نه' : 'Not now', { callbackData: 'ob:remind:no', icon: 'bellOff' })],
      [backBtn(isFa ? 'بازگشت' : 'Back', 'ob:back:cycle_length')],
    ],
  };
}

export function allSetKeyboard(lang = 'fa') {
  const isFa = lang === 'fa';
  return {
    inline_keyboard: [
      [eBtn(isFa ? 'ثبت پریود' : 'Log period', { callbackData: 'menu:log_period', style: 'success', icon: 'drop' })],
      [eBtn(isFa ? 'وضعیت چرخه من' : 'My cycle', { callbackData: 'menu:status', style: 'primary', icon: 'chart' })],
      [eBtn(isFa ? 'تنظیمات و حریم خصوصی' : 'Settings & Privacy', { callbackData: 'menu:settings', icon: 'gear' })],
    ],
  };
}

export function homeKeyboard(user, activePeriod = null) {
  const lang = user?.lang === 'en' ? 'en' : 'fa';
  const isFa = lang === 'fa';

  const periodBtn = activePeriod
    ? [eBtn(isFa ? 'پایان پریود' : 'End Period', { callbackData: 'menu:period_end', style: 'primary', icon: 'drop' })]
    : [eBtn(isFa ? 'ثبت شروع پریود' : 'Log Period Start', { callbackData: 'menu:period_start', style: 'success', icon: 'drop' })];

  return {
    inline_keyboard: [
      periodBtn,
      [
        eBtn(isFa ? 'ثبت امروز' : 'Daily Log', { callbackData: 'menu:log_today', style: 'primary', icon: 'note' }),
        eBtn(isFa ? 'چرخه و تاریخچه' : 'Cycle & History', { callbackData: 'menu:status', icon: 'crystal' }),
      ],
    ],
  };
}

export function statusPhotoKeyboard(user, activePeriod = null, phaseKey = 'follicular') {
  const lang = user?.lang === 'en' ? 'en' : 'fa';
  const isFa = lang === 'fa';
  const phaseCopy = (PHASE_INFO_COPY[lang] || PHASE_INFO_COPY.en)[phaseKey] || (PHASE_INFO_COPY[lang] || PHASE_INFO_COPY.en).follicular;
  const phaseLabel = phaseCopy.title;

  return {
    inline_keyboard: [
      [
        activePeriod
          ? eBtn(isFa ? 'پایان پریود' : 'End Period', { callbackData: 'menu:period_end', style: 'primary', icon: 'drop' })
          : eBtn(isFa ? 'ثبت پریود' : 'Log Period', { callbackData: 'menu:period_start', style: 'success', icon: 'drop' }),
        eBtn(isFa ? 'حالت چطوره؟' : 'How do you feel?', { callbackData: 'menu:feel', style: 'primary', icon: 'orangeHeart' }),
      ],
      [
        eBtn(isFa ? 'تقویم و پیش‌بینی' : 'Forecast & Calendar', { callbackData: 'menu:forecast', icon: 'calendar' }),
        eBtn(phaseLabel, { callbackData: 'phase:info', icon: 'info' }),
      ],
      [
        eBtn(isFa ? 'آمار و تحلیل چرخه' : 'Cycle Analytics', { callbackData: 'menu:stats', icon: 'chart' }),
        eBtn(isFa ? 'تنظیمات' : 'Settings', { callbackData: 'menu:settings', icon: 'gear' }),
      ],
    ],
  };
}

export function feelKeyboard(yyyymmdd, mask = 0, lang = 'fa') {
  const isFa = lang === 'fa';
  const rows = [];
  for (let i = 0; i < FEEL_OPTIONS.length; i += 3) {
    const row = [];
    for (let j = i; j < i + 3 && j < FEEL_OPTIONS.length; j++) {
      const opt = FEEL_OPTIONS[j];
      const selected = (mask & (1 << j)) !== 0;
      const baseLabel = isFa ? opt.fa : opt.en;
      const label = selected ? `${baseLabel} ✓` : baseLabel;
      row.push(
        eBtn(label, {
          callbackData: `feel:${yyyymmdd}:${mask}:${j}`,
          style: selected ? 'primary' : null,
          icon: opt.emojiKey,
        }),
      );
    }
    rows.push(row);
  }
  rows.push([
    eBtn(isFa ? 'ذخیره ثبت' : 'Save Log', {
      callbackData: `feel:save:${yyyymmdd}:${mask}`,
      style: 'success',
      icon: 'check',
    }),
    eBtn(isFa ? 'انصراف' : 'Cancel', {
      callbackData: 'feel:cancel',
      style: 'danger',
      icon: 'cross',
    }),
  ]);
  return { inline_keyboard: rows };
}

export function feelConfirmationKeyboard(yyyymmdd, lang = 'fa') {
  const isFa = lang === 'fa';
  return {
    inline_keyboard: [
      [
        eBtn(isFa ? 'مشاهده چرخه' : 'View Cycle', { callbackData: 'menu:status', style: 'primary', icon: 'chart' }),
        eBtn(isFa ? 'تقویم' : 'Calendar', { callbackData: 'menu:forecast', icon: 'calendar' }),
        eBtn(isFa ? 'ویرایش' : 'Edit Log', { callbackData: `feel:edit:${yyyymmdd}`, icon: 'edit' }),
      ],
    ],
  };
}

export function phaseInfoKeyboard(lang = 'fa') {
  const isFa = lang === 'fa';
  return {
    inline_keyboard: [
      [
        eBtn(isFa ? 'حالت چطوره؟' : 'How do you feel?', { callbackData: 'menu:feel', style: 'primary', icon: 'orangeHeart' }),
        backBtn(isFa ? 'بازگشت به وضعیت' : 'Back', 'menu:status'),
      ],
    ],
  };
}

export function statusActionKeyboard(user, activePeriod = null) {
  const lang = user?.lang === 'en' ? 'en' : 'fa';
  const isFa = lang === 'fa';
  const rows = [];

  if (user?.predictionsPaused && !user?.isPregnant) {
    rows.push([
      eBtn(isFa ? 'ازسرگیری پیش‌بینی‌ها' : 'Resume Predictions', {
        callbackData: 'menu:resume_predictions',
        style: 'success',
        icon: 'play',
      }),
    ]);
  }

  rows.push([
    eBtn(isFa ? 'افزودن پریود گذشته' : 'Add Past Period', {
      callbackData: 'hist:add_wizard',
      style: 'success',
      icon: 'plus',
    }),
    eBtn(isFa ? 'آمار کامل' : 'Full Stats', { callbackData: 'menu:stats', icon: 'trend' }),
  ]);

  rows.push([
    activePeriod
      ? eBtn(isFa ? 'پایان پریود' : 'End Period', { callbackData: 'menu:period_end', style: 'primary', icon: 'drop' })
      : eBtn(isFa ? 'شروع پریود' : 'Log Period Start', { callbackData: 'menu:period_start', style: 'primary', icon: 'drop' }),
    eBtn(isFa ? 'ویرایش تاریخچه' : 'Edit History', { callbackData: 'menu:history', icon: 'scroll' }),
  ]);

  rows.push(homeBackRow(lang));
  return { inline_keyboard: rows };
}

export function statsActionKeyboard(lang = 'fa') {
  const isFa = lang === 'fa';
  return {
    inline_keyboard: [
      [
        eBtn(isFa ? 'چرخه و تاریخچه' : 'Cycle & History', { callbackData: 'menu:status', style: 'primary', icon: 'crystal' }),
        eBtn(isFa ? 'ویرایش دوره‌ها' : 'Edit Periods', { callbackData: 'menu:history', icon: 'scroll' }),
      ],
      homeBackRow(lang),
    ],
  };
}

export function guideKeyboard(lang = 'fa') {
  const isFa = lang === 'fa';
  return {
    inline_keyboard: [
      [
        eBtn(isFa ? 'روش پیش‌بینی' : 'Predictions', { callbackData: 'help:predictions', style: 'primary', icon: 'crystal' }),
        eBtn(isFa ? 'حریم خصوصی' : 'Privacy', { callbackData: 'help:privacy', style: 'primary', icon: 'lock' }),
      ],
      homeBackRow(lang),
    ],
  };
}

export function privacyHubKeyboard(lang = 'fa') {
  const isFa = lang === 'fa';
  return {
    inline_keyboard: [
      [
        eBtn(isFa ? 'دریافت خروجی JSON' : 'Export My Data (JSON)', {
          callbackData: 'menu:export',
          style: 'primary',
          icon: 'folder',
        }),
      ],
      [
        eBtn(isFa ? 'حذف دائمی تمام داده‌ها' : 'Delete All My Data', {
          callbackData: 'menu:delete_data',
          style: 'danger',
          icon: 'trash',
        }),
      ],
      homeBackRow(lang),
    ],
  };
}

export function settingsKeyboard(user) {
  const lang = user?.lang === 'en' ? 'en' : 'fa';
  const isFa = lang === 'fa';
  const pushState = user.pushOn ? (isFa ? 'روشن' : 'ON') : (isFa ? 'خاموش' : 'OFF');
  const discreetLabel = user.discreet
    ? (isFa ? 'اعلان: محرمانه (Orbit)' : 'Push style: Discreet (Orbit)')
    : (isFa ? 'اعلان: با جزئیات' : 'Push style: Detailed');
  const fertileState = user.fertileMsgsOn ? (isFa ? 'روشن' : 'ON') : (isFa ? 'خاموش' : 'OFF');
  const teenLabel = user.isTeen
    ? (isFa ? 'نوجوان (۲۱–۴۵)' : 'Teen (21–45d)')
    : (isFa ? 'بزرگسال (۲۴–۳۸)' : 'Adult (24–38d)');
  const cycleLenLabel = user.periodFrequency === 'irregular'
    ? (isFa ? 'طول چرخه: نامنظم' : 'Cycle: Irregular')
    : user.typicalCycleLength
      ? (isFa ? `طول چرخه: ~${toPersianDigits(user.typicalCycleLength)} روز` : `Cycle: ~${user.typicalCycleLength}d`)
      : (isFa ? 'طول چرخه: خودکار' : 'Cycle: Auto');

  const rows = [
    [
      eBtn(isFa ? 'زبان: فارسی' : 'Language: EN', { callbackData: 'set:lang', style: 'primary', icon: 'lang' }),
      eBtn(user.tz || 'UTC', { callbackData: 'set_tz', icon: 'globe' }),
    ],
    [
      eBtn(cycleLenLabel, { callbackData: 'set:clen', icon: 'ruler' }),
      eBtn(teenLabel, {
        callbackData: 'toggle_teen',
        icon: user.isTeen ? 'girl' : 'woman',
      }),
    ],
    [
      eBtn(isFa ? 'هشدار داخل ربات' : 'In-bot alerts', {
        callbackData: 'toggle_reminders',
        style: user.remindersOn ? 'success' : null,
        icon: user.remindersOn ? 'bell' : 'bellOff',
      }),
      eBtn(isFa ? `اعلان خودکار: ${pushState}` : `Push: ${pushState}`, {
        callbackData: 'rm:toggle_push',
        style: user.pushOn ? 'success' : null,
        icon: user.pushOn ? 'bell' : 'bellOff',
      }),
    ],
  ];

  if (user.pushOn) {
    rows.push([
      eBtn(discreetLabel, {
        callbackData: 'rm:toggle_discreet',
        icon: user.discreet ? 'lock' : 'unlock',
      }),
    ]);
  }

  rows.push(
    [
      eBtn(isFa ? `باروری: ${fertileState}` : `Fertile: ${fertileState}`, {
        callbackData: 'toggle_fertile',
        icon: user.fertileMsgsOn ? 'bloom' : 'dotWhite',
      }),
      eBtn(
        isFa
          ? `بارداری / توقف: ${user.isPregnant ? 'روشن' : 'خاموش'}`
          : `Pregnancy: ${user.isPregnant ? 'ON' : 'OFF'}`,
        { callbackData: 'toggle_pregnancy', icon: 'pregnant' },
      ),
    ],
    [
      eBtn(
        isFa
          ? `شیردهی: ${user.isBreastfeeding ? 'روشن' : 'خاموش'}`
          : `Breastfeeding: ${user.isBreastfeeding ? 'ON' : 'OFF'}`,
        {
          callbackData: 'toggle_breastfeeding',
          style: user.isBreastfeeding ? 'success' : null,
          icon: 'baby',
        },
      ),
      eBtn(
        isFa
          ? `PCOS: ${user.pcosDiagnosed ? 'روشن' : 'خاموش'}`
          : `PCOS: ${user.pcosDiagnosed ? 'ON' : 'OFF'}`,
        {
          callbackData: 'toggle_pcos',
          style: user.pcosDiagnosed ? 'success' : null,
          icon: 'stethoscope',
        },
      ),
    ],
    [
      eBtn(isFa ? 'حالت چرخه / پیشگیری / پس از زایمان' : 'Modes, Postpartum & Birth Control', {
        callbackData: 'menu:modes',
        icon: 'refresh',
      }),
    ],
    [
      eBtn(isFa ? 'اشتراک با پارتنر' : 'Partner Sharing', {
        callbackData: 'menu:partner_share',
        style: 'primary',
        icon: 'handshake',
      }),
    ],
    [
      eBtn(isFa ? 'خروجی JSON' : 'Export JSON', { callbackData: 'menu:export', icon: 'folder' }),
      eBtn(isFa ? 'حذف داده‌ها' : 'Delete data', { callbackData: 'menu:delete_data', style: 'danger', icon: 'trash' }),
    ],
    homeBackRow(lang),
  );

  return { inline_keyboard: rows };
}

export function pushConsentKeyboard(lang = 'fa') {
  const isFa = lang === 'fa';
  return {
    inline_keyboard: [
      [
        eBtn(isFa ? 'موافقم و فعال کن' : 'Agree & Enable', { callbackData: 'rm:consent_push', style: 'success', icon: 'check' }),
        eBtn(isFa ? 'فعلاً نه' : 'Not Now', { callbackData: 'rm:decline_push', style: 'danger', icon: 'cross' }),
      ],
    ],
  };
}

export function confirmationKeyboard(prefix, lang = 'fa') {
  const isFa = lang === 'fa';
  return {
    inline_keyboard: [
      [
        eBtn(isFa ? 'بله، مطمئنم' : 'Yes, Confirm', { callbackData: `${prefix}_yes`, style: 'danger', icon: 'warning' }),
        eBtn(isFa ? 'انصراف' : 'Cancel', { callbackData: `${prefix}_no`, style: 'primary', icon: 'cross' }),
      ],
    ],
  };
}

export function quickDateKeyboard(prefix, todayISO, lang = 'fa') {
  const isFa = lang === 'fa';
  const today = parseISODate(todayISO);
  const yesterday = addDays(today, -1);
  const twoDaysAgo = addDays(today, -2);

  return {
    inline_keyboard: [
      [
        eBtn(isFa ? 'امروز' : 'Today', { callbackData: `${prefix}_${formatISODate(today)}`, style: 'primary', icon: 'calendar' }),
        eBtn(isFa ? 'دیروز' : 'Yesterday', { callbackData: `${prefix}_${formatISODate(yesterday)}`, style: 'primary', icon: 'calendar' }),
      ],
      [
        eBtn(isFa ? '۲ روز پیش' : '2 days ago', { callbackData: `${prefix}_${formatISODate(twoDaysAgo)}`, icon: 'spiralCal' }),
        eBtn(isFa ? 'انتخاب تاریخ اخیر' : 'Pick a date', { callbackData: `${prefix}_custom`, icon: 'calendar' }),
      ],
      homeBackRow(lang),
    ],
  };
}

export function recentDatesKeyboard(prefix, todayISO, daysBack = 14, lang = 'fa') {
  const today = parseISODate(todayISO);
  const rows = [];
  for (let i = 0; i < daysBack; i++) {
    const d = addDays(today, -i);
    rows.push([
      {
        text: `📅 ${formatLocalizedDate(d, lang, true)}`,
        callback_data: `${prefix}_${formatISODate(d)}`,
      },
    ]);
  }
  rows.push(homeBackRow(lang));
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

// Compact Daily Log keyboard: Flow, Symptoms, Mood, Note, Home, Done
export function dailyLogMenuKeyboard(logDate, log = null, lang = 'fa', options = {}) {
  const isFa = lang === 'fa';
  const flowText = log?.flow
    ? `${isFa ? 'خونریزی' : 'Flow'}: ${formatFlowLabel(log.flow, lang)}`
    : (isFa ? 'خونریزی' : 'Flow');
  const painText = log?.painLevel != null
    ? `${isFa ? 'درد' : 'Pain'}: ${isFa ? toPersianDigits(log.painLevel) : log.painLevel}/5`
    : (isFa ? 'دل‌درد' : 'Pain');
  const pmsCount = Array.isArray(log?.pmsSymptoms) ? log.pmsSymptoms.length : 0;
  const pmsText = pmsCount > 0
    ? `PMS: ${isFa ? toPersianDigits(pmsCount) : pmsCount}`
    : 'PMS';
  const moodText = log?.mood
    ? `${isFa ? 'احساسات' : 'Mood'}: ${formatMoodLabel(log.mood, lang)}`
    : (isFa ? 'احساسات' : 'Feelings');
  const energyText = log?.energyLevel
    ? `${isFa ? 'انرژی' : 'Energy'}: ${formatEnergyLabel(log.energyLevel, lang)}`
    : (isFa ? 'انرژی' : 'Energy');
  const skinText = log?.skinCondition
    ? `${isFa ? 'پوست' : 'Skin'}: ${formatSkinLabel(log.skinCondition, lang)}`
    : (isFa ? 'پوست' : 'Skin');
  const sexText = log?.sexActivity
    ? `${isFa ? 'رابطه' : 'Sex'}: ${formatSexLabel(log.sexActivity, lang)}`
    : (isFa ? 'رابطه' : 'Sex life');
  const symCount = Array.isArray(log?.symptoms) ? log.symptoms.length : 0;
  const symText = symCount > 0
    ? `${isFa ? 'علائم' : 'Symptoms'}: ${isFa ? toPersianDigits(symCount) : symCount}`
    : (isFa ? 'علائم دیگر' : 'Symptoms');
  const noteBtnText = log?.note
    ? (isFa ? 'ویرایش یادداشت' : 'Edit Note')
    : (isFa ? 'یادداشت' : 'Note');
  const mucusBtnText = log?.cervicalMucus
    ? `${isFa ? 'ترشحات' : 'Fluid'}: ${formatMucusLabel(log.cervicalMucus, lang).split(' ')[0]}`
    : (isFa ? 'ترشحات' : 'Fluid');
  const bbtBtnText = log?.bbtTemp != null
    ? `${isFa ? 'دما' : 'BBT'}: ${formatBbtDisplay(log.bbtTemp, lang)}`
    : (isFa ? 'دمای پایه (BBT)' : 'BBT Temp');
  const distBtnText = log?.tempDisturbance && log.tempDisturbance !== 'none'
    ? `${isFa ? 'اختلال دما' : 'Disturbed'}: ${formatTempDisturbanceLabel(log.tempDisturbance, lang)}`
    : (isFa ? 'اختلال دما' : 'Temp Factor');
  const lhBtnText = log?.lhResult
    ? `LH: ${formatLhLabel(log.lhResult, lang).split(' ')[0]}`
    : (isFa ? 'تست LH' : 'LH Test');

  const btnEntries = [
    { cat: 'flow', btn: eBtn(flowText, { callbackData: `log_flow:${logDate}`, icon: 'drop' }) },
    { cat: 'pain', btn: eBtn(painText, { callbackData: `log_pain:${logDate}`, icon: 'pain' }) },
    { cat: 'pms', btn: eBtn(pmsText, { callbackData: `log_pms:${logDate}`, icon: 'dotOrange' }) },
    { cat: 'feelings', btn: eBtn(moodText, { callbackData: `log_mood:${logDate}`, icon: 'mood' }) },
    { cat: 'energy', btn: eBtn(energyText, { callbackData: `log_energy:${logDate}`, icon: 'energy' }) },
    { cat: 'skin', btn: eBtn(skinText, { callbackData: `log_skin:${logDate}`, icon: 'sparkle' }) },
    { cat: 'sex', btn: eBtn(sexText, { callbackData: `log_sex:${logDate}`, icon: 'heart' }) },
    { cat: 'symptoms', btn: eBtn(symText, { callbackData: `log_symptoms:${logDate}`, icon: 'clipboard' }) },
    { cat: 'bbt', btn: eBtn(bbtBtnText, { callbackData: `log_bbt:${logDate}`, icon: 'fluid' }) },
    { cat: 'tdist', btn: eBtn(distBtnText, { callbackData: `log_tdist:${logDate}`, icon: 'warning' }) },
    { cat: 'lh', btn: eBtn(lhBtnText, { callbackData: `log_lh:${logDate}`, icon: 'search' }) },
    { cat: 'note', btn: eBtn(noteBtnText, { callbackData: `log_note_prompt:${logDate}`, icon: log?.note ? 'edit' : 'note' }) },
    { cat: 'fluid', btn: eBtn(mucusBtnText, { callbackData: `log_mucus:${logDate}`, icon: 'fluid' }) },
  ];

  // Adaptively prioritize user-selected tracking categories & current cycle phase
  const preferred = new Set(Array.isArray(options.trackingCategories) ? options.trackingCategories : []);
  const phaseBoost = new Set();
  if (options.cyclePhaseKey === 'menstrual') {
    phaseBoost.add('flow');
    phaseBoost.add('pain');
  } else if (options.cyclePhaseKey === 'fertile' || options.cyclePhaseKey === 'ovulatory') {
    phaseBoost.add('fluid');
    phaseBoost.add('sex');
    phaseBoost.add('bbt');
    phaseBoost.add('lh');
  } else if (options.cyclePhaseKey === 'follicular') {
    phaseBoost.add('bbt');
    phaseBoost.add('lh');
  } else if (options.cyclePhaseKey === 'luteal') {
    phaseBoost.add('pms');
    phaseBoost.add('feelings');
    phaseBoost.add('energy');
  }

  if (preferred.size > 0 || phaseBoost.size > 0) {
    btnEntries.sort((a, b) => {
      const score = (x) => (preferred.has(x.cat) ? 2 : 0) + (phaseBoost.has(x.cat) ? 1 : 0);
      return score(b) - score(a);
    });
  }

  const rows = [];
  for (let i = 0; i < btnEntries.length; i += 2) {
    rows.push(btnEntries.slice(i, i + 2).map((e) => e.btn));
  }
  rows.push([
    eBtn(isFa ? 'خانه' : 'Home', { callbackData: 'menu:home', style: 'primary', icon: 'home' }),
    eBtn(isFa ? 'ثبت نهایی' : 'Done', { callbackData: 'log_close', style: 'success', icon: 'check' }),
  ]);

  return { inline_keyboard: rows };
}

export function flowKeyboard(logDate, lang = 'fa') {
  const isFa = lang === 'fa';
  return {
    inline_keyboard: [
      [
        eBtn(isFa ? 'ندارد' : 'None', { callbackData: `logflow_${logDate}_none`, icon: 'ban' }),
        eBtn(isFa ? 'لکه‌بینی' : 'Spotting', { callbackData: `logflow_${logDate}_spotting`, icon: 'drop' }),
      ],
      [
        eBtn(isFa ? 'کم' : 'Light', { callbackData: `logflow_${logDate}_light`, icon: 'drop' }),
        eBtn(isFa ? 'متوسط' : 'Medium', { callbackData: `logflow_${logDate}_medium`, icon: 'drop' }),
        eBtn(isFa ? 'شدید' : 'Heavy', { callbackData: `logflow_${logDate}_heavy`, icon: 'drop' }),
      ],
      [backBtn(isFa ? 'بازگشت' : 'Back', `log_back:${logDate}`)],
    ],
  };
}

const SYMPTOM_ICON_KEYS = {
  cramps: 'pain',
  headache: 'headacheFace',
  bloating: 'balloon',
  fatigue: 'sleepy',
  'tender breasts': 'bloom',
  backache: 'pain',
  acne: 'dotOrange',
  nausea: 'warning',
};

export function symptomsKeyboard(logDate, activeSymptoms = [], lang = 'fa') {
  const isFa = lang === 'fa';
  const activeSet = new Set(activeSymptoms || []);
  const fmtSym = (s) => (isFa ? formatSymptomLabel(s, 'fa') : s[0].toUpperCase() + s.slice(1));
  const rows = [];
  for (let i = 0; i < COMMON_SYMPTOMS.length; i += 2) {
    const sym1 = COMMON_SYMPTOMS[i];
    const check1 = activeSet.has(sym1) ? '✓ ' : '';
    const row = [
      eBtn(check1 + fmtSym(sym1), {
        callbackData: `logsymptom_${logDate}_${sym1}`,
        icon: SYMPTOM_ICON_KEYS[sym1] || 'sparkle',
      }),
    ];

    if (i + 1 < COMMON_SYMPTOMS.length) {
      const sym2 = COMMON_SYMPTOMS[i + 1];
      const check2 = activeSet.has(sym2) ? '✓ ' : '';
      row.push(
        eBtn(check2 + fmtSym(sym2), {
          callbackData: `logsymptom_${logDate}_${sym2}`,
          icon: SYMPTOM_ICON_KEYS[sym2] || 'sparkle',
        }),
      );
    }
    rows.push(row);
  }
  rows.push([eBtn(isFa ? 'تایید و بازگشت' : 'Done', { callbackData: `log_back:${logDate}`, style: 'success', icon: 'check' })]);
  return { inline_keyboard: rows };
}

const MOOD_ICON_KEYS = {
  calm: 'moon',
  happy: 'goodMood',
  energetic: 'energy',
  anxious: 'pleading',
  irritable: 'crampFace',
  sad: 'pleading',
};

export function moodKeyboard(logDate, activeMood = null, lang = 'fa') {
  const isFa = lang === 'fa';
  const fmtMood = (m) => (isFa ? formatMoodLabel(m, 'fa') : m[0].toUpperCase() + m.slice(1));
  const rows = [];
  for (let i = 0; i < COMMON_MOODS.length; i += 2) {
    const m1 = COMMON_MOODS[i];
    const check1 = activeMood === m1 ? '✓ ' : '';
    const row = [
      eBtn(check1 + fmtMood(m1), {
        callbackData: `logmood_${logDate}_${m1}`,
        icon: MOOD_ICON_KEYS[m1] || 'mood',
      }),
    ];

    if (i + 1 < COMMON_MOODS.length) {
      const m2 = COMMON_MOODS[i + 1];
      const check2 = activeMood === m2 ? '✓ ' : '';
      row.push(
        eBtn(check2 + fmtMood(m2), {
          callbackData: `logmood_${logDate}_${m2}`,
          icon: MOOD_ICON_KEYS[m2] || 'mood',
        }),
      );
    }
    rows.push(row);
  }
  rows.push([backBtn(isFa ? 'بازگشت' : 'Back', `log_back:${logDate}`)]);
  return { inline_keyboard: rows };
}

export function painKeyboard(logDate, lang = 'fa') {
  const isFa = lang === 'fa';
  return {
    inline_keyboard: [
      [
        { text: isFa ? '۰: بدون درد 🟢' : '0: None 🟢', callback_data: `logpain_${logDate}_0` },
        { text: isFa ? '۱: خفیف 🟡' : '1: Mild 🟡', callback_data: `logpain_${logDate}_1` },
      ],
      [
        { text: isFa ? '۲: متوسط 🟠' : '2: Moderate 🟠', callback_data: `logpain_${logDate}_2` },
        { text: isFa ? '۳: شدید 🔴' : '3: Severe 🔴', callback_data: `logpain_${logDate}_3` },
      ],
      [
        { text: isFa ? '۴: خیلی شدید 🟣' : '4: Very Severe 🟣', callback_data: `logpain_${logDate}_4` },
        { text: isFa ? '۵: طاقت‌فرسا 🚨' : '5: Debilitating 🚨', callback_data: `logpain_${logDate}_5` },
      ],
      [backBtn(isFa ? 'بازگشت به ثبت' : 'Back to Log', `log_open:${logDate}`)],
    ],
  };
}

export function mucusKeyboard(logDate, lang = 'fa') {
  const isFa = lang === 'fa';
  return {
    inline_keyboard: [
      [
        { text: isFa ? 'خشک ⚪' : 'Dry ⚪', callback_data: `logmucus_${logDate}_dry` },
        { text: isFa ? 'چسبناک 🟡' : 'Sticky 🟡', callback_data: `logmucus_${logDate}_sticky` },
      ],
      [
        { text: isFa ? 'کرمی 🥛' : 'Creamy 🥛', callback_data: `logmucus_${logDate}_creamy` },
        { text: isFa ? 'آبکی 💧' : 'Watery 💧', callback_data: `logmucus_${logDate}_watery` },
      ],
      [{ text: isFa ? 'سفیده تخم‌مرغی 🥚 (اوج باروری)' : 'Egg-white 🥚 (Peak Fertile)', callback_data: `logmucus_${logDate}_egg_white` }],
      [backBtn(isFa ? 'بازگشت به ثبت' : 'Back to Log', `log_open:${logDate}`)],
    ],
  };
}

export function bbtInputKeyboard(logDate, currentBbt = null, lang = 'fa') {
  const isFa = lang === 'fa';
  const presets = [36.1, 36.2, 36.3, 36.4, 36.5, 36.6, 36.7, 36.8, 36.9];
  const rows = [];
  for (let i = 0; i < presets.length; i += 3) {
    rows.push(
      presets.slice(i, i + 3).map((val) => {
        const isSel = currentBbt != null && Math.abs(Number(currentBbt) - val) < 0.03;
        const lbl = isFa ? `${toPersianDigits(val.toFixed(1))}°C` : `${val.toFixed(1)}°C`;
        return eBtn(`${isSel ? '✓ ' : ''}${lbl}`, {
          callbackData: `logbbt_${logDate}_${val.toFixed(2)}`,
          style: isSel ? 'success' : null,
        });
      }),
    );
  }
  rows.push([
    eBtn(isFa ? 'تایپ دما (°C یا °F)' : 'Type value (°C or °F)', {
      callbackData: `log_bbt_prompt:${logDate}`,
      style: 'primary',
      icon: 'write',
    }),
  ]);
  if (currentBbt != null) {
    rows.push([
      eBtn(isFa ? 'پاک کردن دما' : 'Clear temperature', {
        callbackData: `logbbt_${logDate}_clear`,
        style: 'danger',
        icon: 'trash',
      }),
    ]);
  }
  rows.push([backBtn(isFa ? 'بازگشت به ثبت' : 'Back to Log', `log_open:${logDate}`)]);
  return { inline_keyboard: rows };
}

export function tempDisturbanceKeyboard(logDate, activeDist = null, lang = 'fa') {
  const isFa = lang === 'fa';
  const opts = ['none', 'illness', 'alcohol', 'poor_sleep', 'late_time'];
  const rows = [];
  for (let i = 0; i < opts.length; i += 2) {
    rows.push(
      opts.slice(i, i + 2).map((key) => {
        const selected = key === 'none' ? !activeDist || activeDist === 'none' : activeDist === key;
        const label = formatTempDisturbanceLabel(key, lang);
        return eBtn(`${selected ? '✓ ' : ''}${label}`, {
          callbackData: `logdist_${logDate}_${key}`,
          style: selected ? (key === 'none' ? 'success' : 'primary') : null,
          icon: key === 'none' ? 'check' : 'warning',
        });
      }),
    );
  }
  rows.push([backBtn(isFa ? 'بازگشت به ثبت' : 'Back to Log', `log_open:${logDate}`)]);
  return { inline_keyboard: rows };
}

export function lhResultKeyboard(logDate, activeLh = null, lang = 'fa') {
  const isFa = lang === 'fa';
  const rows = [
    [
      eBtn(`${activeLh === 'positive' ? '✓ ' : ''}${formatLhLabel('positive', lang)}`, {
        callbackData: `loglh_${logDate}_positive`,
        style: activeLh === 'positive' ? 'success' : null,
        icon: 'sparkle',
      }),
      eBtn(`${activeLh === 'negative' ? '✓ ' : ''}${formatLhLabel('negative', lang)}`, {
        callbackData: `loglh_${logDate}_negative`,
        style: activeLh === 'negative' ? 'primary' : null,
        icon: 'ban',
      }),
    ],
  ];
  if (activeLh) {
    rows.push([
      eBtn(isFa ? 'پاک کردن نتیجه LH' : 'Clear LH result', {
        callbackData: `loglh_${logDate}_clear`,
        style: 'danger',
        icon: 'trash',
      }),
    ]);
  }
  rows.push([backBtn(isFa ? 'بازگشت به ثبت' : 'Back to Log', `log_open:${logDate}`)]);
  return { inline_keyboard: rows };
}

export function gapResolutionKeyboard(periodId, suggestedMidpointIso, lang = 'fa') {
  const isFa = lang === 'fa';
  const midLabel = formatLocalizedDate(suggestedMidpointIso, lang, false);
  return {
    inline_keyboard: [
      [
        eBtn(
          isFa ? `بله، حدود ${midLabel}` : `Yes, around ${midLabel}`,
          { callbackData: `gap_yes:${periodId}:${suggestedMidpointIso}`, style: 'success', icon: 'check' },
        ),
      ],
      [
        eBtn(
          isFa ? 'بله، تاریخ دیگری وارد می‌کنم' : 'Yes, enter another approx. date',
          { callbackData: `gap_pick:${periodId}`, style: 'primary', icon: 'write' },
        ),
      ],
      [
        eBtn(
          isFa ? 'نه، بین این دو تاریخ پریود نداشتم' : 'No, no period in between',
          { callbackData: `gap_no:${periodId}`, icon: 'ban' },
        ),
      ],
      [
        eBtn(
          isFa ? 'نمی‌دانم (از آمار کنار برود)' : 'Not sure (exclude from stats)',
          { callbackData: `gap_unk:${periodId}`, icon: 'question' },
        ),
      ],
    ],
  };
}

export function historyMenuKeyboard(page = 0, totalPeriods = 0, periods = [], lang = 'fa') {
  const isFa = lang === 'fa';
  const rows = [];
  rows.push([
    eBtn(isFa ? 'افزودن پریود گذشته' : 'Add Past Period', {
      callbackData: 'hist:add_wizard',
      style: 'success',
      icon: 'plus',
    }),
  ]);

  const pageSize = 5;
  const startIdx = page * pageSize;
  const pageItems = periods.slice(startIdx, startIdx + pageSize);

  for (const p of pageItems) {
    const sDate = formatLocalizedDate(p.startDate, lang, false);
    const daysNum = p.endDate ? diffDays(parseISODate(p.startDate), parseISODate(p.endDate)) + 1 : null;
    const duration = daysNum != null
      ? (isFa ? `${toPersianDigits(daysNum)} روز` : `${daysNum}d`)
      : (isFa ? 'در جریان' : 'ongoing');
    const approx = p.isApproximate ? ' ~' : '';
    rows.push([
      eBtn(`${sDate} (${duration}${approx})`, {
        callbackData: `hist:view:${p.id}`,
        icon: 'drop',
      }),
    ]);
  }

  const navRow = [];
  if (page > 0) {
    navRow.push({ text: isFa ? '◀ قبلی' : '◀ Prev', callback_data: `hist:page:${page - 1}` });
  }
  if (startIdx + pageSize < totalPeriods) {
    navRow.push({ text: isFa ? 'بعدی ▶' : 'Next ▶', callback_data: `hist:page:${page + 1}` });
  }
  if (navRow.length > 0) rows.push(navRow);

  rows.push([
    eBtn(isFa ? 'خانه' : 'Home', { callbackData: 'menu:home', style: 'primary', icon: 'home' }),
    eBtn(isFa ? 'وضعیت دقیق' : 'Detailed Stats', { callbackData: 'menu:status', icon: 'chart' }),
  ]);

  return { inline_keyboard: rows };
}

export function periodDetailKeyboard(periodId, lang = 'fa') {
  const isFa = lang === 'fa';
  return {
    inline_keyboard: [
      [
        eBtn(isFa ? 'ویرایش شروع' : 'Edit Start', { callbackData: `hist:edit_start:${periodId}`, icon: 'edit' }),
        eBtn(isFa ? 'ویرایش پایان' : 'Edit End', { callbackData: `hist:edit_end:${periodId}`, icon: 'edit' }),
      ],
      [eBtn(isFa ? 'تغییر وضعیت تقریبی' : 'Toggle Approximate', { callbackData: `hist:toggle_approx:${periodId}`, icon: 'refresh' })],
      [eBtn(isFa ? 'حذف این دوره' : 'Delete This Period', { callbackData: `hist:del_confirm:${periodId}`, style: 'danger', icon: 'trash' })],
      [backBtn(isFa ? 'بازگشت به تاریخچه' : 'Back to History', 'menu:history')],
    ],
  };
}

export function periodDeleteConfirmKeyboard(periodId, lang = 'fa') {
  const isFa = lang === 'fa';
  return {
    inline_keyboard: [
      [
        eBtn(isFa ? 'بله، حذف شود' : 'Yes, Delete', { callbackData: `hist:del_do:${periodId}`, style: 'danger', icon: 'warning' }),
        eBtn(isFa ? 'انصراف' : 'Cancel', { callbackData: `hist:view:${periodId}`, style: 'primary', icon: 'cross' }),
      ],
    ],
  };
}

export function wizardDurationKeyboard(startDateStr, typicalLength = 5, lang = 'fa') {
  const isFa = lang === 'fa';
  const sDate = parseISODate(startDateStr);
  const d3 = formatISODate(addDays(sDate, 2));
  const d5 = formatISODate(addDays(sDate, 4));
  const d7 = formatISODate(addDays(sDate, 6));

  return {
    inline_keyboard: [
      [
        eBtn(isFa ? '۳ روز' : '3 days', { callbackData: `hist:wiz_end:${startDateStr}:${d3}`, icon: 'drop' }),
        eBtn(isFa ? '۵ روز (معمول)' : '5 days (typical)', { callbackData: `hist:wiz_end:${startDateStr}:${d5}`, icon: 'drop' }),
        eBtn(isFa ? '۷ روز' : '7 days', { callbackData: `hist:wiz_end:${startDateStr}:${d7}`, icon: 'drop' }),
      ],
      [eBtn(isFa ? 'تاریخ دقیق پایان را یادم نیست' : "I don't recall exact end", { callbackData: `hist:wiz_end:${startDateStr}:approx`, icon: 'question' })],
      [eBtn(isFa ? 'انصراف' : 'Cancel Wizard', { callbackData: 'menu:history', style: 'danger', icon: 'cross' })],
    ],
  };
}

const MONTH_NAMES = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December',
];

export function calendarKeyboard(
  year,
  month,
  todayISO,
  lang = 'fa',
  {
    navPrefix = 'ob:cal_nav',
    pickPrefix = 'ob:pdate_pick',
    backCallback = 'ob:back:period_date',
    noopCallback = 'ob:cal:noop',
    allowFuture = false,
    dayMarkers = null,
    maxFutureMonths = 6,
  } = {},
) {
  const isFa = lang === 'fa';
  const today = parseISODate(todayISO);

  let dispYear = year;
  let dispMonth = month;
  if (isFa) {
    const [todayJy, todayJm] = gregorianToJalali(today.getUTCFullYear(), today.getUTCMonth() + 1, today.getUTCDate());
    if (year < 1700) {
      dispYear = year;
      dispMonth = month;
    } else if (year === today.getUTCFullYear() && month === today.getUTCMonth() + 1) {
      dispYear = todayJy;
      dispMonth = todayJm;
    } else {
      const [convJy, convJm] = gregorianToJalali(year, month, 15);
      dispYear = convJy;
      dispMonth = convJm;
    }
  }

  let firstDay;
  let daysInMonth;
  let startCol;
  let headerText;
  let weekdays;

  if (isFa) {
    const [fGy, fGm, fGd] = jalaliToGregorian(dispYear, dispMonth, 1);
    firstDay = new Date(Date.UTC(fGy, fGm - 1, fGd));
    daysInMonth = jalaliMonthLength(dispYear, dispMonth);
    // Persian calendar week starts on Saturday (UTC day 6 -> col 1, Sun 0 -> 2 ... Fri 5 -> 7)
    startCol = ((firstDay.getUTCDay() + 1) % 7) + 1;
    const monthName = JALALI_MONTH_NAMES[dispMonth - 1];
    headerText = `📅 ${monthName} ${toPersianDigits(dispYear)}`;
    weekdays = ['ش', 'ی', 'د', 'س', 'چ', 'پ', 'ج'];
  } else {
    firstDay = new Date(Date.UTC(dispYear, dispMonth - 1, 1));
    daysInMonth = new Date(Date.UTC(dispYear, dispMonth, 0)).getUTCDate();
    startCol = firstDay.getUTCDay();
    startCol = startCol === 0 ? 7 : startCol;
    headerText = `📅 ${MONTH_NAMES[dispMonth - 1]} ${dispYear}`;
    weekdays = ['Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa', 'Su'];
  }

  const rows = [
    [{ text: headerText, callback_data: noopCallback }],
    weekdays.map((d) => ({ text: d, callback_data: noopCallback })),
  ];

  let currentWeek = [];
  for (let i = 1; i < startCol; i++) {
    currentWeek.push({ text: ' ', callback_data: noopCallback });
  }

  for (let day = 1; day <= daysInMonth; day++) {
    let d;
    if (isFa) {
      const [gy, gm, gd] = jalaliToGregorian(dispYear, dispMonth, day);
      d = new Date(Date.UTC(gy, gm - 1, gd));
    } else {
      d = new Date(Date.UTC(dispYear, dispMonth - 1, day));
    }

    if (!allowFuture && d > today) {
      currentWeek.push({ text: '·', callback_data: noopCallback });
    } else {
      const iso = formatISODate(d);
      const dayLabel = isFa ? toPersianDigits(day) : String(day);
      const marker = dayMarkers ? (dayMarkers instanceof Map ? dayMarkers.get(iso) : dayMarkers[iso]) : '';
      const cellText = marker ? `${marker}${dayLabel}` : dayLabel;
      const cellCb = pickPrefix === noopCallback ? noopCallback : `${pickPrefix}:${iso}`;
      currentWeek.push({ text: cellText, callback_data: cellCb });
    }

    if (currentWeek.length === 7) {
      rows.push(currentWeek);
      currentWeek = [];
    }
  }

  if (currentWeek.length > 0) {
    while (currentWeek.length < 7) {
      currentWeek.push({ text: ' ', callback_data: noopCallback });
    }
    rows.push(currentWeek);
  }

  const prevMonth = dispMonth > 1 ? dispMonth - 1 : 12;
  const prevYear = dispMonth > 1 ? dispYear : dispYear - 1;
  const nextMonth = dispMonth < 12 ? dispMonth + 1 : 1;
  const nextYear = dispMonth < 12 ? dispYear : dispYear + 1;

  let nextFirst;
  if (isFa) {
    const [nGy, nGm, nGd] = jalaliToGregorian(nextYear, nextMonth, 1);
    nextFirst = new Date(Date.UTC(nGy, nGm - 1, nGd));
  } else {
    nextFirst = new Date(Date.UTC(nextYear, nextMonth - 1, 1));
  }
  const maxNextFirst = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth() + maxFutureMonths, 1));

  const navRow = [eBtn('<', { callbackData: `${navPrefix}:${prevYear}:${prevMonth}` })];
  if (allowFuture ? nextFirst <= maxNextFirst : nextFirst <= today) {
    navRow.push(eBtn('>', { callbackData: `${navPrefix}:${nextYear}:${nextMonth}` }));
  }
  navRow.push(backBtn(isFa ? 'بازگشت' : 'Back', backCallback));
  rows.push(navRow);

  return { inline_keyboard: rows };
}

const MODE_ICON_KEYS = {
  tracking: 'bloom',
  conceive: 'sparkle',
  pregnancy: 'pregnant',
  postpartum: 'baby',
  perimenopause: 'leaf',
  contraception: 'pill',
};

export function modesMenuKeyboard(currentMode = 'tracking', lang = 'fa') {
  const isFa = lang === 'fa';
  const rows = [];
  for (const key of Object.keys(TRACKING_MODES)) {
    const meta = getTrackingModeMeta(key, lang);
    const isCurrent = key === currentMode;
    const check = isCurrent ? (isFa ? ' (فعال)' : ' (Active)') : '';
    rows.push([
      eBtn(`${meta.title}${check}`, {
        callbackData: `mode:set:${key}`,
        style: isCurrent ? 'success' : null,
        icon: MODE_ICON_KEYS[key] || null,
      }),
    ]);
  }
  rows.push([backBtn(isFa ? 'بازگشت به تنظیمات' : 'Back to Settings', 'menu:settings')]);
  return { inline_keyboard: rows };
}

export function pregnancySetupKeyboard(hasLmp = false, lang = 'fa') {
  const isFa = lang === 'fa';
  const rows = [];
  if (hasLmp) {
    rows.push([eBtn(isFa ? 'محاسبه از آخرین پریود' : 'Calculate from Last Period', { callbackData: 'mode:preg_lmp', style: 'success', icon: 'drop' })]);
  }
  rows.push([eBtn(isFa ? 'وارد کردن تاریخ احتمالی زایمان' : 'Type Estimated Due Date', { callbackData: 'mode:preg_prompt', style: 'primary', icon: 'write' })]);
  rows.push([backBtn(isFa ? 'بازگشت به حالت‌ها' : 'Back to Modes', 'menu:modes')]);
  return { inline_keyboard: rows };
}

export function postpartumSetupKeyboard(lang = 'fa') {
  const isFa = lang === 'fa';
  return {
    inline_keyboard: [
      [eBtn(isFa ? 'وارد کردن تاریخ زایمان' : 'Type Delivery / Birth Date', { callbackData: 'mode:post_prompt', style: 'primary', icon: 'write' })],
      [eBtn(isFa ? 'ادامه بدون تاریخ دقیق' : 'Continue without date', { callbackData: 'mode:post_skip', icon: 'skip' })],
      [backBtn(isFa ? 'بازگشت به حالت‌ها' : 'Back to Modes', 'menu:modes')],
    ],
  };
}

export function contraceptionTypeKeyboard(currentType = null, lang = 'fa') {
  const isFa = lang === 'fa';
  const rows = [];
  for (const key of Object.keys(CONTRACEPTION_TYPES)) {
    const label = getContraceptionLabel(key, lang);
    const active = key === currentType ? (isFa ? ' (انتخاب‌شده)' : ' (Selected)') : '';
    rows.push([
      eBtn(`${label}${active}`, {
        callbackData: `mode:contra:${key}`,
        style: key === currentType ? 'success' : null,
        icon: key === currentType ? 'check' : 'pill',
      }),
    ]);
  }
  rows.push([backBtn(isFa ? 'بازگشت به حالت‌ها' : 'Back to Modes', 'menu:modes')]);
  return { inline_keyboard: rows };
}

export function quickCaptureKeyboard(lang = 'fa') {
  const isFa = lang === 'fa';
  return {
    inline_keyboard: [
      [
        eBtn(isFa ? 'تأیید و ذخیره' : 'Confirm & Save', { callbackData: 'quick_log:confirm', style: 'success', icon: 'check' }),
        eBtn(isFa ? 'انصراف' : 'Cancel', { callbackData: 'quick_log:cancel', style: 'danger', icon: 'cross' }),
      ],
    ],
  };
}

const PMS_ICON_KEYS = {
  bloating: 'balloon',
  cravings: 'pizza',
  tender_breasts: 'bloom',
  mood_swings: 'pleading',
  fatigue: 'sleepy',
  headache: 'headacheFace',
};

export function pmsKeyboard(logDate, activePms = [], lang = 'fa') {
  const isFa = lang === 'fa';
  const active = new Set(Array.isArray(activePms) ? activePms : []);
  const labels = isFa ? PMS_LABELS.fa : PMS_LABELS.en;
  const rows = [];
  const entries = Object.entries(labels);
  for (let i = 0; i < entries.length; i += 2) {
    const row = [];
    for (const [key, label] of [entries[i], entries[i + 1]].filter(Boolean)) {
      const checked = active.has(key) ? '✓ ' : '';
      row.push(eBtn(`${checked}${label}`, {
        callbackData: `logpms_${logDate}_${key}`,
        icon: PMS_ICON_KEYS[key] || 'dotOrange',
      }));
    }
    rows.push(row);
  }
  rows.push([backBtn(isFa ? 'بازگشت' : 'Back', `log_back:${logDate}`)]);
  return { inline_keyboard: rows };
}

export function energyKeyboard(logDate, activeEnergy = null, lang = 'fa') {
  const isFa = lang === 'fa';
  const labels = isFa ? ENERGY_LABELS.fa : ENERGY_LABELS.en;
  const entries = Object.entries(labels);
  const rows = [
    entries.slice(0, 2).map(([key, label]) =>
      eBtn(`${activeEnergy === key ? '✓ ' : ''}${label}`, {
        callbackData: `logenergy_${logDate}_${key}`,
        style: activeEnergy === key ? 'success' : null,
      }),
    ),
    entries.slice(2, 4).map(([key, label]) =>
      eBtn(`${activeEnergy === key ? '✓ ' : ''}${label}`, {
        callbackData: `logenergy_${logDate}_${key}`,
        style: activeEnergy === key ? 'success' : null,
      }),
    ),
    [backBtn(isFa ? 'بازگشت' : 'Back', `log_back:${logDate}`)],
  ];
  return { inline_keyboard: rows };
}

export function skinKeyboard(logDate, activeSkin = null, lang = 'fa') {
  const isFa = lang === 'fa';
  const labels = isFa ? SKIN_LABELS.fa : SKIN_LABELS.en;
  const entries = Object.entries(labels);
  const rows = [
    entries.slice(0, 2).map(([key, label]) =>
      eBtn(`${activeSkin === key ? '✓ ' : ''}${label}`, {
        callbackData: `logskin_${logDate}_${key}`,
        style: activeSkin === key ? 'success' : null,
      }),
    ),
    entries.slice(2, 4).map(([key, label]) =>
      eBtn(`${activeSkin === key ? '✓ ' : ''}${label}`, {
        callbackData: `logskin_${logDate}_${key}`,
        style: activeSkin === key ? 'success' : null,
      }),
    ),
    [backBtn(isFa ? 'بازگشت' : 'Back', `log_back:${logDate}`)],
  ];
  return { inline_keyboard: rows };
}

export function sexActivityKeyboard(logDate, activeSex = null, lang = 'fa') {
  const isFa = lang === 'fa';
  const labels = isFa ? SEX_LABELS_FA : SEX_LABELS;
  const rows = [
    Object.entries(labels).map(([key, label]) =>
      eBtn(`${activeSex === key ? '✓ ' : ''}${label}`, {
        callbackData: `logsex_${logDate}_${key}`,
        style: activeSex === key ? 'success' : null,
      }),
    ),
    [backBtn(isFa ? 'بازگشت' : 'Back', `log_back:${logDate}`)],
  ];
  return { inline_keyboard: rows };
}

export function partnerShareManageKeyboard(share = null, lang = 'fa') {
  const isFa = lang === 'fa';
  const rows = [];
  if (share?.code) {
    rows.push([
      eBtn(isFa ? `کپی کد: ${share.code}` : `Copy Code: ${share.code}`, {
        copyText: share.code,
        style: 'success',
        icon: 'clipboard',
      }),
    ]);
    rows.push([
      eBtn(isFa ? 'ساخت کد جدید' : 'Rotate Code', { callbackData: 'partner:create', style: 'primary', icon: 'refresh' }),
      eBtn(isFa ? 'لغو اشتراک‌گذاری' : 'Revoke Access', { callbackData: 'partner:revoke', style: 'danger', icon: 'trash' }),
    ]);
  } else {
    rows.push([
      eBtn(isFa ? 'ساخت کد اشتراک' : 'Generate Share Code', { callbackData: 'partner:create', style: 'success', icon: 'link' }),
    ]);
  }
  rows.push([
    eBtn(isFa ? 'تنظیمات' : 'Settings', { callbackData: 'menu:settings', icon: 'gear' }),
    eBtn(isFa ? 'خانه' : 'Home', { callbackData: 'home:back', style: 'primary', icon: 'home' }),
  ]);
  return { inline_keyboard: rows };
}

export function partnerViewerKeyboard(lang = 'fa') {
  const isFa = lang === 'fa';
  return {
    inline_keyboard: [
      [
        eBtn(isFa ? 'به‌روزرسانی چرخه' : 'Refresh Cycle', { callbackData: 'partner:refresh', style: 'primary', icon: 'refresh' }),
        eBtn(isFa ? 'تغییر کد' : 'Change Code', { callbackData: 'partner:enter_code', icon: 'key' }),
      ],
      [
        eBtn(isFa ? 'ثبت چرخه خودم' : 'Track My Own Cycle', { callbackData: 'partner:switch_self', style: 'success', icon: 'bloom' }),
      ],
    ],
  };
}
