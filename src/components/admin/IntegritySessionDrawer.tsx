import React, { useCallback, useEffect, useState } from 'react';
import { ShieldAlert, ShieldCheck, X } from 'lucide-react';
import type {
  IntegrityEventRecord,
  IntegrityReviewStatus,
  IntegritySummary,
  QuizSessionRecord,
} from '../../../shared/types';
import { useAuth } from '../../context/AuthContext';
import { getIntegritySessionDetail, reviewIntegritySession } from '../../services/integrityService';

interface IntegritySessionDrawerProps {
  sessionId: string;
  onClose: () => void;
  onReviewed?: () => Promise<void> | void;
}

export function IntegritySessionDrawer({
  sessionId,
  onClose,
  onReviewed,
}: IntegritySessionDrawerProps) {
  const { user } = useAuth();
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [reviewNotes, setReviewNotes] = useState('');
  const [savingReview, setSavingReview] = useState(false);
  const [reviewFeedback, setReviewFeedback] = useState<string | null>(null);
  const [data, setData] = useState<{
    session: QuizSessionRecord;
    summary: IntegritySummary;
    events: IntegrityEventRecord[];
  } | null>(null);

  const loadDetail = useCallback(async () => {
    if (!user) return;
    setLoading(true);
    setError(null);
    try {
      const res = await getIntegritySessionDetail(sessionId, user);
      setData(res);
      setReviewNotes(res.summary.reviewNotes ?? res.session.reviewNotes ?? '');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load session timeline.');
    } finally {
      setLoading(false);
    }
  }, [sessionId, user]);

  useEffect(() => {
    void loadDetail();
  }, [loadDetail]);

  const handleDecision = async (
    decision: Extract<IntegrityReviewStatus, 'CLEARED' | 'REVIEWED' | 'ESCALATED'>
  ) => {
    if (!user || user.role !== 'ADMIN') return;
    setSavingReview(true);
    setReviewFeedback(null);
    setError(null);
    try {
      const res = await reviewIntegritySession({
        sessionId,
        decision,
        reviewNotes,
      });
      setData((prev) =>
        prev
          ? {
              ...prev,
              session: res.session,
              summary: {
                ...prev.summary,
                reviewStatus: res.reviewStatus,
                reviewedAt: res.reviewedAt,
                reviewedByName: res.reviewedByName,
                reviewNotes: res.reviewNotes,
              },
            }
          : prev
      );
      setReviewFeedback(`Review decision "${res.reviewStatus}" recorded.`);
      if (onReviewed) {
        await onReviewed();
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to submit Administrator review.');
    } finally {
      setSavingReview(false);
    }
  };

  const riskCategoryColor =
    data?.summary.riskCategory === 'HIGH'
      ? 'text-rose-600 dark:text-rose-400'
      : data?.summary.riskCategory === 'MODERATE'
        ? 'text-amber-700 dark:text-amber-300'
        : 'text-[#3F6212] dark:text-[#B9D96B]';

  return (
    <div
      className="fixed inset-0 z-50 flex justify-end bg-[#111B20]/70 dark:bg-[#0C1317]/80 backdrop-blur-sm"
      role="dialog"
      aria-modal="true"
      aria-label="Integrity event timeline review"
    >
      <div className="flex h-full w-full max-w-2xl flex-col bg-white dark:bg-[#172329] shadow-2xl border-l border-[#111B20]/15 dark:border-[#75838A]/35">
        <div className="flex items-center justify-between border-b border-[#111B20]/15 dark:border-[#75838A]/30 bg-[#EAECE4] dark:bg-[#0C1317] px-6 py-4">
          <div>
            <h2 className="font-display text-lg font-bold uppercase tracking-wide text-[#111B20] dark:text-[#E8E8DE]">
              Examination Integrity Evidence Review
            </h2>
            <p className="text-xs text-[#5A6870] dark:text-[#75838A]">
              Signals are recorded for human committee review, not automatic proof of misconduct.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close integrity timeline"
            className="inline-flex min-h-[40px] min-w-[40px] items-center justify-center rounded-sm text-[#5A6870] dark:text-[#75838A] hover:bg-white dark:hover:bg-[#172329] hover:text-[#111B20] dark:hover:text-[#E8E8DE]"
          >
            <X className="h-5 w-5" aria-hidden="true" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-6 space-y-5">
          {loading && (
            <p className="text-sm text-[#5A6870] dark:text-[#75838A]">
              Loading recorded session evidence...
            </p>
          )}
          {error && (
            <div className="rounded-sm border border-rose-500/40 bg-rose-50 dark:bg-rose-950/35 px-3.5 py-2.5 text-xs text-rose-800 dark:text-rose-200">
              {error}
            </div>
          )}

          {data && (
            <>
              <div className="grid grid-cols-2 gap-px rounded-sm border border-[#111B20]/15 dark:border-[#75838A]/30 bg-[#111B20]/15 dark:bg-[#75838A]/25 text-xs sm:grid-cols-4">
                <div className="bg-[#F4F5EF] dark:bg-[#111B20] p-3.5">
                  <p className="font-mono text-[10px] uppercase tracking-wider text-[#5A6870] dark:text-[#75838A]">
                    Participant
                  </p>
                  <p className="mt-1 font-semibold text-[#111B20] dark:text-[#E8E8DE]">
                    {data.summary.participantName}
                  </p>
                  <p className="font-mono text-[11px] text-[#0F766E] dark:text-[#66D6CB]">
                    {data.summary.participantId}
                  </p>
                </div>
                <div className="bg-[#F4F5EF] dark:bg-[#111B20] p-3.5">
                  <p className="font-mono text-[10px] uppercase tracking-wider text-[#5A6870] dark:text-[#75838A]">
                    Risk Classification
                  </p>
                  <p className={`mt-1 font-mono font-bold ${riskCategoryColor}`}>
                    {data.summary.riskCategory} ({data.summary.riskLevel})
                  </p>
                  <p className="font-mono text-[11px] text-[#5A6870] dark:text-[#75838A] tabular-nums">
                    Score: {data.summary.riskScore} · Conflicts: {data.summary.conflictCount ?? 0}
                  </p>
                </div>
                <div className="bg-[#F4F5EF] dark:bg-[#111B20] p-3.5">
                  <p className="font-mono text-[10px] uppercase tracking-wider text-[#5A6870] dark:text-[#75838A]">
                    Recorded Events
                  </p>
                  <p className="mt-1 font-mono font-semibold text-[#111B20] dark:text-[#E8E8DE] tabular-nums">
                    {data.summary.totalEvents}
                  </p>
                  <p className="text-[11px] text-[#5A6870] dark:text-[#75838A] tabular-nums">
                    Correlated bursts: {data.summary.correlatedIncidents}
                  </p>
                </div>
                <div className="bg-[#F4F5EF] dark:bg-[#111B20] p-3.5">
                  <p className="font-mono text-[10px] uppercase tracking-wider text-[#5A6870] dark:text-[#75838A]">
                    Review Status
                  </p>
                  <p className="mt-1 font-mono font-semibold text-[#0F766E] dark:text-[#66D6CB]">
                    {(
                      data.summary.reviewStatus ??
                      (data.summary.flaggedForHumanReview ? 'PENDING_REVIEW' : 'NOT_FLAGGED')
                    ).replace(/_/g, ' ')}
                  </p>
                  <p className="text-[11px] text-[#5A6870] dark:text-[#75838A] tabular-nums">
                    Interruption: {(data.summary.totalInterruptionDurationMs / 1000).toFixed(1)}s
                  </p>
                </div>
              </div>

              {/* Session Timing & Device Strip */}
              <div className="grid grid-cols-1 gap-2 rounded-sm border border-[#111B20]/15 dark:border-[#75838A]/25 bg-[#F4F5EF] dark:bg-[#111B20] px-4 py-3 text-[11px] text-[#3E4D54] dark:text-[#A6B1B6] sm:grid-cols-3">
                <div>
                  <span className="text-[#5A6870] dark:text-[#75838A]">Attempt ID: </span>
                  <span className="font-mono text-[#111B20] dark:text-[#E8E8DE]">
                    {data.session.attemptId ?? data.session.id}
                  </span>
                </div>
                <div>
                  <span className="text-[#5A6870] dark:text-[#75838A]">Started: </span>
                  <span className="font-mono text-[#111B20] dark:text-[#E8E8DE] tabular-nums">
                    {new Date(data.session.startedAt).toLocaleString()}
                  </span>
                </div>
                <div>
                  <span className="text-[#5A6870] dark:text-[#75838A]">Submitted: </span>
                  <span className="font-mono text-[#111B20] dark:text-[#E8E8DE] tabular-nums">
                    {data.session.submittedAt
                      ? `${new Date(data.session.submittedAt).toLocaleTimeString()} (${data.session.status})`
                      : data.session.status}
                  </span>
                </div>
              </div>

              {data.summary.flaggedForHumanReview && (
                <div className="flex items-start gap-2.5 rounded-sm border border-amber-500/40 bg-amber-50 dark:border-amber-400/40 dark:bg-amber-950/30 p-3 text-xs text-amber-900 dark:text-amber-200">
                  <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-amber-700 dark:text-amber-400" aria-hidden="true" />
                  <span>
                    Flagged for human committee review due to repeated or correlated interruptions or
                    concurrent session conflicts. Browser signals alone do not constitute automatic
                    disqualification.
                  </span>
                </div>
              )}

              {/* Administrator Review Decision Form */}
              {user?.role === 'ADMIN' ? (
                <section className="rounded-sm border border-[#0F766E]/35 dark:border-[#66D6CB]/35 bg-[#F4F5EF] dark:bg-[#111B20] p-4 space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <ShieldCheck className="h-4 w-4 text-[#0F766E] dark:text-[#66D6CB]" aria-hidden="true" />
                      <h3 className="font-display text-sm font-bold uppercase tracking-wide text-[#111B20] dark:text-[#E8E8DE]">
                        Administrator Review Decision
                      </h3>
                    </div>
                    {data.summary.reviewedByName && (
                      <span className="font-mono text-[11px] text-[#5A6870] dark:text-[#75838A]">
                        Last reviewed by {data.summary.reviewedByName}{' '}
                        {data.summary.reviewedAt
                          ? `on ${new Date(data.summary.reviewedAt).toLocaleString()}`
                          : ''}
                      </span>
                    )}
                  </div>

                  {reviewFeedback && (
                    <p className="rounded-sm border border-[#3F6212]/40 dark:border-[#B9D96B]/40 bg-white dark:bg-[#172329] px-3 py-2 text-xs font-medium text-[#3F6212] dark:text-[#B9D96B]">
                      {reviewFeedback}
                    </p>
                  )}

                  <div>
                    <label
                      htmlFor="admin-review-notes"
                      className="block font-mono text-[11px] uppercase tracking-wider text-[#5A6870] dark:text-[#A6B1B6]"
                    >
                      Committee Review Notes (Audit Trail)
                    </label>
                    <textarea
                      id="admin-review-notes"
                      rows={2}
                      maxLength={1000}
                      value={reviewNotes}
                      onChange={(e) => setReviewNotes(e.target.value)}
                      placeholder="Document justification for clearing, noting, or escalating this session..."
                      className="mt-1.5 w-full rounded-sm border border-[#111B20]/20 dark:border-[#75838A]/35 bg-white dark:bg-[#0C1317] p-2.5 text-xs text-[#111B20] dark:text-[#E8E8DE] placeholder:text-[#5A6870] dark:placeholder:text-[#75838A] focus:border-[#0F766E] dark:focus:border-[#66D6CB] focus:outline-none"
                    />
                  </div>

                  <div className="flex flex-wrap gap-2">
                    <button
                      type="button"
                      disabled={savingReview}
                      onClick={() => void handleDecision('CLEARED')}
                      className="min-h-[38px] rounded-sm bg-[#B9D96B] px-3.5 text-xs font-bold uppercase tracking-wider text-[#111B20] hover:brightness-105 disabled:opacity-50"
                    >
                      Clear Attempt
                    </button>
                    <button
                      type="button"
                      disabled={savingReview}
                      onClick={() => void handleDecision('REVIEWED')}
                      className="min-h-[38px] rounded-sm border border-[#0F766E]/45 dark:border-[#66D6CB]/50 bg-white dark:bg-[#172329] px-3.5 text-xs font-semibold uppercase tracking-wider text-[#0F766E] dark:text-[#66D6CB] hover:bg-[#0F766E]/10 dark:hover:bg-[#66D6CB]/10 disabled:opacity-50"
                    >
                      Mark Reviewed
                    </button>
                    <button
                      type="button"
                      disabled={savingReview}
                      onClick={() => void handleDecision('ESCALATED')}
                      className="min-h-[38px] rounded-sm border border-rose-500/50 bg-rose-50 dark:bg-rose-950/35 px-3.5 text-xs font-semibold uppercase tracking-wider text-rose-800 dark:text-rose-200 hover:bg-rose-100 dark:hover:bg-rose-950/60 disabled:opacity-50"
                    >
                      Escalate Flag
                    </button>
                  </div>
                </section>
              ) : (
                data.summary.reviewedByName && (
                  <div className="rounded-sm border border-[#111B20]/15 dark:border-[#75838A]/30 bg-[#F4F5EF] dark:bg-[#111B20] p-3 text-xs text-[#3E4D54] dark:text-[#A6B1B6]">
                    <span className="font-mono text-[11px] uppercase text-[#0F766E] dark:text-[#66D6CB]">
                      Admin Review: {data.summary.reviewStatus}
                    </span>{' '}
                    by {data.summary.reviewedByName}
                    {data.summary.reviewNotes ? ` — ${data.summary.reviewNotes}` : ''}
                  </div>
                )
              )}

              <div>
                <h3 className="font-display text-base font-bold uppercase tracking-wide text-[#111B20] dark:text-[#E8E8DE] mb-3">
                  Chronological Event Log ({data.events.length})
                </h3>
                {data.events.length === 0 ? (
                  <p className="text-sm text-[#5A6870] dark:text-[#75838A]">
                    No integrity interruptions were recorded during this session.
                  </p>
                ) : (
                  <div className="divide-y divide-[#111B20]/12 dark:divide-[#75838A]/20 rounded-sm border border-[#111B20]/15 dark:border-[#75838A]/30 bg-[#F4F5EF] dark:bg-[#111B20]">
                    {data.events.map((ev) => (
                      <div
                        key={ev.id}
                        className="p-3.5 text-xs flex flex-col gap-1 sm:flex-row sm:items-center sm:justify-between"
                      >
                        <div>
                          <span className="font-mono font-semibold text-[#111B20] dark:text-[#E8E8DE]">
                            {ev.eventType}
                          </span>
                          <span className="mx-2 text-[#5A6870] dark:text-[#75838A]">·</span>
                          <span className="text-[#3E4D54] dark:text-[#A6B1B6]">Severity: {ev.severity}</span>
                          {ev.questionId && (
                            <>
                              <span className="mx-2 text-[#5A6870] dark:text-[#75838A]">·</span>
                              <span className="font-mono text-[#0F766E] dark:text-[#66D6CB]">
                                Q: {ev.questionId}
                              </span>
                            </>
                          )}
                          {ev.interruptionDurationMs > 0 && (
                            <>
                              <span className="mx-2 text-[#5A6870] dark:text-[#75838A]">·</span>
                              <span className="font-mono text-amber-700 dark:text-amber-300 tabular-nums">
                                Duration: {(ev.interruptionDurationMs / 1000).toFixed(1)}s
                              </span>
                            </>
                          )}
                        </div>
                        <span className="font-mono text-[11px] text-[#5A6870] dark:text-[#75838A] tabular-nums">
                          {new Date(ev.timestamp).toLocaleTimeString()}
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
