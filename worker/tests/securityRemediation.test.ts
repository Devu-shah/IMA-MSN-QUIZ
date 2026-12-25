import assert from 'node:assert/strict';
import { webcrypto } from 'node:crypto';
import test from 'node:test';
import type {
  AuditLogRecord,
  LiveQuizSessionState,
  ParticipantProfile,
  QuestionPublic,
  QuizEvent,
  UserRecord,
} from '../../shared/types';
import type { FirebaseAdminAuthClient } from '../src/auth/firebaseAdminAuth';
import { SUPER_ADMIN_EMAIL, authenticateRequest, bytesToBase64Url } from '../src/auth/firebaseAuth';
import {
  handleAdminBanOrUnbanUser,
  handleAdminDeleteUser,
} from '../src/handlers/adminUserHandlers';
import { handleLiveHostAction } from '../src/handlers/liveHandlers';
import { handleEncryptOrUpdateMobile, handleMigrateMobilePii } from '../src/handlers/piiHandlers';
import { createWorkerFetchHandler } from '../src/router';
import {
  DECOY_ENDPOINTS,
  hashClientKey,
  recordDecoyHit,
  resetReconGuardForTests,
} from '../src/security/reconGuard';
import type { AuthenticatedActor, WorkerEnv } from '../src/types';
import { WorkerHttpError } from '../src/utils/errors';
import { MockFirestoreStore } from './mockStore';

const PROJECT_ID = 'ima-msn-national';
const DATABASE_ID = '(default)';
const ORIGIN = 'https://ima-msn-national.web.app';
const TEST_ENC_KEY_B64 = Buffer.alloc(32, 7).toString('base64');
const TEST_HMAC_KEY_B64 = Buffer.alloc(32, 9).toString('base64');

function makeEnv(extra?: Partial<WorkerEnv>): WorkerEnv {
  return {
    FIREBASE_PROJECT_ID: PROJECT_ID,
    FIREBASE_DATABASE_ID: DATABASE_ID,
    ALLOWED_ORIGINS: ORIGIN,
    PHONE_ENCRYPTION_KEY_V1: TEST_ENC_KEY_B64,
    PHONE_LOOKUP_HMAC_KEY_V1: TEST_HMAC_KEY_B64,
    PHONE_ENCRYPTION_ACTIVE_VERSION: '1',
    PHONE_LOOKUP_ACTIVE_VERSION: '1',
    ...extra,
  };
}

async function createSigner() {
  const keyPair = await webcrypto.subtle.generateKey(
    {
      name: 'RSASSA-PKCS1-v1_5',
      modulusLength: 2048,
      publicExponent: new Uint8Array([1, 0, 1]),
      hash: 'SHA-256',
    },
    true,
    ['sign', 'verify']
  );
  const mintToken = async (uid: string, email: string, nowSec: number, emailVerified = true) => {
    const enc = new TextEncoder();
    const h = bytesToBase64Url(enc.encode(JSON.stringify({ alg: 'RS256', kid: 'kid1' })));
    const p = bytesToBase64Url(
      enc.encode(
        JSON.stringify({
          iss: `https://securetoken.google.com/${PROJECT_ID}`,
          aud: PROJECT_ID,
          sub: uid,
          email,
          email_verified: emailVerified,
          auth_time: nowSec - 10,
          iat: nowSec - 10,
          exp: nowSec + 3600,
        })
      )
    );
    const sig = await webcrypto.subtle.sign(
      'RSASSA-PKCS1-v1_5',
      keyPair.privateKey,
      enc.encode(`${h}.${p}`)
    );
    return `${h}.${p}.${bytesToBase64Url(new Uint8Array(sig))}`;
  };
  return {
    resolvePublicKey: async () => keyPair.publicKey as unknown as CryptoKey,
    mintToken,
  };
}

function makeActor(
  overrides: Omit<Partial<AuthenticatedActor>, 'user'> & { user?: Partial<UserRecord> }
): AuthenticatedActor {
  const now = 1_766_700_000_000;
  const uid = overrides.uid ?? 'actor_1';
  const email = overrides.email ?? 'actor@imamsn.org';
  const role = overrides.role ?? 'ADMIN';
  const isSuperAdmin = overrides.isSuperAdmin ?? false;
  const user: UserRecord = {
    id: uid,
    uid,
    email,
    fullName: overrides.user?.fullName ?? 'Actor User',
    role,
    isActive: true,
    isBanned: false,
    accountStatus: 'ACTIVE',
    isSuperAdmin,
    passwordHash: '',
    passwordSalt: '',
    createdAt: now,
    updatedAt: now,
    ...overrides.user,
  };
  return {
    uid,
    email,
    emailVerified: overrides.emailVerified ?? true,
    role,
    isSuperAdmin,
    user,
  };
}

