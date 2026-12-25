// ============================================================================
// MOBILE PII GATEWAY HANDLERS (CLOUDFLARE WORKER ONLY)
// Centralized authenticated endpoints for AES-256-GCM encryption, decryption,
// masked display, HMAC-SHA256 exact lookup, batch CSV decrypt, and resumable
// zero-data-loss migration. Strictly fail-closed with audit trail logging.
// NEVER logs plaintext numbers, ciphertext, IVs, HMAC digests, or key material.
// ============================================================================

import {
  PHONE_INDEX_COLLECTION,
  extractMobileLast4,
  formatMaskedMobile,
  isEncryptedMobilePayload,
  maskDigitsLast4,
  normalizeMobileToE164,
  type MaskedMobileSummary,
  type PhoneIndexRecord,
} from '../../../shared/mobilePii';
import type {
  ParticipantProfile,
  RegistrationRecord,
  UserRecord,
} from '../../../shared/types';
import {
  buildEncryptedMobileFields,
  computeMobileLookupHmac,
  decryptMobileNumber,
  encryptMobileNumber,
  getActiveEncryptionKeyVersion,
  getActiveLookupKeyVersion,
  listConfiguredLookupKeyVersions,
} from '../crypto/mobileCrypto';
import type { AuthenticatedActor, FirestoreStore, WorkerEnv } from '../types';
import { WorkerHttpError } from '../utils/errors';
import {
  assertValidDocId,
  buildAuditLogOp,
  stripUndefined,
} from '../utils/helpers';

// ----------------------------------------------------------------------------
// Bounded per-isolate rate limiting (protects reveal, lookup, batch-decrypt)
// ----------------------------------------------------------------------------

const RATE_WINDOW_MS = 10 * 60 * 1000; // 10 minutes
const MAX_BUCKETS = 1000;
const RATE_LIMITS = {
  reveal: 30,
  lookup: 20,
  batchDecrypt: 10,
} as const;

const rateBuckets = new Map<string, number[]>();

export function resetPiiRateLimitBuckets(): void {
  rateBuckets.clear();
}

function checkRateLimit(
  kind: keyof typeof RATE_LIMITS,
  actorId: string,
  now: number
): void {
  const key = `${kind}:${actorId}`;
  const maxAllowed = RATE_LIMITS[kind];
  const cutoff = now - RATE_WINDOW_MS;
  const existing = rateBuckets.get(key) ?? [];
  const recent = existing.filter((ts) => ts > cutoff);
  if (recent.length >= maxAllowed) {
    throw new WorkerHttpError(
      'Too many sensitive mobile access requests. Please wait a few minutes and try again.',
      429,
      undefined,
      'PII_RATE_LIMITED'
    );
  }
  recent.push(now);
  if (!rateBuckets.has(key) && rateBuckets.size >= MAX_BUCKETS) {
    const oldest = rateBuckets.keys().next().value;
    if (oldest !== undefined) {
      rateBuckets.delete(oldest);
    }
  }
  rateBuckets.set(key, recent);
}

// ----------------------------------------------------------------------------
// RBAC & State-Level Admin Scope Enforcement
// ----------------------------------------------------------------------------

async function logAccessDenied(
  store: FirestoreStore,
  actor: AuthenticatedActor,
  targetId: string,
  reason: string,
  now: number
): Promise<void> {
  const op = buildAuditLogOp({
    actorId: actor.uid,
    actorName: actor.user.fullName || actor.email,
    actorRole: actor.role,
    action: 'MOBILE_ACCESS_DENIED',
    targetType: 'USER',
    targetId,
    summary: `Denied mobile PII access (${reason}).`,
    metadata: { reason },
    now,
  });
  await store.setDoc(op.path, op.type === 'set' ? op.data : {}).catch(() => {});
}

function normalizeScope(state: unknown): string {
  return typeof state === 'string' ? state.trim().toLowerCase() : '';
}

function isWithinAdminStateScope(
  actor: AuthenticatedActor,
  targetState: string | undefined
): boolean {
  if (actor.role !== 'ADMIN') return false;
  if (actor.isSuperAdmin) return true;
  const adminScope = normalizeScope(actor.user.adminStateScope);
  if (!adminScope) return true; // Global admin when adminStateScope is unset
  return adminScope === normalizeScope(targetState);
}

async function assertAdminCanAccessState(
  store: FirestoreStore,
  actor: AuthenticatedActor,
  targetState: string | undefined,
  targetId: string,
  now: number
): Promise<void> {
  if (actor.role !== 'ADMIN') {
    await logAccessDenied(store, actor, targetId, 'NON_ADMIN_ROLE', now);
    throw new WorkerHttpError(
      'Administrator privileges are required to access participant mobile numbers.',
      403,
      undefined,
      'PII_FORBIDDEN'
    );
  }
  if (!isWithinAdminStateScope(actor, targetState)) {
    await logAccessDenied(store, actor, targetId, 'STATE_SCOPE_MISMATCH', now);
    throw new WorkerHttpError(
      'You are not authorized to access participant mobile numbers outside your assigned state.',
      403,
      undefined,
      'PII_STATE_SCOPE_FORBIDDEN'
    );
  }
}

function assertSuperAdmin(actor: AuthenticatedActor): boolean {
  return actor.role === 'ADMIN' && actor.isSuperAdmin === true;
}

function removePlaintextMobileFields<T extends Record<string, unknown>>(doc: T): T {
  const clone: Record<string, unknown> = { ...doc };
  delete clone.mobileNumber;
  delete clone.mobile;
  return clone as T;
}

function buildMaskedSummaryFromProfile(
  profile: Partial<ParticipantProfile> | null | undefined
): MaskedMobileSummary {
  if (!profile) {
    return {
      hasMobile: false,
      mobileLast4: null,
      maskedMobile: 'Not provided',
      isEncrypted: false,
    };
  }
  const encrypted = isEncryptedMobilePayload(profile.mobileEncrypted);
  const last4 =
    typeof profile.mobileLast4 === 'string' && /^\d{4}$/.test(profile.mobileLast4.trim())
      ? profile.mobileLast4.trim()
      : typeof profile.mobileNumber === 'string' && profile.mobileNumber.trim()
        ? (() => {
            const digits = profile.mobileNumber.replace(/\D/g, '');
            return digits.length >= 4 && !/^0+$/.test(digits) ? digits.slice(-4) : null;
          })()
        : null;

  return {
    hasMobile: encrypted || Boolean(last4),
    mobileLast4: last4,
    maskedMobile: last4 ? maskDigitsLast4(last4) : formatMaskedMobile(profile),
    isEncrypted: encrypted,
    ...(encrypted && profile.mobileEncrypted
      ? { keyVersion: profile.mobileEncrypted.keyVersion }
      : {}),
  };
}

