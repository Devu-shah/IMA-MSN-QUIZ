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
const ADMIN_USER_COUNTS_KEY = 'admin:user_directory_counts';
const ADMIN_QUIZ_MASTERS_KEY = 'admin:quiz_masters';
const ADMIN_COUNTS_TTL_MS = 30 * 1000;
const QUIZ_TITLE_CACHE_TTL_MS = 60 * 1000;

const quizTitleCache = new Map<string, { title: string; expiresAt: number }>();

function invalidateQuizTitleCache(quizId?: string): void {
  if (quizId) {
    quizTitleCache.delete(quizId);
    return;
  }
  quizTitleCache.clear();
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
        : Promise.all([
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
          ]).then(
            ([
              totalQuizzes,
              upcomingQuizzes,
              activeQuizzes,
              completedQuizzes,
              quizzesUnderPreparation,
            ]) => ({
              totalQuizzes,
              upcomingQuizzes,
              activeQuizzes,
              completedQuizzes,
              quizzesUnderPreparation,
            })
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
          if (options?.status === 'BANNED') q = query(q, where('isBanned', '==', true));
          else if (options?.status === 'ACTIVE') q = query(q, where('isActive', '==', true));

          q = query(q, orderBy('createdAt', 'desc'), orderBy(documentId(), 'desc'));

          if (options?.status === 'ACTIVE') {
            const matched: UserRecord[] = [];
            let scanCursorDoc = cursor ? await getDoc(doc(db, 'users', cursor)) : null;
            let hasMore = false;
            const maxScans = 5;
            for (let attempt = 0; attempt < maxScans; attempt += 1) {
              let scanQ = q;
              if (scanCursorDoc && scanCursorDoc.exists()) {
                scanQ = query(scanQ, startAfter(scanCursorDoc));
              }
              const batchSize = Math.min(100, Math.max(pageLimit * 2, pageLimit + 1));
              const snap = await getDocs(query(scanQ, limit(batchSize)));
              if (snap.empty) {
                hasMore = false;
                break;
              }
              for (const d of snap.docs) {
                const u = d.data() as UserRecord;
                if (!u.isBanned && u.isActive) {
                  matched.push(u);
                }
                scanCursorDoc = d;
                if (matched.length > pageLimit) {
                  hasMore = true;
                  break;
                }
              }
              if (hasMore || snap.docs.length < batchSize) {
                break;
              }
              if (attempt === maxScans - 1) {
                hasMore = true;
              }
            }
            const items = matched.slice(0, pageLimit);
            return {
              items,
              nextCursor: hasMore && items.length > 0 ? items[items.length - 1].id : null,
              hasMore,
            };
          }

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

    const entries: AdminUserDirectoryEntry[] = await Promise.all(
      page.items.map(async (u) => {
        if (u.role !== 'PARTICIPANT') {
          return {
            ...toPublicUser(u),
            isSuperAdmin: Boolean(u.isSuperAdmin || isSuperAdminEmail(u.email)),
            participantProfile: null,
            registrationCount: 0,
            sessionCount: 0,
          };
        }
        const pData = participantMap.get(u.id) ?? null;
        const [regCount, sessCount] = await Promise.all([
          typeof pData?.registrationCount === 'number'
            ? Promise.resolve(pData.registrationCount)
            : safeCountQuery(
                query(
                  collection(db, 'registrations'),
                  where('userId', '==', u.id),
                  where('status', '==', 'REGISTERED')
                )
              ),
          typeof pData?.sessionCount === 'number'
            ? Promise.resolve(pData.sessionCount)
            : safeCountQuery(query(collection(db, 'quiz_sessions'), where('userId', '==', u.id))),
        ]);
        return {
          ...toPublicUser(u),
          isSuperAdmin: Boolean(u.isSuperAdmin || isSuperAdminEmail(u.email)),
          participantProfile: pData,
          registrationCount: regCount,
          sessionCount: sessCount,
        };
      })
    );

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
    const targetIsSuperAdmin = Boolean(target.isSuperAdmin || isSuperAdminEmail(target.email));

    const validRoles: UserRole[] = ['ADMIN', 'QUIZ_MASTER', 'PARTICIPANT'];
    const nextRole =
      payload.role && validRoles.includes(payload.role) ? payload.role : target.role;

    if (targetIsSuperAdmin && nextRole !== 'ADMIN') {
      throw new ApiError('Super Administrator role cannot be changed.', 403);
    }
    if (targetIsSuperAdmin && payload.isActive === false) {
      throw new ApiError('Super Administrator account cannot be deactivated.', 403);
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
      profile = {
        id: target.id,
        uid: target.uid ?? target.id,
        participantId: nextParticipantId || genParticipantCode(),
        fullName: updatedUser.fullName,
        email: updatedUser.email,
        ...(profile?.mobileEncrypted ? { mobileEncrypted: profile.mobileEncrypted } : {}),
        ...(profile?.mobileLookupHmac ? { mobileLookupHmac: profile.mobileLookupHmac } : {}),
        ...(profile?.mobileLookupVersion ? { mobileLookupVersion: profile.mobileLookupVersion } : {}),
        ...(profile?.mobileLast4 ? { mobileLast4: profile.mobileLast4 } : {}),
        college:
          payload.college?.trim() ||
          profile?.college ||
          updatedUser.organization ||
          'IMA Medical Students Network',
        batchYear: payload.batchYear?.trim() || profile?.batchYear || '2024',
        state: payload.state?.trim() || profile?.state || 'Not Specified',
        studentId:
          typeof payload.studentId === 'string'
            ? payload.studentId.trim() || undefined
            : profile?.studentId,
        phoneVerified: profile?.phoneVerified ?? false,
        createdAt: profile?.createdAt ?? target.createdAt,
        updatedAt: now,
      };
      batch.set(doc(db, 'participants', target.id), stripUndefined(profile));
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

    const [regCount, sessCount] =
      updatedUser.role === 'PARTICIPANT'
        ? await Promise.all([
            typeof profile?.registrationCount === 'number'
              ? Promise.resolve(profile.registrationCount)
              : safeCountQuery(
                  query(
                    collection(db, 'registrations'),
                    where('userId', '==', updatedUser.id),
                    where('status', '==', 'REGISTERED')
                  )
                ),
            typeof profile?.sessionCount === 'number'
              ? Promise.resolve(profile.sessionCount)
              : safeCountQuery(
                  query(collection(db, 'quiz_sessions'), where('userId', '==', updatedUser.id))
                ),
          ])
        : [0, 0];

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

export async function banOrUnbanAdminUser(
  userId: string,
  banned: boolean,
  reason: string | undefined,
  actor: PublicUser
): Promise<PublicUser> {
  const db = getDbOrThrow();
  try {
    const uSnap = await getDoc(doc(db, 'users', userId));
    if (!uSnap.exists()) throw new ApiError('User not found.', 404);
    const target = uSnap.data() as UserRecord;

    if (banned && (target.isSuperAdmin || isSuperAdminEmail(target.email))) {
      throw new ApiError('Super Administrator cannot be banned.', 403);
    }
    if (banned && actor.id === target.id) {
      throw new ApiError('You cannot ban your own active Administrator account.', 400);
    }

    const now = Date.now();
    const trimmedReason = banned && reason?.trim() ? reason.trim() : undefined;
    const updated: UserRecord = {
      ...target,
      isBanned: banned,
      accountStatus: banned ? 'BANNED' : target.isActive ? 'ACTIVE' : 'INACTIVE',
      ...(trimmedReason ? { banReason: trimmedReason } : {}),
      bannedAt: banned ? now : null,
      bannedBy: banned ? actor.id : null,
      updatedAt: now,
    };
    if (!trimmedReason) delete updated.banReason;

    const auditEntry = buildAuditLogEntry(db, {
      actorId: actor.id,
      actorName: actor.fullName,
      actorRole: actor.role,
      action: banned ? 'USER_BANNED' : 'USER_UNBANNED',
      targetType: 'USER',
      targetId: updated.id,
      summary: banned
        ? `Banned user ${updated.fullName} (${updated.email})${trimmedReason ? ` — Reason: ${trimmedReason}` : ''}`
        : `Restored portal access (unbanned) for ${updated.fullName} (${updated.email})`,
      timestamp: now,
    });

    const batch = writeBatch(db);
    batch.set(doc(db, 'users', userId), stripUndefined(updated));
    batch.set(auditEntry.ref, auditEntry.data);
    await batch.commit();
    invalidateCache(ADMIN_USER_COUNTS_KEY);

    return toPublicUser(updated);
  } catch (err) {
    if (err instanceof ApiError) throw err;
    handleFirestoreError(err, OperationType.UPDATE, `users/${userId}`);
  }
}

export async function deleteAdminUser(userId: string, actor: PublicUser): Promise<void> {
  const db = getDbOrThrow();
  try {
    const uSnap = await getDoc(doc(db, 'users', userId));
    if (!uSnap.exists()) throw new ApiError('User not found.', 404);
    const target = uSnap.data() as UserRecord;

    if (target.isSuperAdmin || isSuperAdminEmail(target.email)) {
      throw new ApiError('Super Administrator account cannot be deleted.', 403);
    }
    if (actor.id === target.id) {
      throw new ApiError('You cannot delete your own active Administrator account.', 400);
    }

    const assignedQuizzesSnap = await getDocs(
      query(
        collection(db, 'quizzes'),
        where('assignedQuizMasterIds', 'array-contains', target.id),
        limit(500)
      )
    );
    if (!assignedQuizzesSnap.empty) {
      const now = Date.now();
      const batch = writeBatch(db);
      for (const qDoc of assignedQuizzesSnap.docs) {
        const quiz = qDoc.data() as QuizEvent;
        batch.update(doc(db, 'quizzes', quiz.id), {
          assignedQuizMasterIds: quiz.assignedQuizMasterIds.filter((id) => id !== target.id),
          updatedAt: now,
        });
      }
      await batch.commit();
    }

    const relatedCollections = [
      'registrations',
      'quiz_sessions',
      'responses',
      'live_responses',
      'integrity_events',
      'quiz_results',
    ];
    const refs: Array<DocumentReference<DocumentData>> = [
      doc(db, 'users', userId),
      doc(db, 'participants', userId),
    ];
    const [regSnap, sessSnap, respSnap, liveRespSnap, intSnap, resSnap] = await Promise.all(
      relatedCollections.map((col) =>
        getDocs(query(collection(db, col), where('userId', '==', userId), limit(2000)))
      )
    );
    const quizCounterDeltas = new Map<
      string,
      { registered: number; active: number; submitted: number }
    >();
    const bumpDelta = (quizId: string, field: 'registered' | 'active' | 'submitted') => {
      if (!quizId) return;
      const entry = quizCounterDeltas.get(quizId) ?? { registered: 0, active: 0, submitted: 0 };
      entry[field] += 1;
      quizCounterDeltas.set(quizId, entry);
    };
    for (const d of regSnap.docs) {
      const reg = d.data() as RegistrationRecord;
      if (reg.status === 'REGISTERED') bumpDelta(reg.quizId, 'registered');
      refs.push(d.ref);
    }
    for (const d of sessSnap.docs) {
      const sess = d.data() as { quizId?: string; status?: string };
      if (sess.quizId) {
        if (sess.status === 'IN_PROGRESS') bumpDelta(sess.quizId, 'active');
        else if (sess.status === 'SUBMITTED' || sess.status === 'AUTO_SUBMITTED') {
          bumpDelta(sess.quizId, 'submitted');
        }
      }
      refs.push(d.ref);
    }
    for (const s of [respSnap, liveRespSnap, intSnap, resSnap]) {
      for (const d of s.docs) refs.push(d.ref);
    }

    const now = Date.now();
    const quizCounterPatches: Array<{ id: string; patch: Record<string, number> }> = [];
    if (quizCounterDeltas.size > 0) {
      const affectedIds = Array.from(quizCounterDeltas.keys());
      const quizzesMap = await fetchDocsByIds<QuizEvent>(db, 'quizzes', affectedIds);
      for (const [qId, qData] of quizzesMap.entries()) {
        const delta = quizCounterDeltas.get(qId);
        if (!delta) continue;
        const patch: Record<string, number> = {};
        if (delta.registered > 0 && typeof qData.registeredCount === 'number') {
          patch.registeredCount = Math.max(0, qData.registeredCount - delta.registered);
        }
        if (delta.active > 0 && typeof qData.activeSessionCount === 'number') {
          patch.activeSessionCount = Math.max(0, qData.activeSessionCount - delta.active);
        }
        if (delta.submitted > 0 && typeof qData.submittedSessionCount === 'number') {
          patch.submittedSessionCount = Math.max(0, qData.submittedSessionCount - delta.submitted);
        }
        if (Object.keys(patch).length > 0) {
          patch.updatedAt = now;
          quizCounterPatches.push({ id: qId, patch });
        }
      }
    }

    const auditEntry = buildAuditLogEntry(db, {
      actorId: actor.id,
      actorName: actor.fullName,
      actorRole: actor.role,
      action: 'USER_DELETED',
      targetType: 'USER',
      targetId: target.id,
      summary: `Permanently deleted ${target.role} account ${target.fullName} (${target.email})`,
      timestamp: now,
    });

    const CHUNK = 400;
    const ops: Array<(batch: WriteBatch) => void> = [];
    for (const ref of refs) ops.push((batch) => batch.delete(ref));
    for (const { id, patch } of quizCounterPatches) {
      ops.push((batch) => batch.update(doc(db, 'quizzes', id), patch));
    }
    ops.push((batch) => batch.set(auditEntry.ref, auditEntry.data));
    for (let i = 0; i < ops.length; i += CHUNK) {
      const batch = writeBatch(db);
      for (const op of ops.slice(i, i + CHUNK)) op(batch);
      await batch.commit();
    }
    invalidateCache('admin:');
    invalidateQuizTitleCache();
  } catch (err) {
    if (err instanceof ApiError) throw err;
    handleFirestoreError(err, OperationType.DELETE, `users/${userId}`);
  }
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
      flyer = {
        originalUrl: parsed.originalUrl,
        displayUrl: parsed.displayUrl,
        ...(parsed.fallbackUrl ? { fallbackUrl: parsed.fallbackUrl } : {}),
        sourceType: parsed.sourceType,
        ...(parsed.driveFileId ? { driveFileId: parsed.driveFileId } : {}),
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
      nextFlyer = {
        originalUrl: parsed.originalUrl,
        displayUrl: parsed.displayUrl,
        ...(parsed.fallbackUrl ? { fallbackUrl: parsed.fallbackUrl } : {}),
        sourceType: parsed.sourceType,
        ...(parsed.driveFileId ? { driveFileId: parsed.driveFileId } : {}),
        updatedAt: Date.now(),
        updatedBy: actor.id,
      };
      flyerAction = 'UPDATED';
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
    const refs: Array<DocumentReference<DocumentData>> = [
      doc(db, 'quizzes', quizId),
      doc(db, 'live_sessions', quizId),
      doc(db, 'live_leaderboards', quizId),
      doc(db, 'quiz_reports', quizId),
    ];
    const snaps = await Promise.all(
      relatedCollections.map((col) =>
        getDocs(query(collection(db, col), where('quizId', '==', quizId), limit(2000)))
      )
    );
    for (const s of snaps) {
      for (const d of s.docs) refs.push(d.ref);
    }

    const auditEntry = buildAuditLogEntry(db, {
      actorId: actor.id,
      actorName: actor.fullName,
      actorRole: actor.role,
      action: 'QUIZ_DELETED',
      targetType: 'QUIZ',
      targetId: quiz.id,
      summary: `Deleted quiz event "${quiz.title}"`,
    });

    await deleteDocsInBatches(db, refs, {
      onLastBatch: (batch) => batch.set(auditEntry.ref, auditEntry.data),
    });
    invalidateCache(ADMIN_OVERVIEW_COUNTS_KEY);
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
    const singleQuizPromise = quizId ? getQuizByIdOrThrow(quizId) : Promise.resolve(null);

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
    const regs = await withIndexFallback<RegistrationRecord[]>(
      async () => {
        const base = quizId
          ? query(
              collection(db, 'registrations'),
              where('quizId', '==', quizId),
              orderBy('registeredAt', 'desc'),
              limit(2000)
            )
          : query(collection(db, 'registrations'), orderBy('registeredAt', 'desc'), limit(2000));
        const snap = await getDocs(base);
        return snap.docs.map((d) => d.data() as RegistrationRecord);
      },
      async () => {
        const snap = await getDocs(
          quizId
            ? query(collection(db, 'registrations'), where('quizId', '==', quizId), limit(2000))
            : query(collection(db, 'registrations'), limit(2000))
        );
        return snap.docs
          .map((d) => d.data() as RegistrationRecord)
          .sort((a, b) => b.registeredAt - a.registeredAt);
      }
    );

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
