import test from 'node:test';
import assert from 'node:assert/strict';
import module from 'node:module';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const sdkDbUrl = pathToFileURL(path.resolve('node_modules/sdk/db.js')).href;

module.registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === 'sdk') {
      return { shortCircuit: true, url: 'mock://stage5-sdk' };
    }
    return nextResolve(specifier, context);
  },
  load(url, _context, nextLoad) {
    if (url === 'mock://stage5-sdk') {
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
          export class EndpointError extends Error {}
          export class InputFile { constructor(bytes, filename, opts) { this.bytes = bytes; this.filename = filename; this.opts = opts; } }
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
    return nextLoad(url, _context);
  },
});

const { db, api } = await import('sdk');
const {
  computeCycleStats,
  detectSuspiciousGaps,
  predictCycle,
} = await import('../tgcloud/lib/cycle.js');
const {
  logPeriodStart,
  resolvePeriodGap,
  getUserPeriods,
  exportUserData,
} = await import('../tgcloud/lib/services.js');
const { gapResolutionKeyboard } = await import('../tgcloud/lib/keyboards.js');
const { canRouteCallback } = await import('../tgcloud/lib/callback_router.js');
const { formatGapQuestionCard } = await import('../tgcloud/lib/ui.js');
const { default: callbackHandler } = await import('../tgcloud/handlers/callback_query.js');
const { default: messageHandler } = await import('../tgcloud/handlers/message.js');

function createInMemoryDbMock(seed = {}) {
  const store = {
    users: (seed.users || []).map((r) => ({ ...r })),
    periods: (seed.periods || []).map((r) => ({ ...r })),
    daily_logs: (seed.daily_logs || []).map((r) => ({ ...r })),
    processed_updates: (seed.processed_updates || []).map((r) => ({ ...r })),
    partner_shares: (seed.partner_shares || []).map((r) => ({ ...r })),
    pending_relay_cancellations: (seed.pending_relay_cancellations || []).map((r) => ({ ...r })),
  };
  let nextId = 400;
  const tableFor = (tbl) => store[tbl?._name || tbl?.name || tbl] || [];
  const evalWhere = (row, cond) => {
    if (!cond) return true;
    if (cond.op === 'eq') {
      const colName = cond.a?.name || cond.a?.key;
      const prop = Object.keys(row).find((k) => k === colName) ||
        colName?.replace(/_([a-z])/g, (_, c) => c.toUpperCase());
      return row[prop] === cond.b;
    }
    if (cond.op === 'and' && Array.isArray(cond.args)) {
      return cond.args.every((c) => evalWhere(row, c));
    }
    return true;
  };

  return {
    store,
    select: () => ({
      from: (tbl) => {
        let cond = null;
        const chain = {
          where: (c) => { cond = c; return chain; },
          all: async () => tableFor(tbl).filter((r) => evalWhere(r, cond)).map((r) => ({ ...r })),
          get: async () => {
            const found = tableFor(tbl).find((r) => evalWhere(r, cond));
            return found ? { ...found } : undefined;
          },
        };
        return chain;
      },
    }),
    insert: (tbl) => ({
      values: (vals) => {
        const name = tbl._name || tbl.name;
        const rec = { id: vals.id ?? ++nextId, ...vals };
        store[name].push(rec);
        return {
          returning: () => ({ run: async () => [{ ...rec }] }),
          run: async () => [rec],
        };
      },
    }),
    update: (tbl) => ({
      set: (patch) => ({
        where: (cond) => ({
          run: async () => {
            for (const r of tableFor(tbl)) {
              if (evalWhere(r, cond)) Object.assign(r, patch);
            }
          },
        }),
      }),
    }),
    delete: (tbl) => ({
      where: (cond) => ({
        run: async () => {
          const name = tbl._name || tbl.name;
          store[name] = store[name].filter((r) => !evalWhere(r, cond));
        },
      }),
    }),
  };
}

