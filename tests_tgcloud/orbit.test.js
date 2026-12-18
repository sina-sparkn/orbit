import test from 'node:test';
import assert from 'node:assert/strict';

import { resolveCityToTimezone } from '../tgcloud/lib/timezone.js';
import {
  parseISODate,
  predictCycle,
} from '../tgcloud/lib/cycle.js';

test('City name resolution resolves common cities and direct IANA names', () => {
  assert.equal(resolveCityToTimezone('Berlin'), 'Europe/Berlin');
  assert.equal(resolveCityToTimezone('Mexico City'), 'America/Mexico_City');
  assert.equal(resolveCityToTimezone('America/New_York'), 'America/New_York');
  assert.equal(resolveCityToTimezone('UnknownNonExistentCity'), null);
});

test('Cycle prediction cold-start returns range and confidence label', () => {
  const anchor = parseISODate('2025-01-01');
  const pred = predictCycle([anchor], {
    today: anchor,
    userTypicalLength: 28,
  });

  assert.equal(pred.confidence, 'very low');
  assert(pred.nextPeriodRange.start < pred.nextPeriodRange.end);
  assert(pred.ovulationRange.start < pred.nextPeriodRange.start);
});

test('Cycle prediction with approximate period date marks low confidence', () => {
  const anchor = parseISODate('2025-01-01');
  const pred = predictCycle([anchor], {
    today: anchor,
    isApproximate: true,
  });

  assert.equal(pred.confidence, 'low');
});

test('Keyboards have correct structure and options per specification', async () => {
  const {
    citySelectionKeyboard,
    approxDateKeyboard,
    cycleLengthKeyboard,
    allSetKeyboard,
    calendarKeyboard,
  } = await import('../tgcloud/lib/keyboards.js');

  // City selection options
  const cityKb = citySelectionKeyboard('en');
  assert(cityKb.inline_keyboard.length >= 4);

  // Approx date keyboard contains "More than a month ago"
  const approxKb = approxDateKeyboard('en');
  const flatApprox = approxKb.inline_keyboard.flat();
  const monthAgoBtn = flatApprox.find((b) => b.text === 'More than a month ago');
  assert(monthAgoBtn != null);
  assert.equal(monthAgoBtn.callback_data, 'ob:approx:35');

  // Cycle length keyboard contains buttons 25 through 35, plus Irregular and Other
  const clenKb = cycleLengthKeyboard('en');
  const flatClen = clenKb.inline_keyboard.flat();
  for (let l = 25; l <= 35; l++) {
    const btn = flatClen.find((b) => b.text === String(l));
    assert(btn != null);
    assert.equal(btn.callback_data, `ob:clen:${l}`);
  }
  assert(flatClen.some((b) => b.callback_data === 'ob:clen:irregular'));
  assert(flatClen.some((b) => b.callback_data === 'ob:clen:other'));

  // All set card has 3 clear buttons
  const allSetKb = allSetKeyboard('en');
  const flatAllSet = allSetKb.inline_keyboard.flat();
  assert(flatAllSet.some((b) => b.text.includes('Log period')));
  assert(flatAllSet.some((b) => b.text.includes('My cycle')));
  assert(flatAllSet.some((b) => b.text.includes('Settings & Privacy')));

  // Calendar keyboard navigation
  const calKb = calendarKeyboard(2025, 6, '2025-06-15', 'en');
  assert(calKb.inline_keyboard.length >= 4);
});

test('Predictions always yield date ranges and ovulation strictly precedes next period', () => {
  const dates = [
    parseISODate('2025-01-01'),
    parseISODate('2025-01-29'),
    parseISODate('2025-02-27'),
    parseISODate('2025-03-28'),
  ];
  const pred = predictCycle(dates, { today: parseISODate('2025-04-01') });

  assert(pred.nextPeriodRange.start < pred.nextPeriodRange.end);
  assert(pred.ovulationRange.start < pred.ovulationRange.end);
  assert(pred.ovulationRange.end < pred.nextPeriodRange.start);
  assert(pred.fertileRange.start < pred.fertileRange.end);
});
