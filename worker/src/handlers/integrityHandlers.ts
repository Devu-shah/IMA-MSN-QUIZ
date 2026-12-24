// ============================================================================
// AUTHORITATIVE INTEGRITY TELEMETRY, APPEALS & ADMIN REVIEW HANDLERS (WORKER)
// O(1) Firestore reads/writes per telemetry event: debounce, rate limit,
// complementary pairing, burst correlation, and 3-violation kick state live
// directly on quiz_sessions. Deterministic appeals are deleted on quiz END
// while violator names are permanently retained on quizzes and quiz_reports.
// ============================================================================

import {
  COMPLEMENTARY_RESTORE_TYPES,
  DEFAULT_EVENT_WEIGHTS,
  MAX_VIOLATIONS_BEFORE_KICK,
  classifyEventSeverity,
  deriveRiskCategory,
  getIntegrityPolicyForSecurityMode,
  isCountedViolationType,
  upsertRetainedViolator,
} from '../../../shared/integrity';
import type {
  IntegrityEventRecord,
  IntegrityEventType,
  IntegrityPolicyConfig,
  IntegrityReviewStatus,
  IntegrityRiskLevel,
  QuizAppealRecord,
  QuizEvent,
  QuizSessionRecord,
} from '../../../shared/types';
import type { AuthenticatedActor, FirestoreStore, TransactionWriteOp } from '../types';
import { WorkerHttpError } from '../utils/errors';
import {
  assertAdminRole,
  assertQuizMasterOrAdminAccess,
  assertValidDocId,
  buildAuditLogOp,
  genId,
  getQuizOrThrow,
  stripUndefined,
} from '../utils/helpers';

export const ALLOWED_INTEGRITY_EVENT_TYPES = new Set<IntegrityEventType>([
  'FULLSCREEN_EXIT',
  'FULLSCREEN_ENTER',
  'FOCUS_LOST',
  'FOCUS_RESTORED',
  'TAB_HIDDEN',
  'TAB_VISIBLE',
  'PICTURE_IN_PICTURE_CHANGE',
  'PAGE_INTERRUPTION',
  'COPY_ATTEMPT',
  'PASTE_ATTEMPT',
  'CUT_ATTEMPT',
  'CONTEXT_MENU_ATTEMPT',
  'NETWORK_OFFLINE',
  'NETWORK_RECONNECTED',
  'PAGE_RELOAD',
  'SESSION_RESTORED',
  'CONFLICTING_SESSION',
]);

const STANDARD_MODE_ALLOWED_TYPES = new Set<IntegrityEventType>([
  'CONFLICTING_SESSION',
  'PAGE_RELOAD',
]);

// Signals emitted together by a single OS/browser app-switch or minimize action
const APP_SWITCH_BURST_TYPES = new Set<IntegrityEventType>([
  'FULLSCREEN_EXIT',
  'FOCUS_LOST',
  'TAB_HIDDEN',
  'PAGE_INTERRUPTION',
]);

const ALLOWED_REVIEW_DECISIONS = new Set<IntegrityReviewStatus>([
  'CLEARED',
  'REVIEWED',
  'ESCALATED',
]);

const VIOLATION_LABELS: Record<IntegrityEventType, string> = {
  FULLSCREEN_EXIT: 'Exiting fullscreen mode',
  FULLSCREEN_ENTER: 'Fullscreen restored',
  FOCUS_LOST: 'Leaving the examination window',
  FOCUS_RESTORED: 'Window focus restored',
  TAB_HIDDEN: 'Switching tabs or minimizing the browser',
  TAB_VISIBLE: 'Tab restored',
  PICTURE_IN_PICTURE_CHANGE: 'Opening Picture-in-Picture mode',
  PAGE_INTERRUPTION: 'Interrupting the examination page',
  COPY_ATTEMPT: 'Attempting to copy exam content',
  PASTE_ATTEMPT: 'Attempting to paste content',
  CUT_ATTEMPT: 'Attempting to cut exam content',
  CONTEXT_MENU_ATTEMPT: 'Opening the context menu',
  NETWORK_OFFLINE: 'Network disconnected',
  NETWORK_RECONNECTED: 'Network reconnected',
  PAGE_RELOAD: 'Reloading the examination page',
  SESSION_RESTORED: 'Session restored',
  CONFLICTING_SESSION: 'Opening the quiz in another tab or device',
};

function computeRiskLevelFromScore(
  score: number,
  policy: IntegrityPolicyConfig,
  hasConflict: boolean
): IntegrityRiskLevel {
  if (score <= 0) return 'NORMAL';
  if (score >= policy.criticalThreshold) return 'CRITICAL';
  if (score >= policy.suspiciousThreshold) return 'SUSPICIOUS';
  if (score >= policy.warningThreshold || hasConflict) return 'WARNING';
  return 'NORMAL';
}