test('authenticateRequest ignores spoofed isSuperAdmin stored in Firestore user document', async () => {
  const store = new MockFirestoreStore();
  const signer = await createSigner();
  const nowSec = 1_766_700_000;

  store.seedDoc('users/uid_spoof', {
    id: 'uid_spoof',
    uid: 'uid_spoof',
    email: 'evil-admin@imamsn.org',
    fullName: 'Evil Admin',
    role: 'ADMIN',
    isSuperAdmin: true,
    isActive: true,
    isBanned: false,
    createdAt: nowSec * 1000,
    updatedAt: nowSec * 1000,
  });

  const token = await signer.mintToken('uid_spoof', 'evil-admin@imamsn.org', nowSec);
  const req = new Request('https://api.example/api/admin/users', {
    headers: { Authorization: `Bearer ${token}` },
  });
  const actor = await authenticateRequest(req, makeEnv(), store, signer.resolvePublicKey, nowSec);
  assert.equal(actor.isSuperAdmin, false);
  assert.equal(actor.user.isSuperAdmin, false);

  // Genuine verified Super Admin email is recognized
  store.seedDoc('users/uid_super', {
    id: 'uid_super',
    uid: 'uid_super',
    email: SUPER_ADMIN_EMAIL,
    fullName: 'Super Admin',
    role: 'ADMIN',
    isSuperAdmin: false,
    isActive: true,
    isBanned: false,
    createdAt: nowSec * 1000,
    updatedAt: nowSec * 1000,
  });
  const superToken = await signer.mintToken('uid_super', SUPER_ADMIN_EMAIL, nowSec);
  const superActor = await authenticateRequest(
    new Request('https://api.example/api/admin/users', {
      headers: { Authorization: `Bearer ${superToken}` },
    }),
    makeEnv(),
    store,
    signer.resolvePublicKey,
    nowSec
  );
  assert.equal(superActor.isSuperAdmin, true);
});

test('State-scoped admin cannot update cross-state participant PII even with spoofed body.state', async () => {
  const store = new MockFirestoreStore();
  const now = 1_766_700_000_000;
  store.seedDoc('users/p_mh', {
    id: 'p_mh',
    uid: 'p_mh',
    email: 'mh@med.edu',
    fullName: 'MH Student',
    role: 'PARTICIPANT',
    isActive: true,
    createdAt: now,
    updatedAt: now,
  });
  store.seedDoc('participants/p_mh', {
    id: 'p_mh',
    uid: 'p_mh',
    participantId: 'IMAMSN-2026-00001',
    fullName: 'MH Student',
    email: 'mh@med.edu',
    college: 'Grant Medical College',
    batchYear: '2024',
    state: 'Maharashtra',
    phoneVerified: false,
    createdAt: now,
    updatedAt: now,
  });

  const gjAdmin = makeActor({
    uid: 'admin_gj',
    email: 'gj-admin@imamsn.org',
    role: 'ADMIN',
    user: { adminStateScope: 'Gujarat' },
  });

  await assert.rejects(
    () =>
      handleEncryptOrUpdateMobile({
        store,
        env: makeEnv(),
        actor: gjAdmin,
        body: {
          userId: 'p_mh',
          mobileNumber: '9876543210',
          state: 'Gujarat',
        },
        now,
      }),
    (err: unknown) => err instanceof WorkerHttpError && err.status === 403
  );
});

