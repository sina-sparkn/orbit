// tgcloud/lib/services.js — Database queries, validation, FSM helpers, encryption, migration, and durable erasure.

import { db } from 'sdk';
import { eq, and } from 'sdk/db';
import {
  users,
  periods,
  dailyLogs,
  processedUpdates,
  partnerShares,
  pendingRelayCancellations,
} from '../schema.js';
import { parseISODate, formatISODate, diffDays, predictCycle, detectSuspiciousGaps } from './cycle.js';
import { parseStrictISODate } from './drip_cycle.js';
import {
  hasEncryptionKey,
  getEncryptionStatus,
  isEncryptedValue,
  computeBlindToken,
  encryptField,
  decryptField,
  encryptJson,
  decryptJson,
  encryptInt,
  decryptInt,
} from './crypto.js';
import { DomainError, ERROR_CODES } from './errors.js';
import { cancelSchedule, syncSchedule } from './relay.js';
import { getDefaultRemindTime } from './reminders.js';

const VALID_FLOWS = new Set(['spotting', 'light', 'medium', 'heavy']);
export const VALID_TEMP_DISTURBANCES = new Set(['none', 'illness', 'alcohol', 'poor_sleep', 'late_time']);
export const VALID_LH_RESULTS = new Set(['positive', 'negative']);
const MAX_NOTE_LENGTH = 500;
const MAX_PENDING_CANCEL_ATTEMPTS = 25;

const DIGIT_MAP = {
  '۰': '0', '۱': '1', '۲': '2', '۳': '3', '۴': '4',
  '۵': '5', '۶': '6', '۷': '7', '۸': '8', '۹': '9',
  '٠': '0', '١': '1', '٢': '2', '٣': '3', '٤': '4',
  '٥': '5', '٦': '6', '٧': '7', '٨': '8', '٩': '9',
};

/**
 * Normalizes BBT temperature input (°C or °F, ASCII or Persian/Arabic digits) to °C rounded to 0.01.
 * Sensiplan shift thresholds require Celsius. Returns null when input is null/empty.
 */
export function normalizeBbtToCelsius(rawInput) {
  if (rawInput === null || rawInput === undefined || rawInput === '') return null;
  let numVal;
  let explicitFahrenheit = false;
  let explicitCelsius = false;

  if (typeof rawInput === 'number') {
    numVal = rawInput;
  } else {
    let s = String(rawInput).trim().replace(/[۰-۹٠-٩]/g, (ch) => DIGIT_MAP[ch] || ch);
    s = s.replace(/[٫,]/g, '.').toUpperCase();
    explicitFahrenheit = /°?\s*F$/.test(s);
    explicitCelsius = /°?\s*C$/.test(s);
    s = s.replace(/°?\s*[CF]$/, '').trim();
    if (!/^-?\d+(\.\d+)?$/.test(s)) {
      throw new DomainError(ERROR_CODES.INVALID_INPUT, 'BBT must be a valid temperature number in °C or °F.');
    }
    numVal = Number(s);
  }

  if (!Number.isFinite(numVal)) {
    throw new DomainError(ERROR_CODES.INVALID_INPUT, 'BBT must be a valid temperature number.');
  }

  let celsius = numVal;
  if (explicitFahrenheit || (!explicitCelsius && numVal >= 85 && numVal <= 112)) {
    celsius = (numVal - 32) * (5 / 9);
  }

  const rounded = Math.round(celsius * 100) / 100;
  if (rounded < 34.0 || rounded > 42.0) {
    throw new DomainError(ERROR_CODES.INVALID_INPUT, 'BBT must be between 34.0°C and 42.0°C (93.2°F–107.6°F).');
  }
  return rounded;
}

function assertValidISODate(dateStr, label = 'Date') {
  if (!parseStrictISODate(dateStr)) {
    throw new DomainError(ERROR_CODES.INVALID_INPUT, `${label} must be a valid YYYY-MM-DD date.`);
  }
}

export function assertConsent(user) {
  if (!user || !user.consentAt) {
    throw new DomainError(
      ERROR_CODES.UNCONSENTED_ACCESS,
      'Explicit consent is required before saving or exporting health data.',
    );
  }
}

export function getUserToday(user) {
  try {
    const tz = user?.tz || 'UTC';
    const formatter = new Intl.DateTimeFormat('en-CA', {
      timeZone: tz,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    });
    return formatter.format(new Date());
  } catch {
    return new Date().toISOString().slice(0, 10);
  }
}

function parseDecryptedBool(val) {
  return val === true || val === 1 || val === '1' || val === 'true';
}

export function normalizePredErrorDiffs(raw) {
  if (raw == null || raw === '') return [];
  let arr = raw;
  if (typeof raw === 'string') {
    try {
      arr = JSON.parse(raw);
    } catch {
      return [];
    }
  }
  if (!Array.isArray(arr)) return [];
  return arr
    .map((v) => Number(v))
    .filter((n) => Number.isFinite(n) && n >= 0 && n <= 90)
    .map((n) => Math.round(n))
    .slice(-6);
}

async function decodeUserRow(row) {
  if (!row) return row;
  const normalizedDiffs = normalizePredErrorDiffs(row.predErrorDiffs);
  if (!(await hasEncryptionKey())) {
    return {
      ...row,
      predErrorDiffs: normalizedDiffs,
      isBreastfeeding: parseDecryptedBool(row.isBreastfeeding),
      pcosDiagnosed: parseDecryptedBool(row.pcosDiagnosed),
    };
  }
  const aad = `users:${row.id}`;
  return {
    ...row,
    predErrorDiffs: normalizedDiffs,
    contraceptionType: await decryptField(row.contraceptionType, null, aad),
    pregnancyDueDate: await decryptField(row.pregnancyDueDate, null, aad),
    postpartumDate: await decryptField(row.postpartumDate, null, aad),
    isBreastfeeding: parseDecryptedBool(await decryptField(row.isBreastfeeding, null, aad)),
    pcosDiagnosed: parseDecryptedBool(await decryptField(row.pcosDiagnosed, null, aad)),
  };
}

async function encodeUserPrefsPatch(userId, patch) {
  const out = { ...patch };
  const serializeBool = (val) => (val ? 'true' : 'false');
  if (!(await hasEncryptionKey())) {
    if (out.isBreastfeeding !== undefined) out.isBreastfeeding = serializeBool(out.isBreastfeeding);
    if (out.pcosDiagnosed !== undefined) out.pcosDiagnosed = serializeBool(out.pcosDiagnosed);
    return out;
  }
  const aad = `users:${userId}`;
  if (out.contraceptionType !== undefined && out.contraceptionType !== null) {
    out.contraceptionType = await encryptField(out.contraceptionType, null, aad);
  }
  if (out.pregnancyDueDate !== undefined && out.pregnancyDueDate !== null) {
    out.pregnancyDueDate = await encryptField(out.pregnancyDueDate, null, aad);
  }
  if (out.postpartumDate !== undefined && out.postpartumDate !== null) {
    out.postpartumDate = await encryptField(out.postpartumDate, null, aad);
  }
  if (out.isBreastfeeding !== undefined && out.isBreastfeeding !== null) {
    out.isBreastfeeding = await encryptField(serializeBool(out.isBreastfeeding), null, aad);
  }
  if (out.pcosDiagnosed !== undefined && out.pcosDiagnosed !== null) {
    out.pcosDiagnosed = await encryptField(serializeBool(out.pcosDiagnosed), null, aad);
  }
  return out;
}

export async function getOrCreateUser(tgId) {
  let user = await db.select().from(users).where(eq(users.tgId, tgId)).get();
  if (!user) {
    const res = await db.insert(users).values({
      tgId,
      tz: 'UTC',
      lang: 'fa',
      remindTime: getDefaultRemindTime(tgId),
      onboardingStep: 'welcome',
      lutealPhaseLength: null,
      predErrorDiffs: null,
      createdAt: new Date().toISOString(),
    }).returning().run();
    user = res[0];
  } else if (user.isActive === false) {
    await db.update(users).set({ isActive: true }).where(eq(users.id, user.id)).run();
    user.isActive = true;
  }
  return await decodeUserRow(user);
}

