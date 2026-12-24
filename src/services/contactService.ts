// ============================================================================
// CONTACT US / SUPPORT INQUIRIES SERVICE
// Public submissions go exclusively through the Worker API (`POST /api/contact`).
// Admin reads are paginated directly from Cloud Firestore (using composite indexes).
// Admin review & deletion go through the Worker API for audit trail integrity.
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
import type {
  ContactIssueCategory,
  ContactMessageRecord,
  ContactMessageStatus,
  PaginatedResponse,
} from '../../shared/types';
import { handleFirestoreError, OperationType } from '../lib/firebase';
import { workerPost, workerPublicPost } from '../lib/workerClient';
import { getDbOrThrow, paginateArray, withIndexFallback } from './firestoreCore';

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
  return workerPublicPost('/api/contact', {
    name: payload.name,
    email: payload.email,
    category: payload.category,
    subject: payload.subject,
    message: payload.message,
    ...(payload.quizTitle ? { quizTitle: payload.quizTitle } : {}),
    ...(payload.participantId ? { participantId: payload.participantId } : {}),
    ...(payload.website ? { website: payload.website } : {}),
  });
}

export async function listAdminContactMessagesPage(options?: {
  status?: ContactMessageStatus;
  category?: ContactIssueCategory;
  limit?: number;
  cursor?: string | null;
}): Promise<PaginatedResponse<ContactMessageRecord>> {
  const db = getDbOrThrow();
  const pageLimit = Math.max(1, Math.min(100, options?.limit ?? 25));
  const cursor = options?.cursor ?? null;

  try {
    return await withIndexFallback<PaginatedResponse<ContactMessageRecord>>(
      async () => {
        let q: Query<DocumentData> = collection(db, 'contact_messages');
        if (options?.status) {
          q = query(q, where('status', '==', options.status));
        }
        if (options?.category) {
          q = query(q, where('category', '==', options.category));
        }
        q = query(q, orderBy('createdAt', 'desc'), orderBy(documentId(), 'desc'));

        if (options?.status && options?.category) {
          // Avoid extra 3-field composite index: filter category after status-ordered scan
          const baseSnap = await getDocs(
            query(
              collection(db, 'contact_messages'),
              where('status', '==', options.status),
              orderBy('createdAt', 'desc'),
              limit(250)
            )
          );
          const filtered = baseSnap.docs
            .map((d) => d.data() as ContactMessageRecord)
            .filter((item) => item.category === options.category)
            .sort((a, b) => b.createdAt - a.createdAt || b.id.localeCompare(a.id));
          return paginateArray(filtered, pageLimit, cursor);
        }

        if (cursor) {
          const cursorDoc = await getDoc(doc(db, 'contact_messages', cursor));
          if (cursorDoc.exists()) {
            q = query(q, startAfter(cursorDoc));
          }
        }

        const snap = await getDocs(query(q, limit(pageLimit + 1)));
        const hasMore = snap.docs.length > pageLimit;
        const pageDocs = hasMore ? snap.docs.slice(0, pageLimit) : snap.docs;
        const items = pageDocs.map((d) => d.data() as ContactMessageRecord);
        return {
          items,
          nextCursor: hasMore && items.length > 0 ? items[items.length - 1].id : null,
          hasMore,
        };
      },
      async () => {
        const snap = await getDocs(query(collection(db, 'contact_messages'), limit(300)));
        const filtered = snap.docs
          .map((d) => d.data() as ContactMessageRecord)
          .filter((item) => {
            if (options?.status && item.status !== options.status) return false;
            if (options?.category && item.category !== options.category) return false;
            return true;
          })
          .sort((a, b) => b.createdAt - a.createdAt || b.id.localeCompare(a.id));
        return paginateArray(filtered, pageLimit, cursor);
      }
    );
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, 'contact_messages');
  }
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
  return res.message;
}

export async function deleteContactMessage(messageId: string): Promise<void> {
  await workerPost<{ deleted: true; id: string }>(
    `/api/admin/contact/${encodeURIComponent(messageId)}/delete`
  );
}
