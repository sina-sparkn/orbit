// tgcloud/lib/nlp.js — Pure deterministic natural language parser for quick health logging.
// Runs entirely inside the V8 isolate without external APIs, LLMs, or network.

import { parseISODate, formatISODate, addDays, formatDisplayDate } from './cycle.js';
import { PAIN_LEVEL_LABELS, MUCUS_LABELS, SEX_LABELS } from './i18n.js';

const SYMPTOM_PATTERNS = [
  { id: 'cramps', regex: /\b(?:cramp|cramps|cramping)\b/i },
  { id: 'headache', regex: /\b(?:headache|headaches|migraine|migraines)\b/i },
  { id: 'bloating', regex: /\b(?:bloat|bloated|bloating)\b/i },
  { id: 'fatigue', regex: /\b(?:fatigue|fatigued|exhausted|exhaustion|low energy|tired)\b/i },
  { id: 'backache', regex: /\b(?:backache|back pain|lower back pain)\b/i },
  { id: 'acne', regex: /\b(?:acne|breakout|pimples)\b/i },
  { id: 'tender_breasts', regex: /\b(?:tender breasts|breast tenderness|sore breasts)\b/i },
  { id: 'nausea', regex: /\b(?:nausea|nauseous|queasy)\b/i },
  { id: 'insomnia', regex: /\b(?:insomnia|trouble sleeping|sleepless)\b/i },
  { id: 'hot_flashes', regex: /\b(?:hot flash|hot flashes)\b/i },
  { id: 'night_sweats', regex: /\b(?:night sweat|night sweats)\b/i },
  { id: 'diarrhea', regex: /\b(?:diarrhea)\b/i },
  { id: 'constipation', regex: /\b(?:constipated|constipation)\b/i },
];

const MOOD_PATTERNS = [
  { id: 'happy', regex: /\b(?:happy|joyful|cheerful|great|feeling good)\b/i },
  { id: 'calm', regex: /\b(?:calm|peaceful|relaxed|centered)\b/i },
  { id: 'sad', regex: /\b(?:sad|down|depressed|gloomy|crying)\b/i },
  { id: 'anxious', regex: /\b(?:anxious|anxiety|nervous|stressed|panicky)\b/i },
  { id: 'irritable', regex: /\b(?:irritable|annoyed|cranky|angry|frustrated)\b/i },
  { id: 'mood_swings', regex: /\b(?:mood swings?|emotional rollercoaster)\b/i },
  { id: 'tired', regex: /\b(?:tired|sleepy|drowsy)\b/i },
];

/**
 * Extracts reference date from message text relative to user's today date.
 * Returns ISO date string (YYYY-MM-DD).
 */
export function extractDate(text, todayStr) {
  const lower = text.toLowerCase();
  const today = parseISODate(todayStr);

  if (/\byesterday\b/i.test(lower)) {
    return formatISODate(addDays(today, -1));
  }
  if (/\btoday\b/i.test(lower)) {
    return todayStr;
  }

  // "2 days ago", "3 days ago"
  const daysAgoMatch = lower.match(/\b(\d+)\s+days?\s+ago\b/i);
  if (daysAgoMatch) {
    const days = parseInt(daysAgoMatch[1], 10);
    if (!isNaN(days) && days >= 0 && days <= 60) {
      return formatISODate(addDays(today, -days));
    }
  }

  // "on Monday", "last Friday"
  const dayNames = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];
  const dayMatch = lower.match(/\b(?:on|last)\s+(sunday|monday|tuesday|wednesday|thursday|friday|saturday)\b/i);
  if (dayMatch) {
    const targetDayIndex = dayNames.indexOf(dayMatch[1].toLowerCase());
    const currentDayIndex = today.getUTCDay();
    let diff = currentDayIndex - targetDayIndex;
    if (diff <= 0) diff += 7; // Go back to the most recent past occurrence
    return formatISODate(addDays(today, -diff));
  }

  // Explicit ISO date (2026-11-15)
  const isoMatch = text.match(/\b(20\d{2}-\d{2}-\d{2})\b/);
  if (isoMatch) {
    const parsed = parseISODate(isoMatch[1]);
    if (parsed) return formatISODate(parsed);
  }

  // Month day (e.g. "Nov 14", "14 Nov", "November 14")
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
      // If date is in future, assume previous year
      if (candidate.getTime() > today.getTime()) {
        return formatISODate(new Date(Date.UTC(year - 1, mIdx, dNum)));
      }
      return formatISODate(candidate);
    }
  }

  return todayStr;
}

/**
 * Parses freeform natural language text for menstrual cycle & symptom logs.
 * Pure function: deterministic, regex-based, zero side effects.
 *
 * @param {string} text - Message text from user
 * @param {string} todayStr - User's local today date (YYYY-MM-DD)
 * @returns {Object} Parse result
 */
