// tests_tgcloud/phase2b.test.js — Tests for Natural Language Quick Capture & Life Stage Modes.

import test from 'node:test';
import assert from 'node:assert/strict';

import { parseQuickCapture, extractDate } from '../tgcloud/lib/nlp.js';
import { predictCycle } from '../tgcloud/lib/cycle.js';
import {
  TRACKING_MODES,
  CONTRACEPTION_TYPES,
  calculateGestationalAge,
  calculatePostpartumAge,
  getModeBanner,
} from '../tgcloud/lib/modes.js';
import {
  formatHomeCard,
  formatQuickCaptureCard,
  formatModesCard,
  formatContraceptionSelectCard,
  formatPregnancySetupCard,
} from '../tgcloud/lib/ui.js';
import {
  modesMenuKeyboard,
  pregnancySetupKeyboard,
  contraceptionTypeKeyboard,
  quickCaptureKeyboard,
} from '../tgcloud/lib/keyboards.js';
import { canRouteCallback } from '../tgcloud/lib/callback_router.js';

test('Phase 2b — NLP Date extraction handles relative, weekday, and explicit dates', () => {
  const todayStr = '2026-11-16'; // Monday

  assert.equal(extractDate('I started yesterday', todayStr), '2026-11-15');
  assert.equal(extractDate('Flow is heavy today', todayStr), '2026-11-16');
  assert.equal(extractDate('Period started 3 days ago', todayStr), '2026-11-13');
  assert.equal(extractDate('Period was on 2026-11-10', todayStr), '2026-11-10');
  assert.equal(extractDate('Started on Nov 12', todayStr), '2026-11-12');
});

test('Phase 2b — NLP Quick Capture parses complex compound health messages', () => {
  const todayStr = '2026-11-16';

  // 1. Period start with flow and pain
  const res1 = parseQuickCapture('period started yesterday, flow heavy, cramps 3/5', todayStr);
  assert.equal(res1.isMatch, true);
  assert.equal(res1.date, '2026-11-15');
  assert.equal(res1.periodAction, 'start');
  assert.equal(res1.dailyLog.flow, 'heavy');
  assert.equal(res1.dailyLog.painLevel, 3);
  assert(res1.dailyLog.symptoms.includes('cramps'));

  // 2. Cervical fluid and mood
  const res2 = parseQuickCapture('watery mucus today, feeling anxious and tired', todayStr);
  assert.equal(res2.isMatch, true);
  assert.equal(res2.date, '2026-11-16');
  assert.equal(res2.dailyLog.cervicalMucus, 'watery');
  assert.equal(res2.dailyLog.mood, 'anxious');
  assert(res2.dailyLog.symptoms.includes('fatigue'));

  // 3. Peak fertile fluid and unprotected intercourse
  const res3 = parseQuickCapture('egg white fluid, had unprotected sex today', todayStr);
  assert.equal(res3.isMatch, true);
  assert.equal(res3.dailyLog.cervicalMucus, 'egg_white');
  assert.equal(res3.dailyLog.sexActivity, 'unprotected');

  // 4. Period end with note
  const res4 = parseQuickCapture('period ended today note: feeling much better now', todayStr);
  assert.equal(res4.isMatch, true);
  assert.equal(res4.periodAction, 'end');
  assert.equal(res4.dailyLog.note, 'feeling much better now');

  // 5. Non-matching conversation text
  const resNonMatch = parseQuickCapture('hello how does this bot work?', todayStr);
  assert.equal(resNonMatch.isMatch, false);
});

test('Phase 2b — Gestational age math calculates weeks, days, trimester and due date', () => {
  const lmp = '2026-08-01';
  const today = '2026-11-16'; // 107 days pregnant = 15 weeks, 2 days

  const ga = calculateGestationalAge(lmp, today, false);
  assert(ga != null);
  assert.equal(ga.weeks, 15);
  assert.equal(ga.days, 2);
  assert.equal(ga.trimester, 2);
  assert.equal(ga.trimesterName, '2nd Trimester');
  assert.equal(ga.dueDate, '2027-05-08'); // LMP + 280 days
  assert(ga.daysUntilDue > 0);

  // Backward from due date
  const gaFromDue = calculateGestationalAge('2027-05-08', today, true);
  assert.equal(gaFromDue.weeks, 15);
  assert.equal(gaFromDue.days, 2);
  assert.equal(gaFromDue.lmpDate, '2026-08-01');
});

test('Phase 2b — Postpartum recovery math tracks weeks and days', () => {
  const birth = '2026-09-01';
  const today = '2026-11-16'; // 76 days = 10 weeks, 6 days

  const post = calculatePostpartumAge(birth, today);
  assert(post != null);
  assert.equal(post.weeks, 10);
  assert.equal(post.days, 6);
  assert(post.formattedAge.includes('10 weeks'));
});

