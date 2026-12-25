// ============================================================================
// ANTI-REVERSE-ENGINEERING HONEYPOTS & RECONNAISSANCE DETECTION
// Zero external dependencies, Cloudflare Workers Free Plan compatible.
//
// Security design rules:
// - Decoy endpoints NEVER connect to real data, secrets, or privileged ops.
// - Decoy responses match ordinary router errors so detection is not disclosed.
// - Synthetic canary IDs live strictly server-side (never fake secrets in UI).
// - Structured logs never include raw IPs, tokens, passwords, PII, or answers.
// - Weak or isolated signals never trigger automatic account bans.
// - Per-isolate memory is strictly bounded; Firestore audit writes are capped.
// ============================================================================

import type { AuditLogRecord } from '../../../shared/types';
import type { FirestoreStore } from '../types';

export type ReconEventType =
  | 'DECOY_ENDPOINT_HIT'
  | 'CANARY_ACCESS_ATTEMPT'
  | 'ENDPOINT_ENUMERATION_DETECTED'
  | 'SCRAPING_PATTERN_DETECTED'
  | 'RECON_CORRELATION_ALERT';

export interface DecoyEndpointDef {
  id: string;
  path: string;
  /** Generic response status mimicking ordinary router behavior. */
  responseStatus: 401 | 404;
  responseMessage: string;
}

const GENERIC_404 = 'Requested API route was not found.';
const GENERIC_401 = 'Authentication required. Provide a valid Bearer ID token.';

/**
 * Monitored decoy endpoints resembling sensitive internal, admin, and export APIs.
 * None of these touch Firestore business collections or privileged handlers.
 */
export const DECOY_ENDPOINTS: ReadonlyArray<DecoyEndpointDef> = Object.freeze([
  { id: 'decoy_admin_export_all', path: '/api/admin/export-all', responseStatus: 401, responseMessage: GENERIC_401 },
  { id: 'decoy_admin_dump_users', path: '/api/admin/dump-users', responseStatus: 401, responseMessage: GENERIC_401 },
  { id: 'decoy_admin_keys', path: '/api/admin/keys', responseStatus: 401, responseMessage: GENERIC_401 },
  { id: 'decoy_admin_rotate_keys', path: '/api/admin/rotate-keys', responseStatus: 401, responseMessage: GENERIC_401 },
  { id: 'decoy_admin_config', path: '/api/admin/config', responseStatus: 401, responseMessage: GENERIC_401 },
  { id: 'decoy_v1_admin_users_export', path: '/api/v1/admin/users/export', responseStatus: 404, responseMessage: GENERIC_404 },
  { id: 'decoy_internal_config', path: '/api/internal/config', responseStatus: 404, responseMessage: GENERIC_404 },
  { id: 'decoy_internal_secrets', path: '/api/internal/secrets', responseStatus: 404, responseMessage: GENERIC_404 },
  { id: 'decoy_internal_debug', path: '/api/internal/debug', responseStatus: 404, responseMessage: GENERIC_404 },
  { id: 'decoy_qbank_export', path: '/api/question-bank/export', responseStatus: 404, responseMessage: GENERIC_404 },
  { id: 'decoy_qbank_dump', path: '/api/question-bank/dump', responseStatus: 404, responseMessage: GENERIC_404 },
  { id: 'decoy_questions_export_all', path: '/api/questions/export-all', responseStatus: 404, responseMessage: GENERIC_404 },
  { id: 'decoy_answer_keys', path: '/api/answer-keys', responseStatus: 404, responseMessage: GENERIC_404 },
  { id: 'decoy_answer_keys_export', path: '/api/answer-keys/export', responseStatus: 404, responseMessage: GENERIC_404 },
  { id: 'decoy_export_participants', path: '/api/export/participants', responseStatus: 404, responseMessage: GENERIC_404 },
  { id: 'decoy_backup_firestore', path: '/api/backup/firestore', responseStatus: 404, responseMessage: GENERIC_404 },
  { id: 'decoy_debug_env', path: '/api/debug/env', responseStatus: 404, responseMessage: GENERIC_404 },
  { id: 'decoy_debug_tokens', path: '/api/debug/tokens', responseStatus: 404, responseMessage: GENERIC_404 },
  { id: 'decoy_dotenv', path: '/.env', responseStatus: 404, responseMessage: GENERIC_404 },
  { id: 'decoy_dotenv_prod', path: '/.env.production', responseStatus: 404, responseMessage: GENERIC_404 },
  { id: 'decoy_wp_admin', path: '/wp-admin', responseStatus: 404, responseMessage: GENERIC_404 },
  { id: 'decoy_phpinfo', path: '/phpinfo.php', responseStatus: 404, responseMessage: GENERIC_404 },
]);

