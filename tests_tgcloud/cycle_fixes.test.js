// tests_tgcloud/cycle_fixes.test.js — Regression tests for core cycle prediction, history, onboarding, timezone & UI fixes.

import test from 'node:test';
import assert from 'node:assert/strict';
import module from 'node:module';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const sdkDbUrl = pathToFileURL(path.resolve('node_modules/sdk/db.js')).href;

module.registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === 'sdk') {
      return { shortCircuit: true, url: 'mock://orbit-sdk-fixes' };
    }
    return nextResolve(specifier, context);
  },
  load(url, context, nextLoad) {
    if (url === 'mock://orbit-sdk-fixes') {
      return {
        shortCircuit: true,
        format: 'module',
        source: `
          export * from '${sdkDbUrl}';
          export class BotApiError extends Error {
            constructor(message, code, parameters) {
              super(message);
              this.name = 'BotApiError';
              this.code = code;
              this.parameters = parameters;
            }
          }
          export class EndpointError extends Error {
            constructor(description, parameters) {
              super(description);
              this.name = 'EndpointError';
              this.description = description;
              this.parameters = parameters;
            }
          }
          export class InputFile {
            constructor(bytes, filename, opts) {
              this.bytes = bytes;
              this.filename = filename;
              this.opts = opts;
            }
          }
          export const api = new Proxy({}, {
            get(target, prop) {
              if (prop in target) return target[prop];
              return async () => ({ ok: true });
            },
          });
          export const fetch = async () => ({ status: 200, ok: true, json: async () => ({}), text: async () => '' });
        `,
      };
    }
    return nextLoad(url, context);
  },
});

const { api, db } = await import('sdk');
const {
  parseISODate,
  formatISODate,
  addDays,
  diffDays,
  computeCycleStats,
  predictCycle,
  getCyclePhase,
} = await import('../tgcloud/lib/cycle.js');
const {
  getActivePeriodFromList,
  addHistoricalPeriod,
  updatePeriod,
  logPeriodStart,
  predictCycleForUser,
} = await import('../tgcloud/lib/services.js');
const { buildSchedule } = await import('../tgcloud/lib/reminders.js');
const { formatHomeCard, formatStatusCard, formatStatsCard } = await import('../tgcloud/lib/ui.js');
const { MENU_KEYS, persistentMenuKeyboard } = await import('../tgcloud/lib/keyboards.js');
const { default: callbackHandler } = await import('../tgcloud/handlers/callback_query.js');
const { default: messageHandler } = await import('../tgcloud/handlers/message.js');

function createInMemoryDbMock(seed = {}) {
  const store = {
    users: [...(seed.users || [])],
    periods: [...(seed.periods || [])],
    daily_logs: [...(seed.daily_logs || [])],
    processed_updates: [...(seed.processed_updates || [])],
    partner_shares: [...(seed.partner_shares || [])],
  };
  let nextId = 200;

  const evalCond = (row, cond) => {
    if (!cond) return true;
    if (cond.op === 'eq') {
      const colName = cond.a?.name || cond.a?.key;
      const prop = Object.keys(row).find((k) => k === colName) ||
        colName?.replace(/_([a-z])/g, (_, c) => c.toUpperCase());
      return row[prop] === cond.b;
    }
    if (cond.op === 'and' && Array.isArray(cond.args)) {
      return cond.args.every((c) => evalCond(row, c));
    }
    return true;
  };

  return {
    store,
    select: () => ({
      from: (table) => {
        const rows = store[table._name] || [];
        const chain = (filtered) => ({
          get: async () => filtered[0] || null,
          all: async () => [...filtered],
        });
        return {
          where: (cond) => chain(rows.filter((r) => evalCond(r, cond))),
          all: async () => [...rows],
          get: async () => rows[0] || null,
        };
      },
    }),
    insert: (table) => ({
      values: (vals) => {
        const row = { id: nextId++, ...vals };
        store[table._name].push(row);
        return {
          returning: () => ({ run: async () => [row] }),
          run: async () => ({ rowsAffected: 1 }),
        };
      },
    }),
    update: (table) => ({
      set: (patch) => ({
        where: (cond) => ({
          run: async () => {
            for (const row of store[table._name]) {
              if (evalCond(row, cond)) Object.assign(row, patch);
            }
            return { rowsAffected: 1 };
          },
        }),
      }),
    }),
    delete: (table) => ({
      where: (cond) => ({
        run: async () => {
          store[table._name] = store[table._name].filter((r) => !evalCond(r, cond));
          return { rowsAffected: 1 };
        },
      }),
    }),
  };
}