export async function markUserInactive(user) {
  if (!user?.id) return;
  try {
    await db.update(users).set({ isActive: false, pushOn: false }).where(eq(users.id, user.id)).run();
    user.isActive = false;
    user.pushOn = false;
  } catch {
    // Non-blocking
  }
  if (user.tgId) {
    await cancelSchedule(user.tgId, { retries: 2 }).catch(() => {});
  }
}

export async function updateOnboardingStep(user, step) {
  await db.update(users).set({ onboardingStep: step }).where(eq(users.id, user.id)).run();
  user.onboardingStep = step;
}

/**
 * Persisted runtime FSM state stored safely in users.onboardingStep without extra DB columns.
 */
export function getFsm(user) {
  const raw = user?.onboardingStep || '';
  if (raw.startsWith('fsm:')) {
    const rest = raw.slice(4);
    const sep = rest.indexOf(':');
    if (sep === -1) return { state: rest, data: {} };
    const state = rest.slice(0, sep);
    try {
      return { state, data: JSON.parse(rest.slice(sep + 1)) || {} };
    } catch {
      return { state, data: {} };
    }
  }
  if (raw.startsWith('awaiting_note:')) {
    return { state: 'awaiting_note', data: { logDate: raw.slice('awaiting_note:'.length) } };
  }
  if (raw === 'awaiting_due_date') {
    return { state: 'awaiting_due_date', data: {} };
  }
  if (raw === 'awaiting_postpartum_date') {
    return { state: 'awaiting_postpartum_date', data: {} };
  }
  if (raw.startsWith('quick:')) {
    try {
      return { state: 'quick', data: JSON.parse(raw.slice(6)) || {} };
    } catch {
      return { state: null, data: {} };
    }
  }
  return { state: null, data: {} };
}

export async function setFsm(user, state, data = {}) {
  const encoded = `fsm:${state}:${JSON.stringify(data || {})}`;
  await updateOnboardingStep(user, encoded);
}

export async function clearFsm(user) {
  const raw = user?.onboardingStep || '';
  if (
    user?.consentAt &&
    (raw.startsWith('fsm:') ||
      raw.startsWith('awaiting_') ||
      raw.startsWith('quick:'))
  ) {
    await updateOnboardingStep(user, 'done');
  }
}

export async function setUserCyclePrefs(user, prefs) {
  const updateObj = {};
  if (prefs.lang !== undefined) updateObj.lang = prefs.lang === 'en' ? 'en' : 'fa';
  if (prefs.typicalCycleLength !== undefined) {
    if (prefs.typicalCycleLength !== null) {
      const len = Number(prefs.typicalCycleLength);
      if (!Number.isFinite(len) || len < 15 || len > 90) {
        throw new DomainError(ERROR_CODES.INVALID_CYCLE_LENGTH, 'Cycle length must be between 15 and 90 days.');
      }
      updateObj.typicalCycleLength = Math.round(len);
    } else {
      updateObj.typicalCycleLength = null;
    }
  }
  if (prefs.isApproximatePeriod !== undefined) updateObj.isApproximatePeriod = Boolean(prefs.isApproximatePeriod);
  if (prefs.isApproximateTz !== undefined) updateObj.isApproximateTz = Boolean(prefs.isApproximateTz);
  if (prefs.predictionsPaused !== undefined) updateObj.predictionsPaused = Boolean(prefs.predictionsPaused);
  if (prefs.remindersOn !== undefined) updateObj.remindersOn = Boolean(prefs.remindersOn);
  if (prefs.pushOn !== undefined) updateObj.pushOn = Boolean(prefs.pushOn);
  if (prefs.discreet !== undefined) updateObj.discreet = Boolean(prefs.discreet);
  if (prefs.fertileMsgsOn !== undefined) updateObj.fertileMsgsOn = Boolean(prefs.fertileMsgsOn);
  if (prefs.isTeen !== undefined) updateObj.isTeen = Boolean(prefs.isTeen);
  if (prefs.isPregnant !== undefined) updateObj.isPregnant = Boolean(prefs.isPregnant);
  if (prefs.isBreastfeeding !== undefined) updateObj.isBreastfeeding = Boolean(prefs.isBreastfeeding);
  if (prefs.pcosDiagnosed !== undefined) updateObj.pcosDiagnosed = Boolean(prefs.pcosDiagnosed);
  if (prefs.mode !== undefined) updateObj.mode = prefs.mode;
  if (prefs.contraceptionType !== undefined) updateObj.contraceptionType = prefs.contraceptionType;
  if (prefs.pregnancyDueDate !== undefined) updateObj.pregnancyDueDate = prefs.pregnancyDueDate;
  if (prefs.postpartumDate !== undefined) updateObj.postpartumDate = prefs.postpartumDate;
  if (prefs.lutealPhaseLength !== undefined) updateObj.lutealPhaseLength = prefs.lutealPhaseLength;
  if (prefs.goals !== undefined) updateObj.goals = prefs.goals;
  if (prefs.trackingCategories !== undefined) updateObj.trackingCategories = prefs.trackingCategories;
  if (prefs.typicalPeriodLength !== undefined) updateObj.typicalPeriodLength = prefs.typicalPeriodLength;
  if (prefs.periodFrequency !== undefined) updateObj.periodFrequency = prefs.periodFrequency;
  if (prefs.remindTime !== undefined) updateObj.remindTime = prefs.remindTime;
  if (prefs.remindDaysBefore !== undefined) updateObj.remindDaysBefore = prefs.remindDaysBefore;
  if (prefs.pushConsentAt !== undefined) updateObj.pushConsentAt = prefs.pushConsentAt;
  if (prefs.pushConsentVersion !== undefined) updateObj.pushConsentVersion = prefs.pushConsentVersion;

  if (Object.keys(updateObj).length > 0) {
    const encodedPatch = await encodeUserPrefsPatch(user.id, updateObj);
    await db.update(users).set(encodedPatch).where(eq(users.id, user.id)).run();
    // Keep plaintext values on the live in-memory user object
    Object.assign(user, updateObj);
  }
}

export async function setUserMode(user, mode, extra = {}) {
  // Pregnancy-avoidance calendar mode is disabled; calendar estimates are not contraception.
  const normalizedMode = mode === 'avoid' ? 'tracking' : mode;
  const prefs = { mode: normalizedMode, ...extra };
  if (normalizedMode === 'pregnancy') {
    prefs.isPregnant = true;
    prefs.predictionsPaused = true;
  } else if (normalizedMode === 'postpartum' || normalizedMode === 'contraception') {
    prefs.isPregnant = false;
    prefs.predictionsPaused = true;
  } else {
    prefs.isPregnant = false;
    prefs.predictionsPaused = false;
  }
  await setUserCyclePrefs(user, prefs);
  return user;
}

export async function grantConsent(user, version = '1.0') {
  const now = new Date().toISOString();
  await db.update(users).set({
    consentAt: now,
    consentVersion: version,
  }).where(eq(users.id, user.id)).run();
  user.consentAt = now;
  user.consentVersion = version;
}

export async function updateTimezone(user, tz, isApproximate = false) {
  await db.update(users).set({
    tz,
    isApproximateTz: Boolean(isApproximate),
  }).where(eq(users.id, user.id)).run();
  user.tz = tz;
  user.isApproximateTz = Boolean(isApproximate);
}

async function encodePeriodFields(userId, fields) {
  if (!(await hasEncryptionKey())) return fields;
  const aad = `periods:${userId}`;
  const out = { ...fields };
  if (out.startDate !== undefined && out.startDate !== null) {
    out.startDateToken = await computeBlindToken(out.startDate, null, `periods_start:${userId}`);
    out.startDate = await encryptField(out.startDate, null, aad);
  }
  if (out.endDate !== undefined && out.endDate !== null) {
    out.endDate = await encryptField(out.endDate, null, aad);
  }
  if (out.note !== undefined && out.note !== null) {
    out.note = await encryptField(out.note, null, aad);
  }
  return out;
}