function normalizeReason(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  return raw.trim().slice(0, 120);
}

// ----------------------------------------------------------------------------
// POST /api/pii/mobile/encrypt & POST /api/pii/mobile/update
// Encrypts & stores authoritative mobile number on participants/{uid},
// atomically enforces uniqueness via phone_index/{hmacDigest}, removes legacy
// plaintext fields from participants & users, and logs MOBILE_NUMBER_CHANGED.
// ----------------------------------------------------------------------------

export async function handleEncryptOrUpdateMobile(params: {
  store: FirestoreStore;
  env: WorkerEnv;
  actor: AuthenticatedActor;
  body: Record<string, unknown>;
  now: number;
}): Promise<{
  userId: string;
  hasMobile: true;
  mobileLast4: string;
  maskedMobile: string;
  isEncrypted: true;
  keyVersion: number;
  lookupVersion: number;
}> {
  const { store, env, actor, body, now } = params;
  const requestedUserId =
    typeof body.userId === 'string' && body.userId.trim() ? body.userId.trim() : actor.uid;
  assertValidDocId(requestedUserId, 'User ID');

  const isSelf = requestedUserId === actor.uid;
  if (!isSelf) {
    if (actor.role !== 'ADMIN') {
      await logAccessDenied(store, actor, requestedUserId, 'CROSS_USER_WRITE', now);
      throw new WorkerHttpError(
        'You can only update your own mobile number.',
        403,
        undefined,
        'PII_FORBIDDEN'
      );
    }
  }

  const rawMobile = body.mobileNumber;
  if (typeof rawMobile !== 'string' || !rawMobile.trim()) {
    throw new WorkerHttpError('Mobile number is required.', 400, undefined, 'INVALID_MOBILE_NUMBER');
  }

  // Encrypt + compute HMAC strictly server-side; fails closed if keys missing/invalid/reused
  const encryptedFields = await buildEncryptedMobileFields(rawMobile, env);
  const newDigest = encryptedFields.mobileLookupHmac;
  const indexPath = `${PHONE_INDEX_COLLECTION}/${newDigest}`;
  const participantPath = `participants/${requestedUserId}`;
  const userPath = `users/${requestedUserId}`;
  const reason = normalizeReason(body.reason) || (isSelf ? 'self_update' : 'admin_update');

  // If admin is updating someone else, verify state scope before mutating
  if (!isSelf) {
    const existingForScope = await store.getDoc<ParticipantProfile>(participantPath);
    const targetState =
      existingForScope?.data.state ??
      (typeof body.state === 'string' ? body.state.trim() : undefined);
    await assertAdminCanAccessState(store, actor, targetState, requestedUserId, now);
  }

  await store.runTransaction(async (tx) => {
    const [existingProfileSnap, existingUserSnap, existingIndexSnap] = await Promise.all([
      tx.getDoc<ParticipantProfile>(participantPath),
      tx.getDoc<UserRecord>(userPath),
      tx.getDoc<PhoneIndexRecord>(indexPath),
    ]);

    const existingProfile = existingProfileSnap?.data;
    const existingUser = existingUserSnap?.data;

    // Atomic duplicate check — generic 409 message never reveals account owner
    if (existingIndexSnap && existingIndexSnap.data.userId !== requestedUserId) {
      throw new WorkerHttpError(
        'This mobile number is already registered with another account.',
        409,
        undefined,
        'MOBILE_ALREADY_IN_USE'
      );
    }

    // Re-check older HMAC key versions when checking duplicate ownership
    const configuredVersions = listConfiguredLookupKeyVersions(env);
    for (const ver of configuredVersions) {
      if (ver === encryptedFields.mobileLookupVersion) continue;
      const alt = await computeMobileLookupHmac(encryptedFields.e164, env, ver);
      const altSnap = await tx.getDoc<PhoneIndexRecord>(`${PHONE_INDEX_COLLECTION}/${alt.digest}`);
      if (altSnap && altSnap.data.userId !== requestedUserId) {
        throw new WorkerHttpError(
          'This mobile number is already registered with another account.',
          409,
          undefined,
          'MOBILE_ALREADY_IN_USE'
        );
      }
      if (altSnap && altSnap.data.userId === requestedUserId && alt.digest !== newDigest) {
        tx.delete(`${PHONE_INDEX_COLLECTION}/${alt.digest}`);
      }
    }

    // Delete old phone_index entry if the user changed their mobile number
    const oldDigest = existingProfile?.mobileLookupHmac;
    if (oldDigest && oldDigest !== newDigest) {
      const oldIndexPath = `${PHONE_INDEX_COLLECTION}/${oldDigest}`;
      const oldIndexSnap = await tx.getDoc<PhoneIndexRecord>(oldIndexPath);
      if (oldIndexSnap && oldIndexSnap.data.userId === requestedUserId) {
        tx.delete(oldIndexPath);
      }
    }

    // Claim or refresh phone_index/{newDigest} atomically
    const indexRecord: PhoneIndexRecord = {
      digest: newDigest,
      userId: requestedUserId,
      lookupVersion: encryptedFields.mobileLookupVersion,
      createdAt: existingIndexSnap?.data.createdAt ?? now,
      updatedAt: now,
    };
    tx.set(
      indexPath,
      stripUndefined(indexRecord) as unknown as Record<string, unknown>,
      existingIndexSnap ? { updateTime: existingIndexSnap.updateTime } : { exists: false }
    );

    // Build updated participants/{uid} with encrypted fields and ZERO plaintext mobile
    const baseProfile = existingProfile
      ? removePlaintextMobileFields(existingProfile as unknown as Record<string, unknown>)
      : {
          id: requestedUserId,
          uid: requestedUserId,
          participantId:
            existingUser?.participantId ??
            (typeof body.participantId === 'string' ? body.participantId.trim() : `IMAMSN-${now}`),
          fullName:
            existingUser?.fullName ??
            (typeof body.fullName === 'string' ? body.fullName.trim() : ''),
          email:
            existingUser?.email ??
            (typeof body.email === 'string' ? body.email.trim().toLowerCase() : ''),
          college:
            existingUser?.college ??
            (typeof body.college === 'string' ? body.college.trim() : ''),
          batchYear:
            existingUser?.batchYear ??
            (typeof body.batchYear === 'string' ? body.batchYear.trim() : ''),
          state: typeof body.state === 'string' ? body.state.trim() : '',
          phoneVerified: false,
          createdAt: now,
        };

    const nextProfile = stripUndefined({
      ...baseProfile,
      id: requestedUserId,
      uid: requestedUserId,
      mobileEncrypted: encryptedFields.mobileEncrypted,
      mobileLookupHmac: encryptedFields.mobileLookupHmac,
      mobileLookupVersion: encryptedFields.mobileLookupVersion,
      mobileLast4: encryptedFields.mobileLast4,
      updatedAt: now,
    }) as Record<string, unknown>;

    tx.set(
      participantPath,
      nextProfile,
      existingProfileSnap ? { updateTime: existingProfileSnap.updateTime } : { exists: false }
    );

    // Eliminate duplicated plaintext mobile/mobileNumber from users/{uid} if present
    if (
      existingUser &&
      (existingUser.mobile !== undefined ||
        (existingUser as unknown as Record<string, unknown>).mobileNumber !== undefined)
    ) {
      const cleanUser = stripUndefined(
        removePlaintextMobileFields(existingUser as unknown as Record<string, unknown>)
      ) as Record<string, unknown>;
      cleanUser.updatedAt = now;
      tx.set(userPath, cleanUser, { updateTime: existingUserSnap?.updateTime });
    }

    const auditOp = buildAuditLogOp({
      actorId: actor.uid,
      actorName: actor.user.fullName || actor.email,
      actorRole: actor.role,
      action: 'MOBILE_NUMBER_CHANGED',
      targetType: 'USER',
      targetId: requestedUserId,
      summary: isSelf
        ? 'Updated own encrypted mobile number.'
        : 'Administrator updated participant encrypted mobile number.',
      metadata: {
        isSelf,
        keyVersion: encryptedFields.mobileEncrypted.keyVersion,
        lookupVersion: encryptedFields.mobileLookupVersion,
        reason,
      },
      now,
    });
    tx.set(auditOp.path, auditOp.type === 'set' ? auditOp.data : {});
  });

  return {
    userId: requestedUserId,
    hasMobile: true,
    mobileLast4: encryptedFields.mobileLast4,
    maskedMobile: maskDigitsLast4(encryptedFields.mobileLast4),
    isEncrypted: true,
    keyVersion: encryptedFields.mobileEncrypted.keyVersion,
    lookupVersion: encryptedFields.mobileLookupVersion,
  };
}

