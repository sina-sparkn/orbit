// tests_tgcloud/status_feel_forecast.test.js — Integration tests for Parts B, C, D, E, F.

import test from 'node:test';
import assert from 'node:assert/strict';
import module from 'node:module';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const sdkDbUrl = pathToFileURL(path.resolve('node_modules/sdk/db.js')).href;

module.registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === 'sdk') {
      return { shortCircuit: true, url: 'mock://orbit-sdk-status' };
    }
    return nextResolve(specifier, context);
  },
  load(url, context, nextLoad) {
    if (url === 'mock://orbit-sdk-status') {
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
              this.description = message;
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

const { api, db, BotApiError } = await import('sdk');
const { default: messageHandler } = await import('../tgcloud/handlers/message.js');
const { default: callbackHandler } = await import('../tgcloud/handlers/callback_query.js');
const {
  formatStatusPhotoCaption,
  formatStatsCard,
  safeShowScreen,
} = await import('../tgcloud/lib/ui.js');
const { feelKeyboard } = await import('../tgcloud/lib/keyboards.js');
const { FEEL_OPTIONS } = await import('../tgcloud/lib/i18n.js');
const { canRouteCallback } = await import('../tgcloud/lib/callback_router.js');
const { parseQuickCapture } = await import('../tgcloud/lib/nlp.js');

function createInMemoryDbMock(seed = {}) {
  const store = {
    users: [...(seed.users || [])],
    periods: [...(seed.periods || [])],
    daily_logs: [...(seed.daily_logs || [])],
    processed_updates: [...(seed.processed_updates || [])],
    partner_shares: [...(seed.partner_shares || [])],
  };
  let nextId = 300;
  let dailyLogWriteCount = 0;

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
    get dailyLogWrites() { return dailyLogWriteCount; },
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
        if (table._name === 'daily_logs') dailyLogWriteCount++;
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
            if (table._name === 'daily_logs') dailyLogWriteCount++;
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

function stripHtmlTags(html) {
  return String(html).replace(/<[^>]*>/g, '');
}

test('Part B & C — Status photo animation, fallback handling, caption <= 1024 chars, and 6-button layout', async () => {
  // 1. Worst-case captions in en and fa (including late period) stay <= 1024 plain chars
  for (const lang of ['en', 'fa']) {
    for (const [startDate, todayStr] of [
      ['2026-11-09', '2026-11-15'],
      ['2026-09-01', '2026-11-15'], // very late period
    ]) {
      const { caption, reply_markup } = formatStatusPhotoCaption(
        { id: 1, lang, typicalCycleLength: 30, typicalPeriodLength: 5, fertileMsgsOn: true },
        [{ id: 1, startDate, endDate: null }],
        todayStr,
      );
      const plainLen = stripHtmlTags(caption).length;
      assert(plainLen <= 1024, `Caption exceeded 1024 chars (${plainLen}) for ${lang}/${startDate}`);
      assert(!caption.includes('Recent Periods'), 'Recent Periods must not appear in status photo caption');
      assert(caption.includes('Estimates only') || caption.includes('تخمینی'), 'Caption must include estimates footer');
      assert.equal(reply_markup.inline_keyboard.length, 3);
      assert(reply_markup.inline_keyboard.every((r) => r.length === 2));
      for (const btn of reply_markup.inline_keyboard.flat()) {
        assert(Buffer.byteLength(btn.callback_data, 'utf8') <= 64);
        assert(canRouteCallback(btn.callback_data));
      }
    }
  }

  // Stats card now carries Recent Periods
  const stats = formatStatsCard({ id: 1, lang: 'en' }, [
    { startDate: '2026-10-01', endDate: '2026-10-05' },
    { startDate: '2026-10-30', endDate: '2026-11-03' },
  ]);
  assert(stats.text.includes('Recent Periods'));

  // 2. Animation flow + error fallbacks
  const mockDb = createInMemoryDbMock({
    users: [{
      id: 1,
      tgId: 501,
      tz: 'UTC',
      lang: 'en',
      consentAt: '2026-01-01T00:00:00Z',
      onboardingStep: 'done',
      typicalCycleLength: 30,
      typicalPeriodLength: 5,
      mode: 'tracking',
    }],
    periods: [{ id: 10, userId: 1, startDate: '2026-11-09', endDate: '2026-11-13' }],
  });

  const origDb = { select: db.select, insert: db.insert, update: db.update, delete: db.delete };
  db.select = mockDb.select;
  db.insert = mockDb.insert;
  db.update = mockDb.update;
  db.delete = mockDb.delete;

  const actions = [];
  const photosSent = [];
  const mediaEdits = [];
  const messagesSent = [];
  const deleted = [];

  try {
    api.sendChatAction = async (p) => { actions.push(p.action); return true; };
    api.sendPhoto = async (p) => { photosSent.push(p); return { message_id: 777 }; };
    api.editMessageMedia = async (p) => { mediaEdits.push(p); return { ok: true }; };
    api.sendMessage = async (p) => { messagesSent.push(p); return { message_id: 888 }; };
    api.deleteMessage = async (p) => { deleted.push(p.message_id); return true; };
    api.answerCallbackQuery = async () => true;

    // Normal animation via /status
    await messageHandler(
      { from: { id: 501 }, chat: { id: 501, type: 'private' }, text: '/status' },
      { update: { update_id: 1 } },
    );
    assert(actions.includes('upload_photo'));
    assert.equal(photosSent.length, 1);
    assert(photosSent[0].caption.includes('Building your cycle'));
    assert.equal(photosSent[0].reply_markup, undefined);
    assert.equal(mediaEdits.length, 3); // 0.5, 0.75, 1.0
    const finalCall = mediaEdits[2];
    assert(finalCall.media.caption.includes('Current Cycle Status'));
    assert.equal(finalCall.reply_markup.inline_keyboard.flat().length, 6);

    // Tap status from a Home text message -> deletes old text message cleanly
    await callbackHandler(
      {
        id: 'cb-home-to-status',
        from: { id: 501 },
        message: { chat: { id: 501, type: 'private' }, message_id: 321, text: 'Orbit Home' },
        data: 'menu:status',
      },
      { update: { update_id: 2 } },
    );
    assert(deleted.includes(321), 'Originating Home text message must be deleted after sending status photo');

    // Intermediate frame 429 skips remaining intermediate frames directly to final frame once
    for (const err of [
      new BotApiError('Too Many Requests: retry after 3', 429),
      new BotApiError('Bad Request: message is not modified', 400),
      new BotApiError('Bad Request: message to edit not found', 400),
    ]) {
      mediaEdits.length = 0;
      messagesSent.length = 0;
      let editCalls = 0;
      api.editMessageMedia = async (p) => {
        editCalls++;
        mediaEdits.push(p);
        if (editCalls === 1) throw err;
        return { ok: true };
      };
      await callbackHandler(
        {
          id: `cb-err-${err.message}`,
          from: { id: 501 },
          message: { chat: { id: 501, type: 'private' }, message_id: 400, photo: [{ file_id: 'x' }] },
          data: 'menu:status',
        },
        { update: { update_id: 10 + Math.random() } },
      );
      assert.equal(mediaEdits.length, 2, `Should jump directly from failed frame to final frame (${err.message})`);
      assert(mediaEdits[1].media.caption.includes('Current Cycle Status'));
      assert.equal(messagesSent.length, 0);
    }

    // If final frame edit ALSO fails, deletes half-built photo and sends text status fallback (no stuck Building caption)
    messagesSent.length = 0;
    deleted.length = 0;
    api.editMessageMedia = async () => {
      throw new BotApiError('Too Many Requests: retry after 5', 429);
    };
    await callbackHandler(
      {
        id: 'cb-final-fail',
        from: { id: 501 },
        message: { chat: { id: 501, type: 'private' }, message_id: 401, text: 'Home' },
        data: 'menu:status',
      },
      { update: { update_id: 20 } },
    );
    assert(deleted.includes(777), 'Half-built photo message must be deleted when final edit fails');
    assert.equal(messagesSent.length, 1);
    assert(messagesSent[0].text.includes('Cycle Status'));
    assert(!messagesSent[0].text.includes('Building your cycle'));

    // Pregnancy mode keeps text card with no sendPhoto call
    photosSent.length = 0;
    messagesSent.length = 0;
    mockDb.store.users[0].mode = 'pregnancy';
    mockDb.store.users[0].isPregnant = true;
    mockDb.store.users[0].predictionsPaused = true;
    await messageHandler(
      { from: { id: 501 }, chat: { id: 501, type: 'private' }, text: '/status' },
      { update: { update_id: 21 } },
    );
    assert.equal(photosSent.length, 0);
    assert.equal(messagesSent.length, 1);
    assert(messagesSent[0].text.includes('Pregnancy'));
  } finally {
    Object.assign(db, origDb);
    delete api.sendChatAction;
    delete api.sendPhoto;
    delete api.editMessageMedia;
    delete api.sendMessage;
    delete api.deleteMessage;
    delete api.answerCallbackQuery;
  }
});

test('Part C — safeShowScreen and photo-message navigation never call editMessageText or leave stale photos', async () => {
  const sent = [];
  const editedText = [];
  const deleted = [];

  api.sendMessage = async (p) => { sent.push(p); return { message_id: 901 }; };
  api.editMessageText = async (p) => { editedText.push(p); return { ok: true }; };
  api.deleteMessage = async (p) => { deleted.push(p.message_id); return true; };
  api.answerCallbackQuery = async () => true;

  const mockDb = createInMemoryDbMock({
    users: [{
      id: 1,
      tgId: 502,
      tz: 'UTC',
      lang: 'en',
      consentAt: '2026-01-01T00:00:00Z',
      onboardingStep: 'done',
      typicalCycleLength: 28,
      mode: 'tracking',
    }],
    periods: [{ id: 1, userId: 1, startDate: '2026-11-01', endDate: '2026-11-05' }],
  });
  const origDb = { select: db.select, insert: db.insert, update: db.update, delete: db.delete };
  db.select = mockDb.select;
  db.insert = mockDb.insert;
  db.update = mockDb.update;
  db.delete = mockDb.delete;

  try {
    // Direct helper check on photo message
    await safeShowScreen(502, { message_id: 55, photo: [{ file_id: 'abc' }] }, 'Next screen', { inline_keyboard: [] });
    assert.equal(editedText.length, 0);
    assert.equal(sent.length, 1);
    assert.deepEqual(deleted, [55]);

    // Test every callback reachable from the status photo keyboard
    const reachable = ['menu:period_start', 'menu:feel', 'menu:forecast', 'phase:info', 'menu:stats', 'menu:settings'];
    let uid = 100;
    for (const cbData of reachable) {
      sent.length = 0;
      editedText.length = 0;
      deleted.length = 0;
      await callbackHandler(
        {
          id: `cb-${uid}`,
          from: { id: 502 },
          message: { chat: { id: 502, type: 'private' }, message_id: 600 + uid, photo: [{ file_id: 'photo-id' }] },
          data: cbData,
        },
        { update: { update_id: uid } },
      );
      assert.equal(editedText.length, 0, `${cbData} must NOT call editMessageText on a photo message`);
      assert.equal(sent.length, 1, `${cbData} must send the replacement text screen`);
      assert(deleted.includes(600 + uid), `${cbData} must delete the old photo message`);
      uid++;
    }
  } finally {
    Object.assign(db, origDb);
    delete api.sendMessage;
    delete api.editMessageText;
    delete api.deleteMessage;
    delete api.answerCallbackQuery;
  }
});

test('Part D & E — Stateless bitmask symptom logger preserves legacy symptoms, obeys consent, and renders confirmation', async () => {
  const todayStr = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'UTC',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date());
  const ymd = todayStr.replace(/-/g, '');

  const mockDb = createInMemoryDbMock({
    users: [{
      id: 1,
      tgId: 503,
      tz: 'UTC',
      lang: 'en',
      consentAt: '2026-01-01T00:00:00Z',
      onboardingStep: 'done',
      typicalCycleLength: 28,
      fertileMsgsOn: true,
      mode: 'tracking',
    }],
    periods: [{ id: 1, userId: 1, startDate: '2026-11-01', endDate: '2026-11-05' }],
    daily_logs: [{
      id: 9,
      userId: 1,
      logDate: todayStr,
      symptoms: ['tender breasts', 'tired'],
    }],
  });

  const origDb = { select: db.select, insert: db.insert, update: db.update, delete: db.delete };
  db.select = mockDb.select;
  db.insert = mockDb.insert;
  db.update = mockDb.update;
  db.delete = mockDb.delete;

  const markups = [];
  const edits = [];
  api.editMessageReplyMarkup = async (p) => { markups.push(p.reply_markup); return true; };
  api.editMessageText = async (p) => { edits.push(p); return true; };
  api.sendMessage = async (p) => { edits.push(p); return { message_id: 999 }; };
  api.answerCallbackQuery = async () => true;

  try {
    // Keyboard grid check: 3-column grid of 12 + [Save Log, Cancel]
    const kb = feelKeyboard(ymd, 0, 'en');
    assert.equal(kb.inline_keyboard.length, 5);
    assert.equal(kb.inline_keyboard[0].length, 3);
    assert.equal(kb.inline_keyboard[3].length, 3);
    assert.equal(kb.inline_keyboard[4].length, 2);

    // 1. Open How do you feel? -> pre-selects bit 1 (tired)
    await callbackHandler(
      {
        id: 'cb-f1',
        from: { id: 503 },
        message: { chat: { id: 503, type: 'private' }, message_id: 50, text: 'x' },
        data: 'menu:feel',
      },
      { update: { update_id: 1 } },
    );
    const openBtns = edits[0].reply_markup.inline_keyboard.flat();
    const tiredBtn = openBtns.find((b) => b.text.includes('Tired'));
    assert(tiredBtn.text.endsWith('✓'));
    assert.equal(tiredBtn.style, 'primary');
    assert.equal(mockDb.dailyLogWrites, 0, 'Opening feel picker must not write to DB');

    // 2. Toggle Cramps (idx 2) -> bitmask flips cleanly without DB write
    const crampsIdx = FEEL_OPTIONS.findIndex((o) => o.id === 'cramps');
    await callbackHandler(
      {
        id: 'cb-f2',
        from: { id: 503 },
        message: { chat: { id: 503, type: 'private' }, message_id: 50, text: 'x' },
        data: `feel:${ymd}:${1 << 1}:${crampsIdx}`,
      },
      { update: { update_id: 2 } },
    );
    assert.equal(mockDb.dailyLogWrites, 0, 'Toggling symptoms must be stateless with ZERO DB writes');
    const toggledMask = (1 << 1) | (1 << crampsIdx);
    const saveAfterToggle = markups[0].inline_keyboard.flat().find((b) => b.callback_data.startsWith('feel:save:'));
    assert.equal(saveAfterToggle.callback_data, `feel:save:${ymd}:${toggledMask}`);

    // 3. Save with callback date -> writes merged symptoms preserving legacy 'tender breasts'
    await callbackHandler(
      {
        id: 'cb-f3',
        from: { id: 503 },
        message: { chat: { id: 503, type: 'private' }, message_id: 50, text: 'x' },
        data: `feel:save:${ymd}:${toggledMask}`,
      },
      { update: { update_id: 3 } },
    );
    assert.equal(mockDb.dailyLogWrites, 1);
    assert.deepEqual(mockDb.store.daily_logs[0].symptoms, ['tender breasts', 'tired', 'cramps']);
    const confirmCall = edits[edits.length - 1];
    assert(confirmCall.text.includes('Logged for'));
    assert(confirmCall.text.includes('Tired'));
    assert(confirmCall.text.includes('Cramps'));
    assert(confirmCall.reply_markup.inline_keyboard.flat().some((b) => b.callback_data === `feel:edit:${ymd}`));

    // 4. Empty save writes nothing to DB and renders empty notice
    const prevWrites = mockDb.dailyLogWrites;
    await callbackHandler(
      {
        id: 'cb-f4',
        from: { id: 503 },
        message: { chat: { id: 503, type: 'private' }, message_id: 50, text: 'x' },
        data: `feel:save:${ymd}:0`,
      },
      { update: { update_id: 4 } },
    );
    assert.equal(mockDb.dailyLogWrites, prevWrites, 'Empty save must not write to DB');
    assert(edits[edits.length - 1].text.includes('Nothing selected - nothing saved.'));

    // 5. Consent gate blocks unconsented user from feel logging
    const unconsentedDb = createInMemoryDbMock({
      users: [{ id: 2, tgId: 504, tz: 'UTC', lang: 'en', consentAt: null, onboardingStep: 'privacy' }],
    });
    db.select = unconsentedDb.select;
    db.insert = unconsentedDb.insert;
    db.update = unconsentedDb.update;
    await callbackHandler(
      {
        id: 'cb-f5',
        from: { id: 504 },
        message: { chat: { id: 504, type: 'private' }, message_id: 51, text: 'x' },
        data: `feel:save:${ymd}:2`,
      },
      { update: { update_id: 5 } },
    );
    assert.equal(unconsentedDb.store.daily_logs.length, 0);

    // 6. NLP parses new FEEL_OPTIONS keywords
    const parsedEn = parseQuickCapture('bloated with cravings and brain fog today', todayStr, 'en');
    assert(parsedEn.dailyLog.symptoms.includes('bloating'));
    assert(parsedEn.dailyLog.symptoms.includes('cravings'));
    assert(parsedEn.dailyLog.symptoms.includes('brain_fog'));

    const parsedFa = parseQuickCapture('امروز هوس غذایی و مه‌ذهنی و پرانرژی دارم', todayStr, 'fa');
    assert(parsedFa.dailyLog.symptoms.includes('cravings'));
    assert(parsedFa.dailyLog.symptoms.includes('brain_fog'));
    assert(parsedFa.dailyLog.symptoms.includes('energetic'));
  } finally {
    Object.assign(db, origDb);
    delete api.editMessageReplyMarkup;
    delete api.editMessageText;
    delete api.sendMessage;
    delete api.answerCallbackQuery;
  }
});

test('Part F — Forecast calendar shows markers and nav; Phase info explains current phase', async () => {
  const mockDb = createInMemoryDbMock({
    users: [{
      id: 1,
      tgId: 505,
      tz: 'UTC',
      lang: 'en',
      consentAt: '2026-01-01T00:00:00Z',
      onboardingStep: 'done',
      typicalCycleLength: 28,
      mode: 'tracking',
    }],
    periods: [{ id: 1, userId: 1, startDate: '2026-11-01', endDate: '2026-11-05' }],
  });

  const origDb = { select: db.select, insert: db.insert, update: db.update, delete: db.delete };
  db.select = mockDb.select;
  db.insert = mockDb.insert;
  db.update = mockDb.update;

  const edits = [];
  api.editMessageText = async (p) => { edits.push(p); return true; };
  api.answerCallbackQuery = async () => true;

  try {
    await callbackHandler(
      {
        id: 'cb-fc1',
        from: { id: 505 },
        message: { chat: { id: 505, type: 'private' }, message_id: 60, text: 'x' },
        data: 'forecast:nav:2026:11',
      },
      { update: { update_id: 1 } },
    );
    const fc = edits[0];
    assert(fc.text.includes('Forecast & Cycle Calendar'));
    assert(fc.text.includes('Estimates only'));
    const fcBtns = fc.reply_markup.inline_keyboard.flat();
    assert(fcBtns.some((b) => b.text.includes('🩸')), 'Forecast must mark logged period days');
    assert(fcBtns.some((b) => b.text.includes('✨')), 'Forecast must mark fertile window days');
    assert(fcBtns.some((b) => b.text.includes('🌸')), 'Forecast must mark predicted period days');
    assert(fcBtns.some((b) => b.callback_data === 'menu:status' && b.style === 'danger'));

    await callbackHandler(
      {
        id: 'cb-pi1',
        from: { id: 505 },
        message: { chat: { id: 505, type: 'private' }, message_id: 61, text: 'x' },
        data: 'phase:info',
      },
      { update: { update_id: 2 } },
    );
    const pi = edits[1];
    assert(pi.text.includes("What's happening"));
    assert(pi.text.includes('Gentle tip'));
    assert(pi.text.includes('Estimates only'));
    assert(pi.reply_markup.inline_keyboard.flat().some((b) => b.callback_data === 'menu:status' && b.style === 'danger'));
  } finally {
    Object.assign(db, origDb);
    delete api.editMessageText;
    delete api.answerCallbackQuery;
  }
});
