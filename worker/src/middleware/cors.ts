// ============================================================================
// STRICT ORIGIN-ALLOWLISTED CORS MIDDLEWARE
// ============================================================================

import type { WorkerEnv } from '../types';
import { WorkerHttpError } from '../utils/errors';

const DEFAULT_ALLOWED_ORIGINS = [
  'https://ima-msn-national.web.app',
  'https://ima-msn-national.firebaseapp.com',
  'http://localhost:3000',
  'http://127.0.0.1:3000',
];

export function parseAllowedOrigins(env: WorkerEnv): Set<string> {
  const raw = env.ALLOWED_ORIGINS?.trim();
  const list = raw
    ? raw
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean)
    : DEFAULT_ALLOWED_ORIGINS;
  const allowed = new Set<string>();
  for (const entry of list) {
    if (entry === '*') continue;
    try {
      const parsed = new URL(entry);
      if (parsed.username || parsed.password) continue;
      if (parsed.origin !== entry) continue;
      const isLocalHttp =
        parsed.protocol === 'http:' &&
        (parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1');
      if (parsed.protocol === 'https:' || isLocalHttp) {
        allowed.add(parsed.origin);
      }
    } catch {
      // Skip malformed origin entries
    }
  }
  return allowed;
}

export function resolveCorsHeaders(
  request: Request,
  env: WorkerEnv
): { headers: Record<string, string>; originAllowed: boolean } {
  const origin = request.headers.get('Origin');
  if (!origin) {
    return {
      headers: {
        Vary: 'Origin',
      },
      originAllowed: true,
    };
  }

  const allowed = parseAllowedOrigins(env);
  if (!allowed.has(origin)) {
    return {
      headers: {
        Vary: 'Origin',
      },
      originAllowed: false,
    };
  }

  return {
    headers: {
      'Access-Control-Allow-Origin': origin,
      'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
      'Access-Control-Allow-Headers': 'Authorization, Content-Type',
      'Access-Control-Max-Age': '86400',
      Vary: 'Origin',
    },
    originAllowed: true,
  };
}

export function assertAllowedOrigin(request: Request, env: WorkerEnv): Record<string, string> {
  const { headers, originAllowed } = resolveCorsHeaders(request, env);
  if (!originAllowed) {
    throw new WorkerHttpError('Origin is not permitted by CORS policy.', 403);
  }
  return headers;
}
