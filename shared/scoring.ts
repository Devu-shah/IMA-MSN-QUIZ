// ============================================================================
// TRUSTED SERVER-AUTHORITATIVE SCORING & LEADERBOARD ENGINE
// Pure functions executed strictly on the backend with server timestamps.
// ============================================================================

import type {
  AnswerKeyRecord,
  IntegrityRiskLevel,
  LeaderboardEntry,
  QuestionPublic,
  QuestionResponseRecord,
  QuizSessionRecord,
  ScoringConfig,
  TieBreakerCriterion,
} from './types';

export interface ScoreQuestionInput {
  selectedOriginalOptionIndex: number | null;
  correctOptionIndex: number;
  questionMaxMarks: number;
  questionMaxTimeSeconds: number;
  responseTimeMs: number;
  scoring: ScoringConfig;
}

export interface ScoreQuestionOutput {
  isCorrect: boolean;
  isAnswered: boolean;
  awardedMarks: number;
}

function roundScore(val: number): number {
  return Math.round(val * 100) / 100;
}

/**
 * Computes marks for a single question response.
 * Supports:
 * - Standard correct marks
 * - Incorrect marks / negative marking
 * - Optional time-based bonus formula:
 *     Score = Maximum Marks * (1 - Response Time / Maximum Time)
 *   applied strictly when the answer is correct and timeBonusEnabled is true.
 */
export function scoreSingleResponse(input: ScoreQuestionInput): ScoreQuestionOutput {
  const {
    selectedOriginalOptionIndex,
    correctOptionIndex,
    questionMaxMarks,
    questionMaxTimeSeconds,
    responseTimeMs,
    scoring,
  } = input;

  if (
    selectedOriginalOptionIndex === null ||
    selectedOriginalOptionIndex === undefined ||
    Number.isNaN(selectedOriginalOptionIndex)
  ) {
    return {
      isCorrect: false,
      isAnswered: false,
      awardedMarks: 0,
    };
  }

  const maxMarks = Math.max(0, questionMaxMarks > 0 ? questionMaxMarks : scoring.defaultCorrectMarks);
  const isCorrect = selectedOriginalOptionIndex === correctOptionIndex;

  if (isCorrect) {
    if (scoring.timeBonusEnabled) {
      const maxTimeMs = Math.max(1000, questionMaxTimeSeconds * 1000);
      const clampedResponseMs = Math.max(0, Math.min(responseTimeMs, maxTimeMs));
      // Formula: Score = Maximum Marks * (1 - Response Time / Maximum Time)
      const ratioRemaining = 1 - clampedResponseMs / maxTimeMs;
      return {
        isCorrect: true,
        isAnswered: true,
        awardedMarks: roundScore(Math.max(0, maxMarks * ratioRemaining)),
      };
    }

    return {
      isCorrect: true,
      isAnswered: true,
      awardedMarks: roundScore(maxMarks),
    };
  }

  // Incorrect answer
  if (scoring.negativeMarkingEnabled) {
    const deduction = Math.abs(scoring.negativeMarkValue);
    return {
      isCorrect: false,
      isAnswered: true,
      awardedMarks: roundScore(-deduction),
    };
  }

  return {
    isCorrect: false,
    isAnswered: true,
    awardedMarks: roundScore(scoring.defaultIncorrectMarks),
  };
}

export interface SessionScoreEvaluation {
  sessionId: string;
  participantId: string;
  participantName: string;
  college: string;
  batchYear: string;
  totalScore: number;
  maxPossibleScore: number;
  correctCount: number;
  incorrectCount: number;
  unansweredCount: number;
  totalResponseTimeMs: number;
  submittedAt: number;
  gradedResponses: Array<QuestionResponseRecord & { isCorrect: boolean; awardedMarks: number }>;
}

/**
 * Evaluates a complete participant session using server-stored responses and separated answer keys.
 * Deduplicates responses per questionId idempotently (latest server-stamped response per question).
 */
