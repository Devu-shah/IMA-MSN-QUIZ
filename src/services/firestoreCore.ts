// ============================================================================
// FIRESTORE CORE UTILITIES (FIREBASE SPARK CLIENT SDK)
// Shared batching, sanitization, ID generation, audit logging, and error handling.
// ============================================================================

import {
  collection,
  doc,
  documentId,
  getCountFromServer,
  getDoc,
  getDocs,
  query,
  setDoc,
  where,
  writeBatch,
  type CollectionReference,
  type DocumentData,
  type DocumentReference,
  type Firestore,
  type Query,
  type WriteBatch,
} from 'firebase/firestore';
import type {
  AuditLogRecord,
  PaginatedResponse,
  PublicUser,
  QuizEvent,
  UserRecord,
  UserRole,
} from '../../shared/types';
import { ApiError } from '../lib/api';
import { getPendingFirebaseHandles, handleFirestoreError, OperationType } from '../lib/firebase';

export const SUPER_ADMIN_EMAIL = 'devanshshah768@gmail.com';

export function isSuperAdminEmail(email: string | null | undefined): boolean {
  return (email ?? '').trim().toLowerCase() === SUPER_ADMIN_EMAIL;
}

export function getDbOrThrow(): Firestore {
  const { db, status } = getPendingFirebaseHandles();
  if (!db || !status.isConfigured) {
    throw new ApiError('Cloud Firestore is not configured in this environment.', 503);
  }
  return db;
}

export function genId(prefix: string): string {
  const bytes = new Uint8Array(6);
  if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
    crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < bytes.length; i += 1) {
      bytes[i] = Math.floor(Math.random() * 256);
    }
  }
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
  return `${prefix}_${hex}`;
}

export function genParticipantCode(): string {
  const bytes = new Uint32Array(1);
  if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
    crypto.getRandomValues(bytes);
    const num = 100000 + (bytes[0] % 900000);
    return `IMAMSN-2026-${num}`;
  }
  const num = 100000 + Math.floor(Math.random() * 900000);
  return `IMAMSN-2026-${num}`;
}

/**
 * Recursively strips `undefined` properties because the Firebase Web SDK rejects
 * objects containing explicit `undefined` values. Preserves `null`, primitives, arrays.
 */
export function stripUndefined<T>(value: T): T {
  if (value === null || value === undefined) return value;
  if (Array.isArray(value)) {
    return value.map((item) => stripUndefined(item)) as unknown as T;
  }
  if (typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (v !== undefined) {
        out[k] = stripUndefined(v);
      }
    }
    return out as T;
  }
  return value;
}

export function toPublicUser(user: UserRecord): PublicUser {
  const { passwordHash: _ph, passwordSalt: _ps, ...rest } = user;
  return {
    ...rest,
    isSuperAdmin: Boolean(rest.isSuperAdmin || isSuperAdminEmail(rest.email)),
  };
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

export function isIndexMissingError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const msg = err instanceof Error ? err.message : String(err);
  const code = (err as { code?: unknown }).code;
  return (
    code === 'failed-precondition' ||
    code === 9 ||
    msg.includes('FAILED_PRECONDITION') ||
    msg.includes('requires an index')
  );
}

export async function withIndexFallback<T>(
  indexedFn: () => Promise<T>,
  fallbackFn: () => Promise<T>
): Promise<T> {
  try {
    return await indexedFn();
  } catch (err) {
    if (isIndexMissingError(err)) {
      return await fallbackFn();
    }
    throw err;
  }
}

export async function safeCountQuery(q: Query<DocumentData>): Promise<number> {
  const snap = await getCountFromServer(q);
  return snap.data().count;
}

export async function fetchDocsByIds<T>(
  db: Firestore,
  collectionName: string,
  ids: string[]
): Promise<Map<string, T>> {
  const uniqueIds = Array.from(new Set(ids.filter((id) => typeof id === 'string' && id.trim())));
  const result = new Map<string, T>();
  if (uniqueIds.length === 0) return result;

  const CHUNK_SIZE = 30;
  const chunks: string[][] = [];
  for (let i = 0; i < uniqueIds.length; i += CHUNK_SIZE) {
    chunks.push(uniqueIds.slice(i, i + CHUNK_SIZE));
  }

  const snaps = await Promise.all(
    chunks.map((chunk) =>
      getDocs(query(collection(db, collectionName), where(documentId(), 'in', chunk)))
    )
  );
  for (const snap of snaps) {
    for (const d of snap.docs) {
      result.set(d.id, d.data() as T);
    }
  }
  return result;
}

