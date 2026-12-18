// tgcloud/lib/nlp.js — Bilingual (en/fa) deterministic natural language parser for quick health logging.
// Runs entirely inside the V8 isolate without external APIs, LLMs, or network.

import { parseISODate, formatISODate, addDays } from './cycle.js';
import {
  escapeHtml,
  normalizeDigits,
  formatFlowLabel,
  formatMoodLabel,
  formatPainLabel,
  formatMucusLabel,
  formatSexLabel,
  formatSymptomList,
} from './i18n.js';

const SYMPTOM_PATTERNS = [
  { id: 'cramps', regex: /(?:\b(?:cramp|cramps|cramping)\b|دل\s*درد|دل‌درد|کرامپ|گرفتگی\s*شکم)/i },
  { id: 'headache', regex: /(?:\b(?:headache|headaches|migraine|migraines)\b|سردرد|سر\s*درد|میگرن)/i },
  { id: 'bloating', regex: /(?:\b(?:bloat|bloated|bloating)\b|نفخ|ورم\s*شکم)/i },
  { id: 'fatigue', regex: /(?:\b(?:fatigue|fatigued|exhausted|exhaustion|low energy|tired)\b|خستگی|بی‌حالی|بی\s*حالی|خسته)/i },
  { id: 'tired', regex: /(?:\b(?:tired|sleepy|worn out|exhausted)\b|خسته|خواب‌آلود)/i },
  { id: 'backache', regex: /(?:\b(?:backache|back pain|lower back pain)\b|کمردرد|کمر\s*درد)/i },
  { id: 'acne', regex: /(?:\b(?:acne|breakout|pimples)\b|جوش|آکنه)/i },
  { id: 'tender_breasts', regex: /(?:\b(?:tender breasts|breast tenderness|sore breasts)\b|حساسیت\s*سینه|درد\s*سینه)/i },
  { id: 'nausea', regex: /(?:\b(?:nausea|nauseous|queasy)\b|تهوع|حالت\s*تهوع)/i },
  { id: 'insomnia', regex: /(?:\b(?:insomnia|trouble sleeping|sleepless)\b|بی‌خوابی|بی\s*خوابی|بدخوابی)/i },
  { id: 'good', regex: /(?:\b(?:feeling good|feel good)\b|حالم\s*خوبه|سرحالم)/i },
  { id: 'emotional', regex: /(?:\b(?:emotional|tearful|sensitive)\b|احساسی|حساس)/i },
  { id: 'cravings', regex: /(?:\b(?:craving|cravings)\b|هوس\s*غذایی|ویار)/i },
  { id: 'light_bleeding', regex: /(?:\b(?:light bleeding)\b|خونریزی\s*خفیف|خونریزی\s*کم)/i },
  { id: 'high_libido', regex: /(?:\b(?:high libido|high sex drive)\b|میل\s*بالا)/i },
  { id: 'brain_fog', regex: /(?:\b(?:brain fog|foggy)\b|مه‌ذهنی|مه\s*ذهنی|گیجی)/i },
  { id: 'energetic', regex: /(?:\b(?:energetic|full of energy)\b|پرانرژی|پر\s*انرژی)/i },
  { id: 'hot_flashes', regex: /(?:\b(?:hot flash|hot flashes)\b|گرگرفتگی)/i },
  { id: 'night_sweats', regex: /(?:\b(?:night sweat|night sweats)\b|تعریق\s*شبانه)/i },
  { id: 'diarrhea', regex: /(?:\b(?:diarrhea)\b|اسهال)/i },
  { id: 'constipation', regex: /(?:\b(?:constipated|constipation)\b|یبوست)/i },
];

const MOOD_PATTERNS = [
  { id: 'happy', regex: /(?:\b(?:happy|joyful|cheerful|great|feeling good)\b|خوشحال|شاد|سرحال|خوبم)/i },
  { id: 'calm', regex: /(?:\b(?:calm|peaceful|relaxed|centered)\b|آرام|آروم|راحت)/i },
  { id: 'sad', regex: /(?:\b(?:sad|down|depressed|gloomy|crying)\b|غمگین|ناراحت|دلگیر|افسرده)/i },
  { id: 'anxious', regex: /(?:\b(?:anxious|anxiety|nervous|stressed|panicky)\b|مضطرب|استرس|نگران|اضطراب)/i },
  { id: 'irritable', regex: /(?:\b(?:irritable|annoyed|cranky|angry|frustrated)\b|عصبی|تحریک‌پذیر|کلافه|زودرنج)/i },
  { id: 'mood_swings', regex: /(?:\b(?:mood swings?|emotional rollercoaster)\b|نوسان\s*خلق|نوسانات\s*خلقی)/i },
  { id: 'tired', regex: /(?:\b(?:tired|sleepy|drowsy)\b|خواب‌آلود|خواب\s*آلود)/i },
];

