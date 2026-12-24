// ============================================================================
// COMPREHENSIVE SECURITY & INTEGRATION TEST SUITE (CLOUDFLARE WORKER BACKEND)
// Exercises RS256 Firebase Auth verification, RBAC, CORS, exam option-map
// confidentiality, live window/grading concurrency, capacity limits, Admin
// approval gating, and answer-key disclosure policies.
// ============================================================================

import assert from 'node:assert/strict';
import { webcrypto } from 'node:crypto';
import test from 'node:test';
import {
  DEFAULT_INTEGRITY_POLICY,
  getIntegrityPolicyForSecurityMode,
} from '../../shared/integrity';
import {
  CURRENT_INTEGRITY_POLICY_VERSION,
  computePolicyContentHash,
} from '../../shared/integrityPolicy';
import type {
  AnswerKeyRecord,
  ExaminationConfig,
  ParticipantProfile,
  PublicUser,
  QuestionPublic,
  QuizEvent,
} from '../../shared/types';
import { resolveWorkerSecretsFromEnv } from '../scripts/sync-secrets.mjs';
import { bytesToBase64Url, decodeJwtPart } from '../src/auth/firebaseAuth';
import {
  buildFirestoreEndpoints,
  resetFirestoreRestClientCachesForTests,
} from '../src/firestore/restClient';
import { createWorkerFetchHandler } from '../src/router';
import type { FirestoreStore, QueryFilter, WorkerEnv } from '../src/types';
import { MockFirestoreStore } from './mockStore';

function createDefaultExamConfig(
  overrides: Partial<ExaminationConfig> = {}
): ExaminationConfig {
  return {
    mode: 'SYNCHRONIZED',
    totalDurationSeconds: 180,
    defaultQuestionTimerSeconds: 45,
    randomizeQuestions: false,
    randomizeOptions: false,
    allowRevisiting: true,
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
    integrityPolicy: { ...DEFAULT_INTEGRITY_POLICY },
    synchronizedCurrentQuestionIndex: 0,
    synchronizedQuestionStartedAt: null,
    ...overrides,
  };
}

const PROJECT_ID = 'ima-msn-national';
const DATABASE_ID = 'ai-studio-imamsnnationalco-8676cee7-b2d6-4360-a0ce-bbae1ccf5204';
const ALLOWED_ORIGIN = 'https://ima-msn-national.web.app';
const TEST_KID = 'test-key-rs256-1';

const BASE_ENV: WorkerEnv = {
  FIREBASE_PROJECT_ID: PROJECT_ID,
  FIREBASE_DATABASE_ID: DATABASE_ID,
  ALLOWED_ORIGINS: `${ALLOWED_ORIGIN},http://localhost:3000`,
};

async function createEphemeralRsaKeys() {
  const pair = await webcrypto.subtle.generateKey(
    {
      name: 'RSASSA-PKCS1-v1_5',
      modulusLength: 2048,
      publicExponent: new Uint8Array([1, 0, 1]),
      hash: 'SHA-256',
    },
    true,
    ['sign', 'verify']
  );
  return {
    privateKey: pair.privateKey,
    publicKey: pair.publicKey,
    resolvePublicKey: async (kid: string) => (kid === TEST_KID ? pair.publicKey : null),
  };
}

async function mintFirebaseToken(
  privateKey: CryptoKey,
  claims: {
    uid: string;
    email: string;
    emailVerified?: boolean;
    nowSec: number;
    expSec?: number;
    iss?: string;
    aud?: string;
    kid?: string;
    alg?: string;
  }
): Promise<string> {
  const enc = new TextEncoder();
  const header = {
    alg: claims.alg ?? 'RS256',
    typ: 'JWT',
    kid: claims.kid ?? TEST_KID,
  };
  const payload = {
    iss: claims.iss ?? `https://securetoken.google.com/${PROJECT_ID}`,
    aud: claims.aud ?? PROJECT_ID,
    sub: claims.uid,
    user_id: claims.uid,
    email: claims.email,
    email_verified: claims.emailVerified ?? true,
    iat: claims.nowSec - 10,
    auth_time: claims.nowSec - 10,
    exp: claims.expSec ?? claims.nowSec + 3600,
    firebase: { sign_in_provider: 'google.com' },
  };
  const hPart = bytesToBase64Url(enc.encode(JSON.stringify(header)));
  const pPart = bytesToBase64Url(enc.encode(JSON.stringify(payload)));
  const signingInput = `${hPart}.${pPart}`;
  if (header.alg === 'none') {
    return `${signingInput}.`;
  }
  const sig = await webcrypto.subtle.sign(
    'RSASSA-PKCS1-v1_5',
    privateKey,
    enc.encode(signingInput)
  );
  return `${signingInput}.${bytesToBase64Url(new Uint8Array(sig))}`;
}

function seedCoreActors(store: MockFirestoreStore, now: number) {
  const users: PublicUser[] = [
    {
      id: 'admin_1',
      uid: 'admin_1',
      email: 'admin@imamsn.org',
      fullName: 'National Admin',
      role: 'ADMIN',
      isActive: true,
      createdAt: now,
      updatedAt: now,
    },
    {
      id: 'qm_assigned',
      uid: 'qm_assigned',
      email: 'qm1@imamsn.org',
      fullName: 'Dr. Assigned Host',
      role: 'QUIZ_MASTER',
      isActive: true,
      createdAt: now,
      updatedAt: now,
    },
    {
      id: 'qm_other',
      uid: 'qm_other',
      email: 'qm2@imamsn.org',
      fullName: 'Dr. Other Host',
      role: 'QUIZ_MASTER',
      isActive: true,
      createdAt: now,
      updatedAt: now,
    },
    {
      id: 'part_1',
      uid: 'part_1',
      email: 'student1@med.edu',
      fullName: 'Aarav Sharma',
      role: 'PARTICIPANT',
      participantId: 'MSN-1001',
      isActive: true,
      createdAt: now,
      updatedAt: now,
    },
    {
      id: 'part_2',
      uid: 'part_2',
      email: 'student2@med.edu',
      fullName: 'Diya Nair',
      role: 'PARTICIPANT',
      participantId: 'MSN-1002',
      isActive: true,
      createdAt: now,
      updatedAt: now,
    },
    {
      id: 'part_banned',
      uid: 'part_banned',
      email: 'banned@med.edu',
      fullName: 'Banned Account',
      role: 'PARTICIPANT',
      isActive: true,
      isBanned: true,
      banReason: 'Code of conduct breach',
      accountStatus: 'BANNED',
      createdAt: now,
      updatedAt: now,
    },
    {
      id: 'super_unverified',
      uid: 'super_unverified',
      email: 'devanshshah768@gmail.com',
      fullName: 'Unverified Email Holder',
      role: 'PARTICIPANT',
      isActive: true,
      createdAt: now,
      updatedAt: now,
    },
  ];
  for (const u of users) {
    store.seedDoc(`users/${u.id}`, u as unknown as Record<string, unknown>);
  }

  const profiles: ParticipantProfile[] = [
    {
      id: 'part_1',
      uid: 'part_1',
      participantId: 'MSN-1001',
      fullName: 'Aarav Sharma',
      email: 'student1@med.edu',
      mobileNumber: '9876543210',
      college: 'AIIMS New Delhi',
      batchYear: '2022',
      state: 'Delhi',
      phoneVerified: false,
      createdAt: now,
      updatedAt: now,
    },
    {
      id: 'part_2',
      uid: 'part_2',
      participantId: 'MSN-1002',
      fullName: 'Diya Nair',
      email: 'student2@med.edu',
      mobileNumber: '9876543211',
      college: 'CMC Vellore',
      batchYear: '2023',
      state: 'Tamil Nadu',
      phoneVerified: false,
      createdAt: now,
      updatedAt: now,
    },
  ];
  for (const p of profiles) {
    store.seedDoc(`participants/${p.id}`, p as unknown as Record<string, unknown>);
  }
}