// ----------------------------------------------------------------------------
// GET /api/pii/mobile/:userId/masked
// Returns masked summary only (owner or state-scoped ADMIN).
// ----------------------------------------------------------------------------

export async function handleGetMaskedMobile(params: {
  store: FirestoreStore;
  actor: AuthenticatedActor;
  userId: string;
  now: number;
}): Promise<MaskedMobileSummary & { userId: string }> {
  const { store, actor, userId, now } = params;
  assertValidDocId(userId, 'User ID');

  const isSelf = actor.uid === userId;
  if (!isSelf && actor.role !== 'ADMIN') {
    await logAccessDenied(store, actor, userId, 'MASKED_READ_FORBIDDEN', now);
    throw new WorkerHttpError(
      'You are not authorized to view this mobile summary.',
      403,
      undefined,
      'PII_FORBIDDEN'
    );
  }

  const snap = await store.getDoc<ParticipantProfile>(`participants/${userId}`);
  if (!isSelf) {
    await assertAdminCanAccessState(store, actor, snap?.data.state, userId, now);
  }

  return {
    userId,
    ...buildMaskedSummaryFromProfile(snap?.data),
  };
}

// ----------------------------------------------------------------------------
// POST /api/pii/mobile/reveal
// Explicit authorized decrypt/reveal with RBAC, state scope, rate limiting,
// and mandatory audit logging.
// ----------------------------------------------------------------------------

export async function handleRevealMobile(params: {
  store: FirestoreStore;
  env: WorkerEnv;
  actor: AuthenticatedActor;
  body: Record<string, unknown>;
  now: number;
}): Promise<{
  targetType: 'participant' | 'registration';
  targetId: string;
  mobileNumber: string;
  mobileLast4: string;
  maskedMobile: string;
  isEncrypted: boolean;
  legacyPlaintext: boolean;
  keyVersion?: number;
}> {
  const { store, env, actor, body, now } = params;
  checkRateLimit('reveal', actor.uid, now);

  const targetTypeRaw = typeof body.targetType === 'string' ? body.targetType.trim() : 'participant';
  if (targetTypeRaw !== 'participant' && targetTypeRaw !== 'registration') {
    throw new WorkerHttpError('Invalid reveal targetType.', 400, undefined, 'PII_INVALID_TARGET');
  }
  const targetIdRaw =
    typeof body.targetId === 'string' && body.targetId.trim()
      ? body.targetId.trim()
      : typeof body.userId === 'string' && body.userId.trim()
        ? body.userId.trim()
        : actor.uid;
  assertValidDocId(targetIdRaw, 'Target ID');

  const reason = normalizeReason(body.reason) || 'explicit_reveal';
  const collection = targetTypeRaw === 'registration' ? 'registrations' : 'participants';
  const snap = await store.getDoc<ParticipantProfile | RegistrationRecord>(
    `${collection}/${targetIdRaw}`
  );

  if (!snap) {
    throw new WorkerHttpError('Record not found.', 404, undefined, 'PII_NOT_FOUND');
  }

  const record = snap.data;
  const ownerId =
    targetTypeRaw === 'registration'
      ? (record as RegistrationRecord).userId
      : (record as ParticipantProfile).id || targetIdRaw;
  const isSelf = actor.uid === ownerId;

  if (!isSelf) {
    await assertAdminCanAccessState(store, actor, record.state, targetIdRaw, now);
  }

  let mobileNumber = '';
  let isEncrypted = false;
  let legacyPlaintext = false;
  let keyVersion: number | undefined;

  if (isEncryptedMobilePayload(record.mobileEncrypted)) {
    mobileNumber = await decryptMobileNumber(record.mobileEncrypted, env);
    isEncrypted = true;
    keyVersion = record.mobileEncrypted.keyVersion;
  } else if (typeof record.mobileNumber === 'string' && record.mobileNumber.trim()) {
    try {
      mobileNumber = normalizeMobileToE164(record.mobileNumber);
    } catch {
      mobileNumber = record.mobileNumber.trim();
    }
    legacyPlaintext = true;
  } else {
    throw new WorkerHttpError(
      'No mobile number is stored for this record.',
      404,
      undefined,
      'PII_MOBILE_NOT_FOUND'
    );
  }

  const last4 =
    typeof record.mobileLast4 === 'string' && /^\d{4}$/.test(record.mobileLast4)
      ? record.mobileLast4
      : extractMobileLast4(mobileNumber);

  const auditOp = buildAuditLogOp({
    actorId: actor.uid,
    actorName: actor.user.fullName || actor.email,
    actorRole: actor.role,
    action: 'MOBILE_NUMBER_REVEALED',
    targetType: 'USER',
    targetId: ownerId,
    summary: isSelf
      ? 'Revealed own mobile number.'
      : `Administrator revealed participant mobile number (${targetTypeRaw}).`,
    metadata: {
      targetType: targetTypeRaw,
      isSelf,
      legacyPlaintext,
      reason,
      ...(keyVersion ? { keyVersion } : {}),
    },
    now,
  });
  await store.setDoc(auditOp.path, auditOp.type === 'set' ? auditOp.data : {});

  return {
    targetType: targetTypeRaw,
    targetId: targetIdRaw,
    mobileNumber,
    mobileLast4: last4,
    maskedMobile: maskDigitsLast4(last4),
    isEncrypted,
    legacyPlaintext,
    ...(keyVersion ? { keyVersion } : {}),
  };
}

