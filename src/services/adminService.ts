// ============================================================================
// ADMINISTRATOR CONSOLE SERVICE (FIREBASE SPARK CLIENT SDK)
// Replaces all /api/admin/* routes with direct Cloud Firestore operations and
// secondary-app Firebase Auth provisioning + client-side CSV exports.
//
// Spark Architecture Tradeoff:
// Creating a user via Admin Dashboard calls `provisionAuthUserViaSecondaryApp`
// so the Admin stays logged in. Because Firebase Spark has no Admin SDK,
// updating/deleting existing user passwords or Firebase Auth records for another
// user must use Password Reset emails or Firebase Console -> Authentication,
// while banning/deleting in Firestore immediately blocks portal access via Rules.
// ============================================================================

import {
  collection,
  doc,
  documentId,
  getDoc,
  getDocs,
  limit,
  orderBy,
  query,
  startAfter,
  where,
  writeBatch,
  type DocumentData,
  type DocumentReference,
  type Query,
  type WriteBatch,
} from 'firebase/firestore';
import { generateCsv } from '../../shared/csv';
import { parseAndValidateFlyerUrl } from '../../shared/flyerUrl';
import { DEFAULT_INTEGRITY_POLICY } from '../../shared/integrity';
import { getIntegrityPolicyForSecurityMode } from '../../shared/integrity';
import { formatMaskedMobile } from '../../shared/mobilePii';
import { arePhotoCropsEqual, normalizePhotoCrop } from '../../shared/photoCrop';
import { evaluateExamReadiness } from '../../shared/readiness';
import { batchDecryptMobilesPaginated, saveEncryptedMobile } from './piiService';
import type {
  AdminOverviewStats,
  AdminUserDirectoryEntry,
  AdminUsersPageResponse,
  AuditLogRecord,
  ExaminationConfig,
  ExaminationSecurityMode,
  FlyerMetadata,
  PaginatedResponse,
  ParticipantProfile,
  PublicUser,
  QuizEvent,
  QuizReportRecord,
  QuizStatus,
  ReadinessResult,
  RegistrationRecord,
  UserDirectoryCounts,
  UserRecord,
  UserRole,
} from '../../shared/types';
import { ApiError, triggerCsvDownload } from '../lib/api';
import { handleFirestoreError, OperationType } from '../lib/firebase';
import { provisionAuthUserViaSecondaryApp } from '../lib/firebaseAuth';
import { cachedFetch, invalidateCache } from '../lib/requestCache';
import { workerPost } from '../lib/workerClient';
import {
  buildAuditLogEntry,
  deleteDocsInBatches,
  fetchDocsByIds,
  genId,
  genParticipantCode,
  getDbOrThrow,
  getQuizByIdOrThrow,
  isSuperAdminEmail,
  paginateArray,
  safeCountQuery,
  stripUndefined,
  toPublicUser,
  withIndexFallback,
} from './firestoreCore';
import { invalidatePlatformStatusCache } from './authService';
import { buildSummaryReadiness } from './quizCatalogService';

export interface EnrichedAdminQuiz extends QuizEvent {
  questionCount: number;
  registrationCount: number;
  activeSessionCount: number;
  submittedSessionCount: number;
  readiness: ReadinessResult;
}

function createDefaultExamConfig(
  durationMinutes: number,
  securityMode: ExaminationSecurityMode = 'ENHANCED'
): ExaminationConfig {
  const totalSec = Math.max(60, Math.round(durationMinutes * 60));
  const integrityPolicy = getIntegrityPolicyForSecurityMode(securityMode);
  return {
    mode: 'SYNCHRONIZED',
    securityMode,
    totalDurationSeconds: totalSec,
    defaultQuestionTimerSeconds: 45,
    randomizeQuestions: false,
    randomizeOptions: false,
    allowRevisiting: securityMode !== 'STRICT',
    allowMultipleAttempts: false,
    autoSubmitOnDeadline: true,
    answerDisclosurePolicy: 'AFTER_RESULT_APPROVAL',
    showScoreAfterApproval: true,
    showLiveLeaderboard: false,
    leaderboardEnabled: true,
    tieBreakers: ['TOTAL_RESPONSE_TIME_ASC', 'CORRECT_COUNT_DESC', 'EARLIER_SUBMISSION_ASC'],
    scoring: {
      defaultCorrectMarks: 4,
      defaultIncorrectMarks: 0,
      negativeMarkingEnabled: false,
      negativeMarkValue: 1,
      timeBonusEnabled: false,
      timeBonusFormula: 'LINEAR_DECAY',
      minScoreLimit: 0,
      maxScoreLimit: null,
    },
    integrityPolicy,
    synchronizedCurrentQuestionIndex: 0,
    synchronizedQuestionStartedAt: null,
  };
}

const ADMIN_OVERVIEW_COUNTS_KEY = 'admin:overview_counts';
const ADMIN_OVERVIEW_QUIZ_COUNTS_KEY = 'admin:overview_quiz_counts';
const ADMIN_USER_COUNTS_KEY = 'admin:user_directory_counts';
const ADMIN_QUIZ_MASTERS_KEY = 'admin:quiz_masters';
const ADMIN_COUNTS_TTL_MS = 60 * 1000;
const QUIZ_TITLE_CACHE_TTL_MS = 5 * 60 * 1000;

const quizTitleCache = new Map<string, { title: string; expiresAt: number }>();

function invalidateQuizTitleCache(quizId?: string): void {
  if (quizId) {
    quizTitleCache.delete(quizId);
    return;
  }
  quizTitleCache.clear();
}

export function clearAdminCaches(): void {
  invalidateCache('admin:');
  invalidateQuizTitleCache();
}

export async function getAdminOverviewStats(
  prefetchedQuizzes?: Array<Pick<QuizEvent, 'status'>>,
  options?: { forceRefresh?: boolean }
): Promise<AdminOverviewStats> {
  const db = getDbOrThrow();
  try {
    const [quizCounts, secondaryCounts] = await Promise.all([
      prefetchedQuizzes
        ? Promise.resolve({
            totalQuizzes: prefetchedQuizzes.length,
            upcomingQuizzes: prefetchedQuizzes.filter((q) =>
              q.status === 'PUBLISHED' || q.status === 'READY'
            ).length,
            activeQuizzes: prefetchedQuizzes.filter((q) =>
              q.status === 'LIVE' || q.status === 'PAUSED'
            ).length,
            completedQuizzes: prefetchedQuizzes.filter((q) =>
              q.status === 'COMPLETED' || q.status === 'ARCHIVED'
            ).length,
            quizzesUnderPreparation: prefetchedQuizzes.filter((q) =>
              q.status === 'DRAFT' || q.status === 'PREPARATION'
            ).length,
          })
        : cachedFetch(
            ADMIN_OVERVIEW_QUIZ_COUNTS_KEY,
            ADMIN_COUNTS_TTL_MS,
            async () => {
              const [
                totalQuizzes,
                upcomingQuizzes,
                activeQuizzes,
                completedQuizzes,
                quizzesUnderPreparation,
              ] = await Promise.all([
                safeCountQuery(collection(db, 'quizzes')),
                safeCountQuery(
                  query(collection(db, 'quizzes'), where('status', 'in', ['PUBLISHED', 'READY']))
                ),
                safeCountQuery(
                  query(collection(db, 'quizzes'), where('status', 'in', ['LIVE', 'PAUSED']))
                ),
                safeCountQuery(
                  query(collection(db, 'quizzes'), where('status', 'in', ['COMPLETED', 'ARCHIVED']))
                ),
                safeCountQuery(
                  query(collection(db, 'quizzes'), where('status', 'in', ['DRAFT', 'PREPARATION']))
                ),
              ]);
              return {
                totalQuizzes,
                upcomingQuizzes,
                activeQuizzes,
                completedQuizzes,
                quizzesUnderPreparation,
              };
            },
            { forceRefresh: options?.forceRefresh }
          ),
      cachedFetch(
        ADMIN_OVERVIEW_COUNTS_KEY,
        ADMIN_COUNTS_TTL_MS,
        async () => {
          const [registeredParticipants, resultsAwaitingApproval, totalUsers] = await Promise.all([
            safeCountQuery(collection(db, 'participants')),
            safeCountQuery(
              query(collection(db, 'quiz_reports'), where('approvalStatus', '==', 'AWAITING_APPROVAL'))
            ),
            safeCountQuery(collection(db, 'users')),
          ]);
          return { registeredParticipants, resultsAwaitingApproval, totalUsers };
        },
        { forceRefresh: options?.forceRefresh }
      ),
    ]);

    return {
      ...quizCounts,
      ...secondaryCounts,
    };
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, 'quizzes');
  }
}

