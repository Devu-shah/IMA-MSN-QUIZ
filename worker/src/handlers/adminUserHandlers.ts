// ============================================================================
// AUTHORITATIVE ADMIN USER MANAGEMENT HANDLERS (CLOUDFLARE WORKER)
// - POST /api/admin/users/:userId/delete: removes Firebase Auth credentials via
//   Identity Toolkit REST API + resumable, cursor-paginated cleanup of dependent
//   Firestore collections + ownership-verified phone_index deletion.
// - POST /api/admin/users/:userId/ban: synchronizes ban/unban state with Firebase
//   Auth `disableUser`, preserves independent manual deactivation, and prevents
//   legacy `isActive: undefined` accounts from becoming INACTIVE on unban.
// ============================================================================

import type {
  ParticipantProfile,
  PhoneIndexRecord,
  PublicUser,
  QuizEvent,
  RegistrationRecord,
  UserRecord,
} from '../../../shared/types';
import {
  createFirebaseAdminAuthClient,
  type FirebaseAdminAuthClient,
} from '../auth/firebaseAdminAuth';
import { SUPER_ADMIN_EMAIL, sanitizePublicUser } from '../auth/firebaseAuth';
import type { AuthenticatedActor, FirestoreStore, TransactionWriteOp, WorkerEnv } from '../types';
import { WorkerHttpError } from '../utils/errors';
import {
  assertAdminRole,
  assertValidDocId,
  buildAuditLogOp,
  canActorAccessState,
  isGlobalAdmin,
  stripUndefined,
} from '../utils/helpers';

const DEPENDENT_COLLECTIONS = [
  'registrations',
  'enrollment_consents',
  'quiz_sessions',
  'responses',
  'live_responses',
  'integrity_events',
  'quiz_appeals',
  'quiz_results',
] as const;

const DELETE_PAGE_SIZE = 200;
const MAX_PAGES_PER_COLLECTION = 5;

function isTargetSuperAdmin(target: UserRecord): boolean {
  return (target.email ?? '').trim().toLowerCase() === SUPER_ADMIN_EMAIL;
}

export interface AdminDeleteUserResult {
  deleted: boolean;
  userId: string;
  authDeleted: boolean;
  authAlreadyMissing: boolean;
  deletedDependentCount: number;
  hasMore: boolean;
  nextCollection: string | null;
  nextCursor: string | null;
}

