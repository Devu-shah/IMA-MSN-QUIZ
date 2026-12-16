// ============================================================================
// HOST-CONTROLLED LIVE QUIZ ENGINE & DYNAMIC LEADERBOARD PURE LOGIC
// Server-authoritative state transitions, response timing, distribution, and
// deterministic backend leaderboard ranking with tie-breakers.
// ============================================================================

import { scoreSingleResponse } from './scoring';
import type {
  IntegrityRiskLevel,
  LiveDistributionSummary,
  LiveLeaderboardEntry,
  LiveQuizSessionState,
  LiveResponseRecord,
  QuestionPublic,
  ScoringConfig,
  TieBreakerCriterion,
} from './types';

function roundScore(val: number): number {
  return Math.round(val * 100) / 100;
}

export function createInitialLiveState(
  quizId: string,
  defaultQuestionTimerSeconds: number,
  participantCanViewLeaderboard = false,
  now = Date.now()
): LiveQuizSessionState {
  return {
    quizId,
    status: 'WAITING',
    stage: 'WAITING_ROOM',
    currentQuestionIndex: -1,
    currentQuestionId: null,
    releasedQuestionIds: [],
    skippedQuestionIds: [],
    questionTimeLimitSeconds: Math.max(5, Math.floor(defaultQuestionTimerSeconds || 45)),
    questionReleasedAt: null,
    questionDeadlineAt: null,
    timerStatus: 'IDLE',
    timerPausedRemainingMs: null,
    timerTotalPausedMs: 0,
    responsesLocked: false,
    answerRevealed: false,
    explanationVisible: false,
    displayLeaderboard: false,
    participantCanViewLeaderboard,
    leaderboardVisibleLimit: 10,
    leaderboardVersion: 0,
    updatedAt: now,
  };
}

/**
 * Computes effective server response time excluding host-paused duration,
 * clamped within [0, timeLimitSeconds * 1000].
 */
export function computeEffectiveResponseTimeMs(params: {
  releasedAt: number;
  submittedAt: number;
  timerTotalPausedMs: number;
  timeLimitSeconds: number;
}): number {
  const rawMs = params.submittedAt - params.releasedAt - Math.max(0, params.timerTotalPausedMs);
  const maxMs = Math.max(1000, params.timeLimitSeconds * 1000);
  return Math.max(0, Math.min(Math.round(rawMs), maxMs));
}

/**
 * Validates whether a participant answer submission is allowed under current
 * server-authoritative live state and deadline.
 */
export function validateLiveSubmissionWindow(params: {
  liveState: LiveQuizSessionState;
  questionId: string;
  now: number;
  networkGraceMs?: number;
}): { allowed: boolean; reason?: string; shouldLockExpired?: boolean } {
  const { liveState, questionId, now, networkGraceMs = 1500 } = params;

  if (liveState.status === 'WAITING') {
    return { allowed: false, reason: 'The Quiz Master has not started the live quiz yet.' };
  }
  if (liveState.status === 'PAUSED') {
    return { allowed: false, reason: 'The live quiz is currently paused by the Quiz Master.' };
  }
  if (liveState.status === 'ENDED' || liveState.stage === 'SESSION_ENDED') {
    return { allowed: false, reason: 'This live quiz session has already ended.' };
  }
  if (!liveState.currentQuestionId || liveState.currentQuestionId !== questionId) {
    return {
      allowed: false,
      reason: 'Submissions are only accepted for the currently active live question.',
    };
  }
  if (liveState.responsesLocked || liveState.stage !== 'QUESTION_LIVE') {
    return {
      allowed: false,
      reason: 'Responses are locked for this question.',
    };
  }
  if (liveState.timerStatus === 'PAUSED') {
    return {
      allowed: false,
      reason: 'The question timer is currently paused by the Quiz Master.',
    };
  }
  if (liveState.questionDeadlineAt !== null && now > liveState.questionDeadlineAt + networkGraceMs) {
    return {
      allowed: false,
      reason: 'The countdown timer has expired and responses are locked.',
      shouldLockExpired: true,
    };
  }

  return { allowed: true };
}

