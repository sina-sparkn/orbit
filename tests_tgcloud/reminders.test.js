import test from 'node:test';
import assert from 'node:assert/strict';

import { getCatchUpBanners } from '../tgcloud/lib/reminders.js';
import { parseISODate, addDays } from '../tgcloud/lib/cycle.js';

test('Reminders — Period due within 2 days triggers heads-up banner', () => {
  const user = {
    lang: 'en',
    remindersOn: true,
    fertileMsgsOn: false,
    isPregnant: false,
    predictionsPaused: false,
  };
  const today = parseISODate('2026-11-16');

  // Next period expected starting 2 days from today (2026-11-18)
  const prediction = {
    isLate: false,
    daysLate: 0,
    nextPeriodRange: {
      start: addDays(today, 2),
      end: addDays(today, 4),
    },
    fertileRange: {
      start: addDays(today, -12),
      end: addDays(today, -6),
    },
  };

  const banners = getCatchUpBanners(user, prediction, today);
  assert.equal(banners.length, 1);
  assert.equal(banners[0].type, 'period_soon');
  assert(banners[0].text.includes('in ~2 days'));
});

test('Reminders — Late period triggers warning banner', () => {
  const user = {
    lang: 'en',
    remindersOn: true,
    fertileMsgsOn: false,
    isPregnant: false,
    predictionsPaused: false,
  };
  const today = parseISODate('2026-11-16');

  const prediction = {
    isLate: true,
    daysLate: 4,
    nextPeriodRange: {
      start: addDays(today, -8),
      end: addDays(today, -4),
    },
    fertileRange: null,
  };

  const banners = getCatchUpBanners(user, prediction, today);
  assert.equal(banners.length, 1);
  assert.equal(banners[0].type, 'period_late');
  assert(banners[0].text.includes('4 days past estimated range'));
});

test('Reminders — Fertile window banner fires only when user has opted in', () => {
  const today = parseISODate('2026-11-16');
  const prediction = {
    isLate: false,
    daysLate: 0,
    nextPeriodRange: {
      start: addDays(today, 14),
      end: addDays(today, 18),
    },
    fertileRange: {
      start: addDays(today, -2),
      end: addDays(today, 3), // today is inside fertile range
    },
  };

  // Opted out: fertileMsgsOn is false
  const userOptOut = { lang: 'en', remindersOn: true, fertileMsgsOn: false, isPregnant: false, predictionsPaused: false };
  assert.equal(getCatchUpBanners(userOptOut, prediction, today).length, 0);

  // Opted in: fertileMsgsOn is true
  const userOptIn = { lang: 'en', remindersOn: true, fertileMsgsOn: true, isPregnant: false, predictionsPaused: false };
  const banners = getCatchUpBanners(userOptIn, prediction, today);
  assert.equal(banners.length, 1);
  assert.equal(banners[0].type, 'fertile_window');
  assert(banners[0].text.includes('Fertile window'));
});

test('Reminders — Banners are suppressed when pregnant, predictions paused, or reminders off', () => {
  const today = parseISODate('2026-11-16');
  const prediction = {
    isLate: true,
    daysLate: 5,
    nextPeriodRange: { start: addDays(today, -5), end: addDays(today, -1) },
  };

  // Reminders off
  assert.equal(
    getCatchUpBanners({ remindersOn: false, fertileMsgsOn: true, isPregnant: false, predictionsPaused: false }, prediction, today).length,
    0
  );

  // Pregnant
  assert.equal(
    getCatchUpBanners({ remindersOn: true, fertileMsgsOn: true, isPregnant: true, predictionsPaused: false }, prediction, today).length,
    0
  );

  // Predictions paused
  assert.equal(
    getCatchUpBanners({ remindersOn: true, fertileMsgsOn: true, isPregnant: false, predictionsPaused: true }, prediction, today).length,
    0
  );
});
