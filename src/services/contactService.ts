// ============================================================================
// CONTACT US / SUPPORT INQUIRIES SERVICE
// All public submissions and admin operations (list, review, delete) go
// through the authoritative Cloudflare Worker API so RBAC, pagination, and
// audit logging stay consistent without client-side Firestore permission errors.
// ============================================================================

import type {
  ContactIssueCategory,
  ContactMessageRecord,
  ContactMessageStatus,
  PaginatedResponse,
} from '../../shared/types';
import { cachedFetch, invalidateCache } from '../lib/requestCache';
import { workerGet, workerPost, workerPublicPost } from '../lib/workerClient';

const CONTACT_LIST_CACHE_PREFIX = 'admin:contact_messages:';
const CONTACT_LIST_CACHE_TTL_MS = 30_000;

export interface SubmitContactPayload {
  name: string;
  email: string;
  category: ContactIssueCategory;
  subject: string;
  message: string;
  quizTitle?: string;
  participantId?: string;
  website?: string; // Honeypot
}

export async function submitContactMessage(
  payload: SubmitContactPayload
): Promise<{ id: string; status: ContactMessageStatus; createdAt: number; received: true }> {
  const res = await workerPublicPost<{
    id: string;
    status: ContactMessageStatus;
    createdAt: number;
    received: true;
  }>('/api/contact', {
    name: payload.name,
    email: payload.email,
    category: payload.category,
    subject: payload.subject,
    message: payload.message,
    ...(payload.quizTitle ? { quizTitle: payload.quizTitle } : {}),
    ...(payload.participantId ? { participantId: payload.participantId } : {}),
    ...(payload.website ? { website: payload.website } : {}),
  });
  invalidateCache(CONTACT_LIST_CACHE_PREFIX);
  return res;
}

export async function listAdminContactMessagesPage(options?: {
  status?: ContactMessageStatus;
  category?: ContactIssueCategory;
  limit?: number;
  cursor?: string | null;
  forceRefresh?: boolean;
}): Promise<PaginatedResponse<ContactMessageRecord>> {
  const params = new URLSearchParams();
  const pageLimit = Math.max(1, Math.min(100, options?.limit ?? 25));
  params.set('limit', String(pageLimit));
  if (options?.status) params.set('status', options.status);
  if (options?.category) params.set('category', options.category);
  if (options?.cursor) params.set('cursor', options.cursor);

  const queryString = params.toString();
  return cachedFetch(
    `${CONTACT_LIST_CACHE_PREFIX}${queryString}`,
    CONTACT_LIST_CACHE_TTL_MS,
    () =>
      workerGet<PaginatedResponse<ContactMessageRecord>>(
        `/api/admin/contact?${queryString}`
      ),
    { forceRefresh: options?.forceRefresh }
  );
}

export async function reviewContactMessage(
  messageId: string,
  status: ContactMessageStatus,
  adminNotes: string
): Promise<ContactMessageRecord> {
  const res = await workerPost<{ message: ContactMessageRecord }>(
    `/api/admin/contact/${encodeURIComponent(messageId)}/review`,
    { status, adminNotes }
  );
  invalidateCache(CONTACT_LIST_CACHE_PREFIX);
  return res.message;
}

export async function deleteContactMessage(messageId: string): Promise<void> {
  await workerPost<{ deleted: true; id: string }>(
    `/api/admin/contact/${encodeURIComponent(messageId)}/delete`
  );
  invalidateCache(CONTACT_LIST_CACHE_PREFIX);
}