async function decodePeriodRow(row, userId) {
  if (!row) return row;
  if (!(await hasEncryptionKey())) return row;
  const aad = `periods:${userId}`;
  return {
    ...row,
    startDate: await decryptField(row.startDate, null, aad),
    endDate: await decryptField(row.endDate, null, aad),
    note: await decryptField(row.note, null, aad),
  };
}

async function encodeDailyLogFields(userId, fields) {
  if (!(await hasEncryptionKey())) return fields;
  const aad = `daily_logs:${userId}`;
  const out = { ...fields };
  if (out.logDate !== undefined && out.logDate !== null) {
    out.logDateToken = await computeBlindToken(out.logDate, null, `daily_logs_date:${userId}`);
    out.logDate = await encryptField(out.logDate, null, aad);
  }
  if (out.flow !== undefined && out.flow !== null) out.flow = await encryptField(out.flow, null, aad);
  if (out.symptoms !== undefined) out.symptoms = await encryptJson(out.symptoms, null, aad);
  if (out.mood !== undefined && out.mood !== null) out.mood = await encryptField(out.mood, null, aad);
  if (out.note !== undefined && out.note !== null) out.note = await encryptField(out.note, null, aad);
  if (out.painLevel !== undefined && out.painLevel !== null) out.painLevel = await encryptInt(out.painLevel, null, aad);
  if (out.cervicalMucus !== undefined && out.cervicalMucus !== null) out.cervicalMucus = await encryptField(out.cervicalMucus, null, aad);
  if (out.sexActivity !== undefined && out.sexActivity !== null) out.sexActivity = await encryptField(out.sexActivity, null, aad);
  if (out.energyLevel !== undefined && out.energyLevel !== null) out.energyLevel = await encryptField(out.energyLevel, null, aad);
  if (out.skinCondition !== undefined && out.skinCondition !== null) out.skinCondition = await encryptField(out.skinCondition, null, aad);
  if (out.pmsSymptoms !== undefined) out.pmsSymptoms = await encryptJson(out.pmsSymptoms, null, aad);
  if (out.bbtTemp !== undefined && out.bbtTemp !== null) {
    out.bbtTemp = await encryptField(Number(out.bbtTemp).toFixed(2), null, aad);
  }
  if (out.tempDisturbance !== undefined && out.tempDisturbance !== null) {
    out.tempDisturbance = await encryptField(out.tempDisturbance, null, aad);
  }
  if (out.lhResult !== undefined && out.lhResult !== null) {
    out.lhResult = await encryptField(out.lhResult, null, aad);
  }
  return out;
}

function parseDecryptedTemp(val) {
  if (val === null || val === undefined || val === '') return null;
  const num = Number(val);
  return Number.isFinite(num) ? Math.round(num * 100) / 100 : null;
}

async function decodeDailyLogRow(row, userId) {
  if (!row) return row;
  if (!(await hasEncryptionKey())) {
    return {
      ...row,
      bbtTemp: parseDecryptedTemp(row.bbtTemp),
    };
  }
  const aad = `daily_logs:${userId}`;
  return {
    ...row,
    logDate: await decryptField(row.logDate, null, aad),
    flow: await decryptField(row.flow, null, aad),
    symptoms: await decryptJson(row.symptoms, null, aad),
    mood: await decryptField(row.mood, null, aad),
    note: await decryptField(row.note, null, aad),
    painLevel: await decryptInt(row.painLevel, null, aad),
    cervicalMucus: await decryptField(row.cervicalMucus, null, aad),
    sexActivity: await decryptField(row.sexActivity, null, aad),
    energyLevel: await decryptField(row.energyLevel, null, aad),
    skinCondition: await decryptField(row.skinCondition, null, aad),
    pmsSymptoms: await decryptJson(row.pmsSymptoms, null, aad),
    bbtTemp: parseDecryptedTemp(await decryptField(row.bbtTemp, null, aad)),
    tempDisturbance: await decryptField(row.tempDisturbance, null, aad),
    lhResult: await decryptField(row.lhResult, null, aad),
  };
}

/**
 * Safely migrates legacy plaintext health records for a user to AES-256-GCM ciphertext
 * and verifies decryption roundtrip before persisting each row.
 */
export async function migrateUserHealthRecords(userId) {
  const status = await getEncryptionStatus();
  if (!status.active) {
    return { migrated: false, reason: status.mode, users: 0, periods: 0, dailyLogs: 0 };
  }

  let migratedUsers = 0;
  let migratedPeriods = 0;
  let migratedDailyLogs = 0;

  const userRow = await db.select().from(users).where(eq(users.id, userId)).get();
  if (userRow) {
    const needsUser =
      (userRow.contraceptionType && !isEncryptedValue(userRow.contraceptionType)) ||
      (userRow.pregnancyDueDate && !isEncryptedValue(userRow.pregnancyDueDate)) ||
      (userRow.postpartumDate && !isEncryptedValue(userRow.postpartumDate)) ||
      (userRow.isBreastfeeding !== null && userRow.isBreastfeeding !== undefined && !isEncryptedValue(userRow.isBreastfeeding)) ||
      (userRow.pcosDiagnosed !== null && userRow.pcosDiagnosed !== undefined && !isEncryptedValue(userRow.pcosDiagnosed));
    if (needsUser) {
      const patch = {};
      if (userRow.contraceptionType && !isEncryptedValue(userRow.contraceptionType)) patch.contraceptionType = userRow.contraceptionType;
      if (userRow.pregnancyDueDate && !isEncryptedValue(userRow.pregnancyDueDate)) patch.pregnancyDueDate = userRow.pregnancyDueDate;
      if (userRow.postpartumDate && !isEncryptedValue(userRow.postpartumDate)) patch.postpartumDate = userRow.postpartumDate;
      if (userRow.isBreastfeeding !== null && userRow.isBreastfeeding !== undefined && !isEncryptedValue(userRow.isBreastfeeding)) {
        patch.isBreastfeeding = parseDecryptedBool(userRow.isBreastfeeding);
      }
      if (userRow.pcosDiagnosed !== null && userRow.pcosDiagnosed !== undefined && !isEncryptedValue(userRow.pcosDiagnosed)) {
        patch.pcosDiagnosed = parseDecryptedBool(userRow.pcosDiagnosed);
      }
      const encoded = await encodeUserPrefsPatch(userId, patch);
      const verified = await decodeUserRow({ ...userRow, ...encoded });
      if (verified.pregnancyDueDate !== userRow.pregnancyDueDate || verified.postpartumDate !== userRow.postpartumDate) {
        throw new Error('User encryption roundtrip verification failed');
      }
      await db.update(users).set(encoded).where(eq(users.id, userId)).run();
      migratedUsers++;
    }
  }

  const pRows = await db.select().from(periods).where(eq(periods.userId, userId)).all();
  for (const p of pRows) {
    const needs =
      (p.startDate && !isEncryptedValue(p.startDate)) ||
      (p.endDate && !isEncryptedValue(p.endDate)) ||
      (p.note && !isEncryptedValue(p.note));
    if (!needs) continue;
    const plain = await decodePeriodRow(p, userId);
    const encoded = await encodePeriodFields(userId, {
      startDate: plain.startDate,
      endDate: plain.endDate,
      note: plain.note,
    });
    const verified = await decodePeriodRow({ ...p, ...encoded }, userId);
    if (verified.startDate !== plain.startDate || verified.endDate !== plain.endDate || verified.note !== plain.note) {
      throw new Error('Period encryption roundtrip verification failed');
    }
    await db.update(periods).set(encoded).where(eq(periods.id, p.id)).run();
    migratedPeriods++;
  }

  const lRows = await db.select().from(dailyLogs).where(eq(dailyLogs.userId, userId)).all();
  for (const l of lRows) {
    const needs =
      (l.logDate && !isEncryptedValue(l.logDate)) ||
      (l.flow && !isEncryptedValue(l.flow)) ||
      (l.mood && !isEncryptedValue(l.mood)) ||
      (l.note && !isEncryptedValue(l.note)) ||
      (l.painLevel !== null && l.painLevel !== undefined && !isEncryptedValue(l.painLevel)) ||
      (l.cervicalMucus && !isEncryptedValue(l.cervicalMucus)) ||
      (l.sexActivity && !isEncryptedValue(l.sexActivity)) ||
      (l.energyLevel && !isEncryptedValue(l.energyLevel)) ||
      (l.skinCondition && !isEncryptedValue(l.skinCondition)) ||
      (l.symptoms !== null && l.symptoms !== undefined && !isEncryptedValue(l.symptoms)) ||
      (l.pmsSymptoms !== null && l.pmsSymptoms !== undefined && !isEncryptedValue(l.pmsSymptoms)) ||
      (l.bbtTemp !== null && l.bbtTemp !== undefined && !isEncryptedValue(l.bbtTemp)) ||
      (l.tempDisturbance && !isEncryptedValue(l.tempDisturbance)) ||
      (l.lhResult && !isEncryptedValue(l.lhResult));
    if (!needs) continue;
    const plain = await decodeDailyLogRow(l, userId);
    const encoded = await encodeDailyLogFields(userId, {
      logDate: plain.logDate,
      flow: plain.flow,
      symptoms: plain.symptoms ?? [],
      mood: plain.mood,
      note: plain.note,
      painLevel: plain.painLevel,
      cervicalMucus: plain.cervicalMucus,
      sexActivity: plain.sexActivity,
      energyLevel: plain.energyLevel,
      skinCondition: plain.skinCondition,
      pmsSymptoms: plain.pmsSymptoms ?? [],
      bbtTemp: plain.bbtTemp ?? null,
      tempDisturbance: plain.tempDisturbance ?? null,
      lhResult: plain.lhResult ?? null,
    });
    const verified = await decodeDailyLogRow({ ...l, ...encoded }, userId);
    if (verified.logDate !== plain.logDate || verified.note !== plain.note || verified.flow !== plain.flow) {
      throw new Error('Daily log encryption roundtrip verification failed');
    }
    await db.update(dailyLogs).set(encoded).where(eq(dailyLogs.id, l.id)).run();
    migratedDailyLogs++;
  }

  return {
    migrated: true,
    users: migratedUsers,
    periods: migratedPeriods,
    dailyLogs: migratedDailyLogs,
  };
}

