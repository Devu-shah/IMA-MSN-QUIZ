// ============================================================================
// FIREBASE AUTH ADMIN CLIENT (IDENTITY TOOLKIT REST API v1 — ZERO DEPS)
// Uses RS256 Google OAuth2 Service Account tokens scoped to
// `https://www.googleapis.com/auth/identitytoolkit` so the Worker can safely
// look up, disable/enable, and delete Firebase Auth users without the Node Admin SDK.
//
// Required IAM role on the Worker service account:
//   roles/firebaseauth.admin (Firebase Authentication Admin)
// ============================================================================

import { assertTrustedGoogleApiUrl, getGoogleAccessToken, type UpstreamRequestOptions } from '../firestore/restClient';
import type { WorkerEnv } from '../types';
import { WorkerHttpError } from '../utils/errors';

const IDENTITY_TOOLKIT_ORIGIN = 'https://identitytoolkit.googleapis.com';
export const IDENTITY_TOOLKIT_SCOPE = 'https://www.googleapis.com/auth/identitytoolkit';
const SAFE_PROJECT_ID_RE = /^[a-zA-Z0-9][a-zA-Z0-9-]{0,62}$/;
const DEFAULT_TIMEOUT_MS = 10_000;

export interface AuthLookupResult {
  exists: boolean;
  disabled: boolean;
}

export interface AuthDeleteResult {
  deleted: true;
  alreadyMissing: boolean;
}

export interface AuthSetDisabledResult {
  updated: boolean;
  notFound: boolean;
  disabled: boolean;
}

export interface FirebaseAdminAuthClient {
  lookupUser(uid: string): Promise<AuthLookupResult>;
  setUserDisabled(uid: string, disabled: boolean): Promise<AuthSetDisabledResult>;
  deleteUser(uid: string): Promise<AuthDeleteResult>;
}

function assertSafeProjectId(projectId: string): string {
  const clean = (projectId ?? '').trim();
  if (!SAFE_PROJECT_ID_RE.test(clean)) {
    throw new WorkerHttpError(
      'Invalid FIREBASE_PROJECT_ID configuration for Identity Toolkit.',
      503,
      undefined,
      'INVALID_FIREBASE_PROJECT_ID'
    );
  }
  return clean;
}

function parseIdentityToolkitErrorMessage(rawBody: string): string {
  try {
    const parsed = JSON.parse(rawBody) as { error?: { message?: unknown } };
    return typeof parsed?.error?.message === 'string' ? parsed.error.message.trim() : '';
  } catch {
    return '';
  }
}

function classifyIdentityToolkitError(
  status: number,
  rawBody: string,
  operation: string
): WorkerHttpError {
  const apiMessage = parseIdentityToolkitErrorMessage(rawBody);
  const upper = apiMessage.toUpperCase();

  let code = 'FIREBASE_AUTH_ADMIN_FAILED';
  let httpStatus = 502;
  let message = 'Firebase Authentication admin request failed.';

  if (status === 401 || upper.includes('UNAUTHENTICATED')) {
    code = 'FIREBASE_AUTH_TOKEN_INVALID';
    httpStatus = 503;
    message = 'Firebase Authentication rejected the Worker OAuth token.';
  } else if (status === 403 || upper.includes('INSUFFICIENT_PERMISSION') || upper.includes('PERMISSION_DENIED')) {
    code = 'FIREBASE_AUTH_IAM_PERMISSION_DENIED';
    httpStatus = 503;
    message =
      'Worker service account lacks Firebase Authentication admin permissions. Grant roles/firebaseauth.admin on the service account.';
  } else if (status >= 500) {
    code = 'FIREBASE_AUTH_UPSTREAM_UNAVAILABLE';
    httpStatus = 503;
    message = 'Firebase Authentication service is temporarily unavailable.';
  }

  console.error(
    '[worker-auth-admin]',
    JSON.stringify({ operation, code, httpStatus: status, reason: upper.slice(0, 64) || 'UNKNOWN' })
  );

  return new WorkerHttpError(message, httpStatus, undefined, code);
}

