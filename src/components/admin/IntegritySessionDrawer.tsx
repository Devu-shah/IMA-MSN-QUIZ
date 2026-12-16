import React, { useEffect, useState } from 'react';
import { X, ShieldAlert } from 'lucide-react';
import type {
  IntegrityEventRecord,
  IntegritySummary,
  QuizSessionRecord,
} from '../../../shared/types';
import { apiRequest } from '../../lib/api';

interface IntegritySessionDrawerProps {
  sessionId: string;
  onClose: () => void;
}

export function IntegritySessionDrawer({ sessionId, onClose }: IntegritySessionDrawerProps) {
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [data, setData] = useState<{
    session: QuizSessionRecord;
    summary: IntegritySummary;
    events: IntegrityEventRecord[];
  } | null>(null);

  useEffect(() => {
    let active = true;
    setLoading(true);
    apiRequest<{
      session: QuizSessionRecord;
      summary: IntegritySummary;
      events: IntegrityEventRecord[];
    }>(`/api/admin/integrity/session/${sessionId}`)
      .then((res) => {
        if (active) setData(res);
      })
      .catch((err) => {
        if (active) setError(err instanceof Error ? err.message : 'Failed to load session timeline.');
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [sessionId]);

  return (
    <div
      className="fixed inset-0 z-50 flex justify-end bg-slate-900/50"
      role="dialog"
      aria-modal="true"
      aria-label="Integrity event timeline review"
    >
      <div className="flex h-full w-full max-w-2xl flex-col bg-white shadow-xl border-l border-slate-200">
        <div className="flex items-center justify-between border-b border-slate-200 px-6 py-4">
          <div>
            <h2 className="font-display text-base font-bold text-slate-900">
              Examination Integrity Evidence Review
            </h2>
            <p className="text-xs text-slate-500">
              Signals are recorded for human committee review, not automatic proof of misconduct.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close integrity timeline"
            className="inline-flex min-h-[40px] min-w-[40px] items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100"
          >
            <X className="h-5 w-5" aria-hidden="true" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-6 space-y-5">
          {loading && <p className="text-sm text-slate-600">Loading recorded session evidence...</p>}
          {error && <p className="text-sm text-red-700">{error}</p>}

          {data && (
            <>
              <div className="grid grid-cols-2 gap-4 rounded-xl border border-slate-200 bg-slate-50 p-4 text-xs sm:grid-cols-4">
                <div>
                  <p className="text-slate-500">Participant</p>
                  <p className="mt-0.5 font-semibold text-slate-900">{data.summary.participantName}</p>
                  <p className="font-mono text-[11px] text-slate-600">{data.summary.participantId}</p>
                </div>
                <div>
                  <p className="text-slate-500">Risk Category</p>
                  <p className="mt-0.5 font-semibold text-slate-900">{data.summary.riskLevel}</p>
                  <p className="font-mono text-[11px] text-slate-600">
                    Score: {data.summary.riskScore}
                  </p>
                </div>
                <div>
                  <p className="text-slate-500">Interruptive Events</p>
                  <p className="mt-0.5 font-mono font-semibold text-slate-900">
                    {data.summary.totalEvents}
                  </p>
                  <p className="text-[11px] text-slate-600">
                    Correlated bursts: {data.summary.correlatedIncidents}
                  </p>
                </div>
                <div>
                  <p className="text-slate-500">Interruption Duration</p>
                  <p className="mt-0.5 font-mono font-semibold text-slate-900">
                    {(data.summary.totalInterruptionDurationMs / 1000).toFixed(1)}s
                  </p>
                  <p className="text-[11px] text-slate-600">
                    {data.session.deviceInfo.isTabletSuspected ? 'Tablet suspected' : 'Phone/Desktop'}
                  </p>
                </div>
              </div>

              {data.summary.flaggedForHumanReview && (
                <div className="flex items-start gap-2.5 rounded-lg border border-amber-300 bg-amber-50 p-3 text-xs text-amber-950">
                  <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-amber-700" aria-hidden="true" />
                  <span>
                    Flagged for human committee review due to repeated or correlated interruptions.
                    Browser signals alone do not constitute automatic disqualification.
                  </span>
                </div>
              )}

              <div>
                <h3 className="font-display text-sm font-semibold text-slate-900 mb-3">
                  Chronological Event Log ({data.events.length})
                </h3>
                {data.events.length === 0 ? (
                  <p className="text-sm text-slate-500">
                    No integrity interruptions were recorded during this session.
                  </p>
                ) : (
                  <div className="divide-y divide-slate-200 rounded-xl border border-slate-200">
                    {data.events.map((ev) => (
                      <div key={ev.id} className="p-3.5 text-xs flex flex-col gap-1 sm:flex-row sm:items-center sm:justify-between">
                        <div>
                          <span className="font-mono font-semibold text-slate-900">
                            {ev.eventType}
                          </span>
                          <span className="mx-2 text-slate-300">·</span>
                          <span className="text-slate-600">Severity: {ev.severity}</span>
                          {ev.questionId && (
                            <>
                              <span className="mx-2 text-slate-300">·</span>
                              <span className="font-mono text-slate-500">Q: {ev.questionId}</span>
                            </>
                          )}
                          {ev.interruptionDurationMs > 0 && (
                            <>
                              <span className="mx-2 text-slate-300">·</span>
                              <span className="font-mono text-amber-800">
                                Duration: {(ev.interruptionDurationMs / 1000).toFixed(1)}s
                              </span>
                            </>
                          )}
                        </div>
                        <span className="font-mono text-[11px] text-slate-500 tabular-nums">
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
