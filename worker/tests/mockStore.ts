// ============================================================================
// TRANSACTIONAL IN-MEMORY FIRESTORE STORE FOR WORKER SECURITY & INTEGRATION TESTS
// Faithfully models precondition optimistic concurrency (exists / updateTime),
// batchWrite atomicity, and readWrite transactions with 409 retry semantics.
// ============================================================================

import type {
  DocSnapshot,
  FirestoreStore,
  QueryFilter,
  TransactionContext,
  TransactionWriteOp,
  WritePrecondition,
} from '../src/types';
import { WorkerHttpError } from '../src/utils/errors';

interface StoredEntry {
  data: Record<string, unknown>;
  updateTime: string;
}

const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

function assertSafeKey(key: string): void {
  if (!key || FORBIDDEN_KEYS.has(key)) {
    throw new WorkerHttpError(`Disallowed object property key: ${String(key)}`, 400);
  }
}

function setOwnProp(target: Record<string, unknown>, key: string, value: unknown): void {
  assertSafeKey(key);
  Object.defineProperty(target, key, {
    value,
    writable: true,
    enumerable: true,
    configurable: true,
  });
}

function sanitizeClone<T>(input: T): T {
  const cloned = structuredClone(input);
  const strip = (value: unknown): unknown => {
    if (value === null || typeof value !== 'object') return value;
    if (Array.isArray(value)) {
      return value.map((item) => strip(item));
    }
    const clean: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (FORBIDDEN_KEYS.has(k)) continue;
      Object.defineProperty(clean, k, {
        value: strip(v),
        writable: true,
        enumerable: true,
        configurable: true,
      });
    }
    return clean;
  };
  return strip(cloned) as T;
}

function getNestedValue(obj: Record<string, unknown>, fieldPath: string): unknown {
  const parts = fieldPath.split('.');
  let cur: unknown = obj;
  for (const part of parts) {
    if (FORBIDDEN_KEYS.has(part)) return undefined;
    if (cur === null || typeof cur !== 'object') return undefined;
    if (!Object.prototype.hasOwnProperty.call(cur, part)) return undefined;
    cur = (cur as Record<string, unknown>)[part];
  }
  return cur;
}

function setNestedValue(obj: Record<string, unknown>, fieldPath: string, value: unknown): void {
  const parts = fieldPath.split('.');
  for (const part of parts) {
    assertSafeKey(part);
  }
  let cur: Record<string, unknown> = obj;
  for (let i = 0; i < parts.length - 1; i += 1) {
    const key = parts[i];
    const hasOwn = Object.prototype.hasOwnProperty.call(cur, key);
    const existing = hasOwn ? cur[key] : undefined;
    if (!existing || typeof existing !== 'object' || Array.isArray(existing)) {
      const next: Record<string, unknown> = {};
      setOwnProp(cur, key, next);
      cur = next;
    } else {
      cur = existing as Record<string, unknown>;
    }
  }
  setOwnProp(cur, parts[parts.length - 1], sanitizeClone(value));
}

function docIdFromPath(path: string): string {
  const idx = path.lastIndexOf('/');
  return idx >= 0 ? path.slice(idx + 1) : path;
}

export class MockFirestoreStore implements FirestoreStore {
  private readonly docs = new Map<string, StoredEntry>();
  private seq = 0;

  seedDoc(path: string, data: Record<string, unknown>): void {
    this.seq += 1;
    this.docs.set(path, {
      data: structuredClone(data),
      updateTime: `v${this.seq}`,
    });
  }

  rawGet<T = Record<string, unknown>>(path: string): T | null {
    const entry = this.docs.get(path);
    return entry ? (structuredClone(entry.data) as T) : null;
  }

  private assertPrecondition(path: string, precondition?: WritePrecondition): void {
    if (!precondition) return;
    const current = this.docs.get(path);
    if (precondition.exists === false && current) {
      throw new WorkerHttpError(`Document already exists at ${path}.`, 409);
    }
    if (precondition.exists === true && !current) {
      throw new WorkerHttpError(`Document missing at ${path}.`, 409);
    }
    if (
      precondition.updateTime !== undefined &&
      (!current || current.updateTime !== precondition.updateTime)
    ) {
      throw new WorkerHttpError(`Concurrent write conflict on ${path}.`, 409);
    }
  }

  private applyOp(op: TransactionWriteOp): void {
    this.seq += 1;
    const nextVersion = `v${this.seq}`;

    if (op.type === 'delete') {
      this.docs.delete(op.path);
      return;
    }

    if (op.type === 'set') {
      this.docs.set(op.path, {
        data: sanitizeClone(op.data),
        updateTime: nextVersion,
      });
      return;
    }

    // patch
    const current = this.docs.get(op.path);
    const merged = current ? sanitizeClone(current.data) : {};
    for (const [k, v] of Object.entries(op.data)) {
      if (k.includes('.')) {
        setNestedValue(merged, k, v);
      } else {
        setOwnProp(merged, k, sanitizeClone(v));
      }
    }
    this.docs.set(op.path, {
      data: merged,
      updateTime: nextVersion,
    });
  }