export function parseQuickCapture(text, todayStr) {
  if (!text || typeof text !== 'string') {
    return { isMatch: false };
  }

  const raw = text.trim();
  const lower = raw.toLowerCase();

  const extractedDate = extractDate(raw, todayStr);
  let periodAction = null;
  let flow = null;
  let painLevel = null;
  let cervicalMucus = null;
  let sexActivity = null;
  const symptoms = [];
  let mood = null;
  let note = null;

  // 1. Period start / end action
  if (
    /\b(?:period\s+started|started\s+period|period\s+began|began\s+period|got\s+my\s+period|period\s+came|started\s+bleeding|start\s+period)\b/i.test(
      lower
    )
  ) {
    periodAction = 'start';
  } else if (
    /\b(?:period\s+ended|ended\s+period|period\s+stopped|stopped\s+bleeding|period\s+finished|finished\s+period|period\s+over|end\s+period)\b/i.test(
      lower
    )
  ) {
    periodAction = 'end';
  }

  // 2. Flow level
  if (/\b(?:heavy\s+flow|heavy\s+bleeding|flow[:\s]+heavy|heavy)\b/i.test(lower)) {
    flow = 'heavy';
  } else if (/\b(?:medium\s+flow|moderate\s+flow|flow[:\s]+medium|flow[:\s]+moderate|medium)\b/i.test(lower)) {
    flow = 'medium';
  } else if (/\b(?:light\s+flow|flow[:\s]+light|light\s+bleeding|light)\b/i.test(lower)) {
    flow = 'light';
  } else if (/\b(?:spotting|spotted|just\s+spotting)\b/i.test(lower)) {
    flow = 'spotting';
  }

  // 3. Pain level (0 to 5)
  // Numeric matches: "pain: 3", "pain 3/5", "cramps 4/5", "level 2/5"
  const painNumMatch = lower.match(/(?:pain|cramps?|ache)\s*(?:level|is|:)?\s*([0-5])\s*(?:\/\s*5|out of 5)?/i) ||
    lower.match(/\b([0-5])\s*\/\s*5\s*(?:pain|cramps?)?/i);
  if (painNumMatch) {
    painLevel = parseInt(painNumMatch[1], 10);
  } else {
    // Descriptor matches
    if (/\b(?:no\s+pain|no\s+cramps|pain\s+free|pain\s*:\s*0)\b/i.test(lower)) {
      painLevel = 0;
    } else if (/\b(?:mild\s+pain|mild\s+cramps|slight\s+cramps|little\s+pain)\b/i.test(lower)) {
      painLevel = 1;
    } else if (/\b(?:moderate\s+pain|moderate\s+cramps|medium\s+cramps)\b/i.test(lower)) {
      painLevel = 2;
    } else if (/\b(?:severe\s+pain|severe\s+cramps|bad\s+cramps|bad\s+pain)\b/i.test(lower)) {
      painLevel = 3;
    } else if (/\b(?:very\s+severe\s+pain|very\s+severe\s+cramps|intense\s+pain)\b/i.test(lower)) {
      painLevel = 4;
    } else if (/\b(?:debilitating\s+pain|unbearable\s+cramps|worst\s+pain|excruciating)\b/i.test(lower)) {
      painLevel = 5;
    }
  }

  // 4. Cervical Fluid / Mucus
  if (/\b(?:egg\s*white|egg-white|raw\s+egg)\b/i.test(lower)) {
    cervicalMucus = 'egg_white';
  } else if (/\b(?:watery|watery\s+fluid|watery\s+mucus)\b/i.test(lower)) {
    cervicalMucus = 'watery';
  } else if (/\b(?:creamy|creamy\s+fluid|creamy\s+mucus|lotion)\b/i.test(lower)) {
    cervicalMucus = 'creamy';
  } else if (/\b(?:sticky|sticky\s+mucus|gluey)\b/i.test(lower)) {
    cervicalMucus = 'sticky';
  } else if (/\b(?:dry|no\s+fluid|dry\s+sensation)\b/i.test(lower)) {
    cervicalMucus = 'dry';
  }

  // 5. Sexual Activity
  if (/\b(?:unprotected\s+sex|unprotected)\b/i.test(lower)) {
    sexActivity = 'unprotected';
  } else if (/\b(?:protected\s+sex|used\s+condom|condom|protected)\b/i.test(lower)) {
    sexActivity = 'protected';
  } else if (/\b(?:had\s+sex|intercourse|made\s+love)\b/i.test(lower)) {
    sexActivity = 'protected'; // default to protected if unspecified
  } else if (/\b(?:no\s+sex|abstinent|celibate)\b/i.test(lower)) {
    sexActivity = 'none';
  }

  // 6. Symptoms
  for (const item of SYMPTOM_PATTERNS) {
    if (item.regex.test(lower) && !symptoms.includes(item.id)) {
      symptoms.push(item.id);
    }
  }

  // 7. Mood
  for (const item of MOOD_PATTERNS) {
    if (item.regex.test(lower)) {
      mood = item.id;
      break;
    }
  }

  // 8. Explicit note extraction: "note: feeling fatigued after gym"
  const noteMatch = raw.match(/\bnote\s*:\s*(.+)$/i);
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

  // Build a concise human summary of extracted entries
  const summaryParts = [];
  if (periodAction === 'start') summaryParts.push('🩸 <b>Period Start:</b> Yes');
  if (periodAction === 'end') summaryParts.push('🛑 <b>Period End:</b> Yes');
  if (flow) summaryParts.push(`• <b>Flow:</b> ${flow}`);
  if (painLevel !== null) summaryParts.push(`• <b>Pain:</b> ${PAIN_LEVEL_LABELS[painLevel] || `${painLevel}/5`}`);
  if (cervicalMucus) summaryParts.push(`• <b>Cervical Fluid:</b> ${MUCUS_LABELS[cervicalMucus] || cervicalMucus}`);
  if (sexActivity) summaryParts.push(`• <b>Sexual Activity:</b> ${SEX_LABELS[sexActivity] || sexActivity}`);
  if (symptoms.length > 0) summaryParts.push(`• <b>Symptoms:</b> ${symptoms.join(', ')}`);
  if (mood) summaryParts.push(`• <b>Mood:</b> ${mood}`);
  if (note) summaryParts.push(`• <b>Note:</b> <i>"${note}"</i>`);

  return {
    isMatch: true,
    rawText: raw,
    date: extractedDate,
    periodAction,
    dailyLog: {
      flow,
      painLevel,
      cervicalMucus,
      sexActivity,
      symptoms,
      mood,
      note,
    },
    summaryLines: summaryParts,
  };
}
