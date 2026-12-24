import React, { useCallback, useEffect, useState } from 'react';
import { CheckCircle2, RefreshCw, ShieldAlert, XCircle } from 'lucide-react';
import type { QuizAppealRecord, QuizEvent, RetainedViolatorRecord } from '../../../shared/types';
import {
  listAdminAppealsPage,
  listQuizAppealsPage,
  resolveViolationAppeal,
} from '../../services/integrityService';

interface AppealsManagementPanelProps {
  quizId?: string;
  quizzes?: QuizEvent[];
  onResolved?: () => void;
}

export function AppealsManagementPanel({
  quizId,
  quizzes = [],
  onResolved,
}: AppealsManagementPanelProps) {
  const [appeals, setAppeals] = useState<QuizAppealRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [hasMore, setHasMore] = useState(false);
  const [busyAppealId, setBusyAppealId] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const loadAppeals = useCallback(
    async (cursor?: string | null) => {
      const isAppend = Boolean(cursor);
      if (isAppend) setLoadingMore(true);
      else setLoading(true);
      setErrorMsg(null);
      try {
        const page = quizId
          ? await listQuizAppealsPage({ quizId, limit: 20, cursor: cursor ?? null })
          : await listAdminAppealsPage({ limit: 20, cursor: cursor ?? null });
        setAppeals((prev) => {
          if (!isAppend) return page.items;
          const seen = new Set(prev.map((a) => a.id));
          return [...prev, ...page.items.filter((a) => !seen.has(a.id))];
        });
        setNextCursor(page.nextCursor);
        setHasMore(page.hasMore);
      } catch (err) {
        setErrorMsg(err instanceof Error ? err.message : 'Could not load participant appeals.');
      } finally {
        if (isAppend) setLoadingMore(false);
        else setLoading(false);
      }
    },
    [quizId]
  );

  useEffect(() => {
    void loadAppeals();
  }, [loadAppeals]);

  const handleDecision = async (appeal: QuizAppealRecord, decision: 'APPROVED' | 'REJECTED') => {
    setBusyAppealId(appeal.id);
    setErrorMsg(null);
    try {
      const res = await resolveViolationAppeal({
        appealId: appeal.id,
        decision,
      });
      setAppeals((prev) => prev.map((a) => (a.id === appeal.id ? res.appeal : a)));
      onResolved?.();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to update appeal decision.');
    } finally {
      setBusyAppealId(null);
    }
  };

  // Aggregate retained violator names across selected quiz (or all loaded quizzes)
  const retainedEntries: Array<RetainedViolatorRecord & { quizTitle: string; key: string }> = [];
  const relevantQuizzes = quizId ? quizzes.filter((q) => q.id === quizId) : quizzes;
  for (const q of relevantQuizzes) {
    for (const v of q.retainedViolators ?? []) {
      retainedEntries.push({
        ...v,
        quizTitle: q.title,
        key: `${q.id}_${v.userId}`,
      });
    }
  }
  retainedEntries.sort((a, b) => b.kickedAt - a.kickedAt);

  const pendingCount = appeals.filter((a) => a.status === 'PENDING').length;

  return (
    <section className="rounded-sm border border-[#111B20]/15 dark:border-[#75838A]/30 bg-white dark:bg-[#172329] overflow-hidden shadow-sm">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#111B20]/12 dark:border-[#75838A]/25 px-5 py-3.5">
        <div className="flex items-center gap-2">
          <ShieldAlert className="h-4 w-4 text-rose-600 dark:text-rose-400" aria-hidden="true" />
          <h3 className="type-sub-title text-[#111B20] dark:text-[#E8E8DE]">
            Reinstatement appeals ({pendingCount} pending)
          </h3>
        </div>
        <button
          type="button"
          onClick={() => void loadAppeals()}
          disabled={loading}
          className="inline-flex min-h-[34px] items-center gap-1.5 rounded-sm border border-[#111B20]/20 dark:border-[#75838A]/45 bg-[#F4F5EF] dark:bg-[#111B20] px-3 text-xs font-semibold text-[#111B20] dark:text-[#E8E8DE] hover:border-[#0F766E] dark:hover:border-[#66D6CB]"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} aria-hidden="true" />
          Refresh
        </button>
      </div>

      {errorMsg && (
        <div
          role="alert"
          className="mx-5 mt-3 rounded-sm border border-rose-500/45 bg-rose-50 dark:bg-rose-950/50 px-3.5 py-2 text-xs text-rose-800 dark:text-rose-200"
        >
          {errorMsg}
        </div>
      )}

      <div className="p-5 space-y-5">
        {loading ? (
          <p className="text-xs text-[#5A6870] dark:text-[#93A0A6]">Loading appeals...</p>
        ) : appeals.length === 0 ? (
          <p className="text-xs text-[#5A6870] dark:text-[#93A0A6]">
            No active appeals right now. Appeals are automatically deleted once a quiz ends while
            violator names stay retained below.
          </p>
        ) : (
          <div className="space-y-3">
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-[#111B20]/12 dark:border-[#75838A]/25 bg-[#EAECE4] dark:bg-[#0C1317] text-[#5A6870] dark:text-[#93A0A6]">
                  <tr>
                    <th className="px-3.5 py-2.5 font-semibold">Participant</th>
                    {!quizId && <th className="px-3.5 py-2.5 font-semibold">Quiz</th>}
                    <th className="px-3.5 py-2.5 font-semibold">Reason</th>
                    <th className="px-3.5 py-2.5 font-semibold">Status</th>
                    <th className="px-3.5 py-2.5 font-semibold text-right">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#111B20]/10 dark:divide-[#75838A]/20">
                  {appeals.map((appeal) => (
                    <tr key={appeal.id} className="hover:bg-[#F4F5EF] dark:hover:bg-[#111B20]/60">
                      <td className="px-3.5 py-3 align-top">
                        <p className="font-semibold text-[#111B20] dark:text-[#E8E8DE]">
                          {appeal.participantName}
                        </p>
                        <p className="font-mono text-[11px] text-[#5A6870] dark:text-[#93A0A6]">
                          {appeal.participantId}
                        </p>
                      </td>
                      {!quizId && (
                        <td className="px-3.5 py-3 align-top text-[#3E4D54] dark:text-[#A6B1B6]">
                          {appeal.quizTitle}
                        </td>
                      )}
                      <td className="px-3.5 py-3 align-top max-w-sm text-[#3E4D54] dark:text-[#E8E8DE]/85">
                        {appeal.reason}
                      </td>
                      <td className="px-3.5 py-3 align-top font-mono font-semibold">
                        <span
                          className={
                            appeal.status === 'APPROVED'
                              ? 'text-[#3F6212] dark:text-[#B9D96B]'
                              : appeal.status === 'REJECTED'
                                ? 'text-rose-600 dark:text-rose-400'
                                : 'text-amber-700 dark:text-amber-300'
                          }
                        >
                          {appeal.status}
                        </span>
                      </td>
                      <td className="px-3.5 py-3 align-top text-right whitespace-nowrap">
                        {appeal.status === 'PENDING' ? (
                          <div className="inline-flex items-center gap-2">
                            <button
                              type="button"
                              disabled={busyAppealId === appeal.id}
                              onClick={() => void handleDecision(appeal, 'APPROVED')}
                              className="inline-flex min-h-[32px] items-center gap-1 rounded-sm bg-[#B9D96B] px-2.5 font-semibold text-[#111B20] hover:brightness-105 disabled:opacity-50"
                            >
                              <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                              Approve
                            </button>
                            <button
                              type="button"
                              disabled={busyAppealId === appeal.id}
                              onClick={() => void handleDecision(appeal, 'REJECTED')}
                              className="inline-flex min-h-[32px] items-center gap-1 rounded-sm border border-rose-500/45 bg-rose-50 dark:bg-rose-950/40 px-2.5 font-semibold text-rose-700 dark:text-rose-300 hover:bg-rose-100 disabled:opacity-50"
                            >
                              <XCircle className="h-3.5 w-3.5" aria-hidden="true" />
                              Reject
                            </button>
                          </div>
                        ) : (
                          <span className="text-[11px] text-[#5A6870] dark:text-[#93A0A6]">
                            By {appeal.resolvedByName || 'Reviewer'}
                          </span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {hasMore && nextCursor && (
              <div className="flex justify-center pt-1">
                <button
                  type="button"
                  disabled={loadingMore}
                  onClick={() => void loadAppeals(nextCursor)}
                  className="inline-flex min-h-[34px] items-center gap-1.5 rounded-sm border border-[#111B20]/20 dark:border-[#75838A]/45 bg-[#F4F5EF] dark:bg-[#111B20] px-4 text-xs font-semibold text-[#111B20] dark:text-[#E8E8DE] hover:border-[#0F766E] dark:hover:border-[#66D6CB] disabled:opacity-50"
                >
                  {loadingMore ? 'Loading more...' : 'Load more appeals'}
                </button>
              </div>
            )}
          </div>
        )}

        {retainedEntries.length > 0 && (
          <div className="space-y-2 border-t border-[#111B20]/12 dark:border-[#75838A]/25 pt-4">
            <h4 className="text-xs font-semibold text-[#111B20] dark:text-[#E8E8DE]">
              Retained violators ({retainedEntries.length})
            </h4>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-[#EAECE4] dark:bg-[#0C1317] text-[#5A6870] dark:text-[#93A0A6]">
                  <tr>
                    <th className="px-3 py-2 font-semibold">Name</th>
                    <th className="px-3 py-2 font-semibold">College</th>
                    {!quizId && <th className="px-3 py-2 font-semibold">Quiz</th>}
                    <th className="px-3 py-2 font-semibold text-right">Violations</th>
                    <th className="px-3 py-2 font-semibold">Outcome</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#111B20]/10 dark:divide-[#75838A]/20">
                  {retainedEntries.map((entry) => (
                    <tr key={entry.key}>
                      <td className="px-3 py-2 font-medium text-[#111B20] dark:text-[#E8E8DE]">
                        {entry.participantName}{' '}
                        <span className="font-mono text-[11px] text-[#5A6870] dark:text-[#93A0A6]">
                          ({entry.participantId})
                        </span>
                      </td>
                      <td className="px-3 py-2 text-[#3E4D54] dark:text-[#A6B1B6]">
                        {entry.college}
                      </td>
                      {!quizId && (
                        <td className="px-3 py-2 text-[#3E4D54] dark:text-[#A6B1B6]">
                          {entry.quizTitle}
                        </td>
                      )}
                      <td className="px-3 py-2 text-right font-mono tabular-nums text-rose-600 dark:text-rose-400">
                        {entry.totalViolations}
                      </td>
                      <td className="px-3 py-2 font-mono text-[11px] text-[#5A6870] dark:text-[#93A0A6]">
                        {entry.lastStatus}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </div>
    </section>
  );
}