const FORBIDDEN_METADATA_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

export function sanitizeIntegrityMetadata(
  raw: unknown
): Record<string, string | number | boolean | null> {
  const sanitized: Record<string, string | number | boolean | null> = {};
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return sanitized;
  }
  for (const [rawKey, val] of Object.entries(raw as Record<string, unknown>).slice(0, 12)) {
    const key = rawKey.trim().slice(0, 48);
    if (!key || FORBIDDEN_METADATA_KEYS.has(key)) continue;
    let nextVal: string | number | boolean | null | undefined;
    if (typeof val === 'string') {
      nextVal = val.slice(0, 120);
    } else if (typeof val === 'number' && Number.isFinite(val)) {
      nextVal = val;
    } else if (typeof val === 'boolean') {
      nextVal = val;
    } else if (val === null) {
      nextVal = null;
    }
    if (nextVal !== undefined) {
      Object.defineProperty(sanitized, key, {
        value: nextVal,
        writable: true,
        enumerable: true,
        configurable: true,
      });
    }
  }
  return sanitized;
}

export async function recordSessionConflictEvent(params: {
  store: FirestoreStore;
  quiz: QuizEvent;
  session: QuizSessionRecord;
  sessionUpdateTime?: string;
  actor: AuthenticatedActor;
  previousTabId: string;
  incomingTabId: string;
  now: number;
}): Promise<{
  updatedSession: QuizSessionRecord;
  riskLevel: IntegrityRiskLevel;
}> {
  const { store, quiz, session, actor, previousTabId, incomingTabId, now } = params;
  const securityMode =
    quiz.config.securityMode ?? quiz.config.integrityPolicy.securityMode ?? 'ENHANCED';
  const effectivePolicy = getIntegrityPolicyForSecurityMode(
    securityMode,
    quiz.config.integrityPolicy
  );

  const eventId = genId('int');
  const conflictEvent: IntegrityEventRecord = {
    id: eventId,
    participantId: session.participantId,
    userId: actor.uid,
    quizId: quiz.id,
    sessionId: session.id,
    eventType: 'CONFLICTING_SESSION',
    timestamp: now,
    clientTimestamp: now,
    interruptionDurationMs: 0,
    severity: classifyEventSeverity('CONFLICTING_SESSION'),
    metadata: sanitizeIntegrityMetadata({
      source: 'server_session_lock',
      previousTabPrefix: previousTabId.slice(0, 16),
      incomingTabPrefix: incomingTabId.slice(0, 16),
    }),
  };

  const weights = {
    ...DEFAULT_EVENT_WEIGHTS,
    ...(effectivePolicy.eventWeights ?? {}),
  };
  const nextRiskScore =
    Math.round(((session.integrityScore ?? 0) + (weights.CONFLICTING_SESSION ?? 20)) * 10) / 10;
  const nextRiskLevel = computeRiskLevelFromScore(nextRiskScore, effectivePolicy, true);
  const nextRiskCategory = deriveRiskCategory(nextRiskScore, nextRiskLevel, effectivePolicy);

  const nextConflictCount = (session.conflictCount ?? 0) + 1;
  const nextViolationCount = (session.violationCount ?? 0) + 1;
  const nextTotalViolations = (session.totalViolationsCount ?? 0) + 1;
  const shouldKick = nextViolationCount >= MAX_VIOLATIONS_BEFORE_KICK;
  const kickedReason = shouldKick
    ? `Removed after ${MAX_VIOLATIONS_BEFORE_KICK} rule violations (${VIOLATION_LABELS.CONFLICTING_SESSION}).`
    : session.kickedReason;

  const nextReviewStatus: IntegrityReviewStatus | undefined =
    session.integrityReviewStatus === 'ESCALATED'
      ? 'ESCALATED'
      : 'PENDING_REVIEW';

  const inCurrentWindow =
    typeof session.recentEventWindowStart === 'number' &&
    now - session.recentEventWindowStart <= 60_000;
  const nextWindowStart = inCurrentWindow ? (session.recentEventWindowStart as number) : now;
  const nextWindowCount = (inCurrentWindow ? (session.recentEventWindowCount ?? 0) : 0) + 1;

  const ops: TransactionWriteOp[] = [
    {
      type: 'set',
      path: `integrity_events/${eventId}`,
      data: stripUndefined(conflictEvent) as unknown as Record<string, unknown>,
      precondition: { exists: false },
    },
    {
      type: 'patch',
      path: `quiz_sessions/${session.id}`,
      data: stripUndefined({
        activeTabId: incomingTabId,
        lastHeartbeatAt: now,
        lastActiveAt: now,
        conflictCount: nextConflictCount,
        violationCount: nextViolationCount,
        totalViolationsCount: nextTotalViolations,
        lastViolationAt: now,
        recentEventWindowStart: nextWindowStart,
        recentEventWindowCount: nextWindowCount,
        integrityScore: nextRiskScore,
        integrityRiskLevel: nextRiskLevel,
        integrityRiskCategory: nextRiskCategory,
        integrityReviewStatus: nextReviewStatus,
        ...(shouldKick
          ? {
              kickedOut: true,
              kickedAt: session.kickedAt ?? now,
              kickedReason,
              violatorRetained: true,
            }
          : {}),
      }) as Record<string, unknown>,
    },
    buildAuditLogOp({
      actorId: actor.uid,
      actorName: actor.user.fullName,
      actorRole: actor.role,
      action: 'SESSION_CONFLICT_DETECTED',
      targetType: 'SESSION',
      targetId: session.id,
      summary: `Conflicting active browser session detected for ${session.participantName} (${session.participantId}) in "${quiz.title}".`,
      metadata: {
        quizId: quiz.id,
        conflictCount: nextConflictCount,
        violationCount: nextViolationCount,
      },
      now,
    }),
  ];

  if (shouldKick) {
    const nextRetained = upsertRetainedViolator(quiz.retainedViolators, {
      userId: session.userId,
      participantId: session.participantId,
      participantName: session.participantName,
      college: session.college,
      totalViolations: nextTotalViolations,
      kickedAt: now,
      lastStatus: 'KICKED',
    });
    ops.push(
      {
        type: 'patch',
        path: `quizzes/${quiz.id}`,
        data: {
          retainedViolators: nextRetained,
          updatedAt: now,
        },
      },
      buildAuditLogOp({
        actorId: actor.uid,
        actorName: actor.user.fullName,
        actorRole: actor.role,
        action: 'PARTICIPANT_KICKED',
        targetType: 'SESSION',
        targetId: session.id,
        summary: `Removed ${session.participantName} (${session.participantId}) from "${quiz.title}" after ${nextViolationCount} violations.`,
        metadata: {
          quizId: quiz.id,
          violationCount: nextViolationCount,
        },
        now,
      })
    );
  }

  await store.batchWrite(ops);

  return {
    updatedSession: {
      ...session,
      activeTabId: incomingTabId,
      lastHeartbeatAt: now,
      lastActiveAt: now,
      conflictCount: nextConflictCount,
      violationCount: nextViolationCount,
      totalViolationsCount: nextTotalViolations,
      lastViolationAt: now,
      recentEventWindowStart: nextWindowStart,
      recentEventWindowCount: nextWindowCount,
      integrityScore: nextRiskScore,
      integrityRiskLevel: nextRiskLevel,
      integrityRiskCategory: nextRiskCategory,
      integrityReviewStatus: nextReviewStatus,
      ...(shouldKick
        ? {
            kickedOut: true,
            kickedAt: session.kickedAt ?? now,
            kickedReason,
            violatorRetained: true,
          }
        : {}),
    },
    riskLevel: nextRiskLevel,
  };
}

