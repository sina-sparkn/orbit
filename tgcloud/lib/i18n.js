// tgcloud/lib/i18n.js — Centralized text, clinical copy, disclaimers, and full bilingual (en/fa) UI labels.

import {
  DEFAULT_LANG,
  resolveLang,
  MESSAGES,
  COPY,
  t,
  DISCLAIMER_SHORT,
  getDisclaimer,
  getEstimatesFooter,
  escapeHtml,
  toPersianDigits,
  normalizeDigits,
  cycleProgressBar,
  formatJalaliDate,
  formatJalaliMonthDate,
  getJalaliParts,
  gregorianToJalali,
  jalaliToGregorian,
  jalaliMonthLength,
  JALALI_MONTH_NAMES,
} from './strings.js';
import { formatDisplayDate, formatDateRange, parseISODate } from './cycle.js';

export {
  DEFAULT_LANG,
  resolveLang,
  MESSAGES,
  COPY,
  t,
  DISCLAIMER_SHORT,
  getDisclaimer,
  getEstimatesFooter,
  escapeHtml,
  toPersianDigits,
  normalizeDigits,
  cycleProgressBar,
  formatJalaliDate,
  formatJalaliMonthDate,
  getJalaliParts,
  gregorianToJalali,
  jalaliToGregorian,
  jalaliMonthLength,
  JALALI_MONTH_NAMES,
  formatDisplayDate,
  formatDateRange,
};

const WEEKDAYS_EN = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const WEEKDAYS_FA = ['یکشنبه', 'دوشنبه', 'سه‌شنبه', 'چهارشنبه', 'پنج‌شنبه', 'جمعه', 'شنبه'];

export function formatWeekdayDate(dateInput, lang = 'fa') {
  const d = parseISODate(dateInput);
  if (!d) return '';
  if (lang === 'fa') {
    return `${WEEKDAYS_FA[d.getUTCDay()]}، ${formatJalaliMonthDate(d, false)}`;
  }
  return `${WEEKDAYS_EN[d.getUTCDay()]}, ${formatDisplayDate(d, false)}`;
}

export const FEEL_OPTIONS = [
  { id: 'good', emojiKey: 'goodMood', emoji: '😊', en: 'Good', fa: 'خوب' },
  { id: 'tired', emojiKey: 'sleepy', emoji: '😴', en: 'Tired', fa: 'خسته' },
  { id: 'cramps', emojiKey: 'crampFace', emoji: '😣', en: 'Cramps', fa: 'دل‌درد' },
  { id: 'bloated', emojiKey: 'balloon', emoji: '🎈', en: 'Bloated', fa: 'نفخ' },
  { id: 'emotional', emojiKey: 'pleading', emoji: '🥺', en: 'Emotional', fa: 'احساسی' },
  { id: 'cravings', emojiKey: 'pizza', emoji: '🍕', en: 'Cravings', fa: 'هوس غذایی' },
  { id: 'light_bleeding', emojiKey: 'drop', emoji: '🩸', en: 'Light Bleeding', fa: 'لکه‌بینی/خونریزی کم' },
  { id: 'high_libido', emojiKey: 'heartEyes', emoji: '😍', en: 'High Libido', fa: 'میل بالا' },
  { id: 'insomnia', emojiKey: 'yawn', emoji: '🥱', en: 'Insomnia', fa: 'بی‌خوابی' },
  { id: 'headache', emojiKey: 'headacheFace', emoji: '🤕', en: 'Headache', fa: 'سردرد' },
  { id: 'brain_fog', emojiKey: 'brain', emoji: '🧠', en: 'Brain Fog', fa: 'مه‌ذهنی' },
  { id: 'energetic', emojiKey: 'energy', emoji: '⚡', en: 'Energetic', fa: 'پرانرژی' },
];

const FEEL_ID_SET = new Set(FEEL_OPTIONS.map((o) => o.id));

