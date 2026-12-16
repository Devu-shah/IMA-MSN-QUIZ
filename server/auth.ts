import crypto from 'crypto';
import type { Request, Response, NextFunction } from 'express';
import type { PublicUser, UserRecord, UserRole } from '../shared/types';
import type { PlatformRepository } from './db/repository';

// Server-side session signing secret (reads process.env with ephemeral fallback)
const SESSION_SECRET =
  process.env.SESSION_SECRET && process.env.SESSION_SECRET.trim().length >= 16
    ? process.env.SESSION_SECRET.trim()
    : crypto.randomBytes(32).toString('hex');

const TOKEN_TTL_MS = 1000 * 60 * 60 * 12; // 12 hours

export interface SessionTokenPayload {
  sub: string;
  role: UserRole;
  email: string;
  iat: number;
  exp: number;
}

export interface AuthenticatedRequest extends Request {
  user?: PublicUser;
}

export function toPublicUser(user: UserRecord): PublicUser {
  const { passwordHash: _h, passwordSalt: _s, ...pub } = user;
  return pub;
}

export function hashPassword(password: string): { hash: string; salt: string } {
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = crypto.scryptSync(password, salt, 64).toString('hex');
  return { hash, salt };
}

export function verifyPassword(password: string, salt: string, expectedHash: string): boolean {
  const derived = crypto.scryptSync(password, salt, 64);
  const expectedBuf = Buffer.from(expectedHash, 'hex');
  if (derived.length !== expectedBuf.length) {
    return false;
  }
  return crypto.timingSafeEqual(derived, expectedBuf);
}

function base64UrlEncode(input: string): string {
  return Buffer.from(input, 'utf8')
    .toString('base64')
    .replace(/=/g, '')
    .replace(/\+/g, '-')
    .replace(/\//g, '_');
}

function base64UrlDecode(input: string): string {
  const padded = input.replace(/-/g, '+').replace(/_/g, '/');
  const padLen = (4 - (padded.length % 4)) % 4;
  return Buffer.from(padded + '='.repeat(padLen), 'base64').toString('utf8');
}

export function signSessionToken(user: Pick<UserRecord, 'id' | 'role' | 'email'>): string {
  const now = Date.now();
  const payload: SessionTokenPayload = {
    sub: user.id,
    role: user.role,
    email: user.email,
    iat: now,
    exp: now + TOKEN_TTL_MS,
  };
  const headerB64 = base64UrlEncode(JSON.stringify({ alg: 'HS256', typ: 'JWT' }));
  const payloadB64 = base64UrlEncode(JSON.stringify(payload));
  const data = `${headerB64}.${payloadB64}`;
  const sig = crypto
    .createHmac('sha256', SESSION_SECRET)
    .update(data)
    .digest('base64')
    .replace(/=/g, '')
    .replace(/\+/g, '-')
    .replace(/\//g, '_');
  return `${data}.${sig}`;
}

export function verifySessionToken(token: string): SessionTokenPayload | null {
  const parts = token.split('.');
  if (parts.length !== 3) return null;
  const [headerB64, payloadB64, sigB64] = parts;
  const data = `${headerB64}.${payloadB64}`;
  const expectedSig = crypto
    .createHmac('sha256', SESSION_SECRET)
    .update(data)
    .digest('base64')
    .replace(/=/g, '')
    .replace(/\+/g, '-')
    .replace(/\//g, '_');

  const sigBuf = Buffer.from(sigB64);
  const expBuf = Buffer.from(expectedSig);
  if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
    return null;
  }

  try {
    const payload = JSON.parse(base64UrlDecode(payloadB64)) as SessionTokenPayload;
    if (!payload.sub || !payload.role || typeof payload.exp !== 'number') {
      return null;
    }
    if (Date.now() > payload.exp) {
      return null;
    }
    return payload;
  } catch {
    return null;
  }
}

export function createAuthMiddleware(repo: PlatformRepository) {
  const extractUserRecord = async (req: AuthenticatedRequest): Promise<UserRecord | null> => {
    const authHeader = req.headers.authorization;
    if (!authHeader || !authHeader.startsWith('Bearer ')) {
      return null;
    }
    const token = authHeader.slice('Bearer '.length).trim();
    if (!token) return null;

    const payload = verifySessionToken(token);
    if (!payload) return null;

    return await repo.getUserById(payload.sub);
  };

  const optionalAuth = async (req: AuthenticatedRequest, _res: Response, next: NextFunction) => {
    try {
      const user = await extractUserRecord(req);
      if (user && user.isActive && !user.isBanned) {
        req.user = toPublicUser(user);
      }
      next();
    } catch {
      next();
    }
  };

  const requireAuth = async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const user = await extractUserRecord(req);
      if (!user) {
        res.status(401).json({ error: 'Authentication required. Please sign in.' });
        return;
      }
      if (user.isBanned) {
        res.status(403).json({
          error: user.banReason
            ? `Your account has been banned from accessing this portal. Reason: ${user.banReason}`
            : 'Your account has been banned from accessing this portal by an Administrator.',
        });
        return;
      }
      if (!user.isActive) {
        res.status(403).json({ error: 'Your account has been deactivated by an Administrator.' });
        return;
      }
      req.user = toPublicUser(user);
      next();
    } catch {
      res.status(401).json({ error: 'Invalid authentication session.' });
    }
  };

  const requireRole = (...roles: UserRole[]) => {
    return (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
      if (!req.user) {
        res.status(401).json({ error: 'Authentication required.' });
        return;
      }
      if (!roles.includes(req.user.role)) {
        res.status(403).json({
          error: `Access denied. Required role: ${roles.join(' or ')}.`,
        });
        return;
      }
      next();
    };
  };

  return { optionalAuth, requireAuth, requireRole };
}