function seedQuizWithQuestions(
  store: MockFirestoreStore,
  now: number,
  overrides: Partial<QuizEvent> = {}
) {
  const quizId = overrides.id ?? 'quiz_cardio';
  const cfg = createDefaultExamConfig({
    mode: 'INDIVIDUAL',
    randomizeQuestions: false,
    randomizeOptions: true,
    totalDurationSeconds: 180,
    ...(overrides.config ?? {}),
  });

  const quiz: QuizEvent = {
    id: quizId,
    title: 'National Cardiology Championship',
    shortDescription: 'Clinical ECG & hemodynamics challenge',
    detailedDescription: 'Comprehensive national medical quiz championship round.',
    organizingCommittee: 'IMA MSN',
    category: 'Cardiology',
    competitionScope: 'NATIONAL_COUNCIL',
    eligibilityCriteria: 'MBBS',
    targetAudience: 'Undergraduate MBBS Students',
    collegeRestrictions: 'Open to all NMC-recognized medical colleges',
    yearRestrictions: 'All professional years',
    registrationOpensAt: new Date(now - 3600_000).toISOString(),
    registrationOpen: true,
    registrationClosesAt: new Date(now + 3600_000).toISOString(),
    quizStartsAt: new Date(now).toISOString(),
    durationMinutes: 10,
    participantCapacity: 100,
    contactName: 'Council Convener',
    contactEmail: 'council@imamsn.org',
    contactPhone: '9800000000',
    instructions: 'Answer carefully.',
    termsAndConditions: 'Standard academic integrity applies.',
    flyer: null,
    status: 'PUBLISHED',
    resultApprovalStatus: 'NOT_PREPARED',
    assignedQuizMasterIds: ['qm_assigned'],
    registeredCount: 0,
    questionCount: 2,
    startedAt: null,
    pausedAt: null,
    endedAt: null,
    config: cfg,
    createdBy: 'admin_1',
    createdAt: now,
    updatedAt: now,
    ...overrides,
  };
  store.seedDoc(`quizzes/${quizId}`, quiz as unknown as Record<string, unknown>);

  const q1: QuestionPublic = {
    id: `${quizId}_q1`,
    quizId,
    orderIndex: 0,
    stem: 'Which lead group best reflects an inferior wall STEMI?',
    options: ['II, III, aVF', 'V1, V2', 'I, aVL', 'V5, V6'],
    marks: 4,
    timerSeconds: 30,
    createdBy: 'qm_assigned',
    createdAt: now,
    updatedAt: now,
  };
  const k1: AnswerKeyRecord = {
    id: q1.id,
    quizId,
    questionId: q1.id,
    correctOptionIndex: 0,
    explanation: 'Leads II, III, and aVF examine the inferior myocardial wall.',
    updatedBy: 'qm_assigned',
    updatedAt: now,
  };

  const q2: QuestionPublic = {
    id: `${quizId}_q2`,
    quizId,
    orderIndex: 1,
    stem: 'First-line definitive therapy for torsades de pointes in a hemodynamically stable patient:',
    options: ['Amiodarone IV', 'Magnesium sulfate IV', 'Adenosine IV', 'Digoxin IV'],
    marks: 4,
    timerSeconds: 30,
    createdBy: 'qm_assigned',
    createdAt: now,
    updatedAt: now,
  };
  const k2: AnswerKeyRecord = {
    id: q2.id,
    quizId,
    questionId: q2.id,
    correctOptionIndex: 1,
    explanation: 'IV Magnesium sulfate stabilizes myocardial repolarization immediately.',
    updatedBy: 'qm_assigned',
    updatedAt: now,
  };

  store.seedDoc(`questions/${q1.id}`, q1 as unknown as Record<string, unknown>);
  store.seedDoc(`questions/${q2.id}`, q2 as unknown as Record<string, unknown>);
  store.seedDoc(`answer_keys/${k1.id}`, k1 as unknown as Record<string, unknown>);
  store.seedDoc(`answer_keys/${k2.id}`, k2 as unknown as Record<string, unknown>);
  return { quiz, q1, q2, k1, k2 };
}

async function callApi(
  handler: ReturnType<typeof createWorkerFetchHandler>,
  path: string,
  options: {
    method?: string;
    token?: string;
    origin?: string;
    body?: unknown;
  } = {}
) {
  const headers: Record<string, string> = {};
  if (options.origin !== undefined) {
    headers.Origin = options.origin;
  } else {
    headers.Origin = ALLOWED_ORIGIN;
  }
  if (options.token) {
    headers.Authorization = `Bearer ${options.token}`;
  }
  if (options.body !== undefined) {
    headers['Content-Type'] = 'application/json';
  }
  const req = new Request(`https://worker.example${path}`, {
    method: options.method ?? 'GET',
    headers,
    ...(options.body !== undefined ? { body: JSON.stringify(options.body) } : {}),
  });
  const res = await handler(req, BASE_ENV);
  const text = await res.text();
  let json: unknown = null;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    json = text;
  }
  return { status: res.status, headers: res.headers, json };
}

test('1. Authentication & JWT Verification Security', async () => {
  let now = 1_750_000_000_000;
  const nowSec = Math.floor(now / 1000);
  const store = new MockFirestoreStore();
  seedCoreActors(store, now);
  seedQuizWithQuestions(store, now, { id: 'quiz_auth', status: 'LIVE' });
  const keys = await createEphemeralRsaKeys();

  const handler = createWorkerFetchHandler({
    storeFactory: () => store,
    resolvePublicKey: keys.resolvePublicKey,
    nowFn: () => now,
  });

  // Unauthenticated -> 401
  const noAuth = await callApi(handler, '/api/participant/quizzes/quiz_auth/register', {
    method: 'POST',
  });
  assert.equal(noAuth.status, 401);

  // Expired token -> 401
  const expiredToken = await mintFirebaseToken(keys.privateKey, {
    uid: 'part_1',
    email: 'student1@med.edu',
    nowSec,
    expSec: nowSec - 5,
  });
  const expiredRes = await callApi(handler, '/api/participant/quizzes/quiz_auth/register', {
    method: 'POST',
    token: expiredToken,
  });
  assert.equal(expiredRes.status, 401);

  // Tampered payload signature -> 401
  const validToken = await mintFirebaseToken(keys.privateKey, {
    uid: 'part_1',
    email: 'student1@med.edu',
    nowSec,
  });
  const parts = validToken.split('.');
  const tamperedPayload = bytesToBase64Url(
    new TextEncoder().encode(
      JSON.stringify({
        iss: `https://securetoken.google.com/${PROJECT_ID}`,
        aud: PROJECT_ID,
        sub: 'admin_1',
        email: 'admin@imamsn.org',
        email_verified: true,
        iat: nowSec - 10,
        auth_time: nowSec - 10,
        exp: nowSec + 3600,
      })
    )
  );
  const tamperedRes = await callApi(handler, '/api/participant/quizzes/quiz_auth/register', {
    method: 'POST',
    token: `${parts[0]}.${tamperedPayload}.${parts[2]}`,
  });
  assert.equal(tamperedRes.status, 401);

  // alg: none attack -> 401
  const algNoneToken = await mintFirebaseToken(keys.privateKey, {
    uid: 'admin_1',
    email: 'admin@imamsn.org',
    nowSec,
    alg: 'none',
  });
  const algNoneRes = await callApi(handler, '/api/qm/quizzes/quiz_auth/prepare-results', {
    method: 'POST',
    token: algNoneToken,
  });
  assert.equal(algNoneRes.status, 401);

  // Wrong aud -> 401
  const wrongAudToken = await mintFirebaseToken(keys.privateKey, {
    uid: 'part_1',
    email: 'student1@med.edu',
    nowSec,
    aud: 'wrong-firebase-project',
  });
  const wrongAudRes = await callApi(handler, '/api/participant/quizzes/quiz_auth/register', {
    method: 'POST',
    token: wrongAudToken,
  });
  assert.equal(wrongAudRes.status, 401);

  // Uninitialized user (no users/{uid} doc) -> 403
  const ghostToken = await mintFirebaseToken(keys.privateKey, {
    uid: 'ghost_user',
    email: 'ghost@med.edu',
    nowSec,
  });
  const ghostRes = await callApi(handler, '/api/participant/quizzes/quiz_auth/register', {
    method: 'POST',
    token: ghostToken,
  });
  assert.equal(ghostRes.status, 403);

  // Banned user -> 403
  const bannedToken = await mintFirebaseToken(keys.privateKey, {
    uid: 'part_banned',
    email: 'banned@med.edu',
    nowSec,
  });
  const bannedRes = await callApi(handler, '/api/participant/quizzes/quiz_auth/register', {
    method: 'POST',
    token: bannedToken,
  });
  assert.equal(bannedRes.status, 403);

  // Unverified devanshshah768@gmail.com must NOT get SuperAdmin ADMIN escalation!
  const unverifiedSuperToken = await mintFirebaseToken(keys.privateKey, {
    uid: 'super_unverified',
    email: 'devanshshah768@gmail.com',
    emailVerified: false,
    nowSec,
  });
  const escRes = await callApi(handler, '/api/admin/reports/quiz_auth/decide', {
    method: 'POST',
    token: unverifiedSuperToken,
    body: { decision: 'APPROVE' },
  });
  assert.equal(escRes.status, 403);
});

test('2. Strict RBAC & Privilege Escalation Prevention', async () => {
  const now = 1_750_000_000_000;
  const nowSec = Math.floor(now / 1000);
  const store = new MockFirestoreStore();
  seedCoreActors(store, now);
  seedQuizWithQuestions(store, now, { id: 'quiz_rbac', status: 'READY' });
  const keys = await createEphemeralRsaKeys();

  const handler = createWorkerFetchHandler({
    storeFactory: () => store,
    resolvePublicKey: keys.resolvePublicKey,
    nowFn: () => now,
  });

  const partToken = await mintFirebaseToken(keys.privateKey, {
    uid: 'part_1',
    email: 'student1@med.edu',
    nowSec,
  });
  const otherQmToken = await mintFirebaseToken(keys.privateKey, {
    uid: 'qm_other',
    email: 'qm2@imamsn.org',
    nowSec,
  });
  const assignedQmToken = await mintFirebaseToken(keys.privateKey, {
    uid: 'qm_assigned',
    email: 'qm1@imamsn.org',
    nowSec,
  });

  // Participant cannot trigger host action, quiz control, prepare results, or admin report decision
  assert.equal(
    (
      await callApi(handler, '/api/live/quiz_rbac/host-action', {
        method: 'POST',
        token: partToken,
        body: { action: 'START_LIVE_QUIZ' },
      })
    ).status,
    403
  );
  assert.equal(
    (
      await callApi(handler, '/api/qm/quizzes/quiz_rbac/control', {
        method: 'POST',
        token: partToken,
        body: { action: 'START' },
      })
    ).status,
    403
  );
  assert.equal(
    (
      await callApi(handler, '/api/qm/quizzes/quiz_rbac/prepare-results', {
        method: 'POST',
        token: partToken,
      })
    ).status,
    403
  );

  // Unassigned QM cannot control or prepare results on someone else's quiz
  assert.equal(
    (
      await callApi(handler, '/api/qm/quizzes/quiz_rbac/control', {
        method: 'POST',
        token: otherQmToken,
        body: { action: 'START' },
      })
    ).status,
    403
  );
  assert.equal(
    (
      await callApi(handler, '/api/live/quiz_rbac/host-action', {
        method: 'POST',
        token: otherQmToken,
        body: { action: 'RELEASE_QUESTION', questionIndex: 0 },
      })
    ).status,
    403
  );

  // Assigned QM cannot approve their own prepared results (Admin only)
  const qmPrep = await callApi(handler, '/api/qm/quizzes/quiz_rbac/prepare-results', {
    method: 'POST',
    token: assignedQmToken,
  });
  assert.equal(qmPrep.status, 200);

  const qmApprove = await callApi(handler, '/api/admin/reports/quiz_rbac/decide', {
    method: 'POST',
    token: assignedQmToken,
    body: { decision: 'APPROVE' },
  });
  assert.equal(qmApprove.status, 403);
});