export function feelMaskFromSymptoms(symptoms = []) {
  const active = new Set(Array.isArray(symptoms) ? symptoms : []);
  let mask = 0;
  for (let i = 0; i < FEEL_OPTIONS.length; i++) {
    if (active.has(FEEL_OPTIONS[i].id)) mask |= 1 << i;
  }
  return mask;
}

export function feelOptionsFromMask(mask = 0) {
  const selected = [];
  for (let i = 0; i < FEEL_OPTIONS.length; i++) {
    if ((mask & (1 << i)) !== 0) selected.push(FEEL_OPTIONS[i]);
  }
  return selected;
}

export function mergeFeelMaskIntoSymptoms(existingSymptoms = [], mask = 0) {
  const preserved = (Array.isArray(existingSymptoms) ? existingSymptoms : []).filter(
    (s) => !FEEL_ID_SET.has(s),
  );
  const pickedIds = feelOptionsFromMask(mask).map((o) => o.id);
  return [...preserved, ...pickedIds];
}

export function formatLocalizedNumber(val, lang = 'fa') {
  return lang === 'fa' ? toPersianDigits(val) : String(val);
}

export function formatLocalizedDate(dateInput, lang = 'fa', includeYear = false) {
  if (!dateInput) return '';
  if (lang === 'fa') {
    return formatJalaliMonthDate(dateInput, includeYear) || formatDisplayDate(dateInput, includeYear);
  }
  return formatDisplayDate(dateInput, includeYear);
}

export function formatLocalizedDateRange(start, end, lang = 'fa') {
  if (!start || !end) return '';
  if (lang === 'fa') {
    const p1 = getJalaliParts(start);
    const p2 = getJalaliParts(end);
    if (!p1 || !p2) return '';
    if (p1.jy === p2.jy && p1.jm === p2.jm) {
      return `${toPersianDigits(p1.jd)} تا ${toPersianDigits(p2.jd)} ${p2.monthName}`;
    }
    if (p1.jy === p2.jy) {
      return `${toPersianDigits(p1.jd)} ${p1.monthName} تا ${toPersianDigits(p2.jd)} ${p2.monthName}`;
    }
    return `${formatJalaliMonthDate(start, true)} تا ${formatJalaliMonthDate(end, true)}`;
  }
  return formatDateRange(start, end);
}

export const FLOW_LABELS = {
  en: { none: 'None', spotting: 'Spotting', light: 'Light', medium: 'Medium', heavy: 'Heavy' },
  fa: { none: 'ندارد', spotting: 'لکه‌بینی', light: 'کم', medium: 'متوسط', heavy: 'شدید' },
};

export function formatFlowLabel(flow, lang = 'fa') {
  if (!flow) return '';
  const map = lang === 'fa' ? FLOW_LABELS.fa : FLOW_LABELS.en;
  return map[flow] || flow;
}

export const SYMPTOM_LABELS_EN = {
  cramps: 'cramps',
  headache: 'headache',
  bloating: 'bloating',
  fatigue: 'fatigue',
  'tender breasts': 'tender breasts',
  tender_breasts: 'tender breasts',
  backache: 'backache',
  acne: 'acne',
  nausea: 'nausea',
  insomnia: 'insomnia',
  hot_flashes: 'hot flashes',
  night_sweats: 'night sweats',
  diarrhea: 'diarrhea',
  constipation: 'constipation',
  good: 'good',
  tired: 'tired',
  emotional: 'emotional',
  cravings: 'cravings',
  light_bleeding: 'light bleeding',
  high_libido: 'high libido',
  brain_fog: 'brain fog',
  energetic: 'energetic',
};

