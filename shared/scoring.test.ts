import test from 'node:test';
import assert from 'node:assert/strict';
import {
  scoreSingleResponse,
  evaluateSessionScore,
  buildRankedLeaderboard,
  computePercentileRanking,
} from './scoring';
import type {
  AnswerKeyRecord,
  QuestionPublic,
  QuestionResponseRecord,
  QuizSessionRecord,
  ScoringConfig,
} from './types';

const baseScoring: ScoringConfig = {
  defaultCorrectMarks: 4,
  defaultIncorrectMarks: 0,
  negativeMarkingEnabled: true,
  negativeMarkValue: 1,
  timeBonusEnabled: false,
  timeBonusFormula: 'LINEAR_DECAY',
  minScoreLimit: 0,
  maxScoreLimit: null,
};

test('scoreSingleResponse awards full marks for correct answer when time bonus is off', () => {
  const res = scoreSingleResponse({
    selectedOriginalOptionIndex: 2,
    correctOptionIndex: 2,
    questionMaxMarks: 4,
    questionMaxTimeSeconds: 60,
    responseTimeMs: 25000,
    scoring: baseScoring,
  });
  assert.equal(res.isCorrect, true);
  assert.equal(res.awardedMarks, 4);
});

test('scoreSingleResponse applies negative marking for incorrect answer', () => {
  const res = scoreSingleResponse({
    selectedOriginalOptionIndex: 1,
    correctOptionIndex: 2,
    questionMaxMarks: 4,
    questionMaxTimeSeconds: 60,
    responseTimeMs: 10000,
    scoring: baseScoring,
  });
  assert.equal(res.isCorrect, false);
  assert.equal(res.awardedMarks, -1);
});

test('scoreSingleResponse applies linear time-bonus formula only when correct', () => {
  const timeScoring: ScoringConfig = { ...baseScoring, timeBonusEnabled: true };
  // MaxMarks = 10, MaxTime = 40s, ResponseTime = 10s -> 10 * (1 - 10/40) = 7.5
  const correctRes = scoreSingleResponse({
    selectedOriginalOptionIndex: 0,
    correctOptionIndex: 0,
    questionMaxMarks: 10,
    questionMaxTimeSeconds: 40,
    responseTimeMs: 10000,
    scoring: timeScoring,
  });
  assert.equal(correctRes.awardedMarks, 7.5);

  // Incorrect still receives negative mark, never time bonus
  const wrongRes = scoreSingleResponse({
    selectedOriginalOptionIndex: 3,
    correctOptionIndex: 0,
    questionMaxMarks: 10,
    questionMaxTimeSeconds: 40,
    responseTimeMs: 1000,
    scoring: timeScoring,
  });
  assert.equal(wrongRes.awardedMarks, -1);
});