export async function listQuizMasters(options?: { forceRefresh?: boolean }): Promise<PublicUser[]> {
  return cachedFetch(
    ADMIN_QUIZ_MASTERS_KEY,
    ADMIN_COUNTS_TTL_MS,
    async () => {
      const db = getDbOrThrow();
      try {
        const snap = await getDocs(
          query(collection(db, 'users'), where('role', '==', 'QUIZ_MASTER'), limit(200))
        );
        return snap.docs.map((d) => toPublicUser(d.data() as UserRecord));
      } catch (err) {
        handleFirestoreError(err, OperationType.LIST, 'users?role=QUIZ_MASTER');
      }
    },
    { forceRefresh: options?.forceRefresh }
  );
}

async function getUserDirectoryCounts(
  db: ReturnType<typeof getDbOrThrow>,
  options?: { forceRefresh?: boolean }
): Promise<UserDirectoryCounts> {
  return cachedFetch(
    ADMIN_USER_COUNTS_KEY,
    ADMIN_COUNTS_TTL_MS,
    async () => {
      const [total, admins, quizMasters, participants, banned] = await Promise.all([
        safeCountQuery(collection(db, 'users')),
        safeCountQuery(query(collection(db, 'users'), where('role', '==', 'ADMIN'))),
        safeCountQuery(query(collection(db, 'users'), where('role', '==', 'QUIZ_MASTER'))),
        safeCountQuery(query(collection(db, 'users'), where('role', '==', 'PARTICIPANT'))),
        safeCountQuery(query(collection(db, 'users'), where('isBanned', '==', true))),
      ]);
      return { total, admins, quizMasters, participants, banned };
    },
    { forceRefresh: options?.forceRefresh }
  );
}

export async function listAdminUsersPage(options?: {
  role?: UserRole;
  status?: 'ACTIVE' | 'BANNED';
  limit?: number;
  cursor?: string | null;
}): Promise<AdminUsersPageResponse> {
  const db = getDbOrThrow();
  const pageLimit = Math.max(1, Math.min(100, options?.limit ?? 25));
  const cursor = options?.cursor ?? null;

  try {
    const [page, counts] = await Promise.all([
      withIndexFallback<PaginatedResponse<UserRecord>>(
        async () => {
          let q: Query<DocumentData> = collection(db, 'users');
          if (options?.role) q = query(q, where('role', '==', options.role));
          if (options?.status === 'BANNED') {
            q = query(q, where('isBanned', '==', true));
          } else if (options?.status === 'ACTIVE') {
            q = query(q, where('isBanned', '==', false), where('isActive', '==', true));
          }

          q = query(q, orderBy('createdAt', 'desc'), orderBy(documentId(), 'desc'));

          if (cursor) {
            const cursorDoc = await getDoc(doc(db, 'users', cursor));
            if (cursorDoc.exists()) {
              q = query(q, startAfter(cursorDoc));
            }
          }

          const snap = await getDocs(query(q, limit(pageLimit + 1)));
          const hasMore = snap.docs.length > pageLimit;
          const items = snap.docs.slice(0, pageLimit).map((d) => d.data() as UserRecord);
          return {
            items,
            nextCursor: hasMore && items.length > 0 ? items[items.length - 1].id : null,
            hasMore,
          };
        },
        async () => {
          let q: Query<DocumentData> = collection(db, 'users');
          if (options?.role) q = query(q, where('role', '==', options.role));
          if (options?.status === 'BANNED') q = query(q, where('isBanned', '==', true));
          const snap = await getDocs(query(q, limit(300)));
          const filtered = snap.docs
            .map((d) => d.data() as UserRecord)
            .filter((u) => {
              if (options?.status === 'ACTIVE' && (u.isBanned || !u.isActive)) return false;
              return true;
            })
            .sort((a, b) => b.createdAt - a.createdAt || b.id.localeCompare(a.id));
          return paginateArray(filtered, pageLimit, cursor);
        }
      ),
      getUserDirectoryCounts(db),
    ]);

    const participantIds = page.items.filter((u) => u.role === 'PARTICIPANT').map((u) => u.id);
    const participantMap = await fetchDocsByIds<ParticipantProfile>(
      db,
      'participants',
      participantIds
    );

    const entries: AdminUserDirectoryEntry[] = page.items.map((u) => {
      if (u.role !== 'PARTICIPANT') {
        return {
          ...toPublicUser(u),
          isSuperAdmin: Boolean(isSuperAdminEmail(u.email)),
          participantProfile: null,
          registrationCount: 0,
          sessionCount: 0,
        };
      }
      const pData = participantMap.get(u.id) ?? null;
      return {
        ...toPublicUser(u),
        isSuperAdmin: Boolean(isSuperAdminEmail(u.email)),
        participantProfile: pData,
        registrationCount: typeof pData?.registrationCount === 'number' ? pData.registrationCount : 0,
        sessionCount: typeof pData?.sessionCount === 'number' ? pData.sessionCount : 0,
      };
    });

    return {
      items: entries,
      nextCursor: page.nextCursor,
      hasMore: page.hasMore,
      counts,
    };
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, 'users');
  }
}

