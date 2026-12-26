// ============================================================================
// CLOUD FIRESTORE REST API v1 CLIENT FOR CLOUDFLARE WORKERS (FREE PLAN)
// Signs RS256 Google OAuth2 Service Account JWTs via Web Crypto API (`crypto.subtle`)
// and executes typed reads, queries, and ACID readWrite transactions.
// Includes sanitized diagnostic error classification without leaking secrets.
// ============================================================================

import { base64UrlToBytes, bytesToBase64Url } from '../auth/firebaseAuth';
import type {
  DocSnapshot,
  FirestoreStore,
  QueryFilter,
  TransactionContext,
  TransactionWriteOp,
  WorkerEnv,
  WritePrecondition,
} from '../types';
import { WorkerHttpError } from '../utils/errors';
import {
  decodeFirestoreFields,
  encodeFirestoreFields,
  encodeFirestoreValue,
  flattenFieldPaths,
  type FirestoreDocument,
} from './codec';

const GOOGLE_TOKEN_URL = 'https://oauth2.googleapis.com/token';
const GOOGLE_TOKEN_ORIGIN = 'https://oauth2.googleapis.com';
const FIRESTORE_API_ORIGIN = 'https://firestore.googleapis.com';
const DATASTORE_SCOPE = 'https://www.googleapis.com/auth/datastore';

const SAFE_PROJECT_ID_RE = /^[a-zA-Z0-9][a-zA-Z0-9-]{0,62}$/;
const SAFE_DATABASE_ID_RE = /^(\(default\)|[a-zA-Z0-9][a-zA-Z0-9-]{0,62})$/;
const SAFE_PATH_SEGMENT_RE = /^(?!\.{1,2}$)[a-zA-Z0-9_.-]+$/;
const SAFE_COLLECTION_ID_RE = /^(?!\.{1,2}$)[a-zA-Z0-9_-]{1,256}$/;

/**
 * Strictly validates an outbound Google API URL against an exact HTTPS origin
 * and allowed pathname prefix, rejecting credentials, non-default ports,
 * non-HTTPS schemes, lookalike domains, and encoded traversal sequences.
 */
export function assertTrustedGoogleApiUrl(
  rawUrl: string,
  expectedOrigin: string,
  expectedPathPrefix = '/'
): URL {
  if (typeof rawUrl !== 'string' || !rawUrl.trim()) {
    throw new WorkerHttpError('Invalid upstream API URL.', 503, undefined, 'INVALID_UPSTREAM_URL');
  }
  if (rawUrl.includes('\\')) {
    throw new WorkerHttpError(
      'Upstream API URL must not contain backslashes.',
      503,
      undefined,
      'INVALID_UPSTREAM_URL'
    );
  }

  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw new WorkerHttpError('Malformed upstream API URL.', 503, undefined, 'INVALID_UPSTREAM_URL');
  }

  if (parsed.protocol !== 'https:') {
    throw new WorkerHttpError(
      'Upstream API requests must use HTTPS.',
      503,
      undefined,
      'INVALID_UPSTREAM_URL'
    );
  }
  if (parsed.username || parsed.password) {
    throw new WorkerHttpError(
      'Upstream API URL must not contain embedded credentials.',
      503,
      undefined,
      'INVALID_UPSTREAM_URL'
    );
  }
  if (parsed.port !== '') {
    throw new WorkerHttpError(
      'Upstream API URL must use the default HTTPS port.',
      503,
      undefined,
      'INVALID_UPSTREAM_URL'
    );
  }
  if (parsed.origin !== expectedOrigin) {
    throw new WorkerHttpError(
      'Upstream API origin is not in the trusted allowlist.',
      503,
      undefined,
      'UNTRUSTED_UPSTREAM_ORIGIN'
    );
  }

  // Reject raw or encoded traversal/separator characters in pathname
  const rawPath = parsed.pathname;
  let decodedPath = rawPath;
  try {
    decodedPath = decodeURIComponent(rawPath);
  } catch {
    throw new WorkerHttpError(
      'Upstream API path contains invalid percent-encoding.',
      503,
      undefined,
      'INVALID_UPSTREAM_URL'
    );
  }
  const hasDoubleEncoding = (() => {
    try {
      return decodeURIComponent(decodedPath) !== decodedPath;
    } catch {
      return true;
    }
  })();
  if (
    rawPath.includes('\\') ||
    decodedPath.includes('\\') ||
    rawPath.includes('..') ||
    decodedPath.includes('..') ||
    rawPath.includes('//') ||
    /%2e|%2f|%5c/i.test(rawPath) ||
    hasDoubleEncoding
  ) {
    throw new WorkerHttpError(
      'Upstream API path contains disallowed traversal or encoding sequences.',
      503,
      undefined,
      'INVALID_UPSTREAM_URL'
    );
  }

  if (!rawPath.startsWith(expectedPathPrefix)) {
    throw new WorkerHttpError(
      'Upstream API path is outside the allowed endpoint prefix.',
      503,
      undefined,
      'UNTRUSTED_UPSTREAM_PATH'
    );
  }

  return parsed;
}

function encodeFirestoreDocumentPath(docPath: string): string {
  if (typeof docPath !== 'string' || !docPath || docPath.startsWith('/') || docPath.endsWith('/')) {
    throw new WorkerHttpError('Invalid Firestore document path.', 400, undefined, 'INVALID_DOC_PATH');
  }
  const segments = docPath.split('/');
  if (segments.length < 2 || segments.length % 2 !== 0) {
    throw new WorkerHttpError('Invalid Firestore document path.', 400, undefined, 'INVALID_DOC_PATH');
  }
  for (const segment of segments) {
    if (!segment || segment.length > 300 || !SAFE_PATH_SEGMENT_RE.test(segment)) {
      throw new WorkerHttpError(
        'Firestore document path contains invalid segment characters.',
        400,
        undefined,
        'INVALID_DOC_PATH'
      );
    }
  }
  return segments.map((s) => encodeURIComponent(s)).join('/');
}

