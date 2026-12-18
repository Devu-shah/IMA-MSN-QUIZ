// ============================================================================
// INTEGRITY MONITORING & REVIEW SERVICE (FIREBASE SPARK CLIENT SDK)
// Replaces /api/integrity/events, /api/admin/integrity, and
// /api/admin/integrity/session/:sessionId with direct Firestore operations.
//
// Spark Architecture Tradeoff:
// Browser visibility/fullscreen signals are logged append-only by the participant
// client and evaluated using shared/integrity.ts. As documented in DocsPage,
// signals serve strictly as structured evidence for human review.
// ============================================================================

import {
  collection,
  doc,
  getDoc,
  getDocs,
  limit,
  orderBy,
  query,
  setDoc,
  where,
} from 'firebase/firestore';
import {
  classifyEventSeverity,
  evaluateIntegritySummary,
  shouldDebounceEvent,
} from '../../shared/integrity';
import type {
  IntegrityEventRecord,
  IntegrityEventType,
  IntegrityPolicyConfig,
  IntegrityRiskLevel,
  IntegritySummary,
  PublicUser,
  QuizEvent,
  QuizSessionRecord,
} from '../../shared/types';
import { ApiError } from '../lib/api';
import { handleFirestoreError, OperationType } from '../lib/firebase';
import {
  assertQuizMasterOrAdminAccess,
  genId,
  getDbOrThrow,
  getQuizByIdOrThrow,
  stripUndefined,
  withIndexFallback,
} from './firestoreCore';

export const VALID_INTEGRITY_TYPES = new Set<IntegrityEventType>([
  'FULLSCREEN_EXIT',
  'FOCUS_LOST',
  'FOCUS_RESTORED',
  'TAB_HIDDEN',
  'TAB_VISIBLE',
  'PICTURE_IN_PICTURE_CHANGE',
  'PAGE_INTERRUPTION',
  'COPY_ATTEMPT',
  'PASTE_ATTEMPT',
  'CONTEXT_MENU_ATTEMPT',
]);

export async function listIntegrityEventsByQuiz(
  quizId: string,
  maxLimit = 1000
): Promise<IntegrityEventRecord[]> {
  const db = getDbOrThrow();
  try {
    return await withIndexFallback(
      async () => {
        const snap = await getDocs(
          query(
            collection(db, 'integrity_events'),
            where('quizId', '==', quizId),
            orderBy('timestamp', 'asc'),
            limit(maxLimit)
          )
        );
        return snap.docs.map((d) => d.data() as IntegrityEventRecord);
      },
      async () => {
        const snap = await getDocs(
          query(collection(db, 'integrity_events'), where('quizId', '==', quizId), limit(maxLimit))
        );
        return snap.docs
          .map((d) => d.data() as IntegrityEventRecord)
          .sort((a, b) => a.timestamp - b.timestamp);
      }
    );
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, `integrity_events?quizId=${quizId}`);
  }
}

export async function listIntegrityEventsBySession(
  sessionId: string,
  maxLimit = 500
): Promise<IntegrityEventRecord[]> {
  const db = getDbOrThrow();
  try {
    return await withIndexFallback(
      async () => {
        const snap = await getDocs(
          query(
            collection(db, 'integrity_events'),
            where('sessionId', '==', sessionId),
            orderBy('timestamp', 'asc'),
            limit(maxLimit)
          )
        );
        return snap.docs.map((d) => d.data() as IntegrityEventRecord);
      },
      async () => {
        const snap = await getDocs(
          query(
            collection(db, 'integrity_events'),
            where('sessionId', '==', sessionId),
            limit(maxLimit)
          )
        );
        return snap.docs
          .map((d) => d.data() as IntegrityEventRecord)
          .sort((a, b) => a.timestamp - b.timestamp);
      }
    );
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, `integrity_events?sessionId=${sessionId}`);
  }
}

export function buildIntegritySummariesFromData(
  quiz: QuizEvent,
  sessions: QuizSessionRecord[],
  events: IntegrityEventRecord[]
): IntegritySummary[] {
  const bySession = new Map<string, IntegrityEventRecord[]>();
  for (const ev of events) {
    const arr = bySession.get(ev.sessionId) ?? [];
    arr.push(ev);
    bySession.set(ev.sessionId, arr);
  }
  return sessions.map((session) =>
    evaluateIntegritySummary({
      sessionId: session.id,
      quizId: quiz.id,
      quizTitle: quiz.title,
      participantId: session.participantId,
      participantName: session.participantName,
      college: session.college,
      events: bySession.get(session.id) ?? [],
      policy: quiz.config.integrityPolicy,
    })
  );
}

export async function buildIntegritySummariesForQuiz(
  quiz: QuizEvent,
  options?: { sessionLimit?: number; eventLimit?: number }
): Promise<IntegritySummary[]> {
  const db = getDbOrThrow();
  const sessionLimit = options?.sessionLimit ?? 500;
  const eventLimit = options?.eventLimit ?? 1000;
  try {
    const [sessionsSnap, events] = await Promise.all([
      getDocs(query(collection(db, 'quiz_sessions'), where('quizId', '==', quiz.id), limit(sessionLimit))),
      listIntegrityEventsByQuiz(quiz.id, eventLimit),
    ]);
    const sessions = sessionsSnap.docs.map((d) => d.data() as QuizSessionRecord);
    return buildIntegritySummariesFromData(quiz, sessions, events);
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, `quiz_sessions?quizId=${quiz.id}`);
  }
}

