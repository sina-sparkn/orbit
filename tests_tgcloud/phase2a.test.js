import test from 'node:test';
import assert from 'node:assert/strict';

import {
  formatHomeCard,
  formatDailyLogCard,
  formatHistoryCard,
  formatPeriodDetailCard,
  formatPeriodDeleteConfirmCard,
  homeKeyboard,
  painKeyboard,
  mucusKeyboard,
  historyMenuKeyboard,
  periodDetailKeyboard,
  periodDeleteConfirmKeyboard,
  wizardDurationKeyboard,
} from '../tgcloud/lib/ui.js';
import { canRouteCallback, CALLBACK_ROUTES } from '../tgcloud/lib/callback_router.js';
import {
  computeCycleStats,
  calculateCycleLengths,
  getCycleDay,
  getCyclePhase,
  predictCycle,
} from '../tgcloud/lib/cycle.js';
import {
  addHistoricalPeriod,
  updatePeriod,
  deletePeriod,
  getPeriodById,
  getUserActivePeriod,
  upsertDailyLog,
  getDailyLog,
} from '../tgcloud/lib/services.js';
import { db } from 'sdk/db';

test('Phase 2a — Home card renders accurate cycle status, active period, and today log', () => {
  const user = {
    id: 1,
    lang: 'en',
    typicalCycleLength: 28,
    isTeen: false,
    isPregnant: false,
    predictionsPaused: false,
    isApproximatePeriod: false,
  };

  const periods = [
    { id: 1, userId: 1, startDate: '2026-10-01', endDate: '2026-10-06', isApproximate: false },
    { id: 2, userId: 1, startDate: '2026-10-29', endDate: null, isApproximate: false }, // Ongoing period
  ];

  const todayStr = '2026-11-01';
  const todayLog = {
    flow: 'medium',
    painLevel: 2,
    symptoms: ['cramps', 'fatigue'],
    mood: 'calm',
    note: 'Feeling better than yesterday',
  };

  const card = formatHomeCard(user, periods, todayLog, todayStr);

  // 1. Text assertions
  assert(card.text.includes('Orbit · Home'), 'Card must have Orbit Home title');
  assert(card.text.includes('Day 4'), 'Cycle day must be Day 4 (2026-10-29 to 2026-11-01)');
  assert(card.text.includes('Menstrual Phase'), 'Active period on day 4 must be Menstrual Phase');
  assert(/Flow:.*medium/i.test(card.text), 'Must include flow');
  assert(/Pain:.*2\/5/i.test(card.text), 'Must include pain level');
  assert(card.text.includes('cramps, fatigue'), 'Must include symptoms');
  assert(card.text.includes('Feeling better than yesterday'), 'Must include note');
  assert(!card.text.includes('Estimate only'), 'Must not include bottom estimate disclaimer');

  // 2. Keyboard assertions: ongoing period -> "🩸 End Period" button
  const buttons = card.reply_markup.inline_keyboard.flat();
  const endBtn = buttons.find((b) => b.text.includes('End Period'));
  assert(endBtn, 'Must show "End Period" button when period is active');
  assert.equal(endBtn.callback_data, 'menu:period_end');

  // Verify all home buttons route correctly
  for (const b of buttons) {
    assert(canRouteCallback(b.callback_data), `Home button callback ${b.callback_data} must be registered in router`);
    assert(b.callback_data.length <= 64, `Callback data ${b.callback_data} must be <= 64 bytes`);
  }
});

test('Phase 2a — Home card renders "Log Period Start" when not currently bleeding', () => {
  const user = {
    id: 1,
    lang: 'en',
    typicalCycleLength: 28,
    isTeen: false,
    isPregnant: false,
    predictionsPaused: false,
    isApproximatePeriod: false,
  };

  const periods = [
    { id: 1, userId: 1, startDate: '2026-10-01', endDate: '2026-10-05', isApproximate: false },
  ];

  const todayStr = '2026-10-15'; // Day 15, follicular/ovulatory
  const card = formatHomeCard(user, periods, null, todayStr);

  const buttons = card.reply_markup.inline_keyboard.flat();
  const startBtn = buttons.find((b) => b.text.includes('Log Period Start'));
  assert(startBtn, 'Must show "Log Period Start" button when no period is active');
  assert.equal(startBtn.callback_data, 'menu:period_start');
});

test('Phase 2a — Daily log polish: pain level, cervical mucus, and notes', () => {
  const logDate = '2026-11-16';
  const log = {
    flow: 'heavy',
    painLevel: 3,
    cervicalMucus: 'egg_white',
    symptoms: ['cramps'],
    mood: 'irritable',
    note: 'Mild nausea in the morning',
  };

  const card = formatDailyLogCard(logDate, log, 'en');

  assert(card.text.includes('Daily Log · Nov 16, 2026'), 'Card title must include date');
  assert(/Flow:.*heavy/i.test(card.text), 'Must show flow');
  assert(/Pain:.*Severe \(3\/5\) 🔴/i.test(card.text), 'Must show formatted pain label');
  assert(/Cervical Fluid:.*Egg-white/i.test(card.text), 'Must show formatted mucus label');
  assert(card.text.includes('Mild nausea in the morning'), 'Must show note text');

  // Check keyboard buttons
  const buttons = card.reply_markup.inline_keyboard.flat();
  for (const b of buttons) {
    assert(canRouteCallback(b.callback_data), `Daily log button callback ${b.callback_data} must route`);
    assert(b.callback_data.length <= 64, `Callback data ${b.callback_data} must be <= 64 bytes`);
  }
});