export async function getUserPeriods(userId) {
  const rows = await db.select().from(periods).where(eq(periods.userId, userId)).all();
  const decoded = [];
  for (const r of rows) {
    decoded.push(await decodePeriodRow(r, userId));
  }
  decoded.sort((a, b) => String(a.startDate).localeCompare(String(b.startDate)));
  return decoded;
}

export async function getUserDailyLogs(userId) {
  const rows = await db.select().from(dailyLogs).where(eq(dailyLogs.userId, userId)).all();
  const decoded = [];
  for (const r of rows) {
    decoded.push(await decodeDailyLogRow(r, userId));
  }
  decoded.sort((a, b) => String(a.logDate).localeCompare(String(b.logDate)));
  return decoded;
}

export function getActivePeriodFromList(periodsList = [], todayStr = null) {
  if (!Array.isArray(periodsList) || periodsList.length === 0) return null;
  const sorted = [...periodsList].sort((a, b) => a.startDate.localeCompare(b.startDate));
  const latest = sorted[sorted.length - 1];
  if (!latest || latest.endDate) return null;
  if (todayStr) {
    const startD = parseISODate(latest.startDate);
    const todayD = parseISODate(todayStr);
    if (startD && todayD && diffDays(startD, todayD) > 14) {
      return null;
    }
  }
  return latest;
}

export function predictCycleForUser(periodsList, user, todayInput = null, options = {}) {
  if (!Array.isArray(periodsList) || periodsList.length === 0) return null;
  const todayIso = todayInput ? formatISODate(todayInput) : getUserToday(user);
  return predictCycle(periodsList, {
    today: parseISODate(todayIso),
    isTeen: Boolean(user?.isTeen),
    isPregnant: Boolean(user?.isPregnant),
    mode: user?.mode || 'tracking',
    contraceptionType: user?.contraceptionType ?? null,
    hormonalContraception: options.hormonalContraception,
    postpartum: options.postpartum ?? (user?.mode === 'postpartum'),
    breastfeeding: options.breastfeeding ?? Boolean(user?.isBreastfeeding),
    pcosDiagnosed: options.pcosDiagnosed ?? Boolean(user?.pcosDiagnosed),
    userTypicalLength: user?.typicalCycleLength ?? null,
    isApproximate: Boolean(user?.isApproximatePeriod),
    lutealDays: user?.lutealPhaseLength,
    periodFrequency: user?.periodFrequency ?? null,
    dailyLogs: options.dailyLogs ?? null,
    secondarySymptom: options.secondarySymptom || 'mucus',
  });
}

async function syncUserRelayIfEnabled(userOrId) {
  try {
    const rawUser = typeof userOrId === 'object'
      ? userOrId
      : await db.select().from(users).where(eq(users.id, userOrId)).get();
    const user = await decodeUserRow(rawUser);
    if (user?.pushOn) {
      const [allPeriods, allLogs] = await Promise.all([
        getUserPeriods(user.id),
        getUserDailyLogs(user.id),
      ]);
      const prediction = allPeriods.length > 0
        ? predictCycleForUser(allPeriods, user, null, { dailyLogs: allLogs })
        : null;
      await syncSchedule(user, prediction);
    }
  } catch {
    // Non-blocking relay sync
  }
}

async function syncUserApproxFlag(userId, updatedPeriods = null) {
  try {
    const list = updatedPeriods || (await getUserPeriods(userId));
    const hasOnlyApprox = list.length > 0 && list.every((p) => Boolean(p.isApproximate));
    await db.update(users).set({ isApproximatePeriod: hasOnlyApprox }).where(eq(users.id, userId)).run();
  } catch {
    // Ignore in partial test mocks
  }
}