test('Cycle math — duplicate start dates are deduplicated and irregular cycles keep low confidence', () => {
  const dupPeriods = [
    { startDate: '2026-09-01', endDate: null, isApproximate: true },
    { startDate: '2026-09-01', endDate: '2026-09-05', isApproximate: false },
    { startDate: '2026-10-01', endDate: '2026-10-05', isApproximate: false },
  ];
  const stats = computeCycleStats(dupPeriods);
  assert.equal(stats.totalCycleCount, 1);
  assert.equal(stats.validCycleCount, 1);
  assert.deepEqual(stats.outliersExcluded, []);
  assert.deepEqual(stats.cycleLengths, [30]);

  // Irregular preference widens spread and enforces low confidence for n < 3
  const irregPred = predictCycle(['2026-10-01', '2026-10-30'], {
    today: '2026-11-10',
    periodFrequency: 'irregular',
  });
  assert.equal(irregPred.stats.isRegular, false);
  assert(irregPred.stats.spread >= 7);
  assert.equal(irregPred.confidence, 'low');

  // n >= 3 with high variability (spread > 7) must also downgrade confidence to low
  const wildPred = predictCycle(['2026-07-01', '2026-07-22', '2026-08-29', '2026-09-20'], {
    today: '2026-10-01',
  });
  assert.equal(wildPred.stats.isRegular, false);
  assert(wildPred.stats.spread > 7);
  assert.equal(wildPred.confidence, 'low');

  // Cold-start fertile window should stay bounded (not 17 days wide) and ovulation range ordered
  const singlePred = predictCycle(['2026-11-01'], {
    today: '2026-11-05',
    userTypicalLength: 28,
  });
  const fertileSpan = diffDays(singlePred.fertileRange.start, singlePred.fertileRange.end) + 1;
  assert(fertileSpan <= 11, `Cold-start fertile window too wide: ${fertileSpan}`);
  assert(singlePred.ovulationRange.start <= singlePred.ovulationRange.end);
});

test('Cycle math — typicalPeriodLength governs menstrual phase when endDate is null', () => {
  const pred = predictCycle(['2026-11-01'], {
    today: '2026-11-06',
    userTypicalLength: 28,
  });
  // Day 6 with 3-day typical bleeding -> follicular
  assert.equal(getCyclePhase(6, pred, parseISODate('2026-11-06'), null, 3).name, 'Follicular Phase');
  // Day 6 with 7-day typical bleeding -> still menstrual
  assert.equal(getCyclePhase(6, pred, parseISODate('2026-11-06'), null, 7).name, 'Menstrual Phase');
});

test('Active period detection — ignores old un-ended period and expires >14d stale active period', () => {
  const periodsWithOldUnended = [
    { id: 1, startDate: '2026-09-01', endDate: null },
    { id: 2, startDate: '2026-11-01', endDate: '2026-11-05' },
  ];
  assert.equal(getActivePeriodFromList(periodsWithOldUnended, '2026-11-10'), null);

  const staleUnended = [{ id: 3, startDate: '2026-10-01', endDate: null }];
  assert.equal(getActivePeriodFromList(staleUnended, '2026-10-16'), null);

  const freshUnended = [{ id: 4, startDate: '2026-11-10', endDate: null }];
  assert.equal(getActivePeriodFromList(freshUnended, '2026-11-14')?.id, 4);
});

