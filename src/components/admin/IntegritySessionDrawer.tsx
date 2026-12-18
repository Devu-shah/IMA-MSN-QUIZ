import React, { useEffect, useState } from 'react';
import { X, ShieldAlert } from 'lucide-react';
import type {
  IntegrityEventRecord,
  IntegritySummary,
  QuizSessionRecord,
} from '../../../shared/types';
import { useAuth } from '../../context/AuthContext';
import { getIntegritySessionDetail } from '../../services/integrityService';

interface IntegritySessionDrawerProps {
  sessionId: string;
  onClose: () => void;
}

export function IntegritySessionDrawer({ sessionId, onClose }: IntegritySessionDrawerProps) {
  const { user } = useAuth();
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [data, setData] = useState<{
    session: QuizSessionRecord;
    summary: IntegritySummary;
    events: IntegrityEventRecord[];
  } | null>(null);

  useEffect(() => {
    if (!user) return;
    let active = true;
    setLoading(true);
    getIntegritySessionDetail(sessionId, user)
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
  }, [sessionId, user]);

  return (
    <div
      className="fixed inset-0 z-50 flex justify-end bg-[#0C1317]/80 backdrop-blur-sm"
      role="dialog"
      aria-modal="true"
      aria-label="Integrity event timeline review"
    >
      <div className="flex h-full w-full max-w-2xl flex-col bg-[#172329] shadow-2xl border-l border-[#75838A]/35">
        <div className="flex items-center justify-between border-b border-[#75838A]/30 bg-[#0C1317] px-6 py-4">
          <div>
            <h2 className="font-display text-lg font-bold uppercase tracking-wide text-[#E8E8DE]">
              Examination Integrity Evidence Review
            </h2>
            <p className="text-xs text-[#75838A]">
              Signals are recorded for human committee review, not automatic proof of misconduct.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close integrity timeline"
            className="inline-flex min-h-[40px] min-w-[40px] items-center justify-center rounded-sm text-[#75838A] hover:bg-[#172329] hover:text-[#E8E8DE]"
          >
            <X className="h-5 w-5" aria-hidden="true" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-6 space-y-5">
          {loading && <p className="text-sm text-[#75838A]">Loading recorded session evidence...</p>}
          {error && <p className="text-sm text-rose-400">{error}</p>}

          {data && (
            <>
              <div className="grid grid-cols-2 gap-px rounded-sm border border-[#75838A]/30 bg-[#75838A]/25 text-xs sm:grid-cols-4">
                <div className="bg-[#111B20] p-3.5">
                  <p className="font-mono text-[10px] uppercase tracking-wider text-[#75838A]">
                    Participant
                  </p>
                  <p className="mt-1 font-semibold text-[#E8E8DE]">{data.summary.participantName}</p>
                  <p className="font-mono text-[11px] text-[#66D6CB]">{data.summary.participantId}</p>
                </div>
                <div className="bg-[#111B20] p-3.5">
                  <p className="font-mono text-[10px] uppercase tracking-wider text-[#75838A]">
                    Risk Category
                  </p>
                  <p className="mt-1 font-mono font-semibold text-[#E8E8DE]">
                    {data.summary.riskLevel}
                  </p>
                  <p className="font-mono text-[11px] text-[#75838A]">
                    Score: {data.summary.riskScore}
                  </p>
                </div>
                <div className="bg-[#111B20] p-3.5">
                  <p className="font-mono text-[10px] uppercase tracking-wider text-[#75838A]">
                    Interruptive Events
                  </p>
                  <p className="mt-1 font-mono font-semibold text-[#E8E8DE]">
                    {data.summary.totalEvents}
                  </p>
                  <p className="text-[11px] text-[#75838A]">
                    Correlated bursts: {data.summary.correlatedIncidents}
                  </p>
                </div>
                <div className="bg-[#111B20] p-3.5">
                  <p className="font-mono text-[10px] uppercase tracking-wider text-[#75838A]">
                    Interruption Time
                  </p>
                  <p className="mt-1 font-mono font-semibold text-[#E8E8DE]">
                    {(data.summary.totalInterruptionDurationMs / 1000).toFixed(1)}s
                  </p>
                  <p className="text-[11px] text-[#75838A]">
                    {data.session.deviceInfo.isTabletSuspected ? 'Tablet suspected' : 'Phone/Desktop'}
                  </p>
                </div>
              </div>

              {data.summary.flaggedForHumanReview && (
                <div className="flex items-start gap-2.5 rounded-sm border border-amber-400/40 bg-amber-950/30 p-3 text-xs text-amber-200">
                  <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-amber-400" aria-hidden="true" />
                  <span>
                    Flagged for human committee review due to repeated or correlated interruptions.
                    Browser signals alone do not constitute automatic disqualification.
                  </span>
                </div>
              )}

              <div>
                <h3 className="font-display text-base font-bold uppercase tracking-wide text-[#E8E8DE] mb-3">
                  Chronological Event Log ({data.events.length})
                </h3>
                {data.events.length === 0 ? (
                  <p className="text-sm text-[#75838A]">
                    No integrity interruptions were recorded during this session.
                  </p>
                ) : (
                  <div className="divide-y divide-[#75838A]/20 rounded-sm border border-[#75838A]/30 bg-[#111B20]">
                    {data.events.map((ev) => (
                      <div
                        key={ev.id}
                        className="p-3.5 text-xs flex flex-col gap-1 sm:flex-row sm:items-center sm:justify-between"
                      >
                        <div>
                          <span className="font-mono font-semibold text-[#E8E8DE]">
                            {ev.eventType}
                          </span>
                          <span className="mx-2 text-[#75838A]">·</span>
                          <span className="text-[#A6B1B6]">Severity: {ev.severity}</span>
                          {ev.questionId && (
                            <>
                              <span className="mx-2 text-[#75838A]">·</span>
                              <span className="font-mono text-[#66D6CB]">Q: {ev.questionId}</span>
                            </>
                          )}
                          {ev.interruptionDurationMs > 0 && (
                            <>
                              <span className="mx-2 text-[#75838A]">·</span>
                              <span className="font-mono text-amber-300">
                                Duration: {(ev.interruptionDurationMs / 1000).toFixed(1)}s
                              </span>
                            </>
                          )}
                        </div>
                        <span className="font-mono text-[11px] text-[#75838A] tabular-nums">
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