test('evaluateSessionScore deduplicates responses idempotently and clamps min score', () => {
  const questions: QuestionPublic[] = [
    {
      id: 'q1',
      quizId: 'quiz1',
      orderIndex: 0,
      stem: 'Stem 1',
      options: ['A', 'B', 'C', 'D'],
      marks: 4,
      timerSeconds: 30,
      createdBy: 'qm1',
      createdAt: 1,
      updatedAt: 1,
    },
    {
      id: 'q2',
      quizId: 'quiz1',
      orderIndex: 1,
      stem: 'Stem 2',
      options: ['A', 'B', 'C', 'D'],
      marks: 4,
      timerSeconds: 30,
      createdBy: 'qm1',
      createdAt: 1,
      updatedAt: 1,
    },
  ];
  const answerKeys: AnswerKeyRecord[] = [
    { id: 'q1', quizId: 'quiz1', questionId: 'q1', correctOptionIndex: 1, explanation: '', updatedBy: 'qm1', updatedAt: 1 },
    { id: 'q2', quizId: 'quiz1', questionId: 'q2', correctOptionIndex: 2, explanation: '', updatedBy: 'qm1', updatedAt: 1 },
  ];
  const session: QuizSessionRecord = {
    id: 's1',
    quizId: 'quiz1',
    userId: 'u1',
    participantId: 'IMAMSN-2026-0001',
    participantName: 'Participant One',
    college: 'Medical College A',
    batchYear: '2023',
    questionOrder: ['q1', 'q2'],
    optionMaps: {},
    startedAt: 1000,
    deadlineAt: 61000,
    lastActiveAt: 20000,
    currentQuestionIndex: 1,
    questionOpenedAt: { q1: 1000, q2: 10000 },
    submittedAt: 20000,
    autoSubmitted: false,
    status: 'SUBMITTED',
    deviceInfo: { viewportWidth: 390, viewportHeight: 844, isTabletSuspected: false, fullscreenSupported: true },
  };
  const responses: QuestionResponseRecord[] = [
    // Duplicate older wrong response for q1 followed by newer wrong response
    {
      id: 's1_q1',
      quizId: 'quiz1',
      sessionId: 's1',
      userId: 'u1',
      participantId: 'IMAMSN-2026-0001',
      questionId: 'q1',
      selectedOriginalOptionIndex: 0,
      deliveredAt: 1000,
      answeredAt: 5000,
      responseTimeMs: 4000,
      updatedAt: 5000,
    },
    {
      id: 's1_q1',
      quizId: 'quiz1',
      sessionId: 's1',
      userId: 'u1',
      participantId: 'IMAMSN-2026-0001',
      questionId: 'q1',
      selectedOriginalOptionIndex: 0,
      deliveredAt: 1000,
      answeredAt: 8000,
      responseTimeMs: 7000,
      updatedAt: 8000,
    },
  ];

  const evalResult = evaluateSessionScore({
    session,
    questions,
    answerKeys,
    responses,
    scoring: baseScoring,
    defaultQuestionTimerSeconds: 30,
  });

  // Raw score is -1, clamped by minScoreLimit: 0
  assert.equal(evalResult.totalScore, 0);
  assert.equal(evalResult.incorrectCount, 1);
  assert.equal(evalResult.unansweredCount, 1);
  assert.equal(evalResult.totalResponseTimeMs, 7000);
});

test('buildRankedLeaderboard breaks ties by faster response time', () => {
  const board = buildRankedLeaderboard(
    [
      {
        sessionId: 's1',
        participantId: 'P1',
        participantName: 'Slower',
        college: 'C1',
        batchYear: '2022',
        totalScore: 8,
        maxPossibleScore: 10,
        correctCount: 2,
        incorrectCount: 0,
        unansweredCount: 0,
        totalResponseTimeMs: 15000,
        submittedAt: 50000,
        gradedResponses: [],
        integrityRiskLevel: 'NORMAL',
      },
      {
        sessionId: 's2',
        participantId: 'P2',
        participantName: 'Faster',
        college: 'C2',
        batchYear: '2022',
        totalScore: 8,
        maxPossibleScore: 10,
        correctCount: 2,
        incorrectCount: 0,
        unansweredCount: 0,
        totalResponseTimeMs: 9000,
        submittedAt: 51000,
        gradedResponses: [],
        integrityRiskLevel: 'NORMAL',
      },
    ],
    ['TOTAL_RESPONSE_TIME_ASC']
  );

  assert.equal(board[0].participantId, 'P2');
  assert.equal(board[0].rank, 1);
  assert.equal(board[1].participantId, 'P1');
  assert.equal(board[1].rank, 2);
});

test('computePercentileRanking computes percentage strictly below rank to 2 decimals and handles ties', () => {
  assert.equal(computePercentileRanking(1, 100), 99);
  assert.equal(computePercentileRanking(100, 100), 0);
  assert.equal(computePercentileRanking(2, 4), 50);
  assert.equal(computePercentileRanking(1, 3), 66.67);
  // Two people tied for rank 1 out of 10 -> strictly better than 8/10 = 80.00%
  assert.equal(computePercentileRanking(1, 10, [1, 1, 3, 4, 5, 6, 7, 8, 9, 10]), 80);
  assert.equal(computePercentileRanking(1, 0), 0);
});

