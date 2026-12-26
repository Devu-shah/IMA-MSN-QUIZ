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
  documentId,
  getDoc,
  getDocs,
  limit,
  orderBy,
  query,
  startAfter,
  where,
  type DocumentData,
  type Query,
} from 'firebase/firestore';
import { evaluateIntegritySummary, formatIntegrityReportCsv } from '../../shared/integrity';
import type {
  IntegrityEventRecord,
  IntegrityEventType,
  IntegrityReviewStatus,
  IntegritySummary,
  PaginatedResponse,
  PublicUser,
  QuizAppealRecord,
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
  paginateArray,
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
  maxLimit = 500,
  quizId?: string
): Promise<IntegrityEventRecord[]> {
  const db = getDbOrThrow();
  const baseFilters = quizId
    ? [where('quizId', '==', quizId), where('sessionId', '==', sessionId)]
    : [where('sessionId', '==', sessionId)];
  try {
    return await withIndexFallback(
      async () => {
        const snap = await getDocs(
          query(
            collection(db, 'integrity_events'),
            ...baseFilters,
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
            ...baseFilters,
            limit(maxLimit)
          )
        );
        return snap.docs
          .map((d) => d.data() as IntegrityEventRecord)
          .sort((a, b) => a.timestamp - b.timestamp);
      }
    );
  } catch (err) {
    handleFirestoreError(
      err,
      OperationType.LIST,
      quizId
        ? `integrity_events?quizId=${quizId}&sessionId=${sessionId}`
        : `integrity_events?sessionId=${sessionId}`
    );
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

export interface AdminIntegritySummariesPage {
  items: IntegritySummary[];
  nextCursor: string | null;
  hasMore: boolean;
  loadedQuizIds: string[];
}

export async function listAdminIntegritySummariesPage(options?: {
  quizId?: string;
  quizLimit?: number;
  quizCursor?: string | null;
  sessionLimit?: number;
  eventLimit?: number;
}): Promise<AdminIntegritySummariesPage> {
  const db = getDbOrThrow();
  const quizId = options?.quizId?.trim() || '';
  const quizLimit = Math.max(1, Math.min(25, options?.quizLimit ?? 5));
  const quizCursor = options?.quizCursor ?? null;
  const sessionLimit = Math.max(1, Math.min(1000, options?.sessionLimit ?? 500));
  const eventLimit = Math.max(1, Math.min(2000, options?.eventLimit ?? 1000));

  try {
    let quizzes: QuizEvent[] = [];
    let hasMore = false;
    let nextCursor: string | null = null;

    if (quizId) {
      const q = await getQuizByIdOrThrow(quizId);
      quizzes = [q];
    } else {
      const quizPage = await withIndexFallback<{
        items: QuizEvent[];
        nextCursor: string | null;
        hasMore: boolean;
      }>(
        async () => {
          let q: Query<DocumentData> = query(
            collection(db, 'quizzes'),
            where('status', 'in', ['LIVE', 'PAUSED', 'COMPLETED']),
            orderBy('updatedAt', 'desc'),
            orderBy(documentId(), 'desc')
          );
          if (quizCursor) {
            const cursorDoc = await getDoc(doc(db, 'quizzes', quizCursor));
            if (cursorDoc.exists()) {
              q = query(q, startAfter(cursorDoc));
            }
          }
          const snap = await getDocs(query(q, limit(quizLimit + 1)));
          const more = snap.docs.length > quizLimit;
          const items = snap.docs.slice(0, quizLimit).map((d) => d.data() as QuizEvent);
          return {
            items,
            nextCursor: more && items.length > 0 ? items[items.length - 1].id : null,
            hasMore: more,
          };
        },
        async () => {
          const snap = await getDocs(
            query(
              collection(db, 'quizzes'),
              where('status', 'in', ['LIVE', 'PAUSED', 'COMPLETED']),
              limit(200)
            )
          );
          const sorted = snap.docs
            .map((d) => d.data() as QuizEvent)
            .sort((a, b) => b.updatedAt - a.updatedAt || b.id.localeCompare(a.id));
          let startIdx = 0;
          if (quizCursor) {
            const idx = sorted.findIndex((item) => item.id === quizCursor);
            if (idx >= 0) startIdx = idx + 1;
          }
          const items = sorted.slice(startIdx, startIdx + quizLimit);
          const more = startIdx + quizLimit < sorted.length;
          return {
            items,
            nextCursor: more && items.length > 0 ? items[items.length - 1].id : null,
            hasMore: more,
          };
        }
      );
      quizzes = quizPage.items;
      hasMore = quizPage.hasMore;
      nextCursor = quizPage.nextCursor;
    }

    const allSummaries = (
      await Promise.all(
        quizzes.map((q) => buildIntegritySummariesForQuiz(q, { sessionLimit, eventLimit }))
      )
    ).flat();

    allSummaries.sort(
      (a, b) => b.riskScore - a.riskScore || (b.lastEventAt ?? 0) - (a.lastEventAt ?? 0)
    );
    return {
      items: allSummaries,
      nextCursor,
      hasMore,
      loadedQuizIds: quizzes.map((q) => q.id),
    };
  } catch (err) {
    if (err instanceof ApiError) throw err;
    handleFirestoreError(err, OperationType.LIST, 'quizzes');
  }
}

export async function listAdminIntegritySummaries(
  quizId?: string,
  options?: { quizLimit?: number }
): Promise<IntegritySummary[]> {
  const page = await listAdminIntegritySummariesPage({
    quizId,
    quizLimit: options?.quizLimit ?? 5,
  });
  return page.items;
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

    const events = await listIntegrityEventsBySession(session.id, 500, session.quizId);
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
  correlated?: boolean;
  ignoredComplementary?: boolean;
  skippedByMode?: boolean;
  conflictDetected?: boolean;
  violationCount: number;
  maxViolations: number;
  kickedOut: boolean;
  kickedReason?: string;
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

export async function submitViolationAppeal(params: {
  quizId: string;
  sessionId: string;
  reason: string;
}): Promise<{ appeal: QuizAppealRecord }> {
  return workerPost<{ appeal: QuizAppealRecord }>('/api/integrity/appeals', {
    quizId: params.quizId,
    sessionId: params.sessionId,
    reason: params.reason.trim().slice(0, 600),
  });
}

export async function resolveViolationAppeal(params: {
  appealId: string;
  decision: 'APPROVED' | 'REJECTED';
  resolutionNote?: string;
}): Promise<{ appeal: QuizAppealRecord }> {
  return workerPost<{ appeal: QuizAppealRecord }>(
    `/api/integrity/appeals/${encodeURIComponent(params.appealId)}/resolve`,
    {
      decision: params.decision,
      ...(params.resolutionNote ? { resolutionNote: params.resolutionNote.trim().slice(0, 500) } : {}),
    }
  );
}

export async function getMyQuizAppeal(
  quizId: string,
  userId: string
): Promise<QuizAppealRecord | null> {
  const db = getDbOrThrow();
  try {
    const snap = await getDoc(doc(db, 'quiz_appeals', `${quizId}_${userId}`));
    return snap.exists() ? (snap.data() as QuizAppealRecord) : null;
  } catch (err) {
    handleFirestoreError(err, OperationType.GET, `quiz_appeals/${quizId}_${userId}`);
  }
}

export async function listQuizAppealsPage(options: {
  quizId: string;
  limit?: number;
  cursor?: string | null;
}): Promise<PaginatedResponse<QuizAppealRecord>> {
  const db = getDbOrThrow();
  const pageLimit = Math.max(1, Math.min(100, options.limit ?? 20));
  const cursor = options.cursor ?? null;

  try {
    return await withIndexFallback<PaginatedResponse<QuizAppealRecord>>(
      async () => {
        let q: Query<DocumentData> = query(
          collection(db, 'quiz_appeals'),
          where('quizId', '==', options.quizId),
          orderBy('createdAt', 'desc'),
          orderBy(documentId(), 'desc')
        );
        if (cursor) {
          const cursorDoc = await getDoc(doc(db, 'quiz_appeals', cursor));
          if (cursorDoc.exists()) {
            q = query(q, startAfter(cursorDoc));
          }
        }
        const snap = await getDocs(query(q, limit(pageLimit + 1)));
        const hasMore = snap.docs.length > pageLimit;
        const items = snap.docs.slice(0, pageLimit).map((d) => d.data() as QuizAppealRecord);
        return {
          items,
          nextCursor: hasMore && items.length > 0 ? items[items.length - 1].id : null,
          hasMore,
        };
      },
      async () => {
        const snap = await getDocs(
          query(collection(db, 'quiz_appeals'), where('quizId', '==', options.quizId), limit(200))
        );
        const sorted = snap.docs
          .map((d) => d.data() as QuizAppealRecord)
          .sort((a, b) => b.createdAt - a.createdAt || b.id.localeCompare(a.id));
        return paginateArray(sorted, pageLimit, cursor);
      }
    );
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, `quiz_appeals?quizId=${options.quizId}`);
  }
}

export async function listQuizAppeals(
  quizId: string,
  maxLimit = 20
): Promise<QuizAppealRecord[]> {
  const page = await listQuizAppealsPage({ quizId, limit: maxLimit });
  return page.items;
}

export async function listAdminAppealsPage(options?: {
  limit?: number;
  cursor?: string | null;
}): Promise<PaginatedResponse<QuizAppealRecord>> {
  const db = getDbOrThrow();
  const pageLimit = Math.max(1, Math.min(100, options?.limit ?? 20));
  const cursor = options?.cursor ?? null;

  try {
    return await withIndexFallback<PaginatedResponse<QuizAppealRecord>>(
      async () => {
        let q: Query<DocumentData> = query(
          collection(db, 'quiz_appeals'),
          orderBy('createdAt', 'desc'),
          orderBy(documentId(), 'desc')
        );
        if (cursor) {
          const cursorDoc = await getDoc(doc(db, 'quiz_appeals', cursor));
          if (cursorDoc.exists()) {
            q = query(q, startAfter(cursorDoc));
          }
        }
        const snap = await getDocs(query(q, limit(pageLimit + 1)));
        const hasMore = snap.docs.length > pageLimit;
        const items = snap.docs.slice(0, pageLimit).map((d) => d.data() as QuizAppealRecord);
        return {
          items,
          nextCursor: hasMore && items.length > 0 ? items[items.length - 1].id : null,
          hasMore,
        };
      },
      async () => {
        const snap = await getDocs(query(collection(db, 'quiz_appeals'), limit(200)));
        const sorted = snap.docs
          .map((d) => d.data() as QuizAppealRecord)
          .sort((a, b) => b.createdAt - a.createdAt || b.id.localeCompare(a.id));
        return paginateArray(sorted, pageLimit, cursor);
      }
    );
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, 'quiz_appeals');
  }
}

export async function listAdminAppeals(maxLimit = 20): Promise<QuizAppealRecord[]> {
  const page = await listAdminAppealsPage({ limit: maxLimit });
  return page.items;
}

export function exportIntegrityReportCsv(summaries: IntegritySummary[], quizLabel?: string): void {
  const csv = formatIntegrityReportCsv(summaries);
  const stamp = new Date().toISOString().slice(0, 10);
  const slug = quizLabel ? `${quizLabel.toLowerCase().replace(/[^a-z0-9]+/g, '-')}-` : '';
  triggerCsvDownload(csv, `ima-msn-security-report-${slug}${stamp}.csv`);
}