const DECOY_MAP = new Map<string, DecoyEndpointDef>(
  DECOY_ENDPOINTS.map((d) => [d.path.toLowerCase(), d])
);

/**
 * Server-side synthetic canary identifiers.
 * These are NOT credentials or keys, and never exist as real Firestore records.
 */
export const SYNTHETIC_CANARY_IDS = new Set<string>([
  'quiz_canary_nc_0000',
  'qbank_canary_0000',
  'reg_canary_0000',
  'user_canary_0000',
]);

export const RECON_LIMITS = Object.freeze({
  windowMs: 10 * 60 * 1000, // 10 minutes
  maxTrackedClients: 1_000,
  maxTrackedItemsPerClient: 64,
  decoyCorrelationThreshold: 2,
  enumerationDistinct404Threshold: 8,
  scrapingDistinctResourceThreshold: 20,
  softThrottleThreshold: 25,
  auditCooldownMs: 10 * 60 * 1000,
  retryAfterSeconds: 60,
});

interface ClientReconBucket {
  windowStartMs: number;
  unknownPaths: Set<string>;
  decoyHits: number;
  canaryHits: number;
  suspiciousTotal: number;
  resourceIds: Set<string>;
  lastSeenMs: number;
  lastAuditByType: Map<ReconEventType, number>;
}

const buckets = new Map<string, ClientReconBucket>();

export interface ReconLogEntry {
  eventType: ReconEventType;
  timestamp: number;
  endpointId: string;
  method: string;
  clientKeyHash: string;
  actorUid?: string;
  countInWindow: number;
  distinctPaths: number;
  distinctResources: number;
  severity: 'low' | 'medium' | 'high';
  alertThresholdReached: boolean;
  userAgentCategory: 'browser' | 'script' | 'bot' | 'unknown';
}

export interface ReconDecision {
  throttled: boolean;
  alerted: boolean;
  eventType?: ReconEventType;
  logEntry?: ReconLogEntry;
}

export function resetReconGuardForTests(): void {
  buckets.clear();
}

export function normalizeReconPath(rawPath: string): string {
  const lower = rawPath.toLowerCase();
  return lower.length > 1 && lower.endsWith('/') ? lower.slice(0, -1) : lower;
}

export function matchDecoyEndpoint(pathname: string): DecoyEndpointDef | null {
  return DECOY_MAP.get(normalizeReconPath(pathname)) ?? null;
}

export function isSyntheticCanaryId(value: string | undefined | null): boolean {
  if (!value || typeof value !== 'string') return false;
  return SYNTHETIC_CANARY_IDS.has(value.trim().toLowerCase());
}

export function classifyUserAgent(ua: string | null): 'browser' | 'script' | 'bot' | 'unknown' {
  if (!ua || !ua.trim()) return 'unknown';
  const lower = ua.toLowerCase();
  if (/sqlmap|nikto|nmap|gobuster|ffuf|dirbuster|nuclei|masscan|burp|zaproxy|acunetix/.test(lower)) {
    return 'bot';
  }
  if (/curl\/|python-requests|go-http-client|wget\/|httpclient|node-fetch|undici|axios\/|postman|insomnia/.test(lower)) {
    return 'script';
  }
  if (/mozilla\/|chrome\/|safari\/|firefox\/|edg\//.test(lower)) {
    return 'browser';
  }
  return 'unknown';
}

