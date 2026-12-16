// ============================================================================
// PARTICIPANT QUIZ FEED PARTITIONING & PAGINATION HELPERS
// Pure functions shared by backend API routes and unit tests.
// ============================================================================

import type { QuizEvent, RegistrationRecord } from './types';

export interface ParticipantQuizSummary extends QuizEvent {
  registrationCount: number;
  isRegistered: boolean;
  myRegistration: RegistrationRecord | null;
  mySessionStatus: 'IN_PROGRESS' | 'SUBMITTED' | 'AUTO_SUBMITTED' | null;
  resultsPublished: boolean;
}

export interface ParticipantQuizFeedResponse {
  liveQuizzes: ParticipantQuizSummary[];
  upcomingQuizzes: ParticipantQuizSummary[];
  previousQuizzes: ParticipantQuizSummary[];
  totalLive: number;
  totalUpcoming: number;
  totalPrevious: number;
  hasMoreUpcoming: boolean;
  hasMorePrevious: boolean;
  generatedAt: number;
}

function parseTimestamp(iso: string | undefined | null): number | null {
  if (!iso || typeof iso !== 'string') return null;
  const ms = Date.parse(iso);
  return Number.isFinite(ms) ? ms : null;
}

/**
 * A quiz belongs in UPCOMING QUIZZES when it is published/ready and scheduled
 * for a future date/time (or has no start timestamp set yet and is not completed).
 * Note: Published/Ready quizzes whose scheduled time just arrived (within 24h)
 * and haven't been started yet stay reachable under "Live / Ready" or Upcoming.
 */
export function isUpcomingScheduledQuiz(quiz: QuizEvent, now = Date.now()): boolean {
  if (quiz.status !== 'PUBLISHED' && quiz.status !== 'READY') {
    return false;
  }
  const startMs = parseTimestamp(quiz.quizStartsAt);
  if (startMs === null) {
    return true;
  }
  return startMs > now;
}

/**
 * A quiz belongs in PREVIOUS QUIZZES when it is officially completed.
 */
export function isPreviousCompletedQuiz(quiz: QuizEvent): boolean {
  return quiz.status === 'COMPLETED';
}

/**
 * Partition enriched participant quizzes into Live/Active, Upcoming (future),
 * and Previous (completed) lists with pagination support.
 */
export function buildParticipantQuizFeed(
  items: ParticipantQuizSummary[],
  options?: {
    now?: number;
    upcomingLimit?: number;
    previousLimit?: number;
  }
): ParticipantQuizFeedResponse {
  const now = options?.now ?? Date.now();
  const upcomingLimit = Math.max(1, Math.min(100, options?.upcomingLimit ?? 6));
  const previousLimit = Math.max(1, Math.min(100, options?.previousLimit ?? 6));

  // Active / Live quizzes (or READY/PUBLISHED quizzes whose start time has already arrived and are ready to join)
  const liveQuizzes = items
    .filter((q) => {
      if (q.status === 'LIVE' || q.status === 'PAUSED') return true;
      if (q.status === 'READY' || q.status === 'PUBLISHED') {
        const startMs = parseTimestamp(q.quizStartsAt);
        return startMs !== null && startMs <= now;
      }
      return false;
    })
    .sort((a, b) => {
      const aLive = a.status === 'LIVE' || a.status === 'PAUSED' ? 0 : 1;
      const bLive = b.status === 'LIVE' || b.status === 'PAUSED' ? 0 : 1;
      if (aLive !== bLive) return aLive - bLive;
      return (parseTimestamp(a.quizStartsAt) ?? a.createdAt) - (parseTimestamp(b.quizStartsAt) ?? b.createdAt);
    });

  // Upcoming quizzes scheduled for future dates (earliest upcoming first)
  const allUpcoming = items
    .filter((q) => isUpcomingScheduledQuiz(q, now))
    .sort((a, b) => {
      const aStart = parseTimestamp(a.quizStartsAt) ?? Number.MAX_SAFE_INTEGER;
      const bStart = parseTimestamp(b.quizStartsAt) ?? Number.MAX_SAFE_INTEGER;
      return aStart - bStart;
    });

  // Previous completed quizzes (most recently completed/scheduled first)
  const allPrevious = items
    .filter((q) => isPreviousCompletedQuiz(q))
    .sort((a, b) => {
      const aDate = a.endedAt ?? parseTimestamp(a.quizStartsAt) ?? a.updatedAt;
      const bDate = b.endedAt ?? parseTimestamp(b.quizStartsAt) ?? b.updatedAt;
      return bDate - aDate;
    });

  const upcomingQuizzes = allUpcoming.slice(0, upcomingLimit);
  const previousQuizzes = allPrevious.slice(0, previousLimit);

  return {
    liveQuizzes,
    upcomingQuizzes,
    previousQuizzes,
    totalLive: liveQuizzes.length,
    totalUpcoming: allUpcoming.length,
    totalPrevious: allPrevious.length,
    hasMoreUpcoming: allUpcoming.length > upcomingQuizzes.length,
    hasMorePrevious: allPrevious.length > previousQuizzes.length,
    generatedAt: now,
  };
}
