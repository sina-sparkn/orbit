import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { db, api } from 'sdk';
import {
  predictCycle,
  assessDailyFertility,
  addDays,
  formatISODate,
} from '../tgcloud/lib/cycle.js';
import {
  setUserCyclePrefs,
  setUserMode,
  getOrCreateUser,
  predictCycleForUser,
  migrateUserHealthRecords,
  exportUserData,
  deleteUserData,
} from '../tgcloud/lib/services.js';
import {
  isEncryptedValue,
} from '../tgcloud/lib/crypto.js';
import { buildRingModel } from '../tgcloud/lib/cycle_ring.js';
import { renderRingPng } from '../tgcloud/lib/ring_image.js';
import { getCatchUpBanners, buildSchedule } from '../tgcloud/lib/reminders.js';
import { clueBirthControlKeyboard, settingsKeyboard } from '../tgcloud/lib/keyboards.js';
import { formatStatusCard, formatStatusPhotoCaption } from '../tgcloud/lib/ui.js';
import callbackHandler from '../tgcloud/handlers/callback_query.js';

const REGULAR_PERIODS = [
  { id: 1, startDate: '2026-08-01', endDate: '2026-08-05', isApproximate: false },
  { id: 2, startDate: '2026-08-29', endDate: '2026-09-02', isApproximate: false },
  { id: 3, startDate: '2026-09-26', endDate: '2026-09-30', isApproximate: false },
  { id: 4, startDate: '2026-10-24', endDate: '2026-10-28', isApproximate: false },
];