export function createFirebaseAdminAuthClient(
  env: WorkerEnv,
  fetchFn: typeof fetch = fetch,
  requestOptions?: UpstreamRequestOptions
): FirebaseAdminAuthClient {
  const projectId = assertSafeProjectId(env.FIREBASE_PROJECT_ID);
  const pathPrefix = `/v1/projects/${projectId}/accounts:`;
  const timeoutMs = Math.max(50, requestOptions?.timeoutMs ?? DEFAULT_TIMEOUT_MS);

  async function callAccountsEndpoint(
    action: 'lookup' | 'update' | 'delete',
    body: Record<string, unknown>
  ): Promise<{ ok: boolean; status: number; text: string }> {
    const rawUrl = `${IDENTITY_TOOLKIT_ORIGIN}${pathPrefix}${action}`;
    const safeUrl = assertTrustedGoogleApiUrl(rawUrl, IDENTITY_TOOLKIT_ORIGIN, pathPrefix).toString();

    const execute = async (forceRefresh: boolean): Promise<Response> => {
      const token = await getGoogleAccessToken(
        env,
        fetchFn,
        forceRefresh,
        requestOptions,
        IDENTITY_TOOLKIT_SCOPE
      );
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), timeoutMs);
      try {
        return await fetchFn(safeUrl, {
          method: 'POST',
          redirect: 'manual',
          signal: controller.signal,
          headers: {
            Authorization: `Bearer ${token}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify(body),
        });
      } catch (err) {
        const isTimeout =
          Boolean(err) &&
          typeof err === 'object' &&
          ((err as { name?: unknown }).name === 'AbortError' ||
            (err as { name?: unknown }).name === 'TimeoutError');
        throw new WorkerHttpError(
          isTimeout
            ? 'Timed out while communicating with Firebase Authentication.'
            : 'Network error while communicating with Firebase Authentication.',
          503,
          undefined,
          isTimeout ? 'FIREBASE_AUTH_TIMEOUT' : 'FIREBASE_AUTH_NETWORK_ERROR'
        );
      } finally {
        clearTimeout(timer);
      }
    };

    let res = await execute(false);
    if (res.type === 'opaqueredirect' || (res.status >= 300 && res.status < 400)) {
      throw new WorkerHttpError(
        'Unexpected redirect from Firebase Authentication API.',
        503,
        undefined,
        'FIREBASE_AUTH_REDIRECT_BLOCKED'
      );
    }
    if (res.status === 401) {
      res = await execute(true);
      if (res.type === 'opaqueredirect' || (res.status >= 300 && res.status < 400)) {
        throw new WorkerHttpError(
          'Unexpected redirect from Firebase Authentication API.',
          503,
          undefined,
          'FIREBASE_AUTH_REDIRECT_BLOCKED'
        );
      }
    }

    const text = await res.text().catch(() => '');
    return { ok: res.ok, status: res.status, text };
  }

  return {
    async lookupUser(uid: string): Promise<AuthLookupResult> {
      const res = await callAccountsEndpoint('lookup', { localId: [uid] });
      if (!res.ok) {
        throw classifyIdentityToolkitError(res.status, res.text, 'lookupUser');
      }
      let parsed: { users?: Array<{ localId?: string; disabled?: boolean }> } = {};
      try {
        parsed = JSON.parse(res.text) as typeof parsed;
      } catch {
        throw new WorkerHttpError(
          'Received malformed response from Firebase Authentication lookup.',
          502,
          undefined,
          'FIREBASE_AUTH_MALFORMED_RESPONSE'
        );
      }
      const match = parsed.users?.find((u) => u.localId === uid);
      if (!match) {
        return { exists: false, disabled: false };
      }
      return { exists: true, disabled: match.disabled === true };
    },

    async setUserDisabled(uid: string, disabled: boolean): Promise<AuthSetDisabledResult> {
      const res = await callAccountsEndpoint('update', {
        localId: uid,
        disableUser: disabled,
      });
      if (!res.ok) {
        const msg = parseIdentityToolkitErrorMessage(res.text).toUpperCase();
        if (msg.includes('USER_NOT_FOUND')) {
          return { updated: false, notFound: true, disabled };
        }
        throw classifyIdentityToolkitError(res.status, res.text, 'setUserDisabled');
      }
      return { updated: true, notFound: false, disabled };
    },

    async deleteUser(uid: string): Promise<AuthDeleteResult> {
      const res = await callAccountsEndpoint('delete', { localId: uid });
      if (!res.ok) {
        const msg = parseIdentityToolkitErrorMessage(res.text).toUpperCase();
        if (msg.includes('USER_NOT_FOUND')) {
          return { deleted: true, alreadyMissing: true };
        }
        throw classifyIdentityToolkitError(res.status, res.text, 'deleteUser');
      }
      return { deleted: true, alreadyMissing: false };
    },
  };
}
