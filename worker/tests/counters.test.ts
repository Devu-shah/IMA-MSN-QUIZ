// ============================================================================
// COUNTER CONSISTENCY, RECONCILIATION & LIVE LEADERBOARD SANITIZATION TESTS
// Validates denormalized counter invariants, legacy unset-counter safety,
// transactional transitions, and omission of integrityRiskLevel from
// participant-readable live_leaderboards documents.
// ============================================================================

import assert from 'node:assert/strict';
import test from 'node:test';
import { DEFAULT_INTEGRITY_POLICY } from '../../shared/integrity';
import {
  CURRENT_INTEGRITY_POLICY_VERSION,
  computePolicyContentHash,
} from '../../shared/integrityPolicy';
import type {
  AnswerKeyRecord,
  ExaminationConfig,
  LiveLeaderboardEntry,
  ParticipantProfile,
  QuestionPublic,
  QuizEvent,
  QuizReportRecord,
  RegistrationRecord,
} from '../../shared/types';
import {
  handleStartExam,
  handleSubmitExamAnswer,
  handleSubmitExamSession,
} from '../src/handlers/examHandlers';
import { handleJoinLiveQuiz, handleLiveHostAction, handleSubmitLiveAnswer } from '../src/handlers/liveHandlers';
import {
  handleControlQuiz,
  handlePrepareQuizResults,
  handleRegisterForQuiz,
} from '../src/handlers/resultsAndCatalogHandlers';
import type { AuthenticatedActor } from '../src/types';
import {
  buildParticipantCounterPatch,
  buildQuizSessionCounterPatch,
  computeReconciledQuizCounters,
  computeUpdatedCounter,
  isInitializedCounter,
} from '../src/utils/counters';
import { MockFirestoreStore } from './mockStore';