test('3. Strict CORS Allowlist & Health Endpoint', async () => {
  const now = 1_750_000_000_000;
  const store = new MockFirestoreStore();
  const keys = await createEphemeralRsaKeys();
  const handler = createWorkerFetchHandler({
    storeFactory: () => store,
    resolvePublicKey: keys.resolvePublicKey,
    nowFn: () => now,
  });

  // Disallowed origin rejected 403
  const badCors = await callApi(handler, '/health', { origin: 'https://evil-phishing.example' });
  assert.equal(badCors.status, 403);

  const badPreflight = await callApi(handler, '/api/exam/q/start', {
    method: 'OPTIONS',
    origin: 'https://evil-phishing.example',
  });
  assert.equal(badPreflight.status, 403);

  // Allowed origin gets exact echo, never *
  const goodCors = await callApi(handler, '/health', { origin: ALLOWED_ORIGIN });
  assert.equal(goodCors.status, 200);
  assert.equal(goodCors.headers.get('Access-Control-Allow-Origin'), ALLOWED_ORIGIN);
  assert.notEqual(goodCors.headers.get('Access-Control-Allow-Origin'), '*');
  assert.equal((goodCors.json as { zeroCostWorker?: boolean }).zeroCostWorker, true);

  const goodPreflight = await callApi(handler, '/api/exam/q/start', {
    method: 'OPTIONS',
    origin: ALLOWED_ORIGIN,
  });
  assert.equal(goodPreflight.status, 204);
  assert.equal(goodPreflight.headers.get('Access-Control-Allow-Origin'), ALLOWED_ORIGIN);
});

test('4. Authoritative Exam Flow, Option-Map Secrecy, Deadline Auto-Submit & Replay Block', async () => {
  let now = 1_750_000_000_000;
  const nowSec = Math.floor(now / 1000);
  const store = new MockFirestoreStore();
  seedCoreActors(store, now);
  const { q1 } = seedQuizWithQuestions(store, now, {
    id: 'quiz_exam',
    status: 'LIVE',
    config: createDefaultExamConfig({
      mode: 'INDIVIDUAL',
      randomizeQuestions: false,
      randomizeOptions: true,
      totalDurationSeconds: 120,
      autoSubmitOnDeadline: true,
    }),
  });
  const keys = await createEphemeralRsaKeys();
  const handler = createWorkerFetchHandler({
    storeFactory: () => store,
    resolvePublicKey: keys.resolvePublicKey,
    nowFn: () => now,
  });

  const part1Token = await mintFirebaseToken(keys.privateKey, {
    uid: 'part_1',
    email: 'student1@med.edu',
    nowSec,
  });

  // Unregistered participant cannot start exam -> 403
  const unregStart = await callApi(handler, '/api/exam/quiz_exam/start', {
    method: 'POST',
    token: part1Token,
    body: {},
  });
  assert.equal(unregStart.status, 403);

  // Register first with verifiable consent acceptance
  const examHash = await computePolicyContentHash('Standard academic integrity applies.');
  const regRes = await callApi(handler, '/api/participant/quizzes/quiz_exam/register', {
    method: 'POST',
    token: part1Token,
    body: {
      consent: {
        accepted: true,
        policyVersion: CURRENT_INTEGRITY_POLICY_VERSION,
        policyContentHash: examHash,
      },
    },
  });
  assert.equal(regRes.status, 200);

  // Start exam
  const startRes = await callApi(handler, '/api/exam/quiz_exam/start', {
    method: 'POST',
    token: part1Token,
    body: { deviceInfo: { viewportWidth: 1280, viewportHeight: 800 } },
  });
  assert.equal(startRes.status, 200);

  const payload = startRes.json as {
    session: { id: string; optionMaps: Record<string, number[]> };
    questions: Array<{ id: string; options: string[] }>;
  };

  // Client payload and public quiz_sessions doc must NOT expose optionMaps
  assert.deepEqual(payload.session.optionMaps, {});
  const storedSession = store.rawGet<{ optionMaps: Record<string, number[]> }>(
    `quiz_sessions/${payload.session.id}`
  );
  assert.deepEqual(storedSession?.optionMaps, {});

  // Private server-only quiz_session_secrets must contain the mapping
  const storedSecret = store.rawGet<{ optionMaps: Record<string, number[]> }>(
    `quiz_session_secrets/${payload.session.id}`
  );
  assert.ok(storedSecret?.optionMaps[q1.id]);
  const perm = storedSecret!.optionMaps[q1.id];
  const expectedDisplayCorrectIdx = perm.indexOf(0);
  assert.equal(payload.questions[0].options[expectedDisplayCorrectIdx], q1.options[0]);

  // Out-of-bounds option rejected 400
  const oobRes = await callApi(handler, '/api/exam/quiz_exam/answer', {
    method: 'POST',
    token: part1Token,
    body: { questionId: q1.id, selectedDisplayOptionIndex: 99 },
  });
  assert.equal(oobRes.status, 400);

  // Submit valid display index -> mapped accurately to original index 0 on server
  const ansRes = await callApi(handler, '/api/exam/quiz_exam/answer', {
    method: 'POST',
    token: part1Token,
    body: {
      questionId: q1.id,
      selectedDisplayOptionIndex: expectedDisplayCorrectIdx,
      idempotencyKey: 'idem-q1-1',
    },
  });
  assert.equal(ansRes.status, 200);

  const savedResp = store.rawGet<{ selectedOriginalOptionIndex: number }>(
    `responses/${payload.session.id}_${q1.id}`
  );
  assert.equal(savedResp?.selectedOriginalOptionIndex, 0);

  // Idempotent retry succeeds 200
  const idemRes = await callApi(handler, '/api/exam/quiz_exam/answer', {
    method: 'POST',
    token: part1Token,
    body: {
      questionId: q1.id,
      selectedDisplayOptionIndex: expectedDisplayCorrectIdx,
      idempotencyKey: 'idem-q1-1',
    },
  });
  assert.equal(idemRes.status, 200);

  // Advance clock past deadline + 2s grace -> answer fails 409 & auto-submits session
  now += 125_000;
  const lateRes = await callApi(handler, '/api/exam/quiz_exam/answer', {
    method: 'POST',
    token: part1Token,
    body: { questionId: 'quiz_exam_q2', selectedDisplayOptionIndex: 1 },
  });
  assert.equal(lateRes.status, 409);

  const afterLateSession = store.rawGet<{ status: string; autoSubmitted: boolean }>(
    `quiz_sessions/${payload.session.id}`
  );
  assert.equal(afterLateSession?.status, 'AUTO_SUBMITTED');
  assert.equal(afterLateSession?.autoSubmitted, true);

  // Duplicate attempt after submission rejected 409
  const reStart = await callApi(handler, '/api/exam/quiz_exam/start', {
    method: 'POST',
    token: part1Token,
    body: {},
  });
  assert.equal(reStart.status, 409);
});

