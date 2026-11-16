// tgcloud/lib/relay_config.js — Configuration for Cloudflare Worker proactive reminder relay.
// Zero secrets are hardcoded here by default. Update with your deployed worker URL and secret,
// or run `node scripts/gen-relay-secret.mjs` to configure automatically.

export const RELAY_CONFIG = {
  url: '',
  secret: '',
};
