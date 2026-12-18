import test from 'node:test';
import assert from 'node:assert/strict';

import * as keyboards from '../tgcloud/lib/keyboards.js';
import { canRouteCallback, CALLBACK_ROUTES } from '../tgcloud/lib/callback_router.js';

test('CONTRACT TEST — Real router table is imported and covers all keyboard buttons', () => {
  assert(Array.isArray(CALLBACK_ROUTES) && CALLBACK_ROUTES.length >= 20, 'Real CALLBACK_ROUTES must be loaded');

  const mockUser = {
    tz: 'Europe/Berlin',
    remindersOn: true,
    fertileMsgsOn: true,
    isTeen: false,
    isPregnant: false,
  };

  // Exercise dynamic keyboards with varied parameters
  const dynamicKeyboards = [
    keyboards.privacyKeyboard(),
    keyboards.ageBandKeyboard(),
    keyboards.citySelectionKeyboard(),
    keyboards.timeSelectionKeyboard(),
    keyboards.timezoneConfirmKeyboard('Europe/Berlin'),
    keyboards.timezoneConfirmKeyboard('America/New_York'),
    keyboards.periodDateKeyboard(),
    keyboards.approxDateKeyboard(),
    keyboards.cycleLengthKeyboard(),
    keyboards.cycleLengthKeyboard('fa', { backCallback: 'menu:settings' }),
    keyboards.remindersKeyboard(),
    keyboards.allSetKeyboard(),
    keyboards.settingsKeyboard(mockUser),
    keyboards.settingsKeyboard({ ...mockUser, isTeen: true, remindersOn: false, isPregnant: true }),
    keyboards.confirmationKeyboard('deldata'),
    keyboards.welcomeKeyboard(),
    keyboards.partnerCodePromptKeyboard(),
    keyboards.clueGoalsKeyboard(['period_timing', 'conceive']),
    keyboards.clueFreqKeyboard('regular'),
    keyboards.clueTrackCategoriesKeyboard(['flow', 'pms', 'energy']),
    keyboards.clueBleedDaysKeyboard(5),
    keyboards.clueBirthControlKeyboard('copper_iud'),
    keyboards.clueReminderPreviewKeyboard({ remindDaysBefore: 1, remindTime: '12:00', discreet: true }),
    keyboards.partnerViewerKeyboard(),

    // Dynamic quick dates & recent dates across various anchor dates
    keyboards.quickDateKeyboard('pstart', '2026-11-16'),
    keyboards.quickDateKeyboard('pend', '2026-11-16'),
    keyboards.recentDatesKeyboard('pstart', '2026-11-16', 7),
    keyboards.recentDatesKeyboard('pend', '2026-11-16', 14),

    // Dynamic logging cards
    keyboards.dailyLogMenuKeyboard('2026-11-16', null),
    keyboards.dailyLogMenuKeyboard('2026-11-16', { flow: 'medium', symptoms: ['cramps', 'fatigue'], mood: 'calm' }),
    keyboards.flowKeyboard('2026-11-16'),
    keyboards.symptomsKeyboard('2026-11-16', ['cramps']),
    keyboards.moodKeyboard('2026-11-16', 'calm'),
    keyboards.pmsKeyboard('2026-11-16', ['bloating']),
    keyboards.energyKeyboard('2026-11-16', 'high'),
    keyboards.skinKeyboard('2026-11-16', 'clear'),
    keyboards.sexActivityKeyboard('2026-11-16', 'protected'),

    // Phase 2b: Modes and Quick Capture keyboards
    keyboards.modesMenuKeyboard('tracking'),
    keyboards.modesMenuKeyboard('conceive'),
    keyboards.modesMenuKeyboard('pregnancy'),
    keyboards.pregnancySetupKeyboard(true),
    keyboards.pregnancySetupKeyboard(false),
    keyboards.contraceptionTypeKeyboard('combined_pill'),
    keyboards.quickCaptureKeyboard(),
    keyboards.statusPhotoKeyboard({ lang: 'en' }, null, 'follicular'),
    keyboards.statusPhotoKeyboard({ lang: 'fa' }, { id: 1 }, 'luteal'),
    keyboards.feelKeyboard('20261115', 0b110, 'en'),
    keyboards.feelKeyboard('20261115', 0b101, 'fa'),
    keyboards.feelConfirmationKeyboard('20261115', 'en'),
    keyboards.phaseInfoKeyboard('fa'),

    // Dynamic calendar across multiple years and months
    keyboards.calendarKeyboard(2025, 1, '2025-01-15'),
    keyboards.calendarKeyboard(2025, 12, '2025-12-31'),
    keyboards.calendarKeyboard(2024, 2, '2024-02-28'), // leap year
    keyboards.calendarKeyboard(2026, 6, '2026-06-15'),
    keyboards.calendarKeyboard(2026, 6, '2026-06-15', 'en', {
      navPrefix: 'hist:wiz_cal',
      pickPrefix: 'hist:wiz_pick',
      backCallback: 'hist:add_wizard',
      noopCallback: 'hist:cal_noop',
    }),
    keyboards.calendarKeyboard(2026, 6, '2026-06-15', 'fa', {
      navPrefix: 'hist:es_cal:101',
      pickPrefix: 'hist:es_pick:101',
      backCallback: 'hist:edit_start:101',
      noopCallback: 'hist:cal_noop',
    }),
    keyboards.calendarKeyboard(2026, 6, '2026-06-15', 'en', {
      navPrefix: 'hist:ee_cal:101',
      pickPrefix: 'hist:ee_pick:101',
      backCallback: 'hist:edit_end:101',
      noopCallback: 'hist:cal_noop',
    }),
  ];

  let totalButtonsInspected = 0;

  for (const kb of dynamicKeyboards) {
    assert(kb.inline_keyboard != null, 'Keyboard must have inline_keyboard array');
    for (const row of kb.inline_keyboard) {
      for (const btn of row) {
        totalButtonsInspected++;
        assert(typeof btn.text === 'string' && btn.text.length > 0, 'Button text must be non-empty');
        assert(typeof btn.callback_data === 'string', `Button "${btn.text}" must have string callback_data`);

        // Telegram hard limit: callback_data must be <= 64 bytes UTF-8
        const byteLen = Buffer.byteLength(btn.callback_data, 'utf8');
        assert(
          byteLen <= 64,
          `callback_data "${btn.callback_data}" exceeds 64 bytes (${byteLen} bytes) on button "${btn.text}"`
        );

        // CONTRACT: Uses real imported canRouteCallback from tgcloud/lib/callback_router.js
        assert(
          canRouteCallback(btn.callback_data),
          `Missing callback route in real router for: "${btn.callback_data}" on button "${btn.text}"`
        );
      }
    }
  }

  assert(totalButtonsInspected >= 150, `Expected at least 150 buttons inspected across dynamic cases, got ${totalButtonsInspected}`);
});

