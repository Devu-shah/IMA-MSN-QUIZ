// ============================================================================
// AUTHORITATIVE INTEGRITY TELEMETRY & ADMIN REVIEW HANDLERS (WORKER)
// Moves integrity event ingestion strictly off browser Firestore writes onto
// an authenticated Worker endpoint with server timestamps, per-session rate
// limits, bounded payloads, opaque candidate responses, and Admin review trails.
// ============================================================================

import {
  classifyEventSeverity,
  evaluateIntegritySummary,
  getIntegrityPolicyForSecurityMode,
  shouldDebounceEvent,
} from '../../../shared/integrity';
import type {
  IntegrityEventRecord,
  IntegrityEventType,
  IntegrityReviewStatus,
  IntegrityRiskLevel,
  QuizSessionRecord,
} from '../../../shared/types';
import type { AuthenticatedActor, FirestoreStore, TransactionWriteOp } from '../types';
import { WorkerHttpError } from '../utils/errors';
import {
  assertAdminRole,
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
  'NETWORK_OFFLINE',
  'NETWORK_RECONNECTED',
  'PAGE_RELOAD',
  'SESSION_RESTORED',
]);

const ALLOWED_REVIEW_DECISIONS = new Set<IntegrityReviewStatus>([
  'CLEARED',
  'REVIEWED',
  'ESCALATED',
]);

export function sanitizeIntegrityMetadata(
  raw: unknown
): Record<string, string | number | boolean | null> {
  const sanitized: Record<string, string | number | boolean | null> = {};
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return sanitized;
  }
  for (const [rawKey, val] of Object.entries(raw as Record<string, unknown>).slice(0, 12)) {
    const key = rawKey.trim().slice(0, 48);
    if (!key) continue;
    if (typeof val === 'string') {
      sanitized[key] = val.slice(0, 120);
    } else if (typeof val === 'number' && Number.isFinite(val)) {
      sanitized[key] = val;
    } else if (typeof val === 'boolean') {
      sanitized[key] = val;
    } else if (val === null) {
      sanitized[key] = null;
    }
  }
  return sanitized;
}

