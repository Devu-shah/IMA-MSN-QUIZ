import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Maximize2,
  Shield,
  WifiOff,
} from 'lucide-react';
import type {
  ExaminationConfig,
  IntegrityRiskLevel,
  QuizSessionRecord,
  QuizStatus,
} from '../../../shared/types';
import { apiRequest } from '../../lib/api';
import { useIntegrityMonitor } from '../../hooks/useIntegrityMonitor';

export interface ParticipantExamQuestion {
  id: string;
  stem: string;
  options: string[];
  imageUrl?: string;
  marks: number;
  timerSeconds: number;
  category?: string;
}

export interface ExamStartPayload {
  serverNow: number;
  quiz: {
    id: string;
    title: string;
    status: QuizStatus;
    instructions: string;
    config: ExaminationConfig;
  };
  session: QuizSessionRecord;
  questions: ParticipantExamQuestion[];
  savedDisplaySelections: Record<string, number>;
  integrityRiskLevel: IntegrityRiskLevel;
}

interface ExamRoomProps {
  initialData: ExamStartPayload;
  onExitExam: () => void;
}

function formatClock(ms: number): string {
  const totalSeconds = Math.max(0, Math.ceil(ms / 1000));
  const mins = Math.floor(totalSeconds / 60);
  const secs = totalSeconds % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

export function ExamRoom({ initialData, onExitExam }: ExamRoomProps) {
  const { quiz, session, questions } = initialData;
  const serverOffsetMsRef = useRef<number>(initialData.serverNow - Date.now());

  const [currentIdx, setCurrentIdx] = useState<number>(() =>
    quiz.config.mode === 'SYNCHRONIZED'
      ? Math.min(questions.length - 1, quiz.config.synchronizedCurrentQuestionIndex)
      : Math.min(questions.length - 1, session.currentQuestionIndex)
  );
  const [selections, setSelections] = useState<Record<string, number>>(
    initialData.savedDisplaySelections
  );
  const [savingQuestionId, setSavingQuestionId] = useState<string | null>(null);
  const [pendingAnswers, setPendingAnswers] = useState<Record<string, number>>({});
  const [quizStatus, setQuizStatus] = useState<QuizStatus>(quiz.status);
  const [deadlineAt, setDeadlineAt] = useState<number>(session.deadlineAt);
  const [remainingTotalMs, setRemainingTotalMs] = useState<number>(() =>
    Math.max(0, session.deadlineAt - initialData.serverNow)
  );
  const [questionRemainingMs, setQuestionRemainingMs] = useState<number>(() =>
    (questions[0]?.timerSeconds ?? quiz.config.defaultQuestionTimerSeconds) * 1000
  );
  const [questionStartedLocalMs, setQuestionStartedLocalMs] = useState<number>(() => Date.now());
  const [submitting, setSubmitting] = useState(false);
  const [submittedSummary, setSubmittedSummary] = useState<{
    answeredCount: number;
    totalQuestions: number;
    submittedAt: number;
    autoSubmitted: boolean;
  } | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [confirmSubmitOpen, setConfirmSubmitOpen] = useState(false);

  const submittedRef = useRef(false);
  const currentQuestion = questions[currentIdx];

  // CORE MODULE: Quiz Integrity Monitor
  const integrity = useIntegrityMonitor({
    enabled: !submittedSummary,
    sessionId: session.id,
    quizId: quiz.id,
    currentQuestionId: currentQuestion?.id,
    policy: quiz.config.integrityPolicy,
    initialRiskLevel: initialData.integrityRiskLevel,
  });

  const handleSubmitExam = useCallback(
    async (autoSubmitted: boolean) => {
      if (submittedRef.current) return;
      submittedRef.current = true;
      setSubmitting(true);
      setErrorMsg(null);
      try {
        // Attempt to flush any queued offline responses first
        for (const [qId, optIdx] of Object.entries(pendingAnswers)) {
          try {
            await apiRequest(`/api/exam/${quiz.id}/respond`, {
              method: 'POST',
              body: {
                questionId: qId,
                selectedDisplayOptionIndex: optIdx,
                idempotencyKey: `${session.id}_${qId}_${optIdx}`,
              },
            });
          } catch {
            // Continue final submission even if a queued write fails
          }
        }

        const res = await apiRequest<{
          session: QuizSessionRecord;
          answeredCount: number;
          totalQuestions: number;
        }>(`/api/exam/${quiz.id}/submit`, {
          method: 'POST',
          body: { autoSubmitted },
        });

        setSubmittedSummary({
          answeredCount: res.answeredCount,
          totalQuestions: res.totalQuestions,
          submittedAt: res.session.submittedAt ?? Date.now(),
          autoSubmitted: res.session.autoSubmitted,
        });

        if (document.fullscreenElement && document.exitFullscreen) {
          document.exitFullscreen().catch(() => {});
        }
      } catch (err) {
        submittedRef.current = false;
        setErrorMsg(err instanceof Error ? err.message : 'Submission failed. Please retry.');
      } finally {
        setSubmitting(false);
        setConfirmSubmitOpen(false);
      }
    },
    [pendingAnswers, quiz.id, session.id]
  );

  // Stamp question open time on server when changing question
  useEffect(() => {
    if (!currentQuestion || submittedSummary) return;
    setQuestionStartedLocalMs(Date.now());
    setQuestionRemainingMs(currentQuestion.timerSeconds * 1000);

    apiRequest(`/api/exam/${quiz.id}/open-question`, {
      method: 'POST',
      body: { questionId: currentQuestion.id },
    }).catch(() => {});
  }, [currentQuestion?.id, quiz.id, submittedSummary]);

  // Local smooth countdown ticker derived from server clock offset (zero per-second DB writes!)
  useEffect(() => {
    if (submittedSummary) return;
    const interval = window.setInterval(() => {
      const approxServerNow = Date.now() + serverOffsetMsRef.current;
      const totalLeft = Math.max(0, deadlineAt - approxServerNow);
      setRemainingTotalMs(totalLeft);

      if (currentQuestion) {
        const elapsedQ = Date.now() - questionStartedLocalMs;
        const qLeft = Math.max(0, currentQuestion.timerSeconds * 1000 - elapsedQ);
        setQuestionRemainingMs(qLeft);

        // In Individual mode without revisiting, auto-advance when individual question timer hits 0
        if (
          qLeft === 0 &&
          quiz.config.mode === 'INDIVIDUAL' &&
          !quiz.config.allowRevisiting &&
          currentIdx < questions.length - 1
        ) {
          setCurrentIdx((idx) => Math.min(questions.length - 1, idx + 1));
        }
      }

      if (totalLeft === 0 && quiz.config.autoSubmitOnDeadline && !submittedRef.current) {
        void handleSubmitExam(true);
      }
    }, 500);

    return () => window.clearInterval(interval);
  }, [
    deadlineAt,
    currentQuestion,
    questionStartedLocalMs,
    quiz.config.mode,
    quiz.config.allowRevisiting,
    quiz.config.autoSubmitOnDeadline,
    currentIdx,
    questions.length,
    submittedSummary,
    handleSubmitExam,
  ]);

  // Low-frequency server sync for Synchronized mode / Pause / Force End (every 8s, cost-efficient)
  useEffect(() => {
    if (submittedSummary) return;
    const pollMs = quiz.config.mode === 'SYNCHRONIZED' ? 4000 : 12000;
    const timer = window.setInterval(async () => {
      if (!navigator.onLine) return;
      try {
        const state = await apiRequest<{
          serverNow: number;
          quizStatus: QuizStatus;
          sessionStatus: QuizSessionRecord['status'];
          deadlineAt: number;
          synchronizedCurrentQuestionIndex: number;
        }>(`/api/exam/${quiz.id}/state`);

        serverOffsetMsRef.current = state.serverNow - Date.now();
        setQuizStatus(state.quizStatus);
        setDeadlineAt(state.deadlineAt);

        if (quiz.config.mode === 'SYNCHRONIZED') {
          const syncedIdx = Math.min(
            questions.length - 1,
            Math.max(0, state.synchronizedCurrentQuestionIndex)
          );
          setCurrentIdx(syncedIdx);
        }

        if (state.sessionStatus !== 'IN_PROGRESS' || state.quizStatus === 'COMPLETED') {
          void handleSubmitExam(true);
        }
      } catch {
        // Silent retry on next interval
      }
    }, pollMs);

    return () => window.clearInterval(timer);
  }, [quiz.id, quiz.config.mode, questions.length, submittedSummary, handleSubmitExam]);

  // Flush queued answers on reconnection
  useEffect(() => {
    if (!integrity.isOnline || Object.keys(pendingAnswers).length === 0 || submittedSummary) return;
    const entries = Object.entries(pendingAnswers);
    (async () => {
      for (const [qId, optIdx] of entries) {
        try {
          await apiRequest(`/api/exam/${quiz.id}/respond`, {
            method: 'POST',
            body: {
              questionId: qId,
              selectedDisplayOptionIndex: optIdx,
              idempotencyKey: `${session.id}_${qId}_${optIdx}`,
            },
          });
          setPendingAnswers((prev) => {
            const copy = { ...prev };
            delete copy[qId];
            return copy;
          });
        } catch {
          // Keep in queue
        }
      }
    })();
  }, [integrity.isOnline, pendingAnswers, quiz.id, session.id, submittedSummary]);

  const handleSelectOption = async (displayIdx: number) => {
    if (!currentQuestion || quizStatus === 'PAUSED' || submittedSummary) return;

    setSelections((prev) => ({ ...prev, [currentQuestion.id]: displayIdx }));
    setErrorMsg(null);

    if (!navigator.onLine) {
      setPendingAnswers((prev) => ({ ...prev, [currentQuestion.id]: displayIdx }));
      return;
    }

    setSavingQuestionId(currentQuestion.id);
    try {
      await apiRequest(`/api/exam/${quiz.id}/respond`, {
        method: 'POST',
        body: {
          questionId: currentQuestion.id,
          selectedDisplayOptionIndex: displayIdx,
          idempotencyKey: `${session.id}_${currentQuestion.id}_${displayIdx}`,
        },
      });
    } catch (err) {
      setPendingAnswers((prev) => ({ ...prev, [currentQuestion.id]: displayIdx }));
      setErrorMsg(
        err instanceof Error
          ? `${err.message} Your answer is queued locally and will retry automatically.`
          : 'Network hiccup — answer queued locally for reconnection.'
      );
    } finally {
      setSavingQuestionId(null);
    }
  };

  // POST-SUBMISSION CONFIRMATION SCREEN
  if (submittedSummary) {
    return (
      <div className="min-h-screen bg-slate-50 flex items-center justify-center p-4">
        <div className="w-full max-w-lg rounded-xl border border-slate-200 bg-white p-6 sm:p-8 space-y-5 text-center">
          <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-emerald-50 text-emerald-700">
            <CheckCircle2 className="h-6 w-6" aria-hidden="true" />
          </div>
          <div className="space-y-1.5">
            <h1 className="font-display text-2xl font-bold text-slate-900">
              Examination Submitted
            </h1>
            <p className="text-sm text-slate-600">
              {submittedSummary.autoSubmitted
                ? 'Time reached zero and your examination responses were automatically submitted and locked on the server.'
                : 'Your responses have been securely recorded and locked on the server.'}
            </p>
          </div>

          <div className="grid grid-cols-2 gap-3 rounded-lg border border-slate-200 bg-slate-50 p-4 text-left text-xs">
            <div>
              <span className="text-slate-500 block">Participant ID</span>
              <span className="font-mono font-semibold text-slate-900">{session.participantId}</span>
            </div>
            <div>
              <span className="text-slate-500 block">Questions Answered</span>
              <span className="font-mono font-semibold text-slate-900 tabular-nums">
                {submittedSummary.answeredCount} / {submittedSummary.totalQuestions}
              </span>
            </div>
            <div className="col-span-2">
              <span className="text-slate-500 block">Server Submission Timestamp</span>
              <span className="font-mono text-slate-800 tabular-nums">
                {new Date(submittedSummary.submittedAt).toLocaleString()}
              </span>
            </div>
          </div>

          <p className="text-xs leading-relaxed text-slate-600">
            Scores and answer explanations are not disclosed during or immediately after submission.
            Final results will appear in your Participant Portal once verified and approved by the
            IMA MSN National Council 2026 Administrator.
          </p>

          <button
            type="button"
            onClick={onExitExam}
            className="w-full min-h-[48px] rounded-xl bg-teal-900 px-5 text-sm font-semibold text-white hover:bg-teal-800"
          >
            Return to Participant Portal
          </button>
        </div>
      </div>
    );
  }

  const answeredCount = Object.keys(selections).length;
  const riskColorClass =
    integrity.riskLevel === 'CRITICAL'
      ? 'text-red-700 font-bold'
      : integrity.riskLevel === 'SUSPICIOUS'
        ? 'text-amber-800 font-semibold'
        : integrity.riskLevel === 'WARNING'
          ? 'text-amber-700 font-semibold'
          : 'text-emerald-800 font-semibold';

  return (
    <div className="relative min-h-screen bg-slate-50 flex flex-col exam-no-select">
      {/* Dynamic Subtle Anti-Leak Watermark (never blocks clicks; discourages unauthorized sharing) */}
      {quiz.config.integrityPolicy.enableDynamicWatermark && (
        <div
          aria-hidden="true"
          className="pointer-events-none fixed inset-0 z-10 overflow-hidden opacity-[0.045] select-none flex flex-wrap items-center justify-around gap-12 p-8"
        >
          {Array.from({ length: 12 }).map((_, i) => (
            <span
              key={i}
              className="-rotate-24 font-mono text-xs font-semibold tracking-wider text-slate-900 whitespace-nowrap"
            >
              {session.participantId} · {quiz.id}
            </span>
          ))}
        </div>
      )}

      {/* Distraction-Free Top Exam Bar & Unobtrusive Security Status Indicator */}
      <header className="sticky top-0 z-30 border-b border-slate-200 bg-white">
        <div className="mx-auto flex max-w-3xl items-center justify-between gap-3 px-4 py-2.5">
          <div className="min-w-0">
            <p className="truncate font-display text-sm font-bold text-slate-900">{quiz.title}</p>
            <p className="font-mono text-[11px] text-slate-500 truncate">
              {session.participantId} · Q{currentIdx + 1}/{questions.length}
            </p>
          </div>

          <div className="flex items-center gap-3 shrink-0">
            <div className="text-right">
              <p className="text-[10px] text-slate-500">Time Left</p>
              <p
                className={`font-mono text-base font-bold tabular-nums ${
                  remainingTotalMs < 60_000 ? 'text-red-700' : 'text-slate-900'
                }`}
              >
                {formatClock(remainingTotalMs)}
              </p>
            </div>
            <button
              type="button"
              onClick={() => setConfirmSubmitOpen(true)}
              className="min-h-[40px] rounded-lg bg-teal-900 px-3.5 text-xs font-semibold text-white hover:bg-teal-800 whitespace-nowrap"
            >
              Submit Exam
            </button>
          </div>
        </div>

        {/* Persistent, Unobtrusive Security Status Indicator */}
        <div
          aria-live="polite"
          className="border-t border-slate-200 bg-slate-50 px-4 py-1.5 text-[11px] text-slate-700"
        >
          <div className="mx-auto flex max-w-3xl flex-wrap items-center justify-between gap-x-3 gap-y-1">
            <div className="flex flex-wrap items-center gap-x-2.5 gap-y-0.5">
              <span className="inline-flex items-center gap-1 font-medium whitespace-nowrap">
                <Shield className="h-3 w-3 text-teal-900" aria-hidden="true" />
                Fullscreen:{' '}
                <strong className={integrity.fullscreenActive ? 'text-emerald-800' : 'text-amber-800'}>
                  {integrity.fullscreenActive ? 'Active' : 'Exited'}
                </strong>
              </span>
              <span aria-hidden="true" className="text-slate-400">
                ·
              </span>
              <span className="whitespace-nowrap">
                Focus:{' '}
                <strong className={integrity.windowFocused ? 'text-emerald-800' : 'text-amber-800'}>
                  {integrity.windowFocused ? 'Active' : 'Lost'}
                </strong>
              </span>
              <span aria-hidden="true" className="text-slate-400">
                ·
              </span>
              <span className="whitespace-nowrap">
                Tab:{' '}
                <strong className={integrity.tabVisible ? 'text-emerald-800' : 'text-amber-800'}>
                  {integrity.tabVisible ? 'Visible' : 'Hidden'}
                </strong>
              </span>
              <span aria-hidden="true" className="text-slate-400">
                ·
              </span>
              <span className="whitespace-nowrap">
                Integrity: <span className={riskColorClass}>{integrity.riskLevel}</span>
              </span>
            </div>

            {!integrity.fullscreenActive && integrity.fullscreenSupported && (
              <button
                type="button"
                onClick={() => void integrity.requestFullscreen()}
                className="inline-flex items-center gap-1 font-semibold text-teal-900 underline hover:no-underline whitespace-nowrap"
              >
                <Maximize2 className="h-3 w-3" aria-hidden="true" />
                Re-enter Fullscreen
              </button>
            )}
          </div>
        </div>
      </header>

      {/* Main Question Area */}
      <main className="relative z-20 mx-auto w-full max-w-3xl flex-1 px-4 py-5 pb-28 space-y-4">
        {/* Offline / Reconnection Banner */}
        {!integrity.isOnline && (
          <div
            role="alert"
            className="flex items-center gap-2.5 rounded-lg border border-amber-300 bg-amber-50 px-4 py-3 text-xs font-medium text-amber-950"
          >
            <WifiOff className="h-4 w-4 shrink-0 text-amber-700" aria-hidden="true" />
            <span>
              Connection temporarily lost. Selections are queued locally and will sync automatically
              when reconnected.
            </span>
          </div>
        )}

        {/* Integrity Warning Alert */}
        {integrity.activeWarning && (
          <div
            role="alert"
            className="flex flex-col gap-2 rounded-lg border border-amber-300 bg-amber-50 px-4 py-3 text-xs text-amber-950 sm:flex-row sm:items-center sm:justify-between"
          >
            <div className="flex items-start gap-2">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-700" aria-hidden="true" />
              <span>{integrity.activeWarning}</span>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              {!integrity.fullscreenActive && integrity.fullscreenSupported && (
                <button
                  type="button"
                  onClick={() => void integrity.requestFullscreen()}
                  className="min-h-[34px] rounded-md bg-amber-800 px-3 text-xs font-semibold text-white"
                >
                  Return to Fullscreen
                </button>
              )}
              <button
                type="button"
                onClick={integrity.dismissWarning}
                className="min-h-[34px] px-2 text-xs font-semibold text-amber-900 underline"
              >
                Dismiss
              </button>
            </div>
          </div>
        )}

        {quizStatus === 'PAUSED' && (
          <div
            role="status"
            className="rounded-lg border border-slate-300 bg-slate-100 px-4 py-4 text-center text-sm font-semibold text-slate-800"
          >
            Examination is temporarily paused by the Quiz Master. Your remaining time is preserved.
          </div>
        )}

        {errorMsg && (
          <div
            role="alert"
            className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-xs font-medium text-red-800"
          >
            {errorMsg}
          </div>
        )}

        {/* Active Question Card */}
        {currentQuestion && (
          <section className="rounded-xl border border-slate-200 bg-white p-5 sm:p-6 space-y-5">
            <div className="flex items-center justify-between gap-2 border-b border-slate-100 pb-3 text-xs text-slate-500">
              <span className="font-mono font-semibold text-slate-800 tabular-nums">
                Question {currentIdx + 1} of {questions.length}
              </span>
              <div className="flex items-center gap-3 font-mono tabular-nums">
                <span>+{currentQuestion.marks} marks</span>
                <span>Q Timer: {formatClock(questionRemainingMs)}</span>
              </div>
            </div>

            <h2 className="font-display text-base font-semibold leading-relaxed text-slate-900 sm:text-lg">
              {currentQuestion.stem}
            </h2>

            {currentQuestion.imageUrl && (
              <div className="overflow-hidden rounded-lg border border-slate-200 bg-slate-50 p-2">
                <img
                  src={currentQuestion.imageUrl}
                  alt="Examination clinical figure"
                  referrerPolicy="no-referrer"
                  className="mx-auto max-h-64 object-contain"
                />
              </div>
            )}

            {/* Large Mobile-Friendly Answer Buttons (>= 56px touch height) */}
            <div className="space-y-3" role="radiogroup" aria-label="Answer options">
              {currentQuestion.options.map((optionText, idx) => {
                const isSelected = selections[currentQuestion.id] === idx;
                return (
                  <button
                    key={idx}
                    type="button"
                    role="radio"
                    aria-checked={isSelected}
                    disabled={quizStatus === 'PAUSED'}
                    onClick={() => void handleSelectOption(idx)}
                    className={`flex w-full min-h-[56px] items-center gap-3.5 rounded-xl border px-4 py-3.5 text-left text-sm sm:text-base transition-colors focus-visible:outline-2 focus-visible:outline-teal-800 ${
                      isSelected
                        ? 'border-teal-800 bg-teal-50 text-teal-950 font-semibold'
                        : 'border-slate-300 bg-white text-slate-800 hover:bg-slate-50 active:bg-slate-100'
                    }`}
                  >
                    <span
                      className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-md font-mono text-xs font-bold ${
                        isSelected
                          ? 'bg-teal-900 text-white'
                          : 'border border-slate-300 bg-slate-50 text-slate-600'
                      }`}
                    >
                      {String.fromCharCode(65 + idx)}
                    </span>
                    <span className="flex-1 leading-snug">{optionText}</span>
                  </button>
                );
              })}
            </div>

            <div className="flex items-center justify-between pt-2 text-xs text-slate-500">
              <span>
                {savingQuestionId === currentQuestion.id
                  ? 'Saving selection...'
                  : selections[currentQuestion.id] !== undefined
                    ? 'Response saved on server'
                    : 'Select an option above'}
              </span>
              <span className="font-mono tabular-nums">
                Answered: {answeredCount}/{questions.length}
              </span>
            </div>
          </section>
        )}

        {/* Question Palette (only when revisiting is allowed in Individual mode) */}
        {quiz.config.mode === 'INDIVIDUAL' && quiz.config.allowRevisiting && (
          <section
            aria-label="Question navigator"
            className="rounded-xl border border-slate-200 bg-white p-4 space-y-2.5"
          >
            <p className="text-xs font-semibold text-slate-700">Question Navigator</p>
            <div className="flex flex-wrap gap-2">
              {questions.map((q, idx) => {
                const answered = selections[q.id] !== undefined;
                const active = idx === currentIdx;
                return (
                  <button
                    key={q.id}
                    type="button"
                    onClick={() => setCurrentIdx(idx)}
                    aria-label={`Go to question ${idx + 1}${answered ? ' (answered)' : ''}`}
                    className={`min-h-[40px] min-w-[40px] rounded-lg font-mono text-xs font-semibold tabular-nums transition-colors ${
                      active
                        ? 'bg-teal-900 text-white'
                        : answered
                          ? 'border border-teal-700 bg-teal-50 text-teal-900'
                          : 'border border-slate-300 bg-white text-slate-700 hover:bg-slate-50'
                    }`}
                  >
                    {idx + 1}
                  </button>
                );
              })}
            </div>
          </section>
        )}
      </main>

      {/* Mobile Thumb-Zone Sticky Navigation Bar */}
      <footer className="fixed bottom-0 left-0 right-0 z-30 border-t border-slate-200 bg-white/95 backdrop-blur-sm px-4 py-3">
        <div className="mx-auto flex max-w-3xl items-center justify-between gap-3">
          {quiz.config.mode === 'SYNCHRONIZED' ? (
            <p className="text-xs font-medium text-slate-600">
              Synchronized live mode — question progression is controlled by the Quiz Master.
            </p>
          ) : (
            <>
              <button
                type="button"
                disabled={!quiz.config.allowRevisiting || currentIdx === 0}
                onClick={() => setCurrentIdx((i) => Math.max(0, i - 1))}
                className="min-h-[48px] flex-1 max-w-[160px] rounded-xl border border-slate-300 bg-white px-4 text-sm font-semibold text-slate-800 hover:bg-slate-50 disabled:opacity-40"
              >
                Previous
              </button>

              {currentIdx < questions.length - 1 ? (
                <button
                  type="button"
                  onClick={() => setCurrentIdx((i) => Math.min(questions.length - 1, i + 1))}
                  className="min-h-[48px] flex-1 max-w-[200px] rounded-xl bg-teal-900 px-5 text-sm font-semibold text-white hover:bg-teal-800"
                >
                  Next Question
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => setConfirmSubmitOpen(true)}
                  className="min-h-[48px] flex-1 max-w-[200px] rounded-xl bg-teal-900 px-5 text-sm font-semibold text-white hover:bg-teal-800"
                >
                  Review &amp; Submit
                </button>
              )}
            </>
          )}
        </div>
      </footer>

      {/* Final Submission Confirmation Modal */}
      {confirmSubmitOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="confirm-submit-title"
        >
          <div className="w-full max-w-md rounded-xl border border-slate-200 bg-white p-6 space-y-4 shadow-xl">
            <h2 id="confirm-submit-title" className="font-display text-lg font-bold text-slate-900">
              Submit Examination?
            </h2>
            <p className="text-sm text-slate-600">
              You have answered{' '}
              <strong className="font-mono text-slate-900">
                {answeredCount} of {questions.length}
              </strong>{' '}
              questions. Once submitted, responses are locked and cannot be modified.
            </p>
            <div className="flex items-center justify-end gap-3 pt-2">
              <button
                type="button"
                disabled={submitting}
                onClick={() => setConfirmSubmitOpen(false)}
                className="min-h-[44px] rounded-lg border border-slate-300 bg-white px-4 text-sm font-semibold text-slate-700"
              >
                Continue Exam
              </button>
              <button
                type="button"
                disabled={submitting}
                onClick={() => void handleSubmitExam(false)}
                className="min-h-[44px] rounded-lg bg-teal-900 px-5 text-sm font-semibold text-white hover:bg-teal-800 disabled:opacity-60"
              >
                {submitting ? 'Submitting...' : 'Confirm Final Submission'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