test('Stage 5 Gap Detection — 1.8x–2.2x interval is flagged suspicious and excluded until user answers', () => {
  // Consistent 28d cycles followed by a 56d gap (ratio 2.00)
  const periodsWithGap = [
    { id: 1, startDate: '2026-06-01', isApproximate: false },
    { id: 2, startDate: '2026-06-29', isApproximate: false }, // 28
    { id: 3, startDate: '2026-07-27', isApproximate: false }, // 28
    { id: 4, startDate: '2026-08-24', isApproximate: false }, // 28
    { id: 5, startDate: '2026-10-19', isApproximate: false }, // 56 (2.0x)
  ];

  const detected = detectSuspiciousGaps(periodsWithGap);
  assert.equal(detected.length, 1);
  assert.equal(detected[0].gapDays, 56);
  assert.equal(detected[0].ratio, 2);
  assert.equal(detected[0].suggestedMidpoint, '2026-09-21');

  const statsPending = computeCycleStats(periodsWithGap);
  assert.equal(statsPending.validCycleCount, 3, '56d gap must stay excluded while unresolved');
  assert.equal(statsPending.excludedGapCount, 1);
  assert.equal(statsPending.typicalLength, 28);
});

test('Stage 5 Gap Resolution — All three user answers (yes+approx, no, unknown) update stats appropriately', async () => {
  const basePeriods = [
    { id: 1, userId: 10, startDate: '2026-06-01', isApproximate: false },
    { id: 2, userId: 10, startDate: '2026-06-29', isApproximate: false },
    { id: 3, userId: 10, startDate: '2026-07-27', isApproximate: false },
    { id: 4, userId: 10, startDate: '2026-08-24', isApproximate: false },
  ];

  const makeRunner = async (resolutionCb) => {
    const mockDb = createInMemoryDbMock({
      users: [{
        id: 10,
        tgId: 1010,
        tz: 'UTC',
        lang: 'fa',
        consentAt: '2026-01-01T00:00:00Z',
        onboardingStep: 'done',
      }],
      periods: basePeriods.map((p) => ({ ...p })),
    });
    const origDb = { select: db.select, insert: db.insert, update: db.update, delete: db.delete };
    Object.assign(db, { select: mockDb.select, insert: mockDb.insert, update: mockDb.update, delete: mockDb.delete });
    api.answerCallbackQuery = async () => true;
    api.sendMessage = async () => ({ message_id: 1 });
    api.editMessageText = async () => true;
    api.deleteMessage = async () => true;

    try {
      const user = mockDb.store.users[0];
      // Simulate real period log at +56d (2026-10-19) -> triggers pending gap
      const logged = await logPeriodStart(user, '2026-10-19');
      assert.ok(logged.pendingGap);
      assert.equal(logged.period.gapStatus, 'pending');

      const statsBefore = computeCycleStats(await getUserPeriods(10));
      assert.equal(statsBefore.validCycleCount, 3);
      assert.equal(statsBefore.typicalLength, 28);

      await resolutionCb({ user, periodId: logged.period.id, mockDb });
    } finally {
      Object.assign(db, origDb);
      delete api.answerCallbackQuery;
      delete api.sendMessage;
      delete api.editMessageText;
      delete api.deleteMessage;
    }
  };

  // Answer 1: YES with approximate date -> inserts isApproximate: true period, splits gap, stats remain 28d!
  await makeRunner(async ({ user, periodId, mockDb }) => {
    const res = await resolvePeriodGap(user, periodId, 'yes_approx', '2026-09-21');
    assert.equal(res.status, 'missed_confirmed');
    assert.equal(res.recoveredPeriod.isApproximate, true);
    assert.equal(res.recoveredPeriod.startDate, '2026-09-21');
    assert.equal(mockDb.store.periods.find((p) => p.id === periodId).gapStatus, 'missed_confirmed');

    const all = await getUserPeriods(10);
    assert.equal(all.length, 6);
    const statsAfterYes = computeCycleStats(all);
    assert.equal(statsAfterYes.validCycleCount, 3); // exact intervals still only 3, approximate recovered intervals excluded
    assert.equal(statsAfterYes.approximateIntervalCount, 2);
    assert.equal(statsAfterYes.typicalLength, 28);
  });

  // Answer 2: NO -> gapStatus='none_missed' -> 56d interval IS included in statistics!
  await makeRunner(async ({ user, periodId }) => {
    const res = await resolvePeriodGap(user, periodId, 'none_missed');
    assert.equal(res.status, 'none_missed');

    const all = await getUserPeriods(10);
    const statsAfterNo = computeCycleStats(all);
    assert.equal(statsAfterNo.validCycleCount, 4, 'Confirmed non-missed 56d cycle must enter stats');
    assert.equal(statsAfterNo.excludedGapCount, 0);
    assert(statsAfterNo.typicalLength > 28, 'Including 56d cycle raises posterior length above 28');

    const exported = await exportUserData(user);
    assert.equal(exported.periods.find((p) => p.id === periodId).gapStatus, 'none_missed');
  });

  // Answer 3: NOT SURE -> gapStatus='unknown' -> interval permanently excluded from stats & no re-prompt!
  await makeRunner(async ({ user, periodId }) => {
    const res = await resolvePeriodGap(user, periodId, 'unknown');
    assert.equal(res.status, 'unknown');

    const all = await getUserPeriods(10);
    assert.equal(detectSuspiciousGaps(all).length, 0, 'Resolved unknown gap must not prompt again');
    const statsAfterUnk = computeCycleStats(all);
    assert.equal(statsAfterUnk.validCycleCount, 3);
    assert.equal(statsAfterUnk.excludedGapCount, 1);
    assert.equal(statsAfterUnk.typicalLength, 28);
  });
});

