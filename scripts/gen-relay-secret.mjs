#!/usr/bin/env node
// scripts/gen-relay-secret.mjs — Generates a 256-bit cryptographically secure secret
// for HMAC-SHA256 authentication between TGCloud and Cloudflare Worker Relay.

import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const projectRoot = path.resolve(__dirname, '..');

const secret = crypto.randomBytes(32).toString('hex');
const configPath = path.join(projectRoot, 'tgcloud', 'lib', 'relay_config.js');

const workerUrl = process.argv[2] || '';

const fileContent = `// tgcloud/lib/relay_config.js — Configuration for Cloudflare Worker proactive reminder relay.
// Generated on ${new Date().toISOString()}

export const RELAY_CONFIG = {
  url: '${workerUrl}',
  secret: '${secret}',
};
`;

fs.writeFileSync(configPath, fileContent, 'utf-8');

console.log('✅ Generated new 256-bit Relay Secret and wrote to tgcloud/lib/relay_config.js');
console.log('\nNext steps to configure Cloudflare Worker Relay:');
console.log('1. Set RELAY_SECRET in Cloudflare Worker:');
console.log(`   echo "${secret}" | npx wrangler secret put RELAY_SECRET --cwd relay`);
console.log('2. Set BOT_TOKEN in Cloudflare Worker (from Telegram BotFather):');
console.log('   npx wrangler secret put BOT_TOKEN --cwd relay');
if (!workerUrl) {
  console.log('3. After deploying the worker with "npm run deploy --prefix relay",');
  console.log('   set the Worker URL in tgcloud/lib/relay_config.js (or pass it as an argument: node scripts/gen-relay-secret.mjs <URL>)');
}