export async function logPeriodStart(user, startDate, options = {}) {
  if (options.enforceConsent) assertConsent(user);
  assertValidISODate(startDate, 'Period start date');

  const { isApproximate = false } = options;
  const today = getUserToday(user);

  if (startDate > today) {
    throw new DomainError(ERROR_CODES.FUTURE_DATE, 'Period start date cannot be in the future.');
  }

  const existing = await getUserPeriods(user.id);
  for (const p of existing) {
    if (p.startDate === startDate) {
      return { period: p, promptGap: false, gapDays: null, alreadyLogged: true };
    }
    const pEnd = p.endDate || p.startDate;
    if (startDate >= p.startDate && startDate <= pEnd) {
      throw new DomainError(ERROR_CODES.OVERLAPPING_ENTRY, 'Selected date falls inside an existing period.');
    }
  }

  let promptGap = false;
  let gapDays = null;
  const predecessors = existing.filter((p) => p.startDate < startDate);
  if (predecessors.length > 0) {
    const prev = predecessors[predecessors.length - 1];
    const prevEnd = prev.endDate || prev.startDate;
    const diff = diffDays(parseISODate(prevEnd), parseISODate(startDate)) - 1;
    if (diff >= 0 && diff < 3) {
      promptGap = true;
      gapDays = diff;
    }
  }

  const insertFields = await encodePeriodFields(user.id, {
    userId: user.id,
    startDate,
    isApproximate: Boolean(isApproximate),
  });
  let computedErrDiff = null;
  if (
    !isApproximate &&
    !['pregnancy', 'postpartum', 'contraception'].includes(user.mode || 'tracking')
  ) {
    const priorPeriods = existing.filter((p) => p.startDate < startDate);
    if (priorPeriods.length >= 1) {
      try {
        const priorPred = predictCycle(priorPeriods, {
          today: startDate,
          isTeen: Boolean(user.isTeen),
          isPregnant: Boolean(user.isPregnant),
          mode: user.mode || 'tracking',
          contraceptionType: user.contraceptionType ?? null,
          postpartum: user.mode === 'postpartum',
          breastfeeding: Boolean(user.isBreastfeeding),
          pcosDiagnosed: Boolean(user.pcosDiagnosed),
          userTypicalLength: user.typicalCycleLength ?? null,
          isApproximate: Boolean(user.isApproximatePeriod),
          lutealDays: user.lutealPhaseLength ?? null,
          periodFrequency: user.periodFrequency ?? null,
        });
        if (priorPred?.nextPeriodPoint) {
          computedErrDiff = Math.abs(diffDays(priorPred.nextPeriodPoint, parseISODate(startDate)));
        }
      } catch {
        computedErrDiff = null;
      }
    }
  }
  const res = await db.insert(periods).values(insertFields).returning().run();

  const userUpdate = {};
  if (!isApproximate && user.isApproximatePeriod) {
    userUpdate.isApproximatePeriod = false;
  }
  if (
    user.predictionsPaused &&
    !['pregnancy', 'postpartum', 'contraception'].includes(user.mode || 'tracking')
  ) {
    userUpdate.predictionsPaused = false;
  }
  if (Object.keys(userUpdate).length > 0) {
    await db.update(users).set(userUpdate).where(eq(users.id, user.id)).run();
    Object.assign(user, userUpdate);
  }

  await syncUserRelayIfEnabled(user);
  const decodedNew = await decodePeriodRow(res[0], user.id);

  let pendingGap = null;
  try {
    const { detected } = await recomputeGapStatusesForUser(user.id, existing, user.typicalCycleLength ?? null);
    const matchGap = detected.find((g) => g.currStart === startDate);
    if (matchGap) {
      decodedNew.gapStatus = 'pending';
      pendingGap = { ...matchGap, periodId: decodedNew.id };
    }
  } catch {
    // Non-blocking gap detection
  }

  if (!pendingGap && computedErrDiff != null && Number.isFinite(computedErrDiff) && computedErrDiff >= 0 && computedErrDiff <= 45) {
    try {
      const nextDiffs = [...normalizePredErrorDiffs(user.predErrorDiffs), Math.round(computedErrDiff)].slice(-6);
      await db.update(users).set({ predErrorDiffs: nextDiffs }).where(eq(users.id, user.id)).run();
      user.predErrorDiffs = nextDiffs;
    } catch {
      // Non-blocking derived error diff persistence
    }
  }

  return {
    period: decodedNew,
    promptGap,
    gapDays,
    pendingGap,
    alreadyLogged: false,
  };
}

export async function logPeriodEnd(user, endDate, periodId = null, options = {}) {
  if (options.enforceConsent) assertConsent(user);
  assertValidISODate(endDate, 'Period end date');

  const today = getUserToday(user);
  if (endDate > today) {
    throw new DomainError(ERROR_CODES.FUTURE_DATE, 'Period end date cannot be in the future.');
  }

  const existing = await getUserPeriods(user.id);
  if (existing.length === 0) {
    throw new DomainError(ERROR_CODES.RECORD_NOT_FOUND, 'No period has been logged yet to end.');
  }

  let target = null;
  if (periodId) {
    target = existing.find((p) => p.id === periodId);
  } else {
    const ongoing = existing.filter((p) => !p.endDate);
    target = ongoing.length > 0 ? ongoing[ongoing.length - 1] : existing[existing.length - 1];
  }

  if (!target) {
    throw new DomainError(ERROR_CODES.RECORD_NOT_FOUND, 'Could not find period to end.');
  }

  if (endDate < target.startDate) {
    throw new DomainError(ERROR_CODES.INVALID_DURATION, 'End date cannot be earlier than start date.');
  }

  const successors = existing.filter((p) => p.startDate > target.startDate);
  if (successors.length > 0) {
    const nextP = successors[0];
    if (endDate >= nextP.startDate) {
      throw new DomainError(ERROR_CODES.OVERLAPPING_ENTRY, 'End date overlaps with next period.');
    }
  }

  const encodedUpdate = await encodePeriodFields(user.id, {
    endDate,
    updatedAt: new Date().toISOString(),
  });
  await db.update(periods).set(encodedUpdate).where(eq(periods.id, target.id)).run();
  await syncUserRelayIfEnabled(user);

  const duration = diffDays(parseISODate(target.startDate), parseISODate(endDate)) + 1;
  const warning = duration > 10 ? `Period duration is ${duration} days (longer than the typical 3–8 days).` : null;

  return { period: { ...target, endDate }, warning };
}

async function recomputeGapStatusesForUser(userId, previousPeriods = null, userTypicalLength = null) {
  const prevSorted = Array.isArray(previousPeriods)
    ? [...previousPeriods].sort((a, b) => a.startDate.localeCompare(b.startDate))
    : [];
  const prevBoundaryById = new Map();
  for (let i = 0; i < prevSorted.length; i++) {
    const curr = prevSorted[i];
    const prev = i > 0 ? prevSorted[i - 1] : null;
    if (curr.id != null) {
      prevBoundaryById.set(curr.id, {
        currStart: curr.startDate,
        prevStart: prev ? prev.startDate : null,
        gapStatus: curr.gapStatus || null,
      });
    }
  }

  const allPeriods = await getUserPeriods(userId);
  const working = allPeriods.map((p) => ({ ...p }));

  // 1. Reset gapStatus on any period whose immediate boundary pair changed
  for (let i = 0; i < working.length; i++) {
    const curr = working[i];
    const prev = i > 0 ? working[i - 1] : null;
    const before = prevBoundaryById.get(curr.id);
    if (!before || !curr.gapStatus) continue;
    const samePair =
      before.currStart === curr.startDate &&
      before.prevStart === (prev ? prev.startDate : null);
    if (!samePair) {
      await db.update(periods).set({ gapStatus: null }).where(eq(periods.id, curr.id)).run();
      curr.gapStatus = null;
    }
  }

  // 2. Re-detect suspicious gaps on the updated period list
  const detected = detectSuspiciousGaps(working, { userTypicalLength });
  const pendingCurrSet = new Set(detected.map((g) => g.currStart));

  for (const p of working) {
    if (p.gapStatus === 'pending' && !pendingCurrSet.has(p.startDate)) {
      await db.update(periods).set({ gapStatus: null }).where(eq(periods.id, p.id)).run();
      p.gapStatus = null;
    } else if (!p.gapStatus && pendingCurrSet.has(p.startDate)) {
      await db.update(periods).set({ gapStatus: 'pending' }).where(eq(periods.id, p.id)).run();
      p.gapStatus = 'pending';
    }
  }

  return { allPeriods: working, detected };
}

export async function deletePeriod(userId, periodId) {
  const prevPeriods = await getUserPeriods(userId);
  await db.delete(periods).where(and(eq(periods.userId, userId), eq(periods.id, periodId))).run();
  await recomputeGapStatusesForUser(userId, prevPeriods);
  await syncUserApproxFlag(userId);
  await syncUserRelayIfEnabled(userId);
}

export async function getPeriodById(userId, periodId) {
  const row = await db.select().from(periods).where(and(eq(periods.userId, userId), eq(periods.id, periodId))).get();
  return await decodePeriodRow(row, userId);
}

export async function getUserActivePeriod(userId, todayStr = null) {
  const list = await getUserPeriods(userId);
  return getActivePeriodFromList(list, todayStr);
}

