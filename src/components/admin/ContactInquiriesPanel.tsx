import React, { useCallback, useEffect, useState } from 'react';
import { MessageSquare, RefreshCw, Save, Trash2, X } from 'lucide-react';
import { CONTACT_ISSUE_CATEGORIES, getContactCategoryLabel } from '../../../shared/contact';
import type {
  ContactIssueCategory,
  ContactMessageRecord,
  ContactMessageStatus,
} from '../../../shared/types';
import { ApiError } from '../../lib/api';
import {
  deleteContactMessage,
  listAdminContactMessagesPage,
  reviewContactMessage,
} from '../../services/contactService';
import { EmptyState } from '../common/EmptyState';

interface ContactInquiriesPanelProps {
  onFeedback: (type: 'success' | 'error', text: string) => void;
}

const STATUS_BADGE_MAP: Record<ContactMessageStatus, string> = {
  OPEN: 'border-amber-500/40 bg-amber-50 text-amber-800 dark:bg-amber-950/40 dark:text-amber-300',
  IN_REVIEW: 'border-[#0F766E]/40 bg-[#0F766E]/10 text-[#0F766E] dark:border-[#66D6CB]/40 dark:text-[#66D6CB]',
  RESOLVED: 'border-[#3F6212]/40 bg-[#B9D96B]/25 text-[#3F6212] dark:border-[#B9D96B]/40 dark:text-[#B9D96B]',
  ARCHIVED: 'border-[#111B20]/20 bg-[#EAECE4] text-[#5A6870] dark:border-[#75838A]/35 dark:bg-[#0C1317] dark:text-[#93A0A6]',
};

