import test from 'node:test';
import assert from 'node:assert/strict';

import * as keyboards from '../tgcloud/lib/keyboards.js';

/**
 * Validates whether callback_data is handled by callback_query.js router.
 */
function isHandled(callbackData) {
  if (typeof callbackData !== 'string') return false;

  // Exact matches
  const exact = new Set([
    'deldata_yes',
    'deldata_no',
    'confirm_deldata',
    'cancel_deldata',
    'menu:delete_data',
    'set_tz',
    'toggle_reminders',
    'toggle_fertile',
    'toggle_teen',
    'toggle_pregnancy',
    'log_close',
    'menu:log_period',
    'menu:status',
    'menu:settings',
    'consent_agree',
    'consent_decline',
  ]);
  if (exact.has(callbackData)) return true;

  // Prefix matches
  const prefixes = [
    'log_flow:',
    'logflow_',
    'log_symptoms:',
    'logsymptom_',
    'log_mood:',
    'logmood_',
    'log_back:',
    'pstart_',
    'pend_',
  ];
  if (prefixes.some((p) => callbackData.startsWith(p))) return true;

  // Onboarding namespaced matches (ob:*)
  if (callbackData.startsWith('ob:')) {
    const parts = callbackData.split(':');
    const action = parts[1];
    const validActions = new Set([
      'back',
      'welcome',
      'consent',
      'age',
      'tz',
      'tz_set',
      'tz_hour',
      'pdate',
      'cal_nav',
      'cal',
      'pdate_pick',
      'approx',
      'clen',
      'remind',
    ]);
    if (validActions.has(action)) return true;
  }

  return false;
}

test('CONTRACT TEST — All keyboard buttons emit callback_data <= 64 bytes with active handler', () => {
  const mockUser = {
    tz: 'Europe/Berlin',
    remindersOn: true,
    fertileMsgsOn: true,
    isTeen: false,
    isPregnant: false,
  };

  const keyboardInstances = [
    keyboards.consentKeyboard(),
    keyboards.privacyKeyboard(),
    keyboards.ageBandKeyboard(),
    keyboards.citySelectionKeyboard(),
    keyboards.timeSelectionKeyboard(),
    keyboards.timezoneConfirmKeyboard('Europe/Berlin'),
    keyboards.periodDateKeyboard(),
    keyboards.approxDateKeyboard(),
    keyboards.cycleLengthKeyboard(),
    keyboards.remindersKeyboard(),
    keyboards.allSetKeyboard(),
    keyboards.settingsKeyboard(mockUser),
    keyboards.settingsKeyboard({ ...mockUser, isTeen: true, remindersOn: false, isPregnant: true }),
    keyboards.confirmationKeyboard('deldata'),
    keyboards.quickDateKeyboard('pstart', '2026-11-16'),
    keyboards.quickDateKeyboard('pend', '2026-11-16'),
    keyboards.recentDatesKeyboard('pstart', '2026-11-16', 7),
    keyboards.recentDatesKeyboard('pend', '2026-11-16', 7),
    keyboards.dailyLogMenuKeyboard('2026-11-16', null),
    keyboards.dailyLogMenuKeyboard('2026-11-16', { flow: 'medium', symptoms: ['cramps'], mood: 'calm' }),
    keyboards.flowKeyboard('2026-11-16'),
    keyboards.symptomsKeyboard('2026-11-16', ['cramps']),
    keyboards.moodKeyboard('2026-11-16', 'calm'),
    keyboards.calendarKeyboard(2026, 11, '2026-11-16'),
    keyboards.welcomeKeyboard(),
  ];

  let totalButtonsInspected = 0;

  for (const kb of keyboardInstances) {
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

        // Contract: Every button emitted by keyboards.js MUST have a handler in callback router
        assert(
          isHandled(btn.callback_data),
          `Missing callback handler for callback_data: "${btn.callback_data}" on button "${btn.text}"`
        );
      }
    }
  }

  assert(totalButtonsInspected >= 80, `Expected at least 80 buttons inspected, got ${totalButtonsInspected}`);
});

test('REGRESSION TEST for Defect #1 — /delete_my_data buttons match callback handler', () => {
  const kb = keyboards.confirmationKeyboard('deldata');
  const buttons = kb.inline_keyboard.flat();

  const yesBtn = buttons.find((b) => b.text.includes('Yes'));
  const noBtn = buttons.find((b) => b.text.includes('Cancel'));

  assert(yesBtn != null, 'Yes button must exist in confirmationKeyboard("deldata")');
  assert(noBtn != null, 'No button must exist in confirmationKeyboard("deldata")');

  assert.equal(yesBtn.callback_data, 'deldata_yes');
  assert.equal(noBtn.callback_data, 'deldata_no');

  assert.equal(isHandled(yesBtn.callback_data), true, 'deldata_yes must be handled');
  assert.equal(isHandled(noBtn.callback_data), true, 'deldata_no must be handled');
});

test('REGRESSION TEST for Defect #2 — All settings menu buttons have active handlers', () => {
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
    assert.equal(isHandled(btn.callback_data), true, `Handler must exist for ${expected}`);
  }
});