test('Reminders — negative UTC timezone preserves exact local calendar date', () => {
  const user = {
    tgId: 777,
    tz: 'America/New_York',
    remindersOn: true,
    pushOn: true,
    pushConsentAt: '2026-01-01T00:00:00Z',
    remindTime: '09:00',
    remindDaysBefore: 1,
    discreet: true,
    fertileMsgsOn: true,
    mode: 'tracking',
  };
  const pred = predictCycle(['2026-10-01', '2026-10-29'], {
    today: '2026-11-01',
    userTypicalLength: 28,
  });

  const jobs = buildSchedule(user, pred, new Date('2026-11-01T14:00:00Z'));
  const soonJob = jobs.find((j) => j.kind === 'period_soon');
  const lateJob = jobs.find((j) => j.kind === 'period_late');
  assert(soonJob && lateJob, 'Expected period_soon and period_late jobs');

  const nyDateFmt = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/New_York',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  });
  const nyTimeFmt = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'America/New_York',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  });

  const expectedSoonISO = formatISODate(addDays(pred.nextPeriodRange.start, -1));
  const expectedLateISO = formatISODate(addDays(pred.nextPeriodRange.end, 1));
  assert.equal(nyDateFmt.format(new Date(soonJob.fireAtUtc)), expectedSoonISO);
  assert.equal(nyTimeFmt.format(new Date(soonJob.fireAtUtc)), '09:00');
  assert.equal(nyDateFmt.format(new Date(lateJob.fireAtUtc)), expectedLateISO);
  assert.equal(nyTimeFmt.format(new Date(lateJob.fireAtUtc)), '09:00');
});

test('Services — logPeriodStart resumes paused predictions and history guards reject overlaps/future dates', async () => {
  const mockDb = createInMemoryDbMock({
    users: [
      {
        id: 1,
        tgId: 8080,
        tz: 'UTC',
        lang: 'en',
        mode: 'tracking',
        predictionsPaused: true,
        typicalPeriodLength: 5,
      },
    ],
    periods: [
      { id: 10, userId: 1, startDate: '2026-09-01', endDate: '2026-09-05', isApproximate: false },
    ],
  });
  const origDb = { select: db.select, insert: db.insert, update: db.update, delete: db.delete };
  db.select = mockDb.select;
  db.insert = mockDb.insert;
  db.update = mockDb.update;
  db.delete = mockDb.delete;

  try {
    await logPeriodStart(mockDb.store.users[0], '2026-10-01');
    assert.equal(mockDb.store.users[0].predictionsPaused, false);

    await assert.rejects(
      () => addHistoricalPeriod(1, '2099-01-01', null, false, 'history_wizard', '2026-10-10'),
      /future/i,
    );
    await assert.rejects(
      () => addHistoricalPeriod(1, '2026-09-03', '2026-09-06', false, 'history_wizard', '2026-10-10'),
      /overlap/i,
    );
    await assert.rejects(
      () => updatePeriod(1, 10, { endDate: '2026-10-02' }, '2026-10-10'),
      /overlap/i,
    );
  } finally {
    Object.assign(db, origDb);
  }
});