/**
 * Produces a short, non-reversible hash prefix for correlation without logging raw IPs.
 */
export async function hashClientKey(
  request: Request,
  actorUid?: string,
  allowLocalForwardedIp = false
): Promise<string> {
  const ip =
    request.headers.get('CF-Connecting-IP')?.trim() ||
    (allowLocalForwardedIp
      ? request.headers.get('X-Forwarded-For')?.split(',')[0]?.trim() || ''
      : '');
  const seed = actorUid ? `uid:${actorUid}` : ip ? `ip:${ip}` : 'ip:unknown';
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(seed));
  const bytes = new Uint8Array(digest);
  let hex = '';
  for (let i = 0; i < 6; i += 1) {
    hex += bytes[i].toString(16).padStart(2, '0');
  }
  return hex;
}

function sanitizeEndpointId(value: string): string {
  const cleaned = value
    .replace(/[^a-zA-Z0-9_/-]/g, '_')
    .replace(/\/+/g, '/')
    .slice(0, 80);
  return cleaned || 'unknown';
}

function getOrCreateBucket(clientKeyHash: string, now: number): ClientReconBucket {
  let bucket = buckets.get(clientKeyHash);
  if (bucket && now - bucket.windowStartMs > RECON_LIMITS.windowMs) {
    bucket = undefined;
    buckets.delete(clientKeyHash);
  }
  if (!bucket) {
    if (buckets.size >= RECON_LIMITS.maxTrackedClients) {
      let oldestKey: string | null = null;
      let oldestSeen = Number.POSITIVE_INFINITY;
      for (const [k, b] of buckets.entries()) {
        if (b.lastSeenMs < oldestSeen) {
          oldestSeen = b.lastSeenMs;
          oldestKey = k;
        }
      }
      if (oldestKey) buckets.delete(oldestKey);
    }
    bucket = {
      windowStartMs: now,
      unknownPaths: new Set<string>(),
      decoyHits: 0,
      canaryHits: 0,
      suspiciousTotal: 0,
      resourceIds: new Set<string>(),
      lastSeenMs: now,
      lastAuditByType: new Map<ReconEventType, number>(),
    };
    buckets.set(clientKeyHash, bucket);
  }
  bucket.lastSeenMs = now;
  return bucket;
}

function addBounded(set: Set<string>, item: string): void {
  if (set.has(item)) return;
  if (set.size >= RECON_LIMITS.maxTrackedItemsPerClient) {
    const first = set.values().next().value;
    if (typeof first === 'string') set.delete(first);
  }
  set.add(item);
}

function emitStructuredReconLog(entry: ReconLogEntry): void {
  // Strictly sanitized metadata only: never raw IP, tokens, PII, bodies, or quiz answers.
  console.warn('[security-recon]', JSON.stringify(entry));
}

async function maybeWriteBoundedAuditLog(
  store: FirestoreStore | undefined,
  bucket: ClientReconBucket,
  entry: ReconLogEntry
): Promise<void> {
  if (!store || !entry.alertThresholdReached) return;
  const lastWrite = bucket.lastAuditByType.get(entry.eventType) ?? 0;
  if (entry.timestamp - lastWrite < RECON_LIMITS.auditCooldownMs) return;
  bucket.lastAuditByType.set(entry.eventType, entry.timestamp);

  const action: AuditLogRecord['action'] =
    entry.eventType === 'DECOY_ENDPOINT_HIT'
      ? 'RECON_DECOY_HIT'
      : entry.eventType === 'CANARY_ACCESS_ATTEMPT'
        ? 'RECON_CANARY_HIT'
        : 'RECON_ENUMERATION_ALERT';

  const safeTargetId = `recon_${entry.clientKeyHash}`.replace(/[^a-zA-Z0-9_-]/g, '_');
  const logId = `recon_${entry.timestamp}_${entry.clientKeyHash}_${Math.random().toString(36).slice(2, 8)}`;

  const record: AuditLogRecord = {
    id: logId,
    actorId: entry.actorUid ?? 'ANONYMOUS',
    actorName: entry.actorUid ? 'Authenticated User' : 'Unauthenticated Client',
    actorRole: entry.actorUid ? 'SYSTEM' : 'ANONYMOUS',
    action,
    targetType: 'SYSTEM',
    targetId: safeTargetId,
    summary: `Reconnaissance signal detected (${entry.eventType}) at ${entry.endpointId}`,
    metadata: {
      eventType: entry.eventType,
      endpointId: entry.endpointId,
      method: entry.method,
      clientKeyHash: entry.clientKeyHash,
      countInWindow: entry.countInWindow,
      distinctPaths: entry.distinctPaths,
      distinctResources: entry.distinctResources,
      severity: entry.severity,
      uaCategory: entry.userAgentCategory,
    },
    timestamp: entry.timestamp,
  };

  try {
    await store.setDoc(`audit_logs/${logId}`, record as unknown as Record<string, unknown>);
  } catch {
    // Non-fatal: structured Worker logs already captured the signal.
  }
}