export const SYMPTOM_LABELS_FA = {
  cramps: 'دل‌درد',
  headache: 'سردرد',
  bloating: 'نفخ',
  fatigue: 'خستگی',
  'tender breasts': 'حساسیت سینه',
  tender_breasts: 'حساسیت سینه',
  backache: 'کمردرد',
  acne: 'جوش',
  nausea: 'تهوع',
  insomnia: 'بی‌خوابی',
  hot_flashes: 'گرگرفتگی',
  night_sweats: 'تعریق شبانه',
  diarrhea: 'اسهال',
  constipation: 'یبوست',
  good: 'خوب',
  tired: 'خسته',
  emotional: 'احساسی',
  cravings: 'هوس غذایی',
  light_bleeding: 'خونریزی خفیف',
  high_libido: 'میل بالا',
  brain_fog: 'مه‌ذهنی',
  energetic: 'پرانرژی',
};

export function formatSymptomLabel(symptom, lang = 'fa') {
  if (!symptom) return '';
  if (lang === 'fa') {
    return SYMPTOM_LABELS_FA[symptom] || SYMPTOM_LABELS_FA[symptom.toLowerCase()] || symptom;
  }
  return SYMPTOM_LABELS_EN[symptom] || symptom;
}

export const FERTILITY_LEVEL_LABELS = {
  en: {
    low: 'Lower (estimate)',
    medium: 'Medium (estimate)',
    high: 'High (estimate)',
    uncertain: 'Uncertain',
  },
  fa: {
    low: 'کمتر (تخمینی)',
    medium: 'متوسط (تخمینی)',
    high: 'بالا (تخمینی)',
    uncertain: 'نامطمئن',
  },
};

export function formatFertilityLevelLabel(level = 'uncertain', lang = 'fa') {
  const catalog = FERTILITY_LEVEL_LABELS[lang === 'en' ? 'en' : 'fa'];
  return catalog[level] || catalog.uncertain;
}