export async function handleLogIntegrityEvent(params: {
  store: FirestoreStore;
  actor: AuthenticatedActor;
  body: Record<string, unknown>;
  now?: number;
}): Promise<{
  accepted: boolean;
  debounced: boolean;
  rateLimited: boolean;
  correlated?: boolean;
  ignoredComplementary?: boolean;
  skippedByMode?: boolean;
  conflictDetected?: boolean;
  violationCount: number;
  maxViolations: number;
  kickedOut: boolean;
  kickedReason?: string;
}> {
  const { store, actor, body } = params;
  const now = params.now ?? Date.now();

  const sessionId = typeof body.sessionId === 'string' ? body.sessionId.trim() : '';
  const quizId = typeof body.quizId === 'string' ? body.quizId.trim() : '';
  assertValidDocId(sessionId, 'Session ID');
  assertValidDocId(quizId, 'Quiz ID');

  const rawEventType = typeof body.eventType === 'string' ? body.eventType.trim() : '';
  if (!ALLOWED_INTEGRITY_EVENT_TYPES.has(rawEventType as IntegrityEventType)) {
    throw new WorkerHttpError('Unsupported integrity event type.', 400);
  }
  const eventType = rawEventType as IntegrityEventType;

  const [sessionSnap, quiz] = await Promise.all([
    store.getDoc<QuizSessionRecord>(`quiz_sessions/${sessionId}`),
    getQuizOrThrow(store, quizId),
  ]);

  if (!sessionSnap) {
    throw new WorkerHttpError('Examination session not found.', 404);
  }
  const session = sessionSnap.data;
  if (session.userId !== actor.uid || session.quizId !== quiz.id) {
    throw new WorkerHttpError('Access denied for this examination session.', 403);
  }
  if (session.status !== 'IN_PROGRESS') {
    throw new WorkerHttpError('Examination session is already finalized.', 409);
  }

  const currentViolations = session.violationCount ?? 0;

  const securityMode =
    quiz.config.securityMode ?? quiz.config.integrityPolicy.securityMode ?? 'ENHANCED';
  const effectivePolicy = getIntegrityPolicyForSecurityMode(
    securityMode,
    quiz.config.integrityPolicy
  );

  // O(1) rate limiting stored directly on quiz_sessions (no integrity_events query)
  const maxPerMinute = effectivePolicy.maxEventsPerMinute ?? 45;
  const inCurrentWindow =
    typeof session.recentEventWindowStart === 'number' &&
    now - session.recentEventWindowStart <= 60_000;
  const windowStart = inCurrentWindow ? (session.recentEventWindowStart as number) : now;
  const windowCount = inCurrentWindow ? (session.recentEventWindowCount ?? 0) : 0;

  if (windowCount >= maxPerMinute) {
    return {
      accepted: false,
      debounced: false,
      rateLimited: true,
      violationCount: currentViolations,
      maxViolations: MAX_VIOLATIONS_BEFORE_KICK,
      kickedOut: Boolean(session.kickedOut),
      ...(session.kickedReason ? { kickedReason: session.kickedReason } : {}),
    };
  }

  // Already kicked out — zero writes
  if (session.kickedOut) {
    return {
      accepted: false,
      debounced: false,
      rateLimited: false,
      violationCount: currentViolations,
      maxViolations: MAX_VIOLATIONS_BEFORE_KICK,
      kickedOut: true,
      ...(session.kickedReason ? { kickedReason: session.kickedReason } : {}),
    };
  }

  // Complementary restore events & connectivity drops never consume DB writes or count as violations
  if (
    COMPLEMENTARY_RESTORE_TYPES.has(eventType) ||
    eventType === 'NETWORK_OFFLINE'
  ) {
    return {
      accepted: false,
      debounced: false,
      rateLimited: false,
      ignoredComplementary: true,
      violationCount: currentViolations,
      maxViolations: MAX_VIOLATIONS_BEFORE_KICK,
      kickedOut: false,
    };
  }

  // Heartbeat & simultaneous session conflict check if tabInstanceId is sent
  const tabInstanceId =
    typeof body.tabInstanceId === 'string' && body.tabInstanceId.trim()
      ? body.tabInstanceId.trim().slice(0, 80)
      : '';
  let conflictDetected = false;
  let workingSession = session;
  if (
    tabInstanceId &&
    session.activeTabId &&
    session.activeTabId !== tabInstanceId &&
    now - (session.lastHeartbeatAt ?? session.lastActiveAt) <= 60_000
  ) {
    conflictDetected = true;
    const conflictOutcome = await recordSessionConflictEvent({
      store,
      quiz,
      session,
      actor,
      previousTabId: session.activeTabId,
      incomingTabId: tabInstanceId,
      now,
    });
    workingSession = conflictOutcome.updatedSession;
    if (workingSession.kickedOut) {
      return {
        accepted: true,
        debounced: false,
        rateLimited: false,
        conflictDetected: true,
        violationCount: workingSession.violationCount ?? MAX_VIOLATIONS_BEFORE_KICK,
        maxViolations: MAX_VIOLATIONS_BEFORE_KICK,
        kickedOut: true,
        kickedReason: workingSession.kickedReason,
      };
    }
  }

  if (securityMode === 'STANDARD' && !STANDARD_MODE_ALLOWED_TYPES.has(eventType)) {
    return {
      accepted: false,
      debounced: false,
      rateLimited: false,
      skippedByMode: true,
      violationCount: workingSession.violationCount ?? 0,
      maxViolations: MAX_VIOLATIONS_BEFORE_KICK,
      kickedOut: Boolean(workingSession.kickedOut),
      ...(conflictDetected ? { conflictDetected: true } : {}),
    };
  }

  // O(1) per-type debounce stored directly on quiz_sessions
  const lastEventMap: Record<string, number> = {
    ...(workingSession.lastIntegrityEventMap ?? {}),
  };
  const lastSameTypeAt = lastEventMap[eventType];
  if (
    eventType !== 'CONFLICTING_SESSION' &&
    typeof lastSameTypeAt === 'number' &&
    now - lastSameTypeAt >= 0 &&
    now - lastSameTypeAt <= effectivePolicy.debounceWindowMs
  ) {
    return {
      accepted: false,
      debounced: true,
      rateLimited: false,
      violationCount: workingSession.violationCount ?? 0,
      maxViolations: MAX_VIOLATIONS_BEFORE_KICK,
      kickedOut: Boolean(workingSession.kickedOut),
      ...(conflictDetected ? { conflictDetected: true } : {}),
    };
  }

  // Correlate burst app-switch violations (e.g. FULLSCREEN_EXIT + FOCUS_LOST + TAB_HIDDEN
  // emitted by one OS/browser app switch) into ONE single violation strike.
  const counted = isCountedViolationType(eventType);
  const lastViolationAt = workingSession.lastViolationAt ?? null;
  const correlatedIntoPrevious =
    APP_SWITCH_BURST_TYPES.has(eventType) &&
    typeof lastViolationAt === 'number' &&
    now - lastViolationAt >= 0 &&
    now - lastViolationAt <= effectivePolicy.correlationWindowMs;

  if (correlatedIntoPrevious) {
    return {
      accepted: true,
      debounced: false,
      rateLimited: false,
      correlated: true,
      violationCount: workingSession.violationCount ?? 0,
      maxViolations: MAX_VIOLATIONS_BEFORE_KICK,
      kickedOut: Boolean(workingSession.kickedOut),
      ...(conflictDetected ? { conflictDetected: true } : {}),
    };
  }

  const rawQuestionId =
    typeof body.questionId === 'string' && body.questionId.trim() ? body.questionId.trim() : undefined;
  if (rawQuestionId) {
    assertValidDocId(rawQuestionId, 'Question ID');
  }

  const rawDuration = Number(body.interruptionDurationMs ?? 0);
  const interruptionDurationMs = Number.isFinite(rawDuration)
    ? Math.max(0, Math.min(Math.floor(rawDuration), 3_600_000))
    : 0;

  const eventId = genId('int');
  const createdEvent: IntegrityEventRecord = {
    id: eventId,
    participantId: workingSession.participantId,
    userId: actor.uid,
    quizId: quiz.id,
    sessionId: workingSession.id,
    eventType,
    timestamp: now,
    clientTimestamp: now,
    ...(rawQuestionId ? { questionId: rawQuestionId } : {}),
    interruptionDurationMs,
    severity: classifyEventSeverity(eventType),
    metadata: sanitizeIntegrityMetadata(body.metadata),
  };

  const weights = {
    ...DEFAULT_EVENT_WEIGHTS,
    ...(effectivePolicy.eventWeights ?? {}),
  };
  const nextRiskScore =
    Math.round(((workingSession.integrityScore ?? 0) + (weights[eventType] ?? 0)) * 10) / 10;
  const hasConflict =
    (workingSession.conflictCount ?? 0) > 0 || eventType === 'CONFLICTING_SESSION';
  const nextRiskLevel = computeRiskLevelFromScore(nextRiskScore, effectivePolicy, hasConflict);
  const nextRiskCategory = deriveRiskCategory(nextRiskScore, nextRiskLevel, effectivePolicy);

  const nextViolationCount = counted
    ? (workingSession.violationCount ?? 0) + 1
    : workingSession.violationCount ?? 0;
  const nextTotalViolations = counted
    ? (workingSession.totalViolationsCount ?? 0) + 1
    : workingSession.totalViolationsCount ?? 0;

  const shouldKick = counted && nextViolationCount >= MAX_VIOLATIONS_BEFORE_KICK;
  const kickedReason = shouldKick
    ? `Removed after ${MAX_VIOLATIONS_BEFORE_KICK} rule violations (latest: ${VIOLATION_LABELS[eventType]}).`
    : undefined;

  lastEventMap[eventType] = now;

  const flaggedForReview =
    shouldKick ||
    nextRiskLevel === 'SUSPICIOUS' ||
    nextRiskLevel === 'CRITICAL' ||
    nextRiskCategory === 'HIGH' ||
    hasConflict;

  const requireReviewFlag =
    nextRiskCategory === 'HIGH' &&
    (effectivePolicy.requireAdminReviewOnHighRisk !== false || securityMode === 'STRICT');

  const nextReviewStatus: IntegrityReviewStatus | undefined =
    workingSession.integrityReviewStatus === 'CLEARED' ||
    workingSession.integrityReviewStatus === 'REVIEWED' ||
    workingSession.integrityReviewStatus === 'ESCALATED'
      ? nextRiskCategory === 'HIGH' && workingSession.integrityReviewStatus === 'CLEARED'
        ? 'PENDING_REVIEW'
        : workingSession.integrityReviewStatus
      : requireReviewFlag || flaggedForReview
        ? 'PENDING_REVIEW'
        : workingSession.integrityReviewStatus;

  const ops: TransactionWriteOp[] = [
    {
      type: 'set',
      path: `integrity_events/${eventId}`,
      data: stripUndefined(createdEvent) as unknown as Record<string, unknown>,
      precondition: { exists: false },
    },
    {
      type: 'patch',
      path: `quiz_sessions/${workingSession.id}`,
      data: stripUndefined({
        ...(tabInstanceId ? { activeTabId: tabInstanceId } : {}),
        lastHeartbeatAt: now,
        lastActiveAt: now,
        integrityScore: nextRiskScore,
        integrityRiskLevel: nextRiskLevel,
        integrityRiskCategory: nextRiskCategory,
        violationCount: nextViolationCount,
        totalViolationsCount: nextTotalViolations,
        ...(counted ? { lastViolationAt: now } : {}),
        lastIntegrityEventMap: lastEventMap,
        recentEventWindowStart: windowStart,
        recentEventWindowCount: windowCount + 1,
        ...(nextReviewStatus ? { integrityReviewStatus: nextReviewStatus } : {}),
        ...(shouldKick
          ? {
              kickedOut: true,
              kickedAt: now,
              kickedReason,
              violatorRetained: true,
            }
          : {}),
      }) as Record<string, unknown>,
    },
  ];

  if (shouldKick) {
    const nextRetained = upsertRetainedViolator(quiz.retainedViolators, {
      userId: workingSession.userId,
      participantId: workingSession.participantId,
      participantName: workingSession.participantName,
      college: workingSession.college,
      totalViolations: nextTotalViolations,
      kickedAt: now,
      lastStatus: 'KICKED',
    });
    ops.push(
      {
        type: 'patch',
        path: `quizzes/${quiz.id}`,
        data: {
          retainedViolators: nextRetained,
          updatedAt: now,
        },
      },
      buildAuditLogOp({
        actorId: actor.uid,
        actorName: actor.user.fullName,
        actorRole: actor.role,
        action: 'PARTICIPANT_KICKED',
        targetType: 'SESSION',
        targetId: workingSession.id,
        summary: `Removed ${workingSession.participantName} (${workingSession.participantId}) from "${quiz.title}" after ${nextViolationCount} violations (latest: ${eventType}).`,
        metadata: {
          quizId: quiz.id,
          eventType,
          violationCount: nextViolationCount,
        },
        now,
      })
    );
  } else if (nextRiskCategory === 'HIGH' && workingSession.integrityRiskCategory !== 'HIGH') {
    ops.push(
      buildAuditLogOp({
        actorId: actor.uid,
        actorName: actor.user.fullName,
        actorRole: actor.role,
        action: 'INTEGRITY_EVENT_FLAGGED',
        targetType: 'SESSION',
        targetId: workingSession.id,
        summary: `Session ${workingSession.id} (${workingSession.participantId}) reached HIGH integrity review risk (${eventType}) in "${quiz.title}".`,
        metadata: {
          quizId: quiz.id,
          eventType,
        },
        now,
      })
    );
  }

  await store.batchWrite(ops);

  // Never expose internal risk weights or risk scores to candidates.
  return {
    accepted: true,
    debounced: false,
    rateLimited: false,
    violationCount: nextViolationCount,
    maxViolations: MAX_VIOLATIONS_BEFORE_KICK,
    kickedOut: shouldKick,
    ...(kickedReason ? { kickedReason } : {}),
    ...(conflictDetected ? { conflictDetected: true } : {}),
  };
}