export async function createAdminUser(
  payload: {
    fullName: string;
    email: string;
    password: string;
    role: UserRole;
    organization?: string;
    designation?: string;
    mobileNumber?: string;
    college?: string;
    batchYear?: string;
    state?: string;
    studentId?: string;
  },
  actor: PublicUser
): Promise<AdminUserDirectoryEntry> {
  const db = getDbOrThrow();

  const validRoles: UserRole[] = ['ADMIN', 'QUIZ_MASTER', 'PARTICIPANT'];
  if (!validRoles.includes(payload.role)) {
    throw new ApiError('Select a valid role (ADMIN, QUIZ_MASTER, or PARTICIPANT).', 400);
  }
  const actorIsSuperAdmin = isSuperAdminEmail(actor.email);
  if (payload.role === 'ADMIN' && !actorIsSuperAdmin) {
    throw new ApiError('Only the Super Administrator may create Admin accounts.', 403);
  }
  if (!payload.fullName || payload.fullName.trim().length < 2) {
    throw new ApiError('Full name is required (minimum 2 characters).', 400);
  }
  const normEmail = (payload.email ?? '').trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normEmail)) {
    throw new ApiError('Enter a valid email address.', 400);
  }
  if (!payload.password || payload.password.length < 6) {
    throw new ApiError('Password must be at least 6 characters.', 400);
  }

  try {
    const existingSnap = await getDocs(
      query(collection(db, 'users'), where('email', '==', normEmail), limit(1))
    );
    if (!existingSnap.empty) {
      throw new ApiError('A user with this email already exists.', 409);
    }

    // Create real Firebase Auth Email/Password user non-disruptively using secondary app
    const provisioned = await provisionAuthUserViaSecondaryApp(
      normEmail,
      payload.password,
      payload.fullName.trim()
    );

    const now = Date.now();
    const typedRole = payload.role;
    const userId = provisioned.uid;
    const participantCode = typedRole === 'PARTICIPANT' ? genParticipantCode() : undefined;

    const userDoc: Omit<UserRecord, 'passwordHash' | 'passwordSalt'> = {
      id: userId,
      uid: userId,
      email: normEmail,
      fullName: payload.fullName.trim(),
      name: payload.fullName.trim(),
      role: typedRole,
      organization:
        payload.organization?.trim() || payload.college?.trim() || 'IMA MSN National Council 2026',
      designation:
        payload.designation?.trim() ||
        (typedRole === 'ADMIN'
          ? 'Administrator'
          : typedRole === 'QUIZ_MASTER'
            ? 'Quiz Master'
            : undefined),
      ...(participantCode ? { participantId: participantCode } : {}),
      accountStatus: 'ACTIVE',
      authProviders: ['password'],
      createdAt: now,
      updatedAt: now,
      isActive: true,
      isBanned: false,
      bannedAt: null,
      bannedBy: null,
      isSuperAdmin: isSuperAdminEmail(normEmail),
    };

    let profile: ParticipantProfile | null = null;
    const auditEntry = buildAuditLogEntry(db, {
      actorId: actor.id,
      actorName: actor.fullName,
      actorRole: actor.role,
      action: typedRole === 'QUIZ_MASTER' ? 'QUIZ_MASTER_CREATED' : 'USER_CREATED',
      targetType: 'USER',
      targetId: userId,
      summary: `Created ${typedRole} account for ${userDoc.fullName} (${normEmail})`,
      timestamp: now,
    });

    const batch = writeBatch(db);
    batch.set(doc(db, 'users', userId), stripUndefined(userDoc));
    if (typedRole === 'PARTICIPANT' && participantCode) {
      profile = {
        id: userId,
        uid: userId,
        participantId: participantCode,
        fullName: userDoc.fullName,
        email: normEmail,
        college: payload.college?.trim() || userDoc.organization || 'IMA Medical Students Network',
        batchYear: payload.batchYear?.trim() || '2024',
        state: payload.state?.trim() || 'Not Specified',
        ...(payload.studentId?.trim() ? { studentId: payload.studentId.trim() } : {}),
        phoneVerified: false,
        registrationCount: 0,
        sessionCount: 0,
        createdAt: now,
        updatedAt: now,
      };
      batch.set(doc(db, 'participants', userId), stripUndefined(profile));
    }
    batch.set(auditEntry.ref, auditEntry.data);
    await batch.commit();

    if (typedRole === 'PARTICIPANT' && payload.mobileNumber?.trim()) {
      await saveEncryptedMobile(
        {
          userId,
          mobileNumber: payload.mobileNumber.trim(),
          state: profile?.state,
          fullName: userDoc.fullName,
          email: normEmail,
          college: profile?.college,
          batchYear: profile?.batchYear,
          participantId: participantCode,
          reason: 'admin_create_user',
        },
        'encrypt'
      );
      const refreshed = await getDoc(doc(db, 'participants', userId));
      if (refreshed.exists()) {
        profile = refreshed.data() as ParticipantProfile;
      }
    }

    invalidateCache('admin:');

    return {
      ...toPublicUser({ ...userDoc, passwordHash: '', passwordSalt: '' }),
      participantProfile: profile,
      registrationCount: 0,
      sessionCount: 0,
    };
  } catch (err) {
    if (err instanceof ApiError) throw err;
    if (err instanceof Error && !err.message.includes('Firestore Error:')) {
      throw new ApiError(err.message, 400);
    }
    handleFirestoreError(err, OperationType.CREATE, 'users');
  }
}

export async function updateAdminUser(
  userId: string,
  payload: {
    fullName?: string;
    email?: string;
    role?: UserRole;
    organization?: string;
    designation?: string;
    isActive?: boolean;
    mobileNumber?: string;
    college?: string;
    batchYear?: string;
    state?: string;
    studentId?: string;
  },
  actor: PublicUser
): Promise<AdminUserDirectoryEntry> {
  const db = getDbOrThrow();

  try {
    const uSnap = await getDoc(doc(db, 'users', userId));
    if (!uSnap.exists()) throw new ApiError('User not found.', 404);
    const target = uSnap.data() as UserRecord;
    const targetIsSuperAdmin = isSuperAdminEmail(target.email);
    const actorIsSuperAdmin = isSuperAdminEmail(actor.email);

    const validRoles: UserRole[] = ['ADMIN', 'QUIZ_MASTER', 'PARTICIPANT'];
    const nextRole =
      payload.role && validRoles.includes(payload.role) ? payload.role : target.role;

    if ((targetIsSuperAdmin || target.role === 'ADMIN' || nextRole === 'ADMIN') && !actorIsSuperAdmin) {
      throw new ApiError('Only the Super Administrator may modify Administrator accounts or roles.', 403);
    }
    if (targetIsSuperAdmin && nextRole !== 'ADMIN') {
      throw new ApiError('Super Administrator role cannot be changed.', 403);
    }
    if (targetIsSuperAdmin && payload.isActive === false) {
      throw new ApiError('Super Administrator account cannot be deactivated.', 403);
    }
    if (target.role === 'ADMIN' && (nextRole !== 'ADMIN' || payload.isActive === false)) {
      const adminsSnap = await getDocs(
        query(collection(db, 'users'), where('role', '==', 'ADMIN'), limit(20))
      );
      const remainingActiveAdmins = adminsSnap.docs.filter((d) => {
        if (d.id === target.id) return false;
        const data = d.data() as UserRecord;
        return data.isActive !== false && !data.isBanned;
      });
      if (remainingActiveAdmins.length === 0) {
        throw new ApiError('Cannot demote or deactivate the last active Administrator account.', 409);
      }
    }

    let nextEmail = target.email;
    if (typeof payload.email === 'string' && payload.email.trim()) {
      const candidate = payload.email.trim().toLowerCase();
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(candidate)) {
        throw new ApiError('Enter a valid email address.', 400);
      }
      if (targetIsSuperAdmin && candidate !== target.email.toLowerCase()) {
        throw new ApiError('Super Administrator email cannot be reassigned.', 403);
      }
      if (candidate !== target.email.toLowerCase()) {
        const conflict = await getDocs(
          query(collection(db, 'users'), where('email', '==', candidate), limit(1))
        );
        if (!conflict.empty && conflict.docs[0].id !== target.id) {
          throw new ApiError('Another user already uses this email address.', 409);
        }
        nextEmail = candidate;
      }
    }

    const now = Date.now();
    const nextParticipantId =
      nextRole === 'PARTICIPANT'
        ? target.participantId || genParticipantCode()
        : target.participantId;
    const nextIsActive = typeof payload.isActive === 'boolean' ? payload.isActive : target.isActive;
    const nextFullName =
      typeof payload.fullName === 'string' && payload.fullName.trim().length >= 2
        ? payload.fullName.trim()
        : target.fullName;

    const updatedUser: UserRecord = {
      ...target,
      fullName: nextFullName,
      name: nextFullName,
      email: nextEmail,
      role: nextRole,
      organization:
        typeof payload.organization === 'string' ? payload.organization.trim() : target.organization,
      designation:
        typeof payload.designation === 'string' ? payload.designation.trim() : target.designation,
      participantId: nextParticipantId,
      isActive: nextIsActive,
      accountStatus: target.isBanned ? 'BANNED' : nextIsActive ? 'ACTIVE' : 'INACTIVE',
      updatedAt: now,
    };

    const pSnap = await getDoc(doc(db, 'participants', target.id));
    let profile = pSnap.exists() ? (pSnap.data() as ParticipantProfile) : null;

    const auditEntry = buildAuditLogEntry(db, {
      actorId: actor.id,
      actorName: actor.fullName,
      actorRole: actor.role,
      action: 'USER_UPDATED',
      targetType: 'USER',
      targetId: updatedUser.id,
      summary: `Updated user ${updatedUser.fullName} (${updatedUser.email}, role: ${updatedUser.role})`,
      timestamp: now,
    });

    const batch = writeBatch(db);
    batch.set(doc(db, 'users', target.id), stripUndefined(updatedUser));
    if (nextRole === 'PARTICIPANT') {
      const resolvedParticipantId = nextParticipantId || genParticipantCode();
      const resolvedCollege =
        payload.college?.trim() ||
        profile?.college ||
        updatedUser.organization ||
        'IMA Medical Students Network';
      const resolvedBatchYear = payload.batchYear?.trim() || profile?.batchYear || '2024';
      const resolvedState = payload.state?.trim() || profile?.state || 'Not Specified';
      const resolvedStudentId =
        typeof payload.studentId === 'string'
          ? payload.studentId.trim() || undefined
          : profile?.studentId;

      if (profile) {
        // Use update() on existing participant docs so counters and untouched
        // Worker-managed/legacy fields (such as mobileNumber) are preserved
        // and never trigger Firestore protected-field deletion rules.
        const participantPatch: Partial<ParticipantProfile> = {
          participantId: resolvedParticipantId,
          fullName: updatedUser.fullName,
          email: updatedUser.email,
          college: resolvedCollege,
          batchYear: resolvedBatchYear,
          state: resolvedState,
          ...(resolvedStudentId !== undefined ? { studentId: resolvedStudentId } : {}),
          updatedAt: now,
        };
        batch.update(doc(db, 'participants', target.id), stripUndefined(participantPatch));
        profile = {
          ...profile,
          ...participantPatch,
        };
      } else {
        profile = {
          id: target.id,
          uid: target.uid ?? target.id,
          participantId: resolvedParticipantId,
          fullName: updatedUser.fullName,
          email: updatedUser.email,
          college: resolvedCollege,
          batchYear: resolvedBatchYear,
          state: resolvedState,
          ...(resolvedStudentId ? { studentId: resolvedStudentId } : {}),
          phoneVerified: false,
          registrationCount: 0,
          sessionCount: 0,
          createdAt: target.createdAt,
          updatedAt: now,
        };
        batch.set(doc(db, 'participants', target.id), stripUndefined(profile));
      }
    }
    batch.set(auditEntry.ref, auditEntry.data);
    await batch.commit();

    if (nextRole === 'PARTICIPANT' && payload.mobileNumber?.trim()) {
      await saveEncryptedMobile(
        {
          userId: target.id,
          mobileNumber: payload.mobileNumber.trim(),
          state: profile?.state,
          fullName: updatedUser.fullName,
          email: updatedUser.email,
          college: profile?.college,
          batchYear: profile?.batchYear,
          participantId: profile?.participantId,
          reason: 'admin_update_user',
        },
        'update'
      );
      const refreshed = await getDoc(doc(db, 'participants', target.id));
      if (refreshed.exists()) {
        profile = refreshed.data() as ParticipantProfile;
      }
    }

    invalidateCache('admin:');

    const regCount =
      updatedUser.role === 'PARTICIPANT' && typeof profile?.registrationCount === 'number'
        ? profile.registrationCount
        : 0;
    const sessCount =
      updatedUser.role === 'PARTICIPANT' && typeof profile?.sessionCount === 'number'
        ? profile.sessionCount
        : 0;

    return {
      ...toPublicUser(updatedUser),
      participantProfile: profile,
      registrationCount: regCount,
      sessionCount: sessCount,
    };
  } catch (err) {
    if (err instanceof ApiError) throw err;
    handleFirestoreError(err, OperationType.UPDATE, `users/${userId}`);
  }
}

