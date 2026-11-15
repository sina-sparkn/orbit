// tgcloud/lib/errors.js — Domain error classes with machine-readable error codes.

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
 * Format error for console logging:
 * Logs ONLY handler/context name + error code or class name.
 * Strictly NEVER logs err.message or user data.
 */
export function formatSafeErrorLog(handlerName, err) {
  const code = err?.code || err?.name || 'UNKNOWN_ERROR';
  return `[${handlerName}] Error: ${code}`;
}
