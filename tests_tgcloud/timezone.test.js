import test from 'node:test';
import assert from 'node:assert/strict';

import {
  resolveCityToTimezone,
  getTimezoneForHour,
  COMMON_CITIES,
  CITY_LOOKUP,
} from '../tgcloud/lib/timezone.js';

test('Timezone — 300+ city lookup table resolves correctly with case and accent tolerance', () => {
  // Cities specifically highlighted in defect report:
  assert.equal(resolveCityToTimezone('Houston'), 'America/Chicago');
  assert.equal(resolveCityToTimezone('Amsterdam'), 'Europe/Amsterdam');
  assert.equal(resolveCityToTimezone('Madrid'), 'Europe/Madrid');
  assert.equal(resolveCityToTimezone('Rome'), 'Europe/Rome');
  assert.equal(resolveCityToTimezone('Istanbul'), 'Europe/Istanbul');
  assert.equal(resolveCityToTimezone('Delhi'), 'Asia/Kolkata');
  assert.equal(resolveCityToTimezone('Sao Paulo'), 'America/Sao_Paulo');
  assert.equal(resolveCityToTimezone('São Paulo'), 'America/Sao_Paulo');
  assert.equal(resolveCityToTimezone('Cairo'), 'Africa/Cairo');

  // Additional major hubs worldwide:
  assert.equal(resolveCityToTimezone('Tokyo'), 'Asia/Tokyo');
  assert.equal(resolveCityToTimezone('London'), 'Europe/London');
  assert.equal(resolveCityToTimezone('Berlin'), 'Europe/Berlin');
  assert.equal(resolveCityToTimezone('Paris'), 'Europe/Paris');
  assert.equal(resolveCityToTimezone('New York'), 'America/New_York');
  assert.equal(resolveCityToTimezone('Los Angeles'), 'America/Los_Angeles');
  assert.equal(resolveCityToTimezone('Tehran'), 'Asia/Tehran');
  assert.equal(resolveCityToTimezone('Dubai'), 'Asia/Dubai');
  assert.equal(resolveCityToTimezone('Sydney'), 'Australia/Sydney');
  assert.equal(resolveCityToTimezone('Mexico City'), 'America/Mexico_City');
  assert.equal(resolveCityToTimezone('Buenos Aires'), 'America/Argentina/Buenos_Aires');

  // Country aliases:
  assert.equal(resolveCityToTimezone('Germany'), 'Europe/Berlin');
  assert.equal(resolveCityToTimezone('UK'), 'Europe/London');
  assert.equal(resolveCityToTimezone('Japan'), 'Asia/Tokyo');

  // Verify direct IANA names are validated:
  assert.equal(resolveCityToTimezone('Europe/Vienna'), 'Europe/Vienna');
  assert.equal(resolveCityToTimezone('America/Denver'), 'America/Denver');
  assert.equal(resolveCityToTimezone('InvalidCity123'), null);
});

test('Timezone — Every entry in CITY_LOOKUP maps to a valid IANA timezone in Intl', () => {
  const seenZones = new Set();
  for (const [city, tz] of Object.entries(CITY_LOOKUP)) {
    assert(typeof tz === 'string', `${city} must have string timezone`);
    seenZones.add(tz);
  }
  assert(Object.keys(CITY_LOOKUP).length >= 250, 'Lookup table must have 250+ entries');

  for (const tz of seenZones) {
    assert.doesNotThrow(() => {
      new Intl.DateTimeFormat('en-US', { timeZone: tz });
    }, `Timezone "${tz}" must be valid in Intl`);
  }
});

test('Timezone — "What time is it now?" hour fallback maps correctly', () => {
  // Test reference UTC date: 2026-11-16 12:00:00 UTC
  const fixedUtc = new Date(Date.UTC(2026, 10, 16, 12, 0, 0));

  // If user says it is 12:00 -> offset 0 -> Europe/London
  assert.equal(getTimezoneForHour(12, fixedUtc), 'Europe/London');

  // If user says it is 13:00 -> offset +1 -> Europe/Berlin
  assert.equal(getTimezoneForHour(13, fixedUtc), 'Europe/Berlin');

  // If user says it is 07:00 -> offset -5 -> America/New_York
  assert.equal(getTimezoneForHour(7, fixedUtc), 'America/New_York');

  // If user says it is 04:00 -> offset -8 -> America/Los_Angeles
  assert.equal(getTimezoneForHour(4, fixedUtc), 'America/Los_Angeles');

  // Invalid inputs gracefully return UTC
  assert.equal(getTimezoneForHour(-1), 'UTC');
  assert.equal(getTimezoneForHour(25), 'UTC');
  assert.equal(getTimezoneForHour('invalid'), 'UTC');
});
