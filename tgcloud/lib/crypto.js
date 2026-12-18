// tgcloud/lib/crypto.js — Authenticated AES-256-GCM field encryption, HMAC blind indexing, and key management.
// Never hardcodes secrets and never stores keys in the database.

import { fetch } from 'sdk';

const ENC_PREFIX = 'enc:v1:';
const TOKEN_PREFIX = 'tok:v1:';
const PBKDF2_ITERATIONS = 100_000;
const KEY_LENGTH_BITS = 256;
const IV_LENGTH_BYTES = 12;

let customKeyProvider = null;
let remoteKmsConfig = null;
let cachedKmsSecret = null;
let cachedKmsExpiresAt = 0;

function toBase64(bytes) {
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary);
}

function fromBase64(b64) {
  const binary = atob(b64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

/**
 * Registers a custom encryption key provider `() => Promise<CryptoKey | string | Uint8Array | null>`.
 * Key material must come from an external secret manager / runtime injection, never the repo or DB.
 */
export function setEncryptionKeyProvider(providerFn) {
  customKeyProvider = typeof providerFn === 'function' ? providerFn : null;
}

/**
 * Configures a remote HTTPS KMS / secret broker endpoint returning `{ key: "<64-hex-or-passphrase>" }`.
 */
export function configureRemoteKmsKeyProvider(config) {
  if (!config || !config.url || !config.authToken) {
    remoteKmsConfig = null;
    cachedKmsSecret = null;
    cachedKmsExpiresAt = 0;
    return;
  }
  remoteKmsConfig = {
    url: String(config.url),
    authToken: String(config.authToken),
    cacheTtlMs: Number.isFinite(Number(config.cacheTtlMs)) ? Number(config.cacheTtlMs) : 300_000,
  };
  cachedKmsSecret = null;
  cachedKmsExpiresAt = 0;
}

function getRuntimeEnvKeyMaterial() {
  try {
    const procEnvKey = globalThis.process?.env?.ORBIT_ENCRYPTION_KEY;
    if (procEnvKey && typeof procEnvKey === 'string' && procEnvKey.trim().length >= 16) {
      return procEnvKey.trim();
    }
  } catch {
    // Ignore in isolates without process global
  }
  const globalKey = globalThis.__ORBIT_ENCRYPTION_KEY__;
  if (globalKey && (typeof globalKey === 'string' || globalKey instanceof Uint8Array)) {
    return globalKey;
  }
  return null;
}

async function fetchRemoteKmsKeyMaterial() {
  if (!remoteKmsConfig) return null;
  const now = Date.now();
  if (cachedKmsSecret && now < cachedKmsExpiresAt) {
    return cachedKmsSecret;
  }
  const res = await fetch(remoteKmsConfig.url, {
    method: 'GET',
    headers: {
      Authorization: `Bearer ${remoteKmsConfig.authToken}`,
      Accept: 'application/json',
    },
  });
  if (!res.ok) {
    throw new Error(`Remote KMS key retrieval failed with HTTP ${res.status}`);
  }
  const data = await res.json();
  if (!data || typeof data.key !== 'string' || data.key.length < 16) {
    throw new Error('Remote KMS returned invalid key payload.');
  }
  cachedKmsSecret = data.key;
  cachedKmsExpiresAt = now + remoteKmsConfig.cacheTtlMs;
  return cachedKmsSecret;
}

/**
 * Derives a non-extractable AES-256-GCM CryptoKey from a secret string and salt using PBKDF2-SHA256.
 */
export async function deriveAesGcmKey(secret, salt = 'orbit-health-v1') {
  if (!secret || typeof secret !== 'string' || secret.length < 16) {
    throw new Error('Encryption secret must be a string of at least 16 characters.');
  }
  const enc = new TextEncoder();
  const baseKey = await crypto.subtle.importKey(
    'raw',
    enc.encode(secret),
    { name: 'PBKDF2' },
    false,
    ['deriveKey'],
  );
  return await crypto.subtle.deriveKey(
    {
      name: 'PBKDF2',
      salt: enc.encode(salt),
      iterations: PBKDF2_ITERATIONS,
      hash: 'SHA-256',
    },
    baseKey,
    { name: 'AES-GCM', length: KEY_LENGTH_BITS },
    false,
    ['encrypt', 'decrypt'],
  );
}

/**
 * Imports a raw 32-byte key (Uint8Array or 64-char hex string) as an AES-256-GCM CryptoKey.
 */
export async function importRawAesKey(rawKey) {
  let bytes;
  if (rawKey instanceof Uint8Array) {
    bytes = rawKey;
  } else if (typeof rawKey === 'string' && /^[0-9a-fA-F]{64}$/.test(rawKey.trim())) {
    const clean = rawKey.trim();
    bytes = new Uint8Array(32);
    for (let i = 0; i < 32; i++) {
      bytes[i] = parseInt(clean.slice(i * 2, i * 2 + 2), 16);
    }
  } else {
    throw new Error('Raw AES-256 key must be 32 bytes or a 64-character hex string.');
  }
  if (bytes.length !== 32) {
    throw new Error('AES-256 key must be exactly 32 bytes.');
  }
  return await crypto.subtle.importKey(
    'raw',
    bytes,
    { name: 'AES-GCM', length: KEY_LENGTH_BITS },
    false,
    ['encrypt', 'decrypt'],
  );
}

async function resolveRawKeySource(explicitKey = null) {
  if (explicitKey != null) {
    return { source: explicitKey, mode: 'explicit' };
  }
  if (customKeyProvider) {
    const provided = await customKeyProvider();
    if (provided != null) return { source: provided, mode: 'custom_provider' };
  }
  const envKey = getRuntimeEnvKeyMaterial();
  if (envKey != null) {
    return { source: envKey, mode: 'runtime_env' };
  }
  if (remoteKmsConfig) {
    const kmsKey = await fetchRemoteKmsKeyMaterial();
    if (kmsKey != null) return { source: kmsKey, mode: 'remote_kms' };
  }
  return { source: null, mode: 'inactive_no_secret_store' };
}

export async function resolveCryptoKey(explicitKey = null) {
  const { source } = await resolveRawKeySource(explicitKey);
  if (!source) return null;
  if (typeof CryptoKey !== 'undefined' && source instanceof CryptoKey) {
    return source;
  }
  if (source instanceof Uint8Array || (typeof source === 'string' && /^[0-9a-fA-F]{64}$/.test(source.trim()))) {
    return await importRawAesKey(source);
  }
  if (typeof source === 'string') {
    return await deriveAesGcmKey(source);
  }
  throw new Error('Unsupported encryption key type.');
}

/**
 * Verifies whether application-level encryption is genuinely active on this runtime.
 * Never assumes encryption is active merely because crypto.js is present.
 */
export async function getEncryptionStatus() {
  try {
    const { source, mode } = await resolveRawKeySource(null);
    if (!source) {
      return {
        active: false,
        mode: 'inactive_no_secret_store',
        algorithm: 'AES-256-GCM',
      };
    }
    const key = await resolveCryptoKey(source);
    return {
      active: Boolean(key),
      mode: key ? mode : 'inactive_no_secret_store',
      algorithm: 'AES-256-GCM',
    };
  } catch {
    return {
      active: false,
      mode: 'error_key_resolution_failed',
      algorithm: 'AES-256-GCM',
    };
  }
}

export async function hasEncryptionKey() {
  const status = await getEncryptionStatus();
  return status.active;
}

export function isEncryptedValue(value) {
  return typeof value === 'string' && value.startsWith(ENC_PREFIX);
}

/**
 * Computes a deterministic HMAC-SHA256 blind-index token for encrypted date lookups
 * (`start_date_token`, `log_date_token`) when raw key material is available.
 * Falls back to AES-key-free null when using an opaque non-extractable CryptoKey.
 */
export async function computeBlindToken(value, explicitKey = null, context = '') {
  if (value === null || value === undefined || value === '') return null;
  const { source } = await resolveRawKeySource(explicitKey);
  if (!source) return null;

  let keyBytes = null;
  if (typeof source === 'string') {
    keyBytes = new TextEncoder().encode(`orbit-blind-index:v1:${source}`);
  } else if (source instanceof Uint8Array) {
    const prefix = new TextEncoder().encode('orbit-blind-index:v1:');
    keyBytes = new Uint8Array(prefix.length + source.length);
    keyBytes.set(prefix, 0);
    keyBytes.set(source, prefix.length);
  } else {
    return null;
  }

  const hmacKey = await crypto.subtle.importKey(
    'raw',
    keyBytes,
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  );
  const sig = await crypto.subtle.sign(
    'HMAC',
    hmacKey,
    new TextEncoder().encode(`${context}:${String(value)}`),
  );
  const hex = Array.from(new Uint8Array(sig))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
  return `${TOKEN_PREFIX}${hex}`;
}

/**
 * Encrypts a UTF-8 string using AES-256-GCM with a fresh 96-bit random IV and optional AAD context.
 * Format: `enc:v1:<base64_iv>:<base64_ciphertext_with_auth_tag>`
 */
export async function encryptField(plaintext, explicitKey = null, aadContext = '') {
  if (plaintext === null || plaintext === undefined) return plaintext;
  const str = String(plaintext);
  if (isEncryptedValue(str)) return str;

  const key = await resolveCryptoKey(explicitKey);
  if (!key) {
    throw new Error('No encryption key configured.');
  }

  const iv = crypto.getRandomValues(new Uint8Array(IV_LENGTH_BYTES));
  const enc = new TextEncoder();
  const alg = { name: 'AES-GCM', iv };
  if (aadContext) {
    alg.additionalData = enc.encode(aadContext);
  }

  const cipherBuffer = await crypto.subtle.encrypt(alg, key, enc.encode(str));
  return `${ENC_PREFIX}${toBase64(iv)}:${toBase64(new Uint8Array(cipherBuffer))}`;
}

/**
 * Decrypts an `enc:v1:...` string. Plaintext legacy values pass through untouched for safe migration.
 */
export async function decryptField(ciphertext, explicitKey = null, aadContext = '') {
  if (ciphertext === null || ciphertext === undefined) return ciphertext;
  if (typeof ciphertext !== 'string') return ciphertext;
  if (!isEncryptedValue(ciphertext)) return ciphertext;

  const key = await resolveCryptoKey(explicitKey);
  if (!key) {
    throw new Error('Cannot decrypt field without an encryption key.');
  }

  const payload = ciphertext.slice(ENC_PREFIX.length);
  const sepIdx = payload.indexOf(':');
  if (sepIdx <= 0) {
    throw new Error('Malformed encrypted payload.');
  }

  const iv = fromBase64(payload.slice(0, sepIdx));
  const cipherBytes = fromBase64(payload.slice(sepIdx + 1));
  if (iv.length !== IV_LENGTH_BYTES) {
    throw new Error('Invalid AES-GCM IV length.');
  }

  const enc = new TextEncoder();
  const alg = { name: 'AES-GCM', iv };
  if (aadContext) {
    alg.additionalData = enc.encode(aadContext);
  }

  const plainBuffer = await crypto.subtle.decrypt(alg, key, cipherBytes);
  return new TextDecoder().decode(plainBuffer);
}

export async function encryptJson(value, explicitKey = null, aadContext = '') {
  if (value === null || value === undefined) return value;
  return await encryptField(JSON.stringify(value), explicitKey, aadContext);
}

export async function decryptJson(value, explicitKey = null, aadContext = '') {
  if (value === null || value === undefined) return value;
  if (typeof value !== 'string') return value;
  const plain = isEncryptedValue(value)
    ? await decryptField(value, explicitKey, aadContext)
    : value;
  try {
    return JSON.parse(plain);
  } catch {
    return value;
  }
}

export async function encryptInt(value, explicitKey = null, aadContext = '') {
  if (value === null || value === undefined) return value;
  return await encryptField(String(value), explicitKey, aadContext);
}

export async function decryptInt(value, explicitKey = null, aadContext = '') {
  if (value === null || value === undefined) return value;
  if (typeof value === 'number') return value;
  const plain = isEncryptedValue(value)
    ? await decryptField(value, explicitKey, aadContext)
    : value;
  const n = Number(plain);
  return Number.isFinite(n) ? n : null;
}
