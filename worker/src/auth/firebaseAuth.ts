// ============================================================================
// FIREBASE ID TOKEN CRYPTOGRAPHIC VERIFIER (WEB CRYPTO API — ZERO DEPS)
// Verifies RS256 signature, issuer, audience, timestamps, and resolves the
// authoritative user role from Cloud Firestore `users/{uid}`.
// ============================================================================

import type { PublicUser, UserRecord } from '../../../shared/types';
import type {
  AuthenticatedActor,
  DecodedFirebaseToken,
  FirestoreStore,
  WorkerEnv,
} from '../types';
import { WorkerHttpError } from '../utils/errors';

export const SUPER_ADMIN_EMAIL = 'devanshshah768@gmail.com';
const GOOGLE_JWK_URL =
  'https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com';

interface CachedJwks {
  keysByKid: Map<string, JsonWebKey>;
  expiresAtMs: number;
}

let cachedJwks: CachedJwks | null = null;
let inflightJwks: Promise<Map<string, JsonWebKey>> | null = null;

export function base64UrlToBytes(input: string): Uint8Array<ArrayBuffer> {
  const normalized = input.replace(/-/g, '+').replace(/_/g, '/');
  const padLen = (4 - (normalized.length % 4)) % 4;
  const padded = normalized + '='.repeat(padLen);
  const bin = atob(padded);
  const buf = new ArrayBuffer(bin.length);
  const bytes = new Uint8Array(buf);
  for (let i = 0; i < bin.length; i += 1) {
    bytes[i] = bin.charCodeAt(i);
  }
  return bytes;
}