export async function listAdminIntegritySummaries(
  quizId?: string,
  options?: { quizLimit?: number }
): Promise<IntegritySummary[]> {
  const db = getDbOrThrow();
  const quizLimit = Math.max(1, Math.min(50, options?.quizLimit ?? 10));
  try {
    let quizzes: QuizEvent[] = [];
    if (quizId) {
      const q = await getQuizByIdOrThrow(quizId);
      quizzes = [q];
    } else {
      quizzes = await withIndexFallback(
        async () => {
          const snap = await getDocs(
            query(
              collection(db, 'quizzes'),
              where('status', 'in', ['LIVE', 'PAUSED', 'COMPLETED']),
              orderBy('updatedAt', 'desc'),
              limit(quizLimit)
            )
          );
          return snap.docs.map((d) => d.data() as QuizEvent);
        },
        async () => {
          const snap = await getDocs(
            query(
              collection(db, 'quizzes'),
              where('status', 'in', ['LIVE', 'PAUSED', 'COMPLETED']),
              limit(quizLimit)
            )
          );
          return snap.docs
            .map((d) => d.data() as QuizEvent)
            .sort((a, b) => b.updatedAt - a.updatedAt);
        }
      );
    }

    const allSummaries = (
      await Promise.all(quizzes.map((q) => buildIntegritySummariesForQuiz(q)))
    ).flat();

    allSummaries.sort(
      (a, b) => b.riskScore - a.riskScore || (b.lastEventAt ?? 0) - (a.lastEventAt ?? 0)
    );
    return allSummaries;
  } catch (err) {
    if (err instanceof ApiError) throw err;
    handleFirestoreError(err, OperationType.LIST, 'quizzes');
  }
}

export async function getIntegritySessionDetail(
  sessionId: string,
  actor: PublicUser
): Promise<{
  session: QuizSessionRecord;
  summary: IntegritySummary;
  events: IntegrityEventRecord[];
}> {
  const db = getDbOrThrow();
  try {
    const sSnap = await getDoc(doc(db, 'quiz_sessions', sessionId));
    if (!sSnap.exists()) {
      throw new ApiError('Examination session not found.', 404);
    }
    const session = sSnap.data() as QuizSessionRecord;
    const quiz = await getQuizByIdOrThrow(session.quizId);
    assertQuizMasterOrAdminAccess(quiz, actor);

    const events = await listIntegrityEventsBySession(session.id);
    const summary = evaluateIntegritySummary({
      sessionId: session.id,
      quizId: quiz.id,
      quizTitle: quiz.title,
      participantId: session.participantId,
      participantName: session.participantName,
      college: session.college,
      events,
      policy: quiz.config.integrityPolicy,
    });
    return { session, summary, events };
  } catch (err) {
    if (err instanceof ApiError) throw err;
    handleFirestoreError(err, OperationType.GET, `quiz_sessions/${sessionId}`);
  }
}

/**
 * Logs a debounced participant browser integrity signal directly to `integrity_events`
 * and computes the updated session risk summary locally (no backend roundtrip).
 */
export async function logParticipantIntegrityEvent(params: {
  sessionId: string;
  quizId: string;
  userId: string;
  participantId: string;
  participantName: string;
  college: string;
  eventType: IntegrityEventType;
  questionId?: string;
  interruptionDurationMs: number;
  clientTimestamp: number;
  metadata?: Record<string, string | number | boolean | null>;
  policy: IntegrityPolicyConfig;
  existingEventsCache: IntegrityEventRecord[];
}): Promise<{
  logged: boolean;
  debounced: boolean;
  riskLevel: IntegrityRiskLevel;
  totalEvents: number;
  createdEvent?: IntegrityEventRecord;
}> {
  if (!VALID_INTEGRITY_TYPES.has(params.eventType)) {
    throw new ApiError('Unsupported integrity event type.', 400);
  }

  const db = getDbOrThrow();
  const now = Date.now();
  const debounced = shouldDebounceEvent(
    params.existingEventsCache,
    params.eventType,
    now,
    params.policy.debounceWindowMs
  );

  let createdEvent: IntegrityEventRecord | undefined;
  const updatedEvents = [...params.existingEventsCache];

  if (!debounced) {
    const sanitizedMeta: Record<string, string | number | boolean | null> = {};
    if (params.metadata && typeof params.metadata === 'object') {
      for (const [k, v] of Object.entries(params.metadata).slice(0, 12)) {
        if (typeof v === 'string') {
          sanitizedMeta[k] = v.slice(0, 120);
        } else if (typeof v === 'number' || typeof v === 'boolean') {
          sanitizedMeta[k] = v;
        } else if (v === null) {
          sanitizedMeta[k] = null;
        }
      }
    }

    const eventId = genId('int');
    createdEvent = {
      id: eventId,
      participantId: params.participantId,
      userId: params.userId,
      quizId: params.quizId,
      sessionId: params.sessionId,
      eventType: params.eventType,
      timestamp: now,
      clientTimestamp: params.clientTimestamp || now,
      ...(params.questionId ? { questionId: params.questionId } : {}),
      interruptionDurationMs: Math.max(0, Math.min(params.interruptionDurationMs || 0, 3_600_000)),
      severity: classifyEventSeverity(params.eventType),
      metadata: sanitizedMeta,
    };

    try {
      await setDoc(doc(db, 'integrity_events', eventId), stripUndefined(createdEvent));
      updatedEvents.push(createdEvent);
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, `integrity_events/${eventId}`);
    }
  }

  const summary = evaluateIntegritySummary({
    sessionId: params.sessionId,
    quizId: params.quizId,
    participantId: params.participantId,
    participantName: params.participantName,
    college: params.college,
    events: updatedEvents,
    policy: params.policy,
  });

  return {
    logged: !debounced,
    debounced,
    riskLevel: summary.riskLevel,
    totalEvents: summary.totalEvents,
    createdEvent,
  };
}
