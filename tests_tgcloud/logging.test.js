import test from 'node:test';
import assert from 'node:assert/strict';

import { DomainError, ERROR_CODES, formatSafeErrorLog } from '../tgcloud/lib/errors.js';

test('Logging — Safe error formatting emits only handler and code, never dates or health data', () => {
  const sensitiveErrors = [
    new DomainError(ERROR_CODES.FUTURE_DATE, 'Period start date 2026-11-25 cannot be in the future.'),
    new DomainError(ERROR_CODES.OVERLAPPING_ENTRY, 'Date 2026-05-10 falls inside existing interval 2026-05-08 to 2026-05-14.'),
    new DomainError(ERROR_CODES.INVALID_DURATION, 'End date 2026-03-01 is before start date 2026-03-05.'),
    new Error('Database row with tgId 123456789 failed query on flow: heavy bleeding'),
  ];

  for (const err of sensitiveErrors) {
    const formatted = formatSafeErrorLog('message_handler', err);

    // 1. Must never contain ISO dates (\d{4}-\d{2}-\d{2})
    assert(
      !/\d{4}-\d{2}-\d{2}/.test(formatted),
      `Safe log must not leak date: "${formatted}"`
    );

    // 2. Must never contain user telegram IDs
    assert(
      !/123456789/.test(formatted),
      `Safe log must not leak user id: "${formatted}"`
    );

    // 3. Must never contain health words
    assert(
      !/bleeding|cramps|symptoms|period|flow/i.test(formatted),
      `Safe log must not leak health text: "${formatted}"`
    );

    // 4. Must follow safe shape: [handler] Error: <CODE/NAME>
    assert(
      /^\[message_handler\] Error: [A-Za-z0-9_]+$/.test(formatted),
      `Safe log must match standard error format: "${formatted}"`
    );
  }
});

test('Logging — Failing flows capture safe console output without date leaks', () => {
  const loggedLines = [];
  const origConsoleError = console.error;
  console.error = (msg) => loggedLines.push(String(msg));

  try {
    // Simulate failing handler flow catching a domain error with user dates in message
    const err = new DomainError(ERROR_CODES.DUPLICATE_ENTRY, 'Period on 2026-11-16 already logged');
    console.error(formatSafeErrorLog('message', err));
  } finally {
    console.error = origConsoleError;
  }

  assert.equal(loggedLines.length, 1);
  assert.equal(loggedLines[0], '[message] Error: DUPLICATE_ENTRY');
  assert(!loggedLines[0].includes('2026-11-16'));
});