export function extractDate(text, todayStr) {
  const normalized = normalizeDigits(text);
  const lower = normalized.toLowerCase();
  const today = parseISODate(todayStr);

  if (/\byesterday\b/i.test(lower) || /(?:دیروز)/.test(normalized)) {
    return formatISODate(addDays(today, -1));
  }
  if (/\btoday\b/i.test(lower) || /(?:امروز)/.test(normalized)) {
    return todayStr;
  }

  const daysAgoMatch = lower.match(/\b(\d+)\s+days?\s+ago\b/i) || normalized.match(/(\d+)\s*روز\s*(?:پیش|قبل)/);
  if (daysAgoMatch) {
    const days = parseInt(daysAgoMatch[1], 10);
    if (!isNaN(days) && days >= 0 && days <= 60) {
      return formatISODate(addDays(today, -days));
    }
  }

  const dayNames = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];
  const dayMatch = lower.match(/\b(?:on|last)\s+(sunday|monday|tuesday|wednesday|thursday|friday|saturday)\b/i);
  if (dayMatch) {
    const targetDayIndex = dayNames.indexOf(dayMatch[1].toLowerCase());
    const currentDayIndex = today.getUTCDay();
    let diff = currentDayIndex - targetDayIndex;
    if (diff <= 0) diff += 7;
    return formatISODate(addDays(today, -diff));
  }

  const isoMatch = normalized.match(/\b(20\d{2}-\d{2}-\d{2})\b/);
  if (isoMatch) {
    const parsed = parseISODate(isoMatch[1]);
    if (parsed) return formatISODate(parsed);
  }

  const monthMap = {
    jan: 0, january: 0,
    feb: 1, february: 1,
    mar: 2, march: 2,
    apr: 3, april: 3,
    may: 4,
    jun: 5, june: 5,
    jul: 6, july: 6,
    aug: 7, august: 7,
    sep: 8, september: 8,
    oct: 9, october: 9,
    nov: 10, november: 10,
    dec: 11, december: 11,
  };

  const monthRegex = /\b(?:(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:tember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\s+(\d{1,2})|(\d{1,2})\s+(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:tember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?))\b/i;
  const mMatch = lower.match(monthRegex);
  if (mMatch) {
    const mStr = (mMatch[1] || mMatch[4]).toLowerCase();
    const dNum = parseInt(mMatch[2] || mMatch[3], 10);
    const mIdx = monthMap[mStr];
    if (mIdx !== undefined && dNum >= 1 && dNum <= 31) {
      const year = today.getUTCFullYear();
      const candidate = new Date(Date.UTC(year, mIdx, dNum));
      if (candidate.getTime() > today.getTime()) {
        return formatISODate(new Date(Date.UTC(year - 1, mIdx, dNum)));
      }
      return formatISODate(candidate);
    }
  }

  return todayStr;
}

