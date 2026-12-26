// ============================================================================
// AUTHENTICATION & PLATFORM STATUS SERVICE (FIREBASE SPARK CLIENT SDK)
// Replaces /api/status, /api/auth/firebase, /api/auth/login, /api/auth/me,
// and /api/participant/profile using Firebase Auth + Firestore directly.
// ============================================================================

import type { User as FirebaseUser } from 'firebase/auth';
import {
  collection,
  count,
  doc,
  getAggregateFromServer,
  getDoc,
  getDocFromServer,
  query,
  sum,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import type {
  ParticipantProfile,
  PlatformStatusResponse,
  PublicUser,
  UserRecord,
} from '../../shared/types';
import { hasStoredMobile } from '../../shared/mobilePii';
import { ApiError } from '../lib/api';
import {
  FIREBASE_DATABASE_ID,
  getFirebaseClientStatus,
  getPendingFirebaseHandles,
  handleFirestoreError,
  OperationType,
} from '../lib/firebase';
import {
  genParticipantCode,
  getDbOrThrow,
  isSuperAdminEmail,
  safeCountQuery,
  stripUndefined,
  toPublicUser,
} from './firestoreCore';
import { saveEncryptedMobile } from './piiService';

export interface SyncedUserResult {
  user: PublicUser;
  participantProfile: ParticipantProfile | null;
  needsProfileCompletion: boolean;
}

export interface RegistrationProfileInput {
  fullName?: string;
  mobileNumber?: string;
  college?: string;
  batchYear?: string;
  state?: string;
  studentId?: string;
}

const PLATFORM_STATUS_CACHE_TTL_MS = 60_000;
let publicStatusCache: { value: PlatformStatusResponse; expiresAt: number } | null = null;
let adminStatusCache: { value: PlatformStatusResponse; expiresAt: number } | null = null;
let inflightPublicStatus: Promise<PlatformStatusResponse> | null = null;
let inflightAdminStatus: Promise<PlatformStatusResponse> | null = null;

export function invalidatePlatformStatusCache(): void {
  publicStatusCache = null;
  adminStatusCache = null;
}

/**
 * Loads public landing statistics directly from publicly readable `quizzes`
 * without exposing protected PII collections (`users`, `participants`).
 * Cached in-memory for 60s to minimize Firestore aggregation reads under load.
 */
export async function getPublicPlatformStatus(
  isAdminUser = false
): Promise<PlatformStatusResponse> {
  const now = Date.now();
  if (isAdminUser) {
    if (adminStatusCache && adminStatusCache.expiresAt > now) {
      return adminStatusCache.value;
    }
    if (inflightAdminStatus) {
      return inflightAdminStatus;
    }
  } else {
    if (publicStatusCache && publicStatusCache.expiresAt > now) {
      return publicStatusCache.value;
    }
    if (inflightPublicStatus) {
      return inflightPublicStatus;
    }
  }

  const run = async (): Promise<PlatformStatusResponse> => {
    const clientStatus = getFirebaseClientStatus();
    const { db } = getPendingFirebaseHandles();

    if (!db || !clientStatus.isConfigured) {
      return {
        firebaseClientConfigured: clientStatus.isConfigured,
        firebaseServerConfigured: false,
        persistenceMode: 'LOCAL_RUNTIME_PENDING_FIREBASE',
        databaseId: FIREBASE_DATABASE_ID,
        firestoreNotice: 'Firebase Web SDK configuration is pending.',
        adminInitialized: true,
        adminEnvPasscodeConfigured: false,
        publicStats: {
          publishedQuizzes: 0,
          liveQuizzes: 0,
          completedQuizzes: 0,
          registeredParticipants: 0,
        },
      };
    }

    try {
      const publicStatuses = ['PUBLISHED', 'READY', 'LIVE', 'PAUSED', 'COMPLETED'];
      const [publicAggSnap, liveQuizzes, completedQuizzes, adminParticipantsCount] =
        await Promise.all([
          getAggregateFromServer(
            query(collection(db, 'quizzes'), where('status', 'in', publicStatuses)),
            {
              publishedCount: count(),
              totalRegistered: sum('registeredCount'),
            }
          ),
          safeCountQuery(query(collection(db, 'quizzes'), where('status', 'in', ['LIVE', 'PAUSED']))),
          safeCountQuery(query(collection(db, 'quizzes'), where('status', '==', 'COMPLETED'))),
          isAdminUser
            ? safeCountQuery(collection(db, 'participants')).catch(() => null)
            : Promise.resolve(null),
        ]);

      const aggData = publicAggSnap.data();
      const publishedQuizzes =
        typeof aggData.publishedCount === 'number' && Number.isFinite(aggData.publishedCount)
          ? Math.max(0, Math.round(aggData.publishedCount))
          : 0;
      const sumRegistered =
        typeof aggData.totalRegistered === 'number' && Number.isFinite(aggData.totalRegistered)
          ? Math.max(0, Math.round(aggData.totalRegistered))
          : 0;
      const registeredParticipants =
        typeof adminParticipantsCount === 'number' ? adminParticipantsCount : sumRegistered;

      const result: PlatformStatusResponse = {
        firebaseClientConfigured: true,
        firebaseServerConfigured: true,
        persistenceMode: 'FIRESTORE',
        databaseId: FIREBASE_DATABASE_ID,
        firestoreNotice: null,
        adminInitialized: true,
        adminEnvPasscodeConfigured: false,
        publicStats: {
          publishedQuizzes,
          liveQuizzes,
          completedQuizzes,
          registeredParticipants,
        },
      };
      const expiresAt = Date.now() + PLATFORM_STATUS_CACHE_TTL_MS;
      if (isAdminUser) {
        adminStatusCache = { value: result, expiresAt };
      } else {
        publicStatusCache = { value: result, expiresAt };
      }
      return result;
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to reach Cloud Firestore.';
      return {
        firebaseClientConfigured: clientStatus.isConfigured,
        firebaseServerConfigured: false,
        persistenceMode: 'FIRESTORE',
        databaseId: FIREBASE_DATABASE_ID,
        firestoreNotice: msg,
        adminInitialized: true,
        adminEnvPasscodeConfigured: false,
        publicStats: {
          publishedQuizzes: 0,
          liveQuizzes: 0,
          completedQuizzes: 0,
          registeredParticipants: 0,
        },
      };
    }
  };

  if (isAdminUser) {
    inflightAdminStatus = run();
    try {
      return await inflightAdminStatus;
    } finally {
      inflightAdminStatus = null;
    }
  }
  inflightPublicStatus = run();
  try {
    return await inflightPublicStatus;
  } finally {
    inflightPublicStatus = null;
  }
}

const inflightUserSyncs = new Map<string, Promise<SyncedUserResult>>();

function isOfflineFirestoreError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const code = String((err as { code?: unknown }).code ?? '').toLowerCase();
  const msg = String(err instanceof Error ? err.message : err).toLowerCase();
  return (
    code === 'unavailable' ||
    code === 'deadline-exceeded' ||
    msg.includes('client is offline') ||
    msg.includes('failed to get document because the client is offline')
  );
}