test('Phase 2a — History card lists past cycles and sparkline rhythm', () => {
  const periods = [
    { id: 1, startDate: '2026-07-01', endDate: '2026-07-06', isApproximate: false },
    { id: 2, startDate: '2026-07-29', endDate: '2026-08-03', isApproximate: false }, // 28d
    { id: 3, startDate: '2026-08-27', endDate: '2026-09-01', isApproximate: false }, // 29d
    { id: 4, startDate: '2026-09-24', endDate: '2026-09-29', isApproximate: false }, // 28d
    { id: 5, startDate: '2026-10-22', endDate: '2026-10-27', isApproximate: false }, // 28d
  ];

  const card = formatHistoryCard(periods, '2026-11-01', 0, 'en');

  assert(card.text.includes('Cycle History & Records'), 'Must include header');
  assert(/Total Cycles Recorded:.*5/i.test(card.text), 'Must list total count');
  assert(/Cycle Lengths:.*28/i.test(card.text), 'Must list cycle lengths');
  assert(card.text.includes('Rhythm Trend:'), 'Must show trend line');

  // Verify buttons include add wizard and item links
  const buttons = card.reply_markup.inline_keyboard.flat();
  const addWizardBtn = buttons.find((b) => b.callback_data === 'hist:add_wizard');
  assert(addWizardBtn, 'Must have button to launch Add Past Period Wizard');

  for (const b of buttons) {
    assert(canRouteCallback(b.callback_data), `History callback ${b.callback_data} must route`);
    assert(b.callback_data.length <= 64, `Callback data must be <= 64 bytes: ${b.callback_data}`);
  }
});

test('Phase 2a — Period detail & delete confirmation cards format accurately', () => {
  const period = {
    id: 42,
    userId: 1,
    startDate: '2026-09-10',
    endDate: '2026-09-15',
    isApproximate: true,
    source: 'history_wizard',
    note: 'Slight spotting before heavy bleed',
  };

  const detailCard = formatPeriodDetailCard(period, 'en');
  assert(detailCard.text.includes('Period Entry Details'), 'Must have title');
  assert(detailCard.text.includes('Sep 10, 2026'), 'Must display start date');
  assert(detailCard.text.includes('Sep 15, 2026'), 'Must display end date');
  assert(detailCard.text.includes('6 days'), 'Must display duration (10th to 15th inclusive)');
  assert(detailCard.text.includes('Yes (approximate entry)'), 'Must indicate approximate status');
  assert(detailCard.text.includes('History Wizard'), 'Must display source');
  assert(detailCard.text.includes('Slight spotting before heavy bleed'), 'Must display note');

  const detailButtons = detailCard.reply_markup.inline_keyboard.flat();
  for (const b of detailButtons) {
    assert(canRouteCallback(b.callback_data), `Detail button ${b.callback_data} must route`);
    assert(b.callback_data.length <= 64, `Callback data ${b.callback_data} must be <= 64 bytes`);
  }

  const deleteCard = formatPeriodDeleteConfirmCard(period, 'en');
  assert(deleteCard.text.includes('Delete Period Entry'), 'Delete card must have confirmation prompt');
  assert(deleteCard.text.includes('Sep 10, 2026'), 'Must reference specific start date');

  const deleteButtons = deleteCard.reply_markup.inline_keyboard.flat();
  const confirmBtn = deleteButtons.find((b) => b.callback_data === 'hist:del_do:42');
  assert(confirmBtn, 'Must have confirmation delete button');
  assert(canRouteCallback(confirmBtn.callback_data));
});

test('Phase 2a — All newly added keyboards comply with <= 64 byte constraint and route cleanly', () => {
  const keyboardsToVerify = [
    homeKeyboard({ isPregnant: false }, null),
    homeKeyboard({ isPregnant: false }, { id: 1 }),
    painKeyboard('2026-11-16'),
    mucusKeyboard('2026-11-16'),
    wizardDurationKeyboard('2026-10-15', 5),
    historyMenuKeyboard(0, 3, [
      { id: 1, startDate: '2026-08-01', endDate: '2026-08-05' },
      { id: 2, startDate: '2026-08-29', endDate: '2026-09-02' },
    ]),
    periodDetailKeyboard(123),
    periodDeleteConfirmKeyboard(123),
  ];

  for (const kb of keyboardsToVerify) {
    const buttons = kb.inline_keyboard.flat();
    for (const btn of buttons) {
      assert(
        btn.callback_data.length <= 64,
        `Callback data too long (${btn.callback_data.length} bytes): "${btn.callback_data}"`
      );
      assert(
        canRouteCallback(btn.callback_data),
        `Unroutable callback data emitted by keyboard: "${btn.callback_data}"`
      );
    }
  }
});