// ----------------------------------------------------------------------------
// POST /api/pii/mobile/lookup
// O(1) exact-match HMAC lookup for state-scoped ADMIN only.
// Rate-limited, audit-logged, returns masked matches only.
// ----------------------------------------------------------------------------

export async function handleLookupByExactMobile(params: {
  store: FirestoreStore;
  env: WorkerEnv;
  actor: AuthenticatedActor;
  body: Record<string, unknown>;
  now: number;
}): Promise<{
  matches: Array<{
    userId: string;
    participantId: string;
    fullName: string;
    email: string;
    college: string;
    state: string;
    mobileLast4: string | null;
    maskedMobile: string;
    isEncrypted: boolean;
  }>;
  matchCount: number;
}> {
  const { store, env, actor, body, now } = params;
  checkRateLimit('lookup', actor.uid, now);

  if (actor.role !== 'ADMIN') {
    await logAccessDenied(store, actor, 'exact_lookup', 'NON_ADMIN_LOOKUP', now);
    throw new WorkerHttpError(
      'Administrator privileges are required for exact mobile lookup.',
      403,
      undefined,
      'PII_FORBIDDEN'
    );
  }

  const rawMobile = body.mobileNumber;
  if (typeof rawMobile !== 'string' || !rawMobile.trim()) {
    throw new WorkerHttpError('Mobile number is required.', 400, undefined, 'INVALID_MOBILE_NUMBER');
  }

  const versions = listConfiguredLookupKeyVersions(env);
  if (versions.length === 0) {
    throw new WorkerHttpError(
      'Server PII lookup configuration is incomplete (PHONE_LOOKUP_HMAC_KEY_V1 is missing).',
      503,
      undefined,
      'PII_KEY_MISSING'
    );
  }

  const matchedUserIds = new Set<string>();
  for (const ver of versions) {
    const { digest } = await computeMobileLookupHmac(rawMobile, env, ver);
    const idxSnap = await store.getDoc<PhoneIndexRecord>(`${PHONE_INDEX_COLLECTION}/${digest}`);
    if (idxSnap?.data?.userId) {
      matchedUserIds.add(idxSnap.data.userId);
    }
  }

  const matches: Array<{
    userId: string;
    participantId: string;
    fullName: string;
    email: string;
    college: string;
    state: string;
    mobileLast4: string | null;
    maskedMobile: string;
    isEncrypted: boolean;
  }> = [];

  for (const uid of matchedUserIds) {
    const profileSnap = await store.getDoc<ParticipantProfile>(`participants/${uid}`);
    if (!profileSnap) continue;
    const profile = profileSnap.data;
    if (!isWithinAdminStateScope(actor, profile.state)) continue;
    const summary = buildMaskedSummaryFromProfile(profile);
    matches.push({
      userId: uid,
      participantId: profile.participantId,
      fullName: profile.fullName,
      email: profile.email,
      college: profile.college,
      state: profile.state,
      mobileLast4: summary.mobileLast4,
      maskedMobile: summary.maskedMobile,
      isEncrypted: summary.isEncrypted,
    });
  }

  const auditOp = buildAuditLogOp({
    actorId: actor.uid,
    actorName: actor.user.fullName || actor.email,
    actorRole: actor.role,
    action: 'MOBILE_LOOKUP_EXECUTED',
    targetType: 'SYSTEM',
    targetId: 'phone_index',
    summary: `Executed exact mobile HMAC lookup (${matches.length} visible match${matches.length === 1 ? '' : 'es'}).`,
    metadata: {
      versionsChecked: versions.length,
      matchCount: matches.length,
      stateScoped: Boolean(!actor.isSuperAdmin && normalizeScope(actor.user.adminStateScope)),
    },
    now,
  });
  await store.setDoc(auditOp.path, auditOp.type === 'set' ? auditOp.data : {});

  return { matches, matchCount: matches.length };
}

// ----------------------------------------------------------------------------
// POST /api/pii/mobile/batch-decrypt
// Controlled batch decrypt for authorized ADMIN CSV exports (max 100 IDs).
// Authorizes every record individually against adminStateScope.
// ----------------------------------------------------------------------------

const MAX_BATCH_DECRYPT = 100;