function isTransientFirestoreSyncError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const code = String((err as { code?: unknown }).code ?? '').toLowerCase();
  const msg = String(err instanceof Error ? err.message : err).toLowerCase();
  return (
    code === 'permission-denied' ||
    code === 'unavailable' ||
    code === 'deadline-exceeded' ||
    code === 'aborted' ||
    code === 'internal' ||
    msg.includes('missing or insufficient permissions') ||
    msg.includes('client is offline') ||
    msg.includes('network')
  );
}

async function getAuthoritativeDoc<T>(
  ref: ReturnType<typeof doc>
): Promise<{ exists: boolean; data: T | null }> {
  try {
    const serverSnap = await getDocFromServer(ref);
    return { exists: serverSnap.exists(), data: serverSnap.exists() ? (serverSnap.data() as T) : null };
  } catch (err) {
    if (isOfflineFirestoreError(err)) {
      const cachedSnap = await getDoc(ref);
      return {
        exists: cachedSnap.exists(),
        data: cachedSnap.exists() ? (cachedSnap.data() as T) : null,
      };
    }
    throw err;
  }
}

async function waitForTokenAndRetry<T>(
  fbUser: FirebaseUser,
  operation: () => Promise<T>,
  maxAttempts = 3,
  forceFreshFirstAttempt = false
): Promise<T> {
  let lastError: unknown;
  for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
    try {
      const shouldForceRefresh = attempt > 0 || forceFreshFirstAttempt;
      if (attempt > 0) {
        await new Promise((resolve) => setTimeout(resolve, 250 * Math.pow(2, attempt - 1)));
      }
      await fbUser.getIdToken(shouldForceRefresh);
      return await operation();
    } catch (err) {
      lastError = err;
      const code =
        err && typeof err === 'object' ? String((err as { code?: unknown }).code ?? '').toLowerCase() : '';
      // Do not loop blindly on persistent permission-denied beyond one forced token refresh
      if (code === 'permission-denied' && attempt >= 1) {
        throw err;
      }
      if (!isTransientFirestoreSyncError(err) || attempt === maxAttempts - 1) {
        throw err;
      }
    }
  }
  throw lastError;
}