export interface AdminBanUserResponse {
  user: PublicUser;
  authSyncStatus: 'disabled' | 'enabled' | 'preserved_disabled' | 'not_found' | 'unchanged';
}

export async function banOrUnbanAdminUser(
  userId: string,
  banned: boolean,
  reason: string | undefined,
  _actor: PublicUser
): Promise<AdminBanUserResponse> {
  const result = await workerPost<AdminBanUserResponse>(
    `/api/admin/users/${encodeURIComponent(userId)}/ban`,
    {
      banned,
      ...(banned && reason?.trim() ? { reason: reason.trim() } : {}),
    }
  );
  invalidateCache(ADMIN_USER_COUNTS_KEY);
  return result;
}

export interface AdminDeleteUserResponse {
  deleted: boolean;
  userId: string;
  authDeleted: boolean;
  authAlreadyMissing: boolean;
  deletedDependentCount: number;
}

export async function deleteAdminUser(
  userId: string,
  _actor: PublicUser
): Promise<AdminDeleteUserResponse> {
  let nextCollection: string | null = null;
  let nextCursor: string | null = null;
  let totalDeletedDependents = 0;
  let authAlreadyMissing = false;
  let authDeleted = false;
  const maxIterations = 50;

  for (let i = 0; i < maxIterations; i += 1) {
    const res: {
      deleted: boolean;
      userId: string;
      authDeleted: boolean;
      authAlreadyMissing: boolean;
      deletedDependentCount: number;
      hasMore: boolean;
      nextCollection: string | null;
      nextCursor: string | null;
    } = await workerPost(`/api/admin/users/${encodeURIComponent(userId)}/delete`, {
      ...(nextCollection ? { nextCollection } : {}),
      ...(nextCursor ? { nextCursor } : {}),
    });
    totalDeletedDependents += res.deletedDependentCount ?? 0;
    authAlreadyMissing = authAlreadyMissing || Boolean(res.authAlreadyMissing);
    authDeleted = authDeleted || Boolean(res.authDeleted);
    if (!res.hasMore) {
      clearAdminCaches();
      return {
        deleted: Boolean(res.deleted),
        userId: res.userId,
        authDeleted,
        authAlreadyMissing,
        deletedDependentCount: totalDeletedDependents,
      };
    }
    nextCollection = res.nextCollection;
    nextCursor = res.nextCursor;
  }

  clearAdminCaches();
  throw new ApiError(
    'User deletion paused because too many dependent records remain. Retry to continue cleanup.',
    409
  );
}

export async function listAdminQuizzes(): Promise<EnrichedAdminQuiz[]> {
  const db = getDbOrThrow();
  try {
    const quizzes = await withIndexFallback(
      async () => {
        const snap = await getDocs(
          query(collection(db, 'quizzes'), orderBy('updatedAt', 'desc'), limit(50))
        );
        return snap.docs.map((d) => d.data() as QuizEvent);
      },
      async () => {
        const snap = await getDocs(query(collection(db, 'quizzes'), limit(50)));
        return snap.docs
          .map((d) => d.data() as QuizEvent)
          .sort((a, b) => b.updatedAt - a.updatedAt);
      }
    );

    return await Promise.all(
      quizzes.map(async (quiz) => {
        const [questionCount, registrationCount, activeSessionCount, submittedSessionCount] =
          await Promise.all([
            typeof quiz.questionCount === 'number'
              ? Promise.resolve(quiz.questionCount)
              : safeCountQuery(query(collection(db, 'questions'), where('quizId', '==', quiz.id))),
            typeof quiz.registeredCount === 'number'
              ? Promise.resolve(quiz.registeredCount)
              : safeCountQuery(
                  query(
                    collection(db, 'registrations'),
                    where('quizId', '==', quiz.id),
                    where('status', '==', 'REGISTERED')
                  )
                ),
            typeof quiz.activeSessionCount === 'number'
              ? Promise.resolve(quiz.activeSessionCount)
              : safeCountQuery(
                  query(
                    collection(db, 'quiz_sessions'),
                    where('quizId', '==', quiz.id),
                    where('status', '==', 'IN_PROGRESS')
                  )
                ),
            typeof quiz.submittedSessionCount === 'number'
              ? Promise.resolve(quiz.submittedSessionCount)
              : safeCountQuery(
                  query(
                    collection(db, 'quiz_sessions'),
                    where('quizId', '==', quiz.id),
                    where('status', 'in', ['SUBMITTED', 'AUTO_SUBMITTED'])
                  )
                ),
          ]);
        return {
          ...quiz,
          questionCount,
          registrationCount,
          activeSessionCount,
          submittedSessionCount,
          readiness: buildSummaryReadiness(quiz, questionCount),
        };
      })
    );
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, 'quizzes');
  }
}

