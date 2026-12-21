// ============================================================================
// INTEGRITY PAIRING, 3-VIOLATION KICK, APPEALS & POST-QUIZ CLEANUP TESTS
// ============================================================================

import assert from 'node:assert/strict';
import test from 'node:test';
import { DEFAULT_INTEGRITY_POLICY } from '../../shared/integrity';
import type {
  AnswerKeyRecord,
  ExaminationConfig,
  ParticipantProfile,
  QuestionPublic,
  QuizAppealRecord,
  QuizEvent,
  QuizReportRecord,
  QuizSessionRecord,
  RegistrationRecord,
} from '../../shared/types';
import {
  handleOpenExamQuestion,
  handleStartExam,
  handleSubmitExamAnswer,
} from '../src/handlers/examHandlers';
import {
  handleLogIntegrityEvent,
  handleResolveAppeal,
  handleSubmitAppeal,
} from '../src/handlers/integrityHandlers';
import {
  handleJoinLiveQuiz,
  handleLiveHostAction,
  handleSubmitLiveAnswer,
} from '../src/handlers/liveHandlers';
import {
  handleControlQuiz,
  handlePrepareQuizResults,
} from '../src/handlers/resultsAndCatalogHandlers';
import type { AuthenticatedActor } from '../src/types';
import { MockFirestoreStore } from './mockStore';

function makeConfig(overrides: Partial<ExaminationConfig> = {}): ExaminationConfig {
  return {
    mode: 'INDIVIDUAL',
    totalDurationSeconds: 300,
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

function makeActor(
  uid: string,
  role: 'ADMIN' | 'QUIZ_MASTER' | 'PARTICIPANT',
  now: number,
  name?: string
): AuthenticatedActor {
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
      fullName: name ?? `Actor ${uid}`,
      role,
      isActive: true,
      createdAt: now,
      updatedAt: now,
    },
  };
}

function seedQuizFixture(options: {
  store: MockFirestoreStore;
  quizId: string;
  mode?: 'INDIVIDUAL' | 'SYNCHRONIZED';
  now: number;
  userId?: string;
}) {
  const { store, quizId, mode = 'INDIVIDUAL', now, userId = 'p1' } = options;
  const quiz: QuizEvent = {
    id: quizId,
    title: `Quiz ${quizId}`,
    shortDescription: 'Test',
    detailedDescription: 'Test',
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
    registeredCount: 1,
    questionCount: 1,
    activeSessionCount: 0,
    submittedSessionCount: 0,
    config: makeConfig({ mode }),
    startedAt: now,
    pausedAt: null,
    endedAt: null,
    createdBy: 'admin_1',
    createdAt: now,
    updatedAt: now,
  };
  const profile: ParticipantProfile = {
    id: userId,
    uid: userId,
    participantId: `IMAMSN-2026-${userId.toUpperCase()}`,
    fullName: 'Dr. Violator Test',
    email: `${userId}@imamsn.org`,
    mobileNumber: '9876543210',
    college: 'GMC Ahmedabad',
    batchYear: '2024',
    state: 'Gujarat',
    phoneVerified: false,
    registrationCount: 1,
    sessionCount: 0,
    createdAt: now,
    updatedAt: now,
  };
  const reg: RegistrationRecord = {
    id: `${quizId}_${userId}`,
    quizId,
    userId,
    participantId: profile.participantId,
    fullName: profile.fullName,
    email: profile.email,
    mobileNumber: profile.mobileNumber,
    college: profile.college,
    batchYear: profile.batchYear,
    state: profile.state,
    status: 'REGISTERED',
    registeredAt: now,
  };
  const q: QuestionPublic = {
    id: `${quizId}_q1`,
    quizId,
    orderIndex: 0,
    stem: 'Normal resting heart rate?',
    options: ['60-100 bpm', '20-40 bpm', '120-160 bpm', '180-220 bpm'],
    marks: 4,
    timerSeconds: 45,
    createdBy: 'qm_1',
    createdAt: now,
    updatedAt: now,
  };
  const key: AnswerKeyRecord = {
    id: q.id,
    quizId,
    questionId: q.id,
    correctOptionIndex: 0,
    explanation: '60-100 bpm is normal.',
    updatedBy: 'qm_1',
    updatedAt: now,
  };

  store.seedDoc(`quizzes/${quizId}`, quiz as unknown as Record<string, unknown>);
  store.seedDoc(`participants/${userId}`, profile as unknown as Record<string, unknown>);
  store.seedDoc(`registrations/${reg.id}`, reg as unknown as Record<string, unknown>);
  store.seedDoc(`questions/${q.id}`, q as unknown as Record<string, unknown>);
  store.seedDoc(`answer_keys/${q.id}`, key as unknown as Record<string, unknown>);

  return { quiz, profile, q };
}