export const PHASE_INFO_COPY = {
  en: {
    tracking: {
      title: 'Cycle Tracking',
      fertility: 'Uncertain',
      tip: 'Continue logging bleeding and symptoms — ovulation predictions are disabled for your active mode.',
      happening: 'Your cycle history is recorded while fertility and ovulation predictions stay paused.',
      energy: 'Day-to-day energy and mood still give helpful personal context.',
    },
    menstrual: {
      title: 'Menstrual Phase',
      fertility: 'Lower early on',
      tip: 'Rest when needed, stay hydrated, and use gentle warmth if cramps appear.',
      happening: 'Your uterine lining is shedding and hormone levels are at their baseline.',
      energy: 'Energy is often lower early on and gradually steadies toward the end of bleeding.',
    },
    follicular: {
      title: 'Follicular Phase',
      fertility: 'Medium / variable',
      tip: 'Estrogen is rising — energy and focus often start returning.',
      happening: 'Ovarian follicles mature while estrogen steadily builds a fresh uterine lining.',
      energy: 'Clearer focus, lighter mood, and rising physical stamina are common.',
    },
    fertile: {
      title: 'Fertile Window',
      fertility: 'High (est.)',
      tip: 'Cervical fluid often becomes clearer or stretchier around these days.',
      happening: 'Estrogen peaks as your body approaches ovulation.',
      energy: 'Many people notice peak energy, sociability, and higher libido.',
    },
    ovulatory: {
      title: 'Ovulatory Phase',
      fertility: 'High (est.)',
      tip: 'Stay hydrated and note any mid-cycle sensations or fluid changes.',
      happening: 'LH surges and an egg may be released around this estimated window.',
      energy: 'Energy and confidence typically feel elevated around mid-cycle.',
    },
    luteal: {
      title: 'Luteal Phase',
      fertility: 'Uncertain unless confirmed',
      tip: 'Wind down earlier, eat regular balanced meals, and note PMS shifts.',
      happening: 'Progesterone rises to support the lining until bleeding begins or hormones drop.',
      energy: 'Energy often softens, and cravings, bloating, or mood sensitivity can appear.',
    },
    late: {
      title: 'Late Period',
      fertility: 'Uncertain',
      tip: 'Stress, sleep, or travel can naturally shift timing — log when bleeding starts.',
      happening: 'Your cycle has passed its estimated start range, which can happen from normal variation.',
      energy: 'Continue calm tracking and update your log once your next cycle begins.',
    },
  },
  fa: {
    tracking: {
      title: 'در حال ردیابی',
      fertility: 'نامطمئن',
      tip: 'ثبت خونریزی و علائم را ادامه دهید — تخمین تخمک‌گذاری در وضعیت فعلی غیرفعال است.',
      happening: 'تاریخچه چرخه شما ذخیره می‌شود و پیش‌بینی تخمک‌گذاری متوقف مانده است.',
      energy: 'ثبت انرژی و حال‌وهوا همچنان برای شناخت الگوی شخصی مفید است.',
    },
    menstrual: {
      title: 'فاز قاعدگی',
      fertility: 'کمتر در روزهای اول',
      tip: 'در صورت نیاز استراحت کنید، آب کافی بنوشید و برای دل‌درد از گرمای ملایم کمک بگیرید.',
      happening: 'دیواره رحم در حال ریزش است و سطح هورمون‌ها در پایین‌ترین میزان چرخه قرار دارد.',
      energy: 'انرژی معمولاً در روزهای اول کمتر است و به‌تدریج متعادل‌تر می‌شود.',
    },
    follicular: {
      title: 'فاز فولیکولار',
      fertility: 'متغیر / متوسط',
      tip: 'استروژن در حال افزایش است — انرژی و تمرکز معمولاً رو به بهبود می‌رود.',
      happening: 'فولیکول‌های تخمدان رشد می‌کنند و دیواره جدید رحم شکل می‌گیرد.',
      energy: 'تمرکز بهتر، حال‌وهوای آرام‌تر و افزایش تدریجی توان بدنی رایج است.',
    },
    fertile: {
      title: 'پنجره باروری',
      fertility: 'بالا (تخمینی)',
      tip: 'در این روزها ممکن است ترشحات شفاف‌تر یا کشسان‌تر شوند.',
      happening: 'استروژن به اوج نزدیک می‌شود و بدن برای تخمک‌گذاری آماده می‌گردد.',
      energy: 'بسیاری از افراد افزایش انرژی، نشاط و میل را در این بازه تجربه می‌کنند.',
    },
    ovulatory: {
      title: 'فاز تخمک‌گذاری',
      fertility: 'بالا (تخمینی)',
      tip: 'آب کافی بنوشید و تغییرات میانه چرخه یا ترشحات را ثبت کنید.',
      happening: 'هورمون LH افزایش می‌یابد و تخمک‌گذاری حدود این بازه تخمینی رخ می‌دهد.',
      energy: 'انرژی و سرزندگی در میانه چرخه اغلب در بالاترین حد است.',
    },
    luteal: {
      title: 'فاز لوتئال',
      fertility: 'نامطمئن تا زمان تأیید',
      tip: 'خواب منظم‌تر، وعده‌های سبک و ثبت علائم PMS می‌تواند کمک‌کننده باشد.',
      happening: 'پروژسترون افزایش می‌یابد و بدن تا شروع چرخه بعد یا کاهش هورمون‌ها آماده می‌شود.',
      energy: 'انرژی معمولاً آرام‌تر می‌شود و ممکن است نفخ، هوس غذایی یا حساسیت خلقی دیده شود.',
    },
    late: {
      title: 'تاخیر در شروع پریود',
      fertility: 'نامطمئن',
      tip: 'استرس، تغییر خواب یا سفر می‌تواند زمان‌بندی را جابه‌جا کند — هر زمان شروع شد ثبت کنید.',
      happening: 'چرخه از بازه تخمینی عبور کرده است که اغلب ناشی از نوسان طبیعی بدن است.',
      energy: 'ثبت روزانه را با آرامش ادامه دهید و شروع چرخه جدید را یادداشت کنید.',
    },
  },
};