test('5. Live Quiz Window, Concurrent Server Grading, Leaderboard Ranking & Answer Reveal', async () => {
  let now = 1_750_000_000_000;
  const nowSec = Math.floor(now / 1000);
  const store = new MockFirestoreStore();
  seedCoreActors(store, now);
  const { q1, q2 } = seedQuizWithQuestions(store, now, {
    id: 'quiz_live',
    status: 'READY',
    config: createDefaultExamConfig({
      mode: 'SYNCHRONIZED',
      allowRevisiting: false,
      scoring: {
        defaultCorrectMarks: 4,
        defaultIncorrectMarks: 0,
        negativeMarkingEnabled: true,
        negativeMarkValue: 1,
        timeBonusEnabled: true,
        timeBonusFormula: 'LINEAR_DECAY',
        minScoreLimit: null,
        maxScoreLimit: null,
      },
    }),
  });
  const keys = await createEphemeralRsaKeys();
  const handler = createWorkerFetchHandler({
    storeFactory: () => store,
    resolvePublicKey: keys.resolvePublicKey,
    nowFn: () => now,
  });

  const qmToken = await mintFirebaseToken(keys.privateKey, {
    uid: 'qm_assigned',
    email: 'qm1@imamsn.org',
    nowSec,
  });
  const p1Token = await mintFirebaseToken(keys.privateKey, {
    uid: 'part_1',
    email: 'student1@med.edu',
    nowSec,
  });
  const p2Token = await mintFirebaseToken(keys.privateKey, {
    uid: 'part_2',
    email: 'student2@med.edu',
    nowSec,
  });

  const liveHash = await computePolicyContentHash('Standard academic integrity applies.');
  const validConsentBody = {
    consent: {
      accepted: true,
      policyVersion: CURRENT_INTEGRITY_POLICY_VERSION,
      policyContentHash: liveHash,
    },
  };
  await callApi(handler, '/api/participant/quizzes/quiz_live/register', {
    method: 'POST',
    token: p1Token,
    body: validConsentBody,
  });
  await callApi(handler, '/api/participant/quizzes/quiz_live/register', {
    method: 'POST',
    token: p2Token,
    body: validConsentBody,
  });

  // Start live quiz (enters WAITING_ROOM)
  const startLive = await callApi(handler, '/api/live/quiz_live/host-action', {
    method: 'POST',
    token: qmToken,
    body: { action: 'START_LIVE_QUIZ' },
  });
  assert.equal(startLive.status, 200);

  // Participants join live room
  assert.equal(
    (await callApi(handler, '/api/live/quiz_live/join', { method: 'POST', token: p1Token, body: {} }))
      .status,
    200
  );
  assert.equal(
    (await callApi(handler, '/api/live/quiz_live/join', { method: 'POST', token: p2Token, body: {} }))
      .status,
    200
  );

  // Cannot answer in WAITING_ROOM -> 409
  const earlyAns = await callApi(handler, '/api/live/quiz_live/answer', {
    method: 'POST',
    token: p1Token,
    body: { questionId: q1.id, selectedOptionIndex: 0 },
  });
  assert.equal(earlyAns.status, 409);

  // Host releases Q1 (30s timer)
  const rel1 = await callApi(handler, '/api/live/quiz_live/host-action', {
    method: 'POST',
    token: qmToken,
    body: { action: 'RELEASE_QUESTION', questionIndex: 0 },
  });
  assert.equal(rel1.status, 200);

  // Wrong question ID rejected -> 409
  const wrongQAns = await callApi(handler, '/api/live/quiz_live/answer', {
    method: 'POST',
    token: p1Token,
    body: { questionId: q2.id, selectedOptionIndex: 1 },
  });
  assert.equal(wrongQAns.status, 409);

  // Advance 3 seconds, then both participants submit concurrently
  now += 3000;
  const [p1Sub, p2Sub] = await Promise.all([
    callApi(handler, '/api/live/quiz_live/answer', {
      method: 'POST',
      token: p1Token,
      body: { questionId: q1.id, selectedOptionIndex: 0, idempotencyKey: 'p1-q1' }, // Correct
    }),
    callApi(handler, '/api/live/quiz_live/answer', {
      method: 'POST',
      token: p2Token,
      body: { questionId: q1.id, selectedOptionIndex: 2, idempotencyKey: 'p2-q1' }, // Incorrect
    }),
  ]);
  assert.equal(p1Sub.status, 200);
  assert.equal(p2Sub.status, 200);

  // Duplicate submission with different idempotencyKey -> 409; same key -> 200
  assert.equal(
    (
      await callApi(handler, '/api/live/quiz_live/answer', {
        method: 'POST',
        token: p1Token,
        body: { questionId: q1.id, selectedOptionIndex: 1, idempotencyKey: 'different' },
      })
    ).status,
    409
  );
  assert.equal(
    (
      await callApi(handler, '/api/live/quiz_live/answer', {
        method: 'POST',
        token: p1Token,
        body: { questionId: q1.id, selectedOptionIndex: 0, idempotencyKey: 'p1-q1' },
      })
    ).status,
    200
  );

  // Verify immediate authoritative server grading on individual live_responses docs
  const p1Stored = store.rawGet<{ isCorrect: boolean; awardedMarks: number; isGraded: boolean }>(
    `live_responses/quiz_live_${q1.id}_part_1`
  );
  const p2Stored = store.rawGet<{ isCorrect: boolean; awardedMarks: number; isGraded: boolean }>(
    `live_responses/quiz_live_${q1.id}_part_2`
  );
  assert.equal(p1Stored?.isGraded, true);
  assert.equal(p1Stored?.isCorrect, true);
  assert.ok((p1Stored?.awardedMarks ?? 0) > 0 && (p1Stored?.awardedMarks ?? 0) <= 4); // Linear time decay over 30s
  assert.equal(p2Stored?.isCorrect, false);
  assert.equal(p2Stored?.awardedMarks, -1); // Negative marking applied

  // Host reveals Q1 -> revealedAnswerData populated AND live_leaderboards synchronized once for all answers
  const rev1 = await callApi(handler, '/api/live/quiz_live/host-action', {
    method: 'POST',
    token: qmToken,
    body: { action: 'REVEAL_ANSWER', showExplanation: true },
  });
  assert.equal(rev1.status, 200);
  const lb = store.rawGet<{ entries: Array<{ userId: string; rank: number; totalScore: number }> }>(
    'live_leaderboards/quiz_live'
  );
  assert.equal(lb?.entries.length, 2);
  assert.equal(lb?.entries[0].userId, 'part_1');
  assert.equal(lb?.entries[0].rank, 1);
  assert.equal(lb?.entries[1].userId, 'part_2');
  assert.equal(lb?.entries[1].rank, 2);
  const stateRev = (rev1.json as {
    liveState: {
      revealedAnswerData: {
        questionId: string;
        correctOptionIndex: number;
        explanation: string | null;
        distribution: { totalSubmitted: number; optionCounts: number[] };
      } | null;
    };
  }).liveState;
  assert.equal(stateRev.revealedAnswerData?.questionId, q1.id);
  assert.equal(stateRev.revealedAnswerData?.correctOptionIndex, 0);
  assert.equal(stateRev.revealedAnswerData?.distribution.totalSubmitted, 2);
  assert.deepEqual(stateRev.revealedAnswerData?.distribution.optionCounts, [1, 0, 1, 0]);

  // Toggle explanation off hides explanation in revealedAnswerData
  const hideExp = await callApi(handler, '/api/live/quiz_live/host-action', {
    method: 'POST',
    token: qmToken,
    body: { action: 'TOGGLE_EXPLANATION', visible: false },
  });
  assert.equal(hideExp.status, 200);
  assert.equal(
    (hideExp.json as { liveState: { revealedAnswerData: { explanation: string | null } } }).liveState
      .revealedAnswerData.explanation,
    null
  );

  // Next question clears revealedAnswerData
  const nextQ = await callApi(handler, '/api/live/quiz_live/host-action', {
    method: 'POST',
    token: qmToken,
    body: { action: 'NEXT_QUESTION' },
  });
  assert.equal(nextQ.status, 200);
  assert.equal(
    (nextQ.json as { liveState: { revealedAnswerData: unknown; currentQuestionId: string } })
      .liveState.revealedAnswerData,
    null
  );
  assert.equal(
    (nextQ.json as { liveState: { currentQuestionId: string } }).liveState.currentQuestionId,
    q2.id
  );

  // REVISIT_QUESTION blocked when allowRevisiting is false
  const revBlocked = await callApi(handler, '/api/live/quiz_live/host-action', {
    method: 'POST',
    token: qmToken,
    body: { action: 'REVISIT_QUESTION', questionIndex: 0 },
  });
  assert.equal(revBlocked.status, 403);

  // Submitting past Q2 deadline + 2000ms grace locks live session & returns 409
  now += 35_000;
  const expiredSub = await callApi(handler, '/api/live/quiz_live/answer', {
    method: 'POST',
    token: p1Token,
    body: { questionId: q2.id, selectedOptionIndex: 1 },
  });
  assert.equal(expiredSub.status, 409);
  const lockedState = store.rawGet<{ timerStatus: string; responsesLocked: boolean }>(
    'live_sessions/quiz_live'
  );
  assert.equal(lockedState?.timerStatus, 'EXPIRED');
  assert.equal(lockedState?.responsesLocked, true);
});

test('6. Registration Capacity, Admin Approval Gate & Disclosure Policy Enforcement', async () => {
  const now = 1_750_000_000_000;
  const nowSec = Math.floor(now / 1000);
  const store = new MockFirestoreStore();
  seedCoreActors(store, now);
  const { q1 } = seedQuizWithQuestions(store, now, {
    id: 'quiz_cap',
    status: 'LIVE',
    participantCapacity: 1,
    registeredCount: 0,
    config: createDefaultExamConfig({
      mode: 'INDIVIDUAL',
      randomizeQuestions: false,
      randomizeOptions: false,
      answerDisclosurePolicy: 'AFTER_RESULT_APPROVAL',
      leaderboardEnabled: true,
      showScoreAfterApproval: true,
    }),
  });
  const keys = await createEphemeralRsaKeys();
  const handler = createWorkerFetchHandler({
    storeFactory: () => store,
    resolvePublicKey: keys.resolvePublicKey,
    nowFn: () => now,
  });

  const adminToken = await mintFirebaseToken(keys.privateKey, {
    uid: 'admin_1',
    email: 'admin@imamsn.org',
    nowSec,
  });
  const qmToken = await mintFirebaseToken(keys.privateKey, {
    uid: 'qm_assigned',
    email: 'qm1@imamsn.org',
    nowSec,
  });
  const p1Token = await mintFirebaseToken(keys.privateKey, {
    uid: 'part_1',
    email: 'student1@med.edu',
    nowSec,
  });
  const p2Token = await mintFirebaseToken(keys.privateKey, {
    uid: 'part_2',
    email: 'student2@med.edu',
    nowSec,
  });

  const capHash = await computePolicyContentHash('Standard academic integrity applies.');
  const capConsentBody = {
    consent: {
      accepted: true,
      policyVersion: CURRENT_INTEGRITY_POLICY_VERSION,
      policyContentHash: capHash,
    },
  };

  // Capacity = 1: first participant registers (200), duplicate (409), second participant blocked (400)
  assert.equal(
    (
      await callApi(handler, '/api/participant/quizzes/quiz_cap/register', {
        method: 'POST',
        token: p1Token,
        body: capConsentBody,
      })
    ).status,
    200
  );
  assert.equal(
    (
      await callApi(handler, '/api/participant/quizzes/quiz_cap/register', {
        method: 'POST',
        token: p1Token,
        body: capConsentBody,
      })
    ).status,
    409
  );
  assert.equal(
    (
      await callApi(handler, '/api/participant/quizzes/quiz_cap/register', {
        method: 'POST',
        token: p2Token,
        body: capConsentBody,
      })
    ).status,
    400
  );

  // Participant 1 takes & submits exam
  await callApi(handler, '/api/exam/quiz_cap/start', { method: 'POST', token: p1Token, body: {} });
  await callApi(handler, '/api/exam/quiz_cap/answer', {
    method: 'POST',
    token: p1Token,
    body: { questionId: q1.id, selectedDisplayOptionIndex: 0 },
  });
  await callApi(handler, '/api/exam/quiz_cap/submit', { method: 'POST', token: p1Token, body: {} });

  // Quiz Master prepares results -> AWAITING_APPROVAL
  const prep = await callApi(handler, '/api/qm/quizzes/quiz_cap/prepare-results', {
    method: 'POST',
    token: qmToken,
  });
  assert.equal(prep.status, 200);

  // Participant cannot read results before Admin approval -> 403
  assert.equal(
    (
      await callApi(handler, '/api/participant/quizzes/quiz_cap/results', {
        method: 'GET',
        token: p1Token,
      })
    ).status,
    403
  );

  // Admin approves results -> APPROVED_PUBLISHED
  const decide = await callApi(handler, '/api/admin/reports/quiz_cap/decide', {
    method: 'POST',
    token: adminToken,
    body: { decision: 'APPROVE', notes: 'Verified scores' },
  });
  assert.equal(decide.status, 200);

  // Approved + AFTER_RESULT_APPROVAL returns score, answerReview & leaderboard without integrityRiskLevel
  const resAfterApproval = await callApi(handler, '/api/participant/quizzes/quiz_cap/results', {
    method: 'GET',
    token: p1Token,
  });
  assert.equal(resAfterApproval.status, 200);
  const body1 = resAfterApproval.json as {
    totalParticipants: number;
    percentile: number | null;
    myResult: { totalScore: number } | null;
    leaderboard: Array<Record<string, unknown>>;
    answerReview: Array<{ correctOptionIndex: number }> | null;
  };
  assert.equal(body1.myResult?.totalScore, 4);
  assert.equal(typeof body1.totalParticipants, 'number');
  assert.ok(body1.totalParticipants >= 1);
  assert.equal(typeof body1.percentile, 'number');
  assert.ok(body1.leaderboard.length <= 3);
  assert.ok(Array.isArray(body1.answerReview) && body1.answerReview.length === 2);
  assert.equal('integrityRiskLevel' in body1.leaderboard[0], false);
  assert.equal('batchYear' in body1.leaderboard[0], false);
  assert.equal('totalResponseTimeMs' in body1.leaderboard[0], false);

  // Policy: NEVER + showScoreAfterApproval=false + leaderboardEnabled=false
  const quizDoc = store.rawGet<QuizEvent>('quizzes/quiz_cap')!;
  quizDoc.config.answerDisclosurePolicy = 'NEVER';
  quizDoc.config.showScoreAfterApproval = false;
  quizDoc.config.leaderboardEnabled = false;
  store.seedDoc('quizzes/quiz_cap', quizDoc as unknown as Record<string, unknown>);

  const resStrict = await callApi(handler, '/api/participant/quizzes/quiz_cap/results', {
    method: 'GET',
    token: p1Token,
  });
  assert.equal(resStrict.status, 200);
  const body2 = resStrict.json as {
    myResult: unknown;
    leaderboard: unknown[];
    answerReview: unknown;
  };
  assert.equal(body2.myResult, null);
  assert.deepEqual(body2.leaderboard, []);
  assert.equal(body2.answerReview, null);
});