/**
 * Resolves or provisions the Firestore `users/{uid}` and `participants/{uid}` documents
 * immediately after Firebase Auth sign-in or signup. Coalesces concurrent calls per UID
 * and reads authoritatively from the server so unbanned users never hit stale cached bans.
 */
export async function syncAuthenticatedUser(
  fbUser: FirebaseUser,
  registrationProfile?: RegistrationProfileInput,
  options?: { forceFreshToken?: boolean }
): Promise<SyncedUserResult> {
  const uid = fbUser.uid;
  const hasRegInput = Boolean(
    registrationProfile &&
      Object.values(registrationProfile).some((v) => typeof v === 'string' && v.trim().length > 0)
  );
  const forceFreshToken = Boolean(options?.forceFreshToken);

  // Deduplicate concurrent auth-state + manual-login syncs when no new registration payload is supplied
  if (!hasRegInput && !forceFreshToken) {
    const existing = inflightUserSyncs.get(uid);
    if (existing) return existing;
  }

  const run = syncAuthenticatedUserInternal(fbUser, registrationProfile, forceFreshToken);
  if (!hasRegInput && !forceFreshToken) {
    inflightUserSyncs.set(uid, run);
  }
  try {
    return await run;
  } finally {
    if (inflightUserSyncs.get(uid) === run) {
      inflightUserSyncs.delete(uid);
    }
  }
}