test('SET_QUESTION_TIME_LIMIT preserves assigned QM live edits, blocks cross-quiz IDOR & ended quizzes, and writes audit log', async () => {
  const store = new MockFirestoreStore();
  const now = 1_766_700_000_000;
  const qmActor = makeActor({ uid: 'qm_1', email: 'qm@imamsn.org', role: 'QUIZ_MASTER' });

  const makeQuiz = (id: string, status: QuizEvent['status']) => ({
    id,
    title: `Quiz ${id}`,
    shortDescription: '',
    detailedDescription: '',
    organizingCommittee: 'IMA MSN',
    category: 'General',
    competitionScope: 'NATIONAL_COUNCIL',
    eligibilityCriteria: '',
    targetAudience: '',
    collegeRestrictions: '',
    yearRestrictions: '',
    registrationOpensAt: '',
    registrationClosesAt: '',
    registrationOpen: false,
    quizStartsAt: '',
    durationMinutes: 30,
    participantCapacity: 100,
    registeredCount: 0,
    questionCount: 1,
    activeSessionCount: 0,
    submittedSessionCount: 0,
    contactName: '',
    contactEmail: '',
    contactPhone: '',
    instructions: '',
    termsAndConditions: '',
    flyer: null,
    status,
    resultApprovalStatus: 'NOT_PREPARED',
    assignedQuizMasterIds: ['qm_1'],
    config: {
      mode: 'SYNCHRONIZED',
      securityMode: 'STANDARD',
      totalDurationSeconds: 1800,
      defaultQuestionTimerSeconds: 45,
      randomizeQuestions: false,
      randomizeOptions: false,
      allowRevisiting: true,
      allowMultipleAttempts: false,
      autoSubmitOnDeadline: true,
      answerDisclosurePolicy: 'AFTER_RESULT_APPROVAL',
      showScoreAfterApproval: true,
      showLiveLeaderboard: false,
      leaderboardEnabled: true,
      tieBreakers: [],
      scoring: {
        defaultCorrectMarks: 4,
        defaultIncorrectMarks: 0,
        negativeMarkingEnabled: false,
        negativeMarkValue: 0,
        timeBonusEnabled: false,
        timeBonusFormula: 'LINEAR_DECAY',
        minScoreLimit: 0,
        maxScoreLimit: null,
      },
      integrityPolicy: {
        securityMode: 'STANDARD',
        fullscreenRequired: false,
        tabSwitchLimit: 5,
        focusLossLimit: 5,
        copyPasteBlocked: false,
        autoSubmitOnViolationLimit: false,
        requireConsentCheckbox: true,
      },
      synchronizedCurrentQuestionIndex: 0,
      synchronizedQuestionStartedAt: now - 5000,
    },
    startedAt: now - 5000,
    pausedAt: null,
    endedAt: null,
    createdBy: 'admin_1',
    createdAt: now - 10_000,
    updatedAt: now - 5000,
  });

  const liveState: LiveQuizSessionState = {
    quizId: 'quiz_a',
    status: 'LIVE',
    stage: 'QUESTION_LIVE',
    currentQuestionIndex: 0,
    currentQuestionId: 'q_a1',
    releasedQuestionIds: ['q_a1'],
    skippedQuestionIds: [],
    questionTimeLimitSeconds: 45,
    questionReleasedAt: now - 5000,
    questionDeadlineAt: now + 40_000,
    timerStatus: 'RUNNING',
    timerPausedRemainingMs: null,
    timerTotalPausedMs: 0,
    responsesLocked: false,
    answerRevealed: false,
    explanationVisible: false,
    displayLeaderboard: false,
    participantCanViewLeaderboard: false,
    leaderboardVisibleLimit: 10,
    leaderboardVersion: 1,
    updatedAt: now - 5000,
  };

  store.seedDoc('quizzes/quiz_a', makeQuiz('quiz_a', 'LIVE') as unknown as Record<string, unknown>);
  store.seedDoc('quizzes/quiz_b', makeQuiz('quiz_b', 'COMPLETED') as unknown as Record<string, unknown>);
  store.seedDoc('live_sessions/quiz_a', liveState as unknown as Record<string, unknown>);
  store.seedDoc('live_sessions/quiz_b', { ...liveState, quizId: 'quiz_b', status: 'COMPLETED' } as unknown as Record<string, unknown>);
  store.seedDoc('questions/q_a1', { id: 'q_a1', quizId: 'quiz_a', orderIndex: 0, timerSeconds: 45 } as unknown as Record<string, unknown>);
  store.seedDoc('questions/q_other', { id: 'q_other', quizId: 'quiz_b', orderIndex: 0, timerSeconds: 45 } as unknown as Record<string, unknown>);

  // Legitimate live timer update succeeds & syncs live_sessions + audit log
  const okRes = await handleLiveHostAction({
    store,
    actor: qmActor,
    quizId: 'quiz_a',
    body: { action: 'SET_QUESTION_TIME_LIMIT', questionId: 'q_a1', timeLimitSeconds: 90 },
    now,
  });
  assert.equal(okRes.liveState.questionTimeLimitSeconds, 90);
  const qAfter = await store.getDoc<QuestionPublic>('questions/q_a1');
  assert.equal(qAfter?.data.timerSeconds, 90);
  const audits = await store.queryCollection<AuditLogRecord>('audit_logs', []);
  assert.ok(audits.some((a) => a.data.action === 'LIVE_QUESTION_TIMER_UPDATED'));

  // Cross-quiz question ID rejected with 403
  await assert.rejects(
    () =>
      handleLiveHostAction({
        store,
        actor: qmActor,
        quizId: 'quiz_a',
        body: { action: 'SET_QUESTION_TIME_LIMIT', questionId: 'q_other', timeLimitSeconds: 60 },
        now: now + 1000,
      }),
    (err: unknown) => err instanceof WorkerHttpError && err.status === 403
  );

  // Missing question returns 404
  await assert.rejects(
    () =>
      handleLiveHostAction({
        store,
        actor: qmActor,
        quizId: 'quiz_a',
        body: { action: 'SET_QUESTION_TIME_LIMIT', questionId: 'q_missing', timeLimitSeconds: 60 },
        now: now + 1000,
      }),
    (err: unknown) => err instanceof WorkerHttpError && err.status === 404
  );

  // Completed quiz rejected with 409
  await assert.rejects(
    () =>
      handleLiveHostAction({
        store,
        actor: qmActor,
        quizId: 'quiz_b',
        body: { action: 'SET_QUESTION_TIME_LIMIT', questionId: 'q_other', timeLimitSeconds: 60 },
        now: now + 1000,
      }),
    (err: unknown) => err instanceof WorkerHttpError && err.status === 409
  );
});