function createInMemoryDbMock(seed = {}) {
  const store = {
    users: (seed.users || []).map((r) => ({ ...r })),
    periods: (seed.periods || []).map((r) => ({ ...r })),
    daily_logs: (seed.daily_logs || []).map((r) => ({ ...r })),
    processed_updates: (seed.processed_updates || []).map((r) => ({ ...r })),
    partner_shares: (seed.partner_shares || []).map((r) => ({ ...r })),
    pending_relay_cancellations: (seed.pending_relay_cancellations || []).map((r) => ({ ...r })),
  };
  let nextIds = { users: 100, periods: 100, daily_logs: 100, partner_shares: 100, pending_relay_cancellations: 100 };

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
        const rec = { id: vals.id ?? ++nextIds[name], ...vals };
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

test('Stage 1 Safety — Hormonal contraception, postpartum & breastfeeding suppress ovulation/fertile/symptoThermal', () => {
  const logs = Array.from({ length: 18 }, (_, i) => ({
    logDate: formatISODate(addDays('2026-10-24', i)),
    temperature: i < 12 ? 36.2 : 36.65,
    cervicalMucus: i < 10 ? 'creamy' : i < 13 ? 'egg_white' : 'dry',
  }));

  const baseline = predictCycle(REGULAR_PERIODS, {
    today: '2026-11-10',
    dailyLogs: logs,
  });
  assert.ok(baseline.ovulationRange);
  assert.ok(baseline.ovulationPoint);
  assert.ok(baseline.fertileRange);

  const hormonalCases = [
    { mode: 'contraception' },
    { mode: 'contraception', contraceptionType: 'combined_pill' },
    { mode: 'tracking', contraceptionType: 'hormonal_iud' },
    { mode: 'tracking', hormonalContraception: true },
    { contraceptionType: 'pill' },
  ];
  for (const opts of hormonalCases) {
    const pred = predictCycle(REGULAR_PERIODS, { today: '2026-11-10', dailyLogs: logs, ...opts });
    assert.equal(pred.ovulationRange, null);
    assert.equal(pred.ovulationPoint, null);
    assert.equal(pred.fertileRange, null);
    assert.equal(pred.symptoThermal, null);
    assert.equal(pred.fertilityLevel, 'uncertain');
  }

  // Non-hormonal methods keep natural cycle tracking active
  for (const method of ['copper_iud', 'condoms', 'none']) {
    const pred = predictCycle(REGULAR_PERIODS, {
      today: '2026-11-10',
      mode: 'tracking',
      contraceptionType: method,
    });
    assert.ok(pred.ovulationRange, `Expected ovulationRange active for ${method}`);
    assert.ok(pred.fertileRange, `Expected fertileRange active for ${method}`);
  }

  // Postpartum & Breastfeeding suppress ovulation/fertile/symptoThermal
  for (const opts of [{ mode: 'postpartum' }, { postpartum: true }, { breastfeeding: true }]) {
    const pred = predictCycle(REGULAR_PERIODS, { today: '2026-11-10', dailyLogs: logs, ...opts });
    assert.equal(pred.ovulationRange, null);
    assert.equal(pred.ovulationPoint, null);
    assert.equal(pred.fertileRange, null);
    assert.equal(pred.symptoThermal, null);
    assert.equal(pred.fertilityLevel, 'uncertain');
  }
});

test('Stage 1 Safety — Breastfeeding & PCOS widen period range and carry explicit low-confidence notes', () => {
  const baseline = predictCycle(REGULAR_PERIODS, { today: '2026-10-26' });
  const baseSpan =
    (baseline.nextPeriodRange.end.getTime() - baseline.nextPeriodRange.start.getTime()) / 86400000;

  const bf = predictCycle(REGULAR_PERIODS, { today: '2026-10-26', breastfeeding: true });
  const bfSpan = (bf.nextPeriodRange.end.getTime() - bf.nextPeriodRange.start.getTime()) / 86400000;
  assert(bfSpan > baseSpan, `Expected breastfeeding period window (${bfSpan}d) wider than baseline (${baseSpan}d)`);
  assert.equal(bf.confidence, 'low');
  assert.equal(bf.confidenceFactors.isLowConfidenceFlag, true);
  assert(bf.confidenceFactors.summaryEn.toLowerCase().includes('low-confidence'));
  assert(bf.confidenceFactors.summaryFa.includes('کم‌اعتماد'));
  assert.equal(bf.ovulationRange, null);
  assert.equal(bf.fertileRange, null);
  assert.equal(bf.symptoThermal, null);

  const pcos = predictCycle(REGULAR_PERIODS, { today: '2026-10-26', pcosDiagnosed: true });
  const pcosSpan = (pcos.nextPeriodRange.end.getTime() - pcos.nextPeriodRange.start.getTime()) / 86400000;
  assert(pcosSpan > baseSpan, `Expected PCOS period window (${pcosSpan}d) wider than baseline (${baseSpan}d)`);
  assert.equal(pcos.confidence, 'low');
  assert.equal(pcos.confidenceFactors.isLowConfidenceFlag, true);
  assert(pcos.confidenceFactors.summaryEn.toLowerCase().includes('low-confidence'));
  assert(pcos.confidenceFactors.summaryFa.includes('کم‌اعتماد'));
});

test('Stage 1 Safety — Flag combinations behave conservatively and never return fertilityLevel "low"', () => {
  const combos = [
    { breastfeeding: true, pcosDiagnosed: true },
    { postpartum: true, breastfeeding: true },
    { hormonalContraception: true, breastfeeding: true },
    { hormonalContraception: true, pcosDiagnosed: true },
    { isPregnant: true, pcosDiagnosed: true },
  ];

  for (const combo of combos) {
    const pred = predictCycle(REGULAR_PERIODS, { today: '2026-10-26', ...combo });
    assert.equal(pred.ovulationRange, null);
    assert.equal(pred.fertileRange, null);
    assert.equal(pred.symptoThermal, null);
    for (let d = 0; d < 35; d++) {
      const f = assessDailyFertility(pred, addDays('2026-10-24', d));
      assert.notEqual(f.level, 'low', `Combo ${JSON.stringify(combo)} day ${d + 1} must never return "low"`);
    }
  }
});

test('Stage 1 Safety — Uncertain, insufficient, irregular, PCOS, shifted, late & contradictory inputs NEVER yield "low"', () => {
  // 1. Insufficient data (1 period & 2 periods)
  const single = predictCycle(['2026-10-24'], { today: '2026-10-25' });
  const twoPeriods = predictCycle(['2026-09-26', '2026-10-24'], { today: '2026-10-25' });
  for (const pred of [single, twoPeriods]) {
    for (let d = 0; d < 35; d++) {
      const level = assessDailyFertility(pred, addDays('2026-10-24', d)).level;
      assert.notEqual(level, 'low');
    }
  }

  // 2. Irregular (both user-reported and statistically irregular)
  const irregularUser = predictCycle(REGULAR_PERIODS, {
    today: '2026-10-25',
    periodFrequency: 'irregular',
  });
  const irregularStats = predictCycle(['2026-07-01', '2026-08-05', '2026-09-01', '2026-10-15'], {
    today: '2026-10-16',
  });
  for (const pred of [irregularUser, irregularStats]) {
    for (let d = 0; d < 40; d++) {
      assert.notEqual(assessDailyFertility(pred, addDays(pred.lastStart, d)).level, 'low');
    }
  }

  // 3. PCOS
  const pcosPred = predictCycle(REGULAR_PERIODS, { today: '2026-10-25', pcosDiagnosed: true });
  for (let d = 0; d < 35; d++) {
    assert.notEqual(assessDailyFertility(pcosPred, addDays('2026-10-24', d)).level, 'low');
  }

  // 4. Late period & Approximate periods
  const latePred = predictCycle(REGULAR_PERIODS, { today: '2026-11-30' });
  assert.equal(latePred.isLate, true);
  assert.equal(latePred.fertilityLevel, 'uncertain');

  const approxPred = predictCycle(
    REGULAR_PERIODS.map((p, idx) => (idx === 3 ? { ...p, isApproximate: true } : p)),
    { today: '2026-10-25' },
  );
  assert.notEqual(approxPred.fertilityLevel, 'low');

  // 5. Contradictory signals: fertile mucus / positive LH on early day 2 (would otherwise be 'low' at n>=6)
  const REGULAR_7_PERIODS = [
    { id: 1, startDate: '2026-05-09', endDate: '2026-05-13', isApproximate: false },
    { id: 2, startDate: '2026-06-06', endDate: '2026-06-10', isApproximate: false },
    { id: 3, startDate: '2026-07-04', endDate: '2026-07-08', isApproximate: false },
    ...REGULAR_PERIODS.map((p, idx) => ({ ...p, id: idx + 4 })),
  ];
  // With only 3 completed cycles (REGULAR_PERIODS), calendar-only early day 2 must stay 'uncertain'
  const regular3Early = predictCycle(REGULAR_PERIODS, { today: '2026-10-25' });
  assert.equal(regular3Early.fertilityLevel, 'uncertain');

  const regularEarly = predictCycle(REGULAR_7_PERIODS, { today: '2026-10-25' });
  assert.equal(regularEarly.fertilityLevel, 'low'); // Day 2 of 6 consistent 28d cycles, no fertile signs

  const fertileMucusOnDay2 = predictCycle(REGULAR_7_PERIODS, {
    today: '2026-10-25',
    dailyLogs: [{ logDate: '2026-10-25', cervicalMucus: 'egg_white' }],
  });
  assert.equal(fertileMucusOnDay2.fertilityLevel, 'high');

  const positiveLhOnDay2 = predictCycle(REGULAR_7_PERIODS, {
    today: '2026-10-25',
    dailyLogs: [{ logDate: '2026-10-25', lhResult: 'positive' }],
  });
  assert.equal(positiveLhOnDay2.fertilityLevel, 'high');

  // 6. Regular cycle (n >= 6) shows distinct non-binary spectrum: low -> medium -> high -> uncertain (unconfirmed luteal)
  const seenLevels = new Set();
  for (let d = 0; d < 28; d++) {
    seenLevels.add(assessDailyFertility(regularEarly, addDays('2026-10-24', d)).level);
  }
  assert(seenLevels.has('low'));
  assert(seenLevels.has('medium'));
  assert(seenLevels.has('high'));
  assert(seenLevels.has('uncertain'));
});

test('Stage 1 Safety — Encryption, migration, export, deletion, ring & reminder suppression, and UI callbacks', async () => {
  const prevKey = globalThis.__ORBIT_ENCRYPTION_KEY__;
  globalThis.__ORBIT_ENCRYPTION_KEY__ = crypto.randomBytes(32).toString('hex');

  const mockDb = createInMemoryDbMock({
    users: [
      {
        id: 50,
        tgId: 5050,
        tz: 'UTC',
        lang: 'en',
        consentAt: '2026-10-01T00:00:00Z',
        onboardingStep: 'clue_bc',
        mode: 'tracking',
        isBreastfeeding: 'true',
        pcosDiagnosed: 'false',
        remindersOn: true,
        fertileMsgsOn: true,
        pushOn: true,
      },
    ],
    periods: REGULAR_PERIODS.map((p) => ({ ...p, userId: 50 })),
  });
  const origDb = { select: db.select, insert: db.insert, update: db.update, delete: db.delete };
  Object.assign(db, { select: mockDb.select, insert: mockDb.insert, update: mockDb.update, delete: mockDb.delete });
  api.answerCallbackQuery = async () => true;
  api.sendMessage = async () => ({ message_id: 1 });
  api.editMessageText = async () => true;
  api.editMessageReplyMarkup = async () => true;

  try {
    // 1. Plaintext safety flags migrate to ciphertext & decrypt cleanly
    const mig = await migrateUserHealthRecords(50);
    assert.equal(mig.migrated, true);
    assert.equal(mig.users, 1);
    assert(isEncryptedValue(mockDb.store.users[0].isBreastfeeding));
    assert(isEncryptedValue(mockDb.store.users[0].pcosDiagnosed));

    const user = await getOrCreateUser(5050);
    assert.equal(user.isBreastfeeding, true);
    assert.equal(user.pcosDiagnosed, false);

    // 2. Onboarding clue_bc toggles & Settings toggles work cleanly
    await callbackHandler(
      { id: 'c1', from: { id: 5050 }, data: 'ob:safety:pcos', message: { chat: { id: 5050, type: 'private' }, message_id: 10 } },
      { update: { update_id: 1 } },
    );
    const updatedUser = await getOrCreateUser(5050);
    assert.equal(updatedUser.pcosDiagnosed, true);

    await callbackHandler(
      { id: 'c2', from: { id: 5050 }, data: 'toggle_pcos', message: { chat: { id: 5050, type: 'private' }, message_id: 10 } },
      { update: { update_id: 2 } },
    );
    const toggledBack = await getOrCreateUser(5050);
    assert.equal(toggledBack.pcosDiagnosed, false);

    // 3. Keyboards render cleanly
    const bcKb = clueBirthControlKeyboard(null, 'en', { isBreastfeeding: true, pcosDiagnosed: false });
    assert(bcKb.inline_keyboard.flat().some((b) => b.callback_data === 'ob:safety:breastfeeding' && b.text.includes('✓')));
    const setKb = settingsKeyboard(toggledBack);
    assert(setKb.inline_keyboard.flat().some((b) => b.callback_data === 'toggle_breastfeeding'));
    assert(setKb.inline_keyboard.flat().some((b) => b.callback_data === 'toggle_pcos'));

    // 4. Ring model, PNG render, status card & reminders suppress fertile output safely
    const predUser = predictCycleForUser(REGULAR_PERIODS, toggledBack, '2026-11-06');
    assert.equal(predUser.fertileRange, null);
    assert.equal(predUser.ovulationRange, null);

    const ringModel = buildRingModel(toggledBack, REGULAR_PERIODS, '2026-11-06');
    assert.equal(ringModel.fertile, null);
    assert.equal(ringModel.ovulationDay, null);
    const pngBytes = await renderRingPng(ringModel, { progress: 1, lang: 'en' });
    assert(pngBytes.length > 100);

    const statusCard = formatStatusCard(toggledBack, REGULAR_PERIODS, '2026-11-06');
    assert(statusCard.includes("Today's fertility"));
    assert(statusCard.toLowerCase().includes('low-confidence'));

    const captionRes = formatStatusPhotoCaption(toggledBack, REGULAR_PERIODS, '2026-11-06', ringModel);
    assert(captionRes.caption.includes('Low-confidence'));

    const banners = getCatchUpBanners(toggledBack, predUser, '2026-11-06');
    assert(!banners.some((b) => b.type === 'fertile_window'));

    const sched = buildSchedule(toggledBack, predUser, { now: new Date('2026-10-25T08:00:00Z') });
    assert(!sched.some((s) => s.kind === 'fertile_start'));

    // 5. Export includes flags & deleteUserData wipes cleanly
    const exported = await exportUserData(toggledBack);
    assert.equal(exported.userProfile.isBreastfeeding, true);
    assert.equal(exported.userProfile.pcosDiagnosed, false);

    await deleteUserData(toggledBack);
    assert.equal(mockDb.store.users.length, 0);
  } finally {
    if (prevKey === undefined) delete globalThis.__ORBIT_ENCRYPTION_KEY__;
    else globalThis.__ORBIT_ENCRYPTION_KEY__ = prevKey;
    Object.assign(db, origDb);
    delete api.answerCallbackQuery;
    delete api.sendMessage;
    delete api.editMessageText;
    delete api.editMessageReplyMarkup;
  }
});