async function syncAuthenticatedUserInternal(
  fbUser: FirebaseUser,
  registrationProfile?: RegistrationProfileInput,
  forceFreshToken = false
): Promise<SyncedUserResult> {
  const db = getDbOrThrow();
  const uid = fbUser.uid;
  const rawEmail = (fbUser.email ?? '').trim().toLowerCase();
  if (!uid || !rawEmail) {
    throw new ApiError('Your Firebase Authentication account must include a valid email address.', 400);
  }

  const now = Date.now();
  const providerId = fbUser.providerData?.[0]?.providerId ?? 'firebase';
  const superAdmin = isSuperAdminEmail(rawEmail) && fbUser.emailVerified;

  let user: UserRecord | null = null;
  try {
    user = await waitForTokenAndRetry(
      fbUser,
      async () => {
        const res = await getAuthoritativeDoc<UserRecord>(doc(db, 'users', uid));
        return res.exists ? res.data : null;
      },
      3,
      forceFreshToken
    );
  } catch (err) {
    handleFirestoreError(err, OperationType.GET, `users/${uid}`);
  }

  const regInput = registrationProfile ?? {};
  const submittedName =
    typeof regInput.fullName === 'string' && regInput.fullName.trim().length >= 2
      ? regInput.fullName.trim()
      : '';
  const displayName =
    typeof fbUser.displayName === 'string' && fbUser.displayName.trim().length >= 2
      ? fbUser.displayName.trim()
      : '';
  const fallbackName = rawEmail.split('@')[0] || 'Participant';

  if (user) {
    if (user.isBanned || user.accountStatus === 'BANNED') {
      throw new ApiError(
        user.banReason
          ? `Your account has been banned from accessing this portal. Reason: ${user.banReason}`
          : 'Your account has been banned from accessing this portal by an Administrator.',
        403
      );
    }
    if (user.isActive === false || user.accountStatus === 'INACTIVE') {
      throw new ApiError('Your account has been deactivated by an Administrator.', 403);
    }

    const existingProviders = Array.isArray(user.authProviders) ? user.authProviders : [];
    const providers = Array.from(new Set([...existingProviders, providerId]));
    const providersChanged = providers.length !== existingProviders.length;
    const nextRole = superAdmin ? 'ADMIN' : user.role;
    const resolvedFullName = user.fullName || submittedName || displayName || fallbackName;
    const identityChanged =
      user.uid !== uid ||
      user.fullName !== resolvedFullName ||
      user.name !== resolvedFullName ||
      user.role !== nextRole ||
      Boolean(superAdmin && !user.isSuperAdmin) ||
      providersChanged;
    const LOGIN_SYNC_FRESHNESS_MS = 60 * 60_000;
    const loginTimestampStale =
      typeof user.lastLoginAt !== 'number' || now - user.lastLoginAt >= LOGIN_SYNC_FRESHNESS_MS;

    if (identityChanged || loginTimestampStale) {
      const updatedFields: Partial<UserRecord> = {
        ...(user.uid !== uid ? { uid } : {}),
        ...(user.fullName !== resolvedFullName ? { fullName: resolvedFullName } : {}),
        ...(user.name !== resolvedFullName ? { name: resolvedFullName } : {}),
        ...(user.role !== nextRole ? { role: nextRole } : {}),
        ...(superAdmin && !user.isSuperAdmin ? { isSuperAdmin: true } : {}),
        ...(providersChanged ? { authProviders: providers } : {}),
        lastLoginAt: now,
        updatedAt: now,
      };

      try {
        await updateDoc(doc(db, 'users', uid), stripUndefined(updatedFields));
        user = { ...user, ...updatedFields };
      } catch {
        // If a rule restricts updating certain fields (e.g. non-superadmin authProviders),
        // still update basic login metadata or continue with existing record.
        try {
          await updateDoc(doc(db, 'users', uid), {
            lastLoginAt: now,
            updatedAt: now,
          });
          user = { ...user, lastLoginAt: now, updatedAt: now };
        } catch {
          // Non-blocking fallback
        }
      }
    }
  } else {
    const resolvedName = submittedName || displayName || fallbackName;

    if (superAdmin) {
      const adminRecord: Omit<UserRecord, 'passwordHash' | 'passwordSalt'> = {
        id: uid,
        uid,
        email: rawEmail,
        fullName: resolvedName,
        name: resolvedName,
        role: 'ADMIN',
        organization: 'IMA MSN National Council 2026',
        designation: 'National Council Super Administrator',
        accountStatus: 'ACTIVE',
        authProviders: [providerId],
        createdAt: now,
        updatedAt: now,
        lastLoginAt: now,
        isActive: true,
        isBanned: false,
        isSuperAdmin: true,
      };
      try {
        const batch = writeBatch(db);
        batch.set(doc(db, 'users', uid), stripUndefined(adminRecord));
        await batch.commit();
        user = { ...adminRecord, passwordHash: '', passwordSalt: '' };
      } catch (err) {
        handleFirestoreError(err, OperationType.CREATE, `users/${uid}`);
      }
    } else {
      const participantId = genParticipantCode();
      const college = typeof regInput.college === 'string' ? regInput.college.trim() : '';
      const batchYear = typeof regInput.batchYear === 'string' ? regInput.batchYear.trim() : '';
      const mobileNumber =
        typeof regInput.mobileNumber === 'string' ? regInput.mobileNumber.trim() : '';
      const state = typeof regInput.state === 'string' ? regInput.state.trim() : '';
      const studentId =
        typeof regInput.studentId === 'string' && regInput.studentId.trim()
          ? regInput.studentId.trim()
          : undefined;

      const userDocPayload: Omit<UserRecord, 'passwordHash' | 'passwordSalt'> = {
        id: uid,
        uid,
        email: rawEmail,
        fullName: resolvedName,
        name: resolvedName,
        role: 'PARTICIPANT',
        organization: college || 'IMA Medical Students Network',
        ...(college ? { college } : {}),
        ...(batchYear ? { batchYear } : {}),
        participantId,
        accountStatus: 'ACTIVE',
        authProviders: [providerId],
        createdAt: now,
        updatedAt: now,
        lastLoginAt: now,
        isActive: true,
        isBanned: false,
        isSuperAdmin: false,
      };

      const profileDocPayload: ParticipantProfile = {
        id: uid,
        uid,
        participantId,
        fullName: resolvedName,
        email: rawEmail,
        college,
        batchYear,
        state,
        ...(studentId ? { studentId } : {}),
        phoneVerified: false,
        registrationCount: 0,
        sessionCount: 0,
        createdAt: now,
        updatedAt: now,
      };

      try {
        const batch = writeBatch(db);
        batch.set(doc(db, 'users', uid), stripUndefined(userDocPayload));
        batch.set(doc(db, 'participants', uid), stripUndefined(profileDocPayload));
        await batch.commit();
        user = { ...userDocPayload, passwordHash: '', passwordSalt: '' };
      } catch (err) {
        handleFirestoreError(err, OperationType.WRITE, `users/${uid}`);
      }

      // Encrypt & store mobile number exclusively server-side (never falls back to plaintext)
      if (mobileNumber) {
        await saveEncryptedMobile(
          {
            userId: uid,
            mobileNumber,
            state,
            fullName: resolvedName,
            email: rawEmail,
            college,
            batchYear,
            participantId,
            reason: 'registration',
          },
          'encrypt'
        );
      }
    }
  }

  let participantProfile: ParticipantProfile | null = null;
  if (user && user.role === 'PARTICIPANT') {
    try {
      const pRes = await waitForTokenAndRetry(
        fbUser,
        () => getAuthoritativeDoc<ParticipantProfile>(doc(db, 'participants', uid)),
        3,
        forceFreshToken
      );
      if (pRes.exists && pRes.data) {
        participantProfile = pRes.data;
      } else {
        const participantId = user.participantId || genParticipantCode();
        const freshProfile: ParticipantProfile = {
          id: uid,
          uid,
          participantId,
          fullName: user.fullName,
          email: user.email,
          college: user.college ?? user.organization ?? '',
          batchYear: user.batchYear ?? '',
          state: '',
          phoneVerified: false,
          createdAt: now,
          updatedAt: now,
        };
        const batch = writeBatch(db);
        batch.set(doc(db, 'participants', uid), stripUndefined(freshProfile));
        if (!user.participantId) {
          batch.update(doc(db, 'users', uid), { participantId, updatedAt: now });
          user = { ...user, participantId };
        }
        await batch.commit();
        participantProfile = freshProfile;
      }
    } catch (err) {
      handleFirestoreError(err, OperationType.GET, `participants/${uid}`);
    }
  }

  const needsProfileCompletion =
    user!.role === 'PARTICIPANT' &&
    (!participantProfile?.college ||
      !hasStoredMobile(participantProfile) ||
      !participantProfile?.batchYear ||
      !participantProfile?.state);

  return {
    user: toPublicUser(user!),
    participantProfile,
    needsProfileCompletion,
  };
}