test('handleAdminDeleteUser deletes Auth first, blocks protected accounts, cleans dependents & ownership-verified phone_index', async () => {
  const store = new MockFirestoreStore();
  const now = 1_766_700_000_000;
  const superActor = makeActor({ uid: 'super_1', email: SUPER_ADMIN_EMAIL, role: 'ADMIN', isSuperAdmin: true });

  store.seedDoc('users/u_del', {
    id: 'u_del',
    uid: 'u_del',
    email: 'del@med.edu',
    fullName: 'Delete Me',
    role: 'PARTICIPANT',
    isActive: true,
    createdAt: now,
    updatedAt: now,
  });
  store.seedDoc('participants/u_del', {
    id: 'u_del',
    uid: 'u_del',
    participantId: 'IMAMSN-2026-11111',
    fullName: 'Delete Me',
    email: 'del@med.edu',
    college: 'AIIMS',
    batchYear: '2024',
    state: 'Delhi',
    mobileLookupHmac: 'hmac_foreign',
    phoneVerified: false,
    createdAt: now,
    updatedAt: now,
  });
  // Foreign owner's phone_index MUST NOT be deleted
  store.seedDoc('phone_index/hmac_foreign', {
    digest: 'hmac_foreign',
    userId: 'other_user',
    updatedAt: now,
  });
  store.seedDoc('registrations/reg_1', {
    id: 'reg_1',
    quizId: 'q1',
    userId: 'u_del',
    status: 'REGISTERED',
    registeredAt: now,
  });
  store.seedDoc('quizzes/q1', {
    id: 'q1',
    title: 'Quiz 1',
    registeredCount: 3,
    assignedQuizMasterIds: ['u_del', 'qm_keep'],
  });

  // Failing Auth deletion leaves Firestore intact
  const failingAuth: FirebaseAdminAuthClient = {
    lookupUser: async () => ({ exists: true, disabled: false }),
    setUserDisabled: async () => ({ updated: true, notFound: false, disabled: true }),
    deleteUser: async () => {
      throw new WorkerHttpError('Auth delete failed', 503, undefined, 'FIREBASE_AUTH_UPSTREAM_UNAVAILABLE');
    },
  };
  await assert.rejects(() =>
    handleAdminDeleteUser({
      store,
      env: makeEnv(),
      actor: superActor,
      userId: 'u_del',
      now,
      authClient: failingAuth,
    })
  );
  assert.ok(await store.getDoc('users/u_del'), 'user doc must remain when Auth deletion fails');

  // Self-delete blocked
  await assert.rejects(
    () =>
      handleAdminDeleteUser({
        store,
        env: makeEnv(),
        actor: superActor,
        userId: 'super_1',
        now,
        authClient: failingAuth,
      }),
    (err: unknown) => err instanceof WorkerHttpError && err.status === 400
  );

  // Successful delete removes Auth, user, participant, dependents, unassigns QM, decrements counter, keeps foreign phone_index
  let authDeletedUid: string | null = null;
  const okAuth: FirebaseAdminAuthClient = {
    lookupUser: async () => ({ exists: true, disabled: false }),
    setUserDisabled: async () => ({ updated: true, notFound: false, disabled: true }),
    deleteUser: async (uid) => {
      authDeletedUid = uid;
      return { deleted: true, alreadyMissing: false };
    },
  };
  const delRes = await handleAdminDeleteUser({
    store,
    env: makeEnv(),
    actor: superActor,
    userId: 'u_del',
    now,
    authClient: okAuth,
  });
  assert.equal(delRes.deleted, true);
  assert.equal(authDeletedUid, 'u_del');
  assert.equal(await store.getDoc('users/u_del'), null);
  assert.equal(await store.getDoc('participants/u_del'), null);
  assert.equal(await store.getDoc('registrations/reg_1'), null);
  assert.ok(await store.getDoc('phone_index/hmac_foreign'), 'foreign phone_index must be preserved');
  const q1After = await store.getDoc<QuizEvent>('quizzes/q1');
  assert.equal(q1After?.data.registeredCount, 2);
  assert.deepEqual(q1After?.data.assignedQuizMasterIds, ['qm_keep']);
});