export async function updatePeriod(userId, periodId, updates, todayISO = null) {
  const existing = await getPeriodById(userId, periodId);
  if (!existing) {
    throw new DomainError(ERROR_CODES.RECORD_NOT_FOUND, 'Period record not found.');
  }

  if (updates.startDate !== undefined) assertValidISODate(updates.startDate, 'Period start date');
  if (updates.endDate !== undefined && updates.endDate !== null) {
    assertValidISODate(updates.endDate, 'Period end date');
  }

  const plainPatch = { updatedAt: new Date().toISOString() };
  if (updates.startDate !== undefined) plainPatch.startDate = updates.startDate;
  if (updates.endDate !== undefined) plainPatch.endDate = updates.endDate;
  if (updates.isApproximate !== undefined) plainPatch.isApproximate = Boolean(updates.isApproximate);
  if (updates.note !== undefined) {
    plainPatch.note = updates.note === null ? null : String(updates.note).slice(0, MAX_NOTE_LENGTH);
  }
  if (updates.source !== undefined) plainPatch.source = updates.source;

  const sDate = plainPatch.startDate || existing.startDate;
  const eDate = plainPatch.endDate !== undefined ? plainPatch.endDate : existing.endDate;
  const today = todayISO || formatISODate(new Date());
  if (sDate > today || (eDate && eDate > today)) {
    throw new DomainError(ERROR_CODES.FUTURE_DATE, 'Period dates cannot be in the future.');
  }
  if (eDate && eDate < sDate) {
    throw new DomainError(ERROR_CODES.INVALID_DURATION, 'End date cannot be earlier than start date.');
  }

  const allPeriods = await getUserPeriods(userId);
  for (const p of allPeriods) {
    if (p.id === periodId) continue;
    if (p.startDate === sDate) {
      throw new DomainError(ERROR_CODES.DUPLICATE_ENTRY, 'A period starting on this date is already logged.');
    }
    const pEnd = p.endDate || p.startDate;
    const thisEnd = eDate || sDate;
    if (sDate <= pEnd && thisEnd >= p.startDate) {
      throw new DomainError(ERROR_CODES.OVERLAPPING_ENTRY, 'Period dates overlap with an existing period.');
    }
  }

  const prevSnapshot = allPeriods.map((p) => ({ ...p }));
  const encodedPatch = await encodePeriodFields(userId, plainPatch);
  await db.update(periods).set(encodedPatch).where(and(eq(periods.userId, userId), eq(periods.id, periodId))).run();
  await recomputeGapStatusesForUser(userId, prevSnapshot);
  await syncUserApproxFlag(userId);
  await syncUserRelayIfEnabled(userId);
  const refreshed = await getPeriodById(userId, periodId);
  return refreshed || { ...existing, ...plainPatch };
}

export async function addHistoricalPeriod(
  userId,
  startDate,
  endDate = null,
  isApprox = false,
  source = 'history_wizard',
  todayISO = null,
) {
  assertValidISODate(startDate, 'Period start date');
  if (endDate !== null && endDate !== undefined) {
    assertValidISODate(endDate, 'Period end date');
  }

  const today = todayISO || formatISODate(new Date());
  if (startDate > today || (endDate && endDate > today)) {
    throw new DomainError(ERROR_CODES.FUTURE_DATE, 'Period dates cannot be in the future.');
  }
  if (endDate && endDate < startDate) {
    throw new DomainError(ERROR_CODES.INVALID_DURATION, 'End date cannot be earlier than start date.');
  }

  const existing = await getUserPeriods(userId);
  if (existing.some((p) => p.startDate === startDate)) {
    throw new DomainError(ERROR_CODES.DUPLICATE_ENTRY, 'A period starting on this date is already logged.');
  }

  for (const p of existing) {
    const pEnd = p.endDate || p.startDate;
    const thisEnd = endDate || startDate;
    if (startDate <= pEnd && thisEnd >= p.startDate) {
      throw new DomainError(ERROR_CODES.OVERLAPPING_ENTRY, 'Period dates overlap with an existing period.');
    }
  }

  const encodedInsert = await encodePeriodFields(userId, {
    userId,
    startDate,
    endDate: endDate || null,
    isApproximate: Boolean(isApprox),
    source,
    updatedAt: new Date().toISOString(),
  });
  const res = await db.insert(periods).values(encodedInsert).returning().run();
  const decodedNew = await decodePeriodRow(res[0], userId);

  try {
    await recomputeGapStatusesForUser(userId, existing);
  } catch {
    // Non-blocking
  }

  await syncUserApproxFlag(userId);
  await syncUserRelayIfEnabled(userId);
  return decodedNew;
}

export async function resolvePeriodGap(user, periodId, resolution, approxDate = null) {
  const target = await getPeriodById(user.id, Number(periodId));
  if (!target) {
    throw new DomainError(ERROR_CODES.RECORD_NOT_FOUND, 'Period record not found.');
  }

  if (resolution === 'none_missed' || resolution === 'no') {
    await db.update(periods).set({ gapStatus: 'none_missed' }).where(eq(periods.id, target.id)).run();
    await syncUserRelayIfEnabled(user);
    return { status: 'none_missed', period: { ...target, gapStatus: 'none_missed' } };
  }

  if (resolution === 'unknown') {
    await db.update(periods).set({ gapStatus: 'unknown' }).where(eq(periods.id, target.id)).run();
    await syncUserRelayIfEnabled(user);
    return { status: 'unknown', period: { ...target, gapStatus: 'unknown' } };
  }

  if (resolution === 'missed_confirmed' || resolution === 'yes_approx') {
    const allPeriods = await getUserPeriods(user.id);
    const idx = allPeriods.findIndex((p) => p.id === target.id);
    const prev = idx > 0 ? allPeriods[idx - 1] : null;
    if (!approxDate) {
      if (!prev) throw new DomainError(ERROR_CODES.INVALID_INPUT, 'Cannot determine approximate midpoint.');
      const midDays = Math.round(diffDays(parseISODate(prev.startDate), parseISODate(target.startDate)) / 2);
      approxDate = formatISODate(new Date(parseISODate(prev.startDate).getTime() + midDays * 86400000));
    }
    assertValidISODate(approxDate, 'Approximate missed period date');
    if (prev && (approxDate <= prev.startDate || approxDate >= target.startDate)) {
      throw new DomainError(
        ERROR_CODES.INVALID_INPUT,
        'Approximate missed period date must fall strictly between the two recorded periods.',
      );
    }

    const added = await addHistoricalPeriod(
      user.id,
      approxDate,
      null,
      true,
      'gap_recovery',
      getUserToday(user),
    );
    await db.update(periods).set({ gapStatus: 'missed_confirmed' }).where(eq(periods.id, target.id)).run();
    await syncUserApproxFlag(user.id);
    await syncUserRelayIfEnabled(user);
    return {
      status: 'missed_confirmed',
      period: { ...target, gapStatus: 'missed_confirmed' },
      recoveredPeriod: added,
    };
  }

  throw new DomainError(ERROR_CODES.INVALID_INPUT, 'Unsupported gap resolution option.');
}

export async function isUpdateProcessed(updateId) {
  if (!updateId) return false;
  const row = await db.select().from(processedUpdates).where(eq(processedUpdates.updateId, updateId)).get();
  return Boolean(row);
}

export async function recordProcessedUpdate(updateId, userId = null) {
  if (!updateId) return;
  try {
    await db.insert(processedUpdates).values({
      updateId,
      userId,
      processedAt: new Date().toISOString(),
    }).run();
  } catch {
    // Ignore duplicate constraint failures
  }
}

export async function getDailyLog(userId, logDate) {
  // Support both plaintext rows and encrypted rows via user-scoped decode
  const rows = await db.select().from(dailyLogs).where(eq(dailyLogs.userId, userId)).all();
  for (const row of rows) {
    const decoded = await decodeDailyLogRow(row, userId);
    if (decoded?.logDate === logDate) {
      return decoded;
    }
  }
  return null;
}

