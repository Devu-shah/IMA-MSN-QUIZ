import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Maximize2,
  Shield,
  WifiOff,
} from 'lucide-react';
import { doc, onSnapshot } from 'firebase/firestore';
import type {
  ExaminationConfig,
  IntegrityRiskLevel,
  QuizEvent,
  QuizSessionRecord,
  QuizStatus,
} from '../../../shared/types';
import { getPendingFirebaseHandles } from '../../lib/firebase';
import { useIntegrityMonitor } from '../../hooks/useIntegrityMonitor';
import {
  openExamQuestion,
  submitExamAnswer,
  submitExamSession,
} from '../../services/examService';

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
  sessionConflictDetected?: boolean;
  sessionConflictNotice?: string;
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
  const sessionRef = useRef<QuizSessionRecord>(session);
  const liveQuizRef = useRef<QuizEvent>({
    ...(quiz as unknown as QuizEvent),
    status: quizStatus,
  });
  const currentQuestion = questions[currentIdx];

  const resolvedSecurityMode =
    quiz.config.securityMode ?? quiz.config.integrityPolicy.securityMode ?? 'ENHANCED';
  const allowRevisitingEffective =
    quiz.config.allowRevisiting && resolvedSecurityMode !== 'STRICT';

  const integrity = useIntegrityMonitor({
    enabled: !submittedSummary,
    sessionId: session.id,
    quizId: quiz.id,
    currentQuestionId: currentQuestion?.id,
    policy: quiz.config.integrityPolicy,
    securityMode: resolvedSecurityMode,
    initialConflictNotice: initialData.sessionConflictNotice ?? null,
  });

  const handleSubmitExam = useCallback(
    async (autoSubmitted: boolean) => {
      if (submittedRef.current) return;
      submittedRef.current = true;
      setSubmitting(true);
      setErrorMsg(null);
      try {
        for (const [qId, optIdx] of Object.entries(pendingAnswers)) {
          try {
            await submitExamAnswer({
              quiz: liveQuizRef.current,
              session: sessionRef.current,
              questionId: qId,
              selectedDisplayOptionIndex: optIdx,
              idempotencyKey: `${session.id}_${qId}_${optIdx}`,
            });
          } catch {
            // Continue final submission even if a queued write fails
          }
        }

        const res = await submitExamSession({
          sessionId: session.id,
          quizId: quiz.id,
          autoSubmitted,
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
    [pendingAnswers, session.id, quiz.id]
  );

  useEffect(() => {
    if (!currentQuestion || submittedSummary) return;
    setQuestionStartedLocalMs(Date.now());
    setQuestionRemainingMs(currentQuestion.timerSeconds * 1000);

    void openExamQuestion(sessionRef.current, currentQuestion.id).then((updated) => {
      sessionRef.current = updated;
    });
  }, [currentQuestion?.id, quiz.id, submittedSummary]);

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

        if (
          qLeft === 0 &&
          quiz.config.mode === 'INDIVIDUAL' &&
          !allowRevisitingEffective &&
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
    allowRevisitingEffective,
    quiz.config.autoSubmitOnDeadline,
    currentIdx,
    questions.length,
    submittedSummary,
    handleSubmitExam,
  ]);

  useEffect(() => {
    if (submittedSummary) return;
    const { db } = getPendingFirebaseHandles();
    if (!db) return;

    const unsubQuiz = onSnapshot(
      doc(db, 'quizzes', quiz.id),
      (snap) => {
        if (!snap.exists()) return;
        const nextQuiz = snap.data() as QuizEvent;
        liveQuizRef.current = nextQuiz;
        serverOffsetMsRef.current = 0;
        setQuizStatus(nextQuiz.status);

        if (quiz.config.mode === 'SYNCHRONIZED') {
          const syncedIdx = Math.min(
            questions.length - 1,
            Math.max(0, nextQuiz.config.synchronizedCurrentQuestionIndex ?? 0)
          );
          setCurrentIdx(syncedIdx);
        }

        if (nextQuiz.status === 'COMPLETED') {
          void handleSubmitExam(true);
        }
      },
      () => {
        // Keep active session running during transient listener issues
      }
    );

    const unsubSession = onSnapshot(
      doc(db, 'quiz_sessions', session.id),
      (snap) => {
        if (!snap.exists()) return;
        const nextSess = snap.data() as QuizSessionRecord;
        sessionRef.current = nextSess;
        setDeadlineAt(nextSess.deadlineAt);
        if (nextSess.status !== 'IN_PROGRESS') {
          void handleSubmitExam(true);
        }
      },
      () => {
        // Silent retry handled by Firestore SDK
      }
    );

    return () => {
      unsubQuiz();
      unsubSession();
    };
  }, [quiz.id, quiz.config.mode, session.id, questions.length, submittedSummary, handleSubmitExam]);

  useEffect(() => {
    if (!integrity.isOnline || Object.keys(pendingAnswers).length === 0 || submittedSummary) return;
    const entries = Object.entries(pendingAnswers);
    (async () => {
      for (const [qId, optIdx] of entries) {
        try {
          await submitExamAnswer({
            quiz: liveQuizRef.current,
            session: sessionRef.current,
            questionId: qId,
            selectedDisplayOptionIndex: optIdx,
            idempotencyKey: `${session.id}_${qId}_${optIdx}`,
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
  }, [integrity.isOnline, pendingAnswers, session.id, submittedSummary]);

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
      await submitExamAnswer({
        quiz: liveQuizRef.current,
        session: sessionRef.current,
        questionId: currentQuestion.id,
        selectedDisplayOptionIndex: displayIdx,
        idempotencyKey: `${session.id}_${currentQuestion.id}_${displayIdx}`,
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
      <div className="min-h-screen bg-[#F4F5EF] dark:bg-[#111B20] text-[#111B20] dark:text-[#E8E8DE] flex items-center justify-center p-4 transition-colors">
        <div className="w-full max-w-lg rounded-sm border border-[#111B20]/15 dark:border-[#75838A]/40 bg-white dark:bg-[#172329] p-6 sm:p-8 space-y-5 text-center shadow-sm">
          <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-sm border border-[#3F6212]/40 dark:border-[#B9D96B]/60 bg-[#B9D96B]/20 dark:bg-[#B9D96B]/15 text-[#3F6212] dark:text-[#B9D96B]">
            <CheckCircle2 className="h-6 w-6" aria-hidden="true" />
          </div>
          <div className="space-y-1.5">
            <h1 className="font-display text-3xl font-extrabold uppercase text-[#111B20] dark:text-[#E8E8DE]">
              Examination Submitted
            </h1>
            <p className="text-sm text-[#3E4D54] dark:text-[#E8E8DE]/75">
              {submittedSummary.autoSubmitted
                ? 'Time reached zero and your examination responses were automatically submitted and locked on the server.'
                : 'Your responses have been securely recorded and locked on the server.'}
            </p>
          </div>

          <div className="grid grid-cols-2 gap-3 rounded-sm border border-[#111B20]/12 dark:border-[#75838A]/30 bg-[#F4F5EF] dark:bg-[#111B20] p-4 text-left text-xs">
            <div>
              <span className="text-[#5A6870] dark:text-[#75838A] block">Participant ID</span>
              <span className="font-mono font-semibold text-[#0F766E] dark:text-[#66D6CB]">
                {session.participantId}
              </span>
            </div>
            <div>
              <span className="text-[#5A6870] dark:text-[#75838A] block">Questions Answered</span>
              <span className="font-mono font-semibold text-[#3F6212] dark:text-[#B9D96B] tabular-nums">
                {submittedSummary.answeredCount} / {submittedSummary.totalQuestions}
              </span>
            </div>
            <div className="col-span-2">
              <span className="text-[#5A6870] dark:text-[#75838A] block">Server Submission Timestamp</span>
              <span className="font-mono text-[#111B20] dark:text-[#E8E8DE] tabular-nums">
                {new Date(submittedSummary.submittedAt).toLocaleString()}
              </span>
            </div>
          </div>

          <p className="text-xs leading-relaxed text-[#5A6870] dark:text-[#E8E8DE]/70">
            Scores and answer explanations are not disclosed during or immediately after submission.
            Final results will appear in your Participant Portal once verified and approved by the
            IMA MSN National Council 2026 Administrator.
          </p>

          <button
            type="button"
            onClick={onExitExam}
            className="w-full min-h-[48px] rounded-sm bg-[#B9D96B] px-5 text-xs font-extrabold uppercase tracking-wider text-[#111B20] hover:brightness-105"
          >
            Return to Participant Portal
          </button>
        </div>
      </div>
    );
  }

  const answeredCount = Object.keys(selections).length;
  const securityModeLabel =
    integrity.securityMode === 'STRICT'
      ? 'Strict Proctored'
      : integrity.securityMode === 'STANDARD'
        ? 'Standard Safe'
        : 'Enhanced Integrity';

  return (
    <div className="relative min-h-screen bg-[#F4F5EF] dark:bg-[#111B20] text-[#111B20] dark:text-[#E8E8DE] flex flex-col exam-no-select transition-colors">
      {/* Subtle Watermark */}
      {quiz.config.integrityPolicy.enableDynamicWatermark && (
        <div
          aria-hidden="true"
          className="pointer-events-none fixed inset-0 z-10 overflow-hidden opacity-[0.04] select-none flex flex-wrap items-center justify-around gap-12 p-8"
        >
          {Array.from({ length: 12 }).map((_, i) => (
            <span
              key={i}
              className="-rotate-24 font-mono text-xs font-semibold tracking-wider text-[#111B20] dark:text-[#E8E8DE] whitespace-nowrap"
            >
              {session.participantId} · {quiz.id}
            </span>
          ))}
        </div>
      )}

      {/* Distraction-Free Top Exam Bar */}
      <header className="sticky top-0 z-30 border-b border-[#111B20]/15 dark:border-[#75838A]/30 bg-[#EAECE4] dark:bg-[#0C1317]">
        <div className="mx-auto flex max-w-3xl items-center justify-between gap-3 px-4 py-2.5">
          <div className="min-w-0">
            <p className="truncate font-display text-lg font-bold uppercase text-[#111B20] dark:text-[#E8E8DE]">
              {quiz.title}
            </p>
            <p className="font-mono text-[11px] text-[#0F766E] dark:text-[#66D6CB] truncate">
              {session.participantId} · Q{currentIdx + 1}/{questions.length}
            </p>
          </div>

          <div className="flex items-center gap-3 shrink-0">
            <div className="text-right">
              <p className="font-mono text-[10px] uppercase tracking-wider text-[#5A6870] dark:text-[#75838A]">
                Time Left
              </p>
              <p
                className={`font-mono text-base font-bold tabular-nums ${
                  remainingTotalMs < 60_000
                    ? 'text-rose-600 dark:text-rose-400'
                    : 'text-[#111B20] dark:text-[#E8E8DE]'
                }`}
              >
                {formatClock(remainingTotalMs)}
              </p>
            </div>
            <button
              type="button"
              onClick={() => setConfirmSubmitOpen(true)}
              className="min-h-[40px] rounded-sm bg-[#B9D96B] px-4 text-xs font-extrabold uppercase tracking-wider text-[#111B20] hover:brightness-105 whitespace-nowrap"
            >
              Submit Exam
            </button>
          </div>
        </div>

        {/* Security Status Strip */}
        <div
          aria-live="polite"
          className="border-t border-[#111B20]/10 dark:border-[#75838A]/20 bg-[#F4F5EF] dark:bg-[#111B20] px-4 py-1.5 text-[11px] text-[#5A6870] dark:text-[#75838A]"
        >
          <div className="mx-auto flex max-w-3xl flex-wrap items-center justify-between gap-x-3 gap-y-1">
            <div className="flex flex-wrap items-center gap-x-2.5 gap-y-0.5">
              <span className="inline-flex items-center gap-1 font-medium whitespace-nowrap">
                <Shield className="h-3 w-3 text-[#0F766E] dark:text-[#66D6CB]" aria-hidden="true" />
                Fullscreen:{' '}
                <strong
                  className={
                    integrity.fullscreenActive
                      ? 'text-[#3F6212] dark:text-[#B9D96B]'
                      : 'text-amber-700 dark:text-amber-300'
                  }
                >
                  {integrity.fullscreenActive ? 'Active' : 'Exited'}
                </strong>
              </span>
              <span aria-hidden="true">·</span>
              <span className="whitespace-nowrap">
                Focus:{' '}
                <strong
                  className={
                    integrity.windowFocused
                      ? 'text-[#3F6212] dark:text-[#B9D96B]'
                      : 'text-amber-700 dark:text-amber-300'
                  }
                >
                  {integrity.windowFocused ? 'Active' : 'Lost'}
                </strong>
              </span>
              <span aria-hidden="true">·</span>
              <span className="whitespace-nowrap">
                Tab:{' '}
                <strong
                  className={
                    integrity.tabVisible
                      ? 'text-[#3F6212] dark:text-[#B9D96B]'
                      : 'text-amber-700 dark:text-amber-300'
                  }
                >
                  {integrity.tabVisible ? 'Visible' : 'Hidden'}
                </strong>
              </span>
              <span aria-hidden="true">·</span>
              <span className="whitespace-nowrap">
                Monitoring:{' '}
                <strong className="text-[#0F766E] dark:text-[#66D6CB]">{securityModeLabel}</strong>
              </span>
              {integrity.recordedNotices > 0 && (
                <>
                  <span aria-hidden="true">·</span>
                  <span className="whitespace-nowrap tabular-nums">
                    Notices:{' '}
                    <strong className="text-amber-700 dark:text-amber-300">
                      {integrity.recordedNotices}
                    </strong>
                  </span>
                </>
              )}
            </div>

            {!integrity.fullscreenActive &&
              integrity.fullscreenSupported &&
              integrity.securityMode !== 'STANDARD' && (
                <button
                  type="button"
                  onClick={() => void integrity.requestFullscreen()}
                  className="inline-flex items-center gap-1 font-semibold text-[#0F766E] dark:text-[#66D6CB] underline hover:no-underline whitespace-nowrap"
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
        {!integrity.isOnline && (
          <div
            role="alert"
            className="flex items-center gap-2.5 rounded-sm border border-amber-500/40 bg-amber-50 dark:border-amber-400/50 dark:bg-[#172329] px-4 py-3 text-xs font-medium text-amber-900 dark:text-amber-200"
          >
            <WifiOff className="h-4 w-4 shrink-0 text-amber-700 dark:text-amber-300" aria-hidden="true" />
            <span>
              Connection temporarily lost. Selections are queued locally and will sync automatically
              when reconnected.
            </span>
          </div>
        )}

        {integrity.conflictWarning && (
          <div
            role="alert"
            className="flex flex-col gap-2 rounded-sm border border-rose-500/45 bg-rose-50 dark:border-rose-400/60 dark:bg-rose-950/60 px-4 py-3 text-xs text-rose-900 dark:text-rose-100 sm:flex-row sm:items-center sm:justify-between"
          >
            <div className="flex items-start gap-2">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-rose-600 dark:text-rose-300" aria-hidden="true" />
              <span>{integrity.conflictWarning}</span>
            </div>
            <button
              type="button"
              onClick={integrity.dismissConflictWarning}
              className="min-h-[34px] shrink-0 px-2 text-xs font-semibold text-rose-700 dark:text-rose-200 underline"
            >
              Acknowledge
            </button>
          </div>
        )}

        {integrity.activeWarning && (
          <div
            role="alert"
            className="flex flex-col gap-2 rounded-sm border border-amber-500/40 bg-amber-50 dark:border-amber-400/50 dark:bg-[#172329] px-4 py-3 text-xs text-amber-900 dark:text-amber-200 sm:flex-row sm:items-center sm:justify-between"
          >
            <div className="flex items-start gap-2">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-700 dark:text-amber-300" aria-hidden="true" />
              <span>{integrity.activeWarning}</span>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              {!integrity.fullscreenActive && integrity.fullscreenSupported && (
                <button
                  type="button"
                  onClick={() => void integrity.requestFullscreen()}
                  className="min-h-[34px] rounded-sm bg-[#B9D96B] px-3 text-xs font-bold uppercase text-[#111B20]"
                >
                  Return to Fullscreen
                </button>
              )}
              <button
                type="button"
                onClick={integrity.dismissWarning}
                className="min-h-[34px] px-2 text-xs font-semibold text-amber-800 dark:text-amber-200 underline"
              >
                Dismiss
              </button>
            </div>
          </div>
        )}

        {quizStatus === 'PAUSED' && (
          <div
            role="status"
            className="rounded-sm border border-amber-500/40 bg-amber-50 dark:border-amber-400/50 dark:bg-[#172329] px-4 py-4 text-center text-sm font-semibold text-amber-900 dark:text-amber-200"
          >
            Examination is temporarily paused by the Quiz Master. Your remaining time is preserved.
          </div>
        )}

        {errorMsg && (
          <div
            role="alert"
            className="rounded-sm border border-rose-500/45 bg-rose-50 dark:border-rose-400/50 dark:bg-rose-950/50 px-4 py-3 text-xs font-medium text-rose-800 dark:text-rose-200"
          >
            {errorMsg}
          </div>
        )}

        {/* Active Question Card */}
        {currentQuestion && (
          <section className="rounded-sm border border-[#111B20]/15 dark:border-[#75838A]/35 bg-white dark:bg-[#172329] p-5 sm:p-6 space-y-5 shadow-sm">
            <div className="flex items-center justify-between gap-2 border-b border-[#111B20]/12 dark:border-[#75838A]/25 pb-3 text-xs">
              <span className="font-mono font-bold uppercase text-[#0F766E] dark:text-[#66D6CB] tabular-nums">
                Question {currentIdx + 1} of {questions.length}
              </span>
              <div className="flex items-center gap-3 font-mono tabular-nums text-[#3E4D54] dark:text-[#E8E8DE]/80">
                <span className="font-semibold text-[#3F6212] dark:text-[#B9D96B]">+{currentQuestion.marks} marks</span>
                <span>Q Timer: {formatClock(questionRemainingMs)}</span>
              </div>
            </div>

            <h2 className="text-base font-medium leading-relaxed text-[#111B20] dark:text-[#E8E8DE] sm:text-lg">
              {currentQuestion.stem}
            </h2>

            {currentQuestion.imageUrl && (
              <div className="overflow-hidden rounded-sm border border-[#111B20]/15 dark:border-[#75838A]/30 bg-[#EAECE4] dark:bg-[#0C1317] p-2">
                <img
                  src={currentQuestion.imageUrl}
                  alt="Examination clinical figure"
                  referrerPolicy="no-referrer"
                  className="mx-auto max-h-64 object-contain"
                />
              </div>
            )}

            {/* Mobile-Friendly Answer Buttons */}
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
                    className={`flex w-full min-h-[56px] items-center gap-3.5 rounded-sm border px-4 py-3.5 text-left text-sm sm:text-base transition-colors focus-visible:outline-2 focus-visible:outline-[#0F766E] dark:focus-visible:outline-[#66D6CB] ${
                      isSelected
                        ? 'border-[#0F766E] dark:border-[#66D6CB] bg-[#0F766E]/10 dark:bg-[#66D6CB]/15 text-[#111B20] dark:text-[#E8E8DE] font-semibold'
                        : 'border-[#111B20]/15 dark:border-[#75838A]/35 bg-[#F4F5EF] dark:bg-[#111B20] text-[#111B20] dark:text-[#E8E8DE] hover:border-[#0F766E] dark:hover:border-[#66D6CB]/70'
                    }`}
                  >
                    <span
                      className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-sm font-mono text-xs font-bold ${
                        isSelected
                          ? 'bg-[#0F766E] dark:bg-[#66D6CB] text-white dark:text-[#111B20]'
                          : 'border border-[#111B20]/20 dark:border-[#75838A]/45 bg-white dark:bg-[#172329] text-[#0F766E] dark:text-[#66D6CB]'
                      }`}
                    >
                      {String.fromCharCode(65 + idx)}
                    </span>
                    <span className="flex-1 leading-snug">{optionText}</span>
                  </button>
                );
              })}
            </div>

            <div className="flex items-center justify-between pt-2 text-xs text-[#5A6870] dark:text-[#75838A]">
              <span>
                {savingQuestionId === currentQuestion.id
                  ? 'Saving selection...'
                  : selections[currentQuestion.id] !== undefined
                    ? 'Response saved on server'
                    : 'Select an option above'}
              </span>
              <span className="font-mono tabular-nums text-[#111B20] dark:text-[#E8E8DE]">
                Answered: {answeredCount}/{questions.length}
              </span>
            </div>
          </section>
        )}

        {/* Question Navigator */}
        {quiz.config.mode === 'INDIVIDUAL' && allowRevisitingEffective && (
          <section
            aria-label="Question navigator"
            className="rounded-sm border border-[#111B20]/15 dark:border-[#75838A]/35 bg-white dark:bg-[#172329] p-4 space-y-2.5 shadow-sm"
          >
            <p className="font-mono text-xs font-semibold uppercase tracking-wider text-[#5A6870] dark:text-[#75838A]">
              Question Navigator
            </p>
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
                    className={`min-h-[40px] min-w-[40px] rounded-sm font-mono text-xs font-bold tabular-nums transition-colors ${
                      active
                        ? 'bg-[#B9D96B] text-[#111B20]'
                        : answered
                          ? 'border border-[#0F766E] dark:border-[#66D6CB] bg-[#0F766E]/10 dark:bg-[#66D6CB]/15 text-[#0F766E] dark:text-[#66D6CB]'
                          : 'border border-[#111B20]/20 dark:border-[#75838A]/40 bg-[#F4F5EF] dark:bg-[#111B20] text-[#111B20] dark:text-[#E8E8DE] hover:border-[#0F766E] dark:hover:border-[#66D6CB]'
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
      <footer className="fixed bottom-0 left-0 right-0 z-30 border-t border-[#111B20]/15 dark:border-[#75838A]/30 bg-[#EAECE4]/95 dark:bg-[#0C1317]/95 backdrop-blur-sm px-4 py-3">
        <div className="mx-auto flex max-w-3xl items-center justify-between gap-3">
          {quiz.config.mode === 'SYNCHRONIZED' ? (
            <p className="text-xs font-medium text-[#5A6870] dark:text-[#75838A]">
              Synchronized live mode — question progression is controlled by the Quiz Master.
            </p>
          ) : (
            <>
              <button
                type="button"
                disabled={!allowRevisitingEffective || currentIdx === 0}
                onClick={() => {
                  if (!allowRevisitingEffective) return;
                  setCurrentIdx((i) => Math.max(0, i - 1));
                }}
                className="min-h-[48px] flex-1 max-w-[160px] rounded-sm border border-[#111B20]/20 dark:border-[#75838A]/45 bg-white dark:bg-[#172329] px-4 text-xs font-bold uppercase tracking-wider text-[#111B20] dark:text-[#E8E8DE] hover:border-[#0F766E] dark:hover:border-[#66D6CB] disabled:opacity-40"
              >
                {allowRevisitingEffective ? 'Previous' : 'Forward Only'}
              </button>

              {currentIdx < questions.length - 1 ? (
                <button
                  type="button"
                  onClick={() => setCurrentIdx((i) => Math.min(questions.length - 1, i + 1))}
                  className="min-h-[48px] flex-1 max-w-[200px] rounded-sm bg-[#B9D96B] px-5 text-xs font-extrabold uppercase tracking-wider text-[#111B20] hover:brightness-105"
                >
                  Next Question
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => setConfirmSubmitOpen(true)}
                  className="min-h-[48px] flex-1 max-w-[200px] rounded-sm bg-[#B9D96B] px-5 text-xs font-extrabold uppercase tracking-wider text-[#111B20] hover:brightness-105"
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
          className="fixed inset-0 z-50 flex items-center justify-center bg-[#111B20]/70 dark:bg-[#090F12]/85 p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="confirm-submit-title"
        >
          <div className="w-full max-w-md rounded-sm border border-[#111B20]/20 dark:border-[#75838A]/45 bg-white dark:bg-[#172329] p-6 space-y-4 shadow-2xl">
            <h2
              id="confirm-submit-title"
              className="font-display text-2xl font-bold uppercase text-[#111B20] dark:text-[#E8E8DE]"
            >
              Submit Examination?
            </h2>
            <p className="text-sm text-[#3E4D54] dark:text-[#E8E8DE]/80">
              You have answered{' '}
              <strong className="font-mono text-[#3F6212] dark:text-[#B9D96B]">
                {answeredCount} of {questions.length}
              </strong>{' '}
              questions. Once submitted, responses are locked and cannot be modified.
            </p>
            <div className="flex items-center justify-end gap-3 pt-2">
              <button
                type="button"
                disabled={submitting}
                onClick={() => setConfirmSubmitOpen(false)}
                className="min-h-[44px] rounded-sm border border-[#111B20]/20 dark:border-[#75838A]/45 bg-[#F4F5EF] dark:bg-[#111B20] px-4 text-xs font-semibold uppercase tracking-wider text-[#111B20] dark:text-[#E8E8DE]"
              >
                Continue Exam
              </button>
              <button
                type="button"
                disabled={submitting}
                onClick={() => void handleSubmitExam(false)}
                className="min-h-[44px] rounded-sm bg-[#B9D96B] px-5 text-xs font-extrabold uppercase tracking-wider text-[#111B20] hover:brightness-105 disabled:opacity-60"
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
