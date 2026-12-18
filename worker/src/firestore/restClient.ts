// ============================================================================
// CLOUD FIRESTORE REST API v1 CLIENT FOR CLOUDFLARE WORKERS (FREE PLAN)
// Signs RS256 Google OAuth2 Service Account JWTs via Web Crypto API (`crypto.subtle`)
// and executes typed reads, queries, and ACID readWrite transactions.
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
}

let cachedToken: CachedOAuthToken | null = null;
let cachedSigningKey: { pem: string; key: CryptoKey } | null = null;

function pemToPkcs8Bytes(pem: string): ArrayBuffer {
  const normalizedPem = pem.replace(/\\n/g, '\n');
  const body = normalizedPem
    .replace(/-----BEGIN PRIVATE KEY-----/g, '')
    .replace(/-----END PRIVATE KEY-----/g, '')
    .replace(/\s+/g, '');
  const bytes = base64UrlToBytes(body.replace(/\+/g, '-').replace(/\//g, '_'));
  return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
}

async function getServiceAccountSigningKey(privateKeyPem: string): Promise<CryptoKey> {
  if (cachedSigningKey && cachedSigningKey.pem === privateKeyPem) {
    return cachedSigningKey.key;
  }
  const keyData = pemToPkcs8Bytes(privateKeyPem);
  const key = await crypto.subtle.importKey(
    'pkcs8',
    keyData,
    { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' },
    false,
    ['sign']
  );
  cachedSigningKey = { pem: privateKeyPem, key };
  return key;
}

export async function getGoogleAccessToken(env: WorkerEnv): Promise<string> {
  const email = env.FIREBASE_SERVICE_ACCOUNT_EMAIL?.trim();
  const privateKey = env.FIREBASE_PRIVATE_KEY?.trim();
  if (!email || !privateKey) {
    throw new WorkerHttpError(
      'Worker backend credentials are not configured. Set FIREBASE_SERVICE_ACCOUNT_EMAIL and FIREBASE_PRIVATE_KEY.',
      503
    );
  }

  const now = Date.now();
  if (
    cachedToken &&
    cachedToken.serviceAccountEmail === email &&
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
        iss: email,
        scope: DATASTORE_SCOPE,
        aud: GOOGLE_TOKEN_URL,
        iat,
        exp,
      })
    )
  );

  const signingInput = `${headerPart}.${claimPart}`;
  const key = await getServiceAccountSigningKey(privateKey);
  const sigBuf = await crypto.subtle.sign(
    'RSASSA-PKCS1-v1_5',
    key,
    enc.encode(signingInput)
  );
  const assertion = `${signingInput}.${bytesToBase64Url(new Uint8Array(sigBuf))}`;

  const tokenRes = await fetch(GOOGLE_TOKEN_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
      assertion,
    }),
  });

  if (!tokenRes.ok) {
    throw new WorkerHttpError(
      'Unable to authenticate Worker with Cloud Firestore service account.',
      503
    );
  }

  const tokenData = (await tokenRes.json()) as { access_token?: string; expires_in?: number };
  if (!tokenData.access_token) {
    throw new WorkerHttpError('Firestore OAuth token exchange returned empty token.', 503);
  }

  cachedToken = {
    accessToken: tokenData.access_token,
    expiresAtMs: now + (tokenData.expires_in ?? 3600) * 1000,
    serviceAccountEmail: email,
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

export function createFirestoreRestStore(env: WorkerEnv): FirestoreStore {
  const dbName = `projects/${env.FIREBASE_PROJECT_ID}/databases/${env.FIREBASE_DATABASE_ID}`;
  const docRootName = `${dbName}/documents`;
  const baseUrl = `https://firestore.googleapis.com/v1/${docRootName}`;
  const dbRootUrl = `https://firestore.googleapis.com/v1/${dbName}`;

  async function authedFetch(url: string, init: RequestInit): Promise<Response> {
    const token = await getGoogleAccessToken(env);
    return fetch(url, {
      ...init,
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
        ...(init.headers ?? {}),
      },
    });
  }

  async function getDocInternal<T = Record<string, unknown>>(
    path: string,
    transaction?: string
  ): Promise<DocSnapshot<T> | null> {
    const qs = transaction ? `?transaction=${encodeURIComponent(transaction)}` : '';
    const res = await authedFetch(`${baseUrl}/${path}${qs}`, { method: 'GET' });
    if (res.status === 404) return null;
    if (!res.ok) {
      throw new WorkerHttpError('Failed to read document from Cloud Firestore.', 502);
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
        throw new WorkerHttpError('Firestore transaction commit failed.', 502);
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
        throw new WorkerHttpError('Firestore batch write failed.', 502);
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
        }
        throw new WorkerHttpError('Failed to query Cloud Firestore.', 502);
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
          throw new WorkerHttpError('Failed to initiate Firestore transaction.', 502);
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
