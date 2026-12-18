// tgcloud/lib/strings.js — Bilingual (en/fa) copy, formatting helpers, and clinical disclaimers.

import { ce } from './emoji.js';
import { SECTION_DIVIDER } from './message_format.js';

const PERSIAN_DIGITS = {
  0: '۰', 1: '۱', 2: '۲', 3: '۳', 4: '۴',
  5: '۵', 6: '۶', 7: '۷', 8: '۸', 9: '۹',
};

export function toPersianDigits(value) {
  return String(value).replace(/\d/g, (d) => PERSIAN_DIGITS[d]);
}

export function normalizeDigits(value) {
  return String(value ?? '')
    .replace(/[۰-۹]/g, (d) => String('۰۱۲۳۴۵۶۷۸۹'.indexOf(d)))
    .replace(/[٠-٩]/g, (d) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d)));
}

export function escapeHtml(str) {
  if (str == null) return '';
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

export function cycleProgressBar(day, totalDays = 28) {
  const safeTotal = Math.max(1, Number(totalDays) || 28);
  const safeDay = Math.max(1, Number(day) || 1);
  const pct = Math.min(100, Math.max(0, Math.round((safeDay / safeTotal) * 100)));
  const filled = Math.min(10, Math.max(1, Math.round((pct / 100) * 10)));
  const bar = '▓'.repeat(filled) + '░'.repeat(10 - filled);
  return `${bar} (${pct}%)`;
}

export function gregorianToJalali(gy, gm, gd) {
  const gdm = [0, 31, 59, 90, 120, 151, 181, 212, 243, 273, 304, 334];
  const gy2 = gm > 2 ? gy + 1 : gy;
  let days =
    355666 +
    365 * gy +
    Math.floor((gy2 + 3) / 4) -
    Math.floor((gy2 + 99) / 100) +
    Math.floor((gy2 + 399) / 400) +
    gd +
    gdm[gm - 1];
  let jy = -1595 + 33 * Math.floor(days / 12053);
  days %= 12053;
  jy += 4 * Math.floor(days / 1461);
  days %= 1461;
  if (days > 365) {
    jy += Math.floor((days - 1) / 365);
    days = (days - 1) % 365;
  }
  const jm = days < 186 ? 1 + Math.floor(days / 31) : 7 + Math.floor((days - 186) / 30);
  const jd = 1 + (days < 186 ? days % 31 : (days - 186) % 30);
  return [jy, jm, jd];
}

export const JALALI_MONTH_NAMES = [
  'فروردین', 'اردیبهشت', 'خرداد', 'تیر', 'مرداد', 'شهریور',
  'مهر', 'آبان', 'آذر', 'دی', 'بهمن', 'اسفند',
];

export function jalaliToGregorian(jy, jm, jd) {
  const jyMod = jy + 1595;
  let days =
    -355668 +
    365 * jyMod +
    Math.floor(jyMod / 33) * 8 +
    Math.floor(((jyMod % 33) + 3) / 4) +
    jd +
    (jm < 7 ? (jm - 1) * 31 : (jm - 7) * 30 + 186);
  let gy = 400 * Math.floor(days / 146097);
  days %= 146097;
  if (days > 36524) {
    gy += 100 * Math.floor(--days / 36524);
    days %= 36524;
    if (days >= 365) days++;
  }
  gy += 4 * Math.floor(days / 1461);
  days %= 1461;
  if (days > 365) {
    gy += Math.floor((days - 1) / 365);
    days = (days - 1) % 365;
  }
  let gd = days + 1;
  const isGLeap = (gy % 4 === 0 && gy % 100 !== 0) || gy % 400 === 0;
  const salA = [0, 31, isGLeap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
  let gm;
  for (gm = 1; gm <= 12 && gd > salA[gm]; gm++) {
    gd -= salA[gm];
  }
  return [gy, gm, gd];
}

export function jalaliMonthLength(jy, jm) {
  if (jm <= 6) return 31;
  if (jm <= 11) return 30;
  const [gy, gm, gd] = jalaliToGregorian(jy, 12, 30);
  const [rjY, rjM, rjD] = gregorianToJalali(gy, gm, gd);
  return rjY === jy && rjM === 12 && rjD === 30 ? 30 : 29;
}

export function formatJalaliDate(isoOrDate) {
  if (!isoOrDate) return '';
  let d;
  if (isoOrDate instanceof Date) {
    d = isoOrDate;
  } else {
    const parts = String(isoOrDate).slice(0, 10).split('-').map(Number);
    if (parts.length < 3 || parts.some(isNaN)) return '';
    d = new Date(Date.UTC(parts[0], parts[1] - 1, parts[2]));
  }
  const [jy, jm, jd] = gregorianToJalali(d.getUTCFullYear(), d.getUTCMonth() + 1, d.getUTCDate());
  return toPersianDigits(`${jy}/${String(jm).padStart(2, '0')}/${String(jd).padStart(2, '0')}`);
}

export function getJalaliParts(isoOrDate) {
  if (!isoOrDate) return null;
  let d;
  if (isoOrDate instanceof Date) {
    d = isoOrDate;
  } else {
    const parts = String(isoOrDate).slice(0, 10).split('-').map(Number);
    if (parts.length < 3 || parts.some(isNaN)) return null;
    d = new Date(Date.UTC(parts[0], parts[1] - 1, parts[2]));
  }
  const [jy, jm, jd] = gregorianToJalali(d.getUTCFullYear(), d.getUTCMonth() + 1, d.getUTCDate());
  return { jy, jm, jd, monthName: JALALI_MONTH_NAMES[jm - 1] };
}

export function formatJalaliMonthDate(isoOrDate, includeYear = false) {
  const parts = getJalaliParts(isoOrDate);
  if (!parts) return '';
  const base = `${toPersianDigits(parts.jd)} ${parts.monthName}`;
  return includeYear ? `${base} ${toPersianDigits(parts.jy)}` : base;
}

export const DEFAULT_LANG = 'fa';

export function resolveLang(userOrLang) {
  const raw = typeof userOrLang === 'string'
    ? userOrLang
    : (userOrLang?.lang || userOrLang?.language);
  return raw === 'en' ? 'en' : DEFAULT_LANG;
}

export const CARD_DIVIDER = SECTION_DIVIDER;

export const DISCLAIMER_SHORT = `${ce('warning')} <i>Estimate only, not medical advice or contraception.</i>`;
export const DISCLAIMER_SHORT_FA = `${ce('warning')} <i>این پیش‌بینی صرفاً تخمینی است و جایگزین مشاوره پزشکی یا پیشگیری از بارداری نیست.</i>`;
export const ESTIMATES_FOOTER_EN = '<i>Estimates only - not medical advice or contraception.</i>';
export const ESTIMATES_FOOTER_FA = '<i>این پیش‌بینی‌ها صرفاً تخمینی هستند و جایگزین مشاوره پزشکی یا پیشگیری نیستند.</i>';

export function getDisclaimer(lang = DEFAULT_LANG) {
  return resolveLang(lang) === 'fa'
    ? `${ce('warning')} <i>این پیش‌بینی صرفاً تخمینی است و جایگزین مشاوره پزشکی یا پیشگیری از بارداری نیست.</i>`
    : `${ce('warning')} <i>Estimate only, not medical advice or contraception.</i>`;
}

export function getEstimatesFooter(lang = DEFAULT_LANG) {
  return resolveLang(lang) === 'fa'
    ? `${ce('warning')} ${ESTIMATES_FOOTER_FA}`
    : `${ce('warning')} ${ESTIMATES_FOOTER_EN}`;
}

export const COPY = {
  en: {
    get welcomeBanner() {
      return (
        `${ce('bloom')} <b>Welcome to Orbit</b>\n` +
        `<i>Your private, calm menstrual cycle companion</i>\n` +
        `${CARD_DIVIDER}\n` +
        `<b>GETTING STARTED</b>\n` +
        `Are you setting up Orbit for yourself, or viewing a partner's shared cycle?\n` +
        `${CARD_DIVIDER}\n` +
        `${ce('lock')} <b>Privacy note</b>\n` +
        `<i>We never ask for your name, phone number, or GPS.\n` +
        `Standard Telegram chats are not end-to-end encrypted, and you can export or erase all records anytime.</i>`
      );
    },
    get partnerCodePrompt() {
      return (
        `${ce('link')} <b>Enter Partner Code</b>\n` +
        `${CARD_DIVIDER}\n` +
        `Send the share code your partner gave you.\n` +
        `<i>Example:</i> <code>ORBIT-AB12CD</code>`
      );
    },
    get partnerCodeInvalid() {
      return `${ce('cross')} That share code was not found or has been revoked.\nPlease check the letters and try again.`;
    },
    get partnerCodeSelf() {
      return `${ce('info')} That is your own share code.\nSend it to your partner so they can view your summary, or tap Back.`;
    },
    get clueGoalsPrompt() {
      return (
        `${ce('target')} <b>What brings you to Orbit?</b>\n` +
        `${CARD_DIVIDER}\n` +
        `Choose what matters most to you so Orbit can tailor your dashboard.\n` +
        `<i>You can select one or more options, or skip ahead anytime.</i>`
      );
    },
    get clueFreqPrompt() {
      return (
        `${ce('calendar')} <b>Cycle Regularity</b>\n` +
        `${CARD_DIVIDER}\n` +
        `How regular are your periods usually?\n` +
        `<i>This helps Orbit set realistic prediction windows when you are just starting out.</i>`
      );
    },
    get clueTrackPrompt() {
      return (
        `${ce('sparkle')} <b>Daily Check-in Focus</b>\n` +
        `${CARD_DIVIDER}\n` +
        `What would you like to notice day to day?\n` +
        `<i>Orbit will highlight these options first — you can skip or change them later.</i>`
      );
    },
    get clueBleedPrompt() {
      return (
        `${ce('drop')} <b>Typical Period Duration</b>\n` +
        `${CARD_DIVIDER}\n` +
        `About how many days does bleeding usually last?\n` +
        `<i>Used only until Orbit learns directly from your logged period end dates.</i>`
      );
    },
    get clueBcPrompt() {
      return (
        `${ce('pill')} <b>Contraception & Health Context</b>\n` +
        `${CARD_DIVIDER}\n` +
        `Select any birth control method or health situation that applies right now.\n` +
        `<i>Hormonal contraception, postpartum recovery, breastfeeding, and PCOS directly shape safety margins and whether ovulation estimates are shown.</i>`
      );
    },
    get clueTzPrompt() {
      return (
        `${ce('globe')} <b>Your Timezone</b>\n` +
        `${CARD_DIVIDER}\n` +
        `Pick your city or region so cycle days and reminders match your local calendar.\n` +
        `<i>We save only the timezone name — never your GPS location.</i>`
      );
    },
    clueReminderPrompt: (daysBefore, timeStr, discreet) =>
      `${ce('bell')} <b>Period Reminder Preview</b>\n` +
      `${CARD_DIVIDER}\n` +
      `<b>Schedule</b>\n` +
      `${daysBefore} day${daysBefore === 1 ? '' : 's'} before estimated start\n` +
      `Local time: ${timeStr}\n` +
      `${CARD_DIVIDER}\n` +
      `<b>Message Preview</b>\n` +
      `<blockquote>${ce('bloom')} <b>Orbit</b>\n${
        discreet
          ? 'Your new cycle will start soon'
          : `Your cycle may begin in ~${daysBefore} day${daysBefore === 1 ? '' : 's'}`
      }</blockquote>`,
    get privacyStep() {
      return (
        `${ce('lock')} <b>Privacy & Consent</b>\n` +
        `${CARD_DIVIDER}\n` +
        `${ce('check')} <b>Saved</b>\n` +
        `Your period dates, optional check-in logs, timezone, and preferences.\n` +
        `${ce('cross')} <b>Never collected</b>\n` +
        `Your real name, phone number, contacts, or GPS location.\n` +
        `${CARD_DIVIDER}\n` +
        `<i>Standard Telegram chats are stored on Telegram's cloud (not end-to-end encrypted). Predictions are mathematical estimates, not medical advice or contraception.</i>`
      );
    },
    get consentDeclined() {
      return `${ce('wave')} No problem — nothing was saved.\nSend /start anytime if you change your mind.`;
    },
    get onboardingResume() {
      return `${ce('wave')} Welcome back — picking up where you left off.`;
    },
    get ageBandPrompt() {
      return (
        `${ce('sparkle')} <b>Life Stage Rhythm</b>\n` +
        `${CARD_DIVIDER}\n` +
        `Which age range fits best?\n` +
        `• <b>Under 18:</b> 21–45 day typical range\n` +
        `• <b>18+:</b> 24–38 day typical range`
      );
    },
    get timezoneSelectCity() {
      return (
        `${ce('globe')} <b>Your Timezone</b>\n` +
        `${CARD_DIVIDER}\n` +
        `Pick a city so cycle days change at your local midnight.`
      );
    },
    get timezoneTypePrompt() {
      return (
        `${ce('write')} <b>Type Your City or Country</b>\n` +
        `${CARD_DIVIDER}\n` +
        `Send the name of a major city near you.\n` +
        `<i>Examples:</i> <code>Berlin</code> · <code>London</code> · <code>Tehran</code> · <code>Tokyo</code>`
      );
    },
    get timezoneInvalidCity() {
      return `${ce('think')} I could not match that city.\nTry a nearby major city like <code>Tehran</code>, <code>Berlin</code>, or <code>Toronto</code>, or pick from the buttons below.`;
    },
    get timezoneTimePrompt() {
      return (
        `${ce('clock')} <b>Local Time Check</b>\n` +
        `${CARD_DIVIDER}\n` +
        `Roughly what hour is it where you are right now?`
      );
    },
    get periodPrompt() {
      return (
        `${ce('drop')} <b>Last Period Start</b>\n` +
        `${CARD_DIVIDER}\n` +
        `When did your most recent period begin?\n` +
        `<i>Even one approximate date helps Orbit start your cycle calendar.</i>`
      );
    },
    get approxPrompt() {
      return (
        `${ce('spiralCal')} <b>Rough Estimate</b>\n` +
        `${CARD_DIVIDER}\n` +
        `About how long ago did your last period start?\n` +
        `<i>Approximate dates are marked separately so they never skew your exact cycle statistics.</i>`
      );
    },
    get futureDateError() {
      return `${ce('warning')} Period dates cannot be in the future. Please choose today or an earlier date.`;
    },
    get cycleLengthPrompt() {
      return (
        `${ce('ruler')} <b>Usual Cycle Length</b>\n` +
        `${CARD_DIVIDER}\n` +
        `How many days usually pass from one period start to the next?\n` +
        `<i>This is only a starting reference — Orbit adjusts automatically from your recorded cycles.</i>`
      );
    },
    get cycleLengthOtherPrompt() {
      return (
        `${ce('numbers')} <b>Custom Cycle Length</b>\n` +
        `${CARD_DIVIDER}\n` +
        `Send a whole number of days between <code>20</code> and <code>60</code>.\n` +
        `<i>Example:</i> <code>29</code>`
      );
    },
    get cycleLengthInvalid() {
      return `${ce('cross')} Please send a whole number between <code>20</code> and <code>60</code> (for example, <code>29</code>).`;
    },
    get remindersPrompt() {
      return (
        `${ce('bell')} <b>Gentle Reminders</b>\n` +
        `${CARD_DIVIDER}\n` +
        `Would you like a discreet heads-up before your estimated period window?`
      );
    },
    get notTracking() {
      return (
        `${ce('check')} <b>You're all set</b>\n` +
        `${CARD_DIVIDER}\n` +
        `Cycle predictions are currently paused.\n` +
        `You can still log symptoms, notes, or periods anytime from the menu below.`
      );
    },
    get privacyPolicy() {
      return (
        `${ce('lock')} <b>Privacy & Your Data</b>\n` +
        `${CARD_DIVIDER}\n` +
        `${ce('check')} <b>What Orbit stores</b>\n` +
        `Period dates, daily check-in logs, timezone, language, and reminder preferences.\n` +
        `${ce('cross')} <b>What Orbit never stores</b>\n` +
        `Names, phone numbers, contacts, GPS coordinates, or analytics profiles.\n` +
        `${ce('bell')} <b>Proactive reminder relay</b>\n` +
        `If enabled, the notification worker stores only your chat ID, timezone, language, discreet flag, and scheduled UTC timestamps — never dates, symptoms, or notes.\n` +
        `${CARD_DIVIDER}\n` +
        `<i>Honesty note: Data is stored in TGCloud's managed SQLite database without per-user E2E keys, and standard Telegram bot chats are not end-to-end encrypted. You can export everything as JSON or permanently erase your account below.</i>`
      );
    },
    get deleteConfirm() {
      return (
        `${ce('warning')} <b>Delete all your data?</b>\n` +
        `${CARD_DIVIDER}\n` +
        `This will permanently and irreversibly erase your account, all period logs, ` +
        `daily symptoms, notes, partner links, relay schedules, and preferences.\n` +
        `Zero residual data will remain. This action cannot be undone.`
      );
    },
    get deleteDone() {
      return (
        `${ce('trash')} <b>All data erased</b>\n` +
        `${CARD_DIVIDER}\n` +
        `Your account, periods, daily logs, partner links, and scheduled reminders have been permanently deleted.\n` +
        `Send /start anytime if you ever choose to return.`
      );
    },
    get deleteDonePartialRelay() {
      return (
        `${ce('trash')} <b>Local data erased — remote notification cancellation pending</b>\n` +
        `${CARD_DIVIDER}\n` +
        `All account records, period dates, daily logs, and partner links have been permanently deleted from Orbit.\n` +
        `${ce('warning')} <i>The external reminder relay could not confirm cancellation right now. Your cancellation has been queued for automatic retry so no future alerts remain active.</i>`
      );
    },
    get deleteCancelled() {
      return `${ce('check')} <b>Deletion cancelled</b>\nYour records remain untouched.`;
    },
    get settingsMenu() {
      return (
        `${ce('gear')} <b>Settings</b>\n` +
        `${CARD_DIVIDER}\n` +
        `Adjust your timezone, cycle preferences, discreet notifications, life stage, and privacy controls.`
      );
    },
    get errorGeneric() {
      return `${ce('warning')} Something went wrong on our side.\nYour data was not affected — please try again in a moment.`;
    },
    get buildingCycleCaption() {
      return `${ce('crystal')} <b>Building your cycle…</b> ${ce('sparkle')}`;
    },
    get pickActionPrompt() {
      return `${ce('pointDown')} <i>Use the menu below or write naturally (for example:</i> <code>cramps 2/5 today</code><i>).</i>`;
    },
    get privateChatOnly() {
      return `${ce('lock')} For your privacy, Orbit only works in 1-on-1 private chats.`;
    },
    get locationDropped() {
      return `${ce('lock')} Orbit never stores GPS locations.\nTo update your timezone, open ${ce('gear')} Settings.`;
    },
    get unrecognized() {
      return `${ce('think')} I didn't recognize that command.\nUse the menu below or tap /help to see what Orbit can do.`;
    },
    get needConsent() {
      return `${ce('wave')} Please send /start first so we can review privacy and set up your space.`;
    },
    notePrompt: (displayDate) =>
      `${ce('write')} <b>Daily Note · ${displayDate}</b>\n` +
      `${CARD_DIVIDER}\n` +
      `Send your note as a reply below.\n` +
      `<i>Notes are private and never shared with partners or reminder relays.</i>`,
    get dueDatePrompt() {
      return (
        `${ce('pregnant')} <b>Estimated Due Date</b>\n` +
        `${CARD_DIVIDER}\n` +
        `Send your due date in <code>YYYY-MM-DD</code> format.\n` +
        `<i>Example:</i> <code>2027-04-15</code>`
      );
    },
    get dueDateInvalid() {
      return `${ce('cross')} Please use <code>YYYY-MM-DD</code> format.\n<i>Example:</i> <code>2027-04-15</code>`;
    },
    get postpartumPrompt() {
      return (
        `${ce('baby')} <b>Delivery / Birth Date</b>\n` +
        `${CARD_DIVIDER}\n` +
        `Send the delivery date in <code>YYYY-MM-DD</code> format.\n` +
        `<i>Example:</i> <code>2026-11-01</code>`
      );
    },
    get postpartumInvalid() {
      return `${ce('cross')} Please use <code>YYYY-MM-DD</code> format.\n<i>Example:</i> <code>2026-11-01</code>`;
    },
    bbtPrompt: (dateDisplay) =>
      `${ce('fluid')} <b>Log Basal Body Temperature (BBT)</b> · ${dateDisplay}\n` +
      `${CARD_DIVIDER}\n` +
      `Pick a value below or send your morning temperature in <b>°C</b> (e.g. <code>36.45</code>) or <b>°F</b> (e.g. <code>97.6F</code> — auto-converted to °C).\n` +
      `<i>Tip: Use the Temp Factor button if sleep, illness, alcohol, or wake time differed today.</i>`,
    get bbtInvalid() {
      return `${ce('cross')} Please send a valid temperature between <b>34.0–42.0°C</b> (or <b>93.2–107.6°F</b>), e.g. <code>36.45</code> or <code>97.6F</code>.`;
    },
    tempDisturbancePrompt: (dateDisplay) =>
      `${ce('warning')} <b>Temperature Disturbance Factor</b> · ${dateDisplay}\n` +
      `${CARD_DIVIDER}\n` +
      `Did anything affect today's waking temperature?\n` +
      `<i>Marked readings are safely excluded from Sensiplan temperature-shift detection.</i>`,
    lhPrompt: (dateDisplay) =>
      `${ce('search')} <b>Ovulation / LH Test Result</b> · ${dateDisplay}\n` +
      `${CARD_DIVIDER}\n` +
      `Record today's LH strip result.\n` +
      `<i>A positive surge estimates ovulation within ~12–36 hours, though LH alone cannot confirm post-ovulatory infertility.</i>`,
  },
  fa: {
    get welcomeBanner() {
      return (
        `${ce('bloom')} <b>به Orbit خوش آمدید</b> ${ce('bloom')}\n` +
        `<i>همراه آرام و خصوصی شما برای شناخت چرخه قاعدگی</i>\n` +
        `${CARD_DIVIDER}\n` +
        `<b>شروع کار</b>\n` +
        `${ce('partner')} آیا از Orbit برای خودتان استفاده می‌کنید، یا کد اشتراک پارتنر دارید؟\n` +
        `${CARD_DIVIDER}\n` +
        `${ce('lock')} <b>یادداشت حریم خصوصی</b>\n` +
        `<i>هرگز نام، شماره تماس یا موقعیت GPS شما پرسیده نمی‌شود.\n` +
        `چت‌های عادی تلگرام رمزنگاری سرتاسری نیستند و هر زمان بخواهید می‌توانید همه اطلاعات را خروجی بگیرید یا پاک کنید.</i>`
      );
    },
    get partnerCodePrompt() {
      return (
        `${ce('link')} <b>وارد کردن کد پارتنر</b>\n` +
        `${CARD_DIVIDER}\n` +
        `کد اشتراکی را که دریافت کرده‌اید بفرستید.\n` +
        `<i>نمونه:</i> <code>ORBIT-AB12CD</code>`
      );
    },
    get partnerCodeInvalid() {
      return `${ce('cross')} این کد پیدا نشد یا لغو شده است.\nلطفاً حروف کد را بررسی کرده و دوباره بفرستید.`;
    },
    get partnerCodeSelf() {
      return `${ce('info')} این کد خودتان است.\nآن را برای پارتنر بفرستید یا دکمه بازگشت را بزنید.`;
    },
    get clueGoalsPrompt() {
      return (
        `${ce('target')} <b>هدفتان از استفاده از Orbit چیست؟</b>\n` +
        `${CARD_DIVIDER}\n` +
        `مواردی که برایتان مهم‌تر است را انتخاب کنید تا صفحه خانه متناسب با شما چیده شود.\n` +
        `<i>می‌توانید چند گزینه انتخاب کنید یا به مرحله بعد بروید.</i>`
      );
    },
    get clueFreqPrompt() {
      return (
        `${ce('calendar')} <b>نظم چرخه</b>\n` +
        `${CARD_DIVIDER}\n` +
        `پریودهای شما معمولاً چقدر منظم هستند؟\n` +
        `<i>این انتخاب کمک می‌کند در شروع کار بازه‌های تخمینی واقع‌بینانه‌تری نمایش داده شود.</i>`
      );
    },
    get clueTrackPrompt() {
      return (
        `${ce('sparkle')} <b>موارد ثبت روزانه</b>\n` +
        `${CARD_DIVIDER}\n` +
        `پیگیری کدام موارد در روز برایتان مهم‌تر است؟\n` +
        `<i>این گزینه‌ها در ثبت روزانه در اولویت قرار می‌گیرند و هر زمان قابل تغییرند.</i>`
      );
    },
    get clueBleedPrompt() {
      return (
        `${ce('drop')} <b>مدت معمول خونریزی</b>\n` +
        `${CARD_DIVIDER}\n` +
        `معمولاً چند روز خونریزی دارید؟\n` +
        `<i>تا زمانی که تاریخ پایان پریودها را ثبت کنید از این عدد استفاده می‌شود.</i>`
      );
    },
    get clueBcPrompt() {
      return (
        `${ce('pill')} <b>روش پیشگیری و وضعیت سلامت</b>\n` +
        `${CARD_DIVIDER}\n` +
        `اگر از روش پیشگیری استفاده می‌کنید یا در وضعیت خاصی هستید انتخاب کنید.\n` +
        `<i>روش‌های هورمونی، پس از زایمان، شیردهی و PCOS بر ایمنی پیش‌بینی و نمایش تخمین تخمک‌گذاری اثر می‌گذارند.</i>`
      );
    },
    get clueTzPrompt() {
      return (
        `${ce('globe')} <b>منطقه زمانی شما</b>\n` +
        `${CARD_DIVIDER}\n` +
        `شهر یا منطقه خود را انتخاب کنید تا تغییر روز چرخه و یادآورها با ساعت محلی شما دقیق باشد.\n` +
        `<i>فقط نام منطقه زمانی ذخیره می‌شود، نه موقعیت GPS.</i>`
      );
    },
    clueReminderPrompt: (daysBefore, timeStr, discreet) =>
      `${ce('bell')} <b>پیش‌نمایش یادآور پریود</b>\n` +
      `${CARD_DIVIDER}\n` +
      `<b>زمان‌بندی</b>\n` +
      `${toPersianDigits(daysBefore)} روز قبل از بازه تخمینی\n` +
      `ساعت محلی: ${toPersianDigits(timeStr)}\n` +
      `${CARD_DIVIDER}\n` +
      `<b>نمونه پیام</b>\n` +
      `<blockquote>${ce('bloom')} <b>Orbit</b>\n${
        discreet
          ? 'چرخه جدید شما به‌زودی شروع می‌شود'
          : `چرخه بعدی ممکن است تا ${toPersianDigits(daysBefore)} روز دیگر شروع شود`
      }</blockquote>`,
    get privacyStep() {
      return (
        `${ce('lock')} <b>حریم خصوصی و رضایت</b>\n` +
        `${CARD_DIVIDER}\n` +
        `${ce('check')} <b>چه مواردی ذخیره می‌شود؟</b>\n` +
        `فقط تاریخ پریودها، علائم اختیاری، منطقه زمانی و تنظیمات.\n` +
        `${ce('cross')} <b>چه مواردی هرگز ذخیره نمی‌شود؟</b>\n` +
        `نام، شماره تماس، مخاطبین یا موقعیت GPS.\n` +
        `${CARD_DIVIDER}\n` +
        `<i>چت‌های عادی تلگرام رمزنگاری سرتاسری نیستند. پیش‌بینی‌ها صرفاً تخمین ریاضی هستند، نه مشاوره پزشکی یا پیشگیری.</i>`
      );
    },
    get consentDeclined() {
      return `${ce('wave')} مشکلی نیست — هیچ داده‌ای ذخیره نشد.\nهر زمان آماده بودید /start را بزنید.`;
    },
    get onboardingResume() {
      return `${ce('wave')} خوش برگشتید — ادامه راه‌اندازی از همان مرحله قبلی.`;
    },
    get ageBandPrompt() {
      return (
        `${ce('sparkle')} <b>بازه سنی و ریتم طبیعی</b>\n` +
        `${CARD_DIVIDER}\n` +
        `کدام بازه به شما نزدیک‌تر است؟\n` +
        `• <b>زیر ۱۸ سال:</b> بازه طبیعی ۲۱ تا ۴۵ روز\n` +
        `• <b>۱۸ سال به بالا:</b> بازه طبیعی ۲۴ تا ۳۸ روز`
      );
    },
    get timezoneSelectCity() {
      return (
        `${ce('globe')} <b>منطقه زمانی</b>\n` +
        `${CARD_DIVIDER}\n` +
        `شهر خود را انتخاب کنید تا روزهای چرخه بر اساس ساعت محلی شما محاسبه شود.`
      );
    },
    get timezoneTypePrompt() {
      return (
        `${ce('write')} <b>نام شهر یا کشور</b>\n` +
        `${CARD_DIVIDER}\n` +
        `نام یک شهر بزرگ نزدیک خودتان را بنویسید.\n` +
        `<i>نمونه:</i> <code>Tehran</code> · <code>Berlin</code> · <code>London</code> · <code>Dubai</code>`
      );
    },
    get timezoneInvalidCity() {
      return `${ce('think')} این شهر پیدا نشد.\nنام یک شهر بزرگ نزدیک‌تر بنویسید (مثل <code>Tehran</code> یا <code>Dubai</code>) یا از دکمه‌های زیر انتخاب کنید.`;
    },
    get timezoneTimePrompt() {
      return (
        `${ce('clock')} <b>تنظیم ساعت محلی</b>\n` +
        `${CARD_DIVIDER}\n` +
        `الان در محل شما ساعت حدوداً چند است؟`
      );
    },
    get periodPrompt() {
      return (
        `${ce('drop')} <b>شروع آخرین پریود</b>\n` +
        `${CARD_DIVIDER}\n` +
        `آخرین پریودتان چه زمانی شروع شد؟\n` +
        `<i>حتی یک تاریخ تقریبی هم برای شروع تقویم چرخه کافی است.</i>`
      );
    },
    get approxPrompt() {
      return (
        `${ce('spiralCal')} <b>تخمین زمانی</b>\n` +
        `${CARD_DIVIDER}\n` +
        `حدوداً چند وقت پیش شروع شد؟\n` +
        `<i>تاریخ‌های تقریبی جداگانه علامت‌گذاری می‌شوند تا آمار دقیق چرخه را برهم نزنند.</i>`
      );
    },
    get futureDateError() {
      return `${ce('warning')} تاریخ پریود نمی‌تواند در آینده باشد. لطفاً امروز یا تاریخی قبل‌تر را انتخاب کنید.`;
    },
    get cycleLengthPrompt() {
      return (
        `${ce('ruler')} <b>طول معمول چرخه</b>\n` +
        `${CARD_DIVIDER}\n` +
        `معمولاً چند روز بین شروع دو پریود فاصله است؟\n` +
        `<i>این فقط یک نقطه شروع است و با ثبت دوره‌های واقعی به‌طور خودکار تنظیم می‌شود.</i>`
      );
    },
    get cycleLengthOtherPrompt() {
      return (
        `${ce('numbers')} <b>طول چرخه دلخواه</b>\n` +
        `${CARD_DIVIDER}\n` +
        `عددی بین <code>20</code> تا <code>60</code> بفرستید.\n` +
        `<i>نمونه:</i> <code>29</code>`
      );
    },
    get cycleLengthInvalid() {
      return `${ce('cross')} لطفاً یک عدد صحیح بین <code>20</code> تا <code>60</code> وارد کنید (مثلاً <code>29</code>).`;
    },
    get remindersPrompt() {
      return (
        `${ce('bell')} <b>یادآورهای ملایم</b>\n` +
        `${CARD_DIVIDER}\n` +
        `مایلید پیش از بازه احتمالی پریود، یادآور محرمانه دریافت کنید؟`
      );
    },
    get notTracking() {
      return (
        `${ce('check')} <b>همه چیز آماده است</b>\n` +
        `${CARD_DIVIDER}\n` +
        `پیش‌بینی چرخه فعلاً متوقف است.\n` +
        `هر زمان خواستید می‌توانید از منوی پایین علائم، یادداشت یا پریود را ثبت کنید.`
      );
    },
    get privacyPolicy() {
      return (
        `${ce('lock')} <b>حریم خصوصی و داده‌های شما</b>\n` +
        `${CARD_DIVIDER}\n` +
        `${ce('check')} <b>موارد ذخیره‌شده</b>\n` +
        `تاریخ پریودها، گزارش‌های روزانه، منطقه زمانی، زبان و تنظیمات یادآور.\n` +
        `${ce('cross')} <b>موارد هرگز ذخیره‌نشده</b>\n` +
        `نام، شماره تماس، مخاطبین، موقعیت GPS یا پروفایل تبلیغاتی.\n` +
        `${ce('bell')} <b>سرویس اعلان خودکار</b>\n` +
        `در صورت فعال‌سازی، فقط شناسه چت، منطقه زمانی، زبان، حالت محرمانه و زمان UTC ارسال می‌شود — هرگز تاریخ یا علائم ارسال نمی‌شود.\n` +
        `${CARD_DIVIDER}\n` +
        `<i>شفافیت: داده‌ها در دیتابیس مدیریت‌شده TGCloud نگهداری می‌شوند و چت‌های عادی تلگرام رمزنگاری سرتاسری ندارند. هر زمان می‌توانید خروجی JSON بگیرید یا کل حساب را پاک کنید.</i>`
      );
    },
    get deleteConfirm() {
      return (
        `${ce('warning')} <b>حذف کامل تمام داده‌ها؟</b>\n` +
        `${CARD_DIVIDER}\n` +
        `تمام سوابق پریود، علائم روزانه، یادداشت‌ها، لینک اشتراک پارتنر، یادآورها و تنظیمات شما برای همیشه پاک می‌شوند.\n` +
        `هیچ داده‌ای باقی نمی‌ماند و این عملیات قابل بازگشت نیست.`
      );
    },
    get deleteDone() {
      return (
        `${ce('trash')} <b>تمام داده‌ها پاک شد</b>\n` +
        `${CARD_DIVIDER}\n` +
        `حساب کاربری، تاریخچه پریودها، علائم، اشتراک پارتنر و یادآورهای شما به‌طور کامل حذف شدند.\n` +
        `هر زمان خواستید دوباره شروع کنید، /start را بزنید.`
      );
    },
    get deleteDonePartialRelay() {
      return (
        `${ce('trash')} <b>داده‌های محلی پاک شد — لغو سرور اعلان در صف انتظار است</b>\n` +
        `${CARD_DIVIDER}\n` +
        `تمام سوابق حساب، تاریخ‌ها، علائم و دسترسی پارتنر از Orbit حذف شدند.\n` +
        `${ce('warning')} <i>سرور اعلان در این لحظه تایید لغو را برنگرداند؛ درخواست لغو شما برای تلاش مجدد خودکار در صف ذخیره شد.</i>`
      );
    },
    get deleteCancelled() {
      return `${ce('check')} <b>حذف لغو شد</b>\nاطلاعات شما بدون تغییر باقی ماند.`;
    },
    get settingsMenu() {
      return (
        `${ce('gear')} <b>تنظیمات</b>\n` +
        `${CARD_DIVIDER}\n` +
        `تنظیم منطقه زمانی، طول چرخه، اعلان‌های محرمانه، حالت ردیابی و حریم خصوصی:`
      );
    },
    get errorGeneric() {
      return `${ce('warning')} خطایی از سمت سیستم رخ داد.\nاطلاعات شما دست‌نخورده است — لطفاً لحظاتی دیگر دوباره تلاش کنید.`;
    },
    get buildingCycleCaption() {
      return `${ce('crystal')} <b>در حال آماده‌سازی نمای چرخه شما…</b> ${ce('sparkle')}`;
    },
    get pickActionPrompt() {
      return `${ce('pointDown')} <i>از منوی پایین استفاده کنید یا به زبان ساده بنویسید (مثلاً</i> <code>امروز دل درد دارم</code><i>).</i>`;
    },
    get privateChatOnly() {
      return `${ce('lock')} برای حفظ حریم خصوصی، Orbit فقط در چت خصوصی یک‌به‌یک کار می‌کند.`;
    },
    get locationDropped() {
      return `${ce('lock')} موقعیت GPS شما در Orbit ذخیره نمی‌شود.\nبرای تغییر منطقه زمانی به ${ce('gear')} تنظیمات بروید.`;
    },
    get unrecognized() {
      return `${ce('think')} این دستور را متوجه نشدم.\nاز منوی پایین استفاده کنید یا /help را بزنید.`;
    },
    get needConsent() {
      return `${ce('wave')} لطفاً ابتدا /start را بزنید تا تنظیمات حریم خصوصی و راه‌اندازی انجام شود.`;
    },
    notePrompt: (displayDate) =>
      `${ce('write')} <b>یادداشت روزانه · ${displayDate}</b>\n` +
      `${CARD_DIVIDER}\n` +
      `یادداشت خود را به‌صورت یک پیام بفرستید.\n` +
      `<i>یادداشت‌ها کاملاً خصوصی هستند و هرگز برای پارتنر یا سرویس اعلان ارسال نمی‌شوند.</i>`,
    get dueDatePrompt() {
      return (
        `${ce('pregnant')} <b>تاریخ احتمالی زایمان</b>\n` +
        `${CARD_DIVIDER}\n` +
        `تاریخ را با فرمت <code>YYYY-MM-DD</code> بفرستید.\n` +
        `<i>نمونه:</i> <code>2027-04-15</code>`
      );
    },
    get dueDateInvalid() {
      return `${ce('cross')} لطفاً فرمت <code>YYYY-MM-DD</code> وارد کنید.\n<i>نمونه:</i> <code>2027-04-15</code>`;
    },
    get postpartumPrompt() {
      return (
        `${ce('baby')} <b>تاریخ زایمان</b>\n` +
        `${CARD_DIVIDER}\n` +
        `تاریخ را با فرمت <code>YYYY-MM-DD</code> بفرستید.\n` +
        `<i>نمونه:</i> <code>2026-11-01</code>`
      );
    },
    get postpartumInvalid() {
      return `${ce('cross')} لطفاً فرمت <code>YYYY-MM-DD</code> وارد کنید.\n<i>نمونه:</i> <code>2026-11-01</code>`;
    },
    bbtPrompt: (dateDisplay) =>
      `${ce('fluid')} <b>ثبت دمای پایه بدن (BBT)</b> · ${dateDisplay}\n` +
      `${CARD_DIVIDER}\n` +
      `دمای صبحگاهی را از گزینه‌ها انتخاب کنید یا به <b>سانتی‌گراد</b> (مثلاً <code>36.45</code>) یا <b>فارنهایت</b> (مثلاً <code>97.6F</code>) بفرستید؛ سیستم به‌طور خودکار به °C تبدیل می‌کند.\n` +
      `<i>نکته: اگر کم‌خوابی، بیماری یا ساعت متفاوت داشتید، از گزینه «اختلال دما» آن را علامت بزنید.</i>`,
    get bbtInvalid() {
      return `${ce('cross')} لطفاً دمای معتبر بین <b>۳۴٫۰ تا ۴۲٫۰ درجه سانتی‌گراد</b> (یا <b>۹۳٫۲ تا ۱۰۷٫۶ فارنهایت</b>) ارسال کنید؛ مثلاً <code>36.45</code> یا <code>97.6F</code>.`;
    },
    tempDisturbancePrompt: (dateDisplay) =>
      `${ce('warning')} <b>عامل اختلال دما</b> · ${dateDisplay}\n` +
      `${CARD_DIVIDER}\n` +
      `آیا دمای صبحگاهی امروز تحت‌تأثیر عاملی قرار گرفته است؟\n` +
      `<i>دماهای دارای اختلال مطابق قواعد Sensiplan از ارزیابی جهش دما کنار گذاشته می‌شوند.</i>`,
    lhPrompt: (dateDisplay) =>
      `${ce('search')} <b>نتیجه تست تخمک‌گذاری (LH)</b> · ${dateDisplay}\n` +
      `${CARD_DIVIDER}\n` +
      `نتیجه تست LH امروز را ثبت کنید.\n` +
      `<i>تست مثبت معمولاً نشان‌دهنده تخمک‌گذاری طی حدود ۱۲ تا ۳۶ ساعت است، اما به‌تنهایی فاز نابارور پس از تخمک‌گذاری را تأیید نمی‌کند.</i>`,
  },
};

export function t(lang = DEFAULT_LANG) {
  return COPY[resolveLang(lang)];
}

// Preserved legacy MESSAGES export (checked by tests_tgcloud/strings.test.js and tests_tgcloud/erasure.test.js)
export const MESSAGES = {
  get onboarding_welcome() { return COPY.en.welcomeBanner; },
  get onboarding_privacy() { return COPY.en.privacyStep; },
  onboarding_consent_declined: COPY.en.consentDeclined,
  consent_declined: COPY.en.consentDeclined,
  get onboarding_resume() { return COPY.en.onboardingResume; },
  get onboarding_age_band_prompt() { return COPY.en.ageBandPrompt; },
  get onboarding_timezone_select_city() { return COPY.en.timezoneSelectCity; },
  get onboarding_timezone_type_prompt() { return COPY.en.timezoneTypePrompt; },
  get onboarding_timezone_invalid_city() { return COPY.en.timezoneInvalidCity; },
  get onboarding_timezone_time_prompt() { return COPY.en.timezoneTimePrompt; },
  get onboarding_period_prompt() { return COPY.en.periodPrompt; },
  get onboarding_approx_prompt() { return COPY.en.approxPrompt; },
  get onboarding_future_date_error() { return COPY.en.futureDateError; },
  get onboarding_cycle_length_prompt() { return COPY.en.cycleLengthPrompt; },
  get onboarding_cycle_length_other_prompt() { return COPY.en.cycleLengthOtherPrompt; },
  get onboarding_reminders_prompt() { return COPY.en.remindersPrompt; },
  get onboarding_not_tracking() { return COPY.en.notTracking; },
  get privacy_policy() { return COPY.en.privacyPolicy; },
  get delete_confirm() {
    return (
      `<b>${ce('warning')} Delete all your data?</b>\n\n` +
      'This will permanently and irreversibly erase your account, all period logs, ' +
      'daily symptoms, notes, and preferences.\n\n' +
      'Zero residual data will remain. This action cannot be undone.'
    );
  },
  delete_done: 'All your data has been permanently deleted. Goodbye.',
  delete_cancelled: 'Deletion cancelled.',
  history_empty: `${ce('chart')} No completed cycles recorded yet. Log your periods with /period_start.`,
  get settings_menu() { return COPY.en.settingsMenu; },
  error_generic: `${ce('warning')} Something went wrong. Please try again in a moment.`,
};