test('REGRESSION TEST for Defect #1 — /delete_my_data buttons match real router', () => {
  const kb = keyboards.confirmationKeyboard('deldata', 'en');
  const buttons = kb.inline_keyboard.flat();

  const yesBtn = buttons.find((b) => b.text.includes('Yes'));
  const noBtn = buttons.find((b) => b.text.includes('Cancel'));

  assert.equal(yesBtn.callback_data, 'deldata_yes');
  assert.equal(noBtn.callback_data, 'deldata_no');

  assert.equal(canRouteCallback(yesBtn.callback_data), true, 'deldata_yes must be routed');
  assert.equal(canRouteCallback(noBtn.callback_data), true, 'deldata_no must be routed');
});

test('REGRESSION TEST for Defect #2 — All settings menu buttons match real router', () => {
  const kb = keyboards.settingsKeyboard({
    tz: 'UTC',
    remindersOn: true,
    fertileMsgsOn: false,
    isTeen: false,
    isPregnant: false,
  });
  const buttons = kb.inline_keyboard.flat();

  const expectedCallbacks = [
    'set_tz',
    'toggle_reminders',
    'toggle_fertile',
    'toggle_teen',
    'toggle_pregnancy',
    'menu:delete_data',
  ];

  for (const expected of expectedCallbacks) {
    const btn = buttons.find((b) => b.callback_data === expected);
    assert(btn != null, `Settings button for ${expected} must exist`);
    assert.equal(canRouteCallback(btn.callback_data), true, `Route must exist for ${expected}`);
  }
});