test('handleAdminBanOrUnbanUser handles legacy isActive: undefined, manual deactivation, and independent Auth disable safely', async () => {
  const store = new MockFirestoreStore();
  const now = 1_766_700_000_000;
  const superActor = makeActor({ uid: 'super_1', email: SUPER_ADMIN_EMAIL, role: 'ADMIN', isSuperAdmin: true });

  // 1) Legacy user (isActive omitted) banned then unbanned -> ACTIVE & Auth re-enabled
  store.seedDoc('users/u_legacy', {
    id: 'u_legacy',
    uid: 'u_legacy',
    email: 'legacy@med.edu',
    fullName: 'Legacy User',
    role: 'PARTICIPANT',
    createdAt: now,
    updatedAt: now,
  });
  const authState = new Map<string, boolean>([
    ['u_legacy', false],
    ['u_manual_off', true],
  ]);
  const authClient: FirebaseAdminAuthClient = {
    lookupUser: async (uid) => ({
      exists: authState.has(uid),
      disabled: authState.get(uid) ?? false,
    }),
    setUserDisabled: async (uid, disabled) => {
      if (!authState.has(uid)) return { updated: false, notFound: true, disabled };
      authState.set(uid, disabled);
      return { updated: true, notFound: false, disabled };
    },
    deleteUser: async () => ({ deleted: true, alreadyMissing: false }),
  };

  const ban1 = await handleAdminBanOrUnbanUser({
    store,
    env: makeEnv(),
    actor: superActor,
    userId: 'u_legacy',
    body: { banned: true, reason: 'Rule violation' },
    now,
    authClient,
  });
  assert.equal(ban1.authSyncStatus, 'disabled');
  assert.equal(ban1.user.accountStatus, 'BANNED');
  assert.equal(authState.get('u_legacy'), true);

  const unban1 = await handleAdminBanOrUnbanUser({
    store,
    env: makeEnv(),
    actor: superActor,
    userId: 'u_legacy',
    body: { banned: false },
    now: now + 1000,
    authClient,
  });
  assert.equal(unban1.authSyncStatus, 'enabled');
  assert.equal(unban1.user.accountStatus, 'ACTIVE');
  assert.equal(authState.get('u_legacy'), false);

  // 2) Independently deactivated user (isActive: false & Auth disabled outside portal ban) stays INACTIVE & disabled
  store.seedDoc('users/u_manual_off', {
    id: 'u_manual_off',
    uid: 'u_manual_off',
    email: 'manual@med.edu',
    fullName: 'Manual Off',
    role: 'PARTICIPANT',
    isActive: false,
    createdAt: now,
    updatedAt: now,
  });
  const ban2 = await handleAdminBanOrUnbanUser({
    store,
    env: makeEnv(),
    actor: superActor,
    userId: 'u_manual_off',
    body: { banned: true },
    now,
    authClient,
  });
  assert.equal(ban2.authSyncStatus, 'preserved_disabled');

  const unban2 = await handleAdminBanOrUnbanUser({
    store,
    env: makeEnv(),
    actor: superActor,
    userId: 'u_manual_off',
    body: { banned: false },
    now: now + 1000,
    authClient,
  });
  assert.equal(unban2.authSyncStatus, 'preserved_disabled');
  assert.equal(unban2.user.accountStatus, 'INACTIVE');
  assert.equal(authState.get('u_manual_off'), true);
});