export async function handleSubmitAppeal(params: {
  store: FirestoreStore;
  actor: AuthenticatedActor;
  body: Record<string, unknown>;
  now?: number;
}): Promise<{ appeal: QuizAppealRecord }> {
  const { store, actor, body } = params;
  const now = params.now ?? Date.now();

  const quizId = typeof body.quizId === 'string' ? body.quizId.trim() : '';
  const sessionId = typeof body.sessionId === 'string' ? body.sessionId.trim() : '';
  const reason = typeof body.reason === 'string' ? body.reason.trim().slice(0, 600) : '';

  assertValidDocId(quizId, 'Quiz ID');
  assertValidDocId(sessionId, 'Session ID');

  if (!reason || reason.length < 5) {
    throw new WorkerHttpError('Please enter a brief explanation (at least 5 characters) for your appeal.', 400);
  }

  const [sessionSnap, quiz] = await Promise.all([
    store.getDoc<QuizSessionRecord>(`quiz_sessions/${sessionId}`),
    getQuizOrThrow(store, quizId),
  ]);

  if (!sessionSnap) {
    throw new WorkerHttpError('Examination session not found.', 404);
  }
  const session = sessionSnap.data;
  if (session.userId !== actor.uid || session.quizId !== quiz.id) {
    throw new WorkerHttpError('Access denied for this examination session.', 403);
  }
  if (!session.kickedOut) {
    throw new WorkerHttpError('Appeals are only available when removed from an active quiz.', 409);
  }
  if (quiz.status !== 'LIVE' && quiz.status !== 'PAUSED') {
    throw new WorkerHttpError('This quiz has already ended and is no longer accepting appeals.', 409);
  }

  const appealId = `${quiz.id}_${actor.uid}`;
  const existingAppealSnap = await store.getDoc<QuizAppealRecord>(`quiz_appeals/${appealId}`);

  const appeal: QuizAppealRecord = {
    id: appealId,
    quizId: quiz.id,
    quizTitle: quiz.title,
    sessionId: session.id,
    userId: actor.uid,
    participantId: session.participantId,
    participantName: session.participantName,
    college: session.college,
    reason,
    violationCount: session.totalViolationsCount ?? session.violationCount ?? MAX_VIOLATIONS_BEFORE_KICK,
    status: 'PENDING',
    createdAt: existingAppealSnap?.data.createdAt ?? now,
    updatedAt: now,
  };

  await store.batchWrite([
    {
      type: 'set',
      path: `quiz_appeals/${appealId}`,
      data: stripUndefined(appeal) as unknown as Record<string, unknown>,
    },
    buildAuditLogOp({
      actorId: actor.uid,
      actorName: session.participantName,
      actorRole: actor.role,
      action: 'APPEAL_SUBMITTED',
      targetType: 'SESSION',
      targetId: session.id,
      summary: `${session.participantName} (${session.participantId}) submitted a reinstatement appeal for "${quiz.title}".`,
      metadata: {
        quizId: quiz.id,
        appealId,
      },
      now,
    }),
  ]);

  return { appeal };
}