export function formatSymptomList(symptoms, lang = 'fa') {
  if (!Array.isArray(symptoms) || symptoms.length === 0) return '';
  return symptoms.map((s) => formatSymptomLabel(s, lang)).join(lang === 'fa' ? '، ' : ', ');
}

export const MOOD_LABELS = {
  en: {
    calm: 'Calm',
    happy: 'Happy',
    energetic: 'Energetic',
    anxious: 'Anxious',
    irritable: 'Irritable',
    sad: 'Sad',
    mood_swings: 'Mood swings',
    tired: 'Tired',
  },
  fa: {
    calm: 'آرام',
    happy: 'شاد',
    energetic: 'پرانرژی',
    anxious: 'مضطرب',
    irritable: 'تحریک‌پذیر',
    sad: 'غمگین',
    mood_swings: 'نوسان خلق',
    tired: 'خسته',
  },
};

export function formatMoodLabel(mood, lang = 'fa') {
  if (!mood) return '';
  if (lang === 'fa') return MOOD_LABELS.fa[mood] || mood;
  return mood;
}

export const PAIN_LEVEL_LABELS = {
  0: 'None (0/5) 🟢',
  1: 'Mild (1/5) 🟡',
  2: 'Moderate (2/5) 🟠',
  3: 'Severe (3/5) 🔴',
  4: 'Very Severe (4/5) 🟣',
  5: 'Debilitating (5/5) 🚨',
};

export const PAIN_LEVEL_LABELS_FA = {
  0: 'بدون درد (۰/۵) 🟢',
  1: 'خفیف (۱/۵) 🟡',
  2: 'متوسط (۲/۵) 🟠',
  3: 'شدید (۳/۵) 🔴',
  4: 'خیلی شدید (۴/۵) 🟣',
  5: 'طاقت‌فرسا (۵/۵) 🚨',
};

export function formatPainLabel(level, lang = 'fa') {
  if (level == null) return '';
  if (lang === 'fa') return PAIN_LEVEL_LABELS_FA[level] || `${toPersianDigits(level)}/۵`;
  return PAIN_LEVEL_LABELS[level] || `${level}/5`;
}

export const MUCUS_LABELS = {
  dry: 'Dry ⚪',
  sticky: 'Sticky 🟡',
  creamy: 'Creamy 🥛',
  watery: 'Watery 💧',
  egg_white: 'Egg-white 🥚 (Peak fertile)',
};

export const MUCUS_LABELS_FA = {
  dry: 'خشک ⚪',
  sticky: 'چسبناک 🟡',
  creamy: 'کرمی 🥛',
  watery: 'آبکی 💧',
  egg_white: 'سفیده تخم‌مرغی 🥚 (اوج باروری)',
};

export function formatMucusLabel(mucus, lang = 'fa') {
  if (!mucus) return '';
  if (lang === 'fa') return MUCUS_LABELS_FA[mucus] || mucus;
  return MUCUS_LABELS[mucus] || mucus;
}

export const SEX_LABELS = {
  none: 'None ⚪',
  protected: 'Protected 🛡️',
  unprotected: 'Unprotected ❤️',
};

export const SEX_LABELS_FA = {
  none: 'نداشتم ⚪',
  protected: 'محافظت‌شده 🛡️',
  unprotected: 'محافظت‌نشده ❤️',
};

export function formatSexLabel(sex, lang = 'fa') {
  if (!sex) return '';
  if (lang === 'fa') return SEX_LABELS_FA[sex] || sex;
  return SEX_LABELS[sex] || sex;
}

export const ENERGY_LABELS = {
  en: {
    high: 'High ⚡',
    balanced: 'Balanced 🔋',
    low: 'Low 🪫',
    exhausted: 'Exhausted 😴',
  },
  fa: {
    high: 'انرژی بالا ⚡',
    balanced: 'متعادل 🔋',
    low: 'کم‌انرژی 🪫',
    exhausted: 'بسیار خسته 😴',
  },
};

