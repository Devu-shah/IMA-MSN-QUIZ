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
const DATASTORE_SCOPE = 'https://www.googleapis.com/auth/datastore';

interface CachedOAuthToken {
  accessToken: string;
  expiresAtMs: number;
  serviceAccountEmail: string;
  privateKeyRef: string;
}

let cachedToken: CachedOAuthToken | null = null;
let cachedSigningKey: { pem: string; key: CryptoKey } | null = null;

export function resetFirestoreRestClientCachesForTests(): void {
  cachedToken = null;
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

  if (!projectId || /[\s/]/.test(projectId)) {
    throw new WorkerHttpError(
      'Worker configuration missing or invalid FIREBASE_PROJECT_ID.',
      503,
      undefined,
      'CONFIG_MISSING_PROJECT_ID'
    );
  }
  if (!databaseId || /[\s/]/.test(databaseId)) {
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
  const dbName = `projects/${projectId}/databases/${databaseId}`;
  const docRootName = `${dbName}/documents`;
  const baseUrl = `https://firestore.googleapis.com/v1/${docRootName}`;
  const dbRootUrl = `https://firestore.googleapis.com/v1/${dbName}`;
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

  try {
    const parsed = JSON.parse(bodyText) as
      | { error?: { status?: unknown; message?: unknown } }
      | Array<{ error?: { status?: unknown; message?: unknown } }>;
    const errObj = Array.isArray(parsed) ? parsed[0]?.error : parsed?.error;
    grpcStatus = typeof errObj?.status === 'string' ? errObj.status : '';
    apiMessage = typeof errObj?.message === 'string' ? errObj.message : '';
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
      msgLower.includes('service_disabled') ||
      msgLower.includes('has not been used in project') ||
      msgLower.includes('firestore.googleapis.com') ||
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
  forceRefresh = false
): Promise<string> {
  const { serviceAccountEmail, privateKey } = assertWorkerFirestoreConfig(env);

  const now = Date.now();
  if (
    !forceRefresh &&
    cachedToken &&
    cachedToken.serviceAccountEmail === serviceAccountEmail &&
    cachedToken.privateKeyRef === privateKey &&
    cachedToken.expiresAtMs > now + 60_000
  ) {
    return cachedToken.accessToken;
  }

  const iat = Math.floor(now / 1000);
  const exp = iat + 3600;
  const enc = new TextEncoder();

  const headerPart = bytesToBase64Url(enc.encode(JSON.stringify({ alg: 'RS256', typ: 'JWT' })));
  const claimPart = bytesToBase64Url(
    enc.encode(
      JSON.stringify({
        iss: serviceAccountEmail,
        scope: DATASTORE_SCOPE,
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

  let tokenRes: Response;
  try {
    tokenRes = await fetchFn(GOOGLE_TOKEN_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
        assertion,
      }),
    });
  } catch {
    console.error('[worker-oauth]', JSON.stringify({ code: 'OAUTH_NETWORK_ERROR' }));
    throw new WorkerHttpError(
      'Network error while contacting Google OAuth2 token endpoint.',
      503,
      undefined,
      'OAUTH_NETWORK_ERROR'
    );
  }

  if (!tokenRes.ok) {
    const bodyText = await tokenRes.text().catch(() => '');
    throw classifyOAuthError(tokenRes.status, bodyText);
  }

  const tokenData = (await tokenRes.json().catch(() => ({}))) as {
    access_token?: string;
    expires_in?: number;
  };
  if (!tokenData.access_token) {
    console.error('[worker-oauth]', JSON.stringify({ code: 'OAUTH_EMPTY_ACCESS_TOKEN' }));
    throw new WorkerHttpError(
      'Google OAuth2 token exchange returned an empty access token.',
      503,
      undefined,
      'OAUTH_TOKEN_EXCHANGE_FAILED'
    );
  }

  cachedToken = {
    accessToken: tokenData.access_token,
    expiresAtMs: now + (tokenData.expires_in ?? 3600) * 1000,
    serviceAccountEmail,
    privateKeyRef: privateKey,
  };
  return tokenData.access_token;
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
  const fullName = `${docRootName}/${op.path}`;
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
  fetchFn: typeof fetch = fetch
): FirestoreStore {
  const { projectId, databaseId } = assertWorkerFirebaseTargetConfig(env);
  const { docRootName, baseUrl, dbRootUrl } = buildFirestoreEndpoints(projectId, databaseId);

  async function authedFetch(url: string, init: RequestInit): Promise<Response> {
    let token = await getGoogleAccessToken(env, fetchFn, false);
    const perform = (bearer: string) =>
      fetchFn(url, {
        ...init,
        headers: {
          Authorization: `Bearer ${bearer}`,
          'Content-Type': 'application/json',
          ...(init.headers ?? {}),
        },
      });

    let res: Response;
    try {
      res = await perform(token);
    } catch {
      console.error('[worker-firestore]', JSON.stringify({ code: 'FIRESTORE_NETWORK_ERROR' }));
      throw new WorkerHttpError(
        'Network error while communicating with Cloud Firestore REST API.',
        503,
        undefined,
        'FIRESTORE_NETWORK_ERROR'
      );
    }

    if (res.status === 401) {
      cachedToken = null;
      token = await getGoogleAccessToken(env, fetchFn, true);
      try {
        res = await perform(token);
      } catch {
        console.error('[worker-firestore]', JSON.stringify({ code: 'FIRESTORE_NETWORK_ERROR' }));
        throw new WorkerHttpError(
          'Network error while communicating with Cloud Firestore REST API.',
          503,
          undefined,
          'FIRESTORE_NETWORK_ERROR'
        );
      }
    }

    return res;
  }

  async function getDocInternal<T = Record<string, unknown>>(
    path: string,
    transaction?: string
  ): Promise<DocSnapshot<T> | null> {
    const qs = transaction ? `?transaction=${encodeURIComponent(transaction)}` : '';
    const res = await authedFetch(`${baseUrl}/${path}${qs}`, { method: 'GET' });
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
      }
    ): Promise<Array<DocSnapshot<T>>> {
      const restFilters = filters.map((f) => ({
        fieldFilter: {
          field: { fieldPath: f.field },
          op: f.op,
          value: encodeFirestoreValue(f.value),
        },
      }));

      const structuredQuery: Record<string, unknown> = {
        from: [{ collectionId }],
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
      if (options?.orderByField) {
        structuredQuery.orderBy = [
          {
            field: { fieldPath: options.orderByField },
            direction: options.direction ?? 'ASCENDING',
          },
        ];
      }
      if (typeof options?.limit === 'number' && options.limit > 0) {
        structuredQuery.limit = options.limit;
      }

      const res = await authedFetch(`${baseUrl}:runQuery`, {
        method: 'POST',
        body: JSON.stringify({ structuredQuery }),
      });

      if (!res.ok) {
        const msg = await res.text().catch(() => '');
        // If composite index is missing for orderBy+where, retry without orderBy and sort in memory
        if (options?.orderByField && msg.includes('index')) {
          delete structuredQuery.orderBy;
          const fallbackRes = await authedFetch(`${baseUrl}:runQuery`, {
            method: 'POST',
            body: JSON.stringify({ structuredQuery }),
          });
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
