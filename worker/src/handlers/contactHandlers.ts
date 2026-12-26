// ============================================================================
// CONTACT US / SUPPORT INQUIRIES HANDLERS (CLOUDFLARE WORKER)
// Public submission endpoint with validation, honeypot spam protection,
// best-effort rate limiting, and optional verified Bearer identity binding.
// Admin-only review & deletion endpoints with audit trail logging.
// ============================================================================

import {
  VALID_CONTACT_CATEGORIES,
  VALID_CONTACT_STATUSES,
  getContactCategoryLabel,
  isValidContactEmail,
} from '../../../shared/contact';
import type {
  ContactIssueCategory,
  ContactMessageRecord,
  ContactMessageStatus,
  PaginatedResponse,
} from '../../../shared/types';
import type { AuthenticatedActor, FirestoreStore, QueryFilter } from '../types';
import { WorkerHttpError } from '../utils/errors';
import {
  assertGlobalAdmin,
  assertValidDocId,
  buildAuditLogOp,
  genId,
  stripUndefined,
} from '../utils/helpers';

const RATE_LIMIT_WINDOW_MS = 10 * 60 * 1000; // 10 minutes
const MAX_SUBMISSIONS_PER_WINDOW = 5;
const MAX_RATE_LIMIT_BUCKETS = 1000;
const submissionBuckets = new Map<string, number[]>();

export function resetContactRateLimitBuckets(): void {
  submissionBuckets.clear();
}

function sanitizeText(raw: unknown, maxLen: number): string {
  if (typeof raw !== 'string') return '';
  return raw.replace(/\r\n/g, '\n').trim().slice(0, maxLen);
}

function checkAndRecordRateLimit(key: string, now: number): void {
  const cutoff = now - RATE_LIMIT_WINDOW_MS;
  const existing = submissionBuckets.get(key) ?? [];
  const recent = existing.filter((ts) => ts > cutoff);
  if (recent.length >= MAX_SUBMISSIONS_PER_WINDOW) {
    throw new WorkerHttpError(
      'Too many inquiries submitted recently. Please wait a few minutes and try again.',
      429
    );
  }
  recent.push(now);
  if (!submissionBuckets.has(key) && submissionBuckets.size >= MAX_RATE_LIMIT_BUCKETS) {
    // Prune oldest bucket to keep Worker memory bounded
    const oldestKey = submissionBuckets.keys().next().value;
    if (oldestKey !== undefined) {
      submissionBuckets.delete(oldestKey);
    }
  }
  submissionBuckets.set(key, recent);
}

export async function handleSubmitContactMessage(params: {
  store: FirestoreStore;
  request: Request;
  actor: AuthenticatedActor | null;
  body: Record<string, unknown>;
  now: number;
  allowLocalForwardedIp?: boolean;
}): Promise<{ id: string; status: ContactMessageStatus; createdAt: number; received: true }> {
  const { store, request, actor, body, now, allowLocalForwardedIp = false } = params;

  // Silent honeypot for automated bots
  const honeypot = typeof body.website === 'string' ? body.website.trim() : '';
  if (honeypot.length > 0) {
    return {
      id: genId('inq'),
      status: 'OPEN',
      createdAt: now,
      received: true,
    };
  }

  const name = sanitizeText(body.name, 120);
  const email = sanitizeText(body.email, 254).toLowerCase();
  const categoryRaw = typeof body.category === 'string' ? body.category.trim() : '';
  const subject = sanitizeText(body.subject, 160);
  const message = sanitizeText(body.message, 3000);
  const quizTitle = sanitizeText(body.quizTitle, 200);
  const participantId = sanitizeText(body.participantId, 64);

  if (name.length < 2) {
    throw new WorkerHttpError('Please enter your full name (at least 2 characters).', 400);
  }
  if (!isValidContactEmail(email)) {
    throw new WorkerHttpError('Please provide a valid email address so we can respond.', 400);
  }
  if (!VALID_CONTACT_CATEGORIES.has(categoryRaw as ContactIssueCategory)) {
    throw new WorkerHttpError('Please select a valid issue category.', 400);
  }
  if (subject.length < 3) {
    throw new WorkerHttpError('Please enter a brief subject (at least 3 characters).', 400);
  }
  if (message.length < 10) {
    throw new WorkerHttpError(
      'Please describe your issue in a bit more detail (at least 10 characters).',
      400
    );
  }

  const clientIp =
    (request.headers.get('CF-Connecting-IP') ?? '').trim().slice(0, 64) ||
    (allowLocalForwardedIp
      ? (request.headers.get('X-Forwarded-For') ?? '').split(',')[0].trim().slice(0, 64)
      : '');

  // Enforce per-email and per-IP rate limits (in-memory per isolate)
  checkAndRecordRateLimit(`email:${email}`, now);
  if (clientIp) {
    checkAndRecordRateLimit(`ip:${clientIp}`, now);
  }

  const id = genId('inq');
  const record: ContactMessageRecord = {
    id,
    name,
    email,
    category: categoryRaw as ContactIssueCategory,
    subject,
    message,
    ...(quizTitle ? { quizTitle } : {}),
    ...(participantId ? { participantId } : {}),
    ...(actor?.uid ? { userId: actor.uid } : {}),
    status: 'OPEN',
    createdAt: now,
    updatedAt: now,
  };

  await store.setDoc(
    `contact_messages/${id}`,
    stripUndefined(record) as unknown as Record<string, unknown>
  );

  return {
    id,
    status: record.status,
    createdAt: record.createdAt,
    received: true,
  };
}