export function ContactInquiriesPanel({ onFeedback }: ContactInquiriesPanelProps) {
  const [items, setItems] = useState<ContactMessageRecord[]>([]);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [hasMore, setHasMore] = useState(false);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);

  const [statusFilter, setStatusFilter] = useState<'ALL' | ContactMessageStatus>('ALL');
  const [categoryFilter, setCategoryFilter] = useState<'ALL' | ContactIssueCategory>('ALL');

  const [selected, setSelected] = useState<ContactMessageRecord | null>(null);
  const [editStatus, setEditStatus] = useState<ContactMessageStatus>('OPEN');
  const [editNotes, setEditNotes] = useState('');
  const [saving, setSaving] = useState(false);

  const loadPage = useCallback(
    async (reset: boolean, cursorOverride?: string | null) => {
      if (reset) setLoading(true);
      else setLoadingMore(true);

      try {
        const res = await listAdminContactMessagesPage({
          limit: 25,
          status: statusFilter !== 'ALL' ? statusFilter : undefined,
          category: categoryFilter !== 'ALL' ? categoryFilter : undefined,
          cursor: reset ? null : (cursorOverride ?? nextCursor),
        });
        setNextCursor(res.nextCursor);
        setHasMore(res.hasMore);
        setItems((prev) => {
          if (reset) return res.items;
          const seen = new Set(prev.map((i) => i.id));
          return [...prev, ...res.items.filter((i) => !seen.has(i.id))];
        });
      } catch (err) {
        onFeedback(
          'error',
          err instanceof Error ? err.message : 'Failed to load contact inquiries.'
        );
      } finally {
        setLoading(false);
        setLoadingMore(false);
      }
    },
    [statusFilter, categoryFilter, nextCursor, onFeedback]
  );

  useEffect(() => {
    void loadPage(true, null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [statusFilter, categoryFilter]);

  const openInquiry = (item: ContactMessageRecord) => {
    setSelected(item);
    setEditStatus(item.status);
    setEditNotes(item.adminNotes ?? '');
  };

  const handleSaveReview = async () => {
    if (!selected) return;
    setSaving(true);
    try {
      const updated = await reviewContactMessage(selected.id, editStatus, editNotes);
      setItems((prev) => prev.map((it) => (it.id === updated.id ? updated : it)));
      setSelected(updated);
      onFeedback('success', `Updated inquiry status to ${updated.status}.`);
    } catch (err) {
      onFeedback(
        'error',
        err instanceof ApiError || err instanceof Error ? err.message : 'Failed to update inquiry.'
      );
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async (item: ContactMessageRecord) => {
    try {
      await deleteContactMessage(item.id);
      setItems((prev) => prev.filter((it) => it.id !== item.id));
      if (selected?.id === item.id) setSelected(null);
      onFeedback('success', 'Inquiry deleted.');
    } catch (err) {
      onFeedback(
        'error',
        err instanceof Error ? err.message : 'Failed to delete inquiry.'
      );
    }
  };

  const selectClass =
    'min-h-[40px] rounded-sm border border-[#111B20]/20 bg-[#F4F5EF] px-3 text-xs font-medium text-[#111B20] focus:border-[#0F766E] focus:outline-none dark:border-[#75838A]/35 dark:bg-[#111B20] dark:text-[#E8E8DE] dark:focus:border-[#66D6CB]';

  return (
    <section className="space-y-5">
      <div className="flex flex-col gap-3 rounded-sm border border-[#111B20]/15 bg-white p-5 sm:flex-row sm:items-center sm:justify-between dark:border-[#75838A]/30 dark:bg-[#172329]">
        <div className="space-y-1">
          <h2 className="type-sub-title text-[#111B20] dark:text-[#E8E8DE]">
            Contact Us Inquiries
          </h2>
          <p className="text-xs text-[#5A6870] dark:text-[#93A0A6]">
            Review issues submitted through the public Contact Us page, update resolution status,
            and keep internal admin notes.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <select
            aria-label="Filter inquiries by status"
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value as 'ALL' | ContactMessageStatus)}
            className={selectClass}
          >
            <option value="ALL">All Statuses</option>
            <option value="OPEN">Open</option>
            <option value="IN_REVIEW">In Review</option>
            <option value="RESOLVED">Resolved</option>
            <option value="ARCHIVED">Archived</option>
          </select>

          <select
            aria-label="Filter inquiries by category"
            value={categoryFilter}
            onChange={(e) => setCategoryFilter(e.target.value as 'ALL' | ContactIssueCategory)}
            className={selectClass}
          >
            <option value="ALL">All Categories</option>
            {CONTACT_ISSUE_CATEGORIES.map((c) => (
              <option key={c.value} value={c.value}>
                {c.label}
              </option>
            ))}
          </select>

          <button
            type="button"
            onClick={() => void loadPage(true, null)}
            disabled={loading}
            className="inline-flex min-h-[40px] items-center gap-1.5 rounded-sm border border-[#111B20]/20 px-3 text-xs font-semibold text-[#111B20] hover:border-[#0F766E] dark:border-[#75838A]/40 dark:text-[#E8E8DE]"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} aria-hidden="true" />
            Refresh
          </button>
        </div>
      </div>

      <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
        <div className={selected ? 'lg:col-span-7 space-y-3' : 'lg:col-span-12 space-y-3'}>
          {loading && items.length === 0 ? (
            <div className="h-44 rounded-sm border border-[#111B20]/10 bg-white skeleton-shimmer dark:border-[#75838A]/20 dark:bg-[#172329]" />
          ) : items.length === 0 ? (
            <EmptyState
              title="No inquiries match this filter"
              description="Messages submitted from the public Contact Us page will appear here for review."
            />
          ) : (
            <>
              <div className="divide-y divide-[#111B20]/10 rounded-sm border border-[#111B20]/15 bg-white dark:divide-[#75838A]/20 dark:border-[#75838A]/30 dark:bg-[#172329]">
                {items.map((item) => {
                  const isActive = selected?.id === item.id;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => openInquiry(item)}
                      className={`flex w-full flex-col gap-2 p-4 text-left transition-colors ${
                        isActive
                          ? 'bg-[#0F766E]/8 dark:bg-[#66D6CB]/10'
                          : 'hover:bg-[#F4F5EF]/80 dark:hover:bg-[#1D2B33]'
                      }`}
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="font-semibold text-sm text-[#111B20] dark:text-[#E8E8DE]">
                          {item.subject}
                        </span>
                        <span
                          className={`rounded-sm border px-2 py-0.5 text-[11px] font-semibold ${STATUS_BADGE_MAP[item.status]}`}
                        >
                          {item.status.replace('_', ' ')}
                        </span>
                      </div>

                      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-[#5A6870] dark:text-[#93A0A6]">
                        <span className="font-medium text-[#0F766E] dark:text-[#66D6CB]">
                          {getContactCategoryLabel(item.category)}
                        </span>
                        <span>· {item.name}</span>
                        <span>· {item.email}</span>
                        <span>· {new Date(item.createdAt).toLocaleString()}</span>
                      </div>

                      <p className="line-clamp-2 text-xs text-[#3E4D54] dark:text-[#A6B1B6]">
                        {item.message}
                      </p>
                    </button>
                  );
                })}
              </div>

              {hasMore && (
                <div className="flex justify-center">
                  <button
                    type="button"
                    disabled={loadingMore}
                    onClick={() => void loadPage(false)}
                    className="inline-flex min-h-[40px] items-center rounded-sm border border-[#111B20]/20 bg-white px-5 text-xs font-semibold text-[#111B20] hover:border-[#0F766E] dark:border-[#75838A]/40 dark:bg-[#172329] dark:text-[#E8E8DE]"
                  >
                    {loadingMore ? 'Loading more...' : 'Load more inquiries'}
                  </button>
                </div>
              )}
            </>
          )}
        </div>

        {selected && (
          <aside className="lg:col-span-5">
            <div className="sticky top-20 rounded-sm border border-[#0F766E]/35 bg-white p-5 shadow-sm space-y-4 dark:border-[#66D6CB]/35 dark:bg-[#0C1317]">
              <div className="flex items-start justify-between gap-2 border-b border-[#111B20]/12 pb-3 dark:border-[#75838A]/25">
                <div className="space-y-0.5 min-w-0">
                  <p className="text-[11px] font-mono text-[#5A6870] dark:text-[#93A0A6]">
                    {selected.id}
                  </p>
                  <h3 className="font-display text-base font-semibold text-[#111B20] dark:text-[#E8E8DE]">
                    {selected.subject}
                  </h3>
                </div>
                <button
                  type="button"
                  onClick={() => setSelected(null)}
                  aria-label="Close inquiry detail"
                  className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-sm text-[#5A6870] hover:text-[#111B20] dark:text-[#93A0A6] dark:hover:text-[#E8E8DE]"
                >
                  <X className="h-4 w-4" aria-hidden="true" />
                </button>
              </div>

              <dl className="grid grid-cols-2 gap-x-3 gap-y-2 text-xs">
                <div>
                  <dt className="text-[#5A6870] dark:text-[#93A0A6]">Sender</dt>
                  <dd className="font-semibold text-[#111B20] dark:text-[#E8E8DE]">
                    {selected.name}
                  </dd>
                </div>
                <div>
                  <dt className="text-[#5A6870] dark:text-[#93A0A6]">Category</dt>
                  <dd className="font-semibold text-[#0F766E] dark:text-[#66D6CB]">
                    {getContactCategoryLabel(selected.category)}
                  </dd>
                </div>
                <div className="col-span-2">
                  <dt className="text-[#5A6870] dark:text-[#93A0A6]">Email</dt>
                  <dd className="font-medium text-[#111B20] dark:text-[#E8E8DE] break-all">
                    {selected.email}
                  </dd>
                </div>
                {selected.participantId && (
                  <div>
                    <dt className="text-[#5A6870] dark:text-[#93A0A6]">Participant ID</dt>
                    <dd className="font-mono text-[#111B20] dark:text-[#E8E8DE]">
                      {selected.participantId}
                    </dd>
                  </div>
                )}
                {selected.quizTitle && (
                  <div>
                    <dt className="text-[#5A6870] dark:text-[#93A0A6]">Related Quiz</dt>
                    <dd className="font-medium text-[#111B20] dark:text-[#E8E8DE]">
                      {selected.quizTitle}
                    </dd>
                  </div>
                )}
              </dl>

              <div className="rounded-sm border border-[#111B20]/12 bg-[#F4F5EF] p-3.5 text-sm leading-relaxed text-[#111B20] whitespace-pre-wrap dark:border-[#75838A]/25 dark:bg-[#172329] dark:text-[#E8E8DE]">
                <div className="mb-1.5 flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wide text-[#5A6870] dark:text-[#93A0A6]">
                  <MessageSquare className="h-3.5 w-3.5" aria-hidden="true" />
                  Message
                </div>
                {selected.message}
              </div>

              <div className="space-y-3 border-t border-[#111B20]/12 pt-3 dark:border-[#75838A]/25">
                <label className="block text-xs font-semibold text-[#111B20] dark:text-[#E8E8DE]">
                  Review Status
                  <select
                    value={editStatus}
                    onChange={(e) => setEditStatus(e.target.value as ContactMessageStatus)}
                    className="mt-1 w-full min-h-[40px] rounded-sm border border-[#111B20]/20 bg-[#F4F5EF] px-3 text-sm text-[#111B20] focus:border-[#0F766E] focus:outline-none dark:border-[#75838A]/35 dark:bg-[#111B20] dark:text-[#E8E8DE]"
                  >
                    <option value="OPEN">Open</option>
                    <option value="IN_REVIEW">In Review</option>
                    <option value="RESOLVED">Resolved</option>
                    <option value="ARCHIVED">Archived</option>
                  </select>
                </label>

                <label className="block text-xs font-semibold text-[#111B20] dark:text-[#E8E8DE]">
                  Admin Notes
                  <textarea
                    rows={3}
                    maxLength={1500}
                    value={editNotes}
                    onChange={(e) => setEditNotes(e.target.value)}
                    placeholder="Record follow-up actions or resolution details..."
                    className="mt-1 w-full rounded-sm border border-[#111B20]/20 bg-[#F4F5EF] px-3 py-2 text-sm text-[#111B20] focus:border-[#0F766E] focus:outline-none dark:border-[#75838A]/35 dark:bg-[#111B20] dark:text-[#E8E8DE]"
                  />
                </label>

                {selected.reviewedByName && selected.reviewedAt && (
                  <p className="text-[11px] text-[#5A6870] dark:text-[#93A0A6]">
                    Last reviewed by {selected.reviewedByName} on{' '}
                    {new Date(selected.reviewedAt).toLocaleString()}
                  </p>
                )}

                <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                  <button
                    type="button"
                    disabled={saving}
                    onClick={() => void handleSaveReview()}
                    className="inline-flex min-h-[40px] items-center gap-1.5 rounded-sm bg-[#B9D96B] px-4 text-xs font-bold text-[#111B20] hover:bg-[#66D6CB] disabled:opacity-60 transition-colors"
                  >
                    <Save className="h-3.5 w-3.5" aria-hidden="true" />
                    {saving ? 'Saving...' : 'Save Review'}
                  </button>

                  <button
                    type="button"
                    onClick={() => void handleDelete(selected)}
                    className="inline-flex min-h-[40px] items-center gap-1.5 rounded-sm border border-rose-500/35 px-3 text-xs font-semibold text-rose-700 hover:bg-rose-50 dark:text-rose-300 dark:hover:bg-rose-950/35"
                  >
                    <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                    Delete
                  </button>
                </div>
              </div>
            </div>
          </aside>
        )}
      </div>
    </section>
  );
}