test('complementary restore events perform zero writes and correlated bursts count as 1 strike', async () => {
  const now = 1_700_000_000_000;
  const store = new MockFirestoreStore();
  const { quiz, q } = seedQuizFixture({ store, quizId: 'quiz_pair', now });
  const p1 = makeActor('p1', 'PARTICIPANT', now, 'Dr. Violator Test');

  const started = await handleStartExam({ store, actor: p1, quizId: quiz.id, body: {}, now });
  const sessionId = started.session.id;

  // Burst of FULLSCREEN_EXIT + FOCUS_LOST + TAB_HIDDEN within 500ms -> 1 strike!
  const r1 = await handleLogIntegrityEvent({
    store,
    actor: p1,
    body: { sessionId, quizId: quiz.id, eventType: 'FULLSCREEN_EXIT', questionId: q.id },
    now: now + 1000,
  });
  const r2 = await handleLogIntegrityEvent({
    store,
    actor: p1,
    body: { sessionId, quizId: quiz.id, eventType: 'FOCUS_LOST', questionId: q.id },
    now: now + 1200,
  });
  const r3 = await handleLogIntegrityEvent({
    store,
    actor: p1,
    body: { sessionId, quizId: quiz.id, eventType: 'TAB_HIDDEN', questionId: q.id },
    now: now + 1400,
  });

  // Complementary restore signals & network hiccups -> ignored, zero new strikes, zero events!
  const restore1 = await handleLogIntegrityEvent({
    store,
    actor: p1,
    body: { sessionId, quizId: quiz.id, eventType: 'FOCUS_RESTORED', questionId: q.id },
    now: now + 5000,
  });
  const restore2 = await handleLogIntegrityEvent({
    store,
    actor: p1,
    body: { sessionId, quizId: quiz.id, eventType: 'TAB_VISIBLE', questionId: q.id },
    now: now + 5100,
  });
  const restore3 = await handleLogIntegrityEvent({
    store,
    actor: p1,
    body: { sessionId, quizId: quiz.id, eventType: 'FULLSCREEN_ENTER', questionId: q.id },
    now: now + 5200,
  });
  const netOff = await handleLogIntegrityEvent({
    store,
    actor: p1,
    body: { sessionId, quizId: quiz.id, eventType: 'NETWORK_OFFLINE', questionId: q.id },
    now: now + 5300,
  });
  const netOn = await handleLogIntegrityEvent({
    store,
    actor: p1,
    body: { sessionId, quizId: quiz.id, eventType: 'NETWORK_RECONNECTED', questionId: q.id },
    now: now + 5400,
  });

  assert.equal(r1.violationCount, 1);
  assert.equal(r2.correlated, true);
  assert.equal(r2.violationCount, 1);
  assert.equal(r3.correlated, true);
  assert.equal(r3.violationCount, 1);
  assert.equal(restore1.ignoredComplementary, true);
  assert.equal(restore2.ignoredComplementary, true);
  assert.equal(restore3.ignoredComplementary, true);
  assert.equal(netOff.ignoredComplementary, true);
  assert.equal(netOn.ignoredComplementary, true);

  // Only 1 integrity_events doc written for all 8 signals!
  const events = await store.queryCollection('integrity_events', [
    { field: 'sessionId', op: 'EQUAL', value: sessionId },
  ]);
  assert.equal(events.length, 1);
});

