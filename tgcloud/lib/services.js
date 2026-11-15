// tgcloud/lib/services.js — Database queries and data management services.

import { db } from 'sdk';
import { eq, and } from 'sdk/db';
import { users, periods, dailyLogs } from '../schema.js';
import { parseISODate, diffDays, formatISODate } from './cycle.js';
import { DomainError, ERROR_CODES } from './errors.js';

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

export async function getOrCreateUser(tgId) {
  let user = await db.select().from(users).where(eq(users.tgId, tgId)).get();
  if (!user) {
    const res = await db.insert(users).values({
      tgId,
      tz: 'UTC',
      lang: 'en',
      onboardingStep: 'welcome',
      createdAt: new Date().toISOString(),
    }).returning().run();
    user = res[0];
  }
  return user;
}

export async function updateOnboardingStep(user, step) {
  await db.update(users).set({ onboardingStep: step }).where(eq(users.id, user.id)).run();
  user.onboardingStep = step;
}

export async function setUserCyclePrefs(user, prefs) {
  const updateObj = {};
  if (prefs.typicalCycleLength !== undefined) updateObj.typicalCycleLength = prefs.typicalCycleLength;
  if (prefs.isApproximatePeriod !== undefined) updateObj.isApproximatePeriod = prefs.isApproximatePeriod;
  if (prefs.isApproximateTz !== undefined) updateObj.isApproximateTz = prefs.isApproximateTz;
  if (prefs.predictionsPaused !== undefined) updateObj.predictionsPaused = prefs.predictionsPaused;
  if (prefs.remindersOn !== undefined) updateObj.remindersOn = prefs.remindersOn;
  if (prefs.fertileMsgsOn !== undefined) updateObj.fertileMsgsOn = prefs.fertileMsgsOn;
  if (prefs.isTeen !== undefined) updateObj.isTeen = prefs.isTeen;
  if (prefs.isPregnant !== undefined) updateObj.isPregnant = prefs.isPregnant;

  if (Object.keys(updateObj).length > 0) {
    await db.update(users).set(updateObj).where(eq(users.id, user.id)).run();
    Object.assign(user, updateObj);
  }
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
    isApproximateTz: isApproximate,
  }).where(eq(users.id, user.id)).run();
  user.tz = tz;
  user.isApproximateTz = isApproximate;
}

export async function getUserPeriods(userId) {
  const rows = await db.select().from(periods).where(eq(periods.userId, userId)).all();
  rows.sort((a, b) => a.startDate.localeCompare(b.startDate));
  return rows;
}

export async function logPeriodStart(user, startDate, options = {}) {
  const { isApproximate = false } = options;
  const today = getUserToday(user);

  if (startDate > today) {
    throw new DomainError(ERROR_CODES.FUTURE_DATE, 'Period start date cannot be in the future.');
  }

  const existing = await getUserPeriods(user.id);
  for (const p of existing) {
    if (p.startDate === startDate) {
      // Idempotent duplicate: return existing without throwing an unhandled error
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

  const res = await db.insert(periods).values({
    userId: user.id,
    startDate,
    isApproximate,
  }).returning().run();

  // If this was a real period and user had isApproximatePeriod set, clear it on user
  if (!isApproximate && user.isApproximatePeriod) {
    await db.update(users).set({ isApproximatePeriod: false }).where(eq(users.id, user.id)).run();
    user.isApproximatePeriod = false;
  }

  return { period: res[0], promptGap, gapDays, alreadyLogged: false };
}

export async function logPeriodEnd(user, endDate, periodId = null) {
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

  await db.update(periods).set({ endDate }).where(eq(periods.id, target.id)).run();

  const duration = diffDays(parseISODate(target.startDate), parseISODate(endDate)) + 1;
  const warning = duration > 10 ? `Period duration is ${duration} days (longer than the typical 3–8 days).` : null;

  return { period: { ...target, endDate }, warning };
}

export async function deletePeriod(userId, periodId) {
  await db.delete(periods).where(and(eq(periods.userId, userId), eq(periods.id, periodId))).run();
}

export async function getDailyLog(userId, logDate) {
  return await db.select().from(dailyLogs).where(and(eq(dailyLogs.userId, userId), eq(dailyLogs.logDate, logDate))).get();
}

export async function upsertDailyLog(user, logDate, data) {
  const today = getUserToday(user);
  if (logDate > today) {
    throw new DomainError(ERROR_CODES.FUTURE_DATE, 'Cannot log symptoms for future dates.');
  }

  const existing = await getDailyLog(user.id, logDate);
  if (existing) {
    const updateSet = {};
    if (data.flow !== undefined) updateSet.flow = data.flow;
    if (data.symptoms !== undefined) updateSet.symptoms = data.symptoms;
    if (data.mood !== undefined) updateSet.mood = data.mood;
    if (data.note !== undefined) updateSet.note = data.note;
    await db.update(dailyLogs).set(updateSet).where(eq(dailyLogs.id, existing.id)).run();
    return { ...existing, ...updateSet };
  }

  const res = await db.insert(dailyLogs).values({
    userId: user.id,
    logDate,
    flow: data.flow || null,
    symptoms: data.symptoms || [],
    mood: data.mood || null,
    note: data.note || null,
  }).returning().run();

  return res[0];
}

export async function exportUserData(user) {
  const pList = await getUserPeriods(user.id);
  const lList = await db.select().from(dailyLogs).where(eq(dailyLogs.userId, user.id)).all();

  return {
    exportMetadata: {
      generatedAt: new Date().toISOString(),
      platform: 'Telegram Cloud Serverless',
      version: '1.0',
    },
    userProfile: {
      telegramId: user.tgId,
      timezone: user.tz,
      isApproximateTz: Boolean(user.isApproximateTz),
      language: user.lang,
      consentAt: user.consentAt,
      consentVersion: user.consentVersion,
      remindersOn: user.remindersOn,
      fertileMsgsOn: user.fertileMsgsOn,
      isTeen: user.isTeen,
      isPregnant: user.isPregnant,
      predictionsPaused: user.predictionsPaused,
      createdAt: user.createdAt,
    },
    periods: pList.map((p) => ({
      id: p.id,
      startDate: p.startDate,
      endDate: p.endDate || null,
      isApproximate: Boolean(p.isApproximate),
    })),
    dailyLogs: lList.map((l) => ({
      id: l.id,
      logDate: l.logDate,
      flow: l.flow,
      symptoms: l.symptoms,
      mood: l.mood,
      note: l.note,
    })),
  };
}

export async function deleteUserData(user) {
  // Cascading manual deletion: children first, then parent
  await db.delete(dailyLogs).where(eq(dailyLogs.userId, user.id)).run();
  await db.delete(periods).where(eq(periods.userId, user.id)).run();
  await db.delete(users).where(eq(users.id, user.id)).run();
}
