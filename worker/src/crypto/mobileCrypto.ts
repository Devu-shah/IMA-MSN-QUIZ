// ============================================================================
// SERVER-SIDE MOBILE PII CRYPTOGRAPHY GATEWAY (CLOUDFLARE WORKER ONLY)
// - AES-256-GCM authenticated encryption with 96-bit CSPRNG IV per write
// - HMAC-SHA256 deterministic exact-match lookup with a separate 256-bit key
// - Key versioning with active-version encryption & multi-version decryption
// - Fail-closed when keys are missing, malformed, weak, or reused
// - Never imports into frontend bundles; never logs keys, plaintexts, or tags
// ============================================================================

import {
  MOBILE_ENCRYPTION_ALGORITHM,
  extractMobileLast4,
  isEncryptedMobilePayload,
  normalizeMobileToE164,
  type EncryptedMobilePayload,
  type MobilePiiFields,
} from '../../../shared/mobilePii';
import type { WorkerEnv } from '../types';
import { WorkerHttpError } from '../utils/errors';

const AES_KEY_BYTES = 32; // 256 bits
const HMAC_KEY_BYTES = 32; // 256 bits
const GCM_IV_BYTES = 12; // 96 bits
const GCM_MIN_TAG_BYTES = 16; // 128-bit authentication tag

interface CachedKeyEntry {
  fingerprint: string;
  key: CryptoKey;
}

const encKeyCache = new Map<number, CachedKeyEntry>();
const hmacKeyCache = new Map<number, CachedKeyEntry>();

export function clearPiiCryptoKeyCache(): void {
  encKeyCache.clear();
  hmacKeyCache.clear();
}

function bytesToBase64(bytes: Uint8Array): string {
  let bin = '';
  for (let i = 0; i < bytes.length; i += 1) {
    bin += String.fromCharCode(bytes[i]);
  }
  return btoa(bin);
}

function base64ToBytes(raw: string): Uint8Array<ArrayBuffer> {
  const cleaned = raw.trim();
  if (!cleaned || !/^[A-Za-z0-9+/]+=*$/.test(cleaned) || cleaned.length % 4 !== 0) {
    throw new Error('Malformed base64 value.');
  }
  const bin = atob(cleaned);
  const buf = new ArrayBuffer(bin.length);
  const bytes = new Uint8Array(buf);
  for (let i = 0; i < bin.length; i += 1) {
    bytes[i] = bin.charCodeAt(i);
  }
  return bytes;
}

function bytesToHex(bytes: Uint8Array): string {
  let out = '';
  for (let i = 0; i < bytes.length; i += 1) {
    out += bytes[i].toString(16).padStart(2, '0');
  }
  return out;
}

function timingSafeBytesEqual(a: Uint8Array, b: Uint8Array): boolean {
  const maxLen = Math.max(a.length, b.length);
  let diff = a.length ^ b.length;
  for (let i = 0; i < maxLen; i += 1) {
    diff |= (a[i] ?? 0) ^ (b[i] ?? 0);
  }
  return diff === 0;
}

function getEnvRecord(env: WorkerEnv): Record<string, unknown> {
  return env as unknown as Record<string, unknown>;
}

function parsePositiveVersion(raw: unknown, defaultVersion: number, varName: string): number {
  if (raw === undefined || raw === null || String(raw).trim() === '') {
    return defaultVersion;
  }
  const n = Number(String(raw).trim());
  if (!Number.isInteger(n) || n < 1 || n > 1000) {
    throw new WorkerHttpError(
      `Invalid PII key version configured for ${varName}.`,
      503,
      undefined,
      'PII_KEY_CONFIG_INVALID'
    );
  }
  return n;
}

export function getActiveEncryptionKeyVersion(env: WorkerEnv): number {
  return parsePositiveVersion(env.PHONE_ENCRYPTION_ACTIVE_VERSION, 1, 'PHONE_ENCRYPTION_ACTIVE_VERSION');
}

export function getActiveLookupKeyVersion(env: WorkerEnv): number {
  return parsePositiveVersion(env.PHONE_LOOKUP_ACTIVE_VERSION, 1, 'PHONE_LOOKUP_ACTIVE_VERSION');
}

export function listConfiguredLookupKeyVersions(env: WorkerEnv): number[] {
  const rec = getEnvRecord(env);
  const versions = new Set<number>();
  for (const key of Object.keys(rec)) {
    const match = /^PHONE_LOOKUP_HMAC_KEY_V(\d+)$/.exec(key);
    if (match && typeof rec[key] === 'string' && (rec[key] as string).trim()) {
      versions.add(Number(match[1]));
    }
  }
  return Array.from(versions).sort((a, b) => b - a);
}

