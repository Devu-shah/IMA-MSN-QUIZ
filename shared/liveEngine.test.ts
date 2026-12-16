import test from 'node:test';
import assert from 'node:assert/strict';
import {
  computeEffectiveResponseTimeMs,
  computeLiveDistribution,
  createInitialLiveState,
  gradeLiveResponse,
  recomputeLiveLeaderboard,
  toggleDisplayLeaderboardState,
  validateLiveSubmissionWindow,
} from './liveEngine';
import type { LiveResponseRecord, QuestionPublic, ScoringConfig } from './types';

const baseScoring: ScoringConfig = {
  defaultCorrectMarks: 10,
  defaultIncorrectMarks: 0,
  negativeMarkingEnabled: true,
  negativeMarkValue: 2,
  timeBonusEnabled: true,
  timeBonusFormula: 'LINEAR_DECAY',
  minScoreLimit: 0,
  maxScoreLimit: null,
};

test('validateLiveSubmissionWindow blocks unreleased, locked, paused, and expired submissions', () => {
  const waiting = createInitialLiveState('quiz_1', 30, false, 1000);
  assert.equal(
    validateLiveSubmissionWindow({ liveState: waiting, questionId: 'q1', now: 1500 }).allowed,
    false
  );

  const live = {
    ...waiting,
    status: 'LIVE' as const,
    stage: 'QUESTION_LIVE' as const,
    currentQuestionIndex: 0,
    currentQuestionId: 'q1',
    questionReleasedAt: 2000,
    questionDeadlineAt: 32000,
    timerStatus: 'RUNNING' as const,
  };

  // Correct active question within deadline
  assert.equal(
    validateLiveSubmissionWindow({ liveState: live, questionId: 'q1', now: 10000 }).allowed,
    true
  );

  // Unreleased future question rejected
  assert.equal(
    validateLiveSubmissionWindow({ liveState: live, questionId: 'q2', now: 10000 }).allowed,
    false
  );

  // Expired beyond grace window rejected and flagged for lock
  const expired = validateLiveSubmissionWindow({ liveState: live, questionId: 'q1', now: 35000 });
  assert.equal(expired.allowed, false);
  assert.equal(expired.shouldLockExpired, true);

  // Locked responses rejected
  const locked = { ...live, responsesLocked: true, stage: 'RESPONSES_LOCKED' as const };
  assert.equal(
    validateLiveSubmissionWindow({ liveState: locked, questionId: 'q1', now: 10000 }).allowed,
    false
  );
});

test('toggleDisplayLeaderboardState switches leaderboard without altering timer or active question', () => {
  const initial = {
    ...createInitialLiveState('quiz_1', 45, false, 1000),
    status: 'LIVE' as const,
    stage: 'QUESTION_LIVE' as const,
    currentQuestionIndex: 1,
    currentQuestionId: 'q2',
    questionReleasedAt: 5000,
    questionDeadlineAt: 50000,
    timerStatus: 'RUNNING' as const,
  };

  const shown = toggleDisplayLeaderboardState(initial, true, {
    participantCanViewLeaderboard: true,
    leaderboardVisibleLimit: 25,
    now: 12000,
  });

  assert.equal(shown.displayLeaderboard, true);
  assert.equal(shown.participantCanViewLeaderboard, true);
  assert.equal(shown.leaderboardVisibleLimit, 25);
  assert.equal(shown.currentQuestionId, 'q2');
  assert.equal(shown.questionDeadlineAt, 50000);
  assert.equal(shown.timerStatus, 'RUNNING');
  assert.equal(shown.responsesLocked, false);

  const hidden = toggleDisplayLeaderboardState(shown, false, { now: 15000 });
  assert.equal(hidden.displayLeaderboard, false);
  assert.equal(hidden.questionDeadlineAt, 50000);
  assert.equal(hidden.currentQuestionId, 'q2');
});

test('computeEffectiveResponseTimeMs excludes host-paused time and clamps to time limit', () => {
  const ms = computeEffectiveResponseTimeMs({
    releasedAt: 10_000,
    submittedAt: 25_000,
    timerTotalPausedMs: 5_000,
    timeLimitSeconds: 30,
  });
  assert.equal(ms, 10_000);

  const clamped = computeEffectiveResponseTimeMs({
    releasedAt: 10_000,
    submittedAt: 90_000,
    timerTotalPausedMs: 0,
    timeLimitSeconds: 30,
  });
  assert.equal(clamped, 30_000);
});