/**
 * Toggles the host leaderboard presentation view WITHOUT interrupting,
 * resetting, or mutating the active question or timer deadline.
 */
export function toggleDisplayLeaderboardState(
  state: LiveQuizSessionState,
  display: boolean,
  options?: {
    participantCanViewLeaderboard?: boolean;
    leaderboardVisibleLimit?: number;
    now?: number;
  }
): LiveQuizSessionState {
  const now = options?.now ?? Date.now();
  return {
    ...state,
    displayLeaderboard: display,
    participantCanViewLeaderboard:
      typeof options?.participantCanViewLeaderboard === 'boolean'
        ? options.participantCanViewLeaderboard
        : state.participantCanViewLeaderboard,
    leaderboardVisibleLimit:
      typeof options?.leaderboardVisibleLimit === 'number' && options.leaderboardVisibleLimit >= 0
        ? Math.floor(options.leaderboardVisibleLimit)
        : state.leaderboardVisibleLimit,
    updatedAt: now,
  };
}

/**
 * Computes live option distribution for the active question without exposing
 * which option is correct.
 */
export function computeLiveDistribution(
  responses: LiveResponseRecord[],
  questionId: string,
  optionCount: number
): LiveDistributionSummary {
  const counts = Array.from({ length: Math.max(0, optionCount) }, () => 0);
  let totalSubmitted = 0;

  for (const r of responses) {
    if (r.questionId !== questionId) continue;
    totalSubmitted += 1;
    if (r.selectedOptionIndex >= 0 && r.selectedOptionIndex < counts.length) {
      counts[r.selectedOptionIndex] += 1;
    }
  }

  const optionPercentages = counts.map((c) =>
    totalSubmitted > 0 ? Math.round((c / totalSubmitted) * 100) : 0
  );

  return {
    questionId,
    totalSubmitted,
    optionCounts: counts,
    optionPercentages,
  };
}

/**
 * Evaluates a single live participant response on the trusted backend using
 * server timestamps and scoring configuration.
 */
export function gradeLiveResponse(params: {
  selectedOptionIndex: number;
  correctOptionIndex: number;
  questionMarks: number;
  timeLimitSeconds: number;
  responseTimeMs: number;
  scoring: ScoringConfig;
}): { isCorrect: boolean; awardedMarks: number; maxMarks: number } {
  const maxMarks = Math.max(
    0,
    params.questionMarks > 0 ? params.questionMarks : params.scoring.defaultCorrectMarks
  );
  const graded = scoreSingleResponse({
    selectedOriginalOptionIndex: params.selectedOptionIndex,
    correctOptionIndex: params.correctOptionIndex,
    questionMaxMarks: maxMarks,
    questionMaxTimeSeconds: params.timeLimitSeconds,
    responseTimeMs: params.responseTimeMs,
    scoring: params.scoring,
  });

  return {
    isCorrect: graded.isCorrect,
    awardedMarks: graded.awardedMarks,
    maxMarks,
  };
}

/**
 * Recomputes the cumulative backend-maintained live leaderboard from permanent
 * auditable `live_responses` records with deterministic tie-breaking and score limits.
 */