  async getDoc<T = Record<string, unknown>>(path: string): Promise<DocSnapshot<T> | null> {
    const entry = this.docs.get(path);
    if (!entry) return null;
    return {
      id: docIdFromPath(path),
      path,
      data: structuredClone(entry.data) as T,
      updateTime: entry.updateTime,
    };
  }

  async setDoc(
    path: string,
    data: Record<string, unknown>,
    precondition?: WritePrecondition
  ): Promise<void> {
    this.assertPrecondition(path, precondition);
    this.applyOp({ type: 'set', path, data, precondition });
  }

  async patchDoc(
    path: string,
    data: Record<string, unknown>,
    precondition?: WritePrecondition
  ): Promise<void> {
    this.assertPrecondition(path, precondition);
    this.applyOp({ type: 'patch', path, data, precondition });
  }

  async deleteDoc(path: string, precondition?: WritePrecondition): Promise<void> {
    this.assertPrecondition(path, precondition);
    this.applyOp({ type: 'delete', path, precondition });
  }

  async queryCollection<T = Record<string, unknown>>(
    collectionId: string,
    filters: QueryFilter[],
    options?: {
      orderByField?: string;
      direction?: 'ASCENDING' | 'DESCENDING';
      limit?: number;
      afterDocId?: string;
    }
  ): Promise<Array<DocSnapshot<T>>> {
    const prefix = `${collectionId}/`;
    const matched: Array<DocSnapshot<T>> = [];

    for (const [path, entry] of this.docs.entries()) {
      if (!path.startsWith(prefix)) continue;
      if (path.slice(prefix.length).includes('/')) continue;

      const passes = filters.every((f) => {
        const val = getNestedValue(entry.data, f.field);
        if (f.op === 'EQUAL') {
          return val === f.value;
        }
        if (f.op === 'IN') {
          return Array.isArray(f.value) && f.value.includes(val);
        }
        if (f.op === 'ARRAY_CONTAINS') {
          return Array.isArray(val) && val.includes(f.value);
        }
        return false;
      });

      if (passes) {
        matched.push({
          id: docIdFromPath(path),
          path,
          data: structuredClone(entry.data) as T,
          updateTime: entry.updateTime,
        });
      }
    }

    if (options?.orderByField === '__name__') {
      const dir = options.direction === 'DESCENDING' ? -1 : 1;
      matched.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0) * dir);
    } else if (options?.orderByField) {
      const field = options.orderByField;
      const dir = options.direction === 'DESCENDING' ? -1 : 1;
      matched.sort((a, b) => {
        const av = getNestedValue(a.data as Record<string, unknown>, field);
        const bv = getNestedValue(b.data as Record<string, unknown>, field);
        if (typeof av === 'number' && typeof bv === 'number') {
          return (av - bv) * dir;
        }
        return String(av ?? '').localeCompare(String(bv ?? '')) * dir;
      });
    }

    let result = matched;
    if (options?.afterDocId) {
      if (options.orderByField === '__name__' && options.direction === 'DESCENDING') {
        result = result.filter((d) => d.id < options.afterDocId!);
      } else {
        result = result.filter((d) => d.id > options.afterDocId!);
      }
    }

    if (typeof options?.limit === 'number' && options.limit > 0) {
      return result.slice(0, options.limit);
    }
    return result;
  }

  async batchWrite(ops: TransactionWriteOp[]): Promise<void> {
    for (const op of ops) {
      this.assertPrecondition(op.path, op.precondition);
    }
    for (const op of ops) {
      this.applyOp(op);
    }
  }

  async runTransaction<R>(fn: (tx: TransactionContext) => Promise<R>): Promise<R> {
    const maxAttempts = 3;
    let lastErr: unknown;

    for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
      const stagedOps: TransactionWriteOp[] = [];
      const ctx: TransactionContext = {
        getDoc: <T = Record<string, unknown>>(path: string) => this.getDoc<T>(path),
        set: (path, data, precondition) => {
          stagedOps.push({ type: 'set', path, data, precondition });
        },
        patch: (path, data, precondition) => {
          stagedOps.push({ type: 'patch', path, data, precondition });
        },
        delete: (path, precondition) => {
          stagedOps.push({ type: 'delete', path, precondition });
        },
      };

      try {
        const result = await fn(ctx);
        await this.batchWrite(stagedOps);
        return result;
      } catch (err) {
        if (err instanceof WorkerHttpError && err.status === 409 && attempt < maxAttempts - 1) {
          lastErr = err;
          continue;
        }
        throw err;
      }
    }

    throw lastErr instanceof Error
      ? lastErr
      : new WorkerHttpError('Concurrent write conflict. Please retry.', 409);
  }
}