export function formatEnergyLabel(level, lang = 'fa') {
  if (!level) return '';
  const map = lang === 'fa' ? ENERGY_LABELS.fa : ENERGY_LABELS.en;
  return map[level] || level;
}

export const SKIN_LABELS = {
  en: {
    clear: 'Clear ✨',
    oily: 'Oily 💧',
    dry: 'Dry 🌵',
    acne: 'Breakouts / Acne 🔴',
  },
  fa: {
    clear: 'صاف ✨',
    oily: 'چرب 💧',
    dry: 'خشک 🌵',
    acne: 'جوش / آکنه 🔴',
  },
};

export function formatSkinLabel(skin, lang = 'fa') {
  if (!skin) return '';
  const map = lang === 'fa' ? SKIN_LABELS.fa : SKIN_LABELS.en;
  return map[skin] || skin;
}

export const PMS_LABELS = {
  en: {
    bloating: 'Bloating',
    cravings: 'Cravings',
    tender_breasts: 'Tender breasts',
    mood_swings: 'Mood swings',
    fatigue: 'Fatigue',
    headache: 'Headache',
  },
  fa: {
    bloating: 'نفخ',
    cravings: 'هوس غذایی',
    tender_breasts: 'حساسیت سینه',
    mood_swings: 'نوسان خلق',
    fatigue: 'خستگی',
    headache: 'سردرد',
  },
};

export function formatPmsLabel(pmsKey, lang = 'fa') {
  if (!pmsKey) return '';
  const map = lang === 'fa' ? PMS_LABELS.fa : PMS_LABELS.en;
  return map[pmsKey] || pmsKey;
}

export function formatPmsList(pmsList, lang = 'fa') {
  if (!Array.isArray(pmsList) || pmsList.length === 0) return '';
  return pmsList.map((k) => formatPmsLabel(k, lang)).join(lang === 'fa' ? '، ' : ', ');
}

export const TEMP_DISTURBANCE_LABELS = {
  en: {
    none: 'None (valid BBT)',
    illness: 'Illness / fever',
    alcohol: 'Alcohol',
    poor_sleep: 'Poor / short sleep',
    late_time: 'Different wake time',
  },
  fa: {
    none: 'ندارد (معتبر)',
    illness: 'بیماری / تب',
    alcohol: 'مصرف الکل',
    poor_sleep: 'کم‌خوابی / خواب آشفته',
    late_time: 'ساعت اندازه‌گیری متفاوت',
  },
};

export function formatTempDisturbanceLabel(key, lang = 'fa') {
  if (!key) return '';
  const map = lang === 'fa' ? TEMP_DISTURBANCE_LABELS.fa : TEMP_DISTURBANCE_LABELS.en;
  return map[key] || key;
}

export const LH_RESULT_LABELS = {
  en: {
    positive: 'Positive (LH surge)',
    negative: 'Negative',
  },
  fa: {
    positive: 'مثبت (اوج LH)',
    negative: 'منفی',
  },
};

export function formatLhLabel(key, lang = 'fa') {
  if (!key) return '';
  const map = lang === 'fa' ? LH_RESULT_LABELS.fa : LH_RESULT_LABELS.en;
  return map[key] || key;
}

export function formatBbtDisplay(bbtCelsius, lang = 'fa') {
  if (bbtCelsius === null || bbtCelsius === undefined || !Number.isFinite(Number(bbtCelsius))) return '';
  const valStr = Number(bbtCelsius).toFixed(2);
  return lang === 'fa' ? `${toPersianDigits(valStr)}°C` : `${valStr}°C`;
}

