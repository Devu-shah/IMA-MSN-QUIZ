// ============================================================================
// INTEGRITY MONITORING & REVIEW SERVICE (CLOUDFLARE WORKER + FIRESTORE)
// All browser integrity telemetry writes and Admin review decisions go
// exclusively through authenticated Cloudflare Worker endpoints.
// Admin & Quiz Master inspection queries Firestore read-only.
//
// Honest Limitation Notice: Browser telemetry detects supported browser signals
// only (visibility, focus, fullscreen, clipboard attempts, connectivity, and
// active-tab conflicts) and serves as structured evidence for human review.
// ============================================================================

import {
  collection,
  doc,
  getDoc,
  getDocs,
  limit,
  orderBy,
  query,
  where,
} from 'firebase/firestore';
import { generateCsv } from '../../shared/csv';
import { evaluateIntegritySummary } from '../../shared/integrity';
import type {
  IntegrityEventRecord,
  IntegrityEventType,
  IntegrityReviewStatus,
  IntegritySummary,
  PublicUser,
  QuizEvent,
  QuizSessionRecord,
} from '../../shared/types';
import { ApiError, triggerCsvDownload } from '../lib/api';
import { handleFirestoreError, OperationType } from '../lib/firebase';
import { workerPost } from '../lib/workerClient';
import {
  assertQuizMasterOrAdminAccess,
  getDbOrThrow,
  getQuizByIdOrThrow,
  withIndexFallback,
} from './firestoreCore';

export const VALID_INTEGRITY_TYPES = new Set<IntegrityEventType>([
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
      session,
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
  const quizLimit = Math.max(1, Math.min(50, options?.quizLimit ?? 15));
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
      session,
    });
    return { session, summary, events };
  } catch (err) {
    if (err instanceof ApiError) throw err;
    handleFirestoreError(err, OperationType.GET, `quiz_sessions/${sessionId}`);
  }
}

export interface LogIntegrityWorkerResponse {
  accepted: boolean;
  debounced: boolean;
  rateLimited: boolean;
  skippedByMode?: boolean;
  conflictDetected?: boolean;
}

/**
 * Dispatches a browser integrity telemetry signal to the authoritative Cloudflare Worker.
 * The Worker validates ownership, stamps server timestamps, enforces rate limits,
 * and returns an opaque status without exposing internal risk weights or scores.
 */
export async function logParticipantIntegrityEvent(params: {
  sessionId: string;
  quizId: string;
  eventType: IntegrityEventType;
  questionId?: string;
  interruptionDurationMs: number;
  metadata?: Record<string, string | number | boolean | null>;
  tabInstanceId?: string;
}): Promise<LogIntegrityWorkerResponse> {
  if (!VALID_INTEGRITY_TYPES.has(params.eventType)) {
    throw new ApiError('Unsupported integrity event type.', 400);
  }

  return workerPost<LogIntegrityWorkerResponse>('/api/integrity/events', {
    sessionId: params.sessionId,
    quizId: params.quizId,
    eventType: params.eventType,
    ...(params.questionId ? { questionId: params.questionId } : {}),
    interruptionDurationMs: Math.max(0, Math.min(params.interruptionDurationMs || 0, 3_600_000)),
    ...(params.metadata ? { metadata: params.metadata } : {}),
    ...(params.tabInstanceId ? { tabInstanceId: params.tabInstanceId } : {}),
  });
}

export async function reviewIntegritySession(params: {
  sessionId: string;
  decision: Extract<IntegrityReviewStatus, 'CLEARED' | 'REVIEWED' | 'ESCALATED'>;
  reviewNotes: string;
}): Promise<{
  session: QuizSessionRecord;
  reviewStatus: IntegrityReviewStatus;
  reviewedAt: number;
  reviewedByName: string;
  reviewNotes: string;
}> {
  return workerPost(`/api/admin/integrity/${encodeURIComponent(params.sessionId)}/review`, {
    decision: params.decision,
    reviewNotes: params.reviewNotes.trim().slice(0, 1000),
  });
}

export function exportIntegrityReportCsv(summaries: IntegritySummary[], quizLabel?: string): void {
  const headers = [
    'Participant ID',
    'Participant Name',
    'Medical College',
    'Quiz Title',
    'Session Status',
    'Started At (ISO)',
    'Submitted At (ISO)',
    'Conflict Count',
    'Total Integrity Events',
    'Interruption Seconds',
    'Risk Category',
    'Risk Score',
    'Review Status',
    'Reviewed By',
    'Review Notes',
    'Event Breakdown',
  ];

  const rows = summaries.map((s) => {
    const breakdown = Object.entries(s.violationCounts)
      .filter(([, count]) => (count ?? 0) > 0)
      .map(([k, count]) => `${k}:${count ?? 0}`)
      .join(' | ');

    return [
      s.participantId,
      s.participantName,
      s.college,
      s.quizTitle ?? s.quizId,
      s.sessionStatus ?? '',
      s.startedAt ? new Date(s.startedAt).toISOString() : '',
      s.submittedAt ? new Date(s.submittedAt).toISOString() : '',
      s.conflictCount ?? 0,
      s.totalEvents,
      Math.round((s.totalInterruptionDurationMs / 1000) * 10) / 10,
      s.riskCategory,
      s.riskScore,
      s.reviewStatus ?? 'PENDING_REVIEW',
      s.reviewedByName ?? '',
      s.reviewNotes ?? '',
      breakdown,
    ];
  });

  const csv = generateCsv(headers, rows);
  const stamp = new Date().toISOString().slice(0, 10);
  const slug = quizLabel ? `${quizLabel.toLowerCase().replace(/[^a-z0-9]+/g, '-')}-` : '';
  triggerCsvDownload(csv, `ima-msn-security-report-${slug}${stamp}.csv`);
}
