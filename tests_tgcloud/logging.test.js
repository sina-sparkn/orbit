import test from 'node:test';
import assert from 'node:assert/strict';

import {
  DomainError,
  ERROR_CODES,
  formatSafeErrorLog,
  formatGenericError,
  getErrorRef,
  redactErrorMessage,
} from '../tgcloud/lib/errors.js';

test('Logging — Domain errors log only handler name and code with ref, never dates or user message', () => {
  const domainErrors = [
    new DomainError(ERROR_CODES.FUTURE_DATE, 'Period start date 2026-11-25 cannot be in the future.'),
    new DomainError(ERROR_CODES.OVERLAPPING_ENTRY, 'Date 2026-05-10 falls inside existing interval 2026-05-08 to 2026-05-14.'),
    new DomainError(ERROR_CODES.INVALID_DURATION, 'End date 2026-03-01 is before start date 2026-03-05.'),
    new DomainError(ERROR_CODES.DUPLICATE_ENTRY, 'Log on 2026-11-16 already exists for user 987654321.'),
  ];

  for (const err of domainErrors) {
    const formatted = formatSafeErrorLog('message_handler', err);

    // 1. Must never contain ISO dates (\d{4}-\d{2}-\d{2})
    assert(
      !/\d{4}-\d{2}-\d{2}/.test(formatted),
      `Domain error log must not leak date: "${formatted}"`
    );

    // 2. Must never contain user telegram IDs
    assert(
      !/987654321/.test(formatted),
      `Domain error log must not leak user id: "${formatted}"`
    );

    // 3. Must match shape: [handler] <CODE> (Ref: E-XXXX)
    assert(
      /^\[message_handler\] [A-Za-z0-9_]+ \(Ref: E-[0-9A-F]{4}\)$/.test(formatted),
      `Safe log must match domain format: "${formatted}"`
    );
  }
});

test('Logging — Infrastructure db errors preserve column name while redacting digits, quotes, and dates', () => {
  const dbError = new Error('Failed to prepare query [1]: no such column: periods.is_approximate');
  const formatted = formatSafeErrorLog('db_service', dbError);

  // 1. Preserves column name
  assert(
    formatted.includes('periods.is_approximate'),
    `Db error log must keep column name: "${formatted}"`
  );

  // 2. Preserves error class
  assert(
    formatted.includes('Error:'),
    `Db error log must keep error class: "${formatted}"`
  );

  // 3. Digits are redacted
  assert(
    !/\[1\]/.test(formatted) && formatted.includes('[[num]]'),
    `Query number [1] must be redacted to [[num]]: "${formatted}"`
  );

  // 4. Includes reference code
  assert(
    /Ref: E-[0-9A-F]{4}/.test(formatted),
    `Must include reference code: "${formatted}"`
  );

  // Sensitive DB error with user data in quotes and dates
  const sensitiveDbErr = new Error("Query failed on table 'daily_logs' for user 123456789 on date 2026-11-16 with value 'heavy cramps'");
  const sensitiveFormatted = formatSafeErrorLog('db_service', sensitiveDbErr);

  assert(!sensitiveFormatted.includes('123456789'), 'Must not leak user id');
  assert(!sensitiveFormatted.includes('2026-11-16'), 'Must not leak date');
  assert(!sensitiveFormatted.includes('heavy cramps'), 'Must not leak quoted user content');
  assert(sensitiveFormatted.includes('[str]'), 'Must redact quoted string');
  assert(sensitiveFormatted.includes('[num]'), 'Must redact numeric id');
  assert(sensitiveFormatted.includes('[date]'), 'Must redact date');
});

test('Logging — Captured console: db error logs column name, domain error logs no dates', () => {
  const loggedLines = [];
  const origConsoleError = console.error;
  console.error = (msg) => loggedLines.push(String(msg));

  try {
    // 1. Db error
    const dbErr = new Error('table users has no column named is_approx_tz');
    console.error(formatSafeErrorLog('message', dbErr));

    // 2. Domain error with sensitive date
    const domainErr = new DomainError(ERROR_CODES.FUTURE_DATE, 'Start date 2026-11-30 is in the future');
    console.error(formatSafeErrorLog('message', domainErr));
  } finally {
    console.error = origConsoleError;
  }

  assert.equal(loggedLines.length, 2);

  // Db error assertions:
  assert(
    loggedLines[0].includes('is_approx_tz'),
    `Captured db log must contain column name: "${loggedLines[0]}"`
  );
  assert(
    loggedLines[0].includes('Ref: E-'),
    `Captured db log must contain Ref code: "${loggedLines[0]}"`
  );

  // Domain error assertions:
  assert(
    loggedLines[1].includes('FUTURE_DATE'),
    `Captured domain log must contain error code: "${loggedLines[1]}"`
  );
  assert(
    !loggedLines[1].includes('2026-11-30'),
    `Captured domain log must NOT contain date: "${loggedLines[1]}"`
  );
  assert(
    loggedLines[1].includes('Ref: E-'),
    `Captured domain log must contain Ref code: "${loggedLines[1]}"`
  );
});

test('Logging — formatGenericError provides matching reference code for user message', () => {
  const err = new Error('no such column: periods.is_approximate');
  const userMsg = formatGenericError(err);
  const logLine = formatSafeErrorLog('message', err);

  const ref = getErrorRef(err);
  assert(userMsg.includes(`(Ref: ${ref})`), `User message must contain ref ${ref}`);
  assert(logLine.includes(`(Ref: ${ref})`), `Log line must contain ref ${ref}`);
});