export const CLUE_GOALS = [
  { id: 'period_timing', icon: '🩸', en: 'Know period timing', fa: 'زمان شروع پریود' },
  { id: 'understand_body', icon: '🔎', en: 'Understand my body', fa: 'شناخت بیشتر بدن' },
  { id: 'track_symptoms', icon: '📋', en: 'Track & discover', fa: 'ثبت و کشف الگوها' },
  { id: 'doctor_report', icon: '🩺', en: 'Doctor summary', fa: 'گزارش برای پزشک' },
  { id: 'conceive', icon: '✨', en: 'Get pregnant', fa: 'اقدام به بارداری' },
  { id: 'pregnancy', icon: '🤰', en: 'Follow pregnancy', fa: 'پیگیری بارداری' },
  { id: 'perimenopause', icon: '🌿', en: 'Perimenopause', fa: 'پیش‌یائسگی' },
  { id: 'none', icon: '🚫', en: 'None of these', fa: 'هیچ‌کدام' },
];

export const CLUE_TRACK_CATEGORIES = [
  { id: 'flow', icon: '🩸', en: 'Period flow', fa: 'شدت خونریزی' },
  { id: 'pms', icon: '🟠', en: 'PMS', fa: 'علائم پیش‌قاعدگی (PMS)' },
  { id: 'feelings', icon: '🙂', en: 'My feelings', fa: 'احساسات و خلق' },
  { id: 'energy', icon: '⚡', en: 'Energy levels', fa: 'سطح انرژی' },
  { id: 'sex', icon: '❤️', en: 'Sex life', fa: 'رابطه جنسی' },
  { id: 'skin', icon: '✨', en: 'Skin', fa: 'وضعیت پوست' },
  { id: 'pain', icon: '💢', en: 'Cramps & pain', fa: 'دل‌درد و گرفتگی' },
];

export const CONFIDENCE_LABELS_FA = {
  'very low': 'بسیار پایین',
  low: 'پایین',
  medium: 'متوسط',
  high: 'بالا',
};

export function formatConfidenceLabel(conf, lang = 'fa') {
  if (!conf) return lang === 'fa' ? 'تخمینی' : 'ESTIMATE';
  if (lang === 'fa') return CONFIDENCE_LABELS_FA[conf] || conf;
  return conf;
}

export const PHASE_TRANSLATIONS_FA = {
  'Menstrual Phase': {
    name: 'فاز قاعدگی',
    description: 'دیواره رحم در حال ریزش است و خونریزی رخ می‌دهد.',
  },
  'Follicular Phase': {
    name: 'فاز فولیکولار',
    description: 'فولیکول‌ها در حال رشد هستند و بدن برای تخمک‌گذاری آماده می‌شود.',
  },
  'Ovulatory Phase': {
    name: 'فاز تخمک‌گذاری',
    description: 'احتمال تخمک‌گذاری در این روزها بالاتر است.',
  },
  'Fertile Window': {
    name: 'پنجره باروری',
    description: 'احتمال باروری در این بازه بیشتر است.',
  },
  'Luteal Phase': {
    name: 'فاز لوتئال',
    description: 'هورمون پروژسترون افزایش می‌یابد تا چرخه به پایان برسد یا دوره جدید شروع شود.',
  },
  'Late Period': {
    name: 'تاخیر در شروع پریود',
    description: 'از بازه تخمینی پریود گذشته است.',
  },
  Tracking: {
    name: 'در حال ردیابی',
    description: '',
  },
};

export function formatCyclePhase(phase, lang = 'fa', daysLate = 0) {
  if (!phase) return { name: lang === 'fa' ? 'در حال ردیابی' : 'Tracking', description: '' };
  if (lang !== 'fa') return phase;
  const tr = PHASE_TRANSLATIONS_FA[phase.name];
  if (!tr) return phase;
  if (phase.name === 'Late Period' && daysLate > 0) {
    return {
      name: tr.name,
      description: `${toPersianDigits(daysLate)} روز از بازه تخمینی گذشته است.`,
    };
  }
  return tr;
}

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