export async function createQuizEvent(
  body: Record<string, unknown>,
  actor: PublicUser
): Promise<QuizEvent> {
  const db = getDbOrThrow();
  const title = typeof body.title === 'string' ? body.title.trim() : '';
  if (title.length < 3) {
    throw new ApiError('Event title must be at least 3 characters.', 400);
  }

  const durationMinutes = Number(body.durationMinutes) > 0 ? Number(body.durationMinutes) : 30;
  const participantCapacity =
    Number(body.participantCapacity) > 0 ? Math.floor(Number(body.participantCapacity)) : 500;

  let flyer: FlyerMetadata | null = null;
  if (typeof body.flyerUrl === 'string' && body.flyerUrl.trim()) {
    const parsed = parseAndValidateFlyerUrl(body.flyerUrl);
    if (!parsed.isValid) throw new ApiError(parsed.error ?? 'Invalid flyer URL.', 400);
    if (parsed.sourceType !== 'NONE') {
      const normalizedCrop = normalizePhotoCrop(body.flyerCrop);
      flyer = {
        originalUrl: parsed.originalUrl,
        displayUrl: parsed.displayUrl,
        ...(parsed.fallbackUrl ? { fallbackUrl: parsed.fallbackUrl } : {}),
        sourceType: parsed.sourceType,
        ...(parsed.driveFileId ? { driveFileId: parsed.driveFileId } : {}),
        ...(normalizedCrop ? { crop: normalizedCrop } : {}),
        updatedAt: Date.now(),
        updatedBy: actor.id,
      };
    }
  }

  const now = Date.now();
  const initialStatus: QuizStatus =
    body.status === 'PUBLISHED' ||
    body.status === 'READY' ||
    body.status === 'PREPARATION' ||
    body.status === 'DRAFT'
      ? body.status
      : 'DRAFT';

  const assignedIds = Array.isArray(body.assignedQuizMasterIds)
    ? body.assignedQuizMasterIds.filter((id): id is string => typeof id === 'string')
    : [];

  const requestedSecurityMode: ExaminationSecurityMode =
    body.securityMode === 'STANDARD' ||
    body.securityMode === 'ENHANCED' ||
    body.securityMode === 'STRICT'
      ? body.securityMode
      : 'ENHANCED';

  const quiz: QuizEvent = {
    id: genId('quiz'),
    title,
    shortDescription: typeof body.shortDescription === 'string' ? body.shortDescription.trim() : '',
    detailedDescription:
      typeof body.detailedDescription === 'string' ? body.detailedDescription.trim() : '',
    organizingCommittee:
      typeof body.organizingCommittee === 'string' && body.organizingCommittee.trim()
        ? body.organizingCommittee.trim()
        : 'IMA MSN National Council 2026',
    category: typeof body.category === 'string' ? body.category.trim() : 'General Medical Quiz',
    competitionScope:
      body.competitionScope === 'STATE_LEVEL' || body.competitionScope === 'INTERCOLLEGE'
        ? body.competitionScope
        : 'NATIONAL_COUNCIL',
    eligibilityCriteria:
      typeof body.eligibilityCriteria === 'string' ? body.eligibilityCriteria.trim() : '',
    targetAudience: typeof body.targetAudience === 'string' ? body.targetAudience.trim() : '',
    collegeRestrictions:
      typeof body.collegeRestrictions === 'string' ? body.collegeRestrictions.trim() : '',
    yearRestrictions:
      typeof body.yearRestrictions === 'string' ? body.yearRestrictions.trim() : '',
    registrationOpensAt:
      typeof body.registrationOpensAt === 'string' ? body.registrationOpensAt.trim() : '',
    registrationClosesAt:
      typeof body.registrationClosesAt === 'string' ? body.registrationClosesAt.trim() : '',
    registrationOpen: Boolean(body.registrationOpen ?? initialStatus === 'PUBLISHED'),
    quizStartsAt: typeof body.quizStartsAt === 'string' ? body.quizStartsAt.trim() : '',
    durationMinutes,
    participantCapacity,
    registeredCount: 0,
    questionCount: 0,
    activeSessionCount: 0,
    submittedSessionCount: 0,
    contactName: typeof body.contactName === 'string' ? body.contactName.trim() : '',
    contactEmail: typeof body.contactEmail === 'string' ? body.contactEmail.trim() : '',
    contactPhone: typeof body.contactPhone === 'string' ? body.contactPhone.trim() : '',
    instructions:
      typeof body.instructions === 'string' && body.instructions.trim()
        ? body.instructions.trim()
        : 'Read every question carefully. Keep the examination window in fullscreen and do not switch tabs during the test.',
    termsAndConditions:
      typeof body.termsAndConditions === 'string' ? body.termsAndConditions.trim() : '',
    flyer,
    status: initialStatus,
    resultApprovalStatus: 'NOT_PREPARED',
    assignedQuizMasterIds: assignedIds,
    config: createDefaultExamConfig(durationMinutes, requestedSecurityMode),
    startedAt: null,
    pausedAt: null,
    endedAt: null,
    createdBy: actor.id,
    createdAt: now,
    updatedAt: now,
  };

  try {
    const batch = writeBatch(db);
    batch.set(doc(db, 'quizzes', quiz.id), stripUndefined(quiz));
    const createdAudit = buildAuditLogEntry(db, {
      actorId: actor.id,
      actorName: actor.fullName,
      actorRole: actor.role,
      action: 'QUIZ_CREATED',
      targetType: 'QUIZ',
      targetId: quiz.id,
      summary: `Created quiz event "${quiz.title}" (${quiz.status})`,
      timestamp: now,
    });
    batch.set(createdAudit.ref, createdAudit.data);
    if (flyer) {
      const flyerAudit = buildAuditLogEntry(db, {
        actorId: actor.id,
        actorName: actor.fullName,
        actorRole: actor.role,
        action: 'FLYER_UPDATED',
        targetType: 'QUIZ',
        targetId: quiz.id,
        summary: `Attached ${flyer.sourceType} flyer to "${quiz.title}"`,
        timestamp: now,
      });
      batch.set(flyerAudit.ref, flyerAudit.data);
    }
    await batch.commit();
    invalidateCache(ADMIN_OVERVIEW_COUNTS_KEY);
    invalidateCache(ADMIN_OVERVIEW_QUIZ_COUNTS_KEY);
    invalidatePlatformStatusCache();
    quizTitleCache.set(quiz.id, {
      title: quiz.title,
      expiresAt: Date.now() + QUIZ_TITLE_CACHE_TTL_MS,
    });
    return quiz;
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, `quizzes/${quiz.id}`);
  }
}