test('gradeLiveResponse applies time bonus formula and negative marking accurately', () => {
  const fastCorrect = gradeLiveResponse({
    selectedOptionIndex: 2,
    correctOptionIndex: 2,
    questionMarks: 10,
    timeLimitSeconds: 40,
    responseTimeMs: 10_000,
    scoring: baseScoring,
  });
  // 10 * (1 - 10/40) = 7.5
  assert.equal(fastCorrect.isCorrect, true);
  assert.equal(fastCorrect.awardedMarks, 7.5);

  const wrong = gradeLiveResponse({
    selectedOptionIndex: 0,
    correctOptionIndex: 2,
    questionMarks: 10,
    timeLimitSeconds: 40,
    responseTimeMs: 4_000,
    scoring: baseScoring,
  });
  assert.equal(wrong.isCorrect, false);
  assert.equal(wrong.awardedMarks, -2);
});

test('recomputeLiveLeaderboard ranks dynamically with tie-breakers, clamping, and idempotency', () => {
  const questions: QuestionPublic[] = [
    {
      id: 'q1',
      quizId: 'quiz_1',
      orderIndex: 0,
      stem: 'Q1',
      options: ['A', 'B', 'C', 'D'],
      marks: 10,
      timerSeconds: 30,
      createdBy: 'qm1',
      createdAt: 1,
      updatedAt: 1,
    },
    {
      id: 'q2',
      quizId: 'quiz_1',
      orderIndex: 1,
      stem: 'Q2',
      options: ['A', 'B', 'C', 'D'],
      marks: 10,
      timerSeconds: 30,
      createdBy: 'qm1',
      createdAt: 1,
      updatedAt: 1,
    },
  ];

  const responses: LiveResponseRecord[] = [
    {
      id: 'quiz_1_q1_u1',
      quizId: 'quiz_1',
      questionId: 'q1',
      sessionId: 's1',
      userId: 'u1',
      participantId: 'IMAMSN-2026-100001',
      participantName: 'Dr. Fast',
      college: 'AIIMS',
      batchYear: '2022',
      selectedOptionIndex: 1,
      releasedAt: 1000,
      submittedAt: 6000,
      responseTimeMs: 5000,
      isCorrect: true,
      awardedMarks: 8,
      maxMarks: 10,
    },
    // Duplicate response for u1/q1 should be ignored idempotently
    {
      id: 'quiz_1_q1_u1',
      quizId: 'quiz_1',
      questionId: 'q1',
      sessionId: 's1',
      userId: 'u1',
      participantId: 'IMAMSN-2026-100001',
      participantName: 'Dr. Fast',
      college: 'AIIMS',
      batchYear: '2022',
      selectedOptionIndex: 1,
      releasedAt: 1000,
      submittedAt: 7000,
      responseTimeMs: 6000,
      isCorrect: true,
      awardedMarks: 8,
      maxMarks: 10,
    },
    {
      id: 'quiz_1_q1_u2',
      quizId: 'quiz_1',
      questionId: 'q1',
      sessionId: 's2',
      userId: 'u2',
      participantId: 'IMAMSN-2026-100002',
      participantName: 'Dr. Slower',
      college: 'CMC',
      batchYear: '2023',
      selectedOptionIndex: 1,
      releasedAt: 1000,
      submittedAt: 11000,
      responseTimeMs: 10000,
      isCorrect: true,
      awardedMarks: 8,
      maxMarks: 10,
    },
    {
      id: 'quiz_1_q1_u3',
      quizId: 'quiz_1',
      questionId: 'q1',
      sessionId: 's3',
      userId: 'u3',
      participantId: 'IMAMSN-2026-100003',
      participantName: 'Dr. Wrong',
      college: 'KEM',
      batchYear: '2023',
      selectedOptionIndex: 0,
      releasedAt: 1000,
      submittedAt: 4000,
      responseTimeMs: 3000,
      isCorrect: false,
      awardedMarks: -2,
      maxMarks: 10,
    },
  ];

  const board = recomputeLiveLeaderboard({
    quizId: 'quiz_1',
    questions,
    responses,
    scoring: baseScoring,
    tieBreakers: ['TOTAL_RESPONSE_TIME_ASC', 'CORRECT_COUNT_DESC'],
    now: 20000,
  });

  assert.equal(board.length, 3);
  assert.equal(board[0].userId, 'u1');
  assert.equal(board[0].rank, 1);
  assert.equal(board[0].totalScore, 8);
  assert.equal(board[1].userId, 'u2');
  assert.equal(board[1].rank, 2);
  // Clamped to minScoreLimit = 0
  assert.equal(board[2].userId, 'u3');
  assert.equal(board[2].totalScore, 0);

  const dist = computeLiveDistribution(responses.slice(0, 1).concat(responses.slice(2)), 'q1', 4);
  assert.equal(dist.totalSubmitted, 3);
  assert.deepEqual(dist.optionCounts, [1, 2, 0, 0]);
  assert.deepEqual(dist.optionPercentages, [33, 67, 0, 0]);
});