export async function handleAdminDeleteUser(params: {
  store: FirestoreStore;
  env: WorkerEnv;
  actor: AuthenticatedActor;
  userId: string;
  body?: Record<string, unknown>;
  now: number;
  authClient?: FirebaseAdminAuthClient;
}): Promise<AdminDeleteUserResult> {
  const { store, env, actor, userId, now } = params;
  const body = params.body ?? {};
  assertAdminRole(actor);
  assertValidDocId(userId, 'User ID');

  if (actor.uid === userId) {
    throw new WorkerHttpError('You cannot delete your own active Administrator account.', 400);
  }

  const userSnap = await store.getDoc<UserRecord>(`users/${userId}`);
  const participantSnap = await store.getDoc<ParticipantProfile>(`participants/${userId}`);
  if (!userSnap && !participantSnap) {
    // Allow idempotent re-run when deleting Auth orphan only
    const authClient = params.authClient ?? createFirebaseAdminAuthClient(env);
    const authRes = await authClient.deleteUser(userId);
    if (authRes.alreadyMissing) {
      throw new WorkerHttpError('User account not found.', 404);
    }
    return {
      deleted: true,
      userId,
      authDeleted: true,
      authAlreadyMissing: false,
      deletedDependentCount: 0,
      hasMore: false,
      nextCollection: null,
      nextCursor: null,
    };
  }

  const target = userSnap?.data;
  if (target && isTargetSuperAdmin(target)) {
    throw new WorkerHttpError('Super Administrator account cannot be deleted.', 403);
  }

  if (target?.role === 'ADMIN') {
    if (!actor.isSuperAdmin) {
      throw new WorkerHttpError('Only the Super Administrator may delete Admin accounts.', 403);
    }
    const adminDocs = await store.queryCollection<UserRecord>('users', [
      { field: 'role', op: 'EQUAL', value: 'ADMIN' },
    ]);
    const otherAdmins = adminDocs.filter((d) => d.id !== userId);
    if (otherAdmins.length === 0) {
      throw new WorkerHttpError('Cannot delete the last remaining Administrator account.', 409);
    }
  } else if (!isGlobalAdmin(actor)) {
    if (!canActorAccessState(actor, participantSnap?.data.state)) {
      throw new WorkerHttpError(
        'You are not authorized to delete users outside your assigned state.',
        403
      );
    }
  }

  // Delete Firebase Auth credentials FIRST so a failed Auth deletion never leaves
  // an orphaned Auth account while Firestore data disappears.
  const authClient = params.authClient ?? createFirebaseAdminAuthClient(env);
  const authDeleteRes = await authClient.deleteUser(userId);

  const startCollection =
    typeof body.nextCollection === 'string' &&
    (DEPENDENT_COLLECTIONS as readonly string[]).includes(body.nextCollection)
      ? body.nextCollection
      : null;
  const startCursor =
    typeof body.nextCursor === 'string' && body.nextCursor.trim() ? body.nextCursor.trim() : null;

  const startIndex = startCollection
    ? DEPENDENT_COLLECTIONS.indexOf(startCollection as (typeof DEPENDENT_COLLECTIONS)[number])
    : 0;

  let deletedDependentCount = 0;
  const phoneDigests = new Set<string>();
  if (
    typeof participantSnap?.data.mobileLookupHmac === 'string' &&
    participantSnap.data.mobileLookupHmac.trim()
  ) {
    phoneDigests.add(participantSnap.data.mobileLookupHmac.trim());
  }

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

  let resumeCollection: string | null = null;
  let resumeCursor: string | null = null;

  for (let cIdx = startIndex; cIdx < DEPENDENT_COLLECTIONS.length; cIdx += 1) {
    const col = DEPENDENT_COLLECTIONS[cIdx];
    let afterDocId: string | undefined = cIdx === startIndex && startCursor ? startCursor : undefined;

    for (let page = 0; page < MAX_PAGES_PER_COLLECTION; page += 1) {
      const snaps = await store.queryCollection<Record<string, unknown>>(
        col,
        [{ field: 'userId', op: 'EQUAL', value: userId }],
        {
          orderByField: '__name__',
          direction: 'ASCENDING',
          limit: DELETE_PAGE_SIZE,
          ...(afterDocId ? { afterDocId } : {}),
        }
      );

      if (snaps.length === 0) break;

      const ops: TransactionWriteOp[] = [];
      for (const s of snaps) {
        if (col === 'registrations') {
          const reg = s.data as unknown as RegistrationRecord;
          if (reg.status === 'REGISTERED') bumpDelta(reg.quizId, 'registered');
          if (typeof reg.mobileLookupHmac === 'string' && reg.mobileLookupHmac.trim()) {
            phoneDigests.add(reg.mobileLookupHmac.trim());
          }
        } else if (col === 'quiz_sessions') {
          const sess = s.data as { quizId?: string; status?: string };
          if (sess.quizId) {
            if (sess.status === 'IN_PROGRESS') bumpDelta(sess.quizId, 'active');
            else if (sess.status === 'SUBMITTED' || sess.status === 'AUTO_SUBMITTED') {
              bumpDelta(sess.quizId, 'submitted');
            }
          }
        }
        ops.push({ type: 'delete', path: s.path });
      }

      await store.batchWrite(ops);
      deletedDependentCount += snaps.length;
      afterDocId = snaps[snaps.length - 1].id;

      if (snaps.length < DELETE_PAGE_SIZE) {
        break;
      }

      if (page === MAX_PAGES_PER_COLLECTION - 1) {
        resumeCollection = col;
        resumeCursor = afterDocId;
      }
    }

    if (resumeCollection) break;
  }

  // Apply accumulated quiz counter decrements safely
  if (quizCounterDeltas.size > 0) {
    const patchOps: TransactionWriteOp[] = [];
    for (const [quizId, delta] of quizCounterDeltas.entries()) {
      const qSnap = await store.getDoc<QuizEvent>(`quizzes/${quizId}`);
      if (!qSnap) continue;
      const qData = qSnap.data;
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
        patchOps.push({ type: 'patch', path: `quizzes/${quizId}`, data: patch });
      }
    }
    if (patchOps.length > 0) {
      await store.batchWrite(patchOps);
    }
  }

  // Delete owned phone_index entries after verifying ownership
  if (phoneDigests.size > 0) {
    const idxOps: TransactionWriteOp[] = [];
    for (const digest of phoneDigests) {
      if (!/^[a-f0-9]{64}$/i.test(digest)) continue;
      const idxSnap = await store.getDoc<PhoneIndexRecord>(`phone_index/${digest}`);
      if (idxSnap && idxSnap.data.userId === userId) {
        idxOps.push({ type: 'delete', path: `phone_index/${digest}` });
      }
    }
    if (idxOps.length > 0) {
      await store.batchWrite(idxOps);
    }
  }

  if (resumeCollection) {
    return {
      deleted: false,
      userId,
      authDeleted: true,
      authAlreadyMissing: authDeleteRes.alreadyMissing,
      deletedDependentCount,
      hasMore: true,
      nextCollection: resumeCollection,
      nextCursor: resumeCursor,
    };
  }

  // Unassign Quiz Master from any quizzes (paginated loop)
  let qmAfterDocId: string | undefined;
  for (let page = 0; page < MAX_PAGES_PER_COLLECTION; page += 1) {
    const assignedQuizzes = await store.queryCollection<QuizEvent>(
      'quizzes',
      [{ field: 'assignedQuizMasterIds', op: 'ARRAY_CONTAINS', value: userId }],
      {
        orderByField: '__name__',
        direction: 'ASCENDING',
        limit: 100,
        ...(qmAfterDocId ? { afterDocId: qmAfterDocId } : {}),
      }
    );
    if (assignedQuizzes.length === 0) break;
    await store.batchWrite(
      assignedQuizzes.map((qSnap) => ({
        type: 'patch' as const,
        path: `quizzes/${qSnap.id}`,
        data: {
          assignedQuizMasterIds: (qSnap.data.assignedQuizMasterIds ?? []).filter(
            (id) => id !== userId
          ),
          updatedAt: now,
        },
      }))
    );
    qmAfterDocId = assignedQuizzes[assignedQuizzes.length - 1].id;
    if (assignedQuizzes.length < 100) break;
  }

  // Final atomic removal of participant + user docs + anonymized audit log
  const finalOps: TransactionWriteOp[] = [];
  if (participantSnap) {
    finalOps.push({ type: 'delete', path: `participants/${userId}` });
  }
  if (userSnap) {
    finalOps.push({ type: 'delete', path: `users/${userId}` });
  }
  finalOps.push(
    buildAuditLogOp({
      actorId: actor.uid,
      actorName: actor.user.fullName?.trim() || 'Administrator',
      actorRole: actor.role,
      action: 'USER_DELETED',
      targetType: 'USER',
      targetId: userId,
      summary: `Deleted ${target?.role ?? 'USER'} account ${userId} (Firebase Auth ${authDeleteRes.alreadyMissing ? 'already absent' : 'removed'}, ${deletedDependentCount} dependent records cleared).`,
      metadata: {
        targetRole: target?.role ?? 'UNKNOWN',
        authAlreadyMissing: authDeleteRes.alreadyMissing,
        deletedDependentCount,
      },
      now,
    })
  );
  await store.batchWrite(finalOps);

  return {
    deleted: true,
    userId,
    authDeleted: true,
    authAlreadyMissing: authDeleteRes.alreadyMissing,
    deletedDependentCount,
    hasMore: false,
    nextCollection: null,
    nextCursor: null,
  };
}