test('3 violations kick player, block answers, allow appeal/approval/rejection, and delete appeals on END while retaining violator name', async () => {
  const now = 1_700_000_000_000;
  const store = new MockFirestoreStore();
  const { quiz, q } = seedQuizFixture({ store, quizId: 'quiz_kick', now });
  const p1 = makeActor('p1', 'PARTICIPANT', now, 'Dr. Violator Test');
  const qm = makeActor('qm_1', 'QUIZ_MASTER', now, 'Prof. Host');
  const otherQm = makeActor('qm_other', 'QUIZ_MASTER', now, 'Other Host');

  const started = await handleStartExam({ store, actor: p1, quizId: quiz.id, body: {}, now });
  const sessionId = started.session.id;

  // 3 distinct violations spaced beyond correlationWindowMs (2500ms)
  await handleLogIntegrityEvent({
    store,
    actor: p1,
    body: { sessionId, quizId: quiz.id, eventType: 'TAB_HIDDEN' },
    now: now + 10_000,
  });
  await handleLogIntegrityEvent({
    store,
    actor: p1,
    body: { sessionId, quizId: quiz.id, eventType: 'FOCUS_LOST' },
    now: now + 20_000,
  });
  const kickRes = await handleLogIntegrityEvent({
    store,
    actor: p1,
    body: { sessionId, quizId: quiz.id, eventType: 'COPY_ATTEMPT' },
    now: now + 30_000,
  });

  assert.equal(kickRes.violationCount, 3);
  assert.equal(kickRes.kickedOut, true);

  // Blocked from answering and opening questions
  await assert.rejects(
    () =>
      handleSubmitExamAnswer({
        store,
        actor: p1,
        quizId: quiz.id,
        body: { questionId: q.id, selectedDisplayOptionIndex: 0 },
        now: now + 31_000,
      }),
    /removed after 3 rule violations/i
  );
  await assert.rejects(
    () =>
      handleOpenExamQuestion({
        store,
        actor: p1,
        quizId: quiz.id,
        body: { questionId: q.id },
        now: now + 31_000,
      }),
    /removed after 3 rule violations/i
  );

  // Participant submits appeal
  const appealRes = await handleSubmitAppeal({
    store,
    actor: p1,
    body: { quizId: quiz.id, sessionId, reason: 'Phone call popup interrupted my screen.' },
    now: now + 32_000,
  });
  assert.equal(appealRes.appeal.id, `${quiz.id}_p1`);
  assert.equal(appealRes.appeal.status, 'PENDING');

  // RBAC: unauthorized participant and unassigned QM cannot resolve
  await assert.rejects(
    () =>
      handleResolveAppeal({
        store,
        actor: p1,
        appealId: appealRes.appeal.id,
        body: { decision: 'APPROVED' },
        now: now + 33_000,
      }),
    /access|admin|quiz master/i
  );
  await assert.rejects(
    () =>
      handleResolveAppeal({
        store,
        actor: otherQm,
        appealId: appealRes.appeal.id,
        body: { decision: 'APPROVED' },
        now: now + 33_000,
      }),
    /assigned/i
  );

  // Assigned QM approves reinstatement
  const resolved = await handleResolveAppeal({
    store,
    actor: qm,
    appealId: appealRes.appeal.id,
    body: { decision: 'APPROVED', resolutionNote: 'One-time pardon granted.' },
    now: now + 35_000,
  });
  assert.equal(resolved.appeal.status, 'APPROVED');

  // Session unlocked and violation counter reset, violator name STILL retained on quiz
  const sessAfter = (await store.getDoc<QuizSessionRecord>(`quiz_sessions/${sessionId}`))?.data;
  assert.equal(sessAfter?.kickedOut, false);
  assert.equal(sessAfter?.violationCount, 0);
  assert.equal(sessAfter?.violatorRetained, true);

  // Reinstated participant can submit answers again
  const ansRes = await handleSubmitExamAnswer({
    store,
    actor: p1,
    quizId: quiz.id,
    body: { questionId: q.id, selectedDisplayOptionIndex: 0 },
    now: now + 36_000,
  });
  assert.equal(ansRes.saved, true);

  // End quiz -> appeals deleted, retained violator name kept on quiz & report
  await handleControlQuiz({
    store,
    actor: qm,
    quizId: quiz.id,
    body: { action: 'END' },
    now: now + 40_000,
  });
  const remainingAppeals = await store.queryCollection<QuizAppealRecord>('quiz_appeals', [
    { field: 'quizId', op: 'EQUAL', value: quiz.id },
  ]);
  assert.equal(remainingAppeals.length, 0);

  await handlePrepareQuizResults({ store, actor: qm, quizId: quiz.id, now: now + 41_000 });
  const finalQuiz = (await store.getDoc<QuizEvent>(`quizzes/${quiz.id}`))?.data;
  const finalReport = (await store.getDoc<QuizReportRecord>(`quiz_reports/${quiz.id}`))?.data;

  assert.equal(finalQuiz?.retainedViolators?.length, 1);
  assert.equal(finalQuiz?.retainedViolators?.[0].participantName, 'Dr. Violator Test');
  assert.equal(finalQuiz?.retainedViolators?.[0].lastStatus, 'REINSTATED');
  assert.equal(finalReport?.retainedViolators?.length, 1);
  assert.equal(finalReport?.retainedViolators?.[0].participantName, 'Dr. Violator Test');
});

