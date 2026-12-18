// Local mock of the TGCloud 'sdk' module for deterministic offline test execution.

export * from './db.js';

export class BotApiError extends Error {
  constructor(message, code, parameters) {
    super(message);
    this.name = 'BotApiError';
    this.code = code;
    this.description = message;
    this.parameters = parameters;
  }
}

export class EndpointError extends Error {
  constructor(description, parameters) {
    super(description);
    this.name = 'EndpointError';
    this.description = description;
    this.parameters = parameters;
  }
}

export class InputFile {
  constructor(bytes, filename, opts) {
    this.bytes = bytes;
    this.filename = filename;
    this.opts = opts;
  }
}

export const api = new Proxy(
  {},
  {
    get(target, prop) {
      if (prop in target) return target[prop];
      return async function () {
        return { ok: true };
      };
    },
  },
);

export const fetch = async () => ({
  status: 200,
  ok: true,
  json: async () => ({}),
  text: async () => '',
});
