// ============================================================================
// FIRESTORE REST API v1 VALUE CODEC & PATH UTILITIES
// Bidirectional typed encoding/decoding matching Firestore Web SDK documents.
// ============================================================================

export type FirestoreValue =
  | { nullValue: null }
  | { booleanValue: boolean }
  | { integerValue: string }
  | { doubleValue: number }
  | { timestampValue: string }
  | { stringValue: string }
  | { arrayValue: { values?: FirestoreValue[] } }
  | { mapValue: { fields?: Record<string, FirestoreValue> } };

export interface FirestoreDocument {
  name?: string;
  fields?: Record<string, FirestoreValue>;
  createTime?: string;
  updateTime?: string;
}

const FORBIDDEN_OBJECT_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

export function isSafeObjectKey(key: string): boolean {
  return typeof key === 'string' && !FORBIDDEN_OBJECT_KEYS.has(key);
}

function setOwnProperty(target: Record<string, unknown>, key: string, value: unknown): void {
  if (!isSafeObjectKey(key)) return;
  Object.defineProperty(target, key, {
    value,
    writable: true,
    enumerable: true,
    configurable: true,
  });
}

export function encodeFirestoreValue(value: unknown): FirestoreValue {
  if (value === null || value === undefined) {
    return { nullValue: null };
  }
  if (typeof value === 'boolean') {
    return { booleanValue: value };
  }
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) {
      return { nullValue: null };
    }
    if (Number.isInteger(value) && Number.isSafeInteger(value)) {
      return { integerValue: String(value) };
    }
    return { doubleValue: value };
  }
  if (typeof value === 'string') {
    return { stringValue: value };
  }
  if (value instanceof Date) {
    return Number.isFinite(value.getTime())
      ? { timestampValue: value.toISOString() }
      : { nullValue: null };
  }
  if (Array.isArray(value)) {
    const values = value
      .filter((item) => item !== undefined)
      .map((item) => encodeFirestoreValue(item));
    return { arrayValue: { values } };
  }
  if (typeof value === 'object') {
    const fields: Record<string, FirestoreValue> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (v !== undefined && isSafeObjectKey(k)) {
        Object.defineProperty(fields, k, {
          value: encodeFirestoreValue(v),
          writable: true,
          enumerable: true,
          configurable: true,
        });
      }
    }
    return { mapValue: { fields } };
  }
  return { stringValue: String(value) };
}

export function decodeFirestoreValue(value: FirestoreValue | undefined): unknown {
  if (!value || typeof value !== 'object') return null;
  if ('nullValue' in value) return null;
  if ('booleanValue' in value) return value.booleanValue;
  if ('integerValue' in value) return Number(value.integerValue);
  if ('doubleValue' in value) return Number(value.doubleValue);
  if ('timestampValue' in value) return Date.parse(value.timestampValue);
  if ('stringValue' in value) return value.stringValue;
  if ('arrayValue' in value) {
    const items = value.arrayValue?.values ?? [];
    return items.map((item) => decodeFirestoreValue(item));
  }
  if ('mapValue' in value) {
    const fields = value.mapValue?.fields ?? {};
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(fields)) {
      setOwnProperty(out, k, decodeFirestoreValue(v));
    }
    return out;
  }
  return null;
}

export function encodeFirestoreFields(
  obj: Record<string, unknown>
): Record<string, FirestoreValue> {
  const fields: Record<string, FirestoreValue> = {};
  for (const [k, v] of Object.entries(obj)) {
    if (v !== undefined && isSafeObjectKey(k)) {
      Object.defineProperty(fields, k, {
        value: encodeFirestoreValue(v),
        writable: true,
        enumerable: true,
        configurable: true,
      });
    }
  }
  return fields;
}

export function decodeFirestoreFields<T = Record<string, unknown>>(
  fields?: Record<string, FirestoreValue>
): T {
  const out: Record<string, unknown> = {};
  if (!fields) return out as T;
  for (const [k, v] of Object.entries(fields)) {
    setOwnProperty(out, k, decodeFirestoreValue(v));
  }
  return out as T;
}

/**
 * Escapes a single Firestore FieldPath segment according to the Firestore REST v1
 * specification. Always escapes backslashes before backticks so a trailing `\`
 * cannot terminate the backtick-quoted identifier early.
 */
export function escapeFirestoreFieldSegment(segment: string): string {
  if (typeof segment !== 'string' || segment.length === 0) {
    throw new Error('Firestore field path segment must be a non-empty string.');
  }
  if (/[\u0000-\u001F\u007F]/.test(segment)) {
    throw new Error('Firestore field path segment must not contain control characters.');
  }
  if (!isSafeObjectKey(segment)) {
    throw new Error(`Disallowed Firestore field path segment: ${segment}`);
  }
  if (/^[a-zA-Z_][a-zA-Z0-9_]*$/.test(segment)) {
    return segment;
  }
  const escaped = segment.replace(/\\/g, '\\\\').replace(/`/g, '\\`');
  return `\`${escaped}\``;
}

export function flattenFieldPaths(
  obj: Record<string, unknown>,
  prefix = ''
): string[] {
  const paths: string[] = [];
  for (const [k, v] of Object.entries(obj)) {
    if (v === undefined) continue;
    const escaped = escapeFirestoreFieldSegment(k);
    const full = prefix ? `${prefix}.${escaped}` : escaped;
    // Top-level and nested updates in patchDoc replace the field value directly
    paths.push(full);
  }
  return paths;
}