export async function updateQuizEvent(
  quizId: string,
  body: Record<string, unknown>,
  actor: PublicUser
): Promise<QuizEvent> {
  const db = getDbOrThrow();
  const quiz = await getQuizByIdOrThrow(quizId);

  const prevStatus = quiz.status;
  const prevFlyerUrl = quiz.flyer?.originalUrl ?? '';
  let nextFlyer: FlyerMetadata | null = quiz.flyer;
  let flyerAction: 'UPDATED' | 'REMOVED' | 'NONE' = 'NONE';

  if (body.removeFlyer === true) {
    if (quiz.flyer) flyerAction = 'REMOVED';
    nextFlyer = null;
  } else if (typeof body.flyerUrl === 'string') {
    const trimmed = body.flyerUrl.trim();
    if (!trimmed) {
      if (quiz.flyer) flyerAction = 'REMOVED';
      nextFlyer = null;
    } else if (trimmed !== prevFlyerUrl) {
      const parsed = parseAndValidateFlyerUrl(trimmed);
      if (!parsed.isValid) throw new ApiError(parsed.error ?? 'Invalid flyer URL.', 400);
      const normalizedCrop = normalizePhotoCrop(body.flyerCrop);
      nextFlyer = {
        originalUrl: parsed.originalUrl,
        displayUrl: parsed.displayUrl,
        ...(parsed.fallbackUrl ? { fallbackUrl: parsed.fallbackUrl } : {}),
        sourceType: parsed.sourceType,
        ...(parsed.driveFileId ? { driveFileId: parsed.driveFileId } : {}),
        ...(normalizedCrop ? { crop: normalizedCrop } : {}),
        updatedAt: Date.now(),
        updatedBy: actor.id,
      };
      flyerAction = 'UPDATED';
    } else if (quiz.flyer && 'flyerCrop' in body) {
      const normalizedCrop = normalizePhotoCrop(body.flyerCrop);
      if (!arePhotoCropsEqual(quiz.flyer.crop, normalizedCrop)) {
        const { crop: _prevCrop, ...restFlyer } = quiz.flyer;
        nextFlyer = {
          ...restFlyer,
          ...(normalizedCrop ? { crop: normalizedCrop } : {}),
          updatedAt: Date.now(),
          updatedBy: actor.id,
        };
        flyerAction = 'UPDATED';
      }
    }
  }

  const nextDurationMinutes =
    body.durationMinutes !== undefined && Number(body.durationMinutes) > 0
      ? Number(body.durationMinutes)
      : quiz.durationMinutes;

  const allowedStatuses: QuizStatus[] = [
    'DRAFT',
    'PREPARATION',
    'READY',
    'PUBLISHED',
    'LIVE',
    'PAUSED',
    'COMPLETED',
    'ARCHIVED',
  ];
  const nextStatus =
    typeof body.status === 'string' && allowedStatuses.includes(body.status as QuizStatus)
      ? (body.status as QuizStatus)
      : quiz.status;

  const updated: QuizEvent = {
    ...quiz,
    title:
      typeof body.title === 'string' && body.title.trim().length >= 3
        ? body.title.trim()
        : quiz.title,
    shortDescription:
      typeof body.shortDescription === 'string'
        ? body.shortDescription.trim()
        : quiz.shortDescription,
    detailedDescription:
      typeof body.detailedDescription === 'string'
        ? body.detailedDescription.trim()
        : quiz.detailedDescription,
    organizingCommittee:
      typeof body.organizingCommittee === 'string'
        ? body.organizingCommittee.trim()
        : quiz.organizingCommittee,
    category: typeof body.category === 'string' ? body.category.trim() : quiz.category,
    competitionScope:
      body.competitionScope === 'STATE_LEVEL' ||
      body.competitionScope === 'INTERCOLLEGE' ||
      body.competitionScope === 'NATIONAL_COUNCIL'
        ? body.competitionScope
        : quiz.competitionScope,
    eligibilityCriteria:
      typeof body.eligibilityCriteria === 'string'
        ? body.eligibilityCriteria.trim()
        : quiz.eligibilityCriteria,
    targetAudience:
      typeof body.targetAudience === 'string' ? body.targetAudience.trim() : quiz.targetAudience,
    collegeRestrictions:
      typeof body.collegeRestrictions === 'string'
        ? body.collegeRestrictions.trim()
        : quiz.collegeRestrictions,
    yearRestrictions:
      typeof body.yearRestrictions === 'string'
        ? body.yearRestrictions.trim()
        : quiz.yearRestrictions,
    registrationOpensAt:
      typeof body.registrationOpensAt === 'string'
        ? body.registrationOpensAt.trim()
        : quiz.registrationOpensAt,
    registrationClosesAt:
      typeof body.registrationClosesAt === 'string'
        ? body.registrationClosesAt.trim()
        : quiz.registrationClosesAt,
    registrationOpen:
      typeof body.registrationOpen === 'boolean' ? body.registrationOpen : quiz.registrationOpen,
    quizStartsAt:
      typeof body.quizStartsAt === 'string' ? body.quizStartsAt.trim() : quiz.quizStartsAt,
    durationMinutes: nextDurationMinutes,
    participantCapacity:
      body.participantCapacity !== undefined && Number(body.participantCapacity) > 0
        ? Math.floor(Number(body.participantCapacity))
        : quiz.participantCapacity,
    contactName: typeof body.contactName === 'string' ? body.contactName.trim() : quiz.contactName,
    contactEmail:
      typeof body.contactEmail === 'string' ? body.contactEmail.trim() : quiz.contactEmail,
    contactPhone:
      typeof body.contactPhone === 'string' ? body.contactPhone.trim() : quiz.contactPhone,
    instructions:
      typeof body.instructions === 'string' ? body.instructions.trim() : quiz.instructions,
    termsAndConditions:
      typeof body.termsAndConditions === 'string'
        ? body.termsAndConditions.trim()
        : quiz.termsAndConditions,
    flyer: nextFlyer,
    status: nextStatus,
    config: (() => {
      const requestedMode: ExaminationSecurityMode =
        body.securityMode === 'STANDARD' ||
        body.securityMode === 'ENHANCED' ||
        body.securityMode === 'STRICT'
          ? body.securityMode
          : quiz.config.securityMode ?? quiz.config.integrityPolicy.securityMode ?? 'ENHANCED';
      const hasModeUpdate =
        body.securityMode === 'STANDARD' ||
        body.securityMode === 'ENHANCED' ||
        body.securityMode === 'STRICT';
      return {
        ...quiz.config,
        securityMode: requestedMode,
        allowRevisiting:
          requestedMode === 'STRICT' ? false : quiz.config.allowRevisiting,
        integrityPolicy: hasModeUpdate
          ? getIntegrityPolicyForSecurityMode(requestedMode)
          : quiz.config.integrityPolicy,
        totalDurationSeconds:
          body.durationMinutes !== undefined
            ? Math.max(60, Math.round(nextDurationMinutes * 60))
            : quiz.config.totalDurationSeconds,
      };
    })(),
    updatedAt: Date.now(),
  };

  try {
    const writeTimestamp = Date.now();
    const batch = writeBatch(db);
    batch.set(doc(db, 'quizzes', quiz.id), stripUndefined(updated));

    const statusAudit = buildAuditLogEntry(db, {
      actorId: actor.id,
      actorName: actor.fullName,
      actorRole: actor.role,
      action: prevStatus !== updated.status ? 'QUIZ_STATUS_CHANGED' : 'QUIZ_UPDATED',
      targetType: 'QUIZ',
      targetId: updated.id,
      summary:
        prevStatus !== updated.status
          ? `Changed status of "${updated.title}" from ${prevStatus} to ${updated.status}`
          : `Updated event details for "${updated.title}"`,
      timestamp: writeTimestamp,
    });
    batch.set(statusAudit.ref, statusAudit.data);

    if (flyerAction === 'UPDATED') {
      const flyerAudit = buildAuditLogEntry(db, {
        actorId: actor.id,
        actorName: actor.fullName,
        actorRole: actor.role,
        action: 'FLYER_UPDATED',
        targetType: 'QUIZ',
        targetId: updated.id,
        summary: `Replaced flyer on "${updated.title}" (${nextFlyer?.sourceType})`,
        timestamp: writeTimestamp,
      });
      batch.set(flyerAudit.ref, flyerAudit.data);
    } else if (flyerAction === 'REMOVED') {
      const flyerAudit = buildAuditLogEntry(db, {
        actorId: actor.id,
        actorName: actor.fullName,
        actorRole: actor.role,
        action: 'FLYER_REMOVED',
        targetType: 'QUIZ',
        targetId: updated.id,
        summary: `Removed flyer from "${updated.title}"`,
        timestamp: writeTimestamp,
      });
      batch.set(flyerAudit.ref, flyerAudit.data);
    }

    await batch.commit();
    invalidateCache(ADMIN_OVERVIEW_COUNTS_KEY);
    invalidateCache(ADMIN_OVERVIEW_QUIZ_COUNTS_KEY);
    invalidatePlatformStatusCache();
    invalidateQuizTitleCache(updated.id);
    return updated;
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `quizzes/${quiz.id}`);
  }
}