test('live quiz blocks kicked participant answers and cleans up appeals on END_LIVE_QUIZ while retaining violators', async () => {
  const now = 1_700_000_000_000;
  const store = new MockFirestoreStore();
  const { quiz, q } = seedQuizFixture({ store, quizId: 'quiz_live_kick', mode: 'SYNCHRONIZED', now });
  const qm = makeActor('qm_1', 'QUIZ_MASTER', now, 'Prof. Host');
  const p1 = makeActor('p1', 'PARTICIPANT', now, 'Dr. Violator Test');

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
  const join = await handleJoinLiveQuiz({ store, actor: p1, quizId: quiz.id, body: {}, now: now + 1200 });

  await handleLogIntegrityEvent({
    store,
    actor: p1,
    body: { sessionId: join.sessionId, quizId: quiz.id, eventType: 'TAB_HIDDEN' },
    now: now + 5000,
  });
  await handleLogIntegrityEvent({
    store,
    actor: p1,
    body: { sessionId: join.sessionId, quizId: quiz.id, eventType: 'FULLSCREEN_EXIT' },
    now: now + 10_000,
  });
  const kick = await handleLogIntegrityEvent({
    store,
    actor: p1,
    body: { sessionId: join.sessionId, quizId: quiz.id, eventType: 'PASTE_ATTEMPT' },
    now: now + 15_000,
  });
  assert.equal(kick.kickedOut, true);

  await assert.rejects(
    () =>
      handleSubmitLiveAnswer({
        store,
        actor: p1,
        quizId: quiz.id,
        body: { questionId: q.id, selectedOptionIndex: 0, sessionId: join.sessionId },
        now: now + 16_000,
      }),
    /removed after 3 rule violations/i
  );

  await handleSubmitAppeal({
    store,
    actor: p1,
    body: { quizId: quiz.id, sessionId: join.sessionId, reason: 'Accidental gesture switch.' },
    now: now + 17_000,
  });

  await handleLiveHostAction({
    store,
    actor: qm,
    quizId: quiz.id,
    body: { action: 'END_LIVE_QUIZ' },
    now: now + 20_000,
  });

  const appealsAfter = await store.queryCollection<QuizAppealRecord>('quiz_appeals', [
    { field: 'quizId', op: 'EQUAL', value: quiz.id },
  ]);
  assert.equal(appealsAfter.length, 0);

  const reportAfter = (await store.getDoc<QuizReportRecord>(`quiz_reports/${quiz.id}`))?.data;
  assert.equal(reportAfter?.retainedViolators?.length, 1);
  assert.equal(reportAfter?.retainedViolators?.[0].participantName, 'Dr. Violator Test');
});