export async function handleListContactMessages(params: {
  store: FirestoreStore;
  actor: AuthenticatedActor;
  url: URL;
}): Promise<PaginatedResponse<ContactMessageRecord>> {
  const { store, actor, url } = params;
  assertGlobalAdmin(actor);

  const statusParam = (url.searchParams.get('status') ?? '').trim();
  const categoryParam = (url.searchParams.get('category') ?? '').trim();
  const cursorParam = (url.searchParams.get('cursor') ?? '').trim();
  const rawLimit = Number(url.searchParams.get('limit') ?? '25');
  const pageLimit = Number.isFinite(rawLimit)
    ? Math.max(1, Math.min(100, Math.round(rawLimit)))
    : 25;

  let statusFilter: ContactMessageStatus | undefined;
  if (statusParam) {
    if (!VALID_CONTACT_STATUSES.has(statusParam as ContactMessageStatus)) {
      throw new WorkerHttpError(
        'Invalid inquiry status filter. Use OPEN, IN_REVIEW, RESOLVED, or ARCHIVED.',
        400
      );
    }
    statusFilter = statusParam as ContactMessageStatus;
  }

  let categoryFilter: ContactIssueCategory | undefined;
  if (categoryParam) {
    if (!VALID_CONTACT_CATEGORIES.has(categoryParam as ContactIssueCategory)) {
      throw new WorkerHttpError('Invalid inquiry category filter.', 400);
    }
    categoryFilter = categoryParam as ContactIssueCategory;
  }

  if (cursorParam) {
    assertValidDocId(cursorParam, 'Cursor ID');
  }

  const filters: QueryFilter[] = [];
  if (statusFilter) {
    filters.push({ field: 'status', op: 'EQUAL', value: statusFilter });
  }
  if (categoryFilter) {
    filters.push({ field: 'category', op: 'EQUAL', value: categoryFilter });
  }

  try {
    let afterOrderValue: number | undefined;
    if (cursorParam) {
      const cursorSnap = await store.getDoc<ContactMessageRecord>(`contact_messages/${cursorParam}`);
      if (cursorSnap && typeof cursorSnap.data.createdAt === 'number') {
        afterOrderValue = cursorSnap.data.createdAt;
      }
    }
    const snaps = await store.queryCollection<ContactMessageRecord>('contact_messages', filters, {
      orderByField: 'createdAt',
      direction: 'DESCENDING',
      limit: pageLimit + 1,
      ...(cursorParam && afterOrderValue !== undefined
        ? { afterDocId: cursorParam, afterOrderValue }
        : cursorParam
          ? { afterDocId: cursorParam }
          : {}),
    });
    const hasMore = snaps.length > pageLimit;
    const pageSnaps = hasMore ? snaps.slice(0, pageLimit) : snaps;
    const items = pageSnaps.map((s) => s.data);
    return {
      items,
      nextCursor: hasMore && items.length > 0 ? items[items.length - 1].id : null,
      hasMore,
    };
  } catch (err) {
    const message = err instanceof Error ? err.message : '';
    const isMissingIndex =
      message.includes('FAILED_PRECONDITION') ||
      message.toLowerCase().includes('requires an index');
    if (!isMissingIndex) {
      throw err;
    }

    const fallbackSnaps = await store.queryCollection<ContactMessageRecord>(
      'contact_messages',
      filters,
      { limit: 300 }
    );
    const sorted = fallbackSnaps
      .map((s) => s.data)
      .filter((item) => {
        if (statusFilter && item.status !== statusFilter) return false;
        if (categoryFilter && item.category !== categoryFilter) return false;
        return true;
      })
      .sort((a, b) => (b.createdAt ?? 0) - (a.createdAt ?? 0) || b.id.localeCompare(a.id));

    let startIndex = 0;
    if (cursorParam) {
      const idx = sorted.findIndex((item) => item.id === cursorParam);
      if (idx !== -1) startIndex = idx + 1;
    }
    const pageItems = sorted.slice(startIndex, startIndex + pageLimit);
    const hasMore = startIndex + pageLimit < sorted.length;
    return {
      items: pageItems,
      nextCursor: hasMore && pageItems.length > 0 ? pageItems[pageItems.length - 1].id : null,
      hasMore,
    };
  }
}