test('Stage 5 Gap UX — Bilingual cards, callbacks, custom FSM date recovery, and router contract', async () => {
  for (const lang of ['en', 'fa']) {
    const kb = gapResolutionKeyboard(42, '2026-09-21', lang);
    for (const btn of kb.inline_keyboard.flat()) {
      assert(Buffer.byteLength(btn.callback_data, 'utf8') <= 64);
      assert(canRouteCallback(btn.callback_data));
    }
    const card = formatGapQuestionCard(
      { lang },
      { periodId: 42, prevStart: '2026-08-24', currStart: '2026-10-19', gapDays: 56, suggestedMidpoint: '2026-09-21' },
    );
    assert(card.text.includes(lang === 'fa' ? 'پریودی داشتی؟' : 'Did you have a period between'));
  }

  // Test pstart_ -> gap_pick -> custom awaiting_gap_date text E2E
  const mockDb = createInMemoryDbMock({
    users: [{
      id: 20,
      tgId: 2020,
      tz: 'UTC',
      lang: 'en',
      consentAt: '2026-01-01T00:00:00Z',
      onboardingStep: 'done',
    }],
    periods: [
      { id: 1, userId: 20, startDate: '2026-06-01', isApproximate: false },
      { id: 2, userId: 20, startDate: '2026-06-29', isApproximate: false },
      { id: 3, userId: 20, startDate: '2026-07-27', isApproximate: false },
      { id: 4, userId: 20, startDate: '2026-08-24', isApproximate: false },
    ],
  });
  const origDb = { select: db.select, insert: db.insert, update: db.update, delete: db.delete };
  Object.assign(db, { select: mockDb.select, insert: mockDb.insert, update: mockDb.update, delete: mockDb.delete });
  const edits = [];
  api.answerCallbackQuery = async () => true;
  api.sendMessage = async () => ({ message_id: 1 });
  api.editMessageText = async (p) => { edits.push(p); return true; };
  api.deleteMessage = async () => true;

  try {
    // Log period start 56d later on 2026-10-19 via pstart_ callback
    await callbackHandler(
      { id: 'g1', from: { id: 2020 }, data: 'pstart_2026-10-19', message: { chat: { id: 2020, type: 'private' }, message_id: 10 } },
      { update: { update_id: 1 } },
    );
    assert(edits.some((e) => e.text.includes('Did you have a period between')));
    const newPeriodId = mockDb.store.periods.find((p) => p.startDate === '2026-10-19').id;

    // Pick custom date
    await callbackHandler(
      { id: 'g2', from: { id: 2020 }, data: `gap_pick:${newPeriodId}`, message: { chat: { id: 2020, type: 'private' }, message_id: 10 } },
      { update: { update_id: 2 } },
    );
    await messageHandler(
      { chat: { id: 2020, type: 'private' }, from: { id: 2020 }, text: '2026-09-22' },
      { update: { update_id: 3 } },
    );
    const recovered = mockDb.store.periods.find((p) => p.startDate === '2026-09-22');
    assert.ok(recovered);
    assert.equal(recovered.isApproximate, true);
    assert.equal(mockDb.store.periods.find((p) => p.id === newPeriodId).gapStatus, 'missed_confirmed');
  } finally {
    Object.assign(db, origDb);
    delete api.answerCallbackQuery;
    delete api.sendMessage;
    delete api.editMessageText;
    delete api.deleteMessage;
  }
});