function assertValidCollectionId(collectionId: string): string {
  if (typeof collectionId !== 'string' || !SAFE_COLLECTION_ID_RE.test(collectionId)) {
    throw new WorkerHttpError(
      'Invalid Firestore collection identifier.',
      400,
      undefined,
      'INVALID_COLLECTION_ID'
    );
  }
  return collectionId;
}

interface CachedOAuthToken {
  accessToken: string;
  expiresAtMs: number;
  serviceAccountEmail: string;
  privateKeyRef: string;
}

const cachedTokensByScope = new Map<string, CachedOAuthToken>();
const inflightTokensByScope = new Map<string, Promise<string>>();
let cachedSigningKey: { pem: string; key: CryptoKey } | null = null;

const DEFAULT_OAUTH_TIMEOUT_MS = 8_000;
const DEFAULT_FIRESTORE_TIMEOUT_MS = 10_000;
const DEFAULT_MAX_ATTEMPTS = 3;
const DEFAULT_BASE_DELAY_MS = 250;

export interface UpstreamRequestOptions {
  maxAttempts?: number;
  timeoutMs?: number;
  baseDelayMs?: number;
}

function isAbortError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const name = (err as { name?: unknown }).name;
  return name === 'AbortError' || name === 'TimeoutError';
}

function getSafeErrorName(err: unknown): string {
  if (!err || typeof err !== 'object') return 'UnknownError';
  const name = (err as { name?: unknown }).name;
  return typeof name === 'string' && /^[A-Za-z][A-Za-z0-9_]{0,40}$/.test(name)
    ? name
    : 'Error';
}

function isRedirectResponse(res: Response): boolean {
  return res.type === 'opaqueredirect' || (res.status >= 300 && res.status < 400);
}

function isRetryableHttpStatus(status: number): boolean {
  return status === 429 || status === 500 || status === 502 || status === 503 || status === 504;
}

function computeBackoffDelayMs(attempt: number, baseDelayMs: number): number {
  const exp = Math.min(4_000, baseDelayMs * 2 ** attempt);
  const jitter = baseDelayMs > 0 ? Math.floor(Math.random() * Math.max(25, baseDelayMs / 2)) : 0;
  return exp + jitter;
}

function sleepMs(ms: number): Promise<void> {
  if (ms <= 0) return Promise.resolve();
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function fetchWithTimeout(
  fetchFn: typeof fetch,
  url: string,
  init: RequestInit,
  timeoutMs: number
): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetchFn(url, {
      ...init,
      redirect: 'manual',
      signal: controller.signal,
    });
  } finally {
    clearTimeout(timer);
  }
}

export function resetFirestoreRestClientCachesForTests(): void {
  cachedTokensByScope.clear();
  inflightTokensByScope.clear();
  cachedSigningKey = null;
}

export interface ValidatedWorkerFirestoreConfig {
  projectId: string;
  databaseId: string;
  serviceAccountEmail: string;
  privateKey: string;
}

function stripOuterQuotes(raw: string): string {
  const trimmed = raw.trim();
  if (
    (trimmed.startsWith('"') && trimmed.endsWith('"')) ||
    (trimmed.startsWith("'") && trimmed.endsWith("'"))
  ) {
    return trimmed.slice(1, -1).trim();
  }
  return trimmed;
}

export function normalizePrivateKeyPem(raw: string): string {
  return stripOuterQuotes(raw).replace(/\\r\\n/g, '\n').replace(/\\n/g, '\n').replace(/\r\n/g, '\n').trim();
}

export function assertWorkerFirebaseTargetConfig(env: WorkerEnv): {
  projectId: string;
  databaseId: string;
} {
  const projectId = stripOuterQuotes(env.FIREBASE_PROJECT_ID ?? '');
  const databaseId = stripOuterQuotes(env.FIREBASE_DATABASE_ID ?? '');

  if (!projectId || !SAFE_PROJECT_ID_RE.test(projectId)) {
    throw new WorkerHttpError(
      'Worker configuration missing or invalid FIREBASE_PROJECT_ID.',
      503,
      undefined,
      'CONFIG_MISSING_PROJECT_ID'
    );
  }
  if (!databaseId || !SAFE_DATABASE_ID_RE.test(databaseId)) {
    throw new WorkerHttpError(
      'Worker configuration missing or invalid FIREBASE_DATABASE_ID.',
      503,
      undefined,
      'CONFIG_MISSING_DATABASE_ID'
    );
  }

  return { projectId, databaseId };
}

export function assertWorkerFirestoreConfig(env: WorkerEnv): ValidatedWorkerFirestoreConfig {
  const { projectId, databaseId } = assertWorkerFirebaseTargetConfig(env);
  const serviceAccountEmail = stripOuterQuotes(env.FIREBASE_SERVICE_ACCOUNT_EMAIL ?? '');
  const privateKey = normalizePrivateKeyPem(env.FIREBASE_PRIVATE_KEY ?? '');

  if (!serviceAccountEmail && !privateKey) {
    throw new WorkerHttpError(
      'Worker Firestore credentials are not configured. Set FIREBASE_SERVICE_ACCOUNT_EMAIL and FIREBASE_PRIVATE_KEY secrets.',
      503,
      undefined,
      'WORKER_CREDENTIALS_MISSING'
    );
  }
  if (!serviceAccountEmail) {
    throw new WorkerHttpError(
      'Worker secret FIREBASE_SERVICE_ACCOUNT_EMAIL is not configured.',
      503,
      undefined,
      'WORKER_CREDENTIALS_MISSING'
    );
  }
  if (!privateKey) {
    throw new WorkerHttpError(
      'Worker secret FIREBASE_PRIVATE_KEY is not configured.',
      503,
      undefined,
      'WORKER_CREDENTIALS_MISSING'
    );
  }
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(serviceAccountEmail)) {
    throw new WorkerHttpError(
      'Worker secret FIREBASE_SERVICE_ACCOUNT_EMAIL is not a valid service-account email.',
      503,
      undefined,
      'INVALID_SERVICE_ACCOUNT_EMAIL'
    );
  }

  return {
    projectId,
    databaseId,
    serviceAccountEmail,
    privateKey,
  };
}