function makeConfig(overrides: Partial<ExaminationConfig> = {}): ExaminationConfig {
  return {
    mode: 'INDIVIDUAL',
    totalDurationSeconds: 180,
    defaultQuestionTimerSeconds: 45,
    randomizeQuestions: false,
    randomizeOptions: false,
    allowRevisiting: true,
    autoSubmitOnDeadline: true,
    answerDisclosurePolicy: 'AFTER_RESULT_APPROVAL',
    showScoreAfterApproval: true,
    showLiveLeaderboard: true,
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

function makeActor(uid: string, role: 'ADMIN' | 'QUIZ_MASTER' | 'PARTICIPANT', now: number): AuthenticatedActor {
  return {
    uid,
    email: `${uid}@imamsn.org`,
    emailVerified: true,
    role,
    isSuperAdmin: role === 'ADMIN',
    user: {
      id: uid,
      uid,
      email: `${uid}@imamsn.org`,
      fullName: `Actor ${uid}`,
      role,
      isActive: true,
      createdAt: now,
      updatedAt: now,
    },
  };
}

function makeQuiz(
  id: string,
  now: number,
  overrides: Partial<QuizEvent> = {}
): QuizEvent {
  return {
    id,
    title: `Quiz ${id}`,
    shortDescription: 'Test quiz',
    detailedDescription: 'Detailed test quiz',
    organizingCommittee: 'IMA MSN',
    category: 'General',
    competitionScope: 'NATIONAL_COUNCIL',
    eligibilityCriteria: 'MBBS',
    targetAudience: 'Students',
    collegeRestrictions: '',
    yearRestrictions: '',
    registrationOpensAt: '',
    registrationClosesAt: '',
    registrationOpen: true,
    quizStartsAt: new Date(now).toISOString(),
    durationMinutes: 10,
    participantCapacity: 100,
    contactName: 'Coord',
    contactEmail: 'coord@imamsn.org',
    contactPhone: '9999999999',
    instructions: 'Follow rules.',
    termsAndConditions: 'Standard integrity terms.',
    flyer: null,
    status: 'LIVE',
    resultApprovalStatus: 'NOT_PREPARED',
    assignedQuizMasterIds: ['qm_1'],
    registeredCount: 0,
    questionCount: 1,
    activeSessionCount: 0,
    submittedSessionCount: 0,
    config: makeConfig(),
    startedAt: now,
    pausedAt: null,
    endedAt: null,
    createdBy: 'admin_1',
    createdAt: now,
    updatedAt: now,
    ...overrides,
  };
}

function makeParticipantProfile(
  uid: string,
  now: number,
  overrides: Partial<ParticipantProfile> = {}
): ParticipantProfile {
  return {
    id: uid,
    uid,
    participantId: `IMAMSN-2026-${uid.toUpperCase()}`,
    fullName: `Student ${uid}`,
    email: `${uid}@imamsn.org`,
    mobileNumber: '9876543210',
    college: 'Test Medical College',
    batchYear: '2024',
    state: 'Gujarat',
    phoneVerified: false,
    registrationCount: 0,
    sessionCount: 0,
    createdAt: now,
    updatedAt: now,
    ...overrides,
  };
}

function seedSingleQuestion(store: MockFirestoreStore, quizId: string, questionId: string, now: number) {
  const q: QuestionPublic = {
    id: questionId,
    quizId,
    orderIndex: 0,
    stem: 'Which artery supplies the SA node in most humans?',
    options: ['RCA', 'LCX', 'LAD', 'PDA'],
    marks: 4,
    timerSeconds: 45,
    createdBy: 'qm_1',
    createdAt: now,
    updatedAt: now,
  };
  const key: AnswerKeyRecord = {
    id: questionId,
    quizId,
    questionId,
    correctOptionIndex: 0,
    explanation: 'RCA supplies SA node in ~60% of individuals.',
    updatedBy: 'qm_1',
    updatedAt: now,
  };
  store.seedDoc(`questions/${questionId}`, q as unknown as Record<string, unknown>);
  store.seedDoc(`answer_keys/${questionId}`, key as unknown as Record<string, unknown>);
}

test('counter helpers guard legacy unset counters and clamp at zero', () => {
  assert.equal(isInitializedCounter(0), true);
  assert.equal(isInitializedCounter(5), true);
  assert.equal(isInitializedCounter(undefined), false);
  assert.equal(isInitializedCounter(-1), false);
  assert.equal(isInitializedCounter(Number.NaN), false);

  assert.equal(computeUpdatedCounter(undefined, 1), undefined);
  assert.equal(computeUpdatedCounter(0, -1), 0);
  assert.equal(computeUpdatedCounter(2, 3), 5);

  assert.deepEqual(buildQuizSessionCounterPatch({}, 1, -1), {});
  assert.deepEqual(
    buildQuizSessionCounterPatch({ activeSessionCount: 1, submittedSessionCount: 4 }, -2, 1),
    { activeSessionCount: 0, submittedSessionCount: 5 }
  );

  assert.deepEqual(buildParticipantCounterPatch({}, 'registrationCount', 1), {});
  assert.deepEqual(
    buildParticipantCounterPatch({ registrationCount: 2, sessionCount: 1 }, 'registrationCount', 1),
    { registrationCount: 3 }
  );

  assert.deepEqual(
    computeReconciledQuizCounters(
      [{ status: 'REGISTERED' }, { status: 'CANCELLED' }, { status: 'REGISTERED' }],
      [{ status: 'IN_PROGRESS' }, { status: 'SUBMITTED' }, { status: 'AUTO_SUBMITTED' }]
    ),
    { registeredCount: 2, activeSessionCount: 1, submittedSessionCount: 2 }
  );
});

test('handleRegisterForQuiz increments initialized participant registrationCount and blocks duplicate retries', async () => {
  const now = 1_700_000_000_000;
  const store = new MockFirestoreStore();
  const quiz = makeQuiz('quiz_reg', now, { status: 'PUBLISHED', registrationOpen: true });
  const initialized = makeParticipantProfile('p_init', now, { registrationCount: 1 });
  const legacy = makeParticipantProfile('p_legacy', now);
  delete legacy.registrationCount;
  delete legacy.sessionCount;

  store.seedDoc(`quizzes/${quiz.id}`, quiz as unknown as Record<string, unknown>);
  store.seedDoc(`participants/${initialized.id}`, initialized as unknown as Record<string, unknown>);
  store.seedDoc(`participants/${legacy.id}`, legacy as unknown as Record<string, unknown>);

  const policyContentHash = await computePolicyContentHash(quiz.termsAndConditions);
  const consent = {
    accepted: true,
    policyVersion: CURRENT_INTEGRITY_POLICY_VERSION,
    policyContentHash,
  };

  await handleRegisterForQuiz({
    store,
    actor: makeActor('p_init', 'PARTICIPANT', now),
    quizId: quiz.id,
    body: { consent },
    now,
  });

  await assert.rejects(
    () =>
      handleRegisterForQuiz({
        store,
        actor: makeActor('p_init', 'PARTICIPANT', now),
        quizId: quiz.id,
        body: { consent },
        now: now + 1000,
      }),
    /already registered/i
  );

  await handleRegisterForQuiz({
    store,
    actor: makeActor('p_legacy', 'PARTICIPANT', now),
    quizId: quiz.id,
    body: { consent },
    now: now + 2000,
  });

  const savedQuiz = (await store.getDoc<QuizEvent>(`quizzes/${quiz.id}`))?.data;
  const savedInit = (await store.getDoc<ParticipantProfile>(`participants/${initialized.id}`))?.data;
  const savedLegacy = (await store.getDoc<ParticipantProfile>(`participants/${legacy.id}`))?.data;

  assert.equal(savedQuiz?.registeredCount, 2);
  assert.equal(savedInit?.registrationCount, 2);
  assert.equal(savedLegacy?.registrationCount, undefined);
});

test('individual exam lifecycle maintains active/submitted/session counters and auto-submits cleanly', async () => {
  const now = 1_700_000_000_000;
  const store = new MockFirestoreStore();
  const quiz = makeQuiz('quiz_ind', now, { registeredCount: 2, activeSessionCount: 0, submittedSessionCount: 0 });
  const p1 = makeParticipantProfile('p1', now);
  const p2 = makeParticipantProfile('p2', now);
  store.seedDoc(`quizzes/${quiz.id}`, quiz as unknown as Record<string, unknown>);
  store.seedDoc(`participants/${p1.id}`, p1 as unknown as Record<string, unknown>);
  store.seedDoc(`participants/${p2.id}`, p2 as unknown as Record<string, unknown>);
  seedSingleQuestion(store, quiz.id, 'q1', now);

  const seedReg = (p: ParticipantProfile) => {
    const reg: RegistrationRecord = {
      id: `${quiz.id}_${p.id}`,
      quizId: quiz.id,
      userId: p.id,
      participantId: p.participantId,
      fullName: p.fullName,
      email: p.email,
      mobileNumber: p.mobileNumber,
      college: p.college,
      batchYear: p.batchYear,
      state: p.state,
      status: 'REGISTERED',
      registeredAt: now,
    };
    store.seedDoc(`registrations/${reg.id}`, reg as unknown as Record<string, unknown>);
  };
  seedReg(p1);
  seedReg(p2);

  const actor1 = makeActor('p1', 'PARTICIPANT', now);
  const actor2 = makeActor('p2', 'PARTICIPANT', now);

  await handleStartExam({ store, actor: actor1, quizId: quiz.id, body: {}, now });
  await handleStartExam({ store, actor: actor2, quizId: quiz.id, body: {}, now });

  let qSnap = (await store.getDoc<QuizEvent>(`quizzes/${quiz.id}`))?.data;
  assert.equal(qSnap?.activeSessionCount, 2);
  assert.equal(qSnap?.submittedSessionCount, 0);
  assert.equal((await store.getDoc<ParticipantProfile>('participants/p1'))?.data.sessionCount, 1);

  // p1 answers and submits normally
  await handleSubmitExamAnswer({
    store,
    actor: actor1,
    quizId: quiz.id,
    body: { questionId: 'q1', selectedDisplayOptionIndex: 0 },
    now: now + 5000,
  });
  await handleSubmitExamSession({ store, actor: actor1, quizId: quiz.id, body: {}, now: now + 6000 });

  qSnap = (await store.getDoc<QuizEvent>(`quizzes/${quiz.id}`))?.data;
  assert.equal(qSnap?.activeSessionCount, 1);
  assert.equal(qSnap?.submittedSessionCount, 1);

  // p2 tries answering after deadline -> auto-submits and transitions counters
  await assert.rejects(
    () =>
      handleSubmitExamAnswer({
        store,
        actor: actor2,
        quizId: quiz.id,
        body: { questionId: 'q1', selectedDisplayOptionIndex: 1 },
        now: now + 185_000,
      }),
    /auto-submitted/i
  );

  qSnap = (await store.getDoc<QuizEvent>(`quizzes/${quiz.id}`))?.data;
  assert.equal(qSnap?.activeSessionCount, 0);
  assert.equal(qSnap?.submittedSessionCount, 2);
});

test('END control action transitions open sessions and prepare-results self-heals legacy counters', async () => {
  const now = 1_700_000_000_000;
  const store = new MockFirestoreStore();
  const quiz = makeQuiz('quiz_end', now, { registeredCount: 1 });
  delete quiz.activeSessionCount;
  delete quiz.submittedSessionCount;
  const p1 = makeParticipantProfile('p1', now);
  store.seedDoc(`quizzes/${quiz.id}`, quiz as unknown as Record<string, unknown>);
  store.seedDoc(`participants/${p1.id}`, p1 as unknown as Record<string, unknown>);
  seedSingleQuestion(store, quiz.id, 'q1', now);
  store.seedDoc(`registrations/${quiz.id}_${p1.id}`, {
    id: `${quiz.id}_${p1.id}`,
    quizId: quiz.id,
    userId: p1.id,
    participantId: p1.participantId,
    fullName: p1.fullName,
    email: p1.email,
    mobileNumber: p1.mobileNumber,
    college: p1.college,
    batchYear: p1.batchYear,
    state: p1.state,
    status: 'REGISTERED',
    registeredAt: now,
  } satisfies RegistrationRecord as unknown as Record<string, unknown>);

  await handleStartExam({
    store,
    actor: makeActor('p1', 'PARTICIPANT', now),
    quizId: quiz.id,
    body: {},
    now,
  });

  // Still unset because legacy quiz had no initialized counters
  assert.equal((await store.getDoc<QuizEvent>(`quizzes/${quiz.id}`))?.data.activeSessionCount, undefined);

  await handleControlQuiz({
    store,
    actor: makeActor('qm_1', 'QUIZ_MASTER', now),
    quizId: quiz.id,
    body: { action: 'END' },
    now: now + 10_000,
  });

  // Still unset until prepare-results reconciles
  assert.equal((await store.getDoc<QuizEvent>(`quizzes/${quiz.id}`))?.data.submittedSessionCount, undefined);

  await handlePrepareQuizResults({
    store,
    actor: makeActor('qm_1', 'QUIZ_MASTER', now),
    quizId: quiz.id,
    now: now + 15_000,
  });

  const healed = (await store.getDoc<QuizEvent>(`quizzes/${quiz.id}`))?.data;
  assert.equal(healed?.registeredCount, 1);
  assert.equal(healed?.activeSessionCount, 0);
  assert.equal(healed?.submittedSessionCount, 1);
});

test('live_leaderboards omits integrityRiskLevel while quiz_reports retains it and counters reconcile on END_LIVE_QUIZ', async () => {
  const now = 1_700_000_000_000;
  const store = new MockFirestoreStore();
  const quiz = makeQuiz('quiz_live', now, {
    config: makeConfig({ mode: 'SYNCHRONIZED', showLiveLeaderboard: true }),
    registeredCount: 2,
    activeSessionCount: 0,
    submittedSessionCount: 0,
  });
  const p1 = makeParticipantProfile('p1', now);
  const p2 = makeParticipantProfile('p2', now);
  store.seedDoc(`quizzes/${quiz.id}`, quiz as unknown as Record<string, unknown>);
  store.seedDoc(`participants/${p1.id}`, p1 as unknown as Record<string, unknown>);
  store.seedDoc(`participants/${p2.id}`, p2 as unknown as Record<string, unknown>);
  seedSingleQuestion(store, quiz.id, 'q1', now);

  for (const p of [p1, p2]) {
    store.seedDoc(`registrations/${quiz.id}_${p.id}`, {
      id: `${quiz.id}_${p.id}`,
      quizId: quiz.id,
      userId: p.id,
      participantId: p.participantId,
      fullName: p.fullName,
      email: p.email,
      mobileNumber: p.mobileNumber,
      college: p.college,
      batchYear: p.batchYear,
      state: p.state,
      status: 'REGISTERED',
      registeredAt: now,
    } satisfies RegistrationRecord as unknown as Record<string, unknown>);
  }

  const qm = makeActor('qm_1', 'QUIZ_MASTER', now);
  const actor1 = makeActor('p1', 'PARTICIPANT', now);
  const actor2 = makeActor('p2', 'PARTICIPANT', now);

  await handleLiveHostAction({
    store,
    actor: qm,
    quizId: quiz.id,
    body: { action: 'START_LIVE_QUIZ' },
    now,
  });
  await handleLiveHostAction({
    store,
    actor: qm,
    quizId: quiz.id,
    body: { action: 'RELEASE_QUESTION', questionIndex: 0 },
    now: now + 1000,
  });

  await handleJoinLiveQuiz({ store, actor: actor1, quizId: quiz.id, body: {}, now: now + 1200 });
  await handleJoinLiveQuiz({ store, actor: actor2, quizId: quiz.id, body: {}, now: now + 1300 });

  assert.equal((await store.getDoc<QuizEvent>(`quizzes/${quiz.id}`))?.data.activeSessionCount, 2);
  assert.equal((await store.getDoc<ParticipantProfile>('participants/p1'))?.data.sessionCount, 1);

  await handleSubmitLiveAnswer({
    store,
    actor: actor1,
    quizId: quiz.id,
    body: { questionId: 'q1', selectedOptionIndex: 0 },
    now: now + 3000,
  });

  // Leaderboard is synced in bulk on host lock/reveal/end to avoid O(N^2) per-answer scans
  await handleLiveHostAction({
    store,
    actor: qm,
    quizId: quiz.id,
    body: { action: 'LOCK_RESPONSES' },
    now: now + 5000,
  });

  let lbSnap = await store.getDoc<{ entries: LiveLeaderboardEntry[] }>(`live_leaderboards/${quiz.id}`);
  assert.equal(lbSnap?.data.entries.length, 1);
  assert.equal('integrityRiskLevel' in lbSnap!.data.entries[0], false);

  await handleLiveHostAction({
    store,
    actor: qm,
    quizId: quiz.id,
    body: { action: 'END_LIVE_QUIZ' },
    now: now + 10_000,
  });

  // p2 had zero answers, triggering the final live_leaderboards overwrite branch
  lbSnap = await store.getDoc<{ entries: LiveLeaderboardEntry[] }>(`live_leaderboards/${quiz.id}`);
  assert.equal(lbSnap?.data.entries.length, 2);
  for (const entry of lbSnap!.data.entries) {
    assert.equal('integrityRiskLevel' in entry, false);
  }

  // Admin/QM-only quiz_reports retains integrityRiskLevel
  const reportSnap = await store.getDoc<QuizReportRecord>(`quiz_reports/${quiz.id}`);
  assert.equal(reportSnap?.data.leaderboard.length, 2);
  for (const row of reportSnap!.data.leaderboard) {
    assert.equal(typeof row.integrityRiskLevel, 'string');
  }

  const finalQuiz = (await store.getDoc<QuizEvent>(`quizzes/${quiz.id}`))?.data;
  assert.equal(finalQuiz?.activeSessionCount, 0);
  assert.equal(finalQuiz?.submittedSessionCount, 2);
});