export async function updateParticipantProfile(
  uid: string,
  payload: {
    fullName: string;
    mobileNumber?: string;
    college: string;
    batchYear: string;
    state: string;
    studentId?: string;
  }
): Promise<{ user: PublicUser; participantProfile: ParticipantProfile }> {
  const db = getDbOrThrow();

  if (typeof payload.fullName !== 'string' || payload.fullName.trim().length < 2) {
    throw new ApiError('Full name is required (minimum 2 characters).', 400);
  }
  const trimmedMobile = typeof payload.mobileNumber === 'string' ? payload.mobileNumber.trim() : '';
  if (typeof payload.college !== 'string' || payload.college.trim().length < 2) {
    throw new ApiError('Medical college name is required.', 400);
  }
  if (typeof payload.batchYear !== 'string' || !payload.batchYear.trim()) {
    throw new ApiError('Batch year is required.', 400);
  }
  if (typeof payload.state !== 'string' || !payload.state.trim()) {
    throw new ApiError('State / UT is required.', 400);
  }

  try {
    const [uSnap, pSnap] = await Promise.all([
      getDoc(doc(db, 'users', uid)),
      getDoc(doc(db, 'participants', uid)),
    ]);

    if (!uSnap.exists()) {
      throw new ApiError('User account not found.', 404);
    }

    const existingUser = uSnap.data() as UserRecord;
    const existingProfile = pSnap.exists() ? (pSnap.data() as ParticipantProfile) : null;
    if (!trimmedMobile && !hasStoredMobile(existingProfile)) {
      throw new ApiError('Enter a valid 10-digit mobile number or E.164 international number.', 400);
    }

    const participantId =
      existingProfile?.participantId || existingUser.participantId || genParticipantCode();
    const now = Date.now();
    const trimmedName = payload.fullName.trim();
    const trimmedCollege = payload.college.trim();
    const trimmedBatch = payload.batchYear.trim();
    const trimmedState = payload.state.trim();
    const trimmedStudentId = payload.studentId?.trim() || undefined;

    const batch = writeBatch(db);
    batch.update(
      doc(db, 'users', uid),
      stripUndefined({
        fullName: trimmedName,
        name: trimmedName,
        college: trimmedCollege,
        batchYear: trimmedBatch,
        updatedAt: now,
      })
    );

    const updatedProfile: ParticipantProfile = {
      id: existingUser.id,
      uid: existingUser.uid ?? uid,
      participantId,
      fullName: trimmedName,
      email: existingUser.email,
      ...(existingProfile?.mobileEncrypted ? { mobileEncrypted: existingProfile.mobileEncrypted } : {}),
      ...(existingProfile?.mobileLookupHmac ? { mobileLookupHmac: existingProfile.mobileLookupHmac } : {}),
      ...(existingProfile?.mobileLookupVersion ? { mobileLookupVersion: existingProfile.mobileLookupVersion } : {}),
      ...(existingProfile?.mobileLast4 ? { mobileLast4: existingProfile.mobileLast4 } : {}),
      college: trimmedCollege,
      batchYear: trimmedBatch,
      state: trimmedState,
      ...(trimmedStudentId ? { studentId: trimmedStudentId } : {}),
      phoneVerified: existingProfile?.phoneVerified ?? false,
      createdAt: existingProfile?.createdAt ?? existingUser.createdAt,
      updatedAt: now,
    };

    if (pSnap.exists()) {
      batch.update(
        doc(db, 'participants', uid),
        stripUndefined({
          fullName: trimmedName,
          college: trimmedCollege,
          batchYear: trimmedBatch,
          state: trimmedState,
          ...(trimmedStudentId ? { studentId: trimmedStudentId } : { studentId: '' }),
          updatedAt: now,
        })
      );
    } else {
      batch.set(doc(db, 'participants', uid), stripUndefined(updatedProfile));
    }

    await batch.commit();

    // If a new mobile number was supplied, encrypt and store strictly via Worker (fail-closed)
    let finalProfile = updatedProfile;
    if (trimmedMobile) {
      await saveEncryptedMobile(
        {
          userId: uid,
          mobileNumber: trimmedMobile,
          state: trimmedState,
          fullName: trimmedName,
          email: existingUser.email,
          college: trimmedCollege,
          batchYear: trimmedBatch,
          participantId,
          reason: 'self_profile_update',
        },
        'update'
      );
      const refreshedSnap = await getDoc(doc(db, 'participants', uid));
      if (refreshedSnap.exists()) {
        finalProfile = refreshedSnap.data() as ParticipantProfile;
      }
    }

    const updatedUser: UserRecord = {
      ...existingUser,
      fullName: trimmedName,
      name: trimmedName,
      organization: trimmedCollege,
      college: trimmedCollege,
      batchYear: trimmedBatch,
      participantId,
      updatedAt: now,
    };

    return {
      user: toPublicUser(updatedUser),
      participantProfile: finalProfile,
    };
  } catch (err) {
    if (err instanceof ApiError) throw err;
    handleFirestoreError(err, OperationType.UPDATE, `participants/${uid}`);
  }
}

export async function updateDashboardTourCompletion(
  uid: string,
  version: string
): Promise<{ dashboardTourCompletedAt: number; dashboardTourVersion: string }> {
  const db = getDbOrThrow();
  const completedAt = Date.now();
  try {
    await updateDoc(doc(db, 'users', uid), {
      dashboardTourCompletedAt: completedAt,
      dashboardTourVersion: version,
      updatedAt: completedAt,
    });
    return {
      dashboardTourCompletedAt: completedAt,
      dashboardTourVersion: version,
    };
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `users/${uid}`);
  }
}