export interface AdminBanUserResult {
  user: PublicUser;
  authSyncStatus: 'disabled' | 'enabled' | 'preserved_disabled' | 'not_found' | 'unchanged';
}

export async function handleAdminBanOrUnbanUser(params: {
  store: FirestoreStore;
  env: WorkerEnv;
  actor: AuthenticatedActor;
  userId: string;
  body: Record<string, unknown>;
  now: number;
  authClient?: FirebaseAdminAuthClient;
}): Promise<AdminBanUserResult> {
  const { store, env, actor, userId, body, now } = params;
  assertAdminRole(actor);
  assertValidDocId(userId, 'User ID');

  if (typeof body.banned !== 'boolean') {
    throw new WorkerHttpError('Specify banned as true or false.', 400);
  }
  const banned = body.banned;
  const reason =
    banned && typeof body.reason === 'string' && body.reason.trim()
      ? body.reason.trim().slice(0, 300)
      : undefined;

  const userSnap = await store.getDoc<UserRecord>(`users/${userId}`);
  if (!userSnap) {
    throw new WorkerHttpError('User not found.', 404);
  }
  const target = userSnap.data;

  if (banned && isTargetSuperAdmin(target)) {
    throw new WorkerHttpError('Super Administrator cannot be banned.', 403);
  }
  if (banned && actor.uid === userId) {
    throw new WorkerHttpError('You cannot ban your own active Administrator account.', 400);
  }

  if (target.role === 'ADMIN' && !actor.isSuperAdmin) {
    throw new WorkerHttpError('Only the Super Administrator may ban or unban Admin accounts.', 403);
  } else if (target.role !== 'ADMIN' && !isGlobalAdmin(actor)) {
    const partSnap = await store.getDoc<ParticipantProfile>(`participants/${userId}`);
    if (!canActorAccessState(actor, partSnap?.data.state)) {
      throw new WorkerHttpError(
        'You are not authorized to modify users outside your assigned state.',
        403
      );
    }
  }

  const authClient = params.authClient ?? createFirebaseAdminAuthClient(env);
  let authSyncStatus: AdminBanUserResult['authSyncStatus'] = 'unchanged';
  let nextAuthDisabledByBan = target.authDisabledByBan === true;

  if (banned) {
    const lookup = await authClient.lookupUser(userId);
    if (!lookup.exists) {
      authSyncStatus = 'not_found';
      nextAuthDisabledByBan = false;
    } else if (lookup.disabled) {
      // Preserve independent manual disabled state so unban won't blindly re-enable it.
      authSyncStatus = 'preserved_disabled';
      nextAuthDisabledByBan = target.authDisabledByBan === true;
    } else {
      const upd = await authClient.setUserDisabled(userId, true);
      if (upd.notFound) {
        authSyncStatus = 'not_found';
        nextAuthDisabledByBan = false;
      } else {
        authSyncStatus = 'disabled';
        nextAuthDisabledByBan = true;
      }
    }
  } else {
    if (target.authDisabledByBan === true) {
      const upd = await authClient.setUserDisabled(userId, false);
      if (upd.notFound) {
        authSyncStatus = 'not_found';
      } else {
        authSyncStatus = 'enabled';
      }
      nextAuthDisabledByBan = false;
    } else {
      const lookup = await authClient.lookupUser(userId);
      if (!lookup.exists) {
        authSyncStatus = 'not_found';
      } else if (lookup.disabled) {
        // Account was disabled independently of the portal ban; leave it disabled.
        authSyncStatus = 'preserved_disabled';
      } else {
        authSyncStatus = 'unchanged';
      }
      nextAuthDisabledByBan = false;
    }
  }

  const nextAccountStatus: UserRecord['accountStatus'] = banned
    ? 'BANNED'
    : target.isActive !== false
      ? 'ACTIVE'
      : 'INACTIVE';

  const updated: UserRecord = {
    ...target,
    isBanned: banned,
    accountStatus: nextAccountStatus,
    authDisabledByBan: nextAuthDisabledByBan,
    bannedAt: banned ? now : null,
    bannedBy: banned ? actor.uid : null,
    ...(reason ? { banReason: reason } : {}),
    updatedAt: now,
  };
  if (!reason) {
    delete updated.banReason;
  }

  const auditOp = buildAuditLogOp({
    actorId: actor.uid,
    actorName: actor.user.fullName?.trim() || 'Administrator',
    actorRole: actor.role,
    action: banned ? 'USER_BANNED' : 'USER_UNBANNED',
    targetType: 'USER',
    targetId: userId,
    summary: banned
      ? `Banned user ${userId} (Auth: ${authSyncStatus})${reason ? ` — Reason: ${reason}` : ''}`
      : `Unbanned user ${userId} (status: ${nextAccountStatus}, Auth: ${authSyncStatus})`,
    metadata: {
      banned,
      accountStatus: nextAccountStatus,
      authSyncStatus,
    },
    now,
  });

  await store.batchWrite([
    {
      type: 'set',
      path: `users/${userId}`,
      data: stripUndefined(updated) as unknown as Record<string, unknown>,
      precondition: userSnap.updateTime ? { updateTime: userSnap.updateTime } : undefined,
    },
    auditOp,
  ]);

  return {
    user: sanitizePublicUser(updated),
    authSyncStatus,
  };
}