export function buildFirestoreEndpoints(projectId: string, databaseId: string) {
  if (!SAFE_PROJECT_ID_RE.test(projectId) || !SAFE_DATABASE_ID_RE.test(databaseId)) {
    throw new WorkerHttpError(
      'Invalid Firebase project or database identifier.',
      503,
      undefined,
      'CONFIG_MISSING_PROJECT_ID'
    );
  }
  const encodedProject = encodeURIComponent(projectId);
  const encodedDatabase = encodeURIComponent(databaseId);
  const dbName = `projects/${encodedProject}/databases/${encodedDatabase}`;
  const docRootName = `${dbName}/documents`;
  const baseUrl = `${FIRESTORE_API_ORIGIN}/v1/${docRootName}`;
  const dbRootUrl = `${FIRESTORE_API_ORIGIN}/v1/${dbName}`;
  assertTrustedGoogleApiUrl(baseUrl, FIRESTORE_API_ORIGIN, '/v1/projects/');
  assertTrustedGoogleApiUrl(dbRootUrl, FIRESTORE_API_ORIGIN, '/v1/projects/');
  return { dbName, docRootName, baseUrl, dbRootUrl };
}

function pemToPkcs8Bytes(pem: string): ArrayBuffer {
  const normalizedPem = normalizePrivateKeyPem(pem);
  if (normalizedPem.includes('-----BEGIN RSA PRIVATE KEY-----')) {
    throw new WorkerHttpError(
      'Worker service-account private key must use PKCS#8 PEM format (-----BEGIN PRIVATE KEY-----).',
      503,
      undefined,
      'INVALID_PRIVATE_KEY'
    );
  }
  if (
    !normalizedPem.includes('-----BEGIN PRIVATE KEY-----') ||
    !normalizedPem.includes('-----END PRIVATE KEY-----')
  ) {
    throw new WorkerHttpError(
      'Worker service-account private key is missing standard PKCS#8 PEM boundaries.',
      503,
      undefined,
      'INVALID_PRIVATE_KEY'
    );
  }

  const body = normalizedPem
    .replace(/-----BEGIN PRIVATE KEY-----/g, '')
    .replace(/-----END PRIVATE KEY-----/g, '')
    .replace(/\s+/g, '');

  if (!body || !/^[A-Za-z0-9+/=]+$/.test(body)) {
    throw new WorkerHttpError(
      'Worker service-account private key contains invalid PEM base64 encoding.',
      503,
      undefined,
      'INVALID_PRIVATE_KEY'
    );
  }

  try {
    const bytes = base64UrlToBytes(body.replace(/\+/g, '-').replace(/\//g, '_'));
    if (bytes.byteLength < 32) {
      throw new Error('Key too short');
    }
    return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
  } catch {
    throw new WorkerHttpError(
      'Worker service-account private key could not be base64-decoded.',
      503,
      undefined,
      'INVALID_PRIVATE_KEY'
    );
  }
}

async function getServiceAccountSigningKey(privateKeyPem: string): Promise<CryptoKey> {
  if (cachedSigningKey && cachedSigningKey.pem === privateKeyPem) {
    return cachedSigningKey.key;
  }
  const keyData = pemToPkcs8Bytes(privateKeyPem);
  try {
    const key = await crypto.subtle.importKey(
      'pkcs8',
      keyData,
      { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' },
      false,
      ['sign']
    );
    cachedSigningKey = { pem: privateKeyPem, key };
    return key;
  } catch {
    throw new WorkerHttpError(
      'Worker service-account private key could not be imported as an RS256 PKCS#8 key.',
      503,
      undefined,
      'INVALID_PRIVATE_KEY'
    );
  }
}

function classifyOAuthError(
  status: number,
  bodyText: string
): WorkerHttpError {
  let oauthError = '';
  let oauthDesc = '';
  try {
    const parsed = JSON.parse(bodyText) as { error?: unknown; error_description?: unknown };
    oauthError = typeof parsed.error === 'string' ? parsed.error : '';
    oauthDesc = typeof parsed.error_description === 'string' ? parsed.error_description : '';
  } catch {
    // Non-JSON upstream error
  }

  const descLower = oauthDesc.toLowerCase();
  let code = 'OAUTH_TOKEN_EXCHANGE_FAILED';
  let message = 'Google OAuth2 service-account token exchange failed.';

  if (oauthError === 'invalid_grant') {
    if (descLower.includes('signature')) {
      code = 'OAUTH_INVALID_JWT_SIGNATURE';
      message =
        'Google OAuth2 rejected the service-account JWT signature. Verify FIREBASE_PRIVATE_KEY matches FIREBASE_SERVICE_ACCOUNT_EMAIL.';
    } else if (descLower.includes('not found') || descLower.includes('account')) {
      code = 'OAUTH_SERVICE_ACCOUNT_NOT_FOUND';
      message = 'Google OAuth2 rejected the service account because it was not found or disabled.';
    } else if (
      descLower.includes('iat') ||
      descLower.includes('exp') ||
      descLower.includes('short-lived')
    ) {
      code = 'OAUTH_CLOCK_SKEW';
      message = 'Google OAuth2 rejected the JWT assertion timestamps.';
    } else {
      code = 'OAUTH_INVALID_GRANT';
      message = 'Google OAuth2 rejected the service-account JWT grant.';
    }
  } else if (oauthError === 'invalid_scope') {
    code = 'OAUTH_INVALID_SCOPE';
    message = 'Google OAuth2 rejected the requested Firestore OAuth scope.';
  } else if (oauthError === 'invalid_client') {
    code = 'OAUTH_INVALID_CLIENT';
    message = 'Google OAuth2 rejected the service-account client credentials.';
  } else if (status === 429) {
    code = 'OAUTH_RATE_LIMITED';
    message = 'Google OAuth2 token endpoint is temporarily rate-limited. Please retry.';
  } else if (status >= 500) {
    code = 'OAUTH_UPSTREAM_UNAVAILABLE';
    message = 'Google OAuth2 token endpoint is temporarily unavailable.';
  }

  console.error(
    '[worker-oauth]',
    JSON.stringify({
      code,
      httpStatus: status,
      oauthError: oauthError || 'unknown',
    })
  );

  return new WorkerHttpError(message, 503, undefined, code);
}

export function classifyFirestoreRestError(
  status: number,
  bodyText: string,
  operation: string
): WorkerHttpError {
  let grpcStatus = '';
  let apiMessage = '';
  let isStructuredFirestoreDisabled = false;

  try {
    const parsed = JSON.parse(bodyText) as
      | {
          error?: {
            status?: unknown;
            message?: unknown;
            details?: Array<{ reason?: unknown; metadata?: { service?: unknown } }>;
          };
        }
      | Array<{
          error?: {
            status?: unknown;
            message?: unknown;
            details?: Array<{ reason?: unknown; metadata?: { service?: unknown } }>;
          };
        }>;
    const errObj = Array.isArray(parsed) ? parsed[0]?.error : parsed?.error;
    grpcStatus = typeof errObj?.status === 'string' ? errObj.status : '';
    apiMessage = typeof errObj?.message === 'string' ? errObj.message : '';
    if (Array.isArray(errObj?.details)) {
      isStructuredFirestoreDisabled = errObj.details.some(
        (detail) =>
          detail?.reason === 'SERVICE_DISABLED' &&
          detail?.metadata?.service === 'firestore.googleapis.com'
      );
    }
  } catch {
    // Non-JSON response
  }

  const msgLower = apiMessage.toLowerCase();
  let code = 'FIRESTORE_REQUEST_FAILED';
  let httpStatus = 502;
  let message = 'Cloud Firestore request failed.';

  if (status === 401 || grpcStatus === 'UNAUTHENTICATED') {
    code = 'FIRESTORE_ACCESS_TOKEN_INVALID';
    httpStatus = 503;
    message = 'Cloud Firestore rejected the Worker OAuth access token.';
  } else if (status === 403 || grpcStatus === 'PERMISSION_DENIED') {
    if (
      isStructuredFirestoreDisabled ||
      msgLower.includes('service_disabled') ||
      msgLower.includes('has not been used in project') ||
      msgLower.includes('it is disabled')
    ) {
      code = 'FIRESTORE_API_DISABLED';
      httpStatus = 503;
      message = 'Cloud Firestore API is disabled on the configured Google Cloud project.';
    } else {
      code = 'FIRESTORE_IAM_PERMISSION_DENIED';
      httpStatus = 503;
      message =
        'Worker service account lacks Cloud Firestore IAM permissions. Grant roles/datastore.user on the service account.';
    }
  } else if (status === 404 || grpcStatus === 'NOT_FOUND') {
    if (msgLower.includes('database')) {
      code = 'FIRESTORE_DATABASE_NOT_FOUND';
      httpStatus = 503;
      message = 'Configured FIREBASE_DATABASE_ID was not found in Cloud Firestore.';
    } else if (
      /\bproject\b/.test(msgLower) &&
      (msgLower.includes('not found') || msgLower.includes('does not exist'))
    ) {
      code = 'FIRESTORE_PROJECT_NOT_FOUND';
      httpStatus = 503;
      message = 'Configured FIREBASE_PROJECT_ID was not found in Cloud Firestore.';
    } else {
      code = 'FIRESTORE_DATABASE_NOT_FOUND';
      httpStatus = 503;
      message = 'Configured FIREBASE_DATABASE_ID was not found in Cloud Firestore.';
    }
  } else if (status === 400 || grpcStatus === 'INVALID_ARGUMENT') {
    code = 'FIRESTORE_INVALID_QUERY';
    httpStatus = 502;
    message = 'Cloud Firestore rejected the request parameters.';
  } else if (
    status >= 500 ||
    grpcStatus === 'UNAVAILABLE' ||
    grpcStatus === 'DEADLINE_EXCEEDED'
  ) {
    code = 'FIRESTORE_UPSTREAM_UNAVAILABLE';
    httpStatus = 503;
    message = 'Cloud Firestore upstream service is temporarily unavailable.';
  }

  console.error(
    '[worker-firestore]',
    JSON.stringify({
      operation,
      code,
      httpStatus: status,
      grpcStatus: grpcStatus || 'UNKNOWN',
    })
  );

  return new WorkerHttpError(message, httpStatus, undefined, code);
}

export async function getGoogleAccessToken(
  env: WorkerEnv,
  fetchFn: typeof fetch = fetch,
  forceRefresh = false,
  requestOptions?: UpstreamRequestOptions,
  scope: string = DATASTORE_SCOPE
): Promise<string> {
  const { serviceAccountEmail, privateKey } = assertWorkerFirestoreConfig(env);
  const resolvedScope = scope.trim() || DATASTORE_SCOPE;

  const now = Date.now();
  const cached = cachedTokensByScope.get(resolvedScope);
  if (
    !forceRefresh &&
    cached &&
    cached.serviceAccountEmail === serviceAccountEmail &&
    cached.privateKeyRef === privateKey &&
    cached.expiresAtMs > now + 60_000
  ) {
    return cached.accessToken;
  }

  const inflightKey = `${resolvedScope}|${serviceAccountEmail}`;
  if (!forceRefresh) {
    const existing = inflightTokensByScope.get(inflightKey);
    if (existing) {
      return existing;
    }
  }

  const exchangePromise = (async (): Promise<string> => {
  const iat = Math.floor(now / 1000);
  const exp = iat + 3600;
  const enc = new TextEncoder();

  const headerPart = bytesToBase64Url(enc.encode(JSON.stringify({ alg: 'RS256', typ: 'JWT' })));
  const claimPart = bytesToBase64Url(
    enc.encode(
      JSON.stringify({
        iss: serviceAccountEmail,
        scope: resolvedScope,
        aud: GOOGLE_TOKEN_URL,
        iat,
        exp,
      })
    )
  );

  const signingInput = `${headerPart}.${claimPart}`;
  const key = await getServiceAccountSigningKey(privateKey);

  let sigBuf: ArrayBuffer;
  try {
    sigBuf = await crypto.subtle.sign(
      'RSASSA-PKCS1-v1_5',
      key,
      enc.encode(signingInput)
    );
  } catch {
    throw new WorkerHttpError(
      'Failed to sign Google OAuth2 service-account JWT assertion.',
      503,
      undefined,
      'INVALID_PRIVATE_KEY'
    );
  }

  const assertion = `${signingInput}.${bytesToBase64Url(new Uint8Array(sigBuf))}`;

  const tokenUrl = assertTrustedGoogleApiUrl(
    GOOGLE_TOKEN_URL,
    GOOGLE_TOKEN_ORIGIN,
    '/token'
  ).toString();
  const formBody = new URLSearchParams({
    grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
    assertion,
  }).toString();

  const maxAttempts = Math.max(1, Math.min(5, requestOptions?.maxAttempts ?? DEFAULT_MAX_ATTEMPTS));
  const timeoutMs = Math.max(50, requestOptions?.timeoutMs ?? DEFAULT_OAUTH_TIMEOUT_MS);
  const baseDelayMs = Math.max(0, requestOptions?.baseDelayMs ?? DEFAULT_BASE_DELAY_MS);

  let tokenRes: Response | null = null;
  let lastError: WorkerHttpError | null = null;

  for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
    try {
      const res = await fetchWithTimeout(
        fetchFn,
        tokenUrl,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
          body: formBody,
        },
        timeoutMs
      );

      if (isRedirectResponse(res)) {
        console.error('[worker-oauth]', JSON.stringify({ code: 'OAUTH_REDIRECT_BLOCKED', attempt: attempt + 1 }));
        throw new WorkerHttpError(
          'Unexpected redirect from Google OAuth2 token endpoint.',
          503,
          undefined,
          'OAUTH_REDIRECT_BLOCKED'
        );
      }

      if (!res.ok) {
        if (isRetryableHttpStatus(res.status) && attempt < maxAttempts - 1) {
          console.error(
            '[worker-oauth]',
            JSON.stringify({ code: 'OAUTH_TRANSIENT_RETRY', httpStatus: res.status, attempt: attempt + 1 })
          );
          await sleepMs(computeBackoffDelayMs(attempt, baseDelayMs));
          continue;
        }
        const bodyText = await res.text().catch(() => '');
        throw classifyOAuthError(res.status, bodyText);
      }

      tokenRes = res;
      break;
    } catch (err) {
      if (err instanceof WorkerHttpError) {
        throw err;
      }
      const timedOut = isAbortError(err);
      const code = timedOut ? 'OAUTH_TIMEOUT' : 'OAUTH_NETWORK_ERROR';
      const errorName = getSafeErrorName(err);
      console.error('[worker-oauth]', JSON.stringify({ code, errorName, attempt: attempt + 1 }));
      lastError = new WorkerHttpError(
        timedOut
          ? 'Timed out while contacting Google OAuth2 token endpoint.'
          : 'Network error while contacting Google OAuth2 token endpoint.',
        503,
        undefined,
        code
      );
      if (attempt < maxAttempts - 1) {
        await sleepMs(computeBackoffDelayMs(attempt, baseDelayMs));
        continue;
      }
      throw lastError;
    }
  }

  if (!tokenRes) {
    throw (
      lastError ??
      new WorkerHttpError(
        'Network error while contacting Google OAuth2 token endpoint.',
        503,
        undefined,
        'OAUTH_NETWORK_ERROR'
      )
    );
  }

  const tokenData = (await tokenRes.json().catch(() => ({}))) as {
    access_token?: string;
    expires_in?: number;
  };
  if (typeof tokenData.access_token !== 'string' || !tokenData.access_token.trim()) {
    console.error('[worker-oauth]', JSON.stringify({ code: 'OAUTH_EMPTY_ACCESS_TOKEN' }));
    throw new WorkerHttpError(
      'Google OAuth2 token exchange returned an empty access token.',
      503,
      undefined,
      'OAUTH_TOKEN_EXCHANGE_FAILED'
    );
  }

  const expiresInSec =
    typeof tokenData.expires_in === 'number' &&
    Number.isFinite(tokenData.expires_in) &&
    tokenData.expires_in > 0
      ? tokenData.expires_in
      : 3600;

  cachedTokensByScope.set(resolvedScope, {
    accessToken: tokenData.access_token,
    expiresAtMs: Date.now() + expiresInSec * 1000,
    serviceAccountEmail,
    privateKeyRef: privateKey,
  });
  return tokenData.access_token;
  })();

  if (!forceRefresh) {
    inflightTokensByScope.set(inflightKey, exchangePromise);
  }
  try {
    return await exchangePromise;
  } finally {
    if (inflightTokensByScope.get(inflightKey) === exchangePromise) {
      inflightTokensByScope.delete(inflightKey);
    }
  }
}

function docIdFromName(name: string | undefined, fallbackPath: string): string {
  if (name) {
    const parts = name.split('/');
    return parts[parts.length - 1] ?? '';
  }
  const parts = fallbackPath.split('/');
  return parts[parts.length - 1] ?? '';
}

function relativePathFromName(name: string | undefined, rootPrefix: string): string {
  if (!name) return '';
  const idx = name.indexOf(rootPrefix);
  if (idx >= 0) {
    return name.slice(idx + rootPrefix.length + 1);
  }
  const marker = '/documents/';
  const mIdx = name.indexOf(marker);
  return mIdx >= 0 ? name.slice(mIdx + marker.length) : name;
}

function buildRestWrite(
  docRootName: string,
  op: TransactionWriteOp
): Record<string, unknown> {
  const safePath = encodeFirestoreDocumentPath(op.path);
  const fullName = `${docRootName}/${safePath}`;
  const currentDocument = op.precondition
    ? {
        ...(typeof op.precondition.exists === 'boolean'
          ? { exists: op.precondition.exists }
          : {}),
        ...(op.precondition.updateTime ? { updateTime: op.precondition.updateTime } : {}),
      }
    : undefined;

  if (op.type === 'delete') {
    return {
      delete: fullName,
      ...(currentDocument ? { currentDocument } : {}),
    };
  }

  if (op.type === 'patch') {
    const fieldPaths = flattenFieldPaths(op.data);
    return {
      update: {
        name: fullName,
        fields: encodeFirestoreFields(op.data),
      },
      updateMask: { fieldPaths },
      ...(currentDocument ? { currentDocument } : {}),
    };
  }

  return {
    update: {
      name: fullName,
      fields: encodeFirestoreFields(op.data),
    },
    ...(currentDocument ? { currentDocument } : {}),
  };
}

export function createFirestoreRestStore(
  env: WorkerEnv,
  fetchFn: typeof fetch = fetch,
  requestOptions?: UpstreamRequestOptions
): FirestoreStore {
  const { projectId, databaseId } = assertWorkerFirebaseTargetConfig(env);
  const { docRootName, baseUrl, dbRootUrl } = buildFirestoreEndpoints(projectId, databaseId);
  const timeoutMs = Math.max(50, requestOptions?.timeoutMs ?? DEFAULT_FIRESTORE_TIMEOUT_MS);
  const maxAttempts = Math.max(1, Math.min(5, requestOptions?.maxAttempts ?? DEFAULT_MAX_ATTEMPTS));
  const baseDelayMs = Math.max(0, requestOptions?.baseDelayMs ?? DEFAULT_BASE_DELAY_MS);

  async function authedFetch(
    url: string,
    init: RequestInit,
    options?: { retryTransient?: boolean }
  ): Promise<Response> {
    const validatedUrl = assertTrustedGoogleApiUrl(
      url,
      FIRESTORE_API_ORIGIN,
      `/v1/${docRootName}`
    ).toString();
    let token = await getGoogleAccessToken(env, fetchFn, false, requestOptions);
    let refreshedAfter401 = false;
    const allowedAttempts = options?.retryTransient ? maxAttempts : 1;

    const perform = (bearer: string) =>
      fetchWithTimeout(
        fetchFn,
        validatedUrl,
        {
          ...init,
          headers: {
            Authorization: `Bearer ${bearer}`,
            'Content-Type': 'application/json',
            ...(init.headers ?? {}),
          },
        },
        timeoutMs
      );

    for (let attempt = 0; attempt < allowedAttempts; attempt += 1) {
      let res: Response;
      try {
        res = await perform(token);
      } catch (err) {
        const timedOut = isAbortError(err);
        const code = timedOut ? 'FIRESTORE_TIMEOUT' : 'FIRESTORE_NETWORK_ERROR';
        const errorName = getSafeErrorName(err);
        console.error('[worker-firestore]', JSON.stringify({ code, errorName, attempt: attempt + 1 }));
        if (options?.retryTransient && attempt < allowedAttempts - 1) {
          await sleepMs(computeBackoffDelayMs(attempt, baseDelayMs));
          continue;
        }
        throw new WorkerHttpError(
          timedOut
            ? 'Timed out while communicating with Cloud Firestore REST API.'
            : 'Network error while communicating with Cloud Firestore REST API.',
          503,
          undefined,
          code
        );
      }

      if (isRedirectResponse(res)) {
        console.error('[worker-firestore]', JSON.stringify({ code: 'FIRESTORE_REDIRECT_BLOCKED' }));
        throw new WorkerHttpError(
          'Unexpected redirect from Cloud Firestore REST API.',
          503,
          undefined,
          'FIRESTORE_REDIRECT_BLOCKED'
        );
      }

      if (res.status === 401 && !refreshedAfter401) {
        refreshedAfter401 = true;
        cachedTokensByScope.delete(DATASTORE_SCOPE);
        token = await getGoogleAccessToken(env, fetchFn, true, requestOptions);
        try {
          res = await perform(token);
        } catch (err) {
          const timedOut = isAbortError(err);
          const code = timedOut ? 'FIRESTORE_TIMEOUT' : 'FIRESTORE_NETWORK_ERROR';
          const errorName = getSafeErrorName(err);
          console.error('[worker-firestore]', JSON.stringify({ code, errorName, attempt: attempt + 1 }));
          throw new WorkerHttpError(
            timedOut
              ? 'Timed out while communicating with Cloud Firestore REST API.'
              : 'Network error while communicating with Cloud Firestore REST API.',
            503,
            undefined,
            code
          );
        }
        if (isRedirectResponse(res)) {
          console.error('[worker-firestore]', JSON.stringify({ code: 'FIRESTORE_REDIRECT_BLOCKED' }));
          throw new WorkerHttpError(
            'Unexpected redirect from Cloud Firestore REST API.',
            503,
            undefined,
            'FIRESTORE_REDIRECT_BLOCKED'
          );
        }
      }

      if (options?.retryTransient && isRetryableHttpStatus(res.status) && attempt < allowedAttempts - 1) {
        console.error(
          '[worker-firestore]',
          JSON.stringify({ code: 'FIRESTORE_TRANSIENT_RETRY', httpStatus: res.status, attempt: attempt + 1 })
        );
        await sleepMs(computeBackoffDelayMs(attempt, baseDelayMs));
        continue;
      }

      return res;
    }

    throw new WorkerHttpError(
      'Network error while communicating with Cloud Firestore REST API.',
      503,
      undefined,
      'FIRESTORE_NETWORK_ERROR'
    );
  }

  async function getDocInternal<T = Record<string, unknown>>(
    path: string,
    transaction?: string
  ): Promise<DocSnapshot<T> | null> {
    const safePath = encodeFirestoreDocumentPath(path);
    const qs = transaction ? `?transaction=${encodeURIComponent(transaction)}` : '';
    const res = await authedFetch(`${baseUrl}/${safePath}${qs}`, { method: 'GET' }, { retryTransient: !transaction });
    if (res.status === 404) {
      const errText = await res.text().catch(() => '');
      if (
        errText &&
        !errText.includes('Document ') &&
        (errText.includes('Database') || errText.includes('Project') || errText.includes('does not exist'))
      ) {
        throw classifyFirestoreRestError(404, errText, 'getDoc');
      }
      return null;
    }
    if (!res.ok) {
      const errText = await res.text().catch(() => '');
      throw classifyFirestoreRestError(res.status, errText, 'getDoc');
    }
    const raw = (await res.json()) as FirestoreDocument;
    return {
      id: docIdFromName(raw.name, path),
      path,
      data: decodeFirestoreFields<T>(raw.fields),
      updateTime: raw.updateTime,
    };
  }

  async function commitOps(
    ops: TransactionWriteOp[],
    transaction?: string
  ): Promise<void> {
    if (ops.length === 0 && !transaction) return;
    const CHUNK = 400;
    if (transaction) {
      const writes = ops.map((op) => buildRestWrite(docRootName, op));
      const res = await authedFetch(`${baseUrl}:commit`, {
        method: 'POST',
        body: JSON.stringify({ transaction, writes }),
      });
      if (res.status === 409 || res.status === 412 || res.status === 400) {
        const text = await res.text().catch(() => '');
        if (res.status === 409 || text.includes('ABORTED') || text.includes('FAILED_PRECONDITION')) {
          throw new WorkerHttpError('Concurrent write conflict detected. Please retry.', 409);
        }
        throw new WorkerHttpError('Firestore transaction commit rejected.', 400);
      }
      if (!res.ok) {
        const text = await res.text().catch(() => '');
        throw classifyFirestoreRestError(res.status, text, 'commitTransaction');
      }
      return;
    }

    for (let i = 0; i < ops.length; i += CHUNK) {
      const writes = ops.slice(i, i + CHUNK).map((op) => buildRestWrite(docRootName, op));
      const res = await authedFetch(`${baseUrl}:commit`, {
        method: 'POST',
        body: JSON.stringify({ writes }),
      });
      if (res.status === 409 || res.status === 412) {
        throw new WorkerHttpError('Document precondition failed due to concurrent update.', 409);
      }
      if (!res.ok) {
        const errText = await res.text().catch(() => '');
        if (errText.includes('ALREADY_EXISTS') || errText.includes('FAILED_PRECONDITION')) {
          throw new WorkerHttpError('Document precondition failed due to concurrent update.', 409);
        }
        throw classifyFirestoreRestError(res.status, errText, 'batchWrite');
      }
    }
  }

  return {
    getDoc<T = Record<string, unknown>>(path: string) {
      return getDocInternal<T>(path);
    },

    async setDoc(path, data, precondition) {
      await commitOps([{ type: 'set', path, data, precondition }]);
    },

    async patchDoc(path, data, precondition) {
      await commitOps([{ type: 'patch', path, data, precondition }]);
    },

    async deleteDoc(path, precondition) {
      await commitOps([{ type: 'delete', path, precondition }]);
    },

    async queryCollection<T = Record<string, unknown>>(
      collectionId: string,
      filters: QueryFilter[],
      options?: {
        orderByField?: string;
        direction?: 'ASCENDING' | 'DESCENDING';
        limit?: number;
        afterDocId?: string;
        afterOrderValue?: unknown;
      }
    ): Promise<Array<DocSnapshot<T>>> {
      const safeCollectionId = assertValidCollectionId(collectionId);
      const restFilters = filters.map((f) => ({
        fieldFilter: {
          field: { fieldPath: f.field },
          op: f.op,
          value: encodeFirestoreValue(f.value),
        },
      }));

      const structuredQuery: Record<string, unknown> = {
        from: [{ collectionId: safeCollectionId }],
      };
      if (restFilters.length === 1) {
        structuredQuery.where = restFilters[0];
      } else if (restFilters.length > 1) {
        structuredQuery.where = {
          compositeFilter: {
            op: 'AND',
            filters: restFilters,
          },
        };
      }
      const orderDir = options?.direction ?? 'ASCENDING';
      const hasFieldOrder = Boolean(options?.orderByField && options.orderByField !== '__name__');
      const hasAfterOrderValue =
        options !== undefined && Object.prototype.hasOwnProperty.call(options, 'afterOrderValue') && options.afterOrderValue !== undefined;

      if (hasFieldOrder && options?.orderByField) {
        structuredQuery.orderBy = options.afterDocId && hasAfterOrderValue
          ? [
              { field: { fieldPath: options.orderByField }, direction: orderDir },
              { field: { fieldPath: '__name__' }, direction: orderDir },
            ]
          : [
              { field: { fieldPath: options.orderByField }, direction: orderDir },
            ];
      } else if (options?.afterDocId) {
        structuredQuery.orderBy = [
          {
            field: { fieldPath: '__name__' },
            direction: orderDir,
          },
        ];
      }
      if (options?.afterDocId) {
        const afterDocId = options.afterDocId.trim();
        if (!afterDocId || afterDocId.length > 300 || !SAFE_PATH_SEGMENT_RE.test(afterDocId)) {
          throw new WorkerHttpError(
            'Firestore pagination cursor contains invalid characters.',
            400,
            undefined,
            'INVALID_CURSOR'
          );
        }
        const docRefCursor = {
          referenceValue: `${docRootName}/${safeCollectionId}/${afterDocId}`,
        };
        if (hasFieldOrder && hasAfterOrderValue) {
          structuredQuery.startAt = {
            before: false,
            values: [encodeFirestoreValue(options.afterOrderValue), docRefCursor],
          };
        } else if (!hasFieldOrder) {
          structuredQuery.startAt = {
            before: false,
            values: [docRefCursor],
          };
        }
      }
      if (typeof options?.limit === 'number' && options.limit > 0) {
        structuredQuery.limit = options.limit;
      }

      const res = await authedFetch(
        `${baseUrl}:runQuery`,
        {
          method: 'POST',
          body: JSON.stringify({ structuredQuery }),
        },
        { retryTransient: true }
      );

      if (!res.ok) {
        const msg = await res.text().catch(() => '');
        // If composite index is missing for orderBy+where, retry without orderBy and sort in memory
        if (options?.orderByField && msg.includes('index')) {
          delete structuredQuery.orderBy;
          const fallbackRes = await authedFetch(
            `${baseUrl}:runQuery`,
            {
              method: 'POST',
              body: JSON.stringify({ structuredQuery }),
            },
            { retryTransient: true }
          );
          if (fallbackRes.ok) {
            const rows = (await fallbackRes.json()) as Array<{ document?: FirestoreDocument }>;
            return rows
              .filter((r): r is { document: FirestoreDocument } => Boolean(r.document))
              .map((r) => {
                const path = relativePathFromName(r.document.name, docRootName);
                return {
                  id: docIdFromName(r.document.name, path),
                  path,
                  data: decodeFirestoreFields<T>(r.document.fields),
                  updateTime: r.document.updateTime,
                };
              });
          }
          const fallbackMsg = await fallbackRes.text().catch(() => '');
          throw classifyFirestoreRestError(fallbackRes.status, fallbackMsg, 'queryCollectionFallback');
        }
        throw classifyFirestoreRestError(res.status, msg, 'queryCollection');
      }

      const rows = (await res.json()) as Array<{ document?: FirestoreDocument }>;
      return rows
        .filter((r): r is { document: FirestoreDocument } => Boolean(r.document))
        .map((r) => {
          const path = relativePathFromName(r.document.name, docRootName);
          return {
            id: docIdFromName(r.document.name, path),
            path,
            data: decodeFirestoreFields<T>(r.document.fields),
            updateTime: r.document.updateTime,
          };
        });
    },

    async batchWrite(ops) {
      await commitOps(ops);
    },

    async runTransaction<R>(fn: (tx: TransactionContext) => Promise<R>): Promise<R> {
      const maxAttempts = 3;
      let lastErr: unknown;

      for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
        const beginRes = await authedFetch(`${dbRootUrl}/documents:beginTransaction`, {
          method: 'POST',
          body: JSON.stringify({ options: { readWrite: {} } }),
        });
        if (!beginRes.ok) {
          const errText = await beginRes.text().catch(() => '');
          throw classifyFirestoreRestError(beginRes.status, errText, 'beginTransaction');
        }
        const { transaction } = (await beginRes.json()) as { transaction: string };
        const stagedOps: TransactionWriteOp[] = [];

        const ctx: TransactionContext = {
          getDoc: <T = Record<string, unknown>>(path: string) =>
            getDocInternal<T>(path, transaction),
          set: (path, data, precondition) => {
            stagedOps.push({ type: 'set', path, data, precondition });
          },
          patch: (path, data, precondition) => {
            stagedOps.push({ type: 'patch', path, data, precondition });
          },
          delete: (path, precondition) => {
            stagedOps.push({ type: 'delete', path, precondition });
          },
        };

        try {
          const result = await fn(ctx);
          await commitOps(stagedOps, transaction);
          return result;
        } catch (err) {
          await authedFetch(`${dbRootUrl}/documents:rollback`, {
            method: 'POST',
            body: JSON.stringify({ transaction }),
          }).catch(() => {});

          if (err instanceof WorkerHttpError && err.status === 409 && attempt < maxAttempts - 1) {
            lastErr = err;
            continue;
          }
          throw err;
        }
      }

      throw lastErr instanceof Error
        ? lastErr
        : new WorkerHttpError('Concurrent write conflict. Please retry.', 409);
    },
  };
}
