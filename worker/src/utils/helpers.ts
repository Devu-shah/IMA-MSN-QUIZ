// ============================================================================
// WORKER DOMAIN HELPERS (IDs, RBAC, SHUFFLING, QUIZ/REPORT PERSISTENCE)
// ============================================================================

import type {
  AnswerKeyRecord,
  AuditLogRecord,
  QuestionPublic,
  QuestionWithKey,
  QuizEvent,
  QuizReportRecord,
  QuizSessionRecord,
} from '../../../shared/types';
import type { AuthenticatedActor, FirestoreStore, TransactionWriteOp } from '../types';
import { WorkerHttpError } from './errors';

export function isValidDocId(id: string): boolean {
  return typeof id === 'string' && id.length > 0 && id.length <= 300 && /^[a-zA-Z0-9_-]+$/.test(id);
}

export function assertValidDocId(id: string, label = 'Resource identifier'): void {
  if (!isValidDocId(id)) {
    throw new WorkerHttpError(`${label} contains invalid characters.`, 400);
  }
}

export function genId(prefix: string): string {
  const bytes = new Uint8Array(6);
  crypto.getRandomValues(bytes);
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
  return `${prefix}_${hex}`;
}

const FORBIDDEN_OBJECT_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

export function stripUndefined<T>(value: T): T {
  if (value === null || value === undefined) return value;
  if (Array.isArray(value)) {
    return value.map((item) => stripUndefined(item)) as unknown as T;
  }
  if (typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (v !== undefined && !FORBIDDEN_OBJECT_KEYS.has(k)) {
        Object.defineProperty(out, k, {
          value: stripUndefined(v),
          writable: true,
          enumerable: true,
          configurable: true,
        });
      }
    }
    return out as T;
  }
  return value;
}

export function cryptoShuffle<T>(items: T[]): T[] {
  const copy = [...items];
  for (let i = copy.length - 1; i > 0; i -= 1) {
    const rand = new Uint32Array(1);
    crypto.getRandomValues(rand);
    const j = rand[0] % (i + 1);
    const tmp = copy[i];
    copy[i] = copy[j];
    copy[j] = tmp;
  }
  return copy;
}

export function seededShuffle<T>(items: T[], seedSource: string): T[] {
  const copy = [...items];
  let seed = 2166136261;
  for (let i = 0; i < seedSource.length; i += 1) {
    seed ^= seedSource.charCodeAt(i);
    seed = Math.imul(seed, 16777619);
  }
  for (let i = copy.length - 1; i > 0; i -= 1) {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    const j = seed % (i + 1);
    const tmp = copy[i];
    copy[i] = copy[j];
    copy[j] = tmp;
  }
  return copy;
}

export async function getQuizOrThrow(store: FirestoreStore, quizId: string): Promise<QuizEvent> {
  assertValidDocId(quizId, 'Quiz ID');
  const snap = await store.getDoc<QuizEvent>(`quizzes/${quizId}`);
  if (!snap) {
    throw new WorkerHttpError('Quiz event not found.', 404);
  }
  return snap.data;
}

export function normalizeAdminScope(state: unknown): string {
  return typeof state === 'string' ? state.trim().toLowerCase() : '';
}

export function isGlobalAdmin(actor: AuthenticatedActor): boolean {
  if (actor.role !== 'ADMIN') return false;
  if (actor.isSuperAdmin) return true;
  return normalizeAdminScope(actor.user.adminStateScope) === '';
}

export function canActorAccessState(
  actor: AuthenticatedActor,
  targetState: string | undefined
): boolean {
  if (actor.role !== 'ADMIN') return false;
  if (isGlobalAdmin(actor)) return true;
  const target = normalizeAdminScope(targetState);
  if (!target) return false;
  return normalizeAdminScope(actor.user.adminStateScope) === target;
}

export function assertAdminRole(actor: AuthenticatedActor): void {
  if (actor.role !== 'ADMIN') {
    throw new WorkerHttpError('Administrator privileges are required for this operation.', 403);
  }
}

export function assertGlobalAdmin(actor: AuthenticatedActor): void {
  if (!isGlobalAdmin(actor)) {
    throw new WorkerHttpError(
      'Global Administrator privileges are required for this operation.',
      403
    );
  }
}

export function assertSuperAdmin(actor: AuthenticatedActor): void {
  if (actor.role !== 'ADMIN' || !actor.isSuperAdmin) {
    throw new WorkerHttpError(
      'Super Administrator privileges are required for this operation.',
      403
    );
  }
}