export async function upsertDailyLog(user, logDate, data, options = {}) {
  if (options.enforceConsent) assertConsent(user);
  assertValidISODate(logDate, 'Log date');

  const today = getUserToday(user);
  if (logDate > today) {
    throw new DomainError(ERROR_CODES.FUTURE_DATE, 'Cannot log symptoms for future dates.');
  }

  if (data.flow !== undefined && data.flow !== null && !VALID_FLOWS.has(data.flow)) {
    throw new DomainError(ERROR_CODES.INVALID_INPUT, 'Invalid flow value.');
  }
  if (data.painLevel !== undefined && data.painLevel !== null) {
    const p = Number(data.painLevel);
    if (!Number.isFinite(p) || p < 0 || p > 5) {
      throw new DomainError(ERROR_CODES.INVALID_INPUT, 'Pain level must be between 0 and 5.');
    }
  }

  const cleanNote = data.note !== undefined
    ? (data.note === null ? null : String(data.note).trim().slice(0, MAX_NOTE_LENGTH))
    : undefined;

  const rawTempInput = data.bbtTemp !== undefined ? data.bbtTemp : data.bbt;
  const cleanBbt = rawTempInput !== undefined ? normalizeBbtToCelsius(rawTempInput) : undefined;
  let cleanTempDist = undefined;
  if (data.tempDisturbance !== undefined) {
    if (data.tempDisturbance === null || data.tempDisturbance === '') {
      cleanTempDist = null;
    } else {
      const td = String(data.tempDisturbance).toLowerCase();
      if (!VALID_TEMP_DISTURBANCES.has(td)) {
        throw new DomainError(ERROR_CODES.INVALID_INPUT, 'Invalid temperature disturbance value.');
      }
      cleanTempDist = td === 'none' ? null : td;
    }
  }
  let cleanLh = undefined;
  if (data.lhResult !== undefined) {
    if (data.lhResult === null || data.lhResult === '') {
      cleanLh = null;
    } else {
      const lh = String(data.lhResult).toLowerCase();
      if (!VALID_LH_RESULTS.has(lh)) {
        throw new DomainError(ERROR_CODES.INVALID_INPUT, 'LH test result must be positive or negative.');
      }
      cleanLh = lh;
    }
  }

  const existing = await getDailyLog(user.id, logDate);
  if (existing) {
    const plainPatch = {};
    if (data.flow !== undefined) plainPatch.flow = data.flow;
    if (data.symptoms !== undefined) plainPatch.symptoms = data.symptoms;
    if (data.mood !== undefined) plainPatch.mood = data.mood;
    if (cleanNote !== undefined) plainPatch.note = cleanNote;
    if (data.painLevel !== undefined) plainPatch.painLevel = data.painLevel;
    if (data.cervicalMucus !== undefined) plainPatch.cervicalMucus = data.cervicalMucus;
    if (data.sexActivity !== undefined) plainPatch.sexActivity = data.sexActivity;
    if (data.energyLevel !== undefined) plainPatch.energyLevel = data.energyLevel;
    if (data.skinCondition !== undefined) plainPatch.skinCondition = data.skinCondition;
    if (data.pmsSymptoms !== undefined) plainPatch.pmsSymptoms = data.pmsSymptoms;
    if (cleanBbt !== undefined) plainPatch.bbtTemp = cleanBbt;
    if (cleanTempDist !== undefined) plainPatch.tempDisturbance = cleanTempDist;
    if (cleanLh !== undefined) plainPatch.lhResult = cleanLh;

    if (Object.keys(plainPatch).length > 0) {
      const encodedPatch = await encodeDailyLogFields(user.id, plainPatch);
      await db.update(dailyLogs).set(encodedPatch).where(eq(dailyLogs.id, existing.id)).run();
    }
    return { ...existing, ...plainPatch };
  }

  const plainInsert = {
    userId: user.id,
    logDate,
    flow: data.flow || null,
    symptoms: data.symptoms || [],
    mood: data.mood || null,
    note: cleanNote || null,
    painLevel: data.painLevel !== undefined ? data.painLevel : null,
    cervicalMucus: data.cervicalMucus || null,
    sexActivity: data.sexActivity || null,
    energyLevel: data.energyLevel || null,
    skinCondition: data.skinCondition || null,
    pmsSymptoms: data.pmsSymptoms || [],
    bbtTemp: cleanBbt !== undefined ? cleanBbt : null,
    tempDisturbance: cleanTempDist !== undefined ? cleanTempDist : null,
    lhResult: cleanLh !== undefined ? cleanLh : null,
  };

  const encodedInsert = await encodeDailyLogFields(user.id, plainInsert);
  const res = await db.insert(dailyLogs).values(encodedInsert).returning().run();
  return await decodeDailyLogRow(res[0], user.id);
}

export async function exportUserData(user, options = {}) {
  if (options.enforceConsent) assertConsent(user);
  const decodedUser = await decodeUserRow(user);
  const pList = await getUserPeriods(user.id);
  const lList = await getUserDailyLogs(user.id);

  return {
    exportMetadata: {
      generatedAt: new Date().toISOString(),
      platform: 'Telegram Cloud Serverless',
      version: '2.0',
    },
    userProfile: {
      telegramId: decodedUser.tgId,
      timezone: decodedUser.tz,
      isApproximateTz: Boolean(decodedUser.isApproximateTz),
      language: decodedUser.lang,
      consentAt: decodedUser.consentAt,
      consentVersion: decodedUser.consentVersion,
      remindersOn: decodedUser.remindersOn,
      remindTime: decodedUser.remindTime || null,
      remindDaysBefore: decodedUser.remindDaysBefore ?? null,
      pushOn: Boolean(decodedUser.pushOn),
      discreet: decodedUser.discreet !== false,
      fertileMsgsOn: decodedUser.fertileMsgsOn,
      isTeen: decodedUser.isTeen,
      isPregnant: decodedUser.isPregnant,
      isBreastfeeding: Boolean(decodedUser.isBreastfeeding),
      pcosDiagnosed: Boolean(decodedUser.pcosDiagnosed),
      predictionsPaused: decodedUser.predictionsPaused,
      mode: decodedUser.mode || 'tracking',
      contraceptionType: decodedUser.contraceptionType || null,
      pregnancyDueDate: decodedUser.pregnancyDueDate || null,
      postpartumDate: decodedUser.postpartumDate || null,
      lutealPhaseLength: decodedUser.lutealPhaseLength ?? null,
      predErrorDiffs: normalizePredErrorDiffs(decodedUser.predErrorDiffs),
      goals: decodedUser.goals || null,
      trackingCategories: decodedUser.trackingCategories || null,
      typicalCycleLength: decodedUser.typicalCycleLength ?? null,
      typicalPeriodLength: decodedUser.typicalPeriodLength ?? null,
      periodFrequency: decodedUser.periodFrequency || null,
      createdAt: decodedUser.createdAt,
    },
    periods: pList.map((p) => ({
      id: p.id,
      startDate: p.startDate,
      endDate: p.endDate || null,
      isApproximate: Boolean(p.isApproximate),
      source: p.source || 'manual',
      gapStatus: p.gapStatus || null,
      note: p.note || null,
      updatedAt: p.updatedAt || null,
    })),
    dailyLogs: lList.map((l) => ({
      id: l.id,
      logDate: l.logDate,
      flow: l.flow,
      symptoms: l.symptoms,
      mood: l.mood,
      note: l.note,
      painLevel: l.painLevel ?? null,
      cervicalMucus: l.cervicalMucus || null,
      sexActivity: l.sexActivity || null,
      energyLevel: l.energyLevel || null,
      skinCondition: l.skinCondition || null,
      pmsSymptoms: l.pmsSymptoms || [],
      bbtTemp: l.bbtTemp ?? null,
      tempDisturbance: l.tempDisturbance || null,
      lhResult: l.lhResult || null,
    })),
  };
}

/**
 * Drains due entries in the durable pendingRelayCancellations queue.
 * Safe to invoke opportunistically on incoming updates; bounded per call.
 */