test('Malformed URL percent-encoding returns HTTP 400 instead of 500', async () => {
  const store = new MockFirestoreStore();
  const handler = createWorkerFetchHandler({
    envOverride: makeEnv(),
    storeFactory: () => store,
    nowFn: () => 1_766_700_000_000,
  });
  const res = await handler(
    new Request('https://api.example/api/exam/%E0%A4%A/start', { method: 'POST' }),
    makeEnv()
  );
  assert.equal(res.status, 400);
});

test('handleMigrateMobilePii paginates via afterDocId cursor across multiple pages', async () => {
  const store = new MockFirestoreStore();
  const now = 1_766_700_000_000;
  const superActor = makeActor({ uid: 'super_1', email: SUPER_ADMIN_EMAIL, role: 'ADMIN', isSuperAdmin: true });
  for (let i = 1; i <= 5; i += 1) {
    const id = `p_0${i}`;
    store.seedDoc(`participants/${id}`, {
      id,
      uid: id,
      participantId: `IMAMSN-2026-0000${i}`,
      fullName: `Student ${i}`,
      email: `s${i}@med.edu`,
      college: 'GMC',
      batchYear: '2024',
      state: 'Gujarat',
      mobileNumber: `987654321${i}`,
      phoneVerified: false,
      createdAt: now,
      updatedAt: now,
    } as unknown as Record<string, unknown>);
  }

  const env = makeEnv();
  const page1 = await handleMigrateMobilePii({
    store,
    env,
    actor: superActor,
    body: { mode: 'inventory', collection: 'participants', batchSize: 2 },
    now,
  });
  assert.equal(page1.processedCount, 2);
  assert.equal(page1.hasMore, true);
  assert.equal(page1.nextCursor, 'p_02');

  const page2 = await handleMigrateMobilePii({
    store,
    env,
    actor: superActor,
    body: { mode: 'inventory', collection: 'participants', batchSize: 2, cursor: page1.nextCursor },
    now,
  });
  assert.equal(page2.processedCount, 2);
  assert.equal(page2.hasMore, true);
  assert.equal(page2.nextCursor, 'p_04');

  const page3 = await handleMigrateMobilePii({
    store,
    env,
    actor: superActor,
    body: { mode: 'inventory', collection: 'participants', batchSize: 2, cursor: page2.nextCursor },
    now,
  });
  assert.equal(page3.processedCount, 1);
  assert.equal(page3.hasMore, false);
  assert.equal(page3.nextCursor, null);
});

test('reconGuard ignores X-Forwarded-For unless explicitly enabled and uses neutral actorRole', async () => {
  resetReconGuardForTests();
  const store = new MockFirestoreStore();
  const r1 = new Request('https://api.example/api/admin/export-all', {
    headers: { 'X-Forwarded-For': '198.51.100.1' },
  });
  const r2 = new Request('https://api.example/api/admin/export-all', {
    headers: { 'X-Forwarded-For': '198.51.100.2' },
  });

  // Default (production): spoofed X-Forwarded-For ignored
  assert.equal(await hashClientKey(r1), await hashClientKey(r2));
  // Local dev opt-in: X-Forwarded-For respected
  assert.notEqual(await hashClientKey(r1, undefined, true), await hashClientKey(r2, undefined, true));

  await recordDecoyHit({
    request: r1,
    decoy: DECOY_ENDPOINTS[0],
    now: 1_766_700_000_000,
    store,
  });
  const audits = await store.queryCollection<AuditLogRecord>('audit_logs', []);
  assert.equal(audits.length, 1);
  assert.equal(audits[0].data.actorRole, 'ANONYMOUS');
  assert.notEqual(audits[0].data.actorRole, 'PARTICIPANT');
});