export function assertQuizMasterOrAdminAccess(quiz: QuizEvent, actor: AuthenticatedActor): void {
  if (actor.role === 'ADMIN') return;
  if (
    actor.role === 'QUIZ_MASTER' &&
    Array.isArray(quiz.assignedQuizMasterIds) &&
    quiz.assignedQuizMasterIds.includes(actor.uid)
  ) {
    return;
  }
  throw new WorkerHttpError('You are not assigned as a Quiz Master for this examination.', 403);
}

export async function listQuestionsPublic(
  store: FirestoreStore,
  quizId: string
): Promise<QuestionPublic[]> {
  const docs = await store.queryCollection<QuestionPublic>('questions', [
    { field: 'quizId', op: 'EQUAL', value: quizId },
  ]);
  return docs.map((d) => d.data).sort((a, b) => a.orderIndex - b.orderIndex);
}

export async function listAnswerKeys(
  store: FirestoreStore,
  quizId: string
): Promise<AnswerKeyRecord[]> {
  const docs = await store.queryCollection<AnswerKeyRecord>('answer_keys', [
    { field: 'quizId', op: 'EQUAL', value: quizId },
  ]);
  return docs.map((d) => d.data);
}

export async function combineQuestionsWithKeys(
  store: FirestoreStore,
  quizId: string
): Promise<QuestionWithKey[]> {
  const [questions, keys] = await Promise.all([
    listQuestionsPublic(store, quizId),
    listAnswerKeys(store, quizId),
  ]);
  const keyMap = new Map(keys.map((k) => [k.questionId, k]));
  return questions.map((q) => {
    const k = keyMap.get(q.id);
    return {
      ...q,
      correctOptionIndex: k?.correctOptionIndex ?? 0,
      explanation: k?.explanation ?? '',
    };
  });
}

export function buildAuditLogOp(params: {
  actorId: string;
  actorName: string;
  actorRole: AuditLogRecord['actorRole'];
  action: AuditLogRecord['action'];
  targetType: AuditLogRecord['targetType'];
  targetId: string;
  summary: string;
  metadata?: Record<string, string | number | boolean | null>;
  now: number;
}): TransactionWriteOp {
  const id = genId('audit');
  const record: AuditLogRecord = {
    id,
    actorId: params.actorId,
    actorName: params.actorName,
    actorRole: params.actorRole,
    action: params.action,
    targetType: params.targetType,
    targetId: params.targetId,
    summary: params.summary,
    ...(params.metadata ? { metadata: params.metadata } : {}),
    timestamp: params.now,
  };
  return {
    type: 'set',
    path: `audit_logs/${id}`,
    data: stripUndefined(record) as unknown as Record<string, unknown>,
  };
}

export async function saveQuizReportAndResults(
  store: FirestoreStore,
  report: QuizReportRecord,
  quiz: QuizEvent,
  extraOps: TransactionWriteOp[] = [],
  now = Date.now()
): Promise<void> {
  const sessionDocs = await store.queryCollection<QuizSessionRecord>('quiz_sessions', [
    { field: 'quizId', op: 'EQUAL', value: report.quizId },
  ]);
  const userBySessionId = new Map(sessionDocs.map((s) => [s.data.id, s.data.userId]));

  const ops: TransactionWriteOp[] = [
    {
      type: 'set',
      path: `quiz_reports/${report.quizId}`,
      data: stripUndefined(report) as unknown as Record<string, unknown>,
    },
    {
      type: 'set',
      path: `quizzes/${quiz.id}`,
      data: stripUndefined(quiz) as unknown as Record<string, unknown>,
    },
    ...extraOps,
  ];

  for (const entry of report.leaderboard) {
    const resultDocId = `${report.quizId}_${entry.participantId}`;
    const derivedUserId =
      userBySessionId.get(entry.sessionId) ??
      (entry.sessionId.startsWith(`live_${report.quizId}_`)
        ? entry.sessionId.slice(`live_${report.quizId}_`.length)
        : undefined);
    if (!derivedUserId) continue;

    ops.push({
      type: 'set',
      path: `quiz_results/${resultDocId}`,
      data: stripUndefined({
        id: resultDocId,
        quizId: report.quizId,
        quizTitle: report.quizTitle,
        sessionId: entry.sessionId,
        userId: derivedUserId,
        uid: derivedUserId,
        participantId: entry.participantId,
        participantName: entry.participantName,
        college: entry.college,
        batchYear: entry.batchYear,
        rank: entry.rank,
        totalScore: entry.totalScore,
        maxPossibleScore: entry.maxPossibleScore,
        correctCount: entry.correctCount,
        incorrectCount: entry.incorrectCount,
        unansweredCount: entry.unansweredCount,
        totalResponseTimeMs: entry.totalResponseTimeMs,
        approvalStatus: report.approvalStatus,
        updatedAt: now,
      }) as Record<string, unknown>,
    });
  }

  await store.batchWrite(ops);
}