export function evaluateSessionScore(params: {
  session: QuizSessionRecord;
  questions: QuestionPublic[];
  answerKeys: AnswerKeyRecord[];
  responses: QuestionResponseRecord[];
  scoring: ScoringConfig;
  defaultQuestionTimerSeconds: number;
}): SessionScoreEvaluation {
  const { session, questions, answerKeys, responses, scoring, defaultQuestionTimerSeconds } = params;

  const keyByQuestionId = new Map<string, AnswerKeyRecord>();
  for (const k of answerKeys) {
    keyByQuestionId.set(k.questionId, k);
  }

  // Deduplicate idempotently: keep latest response per questionId for this session
  const latestResponseByQ = new Map<string, QuestionResponseRecord>();
  for (const r of responses) {
    if (r.sessionId !== session.id) continue;
    const existing = latestResponseByQ.get(r.questionId);
    if (!existing || r.updatedAt >= existing.updatedAt) {
      latestResponseByQ.set(r.questionId, r);
    }
  }

  let rawTotal = 0;
  let maxPossibleScore = 0;
  let correctCount = 0;
  let incorrectCount = 0;
  let unansweredCount = 0;
  let totalResponseTimeMs = 0;
  const gradedResponses: Array<QuestionResponseRecord & { isCorrect: boolean; awardedMarks: number }> = [];

  for (const q of questions) {
    const qMaxMarks = q.marks > 0 ? q.marks : scoring.defaultCorrectMarks;
    maxPossibleScore += qMaxMarks;
    const key = keyByQuestionId.get(q.id);
    const resp = latestResponseByQ.get(q.id);

    if (!resp || resp.selectedOriginalOptionIndex === null || !key) {
      unansweredCount += 1;
      continue;
    }

    const effectiveTimerSec = q.timerSeconds > 0 ? q.timerSeconds : defaultQuestionTimerSeconds;
    const safeResponseTimeMs = Math.max(0, resp.responseTimeMs);

    const graded = scoreSingleResponse({
      selectedOriginalOptionIndex: resp.selectedOriginalOptionIndex,
      correctOptionIndex: key.correctOptionIndex,
      questionMaxMarks: qMaxMarks,
      questionMaxTimeSeconds: effectiveTimerSec,
      responseTimeMs: safeResponseTimeMs,
      scoring,
    });

    rawTotal += graded.awardedMarks;
    totalResponseTimeMs += safeResponseTimeMs;

    if (graded.isCorrect) {
      correctCount += 1;
    } else if (graded.isAnswered) {
      incorrectCount += 1;
    } else {
      unansweredCount += 1;
    }

    gradedResponses.push({
      ...resp,
      isCorrect: graded.isCorrect,
      awardedMarks: graded.awardedMarks,
    });
  }

  let clampedScore = roundScore(rawTotal);
  if (scoring.minScoreLimit !== null && scoring.minScoreLimit !== undefined) {
    clampedScore = Math.max(scoring.minScoreLimit, clampedScore);
  }
  if (scoring.maxScoreLimit !== null && scoring.maxScoreLimit !== undefined) {
    clampedScore = Math.min(scoring.maxScoreLimit, clampedScore);
  }

  return {
    sessionId: session.id,
    participantId: session.participantId,
    participantName: session.participantName,
    college: session.college,
    batchYear: session.batchYear,
    totalScore: roundScore(clampedScore),
    maxPossibleScore: roundScore(maxPossibleScore),
    correctCount,
    incorrectCount,
    unansweredCount,
    totalResponseTimeMs,
    submittedAt: session.submittedAt ?? session.lastActiveAt,
    gradedResponses,
  };
}

/**
 * Computes ranked leaderboard with configurable tie-breaker hierarchy.
 */
export function buildRankedLeaderboard(
  evaluations: Array<SessionScoreEvaluation & { integrityRiskLevel: IntegrityRiskLevel }>,
  tieBreakers: TieBreakerCriterion[]
): LeaderboardEntry[] {
  const effectiveTieBreakers: TieBreakerCriterion[] =
    tieBreakers.length > 0
      ? tieBreakers
      : ['TOTAL_RESPONSE_TIME_ASC', 'CORRECT_COUNT_DESC', 'EARLIER_SUBMISSION_ASC'];

  const sorted = [...evaluations].sort((a, b) => {
    if (b.totalScore !== a.totalScore) {
      return b.totalScore - a.totalScore;
    }
    for (const criterion of effectiveTieBreakers) {
      if (criterion === 'TOTAL_RESPONSE_TIME_ASC' && a.totalResponseTimeMs !== b.totalResponseTimeMs) {
        return a.totalResponseTimeMs - b.totalResponseTimeMs;
      }
      if (criterion === 'CORRECT_COUNT_DESC' && a.correctCount !== b.correctCount) {
        return b.correctCount - a.correctCount;
      }
      if (criterion === 'FEWER_INCORRECT_ASC' && a.incorrectCount !== b.incorrectCount) {
        return a.incorrectCount - b.incorrectCount;
      }
      if (criterion === 'EARLIER_SUBMISSION_ASC' && a.submittedAt !== b.submittedAt) {
        return a.submittedAt - b.submittedAt;
      }
    }
    return a.participantId.localeCompare(b.participantId);
  });

  return sorted.map((item, idx) => ({
    rank: idx + 1,
    sessionId: item.sessionId,
    participantId: item.participantId,
    participantName: item.participantName,
    college: item.college,
    batchYear: item.batchYear,
    totalScore: item.totalScore,
    maxPossibleScore: item.maxPossibleScore,
    correctCount: item.correctCount,
    incorrectCount: item.incorrectCount,
    unansweredCount: item.unansweredCount,
    totalResponseTimeMs: item.totalResponseTimeMs,
    submittedAt: item.submittedAt,
    integrityRiskLevel: item.integrityRiskLevel,
  }));
}

/**
 * Computes the percentile ranking up to 2 decimal places representing the
 * percentage of participants who ranked strictly below the given rank:
 *   "You performed better than (percentile)% of the people."
 */
export function computePercentileRanking(
  rank: number,
  totalParticipants: number,
  allRanks?: number[]
): number {
  if (!Number.isFinite(totalParticipants) || totalParticipants <= 0) {
    return 0;
  }
  const betterThanCount = Array.isArray(allRanks) && allRanks.length > 0
    ? allRanks.filter((r) => r > rank).length
    : Math.max(0, totalParticipants - rank);

  const raw = (betterThanCount / totalParticipants) * 100;
  return Math.round(Math.max(0, Math.min(100, raw)) * 100) / 100;
}