export async function handleResolveAppeal(params: {
  store: FirestoreStore;
  actor: AuthenticatedActor;
  appealId: string;
  body: Record<string, unknown>;
  now?: number;
}): Promise<{ appeal: QuizAppealRecord }> {
  const { store, actor, appealId, body } = params;
  const now = params.now ?? Date.now();
  assertValidDocId(appealId, 'Appeal ID');

  const rawDecision = typeof body.decision === 'string' ? body.decision.trim().toUpperCase() : '';
  if (rawDecision !== 'APPROVED' && rawDecision !== 'REJECTED') {
    throw new WorkerHttpError('Invalid decision. Specify APPROVED or REJECTED.', 400);
  }
  const decision = rawDecision as 'APPROVED' | 'REJECTED';
  const resolutionNote =
    typeof body.resolutionNote === 'string' ? body.resolutionNote.trim().slice(0, 500) : '';

  const appealSnap = await store.getDoc<QuizAppealRecord>(`quiz_appeals/${appealId}`);
  if (!appealSnap) {
    throw new WorkerHttpError('Appeal not found.', 404);
  }
  const appeal = appealSnap.data;
  const quiz = await getQuizOrThrow(store, appeal.quizId);
  assertQuizMasterOrAdminAccess(quiz, actor);

  const sessionSnap = await store.getDoc<QuizSessionRecord>(`quiz_sessions/${appeal.sessionId}`);
  const session = sessionSnap?.data ?? null;

  const updatedAppeal: QuizAppealRecord = {
    ...appeal,
    status: decision,
    resolvedBy: actor.uid,
    resolvedByName: actor.user.fullName,
    ...(resolutionNote ? { resolutionNote } : {}),
    resolvedAt: now,
    updatedAt: now,
  };

  const nextRetained = upsertRetainedViolator(quiz.retainedViolators, {
    userId: appeal.userId,
    participantId: appeal.participantId,
    participantName: appeal.participantName,
    college: appeal.college,
    totalViolations: session?.totalViolationsCount ?? appeal.violationCount,
    kickedAt: session?.kickedAt ?? appeal.createdAt,
    lastStatus: decision === 'APPROVED' ? 'REINSTATED' : 'APPEAL_REJECTED',
  });

  const ops: TransactionWriteOp[] = [
    {
      type: 'patch',
      path: `quiz_appeals/${appealId}`,
      data: stripUndefined({
        status: decision,
        resolvedBy: actor.uid,
        resolvedByName: actor.user.fullName,
        ...(resolutionNote ? { resolutionNote } : {}),
        resolvedAt: now,
        updatedAt: now,
      }) as Record<string, unknown>,
      precondition: { updateTime: appealSnap.updateTime },
    },
    {
      type: 'patch',
      path: `quizzes/${quiz.id}`,
      data: {
        retainedViolators: nextRetained,
        updatedAt: now,
      },
    },
    buildAuditLogOp({
      actorId: actor.uid,
      actorName: actor.user.fullName,
      actorRole: actor.role,
      action: decision === 'APPROVED' ? 'APPEAL_APPROVED' : 'APPEAL_REJECTED',
      targetType: 'SESSION',
      targetId: appeal.sessionId,
      summary: `${actor.user.fullName} ${decision === 'APPROVED' ? 'approved' : 'rejected'} reinstatement appeal for ${appeal.participantName} (${appeal.participantId}) in "${quiz.title}".`,
      metadata: {
        quizId: quiz.id,
        appealId,
        decision,
      },
      now,
    }),
  ];

  if (sessionSnap && decision === 'APPROVED') {
    ops.push({
      type: 'patch',
      path: `quiz_sessions/${appeal.sessionId}`,
      data: {
        kickedOut: false,
        violationCount: 0,
        lastViolationAt: null,
        kickedReason: '',
        violatorRetained: true,
        lastActiveAt: now,
      },
      precondition: { updateTime: sessionSnap.updateTime },
    });
  }

  await store.batchWrite(ops);

  return { appeal: updatedAppeal };
}