test('Phase 2b — Mode banners provide tailored guidance and clinical disclaimers', () => {
  // Conceive mode
  const fakePred = {
    fertileRange: { start: '2026-11-20', end: '2026-11-26' },
  };
  const conceiveBanner = getModeBanner({ lang: 'en', mode: 'conceive' }, fakePred);
  assert(conceiveBanner.includes('Conceive Mode'));
  assert(conceiveBanner.includes('fertile window'));

  // Pregnancy-avoidance mode is disabled to avoid contraceptive liability
  assert.equal(TRACKING_MODES.avoid, undefined);
  assert.equal(getModeBanner({ lang: 'en', mode: 'avoid' }), null);

  // Contraception mode mentions withdrawal bleeds and method
  const contraBanner = getModeBanner({ lang: 'en', mode: 'contraception', contraceptionType: 'combined_pill' });
  assert(contraBanner.includes('Contraception Mode'));
  assert(contraBanner.includes('Combined Oral Contraceptive'));
  assert(contraBanner.includes('withdrawal bleed'));
});

test('Phase 2b — Home card adapts dynamically to active user mode', () => {
  const userPreg = {
    id: 1,
    tgId: 100,
    lang: 'en',
    mode: 'pregnancy',
    pregnancyDueDate: '2027-05-08',
    isTeen: false,
    typicalCycleLength: 28,
  };
  const periods = [{ startDate: '2026-08-01', endDate: '2026-08-05' }];
  const cardPreg = formatHomeCard(userPreg, periods, null, '2026-11-16');

  assert(cardPreg.text.includes('Pregnancy Status:'));
  assert(cardPreg.text.includes('Progress:'));
  assert(cardPreg.text.includes('2nd Trimester'));
  assert(cardPreg.text.includes('Due Date:'));

  // Contraception mode
  const userContra = {
    id: 2,
    tgId: 200,
    lang: 'en',
    mode: 'contraception',
    contraceptionType: 'hormonal_iud',
    isTeen: false,
    typicalCycleLength: 28,
  };
  const cardContra = formatHomeCard(userContra, periods, null, '2026-11-16');
  assert(cardContra.text.includes('Contraception Mode Active:'));
  assert(cardContra.text.includes('Hormonal IUD'));
});

test('Phase 2b — All Phase 2b keyboards comply with <= 64 byte constraint and route cleanly', () => {
  const keyboardsToTest = [
    modesMenuKeyboard('tracking'),
    modesMenuKeyboard('conceive'),
    modesMenuKeyboard('contraception'),
    pregnancySetupKeyboard(true),
    pregnancySetupKeyboard(false),
    contraceptionTypeKeyboard('combined_pill'),
    quickCaptureKeyboard(),
  ];

  let buttonCount = 0;
  for (const kb of keyboardsToTest) {
    assert(Array.isArray(kb.inline_keyboard), 'Must have inline_keyboard');
    for (const row of kb.inline_keyboard) {
      for (const btn of row) {
        buttonCount++;
        assert(typeof btn.text === 'string' && btn.text.length > 0);
        assert(typeof btn.callback_data === 'string');

        const byteLen = Buffer.byteLength(btn.callback_data, 'utf8');
        assert(
          byteLen <= 64,
          `callback_data "${btn.callback_data}" exceeds 64 bytes (${byteLen} bytes) on button "${btn.text}"`
        );

        assert(
          canRouteCallback(btn.callback_data),
          `Missing callback route in real router for: "${btn.callback_data}" on button "${btn.text}"`
        );
      }
    }
  }

  assert(buttonCount >= 20, `Expected at least 20 buttons inspected, got ${buttonCount}`);
});

test('Phase 2b — predictCycle honors user lutealPhaseLength and clamps safely', () => {
  const periods = [{ startDate: '2026-10-01' }, { startDate: '2026-10-29' }];
  const pred14 = predictCycle(periods, { today: new Date('2026-11-05T00:00:00Z'), lutealPhaseLength: 14 });
  const pred11 = predictCycle(periods, { today: new Date('2026-11-05T00:00:00Z'), lutealPhaseLength: 11 });
  assert.notEqual(
    pred14.ovulationPoint.toISOString().slice(0, 10),
    pred11.ovulationPoint.toISOString().slice(0, 10),
  );
  // Clamping: 25 is clamped to 16 days before next period
  const predClamped = predictCycle(periods, { today: new Date('2026-11-05T00:00:00Z'), lutealPhaseLength: 25 });
  const pred16 = predictCycle(periods, { today: new Date('2026-11-05T00:00:00Z'), lutealPhaseLength: 16 });
  assert.equal(predClamped.ovulationPoint.toISOString(), pred16.ovulationPoint.toISOString());
});