export async function commitSetsInBatches(
  db: Firestore,
  entries: Array<{ ref: DocumentReference<DocumentData>; data: DocumentData }>,
  options?: { onLastBatch?: (batch: WriteBatch) => void }
): Promise<void> {
  const CHUNK = 400;
  for (let i = 0; i < entries.length; i += CHUNK) {
    const batch = writeBatch(db);
    for (const entry of entries.slice(i, i + CHUNK)) {
      batch.set(entry.ref, stripUndefined(entry.data));
    }
    if (i + CHUNK >= entries.length && options?.onLastBatch) {
      options.onLastBatch(batch);
    }
    await batch.commit();
  }
}

export async function deleteDocsInBatches(
  db: Firestore,
  refs: Array<DocumentReference<DocumentData>>,
  options?: { onLastBatch?: (batch: WriteBatch) => void }
): Promise<void> {
  const CHUNK = 400;
  for (let i = 0; i < refs.length; i += CHUNK) {
    const batch = writeBatch(db);
    for (const ref of refs.slice(i, i + CHUNK)) {
      batch.delete(ref);
    }
    if (i + CHUNK >= refs.length && options?.onLastBatch) {
      options.onLastBatch(batch);
    }
    await batch.commit();
  }
}

export function paginateArray<T extends { id: string }>(
  sorted: T[],
  pageLimit: number,
  cursor?: string | null
): PaginatedResponse<T> {
  let startIdx = 0;
  if (cursor) {
    const idx = sorted.findIndex((item) => item.id === cursor);
    if (idx >= 0) startIdx = idx + 1;
  }
  const items = sorted.slice(startIdx, startIdx + pageLimit);
  const hasMore = startIdx + pageLimit < sorted.length;
  return {
    items,
    nextCursor: hasMore && items.length > 0 ? items[items.length - 1].id : null,
    hasMore,
  };
}

export function buildAuditLogEntry(
  db: Firestore,
  params: {
    actorId: string;
    actorName: string;
    actorRole: UserRole;
    action: AuditLogRecord['action'];
    targetType: AuditLogRecord['targetType'];
    targetId: string;
    summary: string;
    metadata?: Record<string, string | number | boolean | null>;
    timestamp?: number;
  }
): { ref: DocumentReference<DocumentData>; data: DocumentData } {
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
    timestamp: params.timestamp ?? Date.now(),
  };
  return {
    ref: doc(db, 'audit_logs', id),
    data: stripUndefined(record) as unknown as DocumentData,
  };
}

export async function appendAuditLog(params: {
  actorId: string;
  actorName: string;
  actorRole: UserRole;
  action: AuditLogRecord['action'];
  targetType: AuditLogRecord['targetType'];
  targetId: string;
  summary: string;
  metadata?: Record<string, string | number | boolean | null>;
}): Promise<void> {
  const db = getDbOrThrow();
  const entry = buildAuditLogEntry(db, params);
  try {
    await setDoc(entry.ref, entry.data);
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, entry.ref.path);
  }
}

export async function getQuizByIdOrThrow(quizId: string): Promise<QuizEvent> {
  const db = getDbOrThrow();
  try {
    const snap = await getDoc(doc(db, 'quizzes', quizId));
    if (!snap.exists()) {
      throw new ApiError('Quiz event not found.', 404);
    }
    return snap.data() as QuizEvent;
  } catch (err) {
    if (err instanceof ApiError) throw err;
    handleFirestoreError(err, OperationType.GET, `quizzes/${quizId}`);
  }
}

export function assertQuizMasterOrAdminAccess(quiz: QuizEvent, actor: PublicUser): void {
  if (actor.role === 'ADMIN') return;
  if (
    actor.role === 'QUIZ_MASTER' &&
    (quiz.assignedQuizMasterIds.includes(actor.id) ||
      (Boolean(actor.uid) && quiz.assignedQuizMasterIds.includes(actor.uid!)))
  ) {
    return;
  }
  throw new ApiError('You are not assigned as a Quiz Master for this examination.', 403);
}

export function colRef(db: Firestore, name: string): CollectionReference<DocumentData> {
  return collection(db, name);
}
