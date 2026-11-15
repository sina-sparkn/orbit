// tgcloud/lib/errors.js — Domain error classes with machine-readable error codes and safe logging.

import { MESSAGES } from './strings.js';

export class DomainError extends Error {
  constructor(code, userMessage) {
    super(userMessage);
    this.name = 'DomainError';
    this.code = code;
    this.userMessage = userMessage;
  }
}

export const ERROR_CODES = {
  FUTURE_DATE: 'FUTURE_DATE',
  DUPLICATE_ENTRY: 'DUPLICATE_ENTRY',
  OVERLAPPING_ENTRY: 'OVERLAPPING_ENTRY',
  RECORD_NOT_FOUND: 'RECORD_NOT_FOUND',
  INVALID_DURATION: 'INVALID_DURATION',
  INVALID_CYCLE_LENGTH: 'INVALID_CYCLE_LENGTH',
  UNCONSENTED_ACCESS: 'UNCONSENTED_ACCESS',
  NON_PRIVATE_CHAT: 'NON_PRIVATE_CHAT',
};

/**
 * Generate a short 4-hex reference code derived from error class/name (e.g. "Ref: E-3F9A")
 * so user screenshots can be matched directly to error logs.
 */
export function getErrorRef(err) {
  const className = err?.constructor?.name || err?.name || 'Error';
  let h = 0;
  for (let i = 0; i < className.length; i++) {
    h = (Math.imul(31, h) + className.charCodeAt(i)) | 0;
  }
  const folded = (((h >>> 16) ^ (h & 0xffff)) >>> 0).toString(16).toUpperCase().padStart(4, '0');
  return `E-${folded}`;
}

/**
 * Redact sensitive data from infrastructure error messages:
 * - Digits (user IDs, chat IDs, coordinates) replaced with [num]
 * - Quoted strings (user-supplied strings, note text) replaced with [str]
 * - Date-like patterns replaced with [date]
 * Preserves unquoted schema/column identifiers like 'periods.is_approximate'.
 */
export function redactErrorMessage(message) {
  if (!message || typeof message !== 'string') return '';
  return message
    .replace(/\b\d{4}[-/.]\d{1,2}[-/.]\d{1,2}(?:T[0-9:.]+Z?)?\b/gi, '[date]')
    .replace(/\b\d{1,2}[-/.]\d{1,2}[-/.]\d{2,4}\b/g, '[date]')
    .replace(/'[^']*'/g, "'[str]'")
    .replace(/"[^"]*"/g, '"[str]"')
    .replace(/\d+/g, '[num]');
}

/**
 * Format error for console logging in top-level catch:
 * - Domain errors (typed, with a code): log handler name + code only.
 * - Infrastructure errors (db, fetch, BotApiError): log handler name + error class + message with
 *   digits, quoted strings, and date-like strings redacted (so column names stay readable).
 * - Never log update payloads, message text, or user records.
 * - Includes reference code (Ref: E-XXXX) matching user-facing message.
 */
export function formatSafeErrorLog(handlerName, err) {
  const ref = getErrorRef(err);
  if (err instanceof DomainError || err?.name === 'DomainError') {
    const code = err.code || 'DOMAIN_ERROR';
    return `[${handlerName}] ${code} (Ref: ${ref})`;
  }

  const className = err?.constructor?.name || err?.name || 'Error';
  const redacted = redactErrorMessage(err?.message || '');
  const msgPart = redacted ? `: ${redacted}` : '';
  return `[${handlerName}] ${className}${msgPart} (Ref: ${ref})`;
}

/**
 * Format user-facing generic error message with reference code:
 * "An error occurred while processing your request. Please try again in a moment. (Ref: E-3F9A)"
 */
export function formatGenericError(errOrRef) {
  const ref = typeof errOrRef === 'string' ? errOrRef : getErrorRef(errOrRef);
  return `${MESSAGES.error_generic} (Ref: ${ref})`;
}