export async function assignQuizMasters(
  quizId: string,
  assignedQuizMasterIds: string[],
  actor: PublicUser
): Promise<QuizEvent> {
  const db = getDbOrThrow();
  const quiz = await getQuizByIdOrThrow(quizId);

  const uniqueIds = Array.from(new Set(assignedQuizMasterIds.filter((v) => typeof v === 'string')));
  const userMap = await fetchDocsByIds<UserRecord>(db, 'users', uniqueIds);
  const validIds: string[] = [];
  for (const u of userMap.values()) {
    if (u.role === 'QUIZ_MASTER' && u.isActive) validIds.push(u.id);
  }

  const now = Date.now();
  try {
    const batch = writeBatch(db);
    batch.update(doc(db, 'quizzes', quiz.id), {
      assignedQuizMasterIds: validIds,
      updatedAt: now,
    });
    const auditEntry = buildAuditLogEntry(db, {
      actorId: actor.id,
      actorName: actor.fullName,
      actorRole: actor.role,
      action: 'QUIZ_MASTER_ASSIGNMENT_CHANGED',
      targetType: 'QUIZ',
      targetId: quiz.id,
      summary: `Updated Quiz Master assignments for "${quiz.title}" (${validIds.length} assigned)`,
      timestamp: now,
    });
    batch.set(auditEntry.ref, auditEntry.data);
    await batch.commit();
    invalidateCache(ADMIN_OVERVIEW_COUNTS_KEY);
    invalidateQuizTitleCache(quiz.id);
    return { ...quiz, assignedQuizMasterIds: validIds, updatedAt: now };
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `quizzes/${quiz.id}`);
  }
}

export async function deleteQuizEvent(quizId: string, actor: PublicUser): Promise<void> {
  const db = getDbOrThrow();
  const quiz = await getQuizByIdOrThrow(quizId);

  try {
    const relatedCollections = [
      'questions',
      'answer_keys',
      'registrations',
      'quiz_sessions',
      'responses',
      'live_responses',
      'integrity_events',
      'quiz_results',
    ];
    const DELETE_CHUNK = 400;
    for (const col of relatedCollections) {
      while (true) {
        const snap = await getDocs(
          query(collection(db, col), where('quizId', '==', quizId), limit(DELETE_CHUNK))
        );
        if (snap.empty) break;
        const batch = writeBatch(db);
        for (const d of snap.docs) {
          batch.delete(d.ref);
        }
        await batch.commit();
        if (snap.docs.length < DELETE_CHUNK) break;
      }
    }

    const rootRefs: Array<DocumentReference<DocumentData>> = [
      doc(db, 'quizzes', quizId),
      doc(db, 'live_sessions', quizId),
      doc(db, 'live_leaderboards', quizId),
      doc(db, 'quiz_reports', quizId),
    ];

    const auditEntry = buildAuditLogEntry(db, {
      actorId: actor.id,
      actorName: actor.fullName,
      actorRole: actor.role,
      action: 'QUIZ_DELETED',
      targetType: 'QUIZ',
      targetId: quiz.id,
      summary: `Deleted quiz event "${quiz.title}"`,
    });

    await deleteDocsInBatches(db, rootRefs, {
      onLastBatch: (batch) => batch.set(auditEntry.ref, auditEntry.data),
    });
    invalidateCache(ADMIN_OVERVIEW_COUNTS_KEY);
    invalidateCache(ADMIN_OVERVIEW_QUIZ_COUNTS_KEY);
    invalidatePlatformStatusCache();
    invalidateQuizTitleCache(quizId);
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, `quizzes/${quizId}`);
  }
}

async function resolveQuizTitlesForIds(
  db: ReturnType<typeof getDbOrThrow>,
  quizIds: string[],
  knownQuiz?: QuizEvent | null
): Promise<Map<string, string>> {
  const now = Date.now();
  const map = new Map<string, string>();
  if (knownQuiz) {
    map.set(knownQuiz.id, knownQuiz.title);
    quizTitleCache.set(knownQuiz.id, {
      title: knownQuiz.title,
      expiresAt: now + QUIZ_TITLE_CACHE_TTL_MS,
    });
  }
  const missing: string[] = [];
  for (const id of new Set(quizIds)) {
    if (!id || map.has(id)) continue;
    const cached = quizTitleCache.get(id);
    if (cached && cached.expiresAt > now) {
      map.set(id, cached.title);
    } else {
      missing.push(id);
    }
  }
  if (missing.length === 0) return map;

  const quizzesMap = await fetchDocsByIds<QuizEvent>(db, 'quizzes', missing);
  const fetchedAt = Date.now();
  for (const [id, q] of quizzesMap.entries()) {
    map.set(id, q.title);
    quizTitleCache.set(id, { title: q.title, expiresAt: fetchedAt + QUIZ_TITLE_CACHE_TTL_MS });
  }
  return map;
}

export async function listAdminRegistrationsPage(options?: {
  quizId?: string;
  search?: string;
  limit?: number;
  cursor?: string | null;
}): Promise<PaginatedResponse<RegistrationRecord & { quizTitle: string }>> {
  const db = getDbOrThrow();
  const quizId = options?.quizId?.trim() || '';
  const search = options?.search?.trim().toLowerCase() || '';
  const pageLimit = Math.max(1, Math.min(200, options?.limit ?? 50));
  const cursor = options?.cursor ?? null;

  try {
    const cachedQuizTitle = quizId ? quizTitleCache.get(quizId) : undefined;
    const hasFreshCachedTitle = Boolean(cachedQuizTitle && cachedQuizTitle.expiresAt > Date.now());
    const singleQuizPromise =
      quizId && !hasFreshCachedTitle ? getQuizByIdOrThrow(quizId) : Promise.resolve(null);

    if (!search) {
      const [page, singleQuiz] = await Promise.all([
        withIndexFallback<PaginatedResponse<RegistrationRecord>>(
          async () => {
            let q: Query<DocumentData> = collection(db, 'registrations');
            if (quizId) q = query(q, where('quizId', '==', quizId));
            q = query(q, orderBy('registeredAt', 'desc'), orderBy(documentId(), 'desc'));
            if (cursor) {
              const cursorDoc = await getDoc(doc(db, 'registrations', cursor));
              if (cursorDoc.exists()) q = query(q, startAfter(cursorDoc));
            }
            const snap = await getDocs(query(q, limit(pageLimit + 1)));
            const hasMore = snap.docs.length > pageLimit;
            const items = snap.docs
              .slice(0, pageLimit)
              .map((d) => d.data() as RegistrationRecord);
            return {
              items,
              nextCursor: hasMore && items.length > 0 ? items[items.length - 1].id : null,
              hasMore,
            };
          },
          async () => {
            const snap = await getDocs(
              quizId
                ? query(collection(db, 'registrations'), where('quizId', '==', quizId), limit(500))
                : query(collection(db, 'registrations'), limit(500))
            );
            const sorted = snap.docs
              .map((d) => d.data() as RegistrationRecord)
              .sort((a, b) => b.registeredAt - a.registeredAt);
            return paginateArray(sorted, pageLimit, cursor);
          }
        ),
        singleQuizPromise,
      ]);

      const quizTitleById = await resolveQuizTitlesForIds(
        db,
        page.items.map((r) => r.quizId),
        singleQuiz
      );

      return {
        items: page.items.map((r) => ({
          ...r,
          quizTitle: quizTitleById.get(r.quizId) ?? 'Unknown Quiz',
        })),
        nextCursor: page.nextCursor,
        hasMore: page.hasMore,
      };
    }

    const [regs, singleQuiz] = await Promise.all([
      withIndexFallback<RegistrationRecord[]>(
        async () => {
          const base = quizId
            ? query(
                collection(db, 'registrations'),
                where('quizId', '==', quizId),
                orderBy('registeredAt', 'desc'),
                limit(500)
              )
            : query(collection(db, 'registrations'), orderBy('registeredAt', 'desc'), limit(500));
          const snap = await getDocs(base);
          return snap.docs.map((d) => d.data() as RegistrationRecord);
        },
        async () => {
          const snap = await getDocs(
            quizId
              ? query(collection(db, 'registrations'), where('quizId', '==', quizId), limit(500))
              : query(collection(db, 'registrations'), limit(500))
          );
          return snap.docs
            .map((d) => d.data() as RegistrationRecord)
            .sort((a, b) => b.registeredAt - a.registeredAt);
        }
      ),
      singleQuizPromise,
    ]);

    const matched = regs
      .filter(
        (r) =>
          r.fullName.toLowerCase().includes(search) ||
          r.participantId.toLowerCase().includes(search) ||
          r.email.toLowerCase().includes(search) ||
          r.college.toLowerCase().includes(search) ||
          r.state.toLowerCase().includes(search)
      )
      .slice(0, pageLimit);

    const quizTitleById = await resolveQuizTitlesForIds(
      db,
      matched.map((r) => r.quizId),
      singleQuiz
    );

    return {
      items: matched.map((r) => ({
        ...r,
        quizTitle: quizTitleById.get(r.quizId) ?? 'Unknown Quiz',
      })),
      nextCursor: null,
      hasMore: false,
    };
  } catch (err) {
    if (err instanceof ApiError) throw err;
    handleFirestoreError(err, OperationType.LIST, 'registrations');
  }
}