function readRawKeyBytes(
  env: WorkerEnv,
  envVarName: string,
  expectedBytes: number
): Uint8Array<ArrayBuffer> {
  const raw = getEnvRecord(env)[envVarName];
  if (typeof raw !== 'string' || !raw.trim()) {
    throw new WorkerHttpError(
      `Server PII encryption configuration is incomplete (${envVarName} is missing).`,
      503,
      undefined,
      'PII_KEY_MISSING'
    );
  }
  let bytes: Uint8Array<ArrayBuffer>;
  try {
    bytes = base64ToBytes(raw);
  } catch {
    throw new WorkerHttpError(
      `Server PII key ${envVarName} is not valid Base64.`,
      503,
      undefined,
      'PII_KEY_INVALID'
    );
  }
  if (bytes.byteLength !== expectedBytes) {
    throw new WorkerHttpError(
      `Server PII key ${envVarName} must contain exactly ${expectedBytes * 8} bits of entropy.`,
      503,
      undefined,
      'PII_KEY_INVALID'
    );
  }
  return bytes;
}

function assertKeysAreDistinct(env: WorkerEnv, encVer: number, hmacVer: number): void {
  const encRaw = getEnvRecord(env)[`PHONE_ENCRYPTION_KEY_V${encVer}`];
  const hmacRaw = getEnvRecord(env)[`PHONE_LOOKUP_HMAC_KEY_V${hmacVer}`];
  if (typeof encRaw !== 'string' || !encRaw.trim() || typeof hmacRaw !== 'string' || !hmacRaw.trim()) {
    return;
  }
  try {
    const encBytes = base64ToBytes(encRaw);
    const hmacBytes = base64ToBytes(hmacRaw);
    if (timingSafeBytesEqual(encBytes, hmacBytes)) {
      throw new WorkerHttpError(
        'PHONE_ENCRYPTION_KEY and PHONE_LOOKUP_HMAC_KEY must be independent secrets.',
        503,
        undefined,
        'PII_KEY_REUSE_FORBIDDEN'
      );
    }
  } catch (err) {
    if (err instanceof WorkerHttpError) throw err;
  }
}

async function computeKeyFingerprint(bytes: Uint8Array<ArrayBuffer>): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return bytesToHex(new Uint8Array(digest)).slice(0, 16);
}

async function getAesKey(env: WorkerEnv, version: number): Promise<CryptoKey> {
  if (!Number.isInteger(version) || version < 1) {
    throw new WorkerHttpError('Invalid encryption key version.', 400, undefined, 'PII_KEY_VERSION_INVALID');
  }
  const bytes = readRawKeyBytes(env, `PHONE_ENCRYPTION_KEY_V${version}`, AES_KEY_BYTES);
  const fingerprint = await computeKeyFingerprint(bytes);
  const cached = encKeyCache.get(version);
  if (cached && cached.fingerprint === fingerprint) {
    return cached.key;
  }
  const key = await crypto.subtle.importKey(
    'raw',
    bytes,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt']
  );
  encKeyCache.set(version, { fingerprint, key });
  return key;
}

async function getHmacKey(env: WorkerEnv, version: number): Promise<CryptoKey> {
  if (!Number.isInteger(version) || version < 1) {
    throw new WorkerHttpError('Invalid lookup HMAC key version.', 400, undefined, 'PII_KEY_VERSION_INVALID');
  }
  const bytes = readRawKeyBytes(env, `PHONE_LOOKUP_HMAC_KEY_V${version}`, HMAC_KEY_BYTES);
  const fingerprint = await computeKeyFingerprint(bytes);
  const cached = hmacKeyCache.get(version);
  if (cached && cached.fingerprint === fingerprint) {
    return cached.key;
  }
  const key = await crypto.subtle.importKey(
    'raw',
    bytes,
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  );
  hmacKeyCache.set(version, { fingerprint, key });
  return key;
}