export async function recordDecoyHit(params: {
  request: Request;
  decoy: DecoyEndpointDef;
  now: number;
  store?: FirestoreStore;
  actorUid?: string;
  allowLocalForwardedIp?: boolean;
}): Promise<ReconDecision> {
  const clientKeyHash = await hashClientKey(
    params.request,
    params.actorUid,
    params.allowLocalForwardedIp
  );
  const bucket = getOrCreateBucket(clientKeyHash, params.now);
  bucket.decoyHits += 1;
  bucket.suspiciousTotal += 1;

  const isCorrelated = bucket.decoyHits >= RECON_LIMITS.decoyCorrelationThreshold || bucket.canaryHits > 0;
  const eventType: ReconEventType = isCorrelated ? 'RECON_CORRELATION_ALERT' : 'DECOY_ENDPOINT_HIT';
  const entry: ReconLogEntry = {
    eventType,
    timestamp: params.now,
    endpointId: params.decoy.id,
    method: params.request.method.toUpperCase(),
    clientKeyHash,
    ...(params.actorUid ? { actorUid: params.actorUid } : {}),
    countInWindow: bucket.decoyHits,
    distinctPaths: bucket.unknownPaths.size,
    distinctResources: bucket.resourceIds.size,
    severity: isCorrelated ? 'high' : 'medium',
    alertThresholdReached: true,
    userAgentCategory: classifyUserAgent(params.request.headers.get('User-Agent')),
  };

  emitStructuredReconLog(entry);
  await maybeWriteBoundedAuditLog(params.store, bucket, entry);

  return {
    throttled: bucket.suspiciousTotal >= RECON_LIMITS.softThrottleThreshold,
    alerted: true,
    eventType,
    logEntry: entry,
  };
}

export async function recordCanaryHit(params: {
  request: Request;
  endpointId: string;
  now: number;
  store?: FirestoreStore;
  actorUid?: string;
  allowLocalForwardedIp?: boolean;
}): Promise<ReconDecision> {
  const clientKeyHash = await hashClientKey(
    params.request,
    params.actorUid,
    params.allowLocalForwardedIp
  );
  const bucket = getOrCreateBucket(clientKeyHash, params.now);
  bucket.canaryHits += 1;
  bucket.suspiciousTotal += 1;

  const isCorrelated = bucket.canaryHits >= 2 || bucket.decoyHits > 0;
  const eventType: ReconEventType = isCorrelated ? 'RECON_CORRELATION_ALERT' : 'CANARY_ACCESS_ATTEMPT';
  const entry: ReconLogEntry = {
    eventType,
    timestamp: params.now,
    endpointId: sanitizeEndpointId(params.endpointId),
    method: params.request.method.toUpperCase(),
    clientKeyHash,
    ...(params.actorUid ? { actorUid: params.actorUid } : {}),
    countInWindow: bucket.canaryHits,
    distinctPaths: bucket.unknownPaths.size,
    distinctResources: bucket.resourceIds.size,
    severity: 'high',
    alertThresholdReached: true,
    userAgentCategory: classifyUserAgent(params.request.headers.get('User-Agent')),
  };

  emitStructuredReconLog(entry);
  await maybeWriteBoundedAuditLog(params.store, bucket, entry);

  return {
    throttled: bucket.suspiciousTotal >= RECON_LIMITS.softThrottleThreshold,
    alerted: true,
    eventType,
    logEntry: entry,
  };
}