test('7. Readiness Health Endpoint (/api/health/ready)', async () => {
  const now = 1_750_000_000_000;
  const store = new MockFirestoreStore();
  seedCoreActors(store, now);

  const recordedQueries: Array<{
    collectionId: string;
    filters: QueryFilter[];
    options?: { orderByField?: string; direction?: 'ASCENDING' | 'DESCENDING'; limit?: number };
  }> = [];

  const spyStore: FirestoreStore = {
    getDoc: (path) => store.getDoc(path),
    setDoc: (path, data, precondition) => store.setDoc(path, data, precondition),
    patchDoc: (path, data, precondition) => store.patchDoc(path, data, precondition),
    deleteDoc: (path, precondition) => store.deleteDoc(path, precondition),
    batchWrite: (ops) => store.batchWrite(ops),
    runTransaction: (fn) => store.runTransaction(fn),
    queryCollection: async (collectionId, filters, options) => {
      recordedQueries.push({ collectionId, filters, options });
      return store.queryCollection(collectionId, filters, options);
    },
  };

  const healthSecret = 'readiness-secret-token-value-2026';

  // Missing WORKER_HEALTH_CHECK_SECRET on env -> 401
  const handlerNoEnvSecret = createWorkerFetchHandler({
    storeFactory: () => spyStore,
  });
  const missingEnvRes = await handlerNoEnvSecret(
    new Request('https://worker.example/api/health/ready', {
      method: 'GET',
      headers: { 'X-Health-Check-Secret': healthSecret },
    }),
    BASE_ENV
  );
  assert.equal(missingEnvRes.status, 401);
  assert.equal(recordedQueries.length, 0);

  const handlerWithSecret = createWorkerFetchHandler({
    envOverride: { WORKER_HEALTH_CHECK_SECRET: healthSecret },
    storeFactory: () => spyStore,
  });

  // Missing X-Health-Check-Secret header -> 401
  const missingHeaderRes = await handlerWithSecret(
    new Request('https://worker.example/api/health/ready', { method: 'GET' }),
    BASE_ENV
  );
  assert.equal(missingHeaderRes.status, 401);
  assert.equal(recordedQueries.length, 0);

  // Incorrect X-Health-Check-Secret header (both different length and equal length) -> 401
  const wrongShortRes = await handlerWithSecret(
    new Request('https://worker.example/api/health/ready', {
      method: 'GET',
      headers: { 'X-Health-Check-Secret': 'wrong' },
    }),
    BASE_ENV
  );
  assert.equal(wrongShortRes.status, 401);

  const wrongSameLenRes = await handlerWithSecret(
    new Request('https://worker.example/api/health/ready', {
      method: 'GET',
      headers: { 'X-Health-Check-Secret': 'x'.repeat(healthSecret.length) },
    }),
    BASE_ENV
  );
  assert.equal(wrongSameLenRes.status, 401);
  assert.equal(recordedQueries.length, 0);

  // Valid secret without Origin or Firebase Authorization -> 200 {"status":"ready"} + users limit 1
  const readyRes = await handlerWithSecret(
    new Request('https://worker.example/api/health/ready', {
      method: 'GET',
      headers: { 'X-Health-Check-Secret': healthSecret },
    }),
    BASE_ENV
  );
  assert.equal(readyRes.status, 200);
  const readyText = await readyRes.text();
  assert.deepEqual(JSON.parse(readyText), { status: 'ready' });
  assert.equal(readyText.includes('admin@imamsn.org'), false);
  assert.equal(readyText.includes('student1@med.edu'), false);
  assert.equal(readyText.includes('National Admin'), false);
  assert.equal(recordedQueries.length, 1);
  assert.equal(recordedQueries[0].collectionId, 'users');
  assert.deepEqual(recordedQueries[0].filters, []);
  assert.equal(recordedQueries[0].options?.limit, 1);

  // Method check: POST /api/health/ready -> 404 (not matched)
  const postRes = await handlerWithSecret(
    new Request('https://worker.example/api/health/ready', {
      method: 'POST',
      headers: { 'X-Health-Check-Secret': healthSecret },
    }),
    BASE_ENV
  );
  assert.equal(postRes.status, 404);

  // Unexpected Firestore error -> generic 503 with zero credential/token/key/error leakage in body OR logs
  const loggedLines: string[] = [];
  const origConsoleError = console.error;
  console.error = (...args: unknown[]) => {
    loggedLines.push(args.map((a) => String(a)).join(' '));
  };
  try {
    const sensitiveError =
      'OAuth token ya29.super-secret-token failed for firebase-adminsdk@ima-msn.iam.gserviceaccount.com -----BEGIN PRIVATE KEY----- MIIEvQIBADAN';
    const failingStore: FirestoreStore = {
      ...spyStore,
      queryCollection: async () => {
        throw new Error(sensitiveError);
      },
    };
    const handlerFailingQuery = createWorkerFetchHandler({
      envOverride: { WORKER_HEALTH_CHECK_SECRET: healthSecret },
      storeFactory: () => failingStore,
    });
    const failQueryRes = await handlerFailingQuery(
      new Request('https://worker.example/api/health/ready', {
        method: 'GET',
        headers: { 'X-Health-Check-Secret': healthSecret },
      }),
      BASE_ENV
    );
    assert.equal(failQueryRes.status, 503);
    const failQueryText = await failQueryRes.text();
    assert.deepEqual(JSON.parse(failQueryText), {
      status: 'not_ready',
      code: 'FIRESTORE_READINESS_FAILED',
      error: 'Firestore readiness check failed.',
    });
    const expectedRedactedLog = '[health-ready] {"code":"FIRESTORE_READINESS_FAILED","status":503}';
    assert.deepEqual(loggedLines, [expectedRedactedLog]);
    const combinedOutput = `${failQueryText}\n${loggedLines.join('\n')}`;
    assert.equal(combinedOutput.includes('ya29.'), false);
    assert.equal(combinedOutput.includes('PRIVATE KEY'), false);
    assert.equal(combinedOutput.includes('firebase-adminsdk'), false);
    assert.equal(combinedOutput.includes(sensitiveError), false);
    assert.equal(combinedOutput.includes(healthSecret), false);
  } finally {
    console.error = origConsoleError;
  }

  // Default createFirestoreRestStore() path when credentials are missing -> 503 WORKER_CREDENTIALS_MISSING
  const handlerRealStoreNoCreds = createWorkerFetchHandler({
    envOverride: { WORKER_HEALTH_CHECK_SECRET: healthSecret },
  });
  const noCredsRes = await handlerRealStoreNoCreds(
    new Request('https://worker.example/api/health/ready', {
      method: 'GET',
      headers: { 'X-Health-Check-Secret': healthSecret },
    }),
    BASE_ENV
  );
  assert.equal(noCredsRes.status, 503);
  const noCredsBody = (await noCredsRes.json()) as {
    status: string;
    code: string;
    error: string;
  };
  assert.equal(noCredsBody.status, 'not_ready');
  assert.equal(noCredsBody.code, 'WORKER_CREDENTIALS_MISSING');

  // Unauthenticated caller NEVER sees internal diagnostic details even when Worker creds are missing
  const unauthBrokenCredsRes = await handlerRealStoreNoCreds(
    new Request('https://worker.example/api/health/ready', {
      method: 'GET',
      headers: { 'X-Health-Check-Secret': 'wrong-secret' },
    }),
    BASE_ENV
  );
  assert.equal(unauthBrokenCredsRes.status, 401);
  assert.deepEqual(await unauthBrokenCredsRes.json(), { error: 'Unauthorized.' });

  // Existing /health endpoint remains unaffected without secret
  const healthRes = await handlerWithSecret(
    new Request('https://worker.example/health', { method: 'GET' }),
    BASE_ENV
  );
  assert.equal(healthRes.status, 200);
  assert.deepEqual(await healthRes.json(), {
    status: 'ok',
    service: 'ima-msn-quiz-api',
    zeroCostWorker: true,
  });
});

