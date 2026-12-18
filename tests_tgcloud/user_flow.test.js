// tests_tgcloud/user_flow.test.js — Integration & UX contract tests for example_bot-inspired flows.

import test from 'node:test';
import assert from 'node:assert/strict';
import module from 'node:module';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const sdkDbUrl = pathToFileURL(path.resolve('node_modules/sdk/db.js')).href;

module.registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === 'sdk') {
      return { shortCircuit: true, url: 'mock://orbit-sdk' };
    }
    return nextResolve(specifier, context);
  },
  load(url, context, nextLoad) {
    if (url === 'mock://orbit-sdk') {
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
const { default: messageHandler } = await import('../tgcloud/handlers/message.js');
const { default: callbackHandler } = await import('../tgcloud/handlers/callback_query.js');
const keyboards = await import('../tgcloud/lib/keyboards.js');
const { canRouteCallback } = await import('../tgcloud/lib/callback_router.js');
const {
  t,
  toPersianDigits,
  normalizeDigits,
  formatJalaliDate,
  cycleProgressBar,
} = await import('../tgcloud/lib/strings.js');
const {
  formatHomeCard,
  formatDailyLogCard,
  formatHistoryCard,
  formatPeriodDetailCard,
  formatPeriodDeleteConfirmCard,
  formatStatusView,
  formatStatsCard,
  formatGuideCard,
  formatPrivacyHubCard,
  formatModesCard,
  formatContraceptionSelectCard,
  formatPregnancySetupCard,
  formatPostpartumSetupCard,
  formatPushConsentCard,
} = await import('../tgcloud/lib/ui.js');
const { parseQuickCapture } = await import('../tgcloud/lib/nlp.js');
const { resolveCityToTimezone } = await import('../tgcloud/lib/timezone.js');
const { getCatchUpBanners } = await import('../tgcloud/lib/reminders.js');
const { getModeBanner } = await import('../tgcloud/lib/modes.js');

function createInMemoryDbMock(seed = {}) {
  const store = {
    users: [...(seed.users || [])],
    periods: [...(seed.periods || [])],
    daily_logs: [...(seed.daily_logs || [])],
    processed_updates: [...(seed.processed_updates || [])],
    partner_shares: [...(seed.partner_shares || [])],
  };
  let nextId = 100;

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

test('User Flow — Bilingual helpers, Persian digits, Jalali dates, and progress bar', () => {
  assert.equal(normalizeDigits('۲۸'), '28');
  assert.equal(toPersianDigits('28'), '۲۸');
  assert.equal(formatJalaliDate('2026-03-21'), '۱۴۰۵/۰۱/۰۱');
  assert.equal(cycleProgressBar(14, 28), '▓▓▓▓▓░░░░░ (50%)');
  assert(t('en').welcomeBanner.includes('Welcome to Orbit'));
  assert(t('fa').welcomeBanner.includes('خوش اومدی'));
});

test('User Flow — Persistent reply menu matches both EN and FA labels and flips active period button', () => {
  const inactiveMenu = keyboards.persistentMenuKeyboard({ lang: 'en' }, null);
  assert.equal(inactiveMenu.resize_keyboard, true);
  assert.equal(inactiveMenu.is_persistent, true);
  assert.equal(inactiveMenu.keyboard.flat().length, 6);
  assert.equal(inactiveMenu.keyboard[0][0].text, keyboards.MENU_KEYS.periodStart.en);
  assert.equal(keyboards.matchMenuKey(inactiveMenu.keyboard[0][0].text), 'periodStart');

  const activeMenu = keyboards.persistentMenuKeyboard({ lang: 'fa' }, { id: 1, startDate: '2026-12-10' });
  assert.equal(activeMenu.keyboard.flat().length, 6);
  assert.equal(activeMenu.keyboard[0][0].text, keyboards.MENU_KEYS.periodEnd.fa);
  assert.equal(keyboards.matchMenuKey(activeMenu.keyboard[0][0].text), 'periodEnd');
  assert.equal(keyboards.matchMenuKey(keyboards.MENU_KEYS.guide.fa), 'guide');
  assert.equal(keyboards.matchMenuKey(keyboards.MENU_KEYS.cycleHistory.fa), 'cycleHistory');
});

test('User Flow — All new interactive keyboards pass <= 64 byte and router checks', () => {
  const newKeyboards = [
    keyboards.welcomeKeyboard('en'),
    keyboards.welcomeKeyboard('fa'),
    keyboards.statusActionKeyboard({ lang: 'en', predictionsPaused: true }, null),
    keyboards.statusActionKeyboard({ lang: 'fa', predictionsPaused: false }, { id: 1 }),
    keyboards.statsActionKeyboard('en'),
    keyboards.guideKeyboard('en'),
    keyboards.guideKeyboard('fa'),
    keyboards.privacyHubKeyboard('en'),
    keyboards.postpartumSetupKeyboard('en'),
    keyboards.cancelPromptKeyboard('prompt:cancel', 'en'),
    keyboards.settingsKeyboard({ lang: 'fa', pushOn: true, discreet: true, isPregnant: false }),
  ];

  for (const kb of newKeyboards) {
    for (const btn of kb.inline_keyboard.flat()) {
      assert(Buffer.byteLength(btn.callback_data, 'utf8') <= 64, `Too long: ${btn.callback_data}`);
      assert(canRouteCallback(btn.callback_data), `Unroutable callback: ${btn.callback_data}`);
    }
  }
});

test('User Flow — Cards render postpartum mode, progress bar, guide tabs, stats, and privacy hub', () => {
  const postpartumUser = {
    id: 1,
    lang: 'en',
    mode: 'postpartum',
    postpartumDate: '2026-10-01',
    predictionsPaused: true,
  };
  const postCard = formatHomeCard(postpartumUser, [], null, '2026-12-13');
  assert(postCard.text.includes('Postpartum Recovery'));
  assert(postCard.text.includes('10 weeks, 3 days'));

  const trackingCard = formatHomeCard(
    { id: 2, lang: 'en', mode: 'tracking', typicalCycleLength: 28 },
    [{ id: 1, startDate: '2026-12-01', endDate: '2026-12-05' }],
    null,
    '2026-12-14',
  );
  assert(trackingCard.text.includes('<b>Day 14</b>'));
  assert(trackingCard.text.includes('Typical cycle: ~28 days'));
  assert(trackingCard.text.includes('▓▓▓▓▓░░░░░ (50%)'));

  const statusView = formatStatusView({ id: 3, lang: 'en', predictionsPaused: true }, [{ startDate: '2026-12-01' }], '2026-12-13');
  assert(statusView.reply_markup.inline_keyboard.flat().some((b) => b.callback_data === 'menu:resume_predictions'));

  const statsCard = formatStatsCard({ id: 3, lang: 'en' }, [
    { startDate: '2026-10-01' },
    { startDate: '2026-10-29' },
    { startDate: '2026-11-26' },
  ]);
  assert(statsCard.text.includes('Trend Sparkline'));

  assert(formatGuideCard('predictions', 'en').text.includes('Orbit learns'));
  assert(formatGuideCard('overview', 'fa').text.includes('راهنمای سریع'));
  assert(formatPrivacyHubCard({ lang: 'en' }).reply_markup.inline_keyboard.flat().some((b) => b.callback_data === 'menu:export'));
});

test('User Flow — Daily Log callback passes string text (not [object Object]) and preserves full keyboard', async () => {
  const mockDb = createInMemoryDbMock({
    users: [{ id: 1, tgId: 5001, tz: 'UTC', lang: 'en', consentAt: '2026-01-01T00:00:00Z', onboardingStep: 'done' }],
  });

  const origDb = { select: db.select, insert: db.insert, update: db.update, delete: db.delete };
  const editedCalls = [];

  db.select = mockDb.select;
  db.insert = mockDb.insert;
  db.update = mockDb.update;
  db.delete = mockDb.delete;
  api.answerCallbackQuery = async () => true;
  api.sendMessage = async (p) => p;
  api.editMessageText = async (p) => {
    editedCalls.push(p);
    return p;
  };

  try {
    await callbackHandler(
      {
        id: 'cb1',
        from: { id: 5001 },
        data: 'logflow_2026-12-13_medium',
        message: { chat: { id: 5001, type: 'private' }, message_id: 10 },
      },
      { update: { update_id: 901 } },
    );

    assert.equal(editedCalls.length, 1);
    assert.equal(typeof editedCalls[0].text, 'string');
    assert(!editedCalls[0].text.includes('[object Object]'));
    assert(/medium/i.test(editedCalls[0].text));
    const callbacks = editedCalls[0].reply_markup.inline_keyboard.flat().map((b) => b.callback_data);
    assert(callbacks.some((c) => c.startsWith('log_flow:')));
    assert(callbacks.some((c) => c.startsWith('log_symptoms:')));
    assert(callbacks.some((c) => c.startsWith('log_mood:')));
    assert(callbacks.some((c) => c.startsWith('log_note_prompt:')));
  } finally {
    Object.assign(db, origDb);
    delete api.answerCallbackQuery;
    delete api.sendMessage;
    delete api.editMessageText;
  }
});

test('User Flow — Quick capture preserves existing daily log fields, language toggle works, and menu clears FSM', async () => {
  const today = new Date().toISOString().slice(0, 10);
  const parsed = parseQuickCapture('cramps 3/5 today note: slept 8h <evening>', today);
  assert.equal(parsed.dailyLog.flow, undefined);
  assert.equal(parsed.dailyLog.mood, undefined);
  assert(parsed.summaryLines.join('\n').includes('&lt;evening&gt;'));

  const mockDb = createInMemoryDbMock({
    users: [{ id: 1, tgId: 6001, tz: 'UTC', lang: 'en', consentAt: '2026-01-01T00:00:00Z', onboardingStep: 'fsm:awaiting_note:{"logDate":"' + today + '"}' }],
    daily_logs: [{ id: 7, userId: 1, logDate: today, flow: 'heavy', symptoms: ['headache'], mood: 'calm', note: 'morning' }],
  });

  const origDb = { select: db.select, insert: db.insert, update: db.update, delete: db.delete };
  const sentMessages = [];

  db.select = mockDb.select;
  db.insert = mockDb.insert;
  db.update = mockDb.update;
  db.delete = mockDb.delete;
  api.sendMessage = async (p) => {
    sentMessages.push(p);
    return p;
  };
  api.editMessageText = async (p) => p;
  api.answerCallbackQuery = async () => true;

  try {
    // 1. Tapping persistent menu Guide while in awaiting_note clears FSM and opens Guide
    await messageHandler(
      { chat: { id: 6001, type: 'private' }, from: { id: 6001 }, text: keyboards.MENU_KEYS.guide.en },
      { update: { update_id: 902 } },
    );
    assert.equal(mockDb.store.users[0].onboardingStep, 'done');
    assert(sentMessages.some((m) => m.text.includes('Orbit Quick Guide')));

    // 2. Quick capture confirm preserves earlier flow ('heavy'), mood ('calm'), and merges symptoms
    await messageHandler(
      { chat: { id: 6001, type: 'private' }, from: { id: 6001 }, text: 'cramps today' },
      { update: { update_id: 903 } },
    );
    await callbackHandler(
      {
        id: 'cb2',
        from: { id: 6001 },
        data: 'quick_log:confirm',
        message: { chat: { id: 6001, type: 'private' }, message_id: 22 },
      },
      { update: { update_id: 904 } },
    );

    const savedLog = mockDb.store.daily_logs[0];
    assert.equal(savedLog.flow, 'heavy');
    assert.equal(savedLog.mood, 'calm');
    assert(savedLog.symptoms.includes('headache'));
    assert(savedLog.symptoms.includes('cramps'));

    // 3. Language toggle updates persistent menu bar to Persian
    await callbackHandler(
      {
        id: 'cb3',
        from: { id: 6001 },
        data: 'set:lang',
        message: { chat: { id: 6001, type: 'private' }, message_id: 23 },
      },
      { update: { update_id: 905 } },
    );
    assert.equal(mockDb.store.users[0].lang, 'fa');
    assert(sentMessages.some((m) => m.reply_markup?.keyboard?.[0]?.[0]?.text === keyboards.MENU_KEYS.periodStart.fa));
  } finally {
    Object.assign(db, origDb);
    delete api.sendMessage;
    delete api.editMessageText;
    delete api.answerCallbackQuery;
  }
});

test('User Flow — Clue 7-step onboarding completes directly into 1-message 6-button Home', async () => {
  const mockDb = createInMemoryDbMock({ users: [] });
  const origDb = { select: db.select, insert: db.insert, update: db.update, delete: db.delete };
  const sentMessages = [];
  const editedCalls = [];

  db.select = mockDb.select;
  db.insert = mockDb.insert;
  db.update = mockDb.update;
  db.delete = mockDb.delete;
  api.sendMessage = async (p) => {
    sentMessages.push(p);
    return p;
  };
  api.editMessageText = async (p) => {
    editedCalls.push(p);
    return p;
  };
  api.deleteMessage = async () => true;
  api.answerCallbackQuery = async () => true;

  const tap = async (data, updateId) => {
    await callbackHandler(
      { id: `cb_${updateId}`, from: { id: 7001 }, data, message: { chat: { id: 7001, type: 'private' }, message_id: 1 } },
      { update: { update_id: updateId } },
    );
  };

  try {
    // Screen 1: /start -> "Are you using Orbit for yourself?"
    await messageHandler(
      { chat: { id: 7001, type: 'private' }, from: { id: 7001 }, text: '/start' },
      { update: { update_id: 950 } },
    );
    assert.equal(sentMessages.length, 1);
    const screen1Buttons = sentMessages[0].reply_markup.inline_keyboard.flat();
    assert(screen1Buttons.some((b) => b.callback_data === 'ob:self:yes'));
    assert(screen1Buttons.some((b) => b.callback_data === 'ob:self:partner'));

    // Yes, for myself -> Screen 2 (Goals)
    await tap('ob:self:yes', 951);
    assert.equal(mockDb.store.users[0].onboardingStep, 'clue_goals');
    assert.ok(mockDb.store.users[0].consentAt);

    // Multi-select goals -> Next -> Screen 3 (Frequency)
    await tap('ob:goal:period_timing', 952);
    await tap('ob:goal:track_symptoms', 953);
    assert.deepEqual(mockDb.store.users[0].goals, ['period_timing', 'track_symptoms']);
    await tap('ob:goal:next', 954);
    assert.equal(mockDb.store.users[0].onboardingStep, 'clue_freq');

    // Screen 3: Regular -> Screen 4 (Track categories)
    await tap('ob:freq:regular', 955);
    assert.equal(mockDb.store.users[0].periodFrequency, 'regular');
    assert.equal(mockDb.store.users[0].onboardingStep, 'clue_track');

    // Screen 4: Multi-select PMS + Energy -> Next -> Screen 5 (Bleed days)
    await tap('ob:track:pms', 956);
    await tap('ob:track:energy', 957);
    assert.deepEqual(mockDb.store.users[0].trackingCategories, ['pms', 'energy']);
    await tap('ob:track:next', 958);
    assert.equal(mockDb.store.users[0].onboardingStep, 'clue_bleed_days');

    // Screen 5: 5 days -> Next -> Screen 6 (Birth control)
    await tap('ob:bleed:5', 959);
    assert.equal(mockDb.store.users[0].typicalPeriodLength, 5);
    await tap('ob:bleed:next', 960);
    assert.equal(mockDb.store.users[0].onboardingStep, 'clue_bc');

    // Screen 6: Copper IUD (non-hormonal, keeps tracking mode) -> Next -> Timezone
    await tap('ob:bc:copper_iud', 961);
    assert.equal(mockDb.store.users[0].contraceptionType, 'copper_iud');
    await tap('ob:bc:next', 962);
    assert.equal(mockDb.store.users[0].mode, 'tracking');
    assert.equal(mockDb.store.users[0].onboardingStep, 'timezone_cities');

    // Timezone -> Screen 7 (Period reminder preview)
    await tap('ob:tz_skip', 963);
    assert.equal(mockDb.store.users[0].onboardingStep, 'clue_reminder');

    // Customize reminder option & turn on -> Period date step
    await tap('ob:rem_opt:days', 964);
    assert.equal(mockDb.store.users[0].remindDaysBefore, 2);
    await tap('ob:remind:yes', 965);
    assert.equal(mockDb.store.users[0].remindersOn, true);
    assert.equal(mockDb.store.users[0].pushOn, true);
    assert.equal(mockDb.store.users[0].onboardingStep, 'period_date');

    // Log Today -> Cycle Length -> 28 -> Done (1 summary message with 6-button persistent menu)
    sentMessages.length = 0;
    await tap('ob:pdate:today', 966);
    assert.equal(mockDb.store.users[0].onboardingStep, 'cycle_length');

    await tap('ob:clen:28', 967);
    assert.equal(mockDb.store.users[0].lang, 'fa');
    assert.equal(mockDb.store.users[0].typicalCycleLength, 28);
    assert.equal(mockDb.store.users[0].onboardingStep, 'done');
    assert.equal(sentMessages.length, 1);
    assert.equal(sentMessages[0].reply_markup.keyboard.flat().length, 6);
    assert.equal(sentMessages[0].reply_markup.keyboard[0][0].text, keyboards.MENU_KEYS.periodEnd.fa);
  } finally {
    Object.assign(db, origDb);
    delete api.sendMessage;
    delete api.editMessageText;
    delete api.deleteMessage;
    delete api.answerCallbackQuery;
  }
});

test('User Flow — Partner sharing codes & expanded Clue Daily Log categories (EN/FA)', async () => {
  const mockDb = createInMemoryDbMock({
    users: [
      {
        id: 101,
        tgId: 8001,
        tz: 'UTC',
        lang: 'en',
        consentAt: '2026-12-01T10:00:00Z',
        onboardingStep: 'done',
        mode: 'tracking',
        remindersOn: true,
        fertileMsgsOn: false,
      },
      {
        id: 102,
        tgId: 8002,
        tz: 'Asia/Tehran',
        lang: 'fa',
        onboardingStep: 'welcome',
      },
    ],
    periods: [
      { id: 1, userId: 101, startDate: '2026-12-01', endDate: '2026-12-05', isApproximate: false },
    ],
  });
  const origDb = { select: db.select, insert: db.insert, update: db.update, delete: db.delete };
  const sentMessages = [];
  const editedCalls = [];

  db.select = mockDb.select;
  db.insert = mockDb.insert;
  db.update = mockDb.update;
  db.delete = mockDb.delete;
  api.sendMessage = async (p) => {
    sentMessages.push(p);
    return p;
  };
  api.editMessageText = async (p) => {
    editedCalls.push(p);
    return p;
  };
  api.answerCallbackQuery = async () => true;

  try {
    // 1. Owner creates a Partner Share Code via callback
    await callbackHandler(
      { id: 'p1', from: { id: 8001 }, data: 'partner:create', message: { chat: { id: 8001, type: 'private' }, message_id: 10 } },
      { update: { update_id: 970 } },
    );
    assert.equal(mockDb.store.partner_shares.length, 1);
    const shareCode = mockDb.store.partner_shares[0].code;
    assert(shareCode.startsWith('ORBIT-'));

    // 2. Partner selects Screen 1 Option 2 & submits the code (in Persian!)
    await callbackHandler(
      { id: 'p2', from: { id: 8002 }, data: 'ob:self:partner', message: { chat: { id: 8002, type: 'private' }, message_id: 20 } },
      { update: { update_id: 971 } },
    );
    assert.equal(mockDb.store.users[1].onboardingStep, 'partner_code');

    sentMessages.length = 0;
    await messageHandler(
      { chat: { id: 8002, type: 'private' }, from: { id: 8002 }, text: shareCode },
      { update: { update_id: 972 } },
    );
    assert.equal(mockDb.store.users[1].onboardingStep, 'partner_view');
    assert.equal(sentMessages.length, 1);
    assert(sentMessages[0].text.includes('نمای چرخه اشتراک‌گذاری‌شده'));
    // Partner view hides private daily details
    assert(!sentMessages[0].text.includes('خونریزی'));

    // 3. Owner logs Energy, Skin, PMS, and Sex life
    await callbackHandler(
      { id: 'l1', from: { id: 8001 }, data: 'logenergy_2026-12-14_high', message: { chat: { id: 8001, type: 'private' }, message_id: 11 } },
      { update: { update_id: 973 } },
    );
    await callbackHandler(
      { id: 'l2', from: { id: 8001 }, data: 'logskin_2026-12-14_acne', message: { chat: { id: 8001, type: 'private' }, message_id: 11 } },
      { update: { update_id: 974 } },
    );
    await callbackHandler(
      { id: 'l3', from: { id: 8001 }, data: 'logpms_2026-12-14_bloating', message: { chat: { id: 8001, type: 'private' }, message_id: 11 } },
      { update: { update_id: 975 } },
    );
    await callbackHandler(
      { id: 'l4', from: { id: 8001 }, data: 'logsex_2026-12-14_protected', message: { chat: { id: 8001, type: 'private' }, message_id: 11 } },
      { update: { update_id: 976 } },
    );
    assert.equal(mockDb.store.daily_logs.length, 1);
    assert.equal(mockDb.store.daily_logs[0].energyLevel, 'high');
    assert.equal(mockDb.store.daily_logs[0].skinCondition, 'acne');
    assert.deepEqual(mockDb.store.daily_logs[0].pmsSymptoms, ['bloating']);
    assert.equal(mockDb.store.daily_logs[0].sexActivity, 'protected');

    const cardFa = formatDailyLogCard('2026-12-14', mockDb.store.daily_logs[0], 'fa');
    assert(cardFa.text.includes('انرژی بالا'));
    assert(cardFa.text.includes('جوش'));
    assert(cardFa.text.includes('نفخ'));
    assert(cardFa.text.includes('محافظت‌شده'));

    // 4. Owner revokes share code -> Partner refresh confirms revoked
    await callbackHandler(
      { id: 'p3', from: { id: 8001 }, data: 'partner:revoke', message: { chat: { id: 8001, type: 'private' }, message_id: 12 } },
      { update: { update_id: 977 } },
    );
    assert.equal(mockDb.store.partner_shares.length, 0);

    editedCalls.length = 0;
    await callbackHandler(
      { id: 'p4', from: { id: 8002 }, data: 'partner:refresh', message: { chat: { id: 8002, type: 'private' }, message_id: 21 } },
      { update: { update_id: 978 } },
    );
    assert(editedCalls[0].text.includes('لغو شده است'));
  } finally {
    Object.assign(db, origDb);
    delete api.sendMessage;
    delete api.editMessageText;
    delete api.answerCallbackQuery;
  }
});

test('User Flow — Complete Persian (fa) localization across cards, keyboards, NLP, timezone, and banners', () => {
  // 1. Persian city lookup
  assert.equal(resolveCityToTimezone('تهران'), 'Asia/Tehran');
  assert.equal(resolveCityToTimezone('دبی'), 'Asia/Dubai');
  assert.equal(resolveCityToTimezone('لندن'), 'Europe/London');

  // 2. Persian NLP quick capture
  const faParsed = parseQuickCapture('دیروز شروع پریود، خونریزی شدید، دل درد ۳/۵، آرام یادداشت: استراحت', '2026-12-13', 'fa');
  assert.equal(faParsed.isMatch, true);
  assert.equal(faParsed.date, '2026-12-12');
  assert.equal(faParsed.periodAction, 'start');
  assert.equal(faParsed.dailyLog.flow, 'heavy');
  assert.equal(faParsed.dailyLog.painLevel, 3);
  assert.equal(faParsed.dailyLog.mood, 'calm');
  assert.equal(faParsed.dailyLog.note, 'استراحت');
  assert(faParsed.dailyLog.symptoms.includes('cramps'));
  assert(faParsed.summaryLines.some((l) => l.includes('خونریزی')));
  assert(faParsed.summaryLines.some((l) => l.includes('شدید')));

  // 3. Persian cards render without English fallback labels
  const faUser = {
    id: 10,
    lang: 'fa',
    mode: 'tracking',
    typicalCycleLength: 28,
    remindersOn: true,
    fertileMsgsOn: true,
  };
  const periods = [
    { id: 1, startDate: '2026-10-01', endDate: '2026-10-05', isApproximate: false },
    { id: 2, startDate: '2026-10-29', endDate: '2026-11-02', isApproximate: false },
    { id: 3, startDate: '2026-11-26', endDate: '2026-11-30', isApproximate: false },
  ];
  const todayLog = {
    flow: 'medium',
    symptoms: ['cramps', 'headache'],
    mood: 'calm',
    painLevel: 2,
    cervicalMucus: 'creamy',
    note: 'حالم بهتره',
  };

  const homeFa = formatHomeCard(faUser, periods, todayLog, '2026-12-13');
  assert(homeFa.text.includes('خانه · Orbit'));
  assert(homeFa.text.includes('وضعیت چرخه'));
  assert(homeFa.text.includes('گزارش امروز'));
  assert(homeFa.text.includes('متوسط'));
  assert(homeFa.text.includes('دل‌درد، سردرد'));
  assert(!homeFa.text.includes('Cycle Status'));
  assert(!homeFa.text.includes('Estimate only'));

  const dailyFa = formatDailyLogCard('2026-12-13', todayLog, 'fa');
  assert(dailyFa.text.includes('گزارش روزانه'));
  assert(dailyFa.text.includes('متوسط (۲/۵)'));
  assert(dailyFa.text.includes('کرمی'));
  assert(!dailyFa.text.includes('Tap any field'));

  const statusFa = formatStatusView(faUser, periods, '2026-12-13');
  assert(statusFa.text.includes('وضعیت چرخه'));
  assert(statusFa.text.includes('سطح اطمینان'));
  assert(!statusFa.text.includes('Next period expected'));

  const statsFa = formatStatsCard(faUser, periods);
  assert(statsFa.text.includes('آمار و تنوع چرخه'));
  assert(statsFa.text.includes('نمودار روند'));
  assert(!statsFa.text.includes('Tracked cycles'));

  const histFa = formatHistoryCard(periods, '2026-12-13', 0, 'fa');
  assert(histFa.text.includes('تاریخچه و سوابق چرخه'));
  assert(!histFa.text.includes('Past Periods'));

  const detailFa = formatPeriodDetailCard(periods[0], 'fa');
  assert(detailFa.text.includes('جزئیات دوره ثبت‌شده'));
  assert(!detailFa.text.includes('Start Date:'));

  const delConfirmFa = formatPeriodDeleteConfirmCard(periods[0], 'fa');
  assert(delConfirmFa.text.includes('حذف دوره ثبت‌شده'));
  assert(!delConfirmFa.text.includes('Are you sure'));

  assert(formatModesCard(faUser).text.includes('حالت‌های ردیابی'));
  assert(formatContraceptionSelectCard(faUser).text.includes('انتخاب روش پیشگیری'));
  assert(formatPregnancySetupCard(faUser, true).text.includes('راه‌اندازی حالت بارداری'));
  assert(formatPostpartumSetupCard(faUser).text.includes('راه‌اندازی حالت پس از زایمان'));
  assert(formatPushConsentCard('fa').text.includes('اعلان‌های خودکار'));

  // 4. Persian banners
  const modeBannerFa = getModeBanner({ lang: 'fa', mode: 'perimenopause' });
  assert(modeBannerFa.includes('حالت پیش‌یائسگی'));
  const catchUpFa = getCatchUpBanners(
    { lang: 'fa', remindersOn: true, isPregnant: false, predictionsPaused: false },
    { isLate: true, daysLate: 2, nextPeriodRange: { start: new Date('2026-12-08T00:00:00Z'), end: new Date('2026-12-11T00:00:00Z') } },
    '2026-12-13',
  );
  assert.equal(catchUpFa.length, 1);
  assert(catchUpFa[0].text.includes('یادآور پریود'));

  // 5. Persian keyboards stay <= 64 bytes & routable
  const faKeyboards = [
    keyboards.calendarKeyboard(2026, 12, '2026-12-13', 'fa'),
    keyboards.citySelectionKeyboard('fa'),
    keyboards.symptomsKeyboard('2026-12-13', ['cramps'], 'fa'),
    keyboards.moodKeyboard('2026-12-13', 'calm', 'fa'),
    keyboards.dailyLogMenuKeyboard('2026-12-13', todayLog, 'fa'),
    keyboards.modesMenuKeyboard('tracking', 'fa'),
    keyboards.contraceptionTypeKeyboard('combined_pill', 'fa'),
    keyboards.clueGoalsKeyboard(['period_timing'], 'fa'),
    keyboards.clueFreqKeyboard('regular', 'fa'),
    keyboards.clueTrackCategoriesKeyboard(['flow', 'pms', 'energy'], 'fa'),
    keyboards.clueBleedDaysKeyboard(5, 'fa'),
    keyboards.clueBirthControlKeyboard('copper_iud', 'fa'),
    keyboards.clueReminderPreviewKeyboard({ lang: 'fa', remindDaysBefore: 1, remindTime: '12:00', discreet: true }),
    keyboards.pmsKeyboard('2026-12-13', ['bloating'], 'fa'),
    keyboards.energyKeyboard('2026-12-13', 'high', 'fa'),
    keyboards.skinKeyboard('2026-12-13', 'clear', 'fa'),
    keyboards.sexActivityKeyboard('2026-12-13', 'protected', 'fa'),
    keyboards.partnerViewerKeyboard('fa'),
  ];
  assert(faKeyboards[0].inline_keyboard[0][0].text.includes('آذر'));
  assert.equal(faKeyboards[0].inline_keyboard[1][0].text, 'ش');
  assert(faKeyboards[1].inline_keyboard.flat().some((b) => b.text.includes('تهران')));
  assert(faKeyboards[2].inline_keyboard.flat().some((b) => b.text.includes('دل‌درد')));
  assert(faKeyboards[3].inline_keyboard.flat().some((b) => b.text.includes('آرام')));
  for (const kb of faKeyboards) {
    for (const btn of kb.inline_keyboard.flat()) {
      assert(Buffer.byteLength(btn.callback_data, 'utf8') <= 64);
      assert(canRouteCallback(btn.callback_data));
    }
  }
});