export async function handleReviewContactMessage(params: {
  store: FirestoreStore;
  actor: AuthenticatedActor;
  messageId: string;
  body: Record<string, unknown>;
  now: number;
}): Promise<{ message: ContactMessageRecord }> {
  const { store, actor, messageId, body, now } = params;
  assertGlobalAdmin(actor);
  assertValidDocId(messageId, 'Inquiry ID');

  const statusRaw = typeof body.status === 'string' ? body.status.trim() : '';
  if (!VALID_CONTACT_STATUSES.has(statusRaw as ContactMessageStatus)) {
    throw new WorkerHttpError('Invalid inquiry status. Use OPEN, IN_REVIEW, RESOLVED, or ARCHIVED.', 400);
  }
  const status = statusRaw as ContactMessageStatus;
  const adminNotes = sanitizeText(body.adminNotes, 1500);

  const existingSnap = await store.getDoc<ContactMessageRecord>(`contact_messages/${messageId}`);
  if (!existingSnap) {
    throw new WorkerHttpError('Contact inquiry not found.', 404);
  }

  const updated: ContactMessageRecord = {
    ...existingSnap.data,
    status,
    ...(adminNotes ? { adminNotes } : {}),
    reviewedBy: actor.uid,
    reviewedByName: actor.user.fullName || actor.email || 'Administrator',
    reviewedAt: now,
    updatedAt: now,
  };
  if (!adminNotes) {
    delete updated.adminNotes;
  }

  const auditOp = buildAuditLogOp({
    actorId: actor.uid,
    actorName: actor.user.fullName || actor.email || 'Administrator',
    actorRole: actor.role,
    action: 'CONTACT_MESSAGE_REVIEWED',
    targetType: 'CONTACT',
    targetId: messageId,
    summary: `Updated inquiry "${existingSnap.data.subject}" (${getContactCategoryLabel(existingSnap.data.category)}) to ${status}.`,
    metadata: {
      status,
      category: existingSnap.data.category,
    },
    now,
  });

  await store.batchWrite([
    {
      type: 'set',
      path: `contact_messages/${messageId}`,
      data: stripUndefined(updated) as unknown as Record<string, unknown>,
    },
    auditOp,
  ]);

  return { message: updated };
}

export async function handleDeleteContactMessage(params: {
  store: FirestoreStore;
  actor: AuthenticatedActor;
  messageId: string;
  now: number;
}): Promise<{ deleted: true; id: string }> {
  const { store, actor, messageId, now } = params;
  assertGlobalAdmin(actor);
  assertValidDocId(messageId, 'Inquiry ID');

  const existingSnap = await store.getDoc<ContactMessageRecord>(`contact_messages/${messageId}`);
  if (!existingSnap) {
    throw new WorkerHttpError('Contact inquiry not found.', 404);
  }

  const auditOp = buildAuditLogOp({
    actorId: actor.uid,
    actorName: actor.user.fullName || actor.email || 'Administrator',
    actorRole: actor.role,
    action: 'CONTACT_MESSAGE_DELETED',
    targetType: 'CONTACT',
    targetId: messageId,
    summary: `Deleted contact inquiry "${existingSnap.data.subject}" (${getContactCategoryLabel(existingSnap.data.category)}).`,
    metadata: {
      category: existingSnap.data.category,
    },
    now,
  });

  await store.batchWrite([
    {
      type: 'delete',
      path: `contact_messages/${messageId}`,
    },
    auditOp,
  ]);

  return { deleted: true, id: messageId };
}
