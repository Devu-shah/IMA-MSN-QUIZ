import React, { useEffect, useState } from 'react';
import { motion } from 'motion/react';
import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  Lock,
  Maximize2,
  Send,
  Shield,
  Trophy,
  Users,
  WifiOff,
  XCircle,
} from 'lucide-react';
import type { LiveParticipantSnapshot } from '../../../shared/types';
import { ApiError, apiRequest } from '../../lib/api';
import { useIntegrityMonitor } from '../../hooks/useIntegrityMonitor';
import { useLiveQuizSync } from '../../hooks/useLiveQuizSync';
import { DynamicLeaderboardView } from '../live/DynamicLeaderboardView';

interface LiveQuizRoomProps {
  initialSnapshot: LiveParticipantSnapshot;
  onExitLiveRoom: () => void;
}

function formatClock(ms: number): string {
  const totalSec = Math.max(0, Math.ceil(ms / 1000));
  const mins = Math.floor(totalSec / 60);
  const secs = totalSec % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

export function LiveQuizRoom({ initialSnapshot, onExitLiveRoom }: LiveQuizRoomProps) {
  const { snapshot, setSnapshot, connectionStatus, serverOffsetMs, lastSyncError } =
    useLiveQuizSync<LiveParticipantSnapshot>({
      quizId: initialSnapshot.quiz.id,
      role: 'PARTICIPANT',
      enabled: true,
      initialSnapshot,
      fetchFallbackUrl: `/api/live/${initialSnapshot.quiz.id}/join`,
      fetchFallbackMethod: 'POST',
    });

  const activeData = snapshot ?? initialSnapshot;
  const { quiz, liveState, currentQuestion, revealedAnswer, myCurrentResponse } = activeData;

  const [selectedIdx, setSelectedIdx] = useState<number | null>(
    myCurrentResponse ? myCurrentResponse.selectedOptionIndex : null
  );
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [remainingMs, setRemainingMs] = useState(0);

  // Reset local option choice whenever the Quiz Master releases a different question
  useEffect(() => {
    setSubmitError(null);
    if (myCurrentResponse && currentQuestion && myCurrentResponse.questionId === currentQuestion.id) {
      setSelectedIdx(myCurrentResponse.selectedOptionIndex);
    } else {
      setSelectedIdx(null);
    }
  }, [currentQuestion?.id, myCurrentResponse?.questionId, myCurrentResponse?.selectedOptionIndex]);

  // Smooth server-synchronized countdown display (client NEVER enforces validity)
  useEffect(() => {
    const computeRemaining = () => {
      if (liveState.timerStatus === 'PAUSED' && liveState.timerPausedRemainingMs !== null) {
        return liveState.timerPausedRemainingMs;
      }
      if (liveState.timerStatus === 'RUNNING' && liveState.questionDeadlineAt !== null) {
        const approxServerNow = Date.now() + serverOffsetMs;
        return Math.max(0, liveState.questionDeadlineAt - approxServerNow);
      }
      return 0;
    };

    setRemainingMs(computeRemaining());
    if (liveState.timerStatus !== 'RUNNING') return;

    const timer = window.setInterval(() => {
      setRemainingMs(computeRemaining());
    }, 250);
    return () => window.clearInterval(timer);
  }, [
    liveState.timerStatus,
    liveState.questionDeadlineAt,
    liveState.timerPausedRemainingMs,
    serverOffsetMs,
  ]);

  // Retain Quiz Integrity Monitor throughout the live quiz session
  const isSessionEnded = liveState.status === 'ENDED' || liveState.stage === 'SESSION_ENDED';
  const integrity = useIntegrityMonitor({
    enabled: !isSessionEnded,
    sessionId: activeData.sessionId,
    quizId: quiz.id,
    currentQuestionId: currentQuestion?.id,
    policy: quiz.integrityPolicy,
    initialRiskLevel: activeData.integrityRiskLevel,
  });

  const handleSubmitAnswer = async () => {
    if (!currentQuestion || selectedIdx === null || submitting) return;
    setSubmitting(true);
    setSubmitError(null);
    try {
      const res = await apiRequest<{
        saved: boolean;
        questionId: string;
        selectedOptionIndex: number;
        submittedAt: number;
        responseTimeMs: number;
      }>(`/api/live/${quiz.id}/respond`, {
        method: 'POST',
        body: {
          questionId: currentQuestion.id,
          selectedOptionIndex: selectedIdx,
          idempotencyKey: `${activeData.sessionId}_${currentQuestion.id}_${selectedIdx}`,
        },
      });

      // Optimistically reflect locked response immediately; WS push confirms full sync
      setSnapshot({
        ...activeData,
        myCurrentResponse: {
          questionId: res.questionId,
          selectedOptionIndex: res.selectedOptionIndex,
          submittedAt: res.submittedAt,
          responseTimeMs: res.responseTimeMs,
        },
        myAnsweredQuestionIds: activeData.myAnsweredQuestionIds.includes(res.questionId)
          ? activeData.myAnsweredQuestionIds
          : [...activeData.myAnsweredQuestionIds, res.questionId],
      });
    } catch (err) {
      setSubmitError(err instanceof ApiError ? err.message : 'Unable to submit answer. Please retry.');
    } finally {
      setSubmitting(false);
    }
  };

  const exitAndReleaseFullscreen = () => {
    if (document.fullscreenElement && document.exitFullscreen) {
      document.exitFullscreen().catch(() => {});
    }
    onExitLiveRoom();
  };

  // SESSION ENDED VIEW
  if (isSessionEnded) {
    return (
      <div className="min-h-screen bg-[#f4f7fb] flex flex-col items-center justify-center p-4">
        <div className="w-full max-w-2xl space-y-5">
          {activeData.leaderboard && activeData.leaderboard.length > 0 && (
            <DynamicLeaderboardView
              quizTitle={quiz.title}
              entries={activeData.leaderboard}
              leaderboardVersion={liveState.leaderboardVersion}
              visibleLimit={liveState.leaderboardVisibleLimit}
              isHostView={false}
              highlightParticipantId={activeData.participantId}
              myEntry={activeData.myLeaderboardEntry}
              subtitle="Live standings shared by the Quiz Master (subject to final Administrator approval)"
            />
          )}

          <motion.div
            initial={{ opacity: 0, y: 12 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.3, ease: [0.16, 1, 0.3, 1] }}
            className="relative overflow-hidden rounded-2xl border border-slate-200 bg-white p-6 sm:p-8 text-center space-y-5 shadow-lg shadow-slate-900/5"
          >
            <div
              aria-hidden="true"
              className="absolute inset-x-0 top-0 h-1 bg-gradient-to-r from-teal-500 via-sky-500 to-amber-500"
            />
            <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-gradient-to-br from-emerald-500 to-teal-600 text-white shadow-md shadow-emerald-900/15">
              <Trophy className="h-7 w-7" aria-hidden="true" />
            </div>
            <div className="space-y-1.5">
              <h1 className="font-display text-2xl font-bold text-slate-900 [text-wrap:balance]">
                Live Quiz Session Completed
              </h1>
              <p className="text-sm text-slate-600">
                The Quiz Master has ended <strong>{quiz.title}</strong>. All your submitted answers
                have been securely recorded and scored on the backend.
              </p>
            </div>

            <div className="grid grid-cols-2 gap-3 rounded-xl border border-slate-200 bg-slate-50 p-4 text-left text-xs">
              <div>
                <span className="text-slate-500 block">Participant ID</span>
                <span className="font-mono font-bold text-teal-800">
                  {activeData.participantId}
                </span>
              </div>
              <div>
                <span className="text-slate-500 block">Questions Answered</span>
                <span className="font-mono font-bold text-slate-900 tabular-nums">
                  {activeData.myAnsweredQuestionIds.length} / {activeData.totalQuestions}
                </span>
              </div>
            </div>

            <p className="text-xs leading-relaxed text-slate-600">
              Official final scores and published rankings will appear in your Participant Portal
              once approved by the IMA MSN National Council 2026 Administrator.
            </p>

            <button
              type="button"
              onClick={exitAndReleaseFullscreen}
              className="w-full min-h-[48px] rounded-xl bg-gradient-to-r from-teal-600 to-cyan-600 px-5 text-sm font-bold text-white shadow-md shadow-teal-900/15 hover:from-teal-500 hover:to-cyan-500 transition-all"
            >
              Return to Participant Portal
            </button>
          </motion.div>
        </div>
      </div>
    );
  }

  const hasSubmittedCurrent = Boolean(
    myCurrentResponse && currentQuestion && myCurrentResponse.questionId === currentQuestion.id
  );
  const canInteractWithOptions =
    liveState.status === 'LIVE' &&
    liveState.stage === 'QUESTION_LIVE' &&
    liveState.timerStatus === 'RUNNING' &&
    !liveState.responsesLocked &&
    !hasSubmittedCurrent &&
    remainingMs > 0;

  const totalTimerMs = Math.max(1000, (liveState.questionTimeLimitSeconds || 45) * 1000);
  const timerProgressPct = Math.max(0, Math.min(100, (remainingMs / totalTimerMs) * 100));
  const timerUrgent = liveState.timerStatus === 'RUNNING' && remainingMs <= 10_000;
  const timerWarning = liveState.timerStatus === 'RUNNING' && remainingMs > 10_000 && remainingMs <= totalTimerMs * 0.4;

  const riskColorClass =
    integrity.riskLevel === 'CRITICAL'
      ? 'text-rose-400 font-bold'
      : integrity.riskLevel === 'SUSPICIOUS'
        ? 'text-amber-300 font-semibold'
        : integrity.riskLevel === 'WARNING'
          ? 'text-amber-200 font-semibold'
          : 'text-emerald-300 font-semibold';

  const showingLiveLeaderboard =
    liveState.displayLeaderboard &&
    liveState.participantCanViewLeaderboard &&
    activeData.leaderboard !== null;

  return (
    <div className="relative min-h-screen bg-[#f4f7fb] flex flex-col exam-no-select">
      {/* Dynamic Subtle Anti-Leak Watermark */}
      {quiz.integrityPolicy.enableDynamicWatermark && (
        <div
          aria-hidden="true"
          className="pointer-events-none fixed inset-0 z-10 overflow-hidden opacity-[0.045] select-none flex flex-wrap items-center justify-around gap-12 p-8"
        >
          {Array.from({ length: 12 }).map((_, i) => (
            <span
              key={i}
              className="-rotate-24 font-mono text-xs font-semibold tracking-wider text-slate-900 whitespace-nowrap"
            >
              {activeData.participantId} · {quiz.id}
            </span>
          ))}
        </div>
      )}

      {/* Midnight Arena Live Header & Security Status Indicator */}
      <header className="sticky top-0 z-30 border-b border-slate-800 bg-[#06141f] text-white shadow-md">
        <div
          aria-hidden="true"
          className="h-0.5 w-full bg-gradient-to-r from-teal-400 via-sky-400 to-amber-400"
        />
        <div className="mx-auto flex max-w-3xl items-center justify-between gap-3 px-4 py-3">
          <div className="min-w-0">
            <p className="truncate font-display text-sm font-bold text-white">{quiz.title}</p>
            <p className="font-mono text-[11px] text-teal-300 truncate">
              {activeData.participantId} ·{' '}
              {currentQuestion
                ? `Q${liveState.currentQuestionIndex + 1}/${activeData.totalQuestions}`
                : 'Live Waiting Room'}
            </p>
          </div>

          <div className="flex items-center gap-3 shrink-0">
            {currentQuestion && liveState.stage !== 'WAITING_ROOM' && (
              <div className="text-right">
                <p className="text-[10px] text-slate-400">
                  {liveState.responsesLocked
                    ? 'Locked'
                    : liveState.timerStatus === 'PAUSED'
                      ? 'Paused'
                      : 'Time Left'}
                </p>
                <p
                  className={`font-mono text-lg font-bold tabular-nums ${
                    timerUrgent
                      ? 'text-rose-400'
                      : timerWarning
                        ? 'text-amber-300'
                        : 'text-teal-300'
                  }`}
                >
                  {formatClock(remainingMs)}
                </p>
              </div>
            )}

            {liveState.stage === 'WAITING_ROOM' && (
              <button
                type="button"
                onClick={exitAndReleaseFullscreen}
                className="min-h-[38px] rounded-xl border border-white/20 bg-white/10 px-3.5 text-xs font-semibold text-white hover:bg-white/20 whitespace-nowrap transition-colors"
              >
                Leave Waiting Room
              </button>
            )}
          </div>
        </div>

        {/* Live Question Countdown Bar */}
        {currentQuestion && liveState.stage === 'QUESTION_LIVE' && (
          <div className="h-1 w-full bg-white/10">
            <div
              className={`h-full transition-[width] duration-200 ${
                timerUrgent
                  ? 'bg-gradient-to-r from-rose-500 to-orange-500'
                  : timerWarning
                    ? 'bg-gradient-to-r from-amber-400 to-orange-400'
                    : 'bg-gradient-to-r from-teal-400 to-cyan-400'
              }`}
              style={{ width: `${timerProgressPct}%` }}
            />
          </div>
        )}

        {/* Persistent Unobtrusive Security Status Indicator */}
        <div
          aria-live="polite"
          className="border-t border-white/10 bg-[#091c2b] px-4 py-1.5 text-[11px] text-slate-300"
        >
          <div className="mx-auto flex max-w-3xl flex-wrap items-center justify-between gap-x-3 gap-y-1">
            <div className="flex flex-wrap items-center gap-x-2.5 gap-y-0.5">
              <span className="inline-flex items-center gap-1 font-medium whitespace-nowrap">
                <Shield className="h-3 w-3 text-teal-400" aria-hidden="true" />
                Fullscreen:{' '}
                <strong
                  className={integrity.fullscreenActive ? 'text-emerald-300' : 'text-amber-300'}
                >
                  {integrity.fullscreenActive ? 'Active' : 'Exited'}
                </strong>
              </span>
              <span aria-hidden="true" className="text-slate-600">
                ·
              </span>
              <span className="whitespace-nowrap">
                Focus:{' '}
                <strong className={integrity.windowFocused ? 'text-emerald-300' : 'text-amber-300'}>
                  {integrity.windowFocused ? 'Active' : 'Lost'}
                </strong>
              </span>
              <span aria-hidden="true" className="text-slate-600">
                ·
              </span>
              <span className="whitespace-nowrap">
                Tab:{' '}
                <strong className={integrity.tabVisible ? 'text-emerald-300' : 'text-amber-300'}>
                  {integrity.tabVisible ? 'Visible' : 'Hidden'}
                </strong>
              </span>
              <span aria-hidden="true" className="text-slate-600">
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
                className="inline-flex items-center gap-1 font-semibold text-teal-300 underline hover:no-underline whitespace-nowrap"
              >
                <Maximize2 className="h-3 w-3" aria-hidden="true" />
                Re-enter Fullscreen
              </button>
            )}
          </div>
        </div>
      </header>

      {/* MAIN LIVE CONTENT */}
      <main className="relative z-20 mx-auto w-full max-w-3xl flex-1 px-4 py-5 pb-28 space-y-4">
        {/* Connection / Reconnection Notice */}
        {(!integrity.isOnline || connectionStatus === 'RECONNECTING') && (
          <div
            role="alert"
            className="flex items-center gap-2.5 rounded-xl border border-amber-300 bg-amber-50 px-4 py-3 text-xs font-medium text-amber-950"
          >
            <WifiOff className="h-4 w-4 shrink-0 text-amber-700" aria-hidden="true" />
            <span>
              Reconnecting to live quiz server... You will synchronize automatically with the
              currently active question as soon as your connection returns.
            </span>
          </div>
        )}

        {lastSyncError && (
          <div
            role="alert"
            className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-2.5 text-xs font-medium text-rose-800"
          >
            {lastSyncError}
          </div>
        )}

        {/* Integrity Warning Banner */}
        {integrity.activeWarning && (
          <div
            role="alert"
            className="flex flex-col gap-2 rounded-xl border border-amber-300 bg-amber-50 px-4 py-3 text-xs text-amber-950 sm:flex-row sm:items-center sm:justify-between"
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
                  className="min-h-[34px] rounded-lg bg-amber-700 px-3 text-xs font-semibold text-white"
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

        {liveState.status === 'PAUSED' && (
          <div
            role="status"
            className="rounded-2xl border border-amber-300 bg-amber-50 px-5 py-4 text-center text-sm font-semibold text-amber-950"
          >
            Live quiz temporarily paused by the Quiz Master. Please remain on this screen — your
            session will resume automatically.
          </div>
        )}

        {/* VIEW A: DYNAMIC LEADERBOARD (ONLY when host projects AND permits participant view) */}
        {showingLiveLeaderboard ? (
          <DynamicLeaderboardView
            quizTitle={quiz.title}
            entries={activeData.leaderboard!}
            leaderboardVersion={liveState.leaderboardVersion}
            visibleLimit={liveState.leaderboardVisibleLimit}
            isHostView={false}
            highlightParticipantId={activeData.participantId}
            myEntry={activeData.myLeaderboardEntry}
            subtitle="Shared live by the Quiz Master — updates automatically without refreshing"
          />
        ) : liveState.stage === 'WAITING_ROOM' || !currentQuestion ? (
          /* VIEW B: PRE-QUIZ WAITING ROOM */
          <motion.section
            initial={{ opacity: 0, y: 10 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.28, ease: [0.16, 1, 0.3, 1] }}
            className="relative overflow-hidden rounded-2xl border border-slate-200 bg-white p-6 sm:p-8 space-y-6 shadow-sm"
          >
            <div
              aria-hidden="true"
              className="absolute inset-x-0 top-0 h-1 bg-gradient-to-r from-teal-500 via-sky-500 to-indigo-500"
            />
            <div className="space-y-2">
              <p className="text-xs font-semibold text-teal-700">
                {quiz.organizingCommittee} · {quiz.category}
              </p>
              <h1 className="font-display text-2xl font-bold text-slate-900 [text-wrap:balance]">
                {quiz.title}
              </h1>
              {quiz.shortDescription && (
                <p className="text-sm text-slate-600">{quiz.shortDescription}</p>
              )}
            </div>

            <div className="grid grid-cols-1 gap-3 rounded-xl border border-slate-200 bg-slate-50 p-4 sm:grid-cols-3 text-xs">
              <div>
                <span className="text-slate-500 block">Session Status</span>
                <span className="font-semibold text-teal-800">
                  {liveState.status === 'LIVE'
                    ? 'Quiz Master Has Started Session'
                    : 'Waiting for Quiz Master to Start'}
                </span>
              </div>
              <div>
                <span className="text-slate-500 block">Scheduled Start</span>
                <span className="font-mono font-semibold text-slate-900 tabular-nums">
                  {quiz.quizStartsAt ? new Date(quiz.quizStartsAt).toLocaleString() : 'Live Schedule'}
                </span>
              </div>
              <div>
                <span className="text-slate-500 block">Connected Participants</span>
                <span className="inline-flex items-center gap-1 font-mono font-bold text-sky-700 tabular-nums">
                  <Users className="h-3.5 w-3.5" aria-hidden="true" />
                  {activeData.connectedParticipantCount}
                </span>
              </div>
            </div>

            <div className="rounded-2xl border border-teal-200 bg-gradient-to-br from-teal-50 via-cyan-50/60 to-sky-50/40 p-5 text-center space-y-2">
              <Clock className="mx-auto h-6 w-6 text-teal-700" aria-hidden="true" />
              <h2 className="font-display text-base font-bold text-teal-950">
                {liveState.status === 'LIVE'
                  ? 'Connected — Waiting for Question 1'
                  : 'You Are Checked In to the Waiting Room'}
              </h2>
              <p className="mx-auto max-w-md text-xs leading-relaxed text-teal-900/90">
                Stay on this screen. Questions are controlled live by the Quiz Master and will
                appear automatically here the moment they are released — no page refresh needed.
              </p>
            </div>

            {quiz.instructions && (
              <div className="space-y-1 text-xs text-slate-600 border-t border-slate-200 pt-4">
                <p className="font-semibold text-slate-900">Quiz Instructions</p>
                <p className="leading-relaxed">{quiz.instructions}</p>
              </div>
            )}
          </motion.section>
        ) : (
          /* VIEW C: ACTIVE SYNCHRONIZED LIVE QUESTION */
          <motion.section
            key={currentQuestion.id}
            initial={{ opacity: 0, y: 8 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.24, ease: [0.16, 1, 0.3, 1] }}
            className="rounded-2xl border border-slate-200 bg-white p-5 sm:p-6 space-y-5 shadow-sm"
          >
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-3 text-xs text-slate-500">
              <span className="font-mono font-bold text-teal-800 tabular-nums">
                Question {liveState.currentQuestionIndex + 1} of {activeData.totalQuestions}
              </span>
              <div className="flex items-center gap-3 font-mono tabular-nums">
                <span className="font-semibold text-indigo-700">+{currentQuestion.marks} marks</span>
                <span
                  className={
                    timerUrgent
                      ? 'font-bold text-rose-600'
                      : timerWarning
                        ? 'font-bold text-amber-600'
                        : 'font-bold text-slate-900'
                  }
                >
                  {formatClock(remainingMs)}
                </span>
              </div>
            </div>

            <h2 className="font-display text-base font-bold leading-relaxed text-slate-900 sm:text-xl">
              {currentQuestion.stem}
            </h2>

            {currentQuestion.imageUrl && (
              <div className="overflow-hidden rounded-xl border border-slate-200 bg-slate-50 p-2">
                <img
                  src={currentQuestion.imageUrl}
                  alt="Quiz question clinical figure"
                  referrerPolicy="no-referrer"
                  className="mx-auto max-h-64 object-contain"
                />
              </div>
            )}

            {submitError && (
              <div
                role="alert"
                className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-2.5 text-xs font-medium text-rose-800"
              >
                {submitError}
              </div>
            )}

            {/* 4 Large Mobile-Friendly Answer Options */}
            <div className="space-y-3" role="radiogroup" aria-label="Live answer options">
              {currentQuestion.options.map((optText, idx) => {
                const isSelected = selectedIdx === idx;
                const isRevealedCorrect =
                  Boolean(revealedAnswer) && revealedAnswer!.correctOptionIndex === idx;
                const isRevealedWrongPick =
                  Boolean(revealedAnswer) &&
                  hasSubmittedCurrent &&
                  myCurrentResponse!.selectedOptionIndex === idx &&
                  revealedAnswer!.correctOptionIndex !== idx;
                const distPct = revealedAnswer?.distribution.optionPercentages[idx] ?? 0;

                return (
                  <motion.button
                    key={idx}
                    type="button"
                    role="radio"
                    aria-checked={isSelected}
                    disabled={!canInteractWithOptions}
                    whileTap={canInteractWithOptions ? { scale: 0.99 } : undefined}
                    onClick={() => setSelectedIdx(idx)}
                    className={`relative overflow-hidden flex w-full min-h-[56px] items-center gap-3.5 rounded-xl border px-4 py-3.5 text-left text-sm sm:text-base transition-all duration-150 focus-visible:outline-2 focus-visible:outline-teal-700 ${
                      isRevealedCorrect
                        ? 'border-emerald-500 bg-emerald-50 text-emerald-950 font-semibold shadow-sm'
                        : isRevealedWrongPick
                          ? 'border-rose-500 bg-rose-50 text-rose-950 font-semibold'
                          : isSelected
                            ? 'border-teal-600 bg-gradient-to-r from-teal-50 to-cyan-50/70 text-teal-950 font-semibold shadow-sm'
                            : 'border-slate-200 bg-white text-slate-800 hover:border-teal-400 hover:bg-slate-50/80 disabled:opacity-80'
                    }`}
                  >
                    {revealedAnswer && (
                      <motion.div
                        aria-hidden="true"
                        initial={{ width: 0 }}
                        animate={{ width: `${distPct}%` }}
                        transition={{ duration: 0.45, ease: [0.16, 1, 0.3, 1] }}
                        className={`pointer-events-none absolute inset-y-0 left-0 ${
                          isRevealedCorrect ? 'bg-emerald-200/45' : 'bg-slate-200/55'
                        }`}
                      />
                    )}
                    <span
                      className={`relative flex h-8 w-8 shrink-0 items-center justify-center rounded-lg font-mono text-xs font-bold transition-colors ${
                        isRevealedCorrect
                          ? 'bg-emerald-600 text-white'
                          : isRevealedWrongPick
                            ? 'bg-rose-600 text-white'
                            : isSelected
                              ? 'bg-gradient-to-br from-teal-600 to-cyan-600 text-white'
                              : 'border border-slate-300 bg-slate-50 text-slate-600'
                      }`}
                    >
                      {String.fromCharCode(65 + idx)}
                    </span>
                    <span className="relative flex-1 leading-snug">{optText}</span>
                    {revealedAnswer && (
                      <span className="relative font-mono text-xs font-semibold tabular-nums text-slate-600">
                        {distPct}%
                      </span>
                    )}
                  </motion.button>
                );
              })}
            </div>

            {/* Post-Submission / Locked / Revealed Status Panels */}
            {revealedAnswer ? (
              <div className="space-y-3 border-t border-slate-200 pt-4">
                <div
                  className={`flex items-center justify-between gap-2 rounded-xl border px-4 py-3 text-xs font-semibold ${
                    myCurrentResponse?.isCorrect
                      ? 'border-emerald-300 bg-emerald-50 text-emerald-950'
                      : myCurrentResponse
                        ? 'border-rose-200 bg-rose-50 text-rose-900'
                        : 'border-slate-200 bg-slate-100 text-slate-800'
                  }`}
                >
                  <span className="inline-flex items-center gap-2">
                    {myCurrentResponse?.isCorrect ? (
                      <>
                        <CheckCircle2 className="h-4 w-4 text-emerald-700" aria-hidden="true" />
                        Correct Answer!
                      </>
                    ) : myCurrentResponse ? (
                      <>
                        <XCircle className="h-4 w-4 text-rose-600" aria-hidden="true" />
                        Incorrect — Correct Option is{' '}
                        {String.fromCharCode(65 + revealedAnswer.correctOptionIndex)}
                      </>
                    ) : (
                      <>
                        <Lock className="h-4 w-4 text-slate-600" aria-hidden="true" />
                        No Answer Submitted — Correct Option is{' '}
                        {String.fromCharCode(65 + revealedAnswer.correctOptionIndex)}
                      </>
                    )}
                  </span>
                  {myCurrentResponse?.awardedMarks !== undefined && (
                    <span className="font-mono tabular-nums">
                      {myCurrentResponse.awardedMarks >= 0 ? '+' : ''}
                      {myCurrentResponse.awardedMarks} pts
                    </span>
                  )}
                </div>

                {revealedAnswer.explanation && (
                  <div className="rounded-xl border border-teal-200 bg-teal-50/50 p-4 text-xs space-y-1">
                    <p className="font-semibold text-teal-950">Explanation</p>
                    <p className="leading-relaxed text-slate-700">{revealedAnswer.explanation}</p>
                  </div>
                )}

                <p className="text-center text-xs text-slate-500">
                  Waiting for the Quiz Master to release the next question...
                </p>
              </div>
            ) : hasSubmittedCurrent ? (
              <div
                role="status"
                className="flex flex-col items-center gap-1.5 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-4 text-center"
              >
                <div className="inline-flex items-center gap-1.5 text-sm font-bold text-emerald-900">
                  <CheckCircle2 className="h-4 w-4 text-emerald-700" aria-hidden="true" />
                  <span>Answer Submitted &amp; Locked</span>
                </div>
                <p className="text-xs text-emerald-900">
                  Recorded on server ({(myCurrentResponse!.responseTimeMs / 1000).toFixed(1)}s).
                  Waiting for the Quiz Master to lock responses or release the next question...
                </p>
              </div>
            ) : liveState.responsesLocked || remainingMs === 0 ? (
              <div
                role="status"
                className="flex items-center justify-center gap-2 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3.5 text-xs font-semibold text-amber-950"
              >
                <Lock className="h-4 w-4 text-amber-700" aria-hidden="true" />
                <span>Responses are locked for this question. Waiting for the Quiz Master...</span>
              </div>
            ) : null}
          </motion.section>
        )}
      </main>

      {/* Mobile Thumb-Zone Sticky Action Footer */}
      {!showingLiveLeaderboard && currentQuestion && liveState.stage === 'QUESTION_LIVE' && (
        <footer className="fixed bottom-0 left-0 right-0 z-30 border-t border-slate-200 bg-white/95 backdrop-blur-md px-4 py-3 shadow-[0_-8px_24px_-12px_rgba(15,23,42,0.12)]">
          <div className="mx-auto flex max-w-3xl items-center justify-between gap-3">
            {hasSubmittedCurrent ? (
              <p className="w-full text-center text-xs font-semibold text-emerald-700">
                Submission confirmed · Waiting for the Quiz Master to advance
              </p>
            ) : (
              <button
                type="button"
                disabled={!canInteractWithOptions || selectedIdx === null || submitting}
                onClick={() => void handleSubmitAnswer()}
                className="inline-flex min-h-[50px] w-full items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-teal-600 via-cyan-600 to-sky-600 px-5 text-sm font-bold text-white shadow-md shadow-teal-900/15 hover:from-teal-500 hover:to-sky-500 disabled:opacity-40 transition-all"
              >
                <Send className="h-4 w-4" aria-hidden="true" />
                {submitting ? 'Submitting Answer...' : 'Lock In & Submit Answer'}
              </button>
            )}
          </div>
        </footer>
      )}
    </div>
  );
}