export async function recordSessionConflictEvent(params: {
  store: FirestoreStore;
  quiz: Awaited<ReturnType<typeof getQuizOrThrow>>;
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

  const existingDocs = await store.queryCollection<IntegrityEventRecord>('integrity_events', [
    { field: 'sessionId', op: 'EQUAL', value: session.id },
  ]);
  const allEvents = [...existingDocs.map((d) => d.data), conflictEvent];
  const summary = evaluateIntegritySummary({
    sessionId: session.id,
    quizId: quiz.id,
    quizTitle: quiz.title,
    participantId: session.participantId,
    participantName: session.participantName,
    college: session.college,
    events: allEvents,
    policy: effectivePolicy,
    session,
  });

  const nextConflictCount = (session.conflictCount ?? 0) + 1;
  const nextReviewStatus: IntegrityReviewStatus | undefined =
    session.integrityReviewStatus === 'ESCALATED'
      ? 'ESCALATED'
      : 'PENDING_REVIEW';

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
        integrityScore: summary.riskScore,
        integrityRiskLevel: summary.riskLevel,
        integrityRiskCategory: summary.riskCategory,
        integrityReviewStatus: nextReviewStatus,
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
      },
      now,
    }),
  ];

  await store.batchWrite(ops);

  return {
    updatedSession: {
      ...session,
      activeTabId: incomingTabId,
      lastHeartbeatAt: now,
      lastActiveAt: now,
      conflictCount: nextConflictCount,
      integrityScore: summary.riskScore,
      integrityRiskLevel: summary.riskLevel,
      integrityRiskCategory: summary.riskCategory,
      integrityReviewStatus: nextReviewStatus,
    },
    riskLevel: summary.riskLevel,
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
  skippedByMode?: boolean;
  conflictDetected?: boolean;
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

  const securityMode =
    quiz.config.securityMode ?? quiz.config.integrityPolicy.securityMode ?? 'ENHANCED';
  const effectivePolicy = getIntegrityPolicyForSecurityMode(
    securityMode,
    quiz.config.integrityPolicy
  );

  // Heartbeat & simultaneous session conflict check if tabInstanceId is sent
  const tabInstanceId =
    typeof body.tabInstanceId === 'string' && body.tabInstanceId.trim()
      ? body.tabInstanceId.trim().slice(0, 80)
      : '';
  let conflictDetected = false;
  if (
    tabInstanceId &&
    session.activeTabId &&
    session.activeTabId !== tabInstanceId &&
    now - (session.lastHeartbeatAt ?? session.lastActiveAt) <= 60_000
  ) {
    conflictDetected = true;
    await recordSessionConflictEvent({
      store,
      quiz,
      session,
      actor,
      previousTabId: session.activeTabId,
      incomingTabId: tabInstanceId,
      now,
    });
  }

  if (securityMode === 'STANDARD' && !STANDARD_MODE_ALLOWED_TYPES.has(eventType)) {
    if (tabInstanceId && !conflictDetected) {
      await store.patchDoc(`quiz_sessions/${session.id}`, {
        activeTabId: tabInstanceId,
        lastHeartbeatAt: now,
        lastActiveAt: now,
      });
    }
    return {
      accepted: false,
      debounced: false,
      rateLimited: false,
      skippedByMode: true,
      ...(conflictDetected ? { conflictDetected: true } : {}),
    };
  }

  const existingDocs = await store.queryCollection<IntegrityEventRecord>('integrity_events', [
    { field: 'sessionId', op: 'EQUAL', value: session.id },
  ]);
  const existingEvents = existingDocs.map((d) => d.data).sort((a, b) => a.timestamp - b.timestamp);

  const maxPerMinute = effectivePolicy.maxEventsPerMinute ?? 45;
  const recentMinuteCount = existingEvents.filter((ev) => now - ev.timestamp <= 60_000).length;
  if (recentMinuteCount >= maxPerMinute) {
    return {
      accepted: false,
      debounced: false,
      rateLimited: true,
      ...(conflictDetected ? { conflictDetected: true } : {}),
    };
  }

  const debounced = shouldDebounceEvent(
    existingEvents,
    eventType,
    now,
    effectivePolicy.debounceWindowMs
  );
  if (debounced) {
    return {
      accepted: false,
      debounced: true,
      rateLimited: false,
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

  // Never trust client timestamp or client scores; stamp authoritative server `now`.
  const eventId = genId('int');
  const createdEvent: IntegrityEventRecord = {
    id: eventId,
    participantId: session.participantId,
    userId: actor.uid,
    quizId: quiz.id,
    sessionId: session.id,
    eventType,
    timestamp: now,
    clientTimestamp: now,
    ...(rawQuestionId ? { questionId: rawQuestionId } : {}),
    interruptionDurationMs,
    severity: classifyEventSeverity(eventType),
    metadata: sanitizeIntegrityMetadata(body.metadata),
  };

  const updatedEvents = [...existingEvents, createdEvent];
  const summary = evaluateIntegritySummary({
    sessionId: session.id,
    quizId: quiz.id,
    quizTitle: quiz.title,
    participantId: session.participantId,
    participantName: session.participantName,
    college: session.college,
    events: updatedEvents,
    policy: effectivePolicy,
    session,
  });

  const requireReviewFlag =
    summary.riskCategory === 'HIGH' &&
    (effectivePolicy.requireAdminReviewOnHighRisk !== false || securityMode === 'STRICT');

  const nextReviewStatus: IntegrityReviewStatus | undefined =
    session.integrityReviewStatus === 'CLEARED' ||
    session.integrityReviewStatus === 'REVIEWED' ||
    session.integrityReviewStatus === 'ESCALATED'
      ? summary.riskCategory === 'HIGH' && session.integrityReviewStatus === 'CLEARED'
        ? 'PENDING_REVIEW'
        : session.integrityReviewStatus
      : requireReviewFlag || summary.flaggedForHumanReview
        ? 'PENDING_REVIEW'
        : session.integrityReviewStatus;

  const ops: TransactionWriteOp[] = [
    {
      type: 'set',
      path: `integrity_events/${eventId}`,
      data: stripUndefined(createdEvent) as unknown as Record<string, unknown>,
      precondition: { exists: false },
    },
    {
      type: 'patch',
      path: `quiz_sessions/${session.id}`,
      data: stripUndefined({
        ...(tabInstanceId ? { activeTabId: tabInstanceId } : {}),
        lastHeartbeatAt: now,
        lastActiveAt: now,
        integrityScore: summary.riskScore,
        integrityRiskLevel: summary.riskLevel,
        integrityRiskCategory: summary.riskCategory,
        ...(nextReviewStatus ? { integrityReviewStatus: nextReviewStatus } : {}),
      }) as Record<string, unknown>,
    },
  ];

  if (summary.riskCategory === 'HIGH' && session.integrityRiskCategory !== 'HIGH') {
    ops.push(
      buildAuditLogOp({
        actorId: actor.uid,
        actorName: actor.user.fullName,
        actorRole: actor.role,
        action: 'INTEGRITY_EVENT_FLAGGED',
        targetType: 'SESSION',
        targetId: session.id,
        summary: `Session ${session.id} (${session.participantId}) reached HIGH integrity review risk (${eventType}) in "${quiz.title}".`,
        metadata: {
          quizId: quiz.id,
          eventType,
        },
        now,
      })
    );
  }

  await store.batchWrite(ops);

  // Never expose internal risk weights, scores, or scoring formulas to candidates.
  return {
    accepted: true,
    debounced: false,
    rateLimited: false,
    ...(conflictDetected ? { conflictDetected: true } : {}),
  };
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
