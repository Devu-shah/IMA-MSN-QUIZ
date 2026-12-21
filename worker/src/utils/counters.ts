// ============================================================================
// AUTHORITATIVE DENORMALIZED COUNTER HELPERS (WORKER-ONLY)
// Ensures quiz and participant counters only increment/decrement when a
// document already holds an initialized numeric counter, preventing silent
// drift on legacy records created before counter backfill.
// ============================================================================

import type { ParticipantProfile, QuizEvent, QuizSessionRecord, RegistrationRecord } from '../../../shared/types';

export function isInitializedCounter(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0;
}

export function computeUpdatedCounter(existingValue: unknown, delta: number): number | undefined {
  if (!isInitializedCounter(existingValue)) return undefined;
  return Math.max(0, existingValue + delta);
}

export function buildQuizSessionCounterPatch(
  quiz: Pick<QuizEvent, 'activeSessionCount' | 'submittedSessionCount'> | null | undefined,
  deltaActive: number,
  deltaSubmitted: number
): Record<string, number> {
  if (!quiz) return {};
  const patch: Record<string, number> = {};
  if (deltaActive !== 0) {
    const nextActive = computeUpdatedCounter(quiz.activeSessionCount, deltaActive);
    if (nextActive !== undefined) patch.activeSessionCount = nextActive;
  }
  if (deltaSubmitted !== 0) {
    const nextSubmitted = computeUpdatedCounter(quiz.submittedSessionCount, deltaSubmitted);
    if (nextSubmitted !== undefined) patch.submittedSessionCount = nextSubmitted;
  }
  return patch;
}

export function buildParticipantCounterPatch(
  profile: Pick<ParticipantProfile, 'registrationCount' | 'sessionCount'> | null | undefined,
  field: 'registrationCount' | 'sessionCount',
  delta: number
): Record<string, number> {
  if (!profile || delta === 0) return {};
  const nextVal = computeUpdatedCounter(profile[field], delta);
  return nextVal !== undefined ? { [field]: nextVal } : {};
}

export function computeReconciledQuizCounters(
  registrations: ReadonlyArray<Pick<RegistrationRecord, 'status'>>,
  sessions: ReadonlyArray<Pick<QuizSessionRecord, 'status'>>
): {
  registeredCount: number;
  activeSessionCount: number;
  submittedSessionCount: number;
} {
  let registeredCount = 0;
  for (const reg of registrations) {
    if (reg.status === 'REGISTERED') registeredCount += 1;
  }

  let activeSessionCount = 0;
  let submittedSessionCount = 0;
  for (const sess of sessions) {
    if (sess.status === 'IN_PROGRESS') activeSessionCount += 1;
    else if (sess.status === 'SUBMITTED' || sess.status === 'AUTO_SUBMITTED') {
      submittedSessionCount += 1;
    }
  }

  return { registeredCount, activeSessionCount, submittedSessionCount };
}