export async function exportAdminRegistrationsCsv(
  quizId?: string,
  options?: { includeFullMobile?: boolean }
): Promise<void> {
  const db = getDbOrThrow();
  const includeFullMobile = options?.includeFullMobile === true;
  try {
    const regs: RegistrationRecord[] = [];
    const EXPORT_CHUNK = 500;
    const MAX_EXPORT_PAGES = 40;
    let lastDocSnap: DocumentData | null = null;
    for (let page = 0; page < MAX_EXPORT_PAGES; page += 1) {
      let q: Query<DocumentData> = collection(db, 'registrations');
      if (quizId) q = query(q, where('quizId', '==', quizId));
      q = query(q, orderBy('registeredAt', 'desc'), orderBy(documentId(), 'desc'));
      if (lastDocSnap) {
        q = query(q, startAfter(lastDocSnap));
      }
      const snap = await getDocs(query(q, limit(EXPORT_CHUNK)));
      if (snap.empty) break;
      for (const d of snap.docs) {
        regs.push(d.data() as RegistrationRecord);
      }
      lastDocSnap = snap.docs[snap.docs.length - 1];
      if (snap.docs.length < EXPORT_CHUNK) break;
    }

    const quizTitleById = await resolveQuizTitlesForIds(
      db,
      regs.map((r) => r.quizId)
    );

    const decryptedMap = includeFullMobile
      ? await batchDecryptMobilesPaginated(
          'registrations',
          regs.map((r) => r.id),
          'admin_registrations_csv_export'
        )
      : {};

    const csv = generateCsv(
      [
        'Participant ID',
        'Full Name',
        'Email',
        'Mobile Number',
        'College',
        'Batch Year',
        'State',
        'MSN ID',
        'Quiz Title',
        'Status',
        'Registered At (ISO)',
      ],
      regs.map((r) => [
        r.participantId,
        r.fullName,
        r.email,
        includeFullMobile
          ? decryptedMap[r.id]?.mobileNumber ?? formatMaskedMobile(r)
          : formatMaskedMobile(r),
        r.college,
        r.batchYear,
        r.state,
        r.studentId ?? '',
        quizTitleById.get(r.quizId) ?? r.quizId,
        r.status,
        new Date(r.registeredAt).toISOString(),
      ])
    );

    triggerCsvDownload(
      csv,
      includeFullMobile
        ? 'imamsn-2026-registrations-full-mobile.csv'
        : 'imamsn-2026-registrations.csv'
    );
  } catch (err) {
    if (err instanceof ApiError) throw err;
    handleFirestoreError(err, OperationType.LIST, 'registrations');
  }
}

export async function listAdminQuizReportsPage(options?: {
  limit?: number;
  cursor?: string | null;
}): Promise<PaginatedResponse<QuizReportRecord>> {
  const db = getDbOrThrow();
  const pageLimit = Math.max(1, Math.min(100, options?.limit ?? 20));
  const cursor = options?.cursor ?? null;

  try {
    return await withIndexFallback<PaginatedResponse<QuizReportRecord>>(
      async () => {
        let q: Query<DocumentData> = query(
          collection(db, 'quiz_reports'),
          orderBy('preparedAt', 'desc'),
          orderBy(documentId(), 'desc')
        );
        if (cursor) {
          const cursorDoc = await getDoc(doc(db, 'quiz_reports', cursor));
          if (cursorDoc.exists()) q = query(q, startAfter(cursorDoc));
        }
        const snap = await getDocs(query(q, limit(pageLimit + 1)));
        const hasMore = snap.docs.length > pageLimit;
        const items = snap.docs.slice(0, pageLimit).map((d) => d.data() as QuizReportRecord);
        return {
          items,
          nextCursor: hasMore && items.length > 0 ? items[items.length - 1].id : null,
          hasMore,
        };
      },
      async () => {
        const snap = await getDocs(query(collection(db, 'quiz_reports'), limit(200)));
        const sorted = snap.docs
          .map((d) => d.data() as QuizReportRecord)
          .sort((a, b) => b.preparedAt - a.preparedAt || b.id.localeCompare(a.id));
        return paginateArray(sorted, pageLimit, cursor);
      }
    );
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, 'quiz_reports');
  }
}

export async function listAdminQuizReports(): Promise<QuizReportRecord[]> {
  const page = await listAdminQuizReportsPage({ limit: 25 });
  return page.items;
}

export async function decideAdminQuizReport(
  quizId: string,
  decision: 'APPROVE' | 'REJECT',
  notes: string,
  _actor: PublicUser
): Promise<{ report: QuizReportRecord; quiz: QuizEvent }> {
  const result = await workerPost<{ report: QuizReportRecord; quiz: QuizEvent }>(
    `/api/admin/reports/${encodeURIComponent(quizId)}/decide`,
    { decision, notes }
  );
  invalidateCache(ADMIN_OVERVIEW_COUNTS_KEY);
  return result;
}

export async function listAdminAuditLogsPage(options?: {
  limit?: number;
  cursor?: string | null;
}): Promise<PaginatedResponse<AuditLogRecord>> {
  const db = getDbOrThrow();
  const pageLimit = Math.max(1, Math.min(200, options?.limit ?? 50));
  const cursor = options?.cursor ?? null;

  try {
    return await withIndexFallback<PaginatedResponse<AuditLogRecord>>(
      async () => {
        let q: Query<DocumentData> = query(
          collection(db, 'audit_logs'),
          orderBy('timestamp', 'desc'),
          orderBy(documentId(), 'desc')
        );
        if (cursor) {
          const cursorDoc = await getDoc(doc(db, 'audit_logs', cursor));
          if (cursorDoc.exists()) {
            q = query(q, startAfter(cursorDoc));
          }
        }
        const snap = await getDocs(query(q, limit(pageLimit + 1)));
        const hasMore = snap.docs.length > pageLimit;
        const items = snap.docs.slice(0, pageLimit).map((d) => d.data() as AuditLogRecord);
        return {
          items,
          nextCursor: hasMore && items.length > 0 ? items[items.length - 1].id : null,
          hasMore,
        };
      },
      async () => {
        let q: Query<DocumentData> = query(
          collection(db, 'audit_logs'),
          orderBy('timestamp', 'desc')
        );
        if (cursor) {
          const cursorDoc = await getDoc(doc(db, 'audit_logs', cursor));
          if (cursorDoc.exists()) {
            q = query(q, startAfter(cursorDoc));
          }
        }
        const snap = await getDocs(query(q, limit(pageLimit + 1)));
        const hasMore = snap.docs.length > pageLimit;
        const items = snap.docs.slice(0, pageLimit).map((d) => d.data() as AuditLogRecord);
        return {
          items,
          nextCursor: hasMore && items.length > 0 ? items[items.length - 1].id : null,
          hasMore,
        };
      }
    );
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, 'audit_logs');
  }
}