export function parseQuickCapture(text, todayStr, lang = 'fa') {
  if (!text || typeof text !== 'string') {
    return { isMatch: false };
  }

  const raw = text.trim();
  const normalized = normalizeDigits(raw);
  const lower = normalized.toLowerCase();
  const isFa = lang === 'fa';

  const extractedDate = extractDate(normalized, todayStr);
  let periodAction = null;
  let flow = null;
  let painLevel = null;
  let cervicalMucus = null;
  let sexActivity = null;
  const symptoms = [];
  let mood = null;
  let note = null;

  if (
    /\b(?:period\s+started|started\s+period|period\s+began|began\s+period|got\s+my\s+period|period\s+came|started\s+bleeding|start\s+period)\b/i.test(lower) ||
    /(?:شروع\s*پریود|پریود\s*شدم|پریودم\s*شروع\s*شد|عادت\s*ماهانه\s*شروع)/.test(normalized)
  ) {
    periodAction = 'start';
  } else if (
    /\b(?:period\s+ended|ended\s+period|period\s+stopped|stopped\s+bleeding|period\s+finished|finished\s+period|period\s+over|end\s+period)\b/i.test(lower) ||
    /(?:پایان\s*پریود|پریودم\s*(?:تموم|تمام)\s*شد|خونریزی\s*قطع\s*شد|پریود\s*تمام)/.test(normalized)
  ) {
    periodAction = 'end';
  }

  if (/\b(?:heavy\s+flow|heavy\s+bleeding|flow[:\s]+heavy|heavy)\b/i.test(lower) || /(?:خونریزی\s*شدید|پریود\s*شدید|خونریزی\s*زیاد)/.test(normalized)) {
    flow = 'heavy';
  } else if (/\b(?:medium\s+flow|moderate\s+flow|flow[:\s]+medium|flow[:\s]+moderate|medium)\b/i.test(lower) || /(?:خونریزی\s*متوسط|خونریزی\s*معمولی)/.test(normalized)) {
    flow = 'medium';
  } else if (/\b(?:light\s+flow|flow[:\s]+light|light\s+bleeding|light)\b/i.test(lower) || /(?:خونریزی\s*کم|خونریزی\s*خفیف)/.test(normalized)) {
    flow = 'light';
  } else if (/\b(?:spotting|spotted|just\s+spotting)\b/i.test(lower) || /(?:لکه‌بینی|لکه\s*بینی)/.test(normalized)) {
    flow = 'spotting';
  }

  const painNumMatch =
    lower.match(/(?:pain|cramps?|ache)\s*(?:level|is|:)?\s*([0-5])\s*(?:\/\s*5|out of 5)?/i) ||
    lower.match(/\b([0-5])\s*\/\s*5\s*(?:pain|cramps?)?/i) ||
    normalized.match(/(?:درد|دل\s*درد|دل‌درد)\s*(?:[:：]|سطح|شدت)?\s*([0-5])(?:\s*\/\s*5|\s*از\s*5)?/);
  if (painNumMatch) {
    painLevel = parseInt(painNumMatch[1], 10);
  } else {
    if (/\b(?:no\s+pain|no\s+cramps|pain\s+free|pain\s*:\s*0)\b/i.test(lower) || /(?:بدون\s*درد)/.test(normalized)) {
      painLevel = 0;
    } else if (/\b(?:mild\s+pain|mild\s+cramps|slight\s+cramps|little\s+pain)\b/i.test(lower) || /(?:درد\s*خفیف|درد\s*کم)/.test(normalized)) {
      painLevel = 1;
    } else if (/\b(?:moderate\s+pain|moderate\s+cramps|medium\s+cramps)\b/i.test(lower) || /(?:درد\s*متوسط)/.test(normalized)) {
      painLevel = 2;
    } else if (/\b(?:severe\s+pain|severe\s+cramps|bad\s+cramps|bad\s+pain)\b/i.test(lower) || /(?:درد\s*شدید|درد\s*زیاد)/.test(normalized)) {
      painLevel = 3;
    } else if (/\b(?:very\s+severe\s+pain|very\s+severe\s+cramps|intense\s+pain)\b/i.test(lower) || /(?:درد\s*خیلی\s*شدید)/.test(normalized)) {
      painLevel = 4;
    } else if (/\b(?:debilitating\s+pain|unbearable\s+cramps|worst\s+pain|excruciating)\b/i.test(lower) || /(?:درد\s*طاقت‌فرسا|درد\s*غیرقابل\s*تحمل)/.test(normalized)) {
      painLevel = 5;
    }
  }

  if (/\b(?:egg\s*white|egg-white|raw\s+egg)\b/i.test(lower) || /(?:سفیده\s*تخم‌مرغ|سفیده\s*تخم\s*مرغ)/.test(normalized)) {
    cervicalMucus = 'egg_white';
  } else if (/\b(?:watery|watery\s+fluid|watery\s+mucus)\b/i.test(lower) || /(?:ترشح(?:ات)?\s*آبکی)/.test(normalized)) {
    cervicalMucus = 'watery';
  } else if (/\b(?:creamy|creamy\s+fluid|creamy\s+mucus|lotion)\b/i.test(lower) || /(?:ترشح(?:ات)?\s*کرمی)/.test(normalized)) {
    cervicalMucus = 'creamy';
  } else if (/\b(?:sticky|sticky\s+mucus|gluey)\b/i.test(lower) || /(?:ترشح(?:ات)?\s*چسبناک)/.test(normalized)) {
    cervicalMucus = 'sticky';
  } else if (/\b(?:dry|no\s+fluid|dry\s+sensation)\b/i.test(lower) || /(?:ترشح(?:ات)?\s*خشک|خشکی)/.test(normalized)) {
    cervicalMucus = 'dry';
  }

  if (/\b(?:unprotected\s+sex|unprotected)\b/i.test(lower) || /(?:رابطه\s*محافظت‌نشده|رابطه\s*محافظت\s*نشده|رابطه\s*بدون\s*محافظت)/.test(normalized)) {
    sexActivity = 'unprotected';
  } else if (/\b(?:protected\s+sex|used\s+condom|condom|protected)\b/i.test(lower) || /(?:رابطه\s*محافظت‌شده|رابطه\s*محافظت\s*شده|کاندوم)/.test(normalized)) {
    sexActivity = 'protected';
  } else if (/\b(?:had\s+sex|intercourse|made\s+love)\b/i.test(lower)) {
    sexActivity = 'protected';
  } else if (/\b(?:no\s+sex|abstinent|celibate)\b/i.test(lower)) {
    sexActivity = 'none';
  }

  for (const item of SYMPTOM_PATTERNS) {
    if (item.regex.test(lower) && !symptoms.includes(item.id)) {
      symptoms.push(item.id);
    }
  }

  for (const item of MOOD_PATTERNS) {
    if (item.regex.test(lower)) {
      mood = item.id;
      break;
    }
  }

  const noteMatch = raw.match(/(?:\bnote|یادداشت)\s*[:：]\s*(.+)$/i);
  if (noteMatch) {
    note = noteMatch[1].trim();
  }

  const isMatch = Boolean(
    periodAction ||
      flow ||
      painLevel !== null ||
      cervicalMucus ||
      sexActivity ||
      symptoms.length > 0 ||
      mood ||
      note
  );

  if (!isMatch) {
    return { isMatch: false };
  }

  const summaryParts = [];
  if (periodAction === 'start') {
    summaryParts.push(isFa ? '🩸 <b>شروع پریود:</b> بله' : '🩸 <b>Period Start:</b> Yes');
  }
  if (periodAction === 'end') {
    summaryParts.push(isFa ? '🛑 <b>پایان پریود:</b> بله' : '🛑 <b>Period End:</b> Yes');
  }
  if (flow) {
    summaryParts.push(
      isFa
        ? `• <b>خونریزی:</b> ${escapeHtml(formatFlowLabel(flow, 'fa'))}`
        : `• <b>Flow:</b> ${escapeHtml(flow)}`,
    );
  }
  if (painLevel !== null) {
    summaryParts.push(
      isFa
        ? `• <b>شدت درد:</b> ${formatPainLabel(painLevel, 'fa')}`
        : `• <b>Pain:</b> ${formatPainLabel(painLevel, 'en')}`,
    );
  }
  if (cervicalMucus) {
    summaryParts.push(
      isFa
        ? `• <b>ترشحات:</b> ${formatMucusLabel(cervicalMucus, 'fa')}`
        : `• <b>Cervical Fluid:</b> ${formatMucusLabel(cervicalMucus, 'en')}`,
    );
  }
  if (sexActivity) {
    summaryParts.push(
      isFa
        ? `• <b>رابطه جنسی:</b> ${formatSexLabel(sexActivity, 'fa')}`
        : `• <b>Sexual Activity:</b> ${formatSexLabel(sexActivity, 'en')}`,
    );
  }
  if (symptoms.length > 0) {
    summaryParts.push(
      isFa
        ? `• <b>علائم:</b> ${escapeHtml(formatSymptomList(symptoms, 'fa'))}`
        : `• <b>Symptoms:</b> ${escapeHtml(symptoms.join(', '))}`,
    );
  }
  if (mood) {
    summaryParts.push(
      isFa
        ? `• <b>حال‌وهوا:</b> ${escapeHtml(formatMoodLabel(mood, 'fa'))}`
        : `• <b>Mood:</b> ${escapeHtml(mood)}`,
    );
  }
  if (note) {
    summaryParts.push(
      isFa
        ? `• <b>یادداشت:</b> <i>"${escapeHtml(note)}"</i>`
        : `• <b>Note:</b> <i>"${escapeHtml(note)}"</i>`,
    );
  }

  const dailyLog = {};
  if (flow !== null) dailyLog.flow = flow;
  if (painLevel !== null) dailyLog.painLevel = painLevel;
  if (cervicalMucus !== null) dailyLog.cervicalMucus = cervicalMucus;
  if (sexActivity !== null) dailyLog.sexActivity = sexActivity;
  if (symptoms.length > 0) dailyLog.symptoms = symptoms;
  if (mood !== null) dailyLog.mood = mood;
  if (note !== null) dailyLog.note = note;

  return {
    isMatch: true,
    rawText: raw,
    date: extractedDate,
    periodAction,
    dailyLog,
    summaryLines: summaryParts,
  };
}