export async function encryptMobileNumber(
  rawMobile: string,
  env: WorkerEnv
): Promise<{ e164: string; encrypted: EncryptedMobilePayload }> {
  let e164: string;
  try {
    e164 = normalizeMobileToE164(rawMobile);
  } catch (err) {
    throw new WorkerHttpError(
      err instanceof Error ? err.message : 'Enter a valid mobile number.',
      400,
      undefined,
      'INVALID_MOBILE_NUMBER'
    );
  }

  const keyVersion = getActiveEncryptionKeyVersion(env);
  const lookupVersion = getActiveLookupKeyVersion(env);
  assertKeysAreDistinct(env, keyVersion, lookupVersion);
  const aesKey = await getAesKey(env, keyVersion);

  const ivBuf = new ArrayBuffer(GCM_IV_BYTES);
  const iv = new Uint8Array(ivBuf);
  crypto.getRandomValues(iv);

  const plaintext = new TextEncoder().encode(e164);
  const cipherBuffer = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv, tagLength: 128 },
    aesKey,
    plaintext
  );

  return {
    e164,
    encrypted: {
      ciphertext: bytesToBase64(new Uint8Array(cipherBuffer)),
      iv: bytesToBase64(iv),
      keyVersion,
      algorithm: MOBILE_ENCRYPTION_ALGORITHM,
    },
  };
}

export async function decryptMobileNumber(
  payload: unknown,
  env: WorkerEnv
): Promise<string> {
  if (!isEncryptedMobilePayload(payload)) {
    throw new WorkerHttpError(
      'Stored encrypted mobile payload is malformed.',
      500,
      undefined,
      'PII_PAYLOAD_INVALID'
    );
  }

  let iv: Uint8Array<ArrayBuffer>;
  let ciphertext: Uint8Array<ArrayBuffer>;
  try {
    iv = base64ToBytes(payload.iv);
    ciphertext = base64ToBytes(payload.ciphertext);
  } catch {
    throw new WorkerHttpError(
      'Stored encrypted mobile payload could not be decoded.',
      500,
      undefined,
      'PII_PAYLOAD_INVALID'
    );
  }

  if (iv.byteLength !== GCM_IV_BYTES) {
    throw new WorkerHttpError(
      'Invalid AES-GCM IV length in encrypted mobile payload.',
      500,
      undefined,
      'PII_INVALID_IV'
    );
  }
  if (ciphertext.byteLength < GCM_MIN_TAG_BYTES) {
    throw new WorkerHttpError(
      'Invalid ciphertext length in encrypted mobile payload.',
      500,
      undefined,
      'PII_PAYLOAD_INVALID'
    );
  }

  const aesKey = await getAesKey(env, payload.keyVersion);
  let decrypted: ArrayBuffer;
  try {
    decrypted = await crypto.subtle.decrypt(
      { name: 'AES-GCM', iv, tagLength: 128 },
      aesKey,
      ciphertext
    );
  } catch {
    throw new WorkerHttpError(
      'Encrypted mobile number failed authentication verification.',
      500,
      undefined,
      'PII_DECRYPT_FAILED'
    );
  }

  const e164 = new TextDecoder().decode(decrypted);
  return normalizeMobileToE164(e164);
}

export async function computeMobileLookupHmac(
  rawMobile: string,
  env: WorkerEnv,
  explicitVersion?: number
): Promise<{ e164: string; digest: string; lookupVersion: number }> {
  let e164: string;
  try {
    e164 = normalizeMobileToE164(rawMobile);
  } catch (err) {
    throw new WorkerHttpError(
      err instanceof Error ? err.message : 'Enter a valid mobile number.',
      400,
      undefined,
      'INVALID_MOBILE_NUMBER'
    );
  }

  const lookupVersion = explicitVersion ?? getActiveLookupKeyVersion(env);
  const encVersion = getActiveEncryptionKeyVersion(env);
  assertKeysAreDistinct(env, encVersion, lookupVersion);
  const hmacKey = await getHmacKey(env, lookupVersion);
  const signature = await crypto.subtle.sign('HMAC', hmacKey, new TextEncoder().encode(e164));

  return {
    e164,
    digest: bytesToHex(new Uint8Array(signature)),
    lookupVersion,
  };
}

export async function buildEncryptedMobileFields(
  rawMobile: string,
  env: WorkerEnv
): Promise<MobilePiiFields & { e164: string; mobileEncrypted: EncryptedMobilePayload; mobileLookupHmac: string; mobileLookupVersion: number; mobileLast4: string }> {
  const { e164, encrypted } = await encryptMobileNumber(rawMobile, env);
  const { digest, lookupVersion } = await computeMobileLookupHmac(e164, env);
  const mobileLast4 = extractMobileLast4(e164);

  return {
    e164,
    mobileEncrypted: encrypted,
    mobileLookupHmac: digest,
    mobileLookupVersion: lookupVersion,
    mobileLast4,
  };
}
