// ============================================================================
// CLOUDFLARE WORKER API CLIENT (AUTHENTICATED AUTHORITATIVE MUTATIONS)
// Attaches verified Firebase Auth ID Tokens to all sensitive API calls.
// Zero-fallback security design: never silently downgrades to browser writes.
// ============================================================================

import { ApiError } from './api';
import { getPendingFirebaseHandles } from './firebase';

export function getWorkerBaseUrl(): string {
  const raw = (import.meta.env.VITE_WORKER_API_URL ?? '').trim();
  if (!raw) {
    throw new ApiError(
      'Authoritative quiz API backend (VITE_WORKER_API_URL) is not configured for this build.',
      503
    );
  }
  return raw.replace(/\/+$/, '');
}

async function getFirebaseIdToken(): Promise<string> {
  const { auth } = getPendingFirebaseHandles();
  const currentUser = auth?.currentUser;
  if (!currentUser) {
    throw new ApiError('Your authentication session has expired. Please sign in again.', 401);
  }
  try {
    return await currentUser.getIdToken();
  } catch {
    throw new ApiError('Unable to obtain a verified authentication token. Please sign in again.', 401);
  }
}

async function requestWorker<T>(
  method: 'GET' | 'POST',
  path: string,
  body?: Record<string, unknown>
): Promise<T> {
  const baseUrl = getWorkerBaseUrl();
  const token = await getFirebaseIdToken();
  const url = `${baseUrl}${path.startsWith('/') ? path : `/${path}`}`;

  let res: Response;
  try {
    res = await fetch(url, {
      method,
      headers: {
        Authorization: `Bearer ${token}`,
        ...(method === 'POST' ? { 'Content-Type': 'application/json' } : {}),
      },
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
  return requestWorker<T>('GET', path);
}

export function workerPost<T>(path: string, body?: Record<string, unknown>): Promise<T> {
  return requestWorker<T>('POST', path, body);
}