export async function deleteAppealsForQuiz(params: {
  store: FirestoreStore;
  quizId: string;
  actor: AuthenticatedActor;
  quizTitle: string;
  now: number;
}): Promise<number> {
  const { store, quizId, actor, quizTitle, now } = params;
  const appealDocs = await store.queryCollection<QuizAppealRecord>('quiz_appeals', [
    { field: 'quizId', op: 'EQUAL', value: quizId },
  ]);

  if (appealDocs.length === 0) {
    return 0;
  }

  const chunkSize = 350;
  for (let i = 0; i < appealDocs.length; i += chunkSize) {
    const chunk = appealDocs.slice(i, i + chunkSize);
    const deleteOps: TransactionWriteOp[] = chunk.map((doc) => ({
      type: 'delete' as const,
      path: `quiz_appeals/${doc.data.id}`,
    }));
    if (i === 0) {
      deleteOps.push(
        buildAuditLogOp({
          actorId: actor.uid,
          actorName: actor.user.fullName,
          actorRole: actor.role,
          action: 'APPEALS_CLEANED_UP',
          targetType: 'QUIZ',
          targetId: quizId,
          summary: `Deleted ${appealDocs.length} appeal record(s) after "${quizTitle}" ended while retaining violator names.`,
          metadata: {
            quizId,
            deletedCount: appealDocs.length,
          },
          now,
        })
      );
    }
    await store.batchWrite(deleteOps);
  }

  return appealDocs.length;
}

