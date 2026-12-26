// ============================================================================
// CLOUDFLARE WORKER API CLIENT (AUTHENTICATED AUTHORITATIVE MUTATIONS)
// Attaches verified Firebase Auth ID Tokens to all sensitive API calls.
// Zero-fallback security design: never silently downgrades to browser writes.
// ============================================================================

import { ApiError } from './api';
import { getPendingFirebaseHandles } from './firebase';

const DEFAULT_WORKER_API_URL = 'https://ima-msn-quiz-api.theprogrammerdevansh.workers.dev';

export function getWorkerBaseUrl(): string {
  const raw = (import.meta.env.VITE_WORKER_API_URL ?? '').trim() || DEFAULT_WORKER_API_URL;
  const candidate = raw.replace(/\/+$/, '');
  try {
    const parsed = new URL(candidate);
    if (parsed.username || parsed.password) {
      return DEFAULT_WORKER_API_URL;
    }
    const isLocalHttp =
      parsed.protocol === 'http:' &&
      (parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1');
    if (parsed.protocol === 'https:' || isLocalHttp) {
      return `${parsed.origin}${parsed.pathname}`.replace(/\/+$/, '');
    }
  } catch {
    // Fall back to default trusted HTTPS Worker URL
  }
  return DEFAULT_WORKER_API_URL;
}

let inflightTokenPromise: { uid: string; promise: Promise<string> } | null = null;

async function resolveCurrentUserIdToken(currentUser: {
  uid: string;
  getIdToken: () => Promise<string>;
}): Promise<string> {
  if (inflightTokenPromise && inflightTokenPromise.uid === currentUser.uid) {
    return inflightTokenPromise.promise;
  }
  const promise = currentUser.getIdToken().finally(() => {
    if (inflightTokenPromise?.promise === promise) {
      inflightTokenPromise = null;
    }
  });
  inflightTokenPromise = { uid: currentUser.uid, promise };
  return promise;
}

async function getFirebaseIdToken(): Promise<string> {
  const { auth } = getPendingFirebaseHandles();
  const currentUser = auth?.currentUser;
  if (!currentUser) {
    throw new ApiError('Your authentication session has expired. Please sign in again.', 401);
  }
  try {
    return await resolveCurrentUserIdToken(currentUser);
  } catch {
    throw new ApiError('Unable to obtain a verified authentication token. Please sign in again.', 401);
  }
}

const inFlightGets = new Map<string, Promise<unknown>>();

async function getOptionalFirebaseIdToken(): Promise<string | null> {
  const { auth } = getPendingFirebaseHandles();
  const currentUser = auth?.currentUser;
  if (!currentUser) return null;
  try {
    return await resolveCurrentUserIdToken(currentUser);
  } catch {
    return null;
  }
}

async function requestWorker<T>(
  method: 'GET' | 'POST',
  path: string,
  body?: Record<string, unknown>,
  options?: { requireAuth?: boolean }
): Promise<T> {
  const requireAuth = options?.requireAuth ?? true;
  const baseUrl = getWorkerBaseUrl();
  const token = requireAuth ? await getFirebaseIdToken() : await getOptionalFirebaseIdToken();
  const url = `${baseUrl}${path.startsWith('/') ? path : `/${path}`}`;

  const headers: Record<string, string> = {};
  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }
  if (method === 'POST') {
    headers['Content-Type'] = 'application/json';
  }

  let res: Response;
  try {
    res = await fetch(url, {
      method,
      headers,
      ...(method === 'POST' ? { body: JSON.stringify(body ?? {}) } : {}),
    });
  } catch {
    throw new ApiError(
      'Unable to reach the authoritative quiz API server. Check your internet connection and retry.',
      503
    );
  }

  let parsed: unknown = null;
  try {
    parsed = await res.json();
  } catch {
    parsed = null;
  }

  if (!res.ok) {
    const errObj =
      parsed && typeof parsed === 'object' ? (parsed as { error?: string; details?: unknown }) : null;
    throw new ApiError(
      errObj?.error || `Server request failed with status ${res.status}.`,
      res.status,
      errObj?.details
    );
  }

  return parsed as T;
}

export function workerGet<T>(path: string): Promise<T> {
  const key = path.startsWith('/') ? path : `/${path}`;
  const pending = inFlightGets.get(key);
  if (pending) {
    return pending as Promise<T>;
  }
  const promise = requestWorker<T>('GET', key).finally(() => {
    if (inFlightGets.get(key) === promise) {
      inFlightGets.delete(key);
    }
  });
  inFlightGets.set(key, promise);
  return promise;
}

export function workerPublicGet<T>(path: string): Promise<T> {
  const key = `pub:${path.startsWith('/') ? path : `/${path}`}`;
  const pending = inFlightGets.get(key);
  if (pending) {
    return pending as Promise<T>;
  }
  const promise = requestWorker<T>('GET', path, undefined, { requireAuth: false }).finally(() => {
    if (inFlightGets.get(key) === promise) {
      inFlightGets.delete(key);
    }
  });
  inFlightGets.set(key, promise);
  return promise;
}

export function workerPost<T>(path: string, body?: Record<string, unknown>): Promise<T> {
  return requestWorker<T>('POST', path, body, { requireAuth: true });
}

export function workerPublicPost<T>(path: string, body?: Record<string, unknown>): Promise<T> {
  return requestWorker<T>('POST', path, body, { requireAuth: false });
}