export function bytesToBase64Url(bytes: Uint8Array): string {
  let bin = '';
  for (let i = 0; i < bytes.length; i += 1) {
    bin += String.fromCharCode(bytes[i]);
  }
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

export function decodeJwtPart<T = Record<string, unknown>>(part: string): T {
  const bytes = base64UrlToBytes(part);
  const json = new TextDecoder().decode(bytes);
  return JSON.parse(json) as T;
}

/**
 * Extracts ASN.1 SubjectPublicKeyInfo bytes from an X.509 certificate PEM.
 * Useful when public keys are supplied as X.509 certificates.
 */
export function extractSpkiFromX509Pem(pem: string): ArrayBuffer {
  const cleaned = pem
    .replace(/-----BEGIN CERTIFICATE-----/g, '')
    .replace(/-----END CERTIFICATE-----/g, '')
    .replace(/\s+/g, '');
  const der = base64UrlToBytes(cleaned.replace(/\+/g, '-').replace(/\//g, '_'));

  const readTlv = (offset: number): { tag: number; headerLen: number; length: number; end: number } => {
    const tag = der[offset];
    const lenByte = der[offset + 1];
    let length = 0;
    let headerLen = 2;
    if ((lenByte & 0x80) === 0) {
      length = lenByte;
    } else {
      const numBytes = lenByte & 0x7f;
      headerLen = 2 + numBytes;
      for (let i = 0; i < numBytes; i += 1) {
        length = (length << 8) | der[offset + 2 + i];
      }
    }
    return { tag, headerLen, length, end: offset + headerLen + length };
  };

  // Certificate ::= SEQUENCE { tbsCertificate, signatureAlgorithm, signatureValue }
  const certSeq = readTlv(0);
  const tbsSeq = readTlv(certSeq.headerLen);
  let pos = certSeq.headerLen + tbsSeq.headerLen;

  // tbsCertificate ::= SEQUENCE { [0] version OPTIONAL, serialNumber, signature, issuer, validity, subject, subjectPublicKeyInfo, ... }
  const firstField = readTlv(pos);
  if (firstField.tag === 0xa0) {
    pos = firstField.end; // skip explicit [0] version
  }
  // Skip serialNumber, signature, issuer, validity, subject (5 mandatory fields)
  for (let i = 0; i < 5; i += 1) {
    const field = readTlv(pos);
    pos = field.end;
  }
  const spki = readTlv(pos);
  const spkiSlice = der.slice(pos, spki.end);
  return spkiSlice.buffer.slice(spkiSlice.byteOffset, spkiSlice.byteOffset + spkiSlice.byteLength);
}

function parseCacheControlMaxAge(header: string | null): number {
  if (!header) return 3600;
  const match = /max-age=(\d+)/i.exec(header);
  const sec = match ? Number(match[1]) : 3600;
  return Number.isFinite(sec) && sec > 30 ? sec : 3600;
}

export async function fetchGoogleSecureTokenJwks(forceRefresh = false): Promise<Map<string, JsonWebKey>> {
  const now = Date.now();
  if (!forceRefresh && cachedJwks && cachedJwks.expiresAtMs > now) {
    return cachedJwks.keysByKid;
  }
  if (!forceRefresh && inflightJwks) {
    return inflightJwks;
  }

  const run = (async (): Promise<Map<string, JsonWebKey>> => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 8_000);
    let res: Response;
    try {
      res = await fetch(GOOGLE_JWK_URL, { redirect: 'manual', signal: controller.signal });
    } catch (err) {
      const timedOut =
        Boolean(err) &&
        typeof err === 'object' &&
        ((err as { name?: unknown }).name === 'AbortError' ||
          (err as { name?: unknown }).name === 'TimeoutError');
      throw new WorkerHttpError(
        timedOut
          ? 'Timed out while fetching Firebase verification keys.'
          : 'Network error while fetching Firebase verification keys.',
        503
      );
    } finally {
      clearTimeout(timer);
    }
    if (res.type === 'opaqueredirect' || (res.status >= 300 && res.status < 400)) {
      throw new WorkerHttpError('Unexpected redirect while fetching Firebase verification keys.', 503);
    }
    if (!res.ok) {
      throw new WorkerHttpError('Unable to fetch Firebase authentication verification keys.', 503);
    }
    const payload = (await res.json()) as { keys?: Array<JsonWebKey & { kid?: string }> };
    const map = new Map<string, JsonWebKey>();
    for (const jwk of payload.keys ?? []) {
      if (jwk.kid) {
        map.set(jwk.kid, jwk);
      }
    }
    if (map.size === 0) {
      throw new WorkerHttpError('Firebase verification key set returned no valid keys.', 503);
    }
    const maxAgeSec = parseCacheControlMaxAge(res.headers.get('Cache-Control'));
    cachedJwks = {
      keysByKid: map,
      expiresAtMs: Date.now() + maxAgeSec * 1000,
    };
    return map;
  })();

  inflightJwks = run;
  try {
    return await run;
  } finally {
    if (inflightJwks === run) {
      inflightJwks = null;
    }
  }
}

export type PublicKeyResolver = (kid: string) => Promise<CryptoKey | null>;

export const defaultGoogleJwkResolver: PublicKeyResolver = async (kid: string) => {
  let keys = await fetchGoogleSecureTokenJwks(false);
  let jwk = keys.get(kid);
  if (!jwk) {
    // Key rotation safety: refresh once if kid not in cache
    keys = await fetchGoogleSecureTokenJwks(true);
    jwk = keys.get(kid);
  }
  if (!jwk) return null;
  return crypto.subtle.importKey(
    'jwk',
    jwk,
    { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' },
    false,
    ['verify']
  );
};

export interface VerifyTokenOptions {
  projectId: string;
  nowSec?: number;
  resolvePublicKey?: PublicKeyResolver;
}

export async function verifyFirebaseIdToken(
  token: string,
  options: VerifyTokenOptions
): Promise<DecodedFirebaseToken> {
  const parts = token.trim().split('.');
  if (parts.length !== 3 || parts.some((p) => !p)) {
    throw new WorkerHttpError('Invalid authentication token format.', 401);
  }

  let header: { alg?: string; kid?: string; typ?: string };
  let payload: Record<string, unknown>;
  try {
    header = decodeJwtPart(parts[0]);
    payload = decodeJwtPart(parts[1]);
  } catch {
    throw new WorkerHttpError('Malformed authentication token.', 401);
  }

  if (header.alg !== 'RS256' || typeof header.kid !== 'string' || !header.kid) {
    throw new WorkerHttpError('Unsupported or incomplete authentication token signature header.', 401);
  }

  const resolveKey = options.resolvePublicKey ?? defaultGoogleJwkResolver;
  const cryptoKey = await resolveKey(header.kid);
  if (!cryptoKey) {
    throw new WorkerHttpError('Authentication token key identifier is unrecognized.', 401);
  }

  const signingInput = new TextEncoder().encode(`${parts[0]}.${parts[1]}`);
  const signatureBytes = base64UrlToBytes(parts[2]);
  const validSig = await crypto.subtle.verify(
    'RSASSA-PKCS1-v1_5',
    cryptoKey,
    signatureBytes,
    signingInput
  );
  if (!validSig) {
    throw new WorkerHttpError('Authentication token signature verification failed.', 401);
  }

  const nowSec = options.nowSec ?? Math.floor(Date.now() / 1000);
  const expectedIssuer = `https://securetoken.google.com/${options.projectId}`;
  const iss = payload.iss;
  const aud = payload.aud;
  const sub = payload.sub;
  const exp = Number(payload.exp);
  const iat = Number(payload.iat);
  const authTime = Number(payload.auth_time ?? payload.iat ?? 0);

  if (iss !== expectedIssuer) {
    throw new WorkerHttpError('Authentication token issuer mismatch.', 401);
  }
  if (aud !== options.projectId) {
    throw new WorkerHttpError('Authentication token audience mismatch.', 401);
  }
  if (typeof sub !== 'string' || !sub.trim() || sub.length > 128) {
    throw new WorkerHttpError('Authentication token subject is missing or invalid.', 401);
  }
  if (!Number.isFinite(exp) || exp <= nowSec) {
    throw new WorkerHttpError('Authentication session expired. Please sign in again.', 401);
  }
  if (!Number.isFinite(iat) || iat > nowSec + 300) {
    throw new WorkerHttpError('Authentication token issued-at timestamp is invalid.', 401);
  }
  if (!Number.isFinite(authTime) || authTime > nowSec + 300) {
    throw new WorkerHttpError('Authentication timestamp is invalid.', 401);
  }

  const email = typeof payload.email === 'string' ? payload.email.trim().toLowerCase() : '';
  const emailVerified = payload.email_verified === true;
  const name = typeof payload.name === 'string' ? payload.name.trim() : '';
  const fbClaim = payload.firebase as { sign_in_provider?: string } | undefined;

  return {
    uid: sub,
    email,
    emailVerified,
    name,
    authTime,
    issuedAt: iat,
    expiresAt: exp,
    signInProvider: fbClaim?.sign_in_provider ?? 'firebase',
  };
}

export function sanitizePublicUser(record: UserRecord): PublicUser {
  const { passwordHash: _ph, passwordSalt: _ps, ...rest } = record;
  return {
    ...rest,
    isSuperAdmin: (rest.email ?? '').trim().toLowerCase() === SUPER_ADMIN_EMAIL,
  };
}

export async function authenticateRequest(
  request: Request,
  env: WorkerEnv,
  store: FirestoreStore,
  resolvePublicKey?: PublicKeyResolver,
  nowSec?: number
): Promise<AuthenticatedActor> {
  const authHeader = request.headers.get('Authorization') ?? '';
  const match = /^Bearer\s+(.+)$/i.exec(authHeader.trim());
  if (!match || !match[1]) {
    throw new WorkerHttpError('Authentication required. Provide a valid Bearer ID token.', 401);
  }

  const decoded = await verifyFirebaseIdToken(match[1], {
    projectId: env.FIREBASE_PROJECT_ID,
    nowSec,
    resolvePublicKey,
  });

  const userSnap = await store.getDoc<UserRecord>(`users/${decoded.uid}`);
  if (!userSnap) {
    throw new WorkerHttpError(
      'User profile not initialized in Firestore. Complete sign-in initialization first.',
      403
    );
  }

  const userData = userSnap.data;
  if (userData.isBanned === true || userData.accountStatus === 'BANNED') {
    throw new WorkerHttpError(
      userData.banReason
        ? `Your account has been banned from accessing this portal. Reason: ${userData.banReason}`
        : 'Your account has been banned from accessing this portal by an Administrator.',
      403
    );
  }
  if (userData.isActive === false || userData.accountStatus === 'INACTIVE') {
    throw new WorkerHttpError('Your account has been deactivated by an Administrator.', 403);
  }

  const isSuperAdmin =
    decoded.emailVerified === true && decoded.email === SUPER_ADMIN_EMAIL;

  const authoritativeRole = isSuperAdmin ? 'ADMIN' : userData.role;
  const publicUser: PublicUser = {
    ...sanitizePublicUser(userData),
    id: userData.id || decoded.uid,
    uid: decoded.uid,
    role: authoritativeRole,
    isSuperAdmin,
  };

  return {
    uid: decoded.uid,
    email: decoded.email || userData.email,
    emailVerified: decoded.emailVerified,
    role: authoritativeRole,
    isSuperAdmin,
    user: publicUser,
  };
}