export async function handleAdminReviewIntegritySession(params: {
  store: FirestoreStore;
  actor: AuthenticatedActor;
  sessionId: string;
  body: Record<string, unknown>;
  now?: number;
}): Promise<{
  session: QuizSessionRecord;
  reviewStatus: IntegrityReviewStatus;
  reviewedAt: number;
  reviewedByName: string;
  reviewNotes: string;
}> {
  const { store, actor, sessionId, body } = params;
  const now = params.now ?? Date.now();
  assertAdminRole(actor);
  assertValidDocId(sessionId, 'Session ID');

  const rawDecision = typeof body.decision === 'string' ? body.decision.trim().toUpperCase() : '';
  if (!ALLOWED_REVIEW_DECISIONS.has(rawDecision as IntegrityReviewStatus)) {
    throw new WorkerHttpError(
      'Invalid review decision. Specify CLEARED, REVIEWED, or ESCALATED.',
      400
    );
  }
  const decision = rawDecision as IntegrityReviewStatus;
  const reviewNotes =
    typeof body.reviewNotes === 'string' ? body.reviewNotes.trim().slice(0, 1000) : '';

  const sessSnap = await store.getDoc<QuizSessionRecord>(`quiz_sessions/${sessionId}`);
  if (!sessSnap) {
    throw new WorkerHttpError('Examination session not found.', 404);
  }
  const session = sessSnap.data;

  const auditAction =
    decision === 'CLEARED'
      ? 'INTEGRITY_REVIEW_CLEARED'
      : decision === 'ESCALATED'
        ? 'INTEGRITY_REVIEW_ESCALATED'
        : 'INTEGRITY_REVIEW_NOTED';

  const updatedSession: QuizSessionRecord = {
    ...session,
    optionMaps: {},
    integrityReviewStatus: decision,
    reviewedBy: actor.uid,
    reviewedByName: actor.user.fullName,
    reviewedAt: now,
    reviewNotes,
  };

  await store.batchWrite([
    {
      type: 'patch',
      path: `quiz_sessions/${session.id}`,
      data: {
        integrityReviewStatus: decision,
        reviewedBy: actor.uid,
        reviewedByName: actor.user.fullName,
        reviewedAt: now,
        reviewNotes,
      },
      precondition: { updateTime: sessSnap.updateTime },
    },
    buildAuditLogOp({
      actorId: actor.uid,
      actorName: actor.user.fullName,
      actorRole: actor.role,
      action: auditAction,
      targetType: 'SESSION',
      targetId: session.id,
      summary: `Administrator ${actor.user.fullName} marked integrity review as ${decision} for ${session.participantName} (${session.participantId})${reviewNotes ? ` — Notes: ${reviewNotes}` : ''}`,
      metadata: {
        quizId: session.quizId,
        decision,
      },
      now,
    }),
  ]);

  return {
    session: updatedSession,
    reviewStatus: decision,
    reviewedAt: now,
    reviewedByName: actor.user.fullName,
    reviewNotes,
  };
}