test('8. Google OAuth2 RS256 Signing, Firestore REST Endpoint & Diagnostic Classification', async () => {
  resetFirestoreRestClientCachesForTests();

  const keys = await createEphemeralRsaKeys();
  const pkcs8Buf = await webcrypto.subtle.exportKey('pkcs8', keys.privateKey);
  const pkcs8Base64 = Buffer.from(pkcs8Buf).toString('base64');
  const wrappedLines = pkcs8Base64.match(/.{1,64}/g)?.join('\\n') ?? pkcs8Base64;
  // Intentionally wrap in quotes with escaped \n newlines to verify PEM normalization
  const quotedEscapedPem = `"-----BEGIN PRIVATE KEY-----\\n${wrappedLines}\\n-----END PRIVATE KEY-----\\n"`;

  const saEmail = 'ima-msn-quiz-worker@ima-msn-national.iam.gserviceaccount.com';
  const healthSecret = 'health-check-secret-e2e-2026';
  const expectedEndpoints = buildFirestoreEndpoints(PROJECT_ID, DATABASE_ID);
  assert.equal(
    expectedEndpoints.baseUrl,
    `https://firestore.googleapis.com/v1/projects/${PROJECT_ID}/databases/${DATABASE_ID}/documents`
  );

  // 1) Full end-to-end OAuth2 + Firestore REST readiness success (even with 0 user documents)
  let oauthCalls = 0;
  let firestoreCalls = 0;
  let verifiedAssertionPayload: Record<string, unknown> | null = null;
  let observedFirestoreUrl = '';
  let observedFirestoreBody: Record<string, unknown> | null = null;
  let observedBearer = '';

  const okFetch: typeof fetch = async (input, init) => {
    const url = typeof input === 'string' ? input : input.url;
    if (url === 'https://oauth2.googleapis.com/token') {
      oauthCalls += 1;
      const bodyParams = new URLSearchParams(String(init?.body ?? ''));
      assert.equal(bodyParams.get('grant_type'), 'urn:ietf:params:oauth:grant-type:jwt-bearer');
      const assertion = bodyParams.get('assertion') ?? '';
      const [h, p, s] = assertion.split('.');
      assert.ok(h && p && s);
      const validSig = await webcrypto.subtle.verify(
        'RSASSA-PKCS1-v1_5',
        keys.publicKey,
        Buffer.from(s.replace(/-/g, '+').replace(/_/g, '/'), 'base64'),
        new TextEncoder().encode(`${h}.${p}`)
      );
      assert.equal(validSig, true);
      verifiedAssertionPayload = decodeJwtPart(p);
      return new Response(
        JSON.stringify({ access_token: 'ya29.mock-access-token-1', expires_in: 3600 }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }

    if (new URL(url).origin === 'https://firestore.googleapis.com') {
      firestoreCalls += 1;
      observedFirestoreUrl = url;
      observedBearer = String((init?.headers as Record<string, string>)?.Authorization ?? '');
      observedFirestoreBody = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>;
      // Empty collection returns readTime entry without user records
      return new Response(JSON.stringify([{ readTime: '2026-12-18T00:00:00Z' }]), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }

    throw new Error(`Unexpected fetch URL: ${url}`);
  };

  const saEnv: Partial<WorkerEnv> = {
    FIREBASE_SERVICE_ACCOUNT_EMAIL: saEmail,
    FIREBASE_PRIVATE_KEY: quotedEscapedPem,
    WORKER_HEALTH_CHECK_SECRET: healthSecret,
  };
  const okHandler = createWorkerFetchHandler({ envOverride: saEnv, fetchFn: okFetch });

  const ready1 = await okHandler(
    new Request('https://worker.example/api/health/ready', {
      method: 'GET',
      headers: { 'X-Health-Check-Secret': healthSecret },
    }),
    BASE_ENV
  );
  assert.equal(ready1.status, 200);
  assert.deepEqual(await ready1.json(), { status: 'ready' });
  assert.equal(oauthCalls, 1);
  assert.equal(firestoreCalls, 1);
  assert.equal(verifiedAssertionPayload?.['iss'], saEmail);
  assert.equal(verifiedAssertionPayload?.['scope'], 'https://www.googleapis.com/auth/datastore');
  assert.equal(verifiedAssertionPayload?.['aud'], 'https://oauth2.googleapis.com/token');
  assert.equal(observedFirestoreUrl, `${expectedEndpoints.baseUrl}:runQuery`);
  assert.equal(observedBearer, 'Bearer ya29.mock-access-token-1');
  assert.deepEqual(observedFirestoreBody, {
    structuredQuery: {
      from: [{ collectionId: 'users' }],
      limit: 1,
    },
  });

  // Second readiness call reuses cached OAuth token (oauthCalls stays 1)
  const ready2 = await okHandler(
    new Request('https://worker.example/api/health/ready', {
      method: 'GET',
      headers: { 'X-Health-Check-Secret': healthSecret },
    }),
    BASE_ENV
  );
  assert.equal(ready2.status, 200);
  assert.equal(oauthCalls, 1);
  assert.equal(firestoreCalls, 2);

  // 2) Firestore 401 invalidates cache & refreshes OAuth token automatically
  let tokenCounter = 1;
  let forceFirst401 = true;
  const retry401Handler = createWorkerFetchHandler({
    envOverride: saEnv,
    fetchFn: async (input) => {
      const url = typeof input === 'string' ? input : input.url;
      if (url === 'https://oauth2.googleapis.com/token') {
        tokenCounter += 1;
        return new Response(
          JSON.stringify({ access_token: `ya29.refreshed-${tokenCounter}`, expires_in: 3600 }),
          { status: 200 }
        );
      }
      if (forceFirst401) {
        forceFirst401 = false;
        return new Response(
          JSON.stringify({ error: { code: 401, message: 'Invalid Credentials', status: 'UNAUTHENTICATED' } }),
          { status: 401 }
        );
      }
      return new Response(JSON.stringify([{ readTime: '2026-12-18T00:00:00Z' }]), { status: 200 });
    },
  });
  const recoveredRes = await retry401Handler(
    new Request('https://worker.example/api/health/ready', {
      method: 'GET',
      headers: { 'X-Health-Check-Secret': healthSecret },
    }),
    BASE_ENV
  );
  assert.equal(recoveredRes.status, 200);
  assert.equal(tokenCounter, 2);

  // 3) Invalid PEM format -> INVALID_PRIVATE_KEY (503)
  resetFirestoreRestClientCachesForTests();
  const badPemHandler = createWorkerFetchHandler({
    envOverride: {
      ...saEnv,
      FIREBASE_PRIVATE_KEY: '-----BEGIN RSA PRIVATE KEY-----\nnot-pkcs8\n-----END RSA PRIVATE KEY-----',
    },
  });
  const badPemRes = await badPemHandler(
    new Request('https://worker.example/api/health/ready', {
      method: 'GET',
      headers: { 'X-Health-Check-Secret': healthSecret },
    }),
    BASE_ENV
  );
  assert.equal(badPemRes.status, 503);
  assert.equal(((await badPemRes.json()) as { code: string }).code, 'INVALID_PRIVATE_KEY');

  // 4) OAuth invalid_grant (Invalid JWT Signature) -> OAUTH_INVALID_JWT_SIGNATURE (503)
  const loggedDiagnostics: string[] = [];
  const origErr = console.error;
  console.error = (...args: unknown[]) => {
    loggedDiagnostics.push(args.map((a) => String(a)).join(' '));
  };
  try {
    resetFirestoreRestClientCachesForTests();
    const badSigHandler = createWorkerFetchHandler({
      envOverride: saEnv,
      fetchFn: async () =>
        new Response(
          JSON.stringify({ error: 'invalid_grant', error_description: 'Invalid JWT Signature.' }),
          { status: 400 }
        ),
    });
    const badSigRes = await badSigHandler(
      new Request('https://worker.example/api/health/ready', {
        method: 'GET',
        headers: { 'X-Health-Check-Secret': healthSecret },
      }),
      BASE_ENV
    );
    assert.equal(badSigRes.status, 503);
    assert.equal(((await badSigRes.json()) as { code: string }).code, 'OAUTH_INVALID_JWT_SIGNATURE');

    // 5) Firestore 403 IAM permission denied -> FIRESTORE_IAM_PERMISSION_DENIED
    resetFirestoreRestClientCachesForTests();
    const iamDeniedHandler = createWorkerFetchHandler({
      envOverride: saEnv,
      fetchFn: async (input) => {
        const url = typeof input === 'string' ? input : input.url;
        if (url === 'https://oauth2.googleapis.com/token') {
          return new Response(JSON.stringify({ access_token: 'ya29.tok', expires_in: 3600 }), {
            status: 200,
          });
        }
        return new Response(
          JSON.stringify({
            error: {
              code: 403,
              message: 'Missing or insufficient permissions.',
              status: 'PERMISSION_DENIED',
            },
          }),
          { status: 403 }
        );
      },
    });
    const iamRes = await iamDeniedHandler(
      new Request('https://worker.example/api/health/ready', {
        method: 'GET',
        headers: { 'X-Health-Check-Secret': healthSecret },
      }),
      BASE_ENV
    );
    assert.equal(iamRes.status, 503);
    assert.equal(((await iamRes.json()) as { code: string }).code, 'FIRESTORE_IAM_PERMISSION_DENIED');

    // 6) Firestore 403 API disabled -> FIRESTORE_API_DISABLED
    resetFirestoreRestClientCachesForTests();
    const apiDisabledHandler = createWorkerFetchHandler({
      envOverride: saEnv,
      fetchFn: async (input) => {
        const url = typeof input === 'string' ? input : input.url;
        if (url === 'https://oauth2.googleapis.com/token') {
          return new Response(JSON.stringify({ access_token: 'ya29.tok', expires_in: 3600 }), {
            status: 200,
          });
        }
        return new Response(
          JSON.stringify({
            error: {
              code: 403,
              message: 'Cloud Firestore API has not been used in project ima-msn-national before or it is disabled.',
              status: 'PERMISSION_DENIED',
            },
          }),
          { status: 403 }
        );
      },
    });
    const disabledRes = await apiDisabledHandler(
      new Request('https://worker.example/api/health/ready', {
        method: 'GET',
        headers: { 'X-Health-Check-Secret': healthSecret },
      }),
      BASE_ENV
    );
    assert.equal(disabledRes.status, 503);
    assert.equal(((await disabledRes.json()) as { code: string }).code, 'FIRESTORE_API_DISABLED');

    // 7) Firestore 404 database not found -> FIRESTORE_DATABASE_NOT_FOUND
    resetFirestoreRestClientCachesForTests();
    const dbNotFoundHandler = createWorkerFetchHandler({
      envOverride: saEnv,
      fetchFn: async (input) => {
        const url = typeof input === 'string' ? input : input.url;
        if (url === 'https://oauth2.googleapis.com/token') {
          return new Response(JSON.stringify({ access_token: 'ya29.tok', expires_in: 3600 }), {
            status: 200,
          });
        }
        return new Response(
          JSON.stringify({
            error: {
              code: 404,
              message: `Database projects/${PROJECT_ID}/databases/${DATABASE_ID} does not exist.`,
              status: 'NOT_FOUND',
            },
          }),
          { status: 404 }
        );
      },
    });
    const db404Res = await dbNotFoundHandler(
      new Request('https://worker.example/api/health/ready', {
        method: 'GET',
        headers: { 'X-Health-Check-Secret': healthSecret },
      }),
      BASE_ENV
    );
    assert.equal(db404Res.status, 503);
    assert.equal(((await db404Res.json()) as { code: string }).code, 'FIRESTORE_DATABASE_NOT_FOUND');

    // Verify no private key, token, email, or secret ever appeared in console.error diagnostics
    const allLogs = loggedDiagnostics.join('\n');
    assert.equal(allLogs.includes('BEGIN PRIVATE KEY'), false);
    assert.equal(allLogs.includes('ya29.'), false);
    assert.equal(allLogs.includes(saEmail), false);
    assert.equal(allLogs.includes(healthSecret), false);
  } finally {
    console.error = origErr;
    resetFirestoreRestClientCachesForTests();
  }
});

test('9. Deployment Secret Sync Resolver (Dedicated & Service-Account JSON Fallback)', () => {
  const samplePem = '-----BEGIN PRIVATE KEY-----\nMIIEvQIBADANBgkqhkiG9w0BAQEFAASCBKcwggSjAgEAAoIBAQCtest\n-----END PRIVATE KEY-----';

  // Case 1: Dedicated secrets
  const dedicated = resolveWorkerSecretsFromEnv({
    FIREBASE_SERVICE_ACCOUNT_EMAIL: 'worker@ima-msn-national.iam.gserviceaccount.com',
    FIREBASE_PRIVATE_KEY: `"${samplePem.replace(/\n/g, '\\n')}"`,
    WORKER_HEALTH_CHECK_SECRET: 'super-secret-health-key',
  });
  assert.equal(dedicated.sourceMode, 'dedicated');
  assert.equal(
    dedicated.secrets.FIREBASE_SERVICE_ACCOUNT_EMAIL,
    'worker@ima-msn-national.iam.gserviceaccount.com'
  );
  assert.equal(dedicated.secrets.FIREBASE_PRIVATE_KEY, samplePem);
  assert.equal(dedicated.secrets.WORKER_HEALTH_CHECK_SECRET, 'super-secret-health-key');

  // Case 2: Fallback extraction from FIREBASE_SERVICE_ACCOUNT JSON
  const fromJson = resolveWorkerSecretsFromEnv({
    FIREBASE_SERVICE_ACCOUNT: JSON.stringify({
      type: 'service_account',
      project_id: PROJECT_ID,
      client_email: 'firebase-admin@ima-msn-national.iam.gserviceaccount.com',
      private_key: samplePem,
    }),
    WORKER_HEALTH_CHECK_SECRET: 'super-secret-health-key',
  });
  assert.equal(fromJson.sourceMode, 'service-account-json');
  assert.equal(
    fromJson.secrets.FIREBASE_SERVICE_ACCOUNT_EMAIL,
    'firebase-admin@ima-msn-national.iam.gserviceaccount.com'
  );
  assert.equal(fromJson.secrets.FIREBASE_PRIVATE_KEY, samplePem);

  // Case 3: Missing WORKER_HEALTH_CHECK_SECRET rejects cleanly
  assert.throws(
    () =>
      resolveWorkerSecretsFromEnv({
        FIREBASE_SERVICE_ACCOUNT_EMAIL: 'worker@ima-msn-national.iam.gserviceaccount.com',
        FIREBASE_PRIVATE_KEY: samplePem,
      }),
    /WORKER_HEALTH_CHECK_SECRET/
  );
});

test('10. Mandatory Enrollment Consent, Worker Integrity Telemetry, Session Locking, STRICT Mode & Admin Review', async () => {
  let now = 1_750_000_000_000;
  const nowSec = Math.floor(now / 1000);
  const store = new MockFirestoreStore();
  seedCoreActors(store, now);

  const strictPolicy = getIntegrityPolicyForSecurityMode('STRICT', {
    maxEventsPerMinute: 3,
    debounceWindowMs: 1000,
  });
  const { q1, q2 } = seedQuizWithQuestions(store, now, {
    id: 'quiz_strict_sec',
    status: 'LIVE',
    termsAndConditions: 'Strict National Finals Conduct Policy.',
    config: createDefaultExamConfig({
      mode: 'INDIVIDUAL',
      securityMode: 'STRICT',
      allowRevisiting: false,
      integrityPolicy: strictPolicy,
    }),
  });

  const keys = await createEphemeralRsaKeys();
  const handler = createWorkerFetchHandler({
    storeFactory: () => store,
    resolvePublicKey: keys.resolvePublicKey,
    nowFn: () => now,
  });

  const adminToken = await mintFirebaseToken(keys.privateKey, {
    uid: 'admin_1',
    email: 'admin@imamsn.org',
    nowSec,
  });
  const qmToken = await mintFirebaseToken(keys.privateKey, {
    uid: 'qm_assigned',
    email: 'qm1@imamsn.org',
    nowSec,
  });
  const p1Token = await mintFirebaseToken(keys.privateKey, {
    uid: 'part_1',
    email: 'student1@med.edu',
    nowSec,
  });

  const expectedHash = await computePolicyContentHash('Strict National Finals Conduct Policy.');

  // A. Registration without consent or tampered hash / version must fail 400
  const noConsent = await callApi(handler, '/api/participant/quizzes/quiz_strict_sec/register', {
    method: 'POST',
    token: p1Token,
    body: {},
  });
  assert.equal(noConsent.status, 400);

  const unacceptedConsent = await callApi(
    handler,
    '/api/participant/quizzes/quiz_strict_sec/register',
    {
      method: 'POST',
      token: p1Token,
      body: {
        consent: {
          accepted: false,
          policyVersion: CURRENT_INTEGRITY_POLICY_VERSION,
          policyContentHash: expectedHash,
        },
      },
    }
  );
  assert.equal(unacceptedConsent.status, 400);

  const tamperedConsent = await callApi(
    handler,
    '/api/participant/quizzes/quiz_strict_sec/register',
    {
      method: 'POST',
      token: p1Token,
      body: {
        consent: {
          accepted: true,
          policyVersion: CURRENT_INTEGRITY_POLICY_VERSION,
          policyContentHash: 'tampered_hash_0000',
        },
      },
    }
  );
  assert.equal(tamperedConsent.status, 409);

  const outdatedConsent = await callApi(
    handler,
    '/api/participant/quizzes/quiz_strict_sec/register',
    {
      method: 'POST',
      token: p1Token,
      body: {
        consent: {
          accepted: true,
          policyVersion: '2025-legacy',
          policyContentHash: expectedHash,
        },
      },
    }
  );
  assert.equal(outdatedConsent.status, 409);

  // Valid consent atomically creates registration + enrollment_consents/${regId}
  const okReg = await callApi(handler, '/api/participant/quizzes/quiz_strict_sec/register', {
    method: 'POST',
    token: p1Token,
    body: {
      consent: {
        accepted: true,
        policyVersion: CURRENT_INTEGRITY_POLICY_VERSION,
        policyContentHash: expectedHash,
        acceptedAt: 999, // client timestamp must be ignored
      },
    },
  });
  assert.equal(okReg.status, 200);
  const storedConsent = store.rawGet<{
    userId: string;
    quizId: string;
    participantId: string;
    policyVersion: string;
    policyContentHash: string;
    accepted: boolean;
    acceptedAt: number;
  }>('enrollment_consents/quiz_strict_sec_part_1');
  assert.equal(storedConsent?.accepted, true);
  assert.equal(storedConsent?.userId, 'part_1');
  assert.equal(storedConsent?.quizId, 'quiz_strict_sec');
  assert.equal(storedConsent?.participantId, 'MSN-1001');
  assert.equal(storedConsent?.acceptedAt, now);
  assert.equal(storedConsent?.policyVersion, CURRENT_INTEGRITY_POLICY_VERSION);
  assert.equal(storedConsent?.policyContentHash, expectedHash);

  // Duplicate registration fails 409 and never increments capacity count or alters stored consent
  const dupReg = await callApi(handler, '/api/participant/quizzes/quiz_strict_sec/register', {
    method: 'POST',
    token: p1Token,
    body: {
      consent: {
        accepted: true,
        policyVersion: CURRENT_INTEGRITY_POLICY_VERSION,
        policyContentHash: expectedHash,
      },
    },
  });
  assert.equal(dupReg.status, 409);
  const quizAfterDup = store.rawGet<{ registeredCount: number }>('quizzes/quiz_strict_sec');
  assert.equal(quizAfterDup?.registeredCount, 1);

  // Policy update requires new acceptance for subsequent users while preserving historical consent
  const p2Token = await mintFirebaseToken(keys.privateKey, {
    uid: 'part_2',
    email: 'student2@med.edu',
    nowSec,
  });
  const quizBeforeUpdate = store.rawGet<Record<string, unknown>>('quizzes/quiz_strict_sec');
  store.seedDoc('quizzes/quiz_strict_sec', {
    ...quizBeforeUpdate,
    termsAndConditions: 'Updated Strict Finals Policy v2.',
  });
  const staleHashAfterUpdate = await callApi(
    handler,
    '/api/participant/quizzes/quiz_strict_sec/register',
    {
      method: 'POST',
      token: p2Token,
      body: {
        consent: {
          accepted: true,
          policyVersion: CURRENT_INTEGRITY_POLICY_VERSION,
          policyContentHash: expectedHash,
        },
      },
    }
  );
  assert.equal(staleHashAfterUpdate.status, 409);
  const historicalConsent = store.rawGet<{
    policyContentHash: string;
    acceptedAt: number;
  }>('enrollment_consents/quiz_strict_sec_part_1');
  assert.equal(historicalConsent?.policyContentHash, expectedHash);
  assert.equal(historicalConsent?.acceptedAt, now);

  // B. Start session with tabInstanceId = 'tab_alpha'
  const startAlpha = await callApi(handler, '/api/exam/quiz_strict_sec/start', {
    method: 'POST',
    token: p1Token,
    body: { tabInstanceId: 'tab_alpha' },
  });
  assert.equal(startAlpha.status, 200);
  const startAlphaJson = startAlpha.json as {
    session: { id: string; attemptId?: string };
    sessionConflictDetected?: boolean;
  };
  assert.ok(startAlphaJson.session.attemptId);
  assert.equal(Boolean(startAlphaJson.sessionConflictDetected), false);

  // Same-tab reload preserves attemptId & raises zero conflict
  now += 5000;
  const reloadAlpha = await callApi(handler, '/api/exam/quiz_strict_sec/start', {
    method: 'POST',
    token: p1Token,
    body: { tabInstanceId: 'tab_alpha' },
  });
  assert.equal(reloadAlpha.status, 200);
  const reloadJson = reloadAlpha.json as {
    session: { attemptId?: string };
    sessionConflictDetected?: boolean;
  };
  assert.equal(reloadJson.session.attemptId, startAlphaJson.session.attemptId);
  assert.equal(Boolean(reloadJson.sessionConflictDetected), false);

  // Different tab within 60s triggers CONFLICTING_SESSION + audit log + notice
  now += 2000;
  const startBeta = await callApi(handler, '/api/exam/quiz_strict_sec/start', {
    method: 'POST',
    token: p1Token,
    body: { tabInstanceId: 'tab_beta' },
  });
  assert.equal(startBeta.status, 200);
  const startBetaJson = startBeta.json as {
    sessionConflictDetected?: boolean;
    sessionConflictNotice?: string;
  };
  assert.equal(startBetaJson.sessionConflictDetected, true);
  assert.ok(typeof startBetaJson.sessionConflictNotice === 'string');

  // C. STRICT mode blocks backward question navigation
  const openQ2 = await callApi(handler, '/api/exam/quiz_strict_sec/open-question', {
    method: 'POST',
    token: p1Token,
    body: { questionId: q2.id, tabInstanceId: 'tab_beta' },
  });
  assert.equal(openQ2.status, 200);

  const openQ1Back = await callApi(handler, '/api/exam/quiz_strict_sec/open-question', {
    method: 'POST',
    token: p1Token,
    body: { questionId: q1.id, tabInstanceId: 'tab_beta' },
  });
  assert.equal(openQ1Back.status, 403);

  // D. POST /api/integrity/events stamps server timestamp & never exposes scores/weights
  now += 5000;
  const spoofedRes = await callApi(handler, '/api/integrity/events', {
    method: 'POST',
    token: p1Token,
    body: {
      sessionId: startAlphaJson.session.id,
      quizId: 'quiz_strict_sec',
      eventType: 'TAB_HIDDEN',
      clientTimestamp: 12345, // must be ignored by server
      tabInstanceId: 'tab_beta',
    },
  });
  assert.equal(spoofedRes.status, 200);
  const intJson = spoofedRes.json as Record<string, unknown>;
  assert.equal(intJson.accepted, true);
  assert.equal('riskScore' in intJson, false);
  assert.equal('riskLevel' in intJson, false);
  assert.equal('riskCategory' in intJson, false);

  // Verify stored event timestamp is authoritative server `now`, not 12345
  const recordedEvents = (
    await store.queryCollection<{ timestamp: number; eventType: string }>('integrity_events', [
      { field: 'quizId', op: 'EQUAL', value: 'quiz_strict_sec' },
    ])
  ).map((d) => d.data);
  const tabEvent = recordedEvents.find((e) => e.eventType === 'TAB_HIDDEN');
  assert.equal(tabEvent?.timestamp, now);

  // Immediate duplicate is debounced
  const debouncedRes = await callApi(handler, '/api/integrity/events', {
    method: 'POST',
    token: p1Token,
    body: {
      sessionId: startAlphaJson.session.id,
      quizId: 'quiz_strict_sec',
      eventType: 'TAB_HIDDEN',
    },
  });
  assert.equal(debouncedRes.status, 200);
  assert.equal((debouncedRes.json as { debounced: boolean }).debounced, true);

  // Rapid burst exceeding maxEventsPerMinute = 3 gets rateLimited: true
  now += 2000;
  await callApi(handler, '/api/integrity/events', {
    method: 'POST',
    token: p1Token,
    body: {
      sessionId: startAlphaJson.session.id,
      quizId: 'quiz_strict_sec',
      eventType: 'COPY_ATTEMPT',
    },
  });
  const limitedRes = await callApi(handler, '/api/integrity/events', {
    method: 'POST',
    token: p1Token,
    body: {
      sessionId: startAlphaJson.session.id,
      quizId: 'quiz_strict_sec',
      eventType: 'PASTE_ATTEMPT',
    },
  });
  assert.equal(limitedRes.status, 200);
  assert.equal((limitedRes.json as { rateLimited: boolean }).rateLimited, true);

  // Participant cannot access or tamper with Admin integrity review or another candidate's session
  const participantReview = await callApi(
    handler,
    `/api/admin/integrity/${startAlphaJson.session.id}/review`,
    {
      method: 'POST',
      token: p1Token,
      body: { decision: 'CLEARED', reviewNotes: 'Self clear' },
    }
  );
  assert.equal(participantReview.status, 403);

  const crossSessionEvent = await callApi(handler, '/api/integrity/events', {
    method: 'POST',
    token: p2Token,
    body: {
      sessionId: startAlphaJson.session.id,
      quizId: 'quiz_strict_sec',
      eventType: 'TAB_HIDDEN',
    },
  });
  assert.equal(crossSessionEvent.status, 403);

  // E. Admin review workflow enforces RBAC and records review + audit log
  const nonAdminReview = await callApi(
    handler,
    `/api/admin/integrity/${startAlphaJson.session.id}/review`,
    {
      method: 'POST',
      token: qmToken,
      body: { decision: 'CLEARED', reviewNotes: 'Not allowed' },
    }
  );
  assert.equal(nonAdminReview.status, 403);

  const adminReview = await callApi(
    handler,
    `/api/admin/integrity/${startAlphaJson.session.id}/review`,
    {
      method: 'POST',
      token: adminToken,
      body: { decision: 'CLEARED', reviewNotes: 'Verified accidental tab switch.' },
    }
  );
  assert.equal(adminReview.status, 200);
  const reviewedSession = store.rawGet<{
    integrityReviewStatus: string;
    reviewNotes: string;
    reviewedByName: string;
  }>(`quiz_sessions/${startAlphaJson.session.id}`);
  assert.equal(reviewedSession?.integrityReviewStatus, 'CLEARED');
  assert.equal(reviewedSession?.reviewNotes, 'Verified accidental tab switch.');
  assert.equal(reviewedSession?.reviewedByName, 'National Admin');

  const reviewAuditLogs = await store.queryCollection<{
    actorId: string;
    action: string;
    targetId: string;
  }>('audit_logs', [{ field: 'action', op: 'EQUAL', value: 'INTEGRITY_REVIEW_CLEARED' }]);
  assert.ok(
    reviewAuditLogs.some(
      (entry) =>
        entry.data.actorId === 'admin_1' && entry.data.targetId === startAlphaJson.session.id
    )
  );
});