test('End-to-end — Onboarding cycle length, Settings custom edit, and multi-month History calendar', async () => {
  const todayStr = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'UTC',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date());

  const mockDb = createInMemoryDbMock({
    users: [
      {
        id: 1,
        tgId: 9090,
        tz: 'UTC',
        lang: 'en',
        consentAt: '2026-01-01T00:00:00Z',
        onboardingStep: 'period_date',
        periodFrequency: 'regular',
        typicalPeriodLength: 5,
        mode: 'tracking',
        remindersOn: true,
        pushOn: false,
      },
    ],
  });

  const origDb = { select: db.select, insert: db.insert, update: db.update, delete: db.delete };
  const sent = [];
  const edited = [];

  db.select = mockDb.select;
  db.insert = mockDb.insert;
  db.update = mockDb.update;
  db.delete = mockDb.delete;
  api.sendMessage = async (p) => { sent.push(p); return { message_id: 10 + sent.length }; };
  api.editMessageText = async (p) => { edited.push(p); return { ok: true }; };
  api.deleteMessage = async () => ({ ok: true });
  api.answerCallbackQuery = async () => ({ ok: true });

  const tap = async (data, updateId) => {
    await callbackHandler(
      {
        id: `cb-${updateId}`,
        from: { id: 9090 },
        message: { chat: { id: 9090 }, message_id: 50 },
        data,
      },
      { update: { update_id: updateId } },
    );
  };

  try {
    // 1. Period date -> asks cycle length instead of skipping straight to done
    await tap('ob:pdate:today', 1);
    assert.equal(mockDb.store.users[0].onboardingStep, 'cycle_length');

    // Pick 31-day cycle length -> finishes onboarding with 31-day prediction
    await tap('ob:clen:31', 2);
    assert.equal(mockDb.store.users[0].typicalCycleLength, 31);
    assert.equal(mockDb.store.users[0].onboardingStep, 'done');
    const predAfterOnboard = predictCycleForUser(mockDb.store.periods, mockDb.store.users[0], todayStr);
    assert.equal(Math.round(predAfterOnboard.stats.typicalLength), 31);

    // 2. Settings -> Change Cycle Length -> Other -> text message "34"
    await tap('set:clen', 3);
    await tap('ob:clen:other', 4);
    assert(mockDb.store.users[0].onboardingStep.includes('awaiting_cycle_length'));

    await messageHandler(
      { from: { id: 9090 }, chat: { id: 9090 }, text: '34' },
      { update: { update_id: 5 } },
    );
    assert.equal(mockDb.store.users[0].typicalCycleLength, 34);
    assert.equal(mockDb.store.users[0].onboardingStep, 'done');

    // 3. History Wizard opens full multi-month calendar on custom (>14 days ago)
    await tap('hist:add_wizard', 6);
    await tap('hist_wiz_start_custom', 7);
    const calEdit = edited[edited.length - 1];
    assert(
      calEdit.reply_markup.inline_keyboard.flat().some((b) => b.callback_data.startsWith('hist:wiz_cal:')),
      'History wizard custom must open full multi-month calendar',
    );

    // Navigate back 2 months and pick a date well beyond 14 days
    await tap('hist:wiz_cal:2025:6', 8);
    await tap('hist:wiz_pick:2025-06-01', 9);
    await tap('hist:wiz_end:2025-06-01:2025-06-05', 10);
    assert(
      mockDb.store.periods.some((p) => p.startDate === '2025-06-01' && p.endDate === '2025-06-05'),
      'Historical period selected from calendar must be saved',
    );
  } finally {
    Object.assign(db, origDb);
    delete api.sendMessage;
    delete api.editMessageText;
    delete api.deleteMessage;
    delete api.answerCallbackQuery;
  }
});

test('UI cards — Home flips expired active period & shows Late; Status avoids duplicate banner; Stats guards 0 valid cycles', () => {
  const user = {
    id: 1,
    lang: 'en',
    mode: 'tracking',
    remindersOn: true,
    typicalCycleLength: 28,
    typicalPeriodLength: 5,
  };

  // Stale un-ended period from 40 days ago: button flips to Log Period Start and text shows Late (not past Next:)
  const stalePeriods = [{ id: 1, startDate: '2026-10-01', endDate: null }];
  const homeCard = formatHomeCard(user, stalePeriods, null, '2026-11-10');
  const buttons = homeCard.reply_markup.inline_keyboard.flat().map((b) => b.text);
  assert(buttons.some((t) => t.includes('Log Period Start')), 'Home must offer Log Period Start when active period is >14d stale');
  const staleMenu = persistentMenuKeyboard(user, getActivePeriodFromList(stalePeriods, '2026-11-10'));
  assert.equal(staleMenu.keyboard[0][0].text, MENU_KEYS.periodStart.en);
  assert(homeCard.text.includes('Late:'), 'Home must show Late indicator instead of past Next: window');
  assert(!homeCard.text.includes('<b>Next:</b>'), 'Home must not label past range as Next:');

  // Status card includes late warning only once: banner replaces redundant Late period block
  const statusWithBanner = formatStatusCard(user, stalePeriods, '2026-11-10');
  assert(statusWithBanner.includes('Period heads-up:'));
  assert(!statusWithBanner.includes('Late period:'), 'Status card must not duplicate Late period notice when banner is shown');

  const statusNoBanner = formatStatusCard({ ...user, remindersOn: false }, stalePeriods, '2026-11-10');
  assert(!statusNoBanner.includes('Period heads-up:'));
  assert(statusNoBanner.includes('Late period:'), 'Status card should show Late period block when reminders are off');

  // Stats card with >90d gap outlier must not display fake ~28d / Regular rhythm fallback
  const gapPeriods = [
    { id: 1, startDate: '2026-01-01', endDate: '2026-01-05' },
    { id: 2, startDate: '2026-07-01', endDate: '2026-07-05' },
  ];
  const statsCard = formatStatsCard(user, gapPeriods);
  assert(!statsCard.text.includes('Regular rhythm'));
  assert(statsCard.text.includes('gaps over 90 days'));
});