export function recomputeLiveLeaderboard(params: {
  quizId: string;
  questions: QuestionPublic[];
  responses: LiveResponseRecord[];
  scoring: ScoringConfig;
  tieBreakers: TieBreakerCriterion[];
  integrityRiskByUserId?: Map<string, IntegrityRiskLevel>;
  now?: number;
}): LiveLeaderboardEntry[] {
  const {
    quizId,
    questions,
    responses,
    scoring,
    tieBreakers,
    integrityRiskByUserId,
    now = Date.now(),
  } = params;

  const maxPossibleScore = roundScore(
    questions.reduce(
      (sum, q) => sum + (q.marks > 0 ? q.marks : scoring.defaultCorrectMarks),
      0
    )
  );

  // Deduplicate idempotently per (userId, questionId)
  const dedupByUserAndQuestion = new Map<string, LiveResponseRecord>();
  for (const resp of responses) {
    if (resp.quizId !== quizId) continue;
    const key = `${resp.userId}_${resp.questionId}`;
    if (!dedupByUserAndQuestion.has(key)) {
      dedupByUserAndQuestion.set(key, resp);
    }
  }

  const byUser = new Map<
    string,
    {
      userId: string;
      participantId: string;
      participantName: string;
      college: string;
      batchYear: string;
      rawScore: number;
      correctCount: number;
      incorrectCount: number;
      answeredCount: number;
      totalResponseTimeMs: number;
      lastSubmittedAt: number;
    }
  >();

  for (const resp of dedupByUserAndQuestion.values()) {
    let agg = byUser.get(resp.userId);
    if (!agg) {
      agg = {
        userId: resp.userId,
        participantId: resp.participantId,
        participantName: resp.participantName,
        college: resp.college,
        batchYear: resp.batchYear,
        rawScore: 0,
        correctCount: 0,
        incorrectCount: 0,
        answeredCount: 0,
        totalResponseTimeMs: 0,
        lastSubmittedAt: resp.submittedAt,
      };
      byUser.set(resp.userId, agg);
    }

    agg.rawScore += resp.awardedMarks;
    agg.answeredCount += 1;
    if (resp.isCorrect) {
      agg.correctCount += 1;
    } else {
      agg.incorrectCount += 1;
    }
    agg.totalResponseTimeMs += Math.max(0, resp.responseTimeMs);
    if (resp.submittedAt > agg.lastSubmittedAt) {
      agg.lastSubmittedAt = resp.submittedAt;
    }
  }

  const effectiveTieBreakers: TieBreakerCriterion[] =
    tieBreakers.length > 0
      ? tieBreakers
      : ['TOTAL_RESPONSE_TIME_ASC', 'CORRECT_COUNT_DESC', 'EARLIER_SUBMISSION_ASC'];

  const entries: Omit<LiveLeaderboardEntry, 'rank'>[] = Array.from(byUser.values()).map((agg) => {
    let clamped = roundScore(agg.rawScore);
    if (scoring.minScoreLimit !== null && scoring.minScoreLimit !== undefined) {
      clamped = Math.max(scoring.minScoreLimit, clamped);
    }
    if (scoring.maxScoreLimit !== null && scoring.maxScoreLimit !== undefined) {
      clamped = Math.min(scoring.maxScoreLimit, clamped);
    }

    return {
      id: `${quizId}_${agg.userId}`,
      quizId,
      userId: agg.userId,
      participantId: agg.participantId,
      participantName: agg.participantName,
      college: agg.college,
      batchYear: agg.batchYear,
      totalScore: roundScore(clamped),
      maxPossibleScore,
      correctCount: agg.correctCount,
      incorrectCount: agg.incorrectCount,
      answeredCount: agg.answeredCount,
      totalResponseTimeMs: agg.totalResponseTimeMs,
      lastSubmittedAt: agg.lastSubmittedAt,
      integrityRiskLevel: integrityRiskByUserId?.get(agg.userId) ?? 'NORMAL',
      updatedAt: now,
    };
  });

  entries.sort((a, b) => {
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
      if (criterion === 'EARLIER_SUBMISSION_ASC' && a.lastSubmittedAt !== b.lastSubmittedAt) {
        return a.lastSubmittedAt - b.lastSubmittedAt;
      }
    }
    return a.participantId.localeCompare(b.participantId);
  });

  return entries.map((entry, idx) => ({
    ...entry,
    rank: idx + 1,
  }));
}