export async function recordUnknownRouteProbe(params: {
  request: Request;
  pathname: string;
  now: number;
  store?: FirestoreStore;
  allowLocalForwardedIp?: boolean;
}): Promise<ReconDecision> {
  const clientKeyHash = await hashClientKey(
    params.request,
    undefined,
    params.allowLocalForwardedIp
  );
  const bucket = getOrCreateBucket(clientKeyHash, params.now);
  // Normalize dynamic trailing segments so we don't store arbitrary user strings or PII.
  const normalized = sanitizeEndpointId(normalizeReconPath(params.pathname));
  addBounded(bucket.unknownPaths, normalized);
  bucket.suspiciousTotal += 1;

  const alerted = bucket.unknownPaths.size >= RECON_LIMITS.enumerationDistinct404Threshold;
  const throttled = bucket.suspiciousTotal >= RECON_LIMITS.softThrottleThreshold;
  if (!alerted && !throttled) {
    return { throttled: false, alerted: false };
  }

  const eventType: ReconEventType =
    bucket.decoyHits > 0 || bucket.canaryHits > 0
      ? 'RECON_CORRELATION_ALERT'
      : 'ENDPOINT_ENUMERATION_DETECTED';

  const entry: ReconLogEntry = {
    eventType,
    timestamp: params.now,
    endpointId: 'unknown_route_probe',
    method: params.request.method.toUpperCase(),
    clientKeyHash,
    countInWindow: bucket.suspiciousTotal,
    distinctPaths: bucket.unknownPaths.size,
    distinctResources: bucket.resourceIds.size,
    severity: eventType === 'RECON_CORRELATION_ALERT' ? 'high' : 'medium',
    alertThresholdReached: alerted,
    userAgentCategory: classifyUserAgent(params.request.headers.get('User-Agent')),
  };

  emitStructuredReconLog(entry);
  await maybeWriteBoundedAuditLog(params.store, bucket, entry);

  return { throttled, alerted, eventType, logEntry: entry };
}

export async function recordResourceAccess(params: {
  request: Request;
  endpointId: string;
  resourceId: string;
  actorUid: string;
  now: number;
  store?: FirestoreStore;
  allowLocalForwardedIp?: boolean;
}): Promise<ReconDecision> {
  const clientKeyHash = await hashClientKey(
    params.request,
    params.actorUid,
    params.allowLocalForwardedIp
  );
  const bucket = getOrCreateBucket(clientKeyHash, params.now);
  addBounded(bucket.resourceIds, sanitizeEndpointId(params.resourceId));

  const alerted = bucket.resourceIds.size >= RECON_LIMITS.scrapingDistinctResourceThreshold;
  if (!alerted) {
    return { throttled: false, alerted: false };
  }

  const entry: ReconLogEntry = {
    eventType: 'SCRAPING_PATTERN_DETECTED',
    timestamp: params.now,
    endpointId: sanitizeEndpointId(params.endpointId),
    method: params.request.method.toUpperCase(),
    clientKeyHash,
    actorUid: params.actorUid,
    countInWindow: bucket.resourceIds.size,
    distinctPaths: bucket.unknownPaths.size,
    distinctResources: bucket.resourceIds.size,
    severity: 'medium',
    alertThresholdReached: true,
    userAgentCategory: classifyUserAgent(params.request.headers.get('User-Agent')),
  };

  emitStructuredReconLog(entry);
  await maybeWriteBoundedAuditLog(params.store, bucket, entry);

  return {
    throttled: false, // Log & alert only; never auto-ban legitimate heavy admins.
    alerted: true,
    eventType: 'SCRAPING_PATTERN_DETECTED',
    logEntry: entry,
  };
}