export async function handleBatchDecryptMobiles(params: {
  store: FirestoreStore;
  env: WorkerEnv;
  actor: AuthenticatedActor;
  body: Record<string, unknown>;
  now: number;
}): Promise<{
  results: Record<
    string,
    {
      mobileNumber: string;
      mobileLast4: string;
      isEncrypted: boolean;
      legacyPlaintext: boolean;
    }
  >;
  exportedCount: number;
  deniedCount: number;
  skippedCount: number;
}> {
  const { store, env, actor, body, now } = params;
  checkRateLimit('batchDecrypt', actor.uid, now);

  if (actor.role !== 'ADMIN') {
    await logAccessDenied(store, actor, 'batch_decrypt', 'NON_ADMIN_EXPORT', now);
    throw new WorkerHttpError(
      'Administrator privileges are required to export decrypted mobile numbers.',
      403,
      undefined,
      'PII_FORBIDDEN'
    );
  }

  const scope = typeof body.scope === 'string' ? body.scope.trim() : '';
  if (scope !== 'users' && scope !== 'registrations') {
    throw new WorkerHttpError('Invalid export scope.', 400, undefined, 'PII_INVALID_SCOPE');
  }

  if (!Array.isArray(body.ids) || body.ids.length === 0) {
    throw new WorkerHttpError('Provide at least one record ID to decrypt.', 400, undefined, 'PII_INVALID_IDS');
  }
  if (body.ids.length > MAX_BATCH_DECRYPT) {
    throw new WorkerHttpError(
      `Batch decrypt is limited to ${MAX_BATCH_DECRYPT} records per request.`,
      400,
      undefined,
      'PII_BATCH_TOO_LARGE'
    );
  }

  const uniqueIds: string[] = [];
  const seen = new Set<string>();
  for (const rawId of body.ids) {
    if (typeof rawId !== 'string') {
      throw new WorkerHttpError('All batch IDs must be strings.', 400, undefined, 'PII_INVALID_IDS');
    }
    const id = rawId.trim();
    assertValidDocId(id, 'Record ID');
    if (!seen.has(id)) {
      seen.add(id);
      uniqueIds.push(id);
    }
  }

  const collection = scope === 'registrations' ? 'registrations' : 'participants';
  const reason = normalizeReason(body.reason) || 'admin_csv_export';

  const results: Record<
    string,
    {
      mobileNumber: string;
      mobileLast4: string;
      isEncrypted: boolean;
      legacyPlaintext: boolean;
    }
  > = {};
  let exportedCount = 0;
  let deniedCount = 0;
  let skippedCount = 0;

  // Fetch in bounded parallel chunks of 10
  for (let i = 0; i < uniqueIds.length; i += 10) {
    const chunk = uniqueIds.slice(i, i + 10);
    const snaps = await Promise.all(
      chunk.map((id) => store.getDoc<ParticipantProfile | RegistrationRecord>(`${collection}/${id}`))
    );
    for (let j = 0; j < chunk.length; j += 1) {
      const id = chunk[j];
      const snap = snaps[j];
      if (!snap) {
        skippedCount += 1;
        continue;
      }
      const record = snap.data;
      if (!isWithinAdminStateScope(actor, record.state)) {
        deniedCount += 1;
        continue;
      }

      if (isEncryptedMobilePayload(record.mobileEncrypted)) {
        const mobileNumber = await decryptMobileNumber(record.mobileEncrypted, env);
        const mobileLast4 =
          typeof record.mobileLast4 === 'string' && /^\d{4}$/.test(record.mobileLast4)
            ? record.mobileLast4
            : extractMobileLast4(mobileNumber);
        results[id] = {
          mobileNumber,
          mobileLast4,
          isEncrypted: true,
          legacyPlaintext: false,
        };
        exportedCount += 1;
      } else if (typeof record.mobileNumber === 'string' && record.mobileNumber.trim()) {
        let mobileNumber = record.mobileNumber.trim();
        try {
          mobileNumber = normalizeMobileToE164(mobileNumber);
        } catch {
          // Keep legacy value only if it contains real digits (skip 0000000000 placeholders)
          const digits = mobileNumber.replace(/\D/g, '');
          if (digits.length < 4 || /^0+$/.test(digits)) {
            skippedCount += 1;
            continue;
          }
        }
        results[id] = {
          mobileNumber,
          mobileLast4: extractMobileLast4(mobileNumber),
          isEncrypted: false,
          legacyPlaintext: true,
        };
        exportedCount += 1;
      } else {
        skippedCount += 1;
      }
    }
  }

  const auditOp = buildAuditLogOp({
    actorId: actor.uid,
    actorName: actor.user.fullName || actor.email,
    actorRole: actor.role,
    action: 'MOBILE_NUMBER_EXPORTED',
    targetType: 'SYSTEM',
    targetId: scope,
    summary: `Exported ${exportedCount} decrypted mobile number${exportedCount === 1 ? '' : 's'} (${scope}).`,
    metadata: {
      scope,
      requestedCount: uniqueIds.length,
      exportedCount,
      deniedCount,
      skippedCount,
      reason,
    },
    now,
  });
  await store.setDoc(auditOp.path, auditOp.type === 'set' ? auditOp.data : {});

  return { results, exportedCount, deniedCount, skippedCount };
}

// ----------------------------------------------------------------------------
// POST /api/pii/mobile/migrate
// Super Admin-only, resumable, idempotent migration & verification engine.
// Modes: inventory | dry-run | execute | verify | cleanup
// Collections: participants | users | registrations
// Never deletes plaintext before encrypted payload + index verify cleanly.
// ----------------------------------------------------------------------------

type MigrationMode = 'inventory' | 'dry-run' | 'execute' | 'verify' | 'cleanup';
type MigrationCollection = 'participants' | 'users' | 'registrations';

const VALID_MODES = new Set<MigrationMode>(['inventory', 'dry-run', 'execute', 'verify', 'cleanup']);
const VALID_COLLECTIONS = new Set<MigrationCollection>(['participants', 'users', 'registrations']);
const MAX_MIGRATION_BATCH = 50;

