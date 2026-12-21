import React, { useEffect, useState } from 'react';
import { AlertTriangle, Maximize2, Send, ShieldAlert } from 'lucide-react';
import type { QuizAppealRecord } from '../../../shared/types';
import { useAuth } from '../../context/AuthContext';
import type { ViolationModalData } from '../../hooks/useIntegrityMonitor';
import { getMyQuizAppeal, submitViolationAppeal } from '../../services/integrityService';

interface ViolationModalProps {
  quizId: string;
  sessionId: string;
  violationModal: ViolationModalData | null;
  kickedOut: boolean;
  kickedReason: string | null;
  violationCount: number;
  maxViolations: number;
  fullscreenSupported: boolean;
  fullscreenActive: boolean;
  onRequestFullscreen: () => Promise<boolean>;
  onDismissWarning: () => void;
  onExitQuiz: () => void;
}

export function ViolationModal({
  quizId,
  sessionId,
  violationModal,
  kickedOut,
  kickedReason,
  violationCount,
  maxViolations,
  fullscreenSupported,
  fullscreenActive,
  onRequestFullscreen,
  onDismissWarning,
  onExitQuiz,
}: ViolationModalProps) {
  const { user } = useAuth();
  const [appeal, setAppeal] = useState<QuizAppealRecord | null>(null);
  const [reason, setReason] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [submittedNotice, setSubmittedNotice] = useState(false);

  useEffect(() => {
    if (!kickedOut || !user?.id) return;
    let cancelled = false;
    void getMyQuizAppeal(quizId, user.id)
      .then((existing) => {
        if (!cancelled && existing) {
          setAppeal(existing);
          setReason(existing.reason);
        }
      })
      .catch(() => {
        // Ignore transient lookup failure; user can still submit appeal
      });
    return () => {
      cancelled = true;
    };
  }, [kickedOut, quizId, user?.id]);

  const handleSubmitAppeal = async (ev: React.FormEvent) => {
    ev.preventDefault();
    const trimmed = reason.trim();
    if (trimmed.length < 5) {
      setErrorMsg('Please briefly explain why you should be allowed back in (minimum 5 characters).');
      return;
    }
    setSubmitting(true);
    setErrorMsg(null);
    setSubmittedNotice(false);
    try {
      const res = await submitViolationAppeal({
        quizId,
        sessionId,
        reason: trimmed,
      });
      setAppeal(res.appeal);
      setSubmittedNotice(true);
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : 'Unable to submit your appeal. Please try again.'
      );
    } finally {
      setSubmitting(false);
    }
  };

  if (kickedOut) {
    return (
      <div
        className="fixed inset-0 z-50 flex items-center justify-center bg-[#090F12]/90 backdrop-blur-sm p-4"
        role="dialog"
        aria-modal="true"
        aria-labelledby="kicked-modal-title"
      >
        <div className="w-full max-w-lg rounded-sm border border-rose-500/60 bg-white dark:bg-[#172329] p-6 sm:p-7 space-y-5 shadow-2xl">
          <div className="flex items-start gap-3">
            <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-sm border border-rose-500/40 bg-rose-500/10 text-rose-600 dark:text-rose-400">
              <ShieldAlert className="h-6 w-6" aria-hidden="true" />
            </div>
            <div className="space-y-1">
              <p className="font-mono text-xs font-semibold uppercase tracking-wide text-rose-600 dark:text-rose-400 tabular-nums">
                Violations: {Math.max(violationCount, maxViolations)} / {maxViolations}
              </p>
              <h2
                id="kicked-modal-title"
                className="type-card-title uppercase text-[#111B20] dark:text-[#E8E8DE]"
              >
                Removed From Quiz
              </h2>
            </div>
          </div>

          <p className="type-body text-[#3E4D54] dark:text-[#E8E8DE]/85">
            {kickedReason ||
              `You have been removed from this quiz after reaching ${maxViolations} rule violations.`}
          </p>

          {appeal?.status === 'REJECTED' ? (
            <div className="rounded-sm border border-rose-500/40 bg-rose-50 dark:bg-rose-950/40 p-4 space-y-1.5 text-sm">
              <p className="font-semibold text-rose-700 dark:text-rose-300">
                Appeal rejected
              </p>
              <p className="text-[#3E4D54] dark:text-[#E8E8DE]/80">
                {appeal.resolutionNote ||
                  'The Quiz Master or Administrator did not approve reinstatement for this session.'}
              </p>
            </div>
          ) : (
            <form onSubmit={(ev) => void handleSubmitAppeal(ev)} className="space-y-3">
              <label
                htmlFor="appeal-reason-input"
                className="block text-xs font-semibold text-[#111B20] dark:text-[#E8E8DE]"
              >
                Appeal to Quiz Master &amp; Admin
              </label>
              <textarea
                id="appeal-reason-input"
                rows={3}
                maxLength={600}
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                disabled={submitting}
                placeholder="Briefly explain what happened (for example, accidental notification swipe or system popup)..."
                className="w-full rounded-sm border border-[#111B20]/20 dark:border-[#75838A]/45 bg-[#F4F5EF] dark:bg-[#111B20] px-3 py-2.5 text-sm text-[#111B20] dark:text-[#E8E8DE] focus:border-[#0F766E] dark:focus:border-[#66D6CB] focus:outline-none"
              />
              {errorMsg && (
                <p role="alert" className="text-xs font-medium text-rose-600 dark:text-rose-400">
                  {errorMsg}
                </p>
              )}
              {(submittedNotice || appeal?.status === 'PENDING') && (
                <div
                  role="status"
                  className="rounded-sm border border-[#0F766E]/40 bg-[#0F766E]/10 dark:border-[#66D6CB]/40 dark:bg-[#66D6CB]/10 px-3.5 py-2.5 text-xs font-medium text-[#0F766E] dark:text-[#66D6CB]"
                >
                  Your appeal is pending review by the Quiz Master &amp; Admin. This screen will
                  unlock automatically if approved.
                </div>
              )}
              <div className="flex flex-wrap items-center justify-end gap-3 pt-1">
                <button
                  type="button"
                  onClick={onExitQuiz}
                  className="min-h-[42px] rounded-sm border border-[#111B20]/20 dark:border-[#75838A]/45 bg-[#F4F5EF] dark:bg-[#111B20] px-4 text-xs font-semibold text-[#111B20] dark:text-[#E8E8DE] hover:border-[#111B20]/40"
                >
                  Exit Quiz
                </button>
                <button
                  type="submit"
                  disabled={submitting}
                  className="inline-flex min-h-[42px] items-center gap-2 rounded-sm bg-[#B9D96B] px-5 text-xs font-bold text-[#111B20] hover:brightness-105 disabled:opacity-60"
                >
                  <Send className="h-3.5 w-3.5" aria-hidden="true" />
                  {submitting
                    ? 'Submitting...'
                    : appeal?.status === 'PENDING'
                      ? 'Update Appeal'
                      : 'Appeal to Rejoin'}
                </button>
              </div>
            </form>
          )}

          {appeal?.status === 'REJECTED' && (
            <div className="flex justify-end">
              <button
                type="button"
                onClick={onExitQuiz}
                className="min-h-[42px] rounded-sm border border-[#111B20]/20 dark:border-[#75838A]/45 bg-[#F4F5EF] dark:bg-[#111B20] px-4 text-xs font-semibold text-[#111B20] dark:text-[#E8E8DE]"
              >
                Exit Quiz
              </button>
            </div>
          )}
        </div>
      </div>
    );
  }

  if (!violationModal) {
    return null;
  }

  const remainingBeforeKick = Math.max(
    0,
    violationModal.maxViolations - violationModal.violationCount
  );

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-[#090F12]/75 backdrop-blur-xs p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="violation-modal-title"
    >
      <div className="w-full max-w-md rounded-sm border border-amber-500/60 bg-white dark:bg-[#172329] p-6 space-y-4 shadow-2xl">
        <div className="flex items-start gap-3">
          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-sm border border-amber-500/40 bg-amber-500/10 text-amber-700 dark:text-amber-300">
            <AlertTriangle className="h-5 w-5" aria-hidden="true" />
          </div>
          <div className="space-y-1">
            <p className="font-mono text-xs font-semibold uppercase tracking-wide text-amber-700 dark:text-amber-300 tabular-nums">
              Violation {violationModal.violationCount} of {violationModal.maxViolations}
            </p>
            <h2
              id="violation-modal-title"
              className="type-card-title text-[#111B20] dark:text-[#E8E8DE]"
            >
              {violationModal.title}
            </h2>
          </div>
        </div>

        <p className="type-body text-[#3E4D54] dark:text-[#E8E8DE]/85">
          {violationModal.message}
        </p>

        <p className="rounded-sm border border-amber-500/35 bg-amber-50 dark:bg-amber-950/30 px-3 py-2 text-xs font-medium text-amber-900 dark:text-amber-200 tabular-nums">
          {remainingBeforeKick === 1
            ? 'Final warning: 1 more violation will remove you from this quiz.'
            : `${remainingBeforeKick} violation(s) remaining before automatic removal.`}
        </p>

        <div className="flex flex-wrap items-center justify-end gap-2.5 pt-1">
          {!fullscreenActive && fullscreenSupported && (
            <button
              type="button"
              onClick={() => void onRequestFullscreen()}
              className="inline-flex min-h-[42px] items-center gap-1.5 rounded-sm bg-[#B9D96B] px-4 text-xs font-bold text-[#111B20] hover:brightness-105"
            >
              <Maximize2 className="h-3.5 w-3.5" aria-hidden="true" />
              Return to Fullscreen
            </button>
          )}
          <button
            type="button"
            onClick={onDismissWarning}
            className="min-h-[42px] rounded-sm border border-[#111B20]/20 dark:border-[#75838A]/45 bg-[#F4F5EF] dark:bg-[#111B20] px-4 text-xs font-semibold text-[#111B20] dark:text-[#E8E8DE] hover:border-[#0F766E] dark:hover:border-[#66D6CB]"
          >
            Acknowledge
          </button>
        </div>
      </div>
    </div>
  );
}