export async function drainPendingRelayCancellations(options = {}) {
  const maxItems = options.maxItems ?? 5;
  const nowMs = options.nowMs ?? Date.now();
  const nowIso = new Date(nowMs).toISOString();

  let rows = [];
  try {
    rows = await db.select().from(pendingRelayCancellations).all();
  } catch {
    return { processed: 0, cancelled: 0, remaining: 0 };
  }
  if (!Array.isArray(rows) || rows.length === 0) {
    return { processed: 0, cancelled: 0, remaining: 0 };
  }

  const due = rows.filter((r) => !r.nextRetryAt || r.nextRetryAt <= nowIso).slice(0, maxItems);
  let cancelled = 0;

  for (const row of due) {
    const res = await cancelSchedule(row.tgId, { retries: 1, baseDelayMs: 0 });
    if (res.ok) {
      await db.delete(pendingRelayCancellations).where(eq(pendingRelayCancellations.id, row.id)).run();
      cancelled++;
      continue;
    }

    const nextAttempts = (row.attempts || 0) + 1;
    if (nextAttempts >= MAX_PENDING_CANCEL_ATTEMPTS) {
      // Stop retrying after max attempts (D1 notifications expire automatically within 45d)
      await db.delete(pendingRelayCancellations).where(eq(pendingRelayCancellations.id, row.id)).run();
      continue;
    }

    const backoffMs = Math.min(3600_000, 30_000 * Math.pow(2, Math.min(6, nextAttempts - 1)));
    await db
      .update(pendingRelayCancellations)
      .set({
        attempts: nextAttempts,
        nextRetryAt: new Date(nowMs + backoffMs).toISOString(),
        lastError: res.error || 'cancel_retry_failed',
      })
      .where(eq(pendingRelayCancellations.id, row.id))
      .run();
  }

  return {
    processed: due.length,
    cancelled,
    remaining: Math.max(0, rows.length - cancelled),
  };
}

/**
 * Permanently erases all user data across all schema tables, revokes partner views,
 * cancels relay schedules, and enqueues durable retry rows if the relay is unreachable.
 */
export async function deleteUserData(user) {
  let relayCancelled = true;
  let relayError = null;
  let relayAttempts = 0;
  let partnerAccessRevoked = true;

  if (user?.tgId) {
    try {
      const cancelRes = await cancelSchedule(user.tgId, { retries: 3 });
      relayAttempts = cancelRes?.attempts || 0;
      if (cancelRes && cancelRes.ok === false && !cancelRes.skipped) {
        relayCancelled = false;
        relayError = cancelRes.error || 'cancel_failed';
      }
    } catch {
      relayCancelled = false;
      relayError = 'cancel_exception';
    }

    try {
      await db.update(partnerShares).set({ partnerTgId: null }).where(eq(partnerShares.partnerTgId, user.tgId)).run();
    } catch {
      partnerAccessRevoked = false;
    }
  }

  // Delete all child tables BEFORE deleting the parent users row
  await db.delete(dailyLogs).where(eq(dailyLogs.userId, user.id)).run();
  await db.delete(periods).where(eq(periods.userId, user.id)).run();
  await db.delete(processedUpdates).where(eq(processedUpdates.userId, user.id)).run();
  await db.delete(partnerShares).where(eq(partnerShares.userId, user.id)).run();
  await db.delete(pendingRelayCancellations).where(eq(pendingRelayCancellations.userId, user.id)).run();
  await db.delete(users).where(eq(users.id, user.id)).run();

  // Verify partner revocation and persist durable retry if remote relay did not confirm
  let relayQueuedForRetry = false;
  if (!relayCancelled && user?.tgId) {
    try {
      const nowIso = new Date().toISOString();
      const nextRetryAt = new Date(Date.now() + 60_000).toISOString();
      await db.insert(pendingRelayCancellations).values({
        userId: user.id,
        tgId: user.tgId,
        attempts: relayAttempts,
        nextRetryAt,
        lastError: relayError,
        createdAt: nowIso,
      }).run();
      relayQueuedForRetry = true;
    } catch {
      relayQueuedForRetry = false;
    }
  }

  const completelyDeleted = relayCancelled && partnerAccessRevoked;

  return {
    ok: true,
    completelyDeleted,
    relayCancelled,
    relayQueuedForRetry,
    partnerAccessRevoked,
    relayError,
    deletedTables: [
      'daily_logs',
      'periods',
      'processed_updates',
      'partner_shares',
      'pending_relay_cancellations',
      'users',
    ],
  };
}

// ------------------------------------------------------------
// Partner Share Codes (Read-Only Minimal Cycle Sharing)
// ------------------------------------------------------------

const SHARE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

function generateShareCode() {
  const bytes = new Uint8Array(6);
  if (globalThis.crypto?.getRandomValues) {
    globalThis.crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < bytes.length; i++) bytes[i] = Math.floor(Math.random() * 256);
  }
  let suffix = '';
  for (let i = 0; i < 6; i++) {
    suffix += SHARE_ALPHABET[bytes[i] % SHARE_ALPHABET.length];
  }
  return `ORBIT-${suffix}`;
}

export function normalizeShareCodeInput(raw) {
  let clean = String(raw || '').trim().toUpperCase();
  if (clean.startsWith('SHARE_')) clean = clean.slice(6);
  if (clean.startsWith('SHARE-')) clean = clean.slice(6);
  clean = clean.replace(/\s+/g, '');
  if (/^[A-Z0-9]{6}$/.test(clean)) return `ORBIT-${clean}`;
  return clean;
}

export async function getOwnedPartnerShare(userId) {
  const rows = await db.select().from(partnerShares).where(eq(partnerShares.userId, userId)).all();
  return rows.find((r) => r.isActive !== false) || null;
}

export async function createOrRotatePartnerShare(user) {
  await db.delete(partnerShares).where(eq(partnerShares.userId, user.id)).run();
  const code = generateShareCode();
  const res = await db.insert(partnerShares).values({
    userId: user.id,
    code,
    partnerTgId: null,
    isActive: true,
    createdAt: new Date().toISOString(),
  }).returning().run();
  return res[0];
}

export async function revokePartnerShare(user) {
  await db.delete(partnerShares).where(eq(partnerShares.userId, user.id)).run();
}

export async function redeemPartnerShareCode(viewerUser, rawCode) {
  const normalized = normalizeShareCodeInput(rawCode);
  if (!normalized || normalized.length < 6) {
    return { ok: false, reason: 'invalid' };
  }
  const share = await db.select().from(partnerShares).where(eq(partnerShares.code, normalized)).get();
  if (!share || share.isActive === false) {
    return { ok: false, reason: 'not_found' };
  }
  if (share.userId === viewerUser.id) {
    return { ok: false, reason: 'self' };
  }

  await db.update(partnerShares)
    .set({ partnerTgId: null })
    .where(eq(partnerShares.partnerTgId, viewerUser.tgId))
    .run();

  await db.update(partnerShares)
    .set({ partnerTgId: viewerUser.tgId })
    .where(eq(partnerShares.id, share.id))
    .run();

  const rawOwner = await db.select().from(users).where(eq(users.id, share.userId)).get();
  if (!rawOwner) {
    return { ok: false, reason: 'not_found' };
  }
  const owner = await decodeUserRow(rawOwner);
  const ownerPeriods = await getUserPeriods(owner.id);
  return { ok: true, share: { ...share, partnerTgId: viewerUser.tgId }, owner, ownerPeriods };
}

export async function getPartnerViewedCycle(viewerTgId) {
  const share = await db.select().from(partnerShares).where(eq(partnerShares.partnerTgId, viewerTgId)).get();
  if (!share || share.isActive === false) return null;
  const rawOwner = await db.select().from(users).where(eq(users.id, share.userId)).get();
  if (!rawOwner) return null;
  const owner = await decodeUserRow(rawOwner);
  const ownerPeriods = await getUserPeriods(owner.id);
  return { share, owner, ownerPeriods };
}

export async function unlinkPartnerView(viewerTgId) {
  await db.update(partnerShares)
    .set({ partnerTgId: null })
    .where(eq(partnerShares.partnerTgId, viewerTgId))
    .run();
}