export async function handleMigrateMobilePii(params: {
  store: FirestoreStore;
  env: WorkerEnv;
  actor: AuthenticatedActor;
  body: Record<string, unknown>;
  now: number;
}): Promise<{
  mode: MigrationMode;
  collection: MigrationCollection;
  processedCount: number;
  nextCursor: string | null;
  hasMore: boolean;
  stats: {
    hasPlaintext: number;
    hasEncrypted: number;
    hasIndex: number;
    migrated: number;
    reEncrypted: number;
    verified: number;
    cleaned: number;
    alreadyClean: number;
    missingOrInvalid: number;
    conflicts: number;
    errors: number;
  };
  conflicts: Array<{ docId: string; code: string }>;
  errors: Array<{ docId: string; code: string }>;
}> {
  const { store, env, actor, body, now } = params;

  if (!assertSuperAdmin(actor)) {
    await logAccessDenied(store, actor, 'migration', 'SUPER_ADMIN_REQUIRED', now);
    throw new WorkerHttpError(
      'Super Admin privileges are required to execute PII migration operations.',
      403,
      undefined,
      'PII_SUPER_ADMIN_REQUIRED'
    );
  }

  const mode = (typeof body.mode === 'string' ? body.mode.trim() : '') as MigrationMode;
  const collection = (
    typeof body.collection === 'string' ? body.collection.trim() : ''
  ) as MigrationCollection;
  if (!VALID_MODES.has(mode)) {
    throw new WorkerHttpError('Invalid migration mode.', 400, undefined, 'PII_INVALID_MODE');
  }
  if (!VALID_COLLECTIONS.has(collection)) {
    throw new WorkerHttpError(
      'Invalid migration collection.',
      400,
      undefined,
      'PII_INVALID_COLLECTION'
    );
  }

  const cursor = typeof body.cursor === 'string' && body.cursor.trim() ? body.cursor.trim() : null;
  const rawBatch = typeof body.batchSize === 'number' ? Math.floor(body.batchSize) : 25;
  const batchSize = Math.max(1, Math.min(MAX_MIGRATION_BATCH, rawBatch));
  const reEncryptOlderVersion = body.reEncryptOlderVersion === true;

  // Fail closed early for execute/verify/cleanup if active keys are not configured
  const activeEncVersion = getActiveEncryptionKeyVersion(env);
  const activeLookupVersion = getActiveLookupKeyVersion(env);

  const allDocs = await store.queryCollection<Record<string, unknown>>(collection, []);
  allDocs.sort((a, b) => a.id.localeCompare(b.id));

  const startIdx = cursor ? allDocs.findIndex((d) => d.id > cursor) : 0;
  const slice = startIdx >= 0 ? allDocs.slice(startIdx, startIdx + batchSize) : [];
  const hasMore = startIdx >= 0 && startIdx + batchSize < allDocs.length;
  const nextCursor = slice.length > 0 && hasMore ? slice[slice.length - 1].id : null;

  const stats = {
    hasPlaintext: 0,
    hasEncrypted: 0,
    hasIndex: 0,
    migrated: 0,
    reEncrypted: 0,
    verified: 0,
    cleaned: 0,
    alreadyClean: 0,
    missingOrInvalid: 0,
    conflicts: 0,
    errors: 0,
  };
  const conflicts: Array<{ docId: string; code: string }> = [];
  const errors: Array<{ docId: string; code: string }> = [];

  for (const snap of slice) {
    const docId = snap.id;
    const data = snap.data;
    const rawPlaintext =
      collection === 'users'
        ? (typeof data.mobile === 'string' ? data.mobile : typeof data.mobileNumber === 'string' ? data.mobileNumber : '')
        : (typeof data.mobileNumber === 'string' ? data.mobileNumber : '');
    const hasPlaintext = rawPlaintext.trim().length > 0;
    const hasEncrypted = isEncryptedMobilePayload(data.mobileEncrypted);
    const existingLookupDigest =
      typeof data.mobileLookupHmac === 'string' ? data.mobileLookupHmac : '';

    if (hasPlaintext) stats.hasPlaintext += 1;
    if (hasEncrypted) stats.hasEncrypted += 1;

    try {
      if (collection === 'participants') {
        const ownerId = typeof data.id === 'string' && data.id ? data.id : docId;
        const idxSnap = existingLookupDigest
          ? await store.getDoc<PhoneIndexRecord>(`${PHONE_INDEX_COLLECTION}/${existingLookupDigest}`)
          : null;
        const hasValidIndex = Boolean(idxSnap && idxSnap.data.userId === ownerId);
        if (hasValidIndex) stats.hasIndex += 1;

        if (mode === 'inventory') {
          if (!hasPlaintext && !hasEncrypted) stats.missingOrInvalid += 1;
          else if (!hasPlaintext && hasEncrypted && hasValidIndex) stats.alreadyClean += 1;
          continue;
        }

        if (mode === 'dry-run') {
          if (!hasPlaintext && !hasEncrypted) {
            stats.missingOrInvalid += 1;
            continue;
          }
          const sourceValue = hasPlaintext
            ? rawPlaintext
            : await decryptMobileNumber(data.mobileEncrypted, env);
          let e164: string;
          try {
            e164 = normalizeMobileToE164(sourceValue);
          } catch {
            stats.missingOrInvalid += 1;
            errors.push({ docId, code: 'INVALID_MOBILE_FORMAT' });
            continue;
          }
          const { digest } = await computeMobileLookupHmac(e164, env);
          const checkIdx = await store.getDoc<PhoneIndexRecord>(`${PHONE_INDEX_COLLECTION}/${digest}`);
          if (checkIdx && checkIdx.data.userId !== ownerId) {
            stats.conflicts += 1;
            conflicts.push({ docId, code: 'DUPLICATE_MOBILE_CONFLICT' });
          } else {
            stats.verified += 1;
          }
          continue;
        }

        if (mode === 'execute') {
          const needsEncrypt = !hasEncrypted;
          const needsReEncrypt =
            reEncryptOlderVersion &&
            hasEncrypted &&
            ((data.mobileEncrypted as { keyVersion: number }).keyVersion !== activeEncVersion ||
              data.mobileLookupVersion !== activeLookupVersion);
          const needsIndex = hasEncrypted && !hasValidIndex;

          if (!needsEncrypt && !needsReEncrypt && !needsIndex) {
            stats.alreadyClean += 1;
            continue;
          }

          let sourceValue = '';
          if (hasEncrypted) {
            sourceValue = await decryptMobileNumber(data.mobileEncrypted, env);
          } else if (hasPlaintext) {
            sourceValue = rawPlaintext;
          } else {
            stats.missingOrInvalid += 1;
            continue;
          }

          let e164: string;
          try {
            e164 = normalizeMobileToE164(sourceValue);
          } catch {
            stats.missingOrInvalid += 1;
            errors.push({ docId, code: 'INVALID_MOBILE_FORMAT' });
            continue;
          }

          const encryptedFields = await buildEncryptedMobileFields(e164, env);
          const newIndexPath = `${PHONE_INDEX_COLLECTION}/${encryptedFields.mobileLookupHmac}`;

          let conflicted = false;
          await store.runTransaction(async (tx) => {
            const [curSnap, curIdxSnap] = await Promise.all([
              tx.getDoc<ParticipantProfile>(`participants/${docId}`),
              tx.getDoc<PhoneIndexRecord>(newIndexPath),
            ]);
            if (!curSnap) return;
            if (curIdxSnap && curIdxSnap.data.userId !== ownerId) {
              conflicted = true;
              return;
            }
            const oldDigest = curSnap.data.mobileLookupHmac;
            if (oldDigest && oldDigest !== encryptedFields.mobileLookupHmac) {
              const oldIdx = await tx.getDoc<PhoneIndexRecord>(
                `${PHONE_INDEX_COLLECTION}/${oldDigest}`
              );
              if (oldIdx && oldIdx.data.userId === ownerId) {
                tx.delete(`${PHONE_INDEX_COLLECTION}/${oldDigest}`);
              }
            }
            tx.set(
              newIndexPath,
              stripUndefined({
                digest: encryptedFields.mobileLookupHmac,
                userId: ownerId,
                lookupVersion: encryptedFields.mobileLookupVersion,
                createdAt: curIdxSnap?.data.createdAt ?? now,
                updatedAt: now,
              }) as Record<string, unknown>,
              curIdxSnap ? { updateTime: curIdxSnap.updateTime } : { exists: false }
            );
            // Preserve legacy plaintext until verify + cleanup phase
            tx.patch(
              `participants/${docId}`,
              stripUndefined({
                mobileEncrypted: encryptedFields.mobileEncrypted,
                mobileLookupHmac: encryptedFields.mobileLookupHmac,
                mobileLookupVersion: encryptedFields.mobileLookupVersion,
                mobileLast4: encryptedFields.mobileLast4,
                updatedAt: now,
              }) as Record<string, unknown>,
              { updateTime: curSnap.updateTime }
            );
          });

          if (conflicted) {
            stats.conflicts += 1;
            conflicts.push({ docId, code: 'DUPLICATE_MOBILE_CONFLICT' });
            continue;
          }

          // Read-after-write + decrypt + index verification
          const [checkDoc, checkIdx] = await Promise.all([
            store.getDoc<ParticipantProfile>(`participants/${docId}`),
            store.getDoc<PhoneIndexRecord>(newIndexPath),
          ]);
          const decryptedCheck = checkDoc?.data.mobileEncrypted
            ? await decryptMobileNumber(checkDoc.data.mobileEncrypted, env)
            : '';
          if (decryptedCheck !== e164 || checkIdx?.data.userId !== ownerId) {
            stats.errors += 1;
            errors.push({ docId, code: 'READ_AFTER_WRITE_VERIFY_FAILED' });
            continue;
          }
          if (needsReEncrypt) stats.reEncrypted += 1;
          else stats.migrated += 1;
          continue;
        }

        if (mode === 'verify') {
          if (!hasEncrypted) {
            stats.missingOrInvalid += 1;
            if (hasPlaintext) errors.push({ docId, code: 'UNENCRYPTED_PLAINTEXT_REMAINS' });
            continue;
          }
          const decrypted = await decryptMobileNumber(data.mobileEncrypted, env);
          if (hasPlaintext) {
            let expected = '';
            try {
              expected = normalizeMobileToE164(rawPlaintext);
            } catch {
              expected = '';
            }
            if (expected && decrypted !== expected) {
              stats.errors += 1;
              errors.push({ docId, code: 'PLAINTEXT_MISMATCH' });
              continue;
            }
          }
          if (data.mobileLast4 !== extractMobileLast4(decrypted) || !hasValidIndex) {
            stats.errors += 1;
            errors.push({ docId, code: hasValidIndex ? 'LAST4_MISMATCH' : 'INDEX_MISSING' });
            continue;
          }
          stats.verified += 1;
          continue;
        }

        if (mode === 'cleanup') {
          if (!hasPlaintext) {
            stats.alreadyClean += 1;
            continue;
          }
          if (!hasEncrypted || !hasValidIndex) {
            stats.errors += 1;
            errors.push({ docId, code: 'REFUSED_CLEANUP_NOT_VERIFIED' });
            continue;
          }
          const decrypted = await decryptMobileNumber(data.mobileEncrypted, env);
          let expected = '';
          try {
            expected = normalizeMobileToE164(rawPlaintext);
          } catch {
            stats.errors += 1;
            errors.push({ docId, code: 'INVALID_LEGACY_PLAINTEXT' });
            continue;
          }
          if (decrypted !== expected) {
            stats.errors += 1;
            errors.push({ docId, code: 'PLAINTEXT_MISMATCH' });
            continue;
          }
          const cleanDoc = stripUndefined(removePlaintextMobileFields({ ...data, updatedAt: now }));
          await store.setDoc(`participants/${docId}`, cleanDoc, { updateTime: snap.updateTime });
          stats.cleaned += 1;
          continue;
        }
      }

      if (collection === 'users') {
        const partSnap = await store.getDoc<ParticipantProfile>(`participants/${docId}`);
        const partHasEncrypted = isEncryptedMobilePayload(partSnap?.data.mobileEncrypted);
        const partDigest = partSnap?.data.mobileLookupHmac ?? '';
        const partIdx = partDigest
          ? await store.getDoc<PhoneIndexRecord>(`${PHONE_INDEX_COLLECTION}/${partDigest}`)
          : null;
        const partVerified = Boolean(partHasEncrypted && partIdx && partIdx.data.userId === docId);
        if (partVerified) stats.hasIndex += 1;

        if (mode === 'inventory') {
          if (!hasPlaintext) stats.alreadyClean += 1;
          continue;
        }

        if (mode === 'dry-run') {
          if (!hasPlaintext) {
            stats.alreadyClean += 1;
            continue;
          }
          try {
            const e164 = normalizeMobileToE164(rawPlaintext);
            const { digest } = await computeMobileLookupHmac(e164, env);
            const idx = await store.getDoc<PhoneIndexRecord>(`${PHONE_INDEX_COLLECTION}/${digest}`);
            if (idx && idx.data.userId !== docId) {
              stats.conflicts += 1;
              conflicts.push({ docId, code: 'DUPLICATE_MOBILE_CONFLICT' });
            } else {
              stats.verified += 1;
            }
          } catch {
            stats.missingOrInvalid += 1;
            errors.push({ docId, code: 'INVALID_MOBILE_FORMAT' });
          }
          continue;
        }

        if (mode === 'execute') {
          if (!hasPlaintext) {
            stats.alreadyClean += 1;
            continue;
          }
          if (partVerified) {
            stats.alreadyClean += 1;
            continue;
          }
          let e164: string;
          try {
            e164 = normalizeMobileToE164(rawPlaintext);
          } catch {
            stats.missingOrInvalid += 1;
            errors.push({ docId, code: 'INVALID_MOBILE_FORMAT' });
            continue;
          }
          const encryptedFields = await buildEncryptedMobileFields(e164, env);
          const idxPath = `${PHONE_INDEX_COLLECTION}/${encryptedFields.mobileLookupHmac}`;
          let conflicted = false;
          await store.runTransaction(async (tx) => {
            const [curPart, curIdx] = await Promise.all([
              tx.getDoc<ParticipantProfile>(`participants/${docId}`),
              tx.getDoc<PhoneIndexRecord>(idxPath),
            ]);
            if (curIdx && curIdx.data.userId !== docId) {
              conflicted = true;
              return;
            }
            tx.set(
              idxPath,
              stripUndefined({
                digest: encryptedFields.mobileLookupHmac,
                userId: docId,
                lookupVersion: encryptedFields.mobileLookupVersion,
                createdAt: curIdx?.data.createdAt ?? now,
                updatedAt: now,
              }) as Record<string, unknown>,
              curIdx ? { updateTime: curIdx.updateTime } : { exists: false }
            );
            const nextPart = stripUndefined({
              ...(curPart?.data ?? {
                id: docId,
                uid: docId,
                participantId: typeof data.participantId === 'string' ? data.participantId : `IMAMSN-${docId.slice(0, 8)}`,
                fullName: typeof data.fullName === 'string' ? data.fullName : '',
                email: typeof data.email === 'string' ? data.email : '',
                college: typeof data.college === 'string' ? data.college : '',
                batchYear: typeof data.batchYear === 'string' ? data.batchYear : '',
                state: '',
                phoneVerified: false,
                createdAt: now,
              }),
              mobileEncrypted: encryptedFields.mobileEncrypted,
              mobileLookupHmac: encryptedFields.mobileLookupHmac,
              mobileLookupVersion: encryptedFields.mobileLookupVersion,
              mobileLast4: encryptedFields.mobileLast4,
              updatedAt: now,
            }) as Record<string, unknown>;
            tx.set(
              `participants/${docId}`,
              nextPart,
              curPart ? { updateTime: curPart.updateTime } : { exists: false }
            );
          });
          if (conflicted) {
            stats.conflicts += 1;
            conflicts.push({ docId, code: 'DUPLICATE_MOBILE_CONFLICT' });
            continue;
          }
          stats.migrated += 1;
          continue;
        }

        if (mode === 'verify') {
          if (!hasPlaintext) {
            stats.alreadyClean += 1;
            continue;
          }
          if (!partVerified) {
            stats.errors += 1;
            errors.push({ docId, code: 'PARTICIPANT_NOT_ENCRYPTED_OR_INDEXED' });
            continue;
          }
          stats.verified += 1;
          continue;
        }

        if (mode === 'cleanup') {
          if (!hasPlaintext) {
            stats.alreadyClean += 1;
            continue;
          }
          // Placeholder 0000000000 from legacy admin creation can be safely removed
          const rawDigits = rawPlaintext.replace(/\D/g, '');
          const isPlaceholder = /^0+$/.test(rawDigits);
          if (!isPlaceholder && !partVerified) {
            stats.errors += 1;
            errors.push({ docId, code: 'REFUSED_CLEANUP_PARTICIPANT_NOT_VERIFIED' });
            continue;
          }
          const cleanUser = stripUndefined(removePlaintextMobileFields({ ...data, updatedAt: now }));
          await store.setDoc(`users/${docId}`, cleanUser, { updateTime: snap.updateTime });
          stats.cleaned += 1;
          continue;
        }
      }

      if (collection === 'registrations') {
        if (mode === 'inventory') {
          if (!hasPlaintext && !hasEncrypted) stats.missingOrInvalid += 1;
          else if (!hasPlaintext && hasEncrypted) stats.alreadyClean += 1;
          continue;
        }

        if (mode === 'dry-run') {
          if (!hasPlaintext && !hasEncrypted) {
            stats.missingOrInvalid += 1;
            continue;
          }
          if (hasPlaintext) {
            try {
              normalizeMobileToE164(rawPlaintext);
              stats.verified += 1;
            } catch {
              stats.missingOrInvalid += 1;
              errors.push({ docId, code: 'INVALID_MOBILE_FORMAT' });
            }
          } else {
            stats.verified += 1;
          }
          continue;
        }

        if (mode === 'execute') {
          const needsEncrypt = !hasEncrypted;
          const needsReEncrypt =
            reEncryptOlderVersion &&
            hasEncrypted &&
            (data.mobileEncrypted as { keyVersion: number }).keyVersion !== activeEncVersion;
          if (!needsEncrypt && !needsReEncrypt) {
            stats.alreadyClean += 1;
            continue;
          }
          const sourceValue = hasEncrypted
            ? await decryptMobileNumber(data.mobileEncrypted, env)
            : rawPlaintext;
          if (!sourceValue.trim()) {
            stats.missingOrInvalid += 1;
            continue;
          }
          let e164: string;
          try {
            e164 = normalizeMobileToE164(sourceValue);
          } catch {
            stats.missingOrInvalid += 1;
            errors.push({ docId, code: 'INVALID_MOBILE_FORMAT' });
            continue;
          }
          const { encrypted } = await encryptMobileNumber(e164, env);
          const { digest, lookupVersion } = await computeMobileLookupHmac(e164, env);
          const mobileLast4 = extractMobileLast4(e164);

          await store.patchDoc(
            `registrations/${docId}`,
            stripUndefined({
              mobileEncrypted: encrypted,
              mobileLookupHmac: digest,
              mobileLookupVersion: lookupVersion,
              mobileLast4,
            }) as Record<string, unknown>,
            { updateTime: snap.updateTime }
          );

          const check = await store.getDoc<RegistrationRecord>(`registrations/${docId}`);
          const dec = check?.data.mobileEncrypted
            ? await decryptMobileNumber(check.data.mobileEncrypted, env)
            : '';
          if (dec !== e164) {
            stats.errors += 1;
            errors.push({ docId, code: 'READ_AFTER_WRITE_VERIFY_FAILED' });
            continue;
          }
          if (needsReEncrypt) stats.reEncrypted += 1;
          else stats.migrated += 1;
          continue;
        }

        if (mode === 'verify') {
          if (!hasEncrypted) {
            stats.missingOrInvalid += 1;
            if (hasPlaintext) errors.push({ docId, code: 'UNENCRYPTED_PLAINTEXT_REMAINS' });
            continue;
          }
          const dec = await decryptMobileNumber(data.mobileEncrypted, env);
          if (hasPlaintext) {
            let expected = '';
            try {
              expected = normalizeMobileToE164(rawPlaintext);
            } catch {
              expected = '';
            }
            if (expected && dec !== expected) {
              stats.errors += 1;
              errors.push({ docId, code: 'PLAINTEXT_MISMATCH' });
              continue;
            }
          }
          stats.verified += 1;
          continue;
        }

        if (mode === 'cleanup') {
          if (!hasPlaintext) {
            stats.alreadyClean += 1;
            continue;
          }
          if (!hasEncrypted) {
            stats.errors += 1;
            errors.push({ docId, code: 'REFUSED_CLEANUP_NOT_VERIFIED' });
            continue;
          }
          const dec = await decryptMobileNumber(data.mobileEncrypted, env);
          let expected = '';
          try {
            expected = normalizeMobileToE164(rawPlaintext);
          } catch {
            stats.errors += 1;
            errors.push({ docId, code: 'INVALID_LEGACY_PLAINTEXT' });
            continue;
          }
          if (dec !== expected) {
            stats.errors += 1;
            errors.push({ docId, code: 'PLAINTEXT_MISMATCH' });
            continue;
          }
          const cleanReg = stripUndefined(removePlaintextMobileFields({ ...data }));
          await store.setDoc(`registrations/${docId}`, cleanReg, { updateTime: snap.updateTime });
          stats.cleaned += 1;
          continue;
        }
      }
    } catch {
      stats.errors += 1;
      errors.push({ docId, code: 'MIGRATION_RECORD_ERROR' });
    }
  }

  const auditOp = buildAuditLogOp({
    actorId: actor.uid,
    actorName: actor.user.fullName || actor.email,
    actorRole: actor.role,
    action: 'MOBILE_MIGRATION_EXECUTED',
    targetType: 'SYSTEM',
    targetId: `${collection}_${mode}`,
    summary: `Ran PII migration ${mode} on ${collection} (${slice.length} docs processed).`,
    metadata: {
      mode,
      collection,
      processedCount: slice.length,
      migrated: stats.migrated,
      reEncrypted: stats.reEncrypted,
      verified: stats.verified,
      cleaned: stats.cleaned,
      conflicts: stats.conflicts,
      errors: stats.errors,
      hasMore,
    },
    now,
  });
  await store.setDoc(auditOp.path, auditOp.type === 'set' ? auditOp.data : {});

  return {
    mode,
    collection,
    processedCount: slice.length,
    nextCursor,
    hasMore,
    stats,
    conflicts,
    errors,
  };
}
