import React, { useEffect, useState } from 'react';
import {
  CheckCircle2,
  Clock,
  Download,
  Eye,
  EyeOff,
  Lock,
  Maximize2,
  Minimize2,
  Pause,
  Play,
  RotateCcw,
  ShieldAlert,
  SkipForward,
  Square,
  Timer,
  Trophy,
  Users,
  XCircle,
} from 'lucide-react';
import type { LiveHostSnapshot, ReadinessResult } from '../../../shared/types';
import { ApiError, apiRequest, downloadAuthenticatedCsv } from '../../lib/api';
import { useLiveQuizSync } from '../../hooks/useLiveQuizSync';
import { DynamicLeaderboardView } from '../live/DynamicLeaderboardView';

interface LiveControlRoomProps {
  quizId: string;
  readiness: ReadinessResult;
  onRefreshParent: () => Promise<void>;
  onFeedback: (type: 'success' | 'error', text: string) => void;
  onInspectIntegrity: (sessionId: string) => void;
  onViewResults?: () => void;
}

function formatSecondsClock(ms: number): string {
  const totalSec = Math.max(0, Math.ceil(ms / 1000));
  const mins = Math.floor(totalSec / 60);
  const secs = totalSec % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

export function LiveControlRoom({
  quizId,
  readiness,
  onRefreshParent,
  onFeedback,
  onInspectIntegrity,
  onViewResults,
}: LiveControlRoomProps) {
  const { snapshot, setSnapshot, connectionStatus, serverOffsetMs, lastSyncError } =
    useLiveQuizSync<LiveHostSnapshot>({
      quizId,
      role: 'HOST',
      enabled: Boolean(quizId),
      fetchFallbackUrl: `/api/qm/quizzes/${quizId}/live`,
    });

  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [timeLimitDraft, setTimeLimitDraft] = useState('45');
  const [projectionMode, setProjectionMode] = useState(false);
  const [remainingMs, setRemainingMs] = useState(0);
  const [confirmEndOpen, setConfirmEndOpen] = useState(false);
  const [exportingCsv, setExportingCsv] = useState(false);

  const liveState = snapshot?.liveState;
  const currentQuestion =
    snapshot && liveState && liveState.currentQuestionId
      ? snapshot.questions.find((q) => q.id === liveState.currentQuestionId) ?? null
      : null;

  // Sync draft time limit when active question changes
  useEffect(() => {
    if (liveState?.questionTimeLimitSeconds) {
      setTimeLimitDraft(String(liveState.questionTimeLimitSeconds));
    }
  }, [liveState?.currentQuestionId, liveState?.questionTimeLimitSeconds]);

  // Smooth local countdown derived from server-authoritative deadline (zero DB writes)
  useEffect(() => {
    if (!liveState) {
      setRemainingMs(0);
      return;
    }
    const computeRemaining = () => {
      if (liveState.timerStatus === 'PAUSED' && liveState.timerPausedRemainingMs !== null) {
        return liveState.timerPausedRemainingMs;
      }
      if (liveState.timerStatus === 'RUNNING' && liveState.questionDeadlineAt !== null) {
        const approxServerNow = Date.now() + serverOffsetMs;
        return Math.max(0, liveState.questionDeadlineAt - approxServerNow);
      }
      if (liveState.timerStatus === 'IDLE') {
        return liveState.questionTimeLimitSeconds * 1000;
      }
      return 0;
    };

    setRemainingMs(computeRemaining());
    if (liveState.timerStatus !== 'RUNNING') return;

    const id = window.setInterval(() => {
      setRemainingMs(computeRemaining());
    }, 250);
    return () => window.clearInterval(id);
  }, [
    liveState?.timerStatus,
    liveState?.questionDeadlineAt,
    liveState?.timerPausedRemainingMs,
    liveState?.questionTimeLimitSeconds,
    serverOffsetMs,
  ]);

  const sendAction = async (
    action: string,
    payload: Record<string, unknown> = {},
    successText?: string
  ) => {
    setBusyAction(action);
    try {
      const updated = await apiRequest<LiveHostSnapshot>(`/api/qm/quizzes/${quizId}/live/action`, {
        method: 'POST',
        body: { action, ...payload },
      });
      setSnapshot(updated);
      if (successText) {
        onFeedback('success', successText);
      }
      if (action === 'START_LIVE_QUIZ' || action === 'END_LIVE_QUIZ' || action === 'PAUSE_SESSION' || action === 'RESUME_SESSION') {
        void onRefreshParent();
      }
    } catch (err) {
      onFeedback('error', err instanceof ApiError ? err.message : 'Live control action failed.');
    } finally {
      setBusyAction(null);
      setConfirmEndOpen(false);
    }
  };

  if (!snapshot || !liveState) {
    return (
      <div className="rounded-xl border border-slate-200 bg-white p-8 text-center text-sm text-slate-600">
        Connecting to Live Quiz Control Room...
      </div>
    );
  }

  const totalQuestions = snapshot.questions.length;
  const submittedCount = snapshot.currentDistribution?.totalSubmitted ?? 0;
  const hasNextQuestion = liveState.currentQuestionIndex + 1 < totalQuestions;
  const isWaitingToStart = liveState.status === 'WAITING';
  const isLive = liveState.status === 'LIVE';
  const isPaused = liveState.status === 'PAUSED';
  const isEnded = liveState.status === 'ENDED';

  const stageLabel =
    liveState.stage === 'WAITING_ROOM'
      ? isLive
        ? 'Live · Waiting to Release Q1'
        : 'Waiting Room (Not Started)'
      : liveState.stage === 'QUESTION_LIVE'
        ? `Question ${liveState.currentQuestionIndex + 1} of ${totalQuestions} Live`
        : liveState.stage === 'RESPONSES_LOCKED'
          ? `Question ${liveState.currentQuestionIndex + 1} · Responses Locked`
          : liveState.stage === 'ANSWER_REVEALED'
            ? `Question ${liveState.currentQuestionIndex + 1} · Answer Revealed`
            : 'Session Ended';

  return (
    <div className="space-y-5">
      {lastSyncError && (
        <div
          role="alert"
          className="rounded-lg border border-amber-300 bg-amber-50 px-4 py-2.5 text-xs font-medium text-amber-950"
        >
          Live Sync Notice: {lastSyncError}
        </div>
      )}

      {/* TOP LIVE COMMAND BAR */}
      <section className="relative overflow-hidden rounded-2xl border border-slate-800 bg-[#06141f] p-4 text-white shadow-lg shadow-slate-900/10 sm:p-5">
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0"
          style={{
            background:
              'radial-gradient(ellipse 50% 90% at 90% 15%, rgba(245, 158, 11, 0.16), transparent 65%), radial-gradient(ellipse 45% 80% at 10% 85%, rgba(20, 184, 166, 0.18), transparent 65%)',
          }}
        />
        <div className="relative flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
          <div className="space-y-1">
            <div className="flex flex-wrap items-center gap-2 text-xs text-slate-300">
              <span className="font-semibold text-teal-300">{stageLabel}</span>
              <span aria-hidden="true">·</span>
              <span>
                Real-Time Sync:{' '}
                <strong
                  className={
                    connectionStatus === 'CONNECTED' ? 'text-emerald-300' : 'text-amber-300'
                  }
                >
                  {connectionStatus === 'CONNECTED' ? 'Connected' : connectionStatus}
                </strong>
              </span>
            </div>
            <h2 className="font-display text-lg font-bold text-white sm:text-xl">
              {snapshot.quiz.title}
            </h2>
          </div>

          {/* Live Metrics & Prominent DISPLAY LEADERBOARD Button */}
          <div className="flex flex-wrap items-center gap-3">
            <div className="flex items-center gap-5 rounded-xl border border-white/15 bg-white/10 px-4 py-2 text-xs backdrop-blur-sm">
              <div>
                <span className="block text-[11px] text-slate-400">Connected</span>
                <span className="font-mono text-base font-bold tabular-nums text-sky-300">
                  {snapshot.connectedParticipantCount}
                  <span className="text-xs font-normal text-slate-400">
                    /{snapshot.registeredParticipantCount}
                  </span>
                </span>
              </div>
              <div className="h-7 w-px bg-white/15" aria-hidden="true" />
              <div>
                <span className="block text-[11px] text-slate-400">Submitted</span>
                <span className="font-mono text-base font-bold tabular-nums text-teal-300">
                  {submittedCount}
                </span>
              </div>
              <div className="h-7 w-px bg-white/15" aria-hidden="true" />
              <div>
                <span className="block text-[11px] text-slate-400">Countdown</span>
                <span
                  className={`font-mono text-lg font-bold tabular-nums ${
                    liveState.timerStatus === 'RUNNING' && remainingMs <= 10_000
                      ? 'text-rose-400'
                      : 'text-amber-300'
                  }`}
                >
                  {formatSecondsClock(remainingMs)}
                </span>
              </div>
            </div>

            {/* PROMINENT DEDICATED DISPLAY LEADERBOARD BUTTON */}
            <button
              type="button"
              disabled={busyAction === 'TOGGLE_LEADERBOARD'}
              onClick={() =>
                void sendAction('TOGGLE_LEADERBOARD', {
                  display: !liveState.displayLeaderboard,
                })
              }
              className={`inline-flex min-h-[48px] items-center gap-2 rounded-xl px-5 text-sm font-bold transition-all whitespace-nowrap shrink-0 ${
                liveState.displayLeaderboard
                  ? 'border border-white/25 bg-white/15 text-white hover:bg-white/25'
                  : 'bg-gradient-to-r from-amber-400 via-amber-500 to-orange-500 text-slate-950 shadow-md shadow-amber-900/30 hover:from-amber-300 hover:to-orange-400'
              }`}
            >
              <Trophy className="h-4 w-4" aria-hidden="true" />
              {liveState.displayLeaderboard ? 'Hide Leaderboard' : 'Display Leaderboard'}
            </button>

            <button
              type="button"
              onClick={() => setProjectionMode((v) => !v)}
              aria-label={projectionMode ? 'Exit stage projection view' : 'Expand stage projection view'}
              className="inline-flex min-h-[48px] items-center gap-1.5 rounded-xl border border-white/20 bg-white/10 px-3.5 text-xs font-semibold text-white hover:bg-white/20 whitespace-nowrap shrink-0 transition-colors"
            >
              {projectionMode ? (
                <>
                  <Minimize2 className="h-4 w-4" aria-hidden="true" />
                  Control Split
                </>
              ) : (
                <>
                  <Maximize2 className="h-4 w-4" aria-hidden="true" />
                  Stage View
                </>
              )}
            </button>
          </div>
        </div>
      </section>

      {/* MAIN LIVE STAGE + HOST CONTROL CONSOLE */}
      <div
        className={`grid grid-cols-1 gap-6 ${
          projectionMode ? '' : 'lg:grid-cols-12'
        }`}
      >
        {/* PRESENTATION VIEWPORT (QUESTION OR DYNAMIC LEADERBOARD) */}
        <div className={projectionMode ? 'space-y-4' : 'lg:col-span-8 space-y-4'}>
          {/* Non-interrupting timer reminder while Leaderboard is projected */}
          {liveState.displayLeaderboard && liveState.stage === 'QUESTION_LIVE' && currentQuestion && (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-teal-200 bg-teal-50 px-4 py-2.5 text-xs text-teal-950">
              <span>
                Active session continues uninterrupted in background: Q
                {liveState.currentQuestionIndex + 1} · Timer{' '}
                <strong className="font-mono tabular-nums">{formatSecondsClock(remainingMs)}</strong>{' '}
                · Submitted: <strong className="font-mono tabular-nums">{submittedCount}</strong>
              </span>
              <button
                type="button"
                onClick={() => void sendAction('TOGGLE_LEADERBOARD', { display: false })}
                className="font-semibold underline hover:no-underline"
              >
                Return to Question
              </button>
            </div>
          )}

          {liveState.displayLeaderboard ? (
            <DynamicLeaderboardView
              quizTitle={snapshot.quiz.title}
              entries={snapshot.leaderboard}
              leaderboardVersion={liveState.leaderboardVersion}
              visibleLimit={liveState.leaderboardVisibleLimit}
              onChangeVisibleLimit={(limit) =>
                void sendAction('TOGGLE_LEADERBOARD', {
                  display: true,
                  leaderboardVisibleLimit: limit,
                })
              }
              isHostView={true}
              projectionMode={projectionMode}
              subtitle={
                liveState.participantCanViewLeaderboard
                  ? 'Visible on presentation screen and connected participant devices'
                  : 'Visible on Host / Presentation screen only (hidden from participant devices)'
              }
            />
          ) : liveState.stage === 'WAITING_ROOM' ? (
            /* WAITING ROOM STAGE */
            <section className="rounded-xl border border-slate-200 bg-white p-6 sm:p-8 space-y-6">
              <div className="space-y-2">
                <p className="text-xs font-semibold text-teal-900">
                  {isLive ? 'Live Session Active · Waiting Room' : 'Pre-Live Readiness & Waiting Room'}
                </p>
                <h3 className="font-display text-2xl font-bold text-slate-900 sm:text-3xl">
                  {snapshot.quiz.title}
                </h3>
                <p className="text-sm text-slate-600 max-w-2xl">
                  {snapshot.quiz.shortDescription ||
                    'Host-controlled synchronized live quiz. Participants remain in the waiting room until you start the session and release Question 1.'}
                </p>
              </div>

              <div className="grid grid-cols-2 gap-4 rounded-xl border border-slate-200 bg-slate-50 p-4 sm:grid-cols-4 text-xs">
                <div>
                  <span className="text-slate-500 block">Questions Prepared</span>
                  <span className="font-mono text-xl font-bold tabular-nums text-slate-900">
                    {totalQuestions}
                  </span>
                </div>
                <div>
                  <span className="text-slate-500 block">Registered</span>
                  <span className="font-mono text-xl font-bold tabular-nums text-slate-900">
                    {snapshot.registeredParticipantCount}
                  </span>
                </div>
                <div>
                  <span className="text-slate-500 block">Connected Now</span>
                  <span className="font-mono text-xl font-bold tabular-nums text-teal-900">
                    {snapshot.connectedParticipantCount}
                  </span>
                </div>
                <div>
                  <span className="text-slate-500 block">Readiness Checks</span>
                  <span
                    className={`font-mono text-xl font-bold tabular-nums ${
                      readiness.isLaunchable ? 'text-emerald-800' : 'text-amber-700'
                    }`}
                  >
                    {readiness.passedMandatory}/{readiness.totalMandatory}
                  </span>
                </div>
              </div>

              {!readiness.isLaunchable && (
                <div className="rounded-lg border border-amber-200 bg-amber-50 p-4 space-y-2 text-xs">
                  <p className="font-semibold text-amber-950">
                    Complete mandatory readiness checks before starting:
                  </p>
                  <ul className="space-y-1 text-amber-900">
                    {readiness.checks
                      .filter((c) => c.mandatory && !c.passed)
                      .map((c) => (
                        <li key={c.key} className="flex items-center gap-2">
                          <XCircle className="h-3.5 w-3.5 shrink-0 text-red-600" aria-hidden="true" />
                          <span>
                            {c.label}: {c.detail}
                          </span>
                        </li>
                      ))}
                  </ul>
                </div>
              )}

              <div className="flex flex-wrap items-center gap-3 pt-2">
                {isWaitingToStart ? (
                  <button
                    type="button"
                    disabled={!readiness.isLaunchable || busyAction === 'START_LIVE_QUIZ'}
                    onClick={() =>
                      void sendAction(
                        'START_LIVE_QUIZ',
                        {},
                        'Live quiz started! Connected participants are synced — click Release Question 1 when ready.'
                      )
                    }
                    className="inline-flex min-h-[48px] items-center gap-2 rounded-xl bg-teal-900 px-6 text-sm font-bold text-white hover:bg-teal-800 disabled:opacity-40"
                  >
                    <Play className="h-4 w-4" aria-hidden="true" />
                    Start Live Quiz
                  </button>
                ) : (
                  <button
                    type="button"
                    disabled={totalQuestions === 0 || busyAction === 'RELEASE_QUESTION'}
                    onClick={() =>
                      void sendAction(
                        'RELEASE_QUESTION',
                        { questionIndex: 0 },
                        'Question 1 released simultaneously to all connected participant devices.'
                      )
                    }
                    className="inline-flex min-h-[48px] items-center gap-2 rounded-xl bg-teal-900 px-6 text-sm font-bold text-white hover:bg-teal-800 disabled:opacity-40"
                  >
                    <Play className="h-4 w-4" aria-hidden="true" />
                    Release Question 1
                  </button>
                )}
              </div>
            </section>
          ) : liveState.stage === 'SESSION_ENDED' ? (
            /* SESSION ENDED STAGE */
            <section className="rounded-xl border border-slate-200 bg-white p-6 sm:p-8 space-y-5">
              <div className="flex items-center gap-2 text-emerald-800 text-xs font-semibold">
                <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
                <span>Live Quiz Completed · Final Rankings Calculated</span>
              </div>
              <h3 className="font-display text-2xl font-bold text-slate-900">
                Final Results Submitted for Administrator Approval
              </h3>
              <p className="text-sm text-slate-600">
                All responses are locked and final scores have been computed with deterministic
                tie-breakers. Approval status:{' '}
                <strong className="text-slate-900">
                  {snapshot.quiz.resultApprovalStatus.replace(/_/g, ' ')}
                </strong>
                .
              </p>
              <div className="flex flex-wrap gap-3">
                <button
                  type="button"
                  onClick={() => void sendAction('TOGGLE_LEADERBOARD', { display: true })}
                  className="inline-flex min-h-[46px] items-center gap-2 rounded-xl bg-amber-600 px-5 text-sm font-bold text-white hover:bg-amber-700"
                >
                  <Trophy className="h-4 w-4" aria-hidden="true" />
                  Display Final Leaderboard
                </button>
                <button
                  type="button"
                  disabled={exportingCsv}
                  onClick={async () => {
                    setExportingCsv(true);
                    try {
                      const slug =
                        snapshot.quiz.title
                          .toLowerCase()
                          .replace(/[^a-z0-9]+/g, '-')
                          .replace(/^-+|-+$/g, '')
                          .slice(0, 48) || snapshot.quiz.id;
                      await downloadAuthenticatedCsv(
                        `/api/qm/quizzes/${snapshot.quiz.id}/results/export.csv`,
                        `imamsn-2026-results-${slug}.csv`
                      );
                      onFeedback('success', 'Rank-wise results CSV exported successfully.');
                    } catch (err) {
                      onFeedback(
                        'error',
                        err instanceof Error ? err.message : 'Failed to export results CSV.'
                      );
                    } finally {
                      setExportingCsv(false);
                    }
                  }}
                  className="inline-flex min-h-[46px] items-center gap-2 rounded-xl border border-teal-700 bg-white px-5 text-sm font-bold text-teal-900 hover:bg-teal-50 disabled:opacity-60"
                >
                  <Download className="h-4 w-4" aria-hidden="true" />
                  {exportingCsv ? 'Exporting CSV...' : 'Export Rank-Wise CSV'}
                </button>
                {onViewResults && (
                  <button
                    type="button"
                    onClick={onViewResults}
                    className="inline-flex min-h-[46px] items-center gap-2 rounded-xl border border-slate-300 bg-white px-5 text-sm font-semibold text-slate-800 hover:bg-slate-50"
                  >
                    View Rank-Wise Result Table
                  </button>
                )}
              </div>
            </section>
          ) : currentQuestion ? (
            /* ACTIVE QUESTION PRESENTATION STAGE */
            <section className="rounded-xl border border-slate-200 bg-white p-6 sm:p-8 space-y-6">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 pb-4">
                <div className="text-xs text-slate-600">
                  <span className="font-mono font-bold text-slate-900">
                    Question {liveState.currentQuestionIndex + 1} of {totalQuestions}
                  </span>
                  <span aria-hidden="true"> · </span>
                  <span className="font-mono">+{currentQuestion.marks} marks</span>
                  {snapshot.quiz.config.scoring.timeBonusEnabled && (
                    <>
                      <span aria-hidden="true"> · </span>
                      <span>Time Bonus Active</span>
                    </>
                  )}
                  {snapshot.quiz.config.scoring.negativeMarkingEnabled && (
                    <>
                      <span aria-hidden="true"> · </span>
                      <span>−{snapshot.quiz.config.scoring.negativeMarkValue} wrong</span>
                    </>
                  )}
                </div>

                <div className="flex items-center gap-3 font-mono text-xs tabular-nums">
                  <span
                    className={
                      liveState.responsesLocked
                        ? 'font-semibold text-amber-800'
                        : 'font-semibold text-emerald-800'
                    }
                  >
                    {liveState.answerRevealed
                      ? 'Answer Revealed'
                      : liveState.responsesLocked
                        ? 'Responses Locked'
                        : liveState.timerStatus === 'PAUSED'
                          ? 'Timer Paused'
                          : 'Accepting Responses'}
                  </span>
                  <span aria-hidden="true" className="text-slate-300">
                    |
                  </span>
                  <span className="font-bold text-slate-900 text-sm">
                    {formatSecondsClock(remainingMs)}
                  </span>
                </div>
              </div>

              <h3
                className={`font-display font-bold leading-snug text-slate-900 ${
                  projectionMode ? 'text-2xl sm:text-3xl' : 'text-lg sm:text-2xl'
                }`}
              >
                {currentQuestion.stem}
              </h3>

              {currentQuestion.imageUrl && (
                <div className="overflow-hidden rounded-lg border border-slate-200 bg-slate-50 p-3">
                  <img
                    src={currentQuestion.imageUrl}
                    alt="Question clinical figure"
                    referrerPolicy="no-referrer"
                    className="mx-auto max-h-72 object-contain"
                  />
                </div>
              )}

              {/* 4 Answer Options + Live Response Distribution (WITHOUT leaking correct answer before reveal) */}
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                {currentQuestion.options.map((optText, idx) => {
                  const count = snapshot.currentDistribution?.optionCounts[idx] ?? 0;
                  const pct = snapshot.currentDistribution?.optionPercentages[idx] ?? 0;
                  const isCorrect =
                    liveState.answerRevealed && idx === currentQuestion.correctOptionIndex;

                  return (
                    <div
                      key={idx}
                      className={`relative overflow-hidden rounded-xl border p-4 transition-colors ${
                        isCorrect
                          ? 'border-emerald-600 bg-emerald-50/70'
                          : 'border-slate-200 bg-slate-50/50'
                      }`}
                    >
                      {/* Subtle distribution fill bar */}
                      <div
                        aria-hidden="true"
                        style={{ width: `${pct}%` }}
                        className={`pointer-events-none absolute inset-y-0 left-0 transition-all duration-200 ${
                          isCorrect ? 'bg-emerald-200/50' : 'bg-teal-900/8'
                        }`}
                      />
                      <div className="relative flex items-start justify-between gap-3">
                        <div className="flex items-start gap-3">
                          <span
                            className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-md font-mono text-xs font-bold ${
                              isCorrect
                                ? 'bg-emerald-700 text-white'
                                : 'border border-slate-300 bg-white text-slate-800'
                            }`}
                          >
                            {String.fromCharCode(65 + idx)}
                          </span>
                          <span
                            className={`font-medium text-slate-900 leading-snug ${
                              projectionMode ? 'text-lg' : 'text-sm sm:text-base'
                            }`}
                          >
                            {optText}
                          </span>
                        </div>
                        <div className="text-right font-mono text-xs tabular-nums shrink-0">
                          <span className="font-bold text-slate-900">{count}</span>
                          <span className="block text-[11px] text-slate-500">{pct}%</span>
                        </div>
                      </div>
                      {isCorrect && (
                        <p className="relative mt-2 flex items-center gap-1 text-xs font-semibold text-emerald-800">
                          <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                          Correct Answer
                        </p>
                      )}
                    </div>
                  );
                })}
              </div>

              {/* Explanation Panel when revealed & visible */}
              {liveState.answerRevealed && liveState.explanationVisible && (
                <div className="rounded-xl border border-teal-200 bg-teal-50/60 p-4 space-y-1">
                  <p className="text-xs font-semibold text-teal-900">Clinical Explanation</p>
                  <p className="text-sm leading-relaxed text-slate-800">
                    {currentQuestion.explanation || 'No explanation provided for this question.'}
                  </p>
                </div>
              )}
            </section>
          ) : null}
        </div>

        {/* HOST CONTROL CONSOLE (RIGHT SIDEBAR) */}
        {!projectionMode && (
          <aside className="lg:col-span-4 space-y-4">
            {/* 1. Question Progression & Reveal Controls */}
            <section className="rounded-xl border border-slate-200 bg-white p-5 space-y-4">
              <h3 className="font-display text-sm font-bold text-slate-900">
                Host Question Controls
              </h3>

              {/* Primary Next / Release Action */}
              <div className="space-y-2.5">
                {isWaitingToStart && (
                  <button
                    type="button"
                    disabled={!readiness.isLaunchable || busyAction !== null}
                    onClick={() =>
                      void sendAction(
                        'START_LIVE_QUIZ',
                        {},
                        'Live session started. Release Question 1 when ready.'
                      )
                    }
                    className="inline-flex min-h-[44px] w-full items-center justify-center gap-2 rounded-lg bg-teal-900 px-4 text-xs font-semibold text-white hover:bg-teal-800 disabled:opacity-40"
                  >
                    <Play className="h-4 w-4" aria-hidden="true" />
                    Start Live Quiz
                  </button>
                )}

                {isLive && liveState.currentQuestionIndex < 0 && (
                  <button
                    type="button"
                    disabled={totalQuestions === 0 || busyAction !== null}
                    onClick={() =>
                      void sendAction(
                        'RELEASE_QUESTION',
                        { questionIndex: 0 },
                        'Question 1 released to all participants.'
                      )
                    }
                    className="inline-flex min-h-[44px] w-full items-center justify-center gap-2 rounded-lg bg-teal-900 px-4 text-xs font-semibold text-white hover:bg-teal-800 disabled:opacity-40"
                  >
                    <Play className="h-4 w-4" aria-hidden="true" />
                    Release Current Question (Q1)
                  </button>
                )}

                {isLive && liveState.currentQuestionIndex >= 0 && (
                  <div className="grid grid-cols-2 gap-2">
                    <button
                      type="button"
                      disabled={liveState.responsesLocked || busyAction !== null}
                      onClick={() =>
                        void sendAction('LOCK_RESPONSES', {}, 'Responses locked for current question.')
                      }
                      className="inline-flex min-h-[42px] items-center justify-center gap-1.5 rounded-lg border border-amber-300 bg-amber-50 px-3 text-xs font-semibold text-amber-950 hover:bg-amber-100 disabled:opacity-40"
                    >
                      <Lock className="h-3.5 w-3.5" aria-hidden="true" />
                      Lock Responses
                    </button>

                    <button
                      type="button"
                      disabled={liveState.answerRevealed || busyAction !== null}
                      onClick={() =>
                        void sendAction(
                          'REVEAL_ANSWER',
                          { showExplanation: true },
                          'Correct answer revealed.'
                        )
                      }
                      className="inline-flex min-h-[42px] items-center justify-center gap-1.5 rounded-lg border border-emerald-300 bg-emerald-50 px-3 text-xs font-semibold text-emerald-950 hover:bg-emerald-100 disabled:opacity-40"
                    >
                      <Eye className="h-3.5 w-3.5" aria-hidden="true" />
                      Reveal Answer
                    </button>

                    <button
                      type="button"
                      disabled={!hasNextQuestion || busyAction !== null}
                      onClick={() =>
                        void sendAction(
                          'NEXT_QUESTION',
                          {},
                          `Released Question ${liveState.currentQuestionIndex + 2} to all connected devices.`
                        )
                      }
                      className="col-span-2 inline-flex min-h-[44px] items-center justify-center gap-2 rounded-lg bg-teal-900 px-4 text-xs font-semibold text-white hover:bg-teal-800 disabled:opacity-40"
                    >
                      <SkipForward className="h-4 w-4" aria-hidden="true" />
                      {hasNextQuestion
                        ? `Next Question (Release Q${liveState.currentQuestionIndex + 2})`
                        : 'Final Question Reached'}
                    </button>

                    <button
                      type="button"
                      disabled={busyAction !== null}
                      onClick={() =>
                        void sendAction(
                          'TOGGLE_EXPLANATION',
                          { visible: !liveState.explanationVisible }
                        )
                      }
                      className="inline-flex min-h-[40px] items-center justify-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                    >
                      {liveState.explanationVisible ? (
                        <>
                          <EyeOff className="h-3.5 w-3.5" aria-hidden="true" />
                          Hide Explanation
                        </>
                      ) : (
                        <>
                          <Eye className="h-3.5 w-3.5" aria-hidden="true" />
                          Display Explanation
                        </>
                      )}
                    </button>

                    <button
                      type="button"
                      disabled={busyAction !== null}
                      onClick={() =>
                        void sendAction('SKIP_QUESTION', {}, 'Question skipped.')
                      }
                      className="inline-flex min-h-[40px] items-center justify-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                    >
                      <SkipForward className="h-3.5 w-3.5" aria-hidden="true" />
                      Skip Question
                    </button>
                  </div>
                )}
              </div>

              {/* Timer Controls */}
              {!isEnded && (
                <div className="border-t border-slate-200 pt-4 space-y-3">
                  <div className="flex items-center justify-between">
                    <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-700">
                      <Timer className="h-3.5 w-3.5 text-teal-900" aria-hidden="true" />
                      Question Timer
                    </span>
                    <span className="font-mono text-xs text-slate-500">
                      {liveState.timerStatus}
                    </span>
                  </div>

                  <div className="flex items-center gap-2">
                    <input
                      type="number"
                      min={5}
                      max={600}
                      aria-label="Question time limit in seconds"
                      value={timeLimitDraft}
                      onChange={(e) => setTimeLimitDraft(e.target.value)}
                      className="w-24 min-h-[38px] rounded-lg border border-slate-300 px-2.5 font-mono text-xs"
                    />
                    <span className="text-xs text-slate-500">sec</span>
                    <button
                      type="button"
                      disabled={busyAction !== null}
                      onClick={() =>
                        void sendAction(
                          'SET_QUESTION_TIME_LIMIT',
                          { timeLimitSeconds: Number(timeLimitDraft) || 45 },
                          'Question timer updated.'
                        )
                      }
                      className="ml-auto min-h-[38px] rounded-lg border border-slate-300 bg-white px-3 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                    >
                      Apply Limit
                    </button>
                  </div>

                  {currentQuestion && isLive && (
                    <div className="grid grid-cols-3 gap-2">
                      <button
                        type="button"
                        disabled={busyAction !== null}
                        onClick={() =>
                          void sendAction('START_TIMER', {
                            timeLimitSeconds: Number(timeLimitDraft) || liveState.questionTimeLimitSeconds,
                          })
                        }
                        className="inline-flex min-h-[38px] items-center justify-center gap-1 rounded-lg border border-slate-300 bg-white px-2 text-xs font-semibold text-slate-800 hover:bg-slate-50"
                      >
                        <Clock className="h-3.5 w-3.5" aria-hidden="true" />
                        Start
                      </button>
                      <button
                        type="button"
                        disabled={liveState.timerStatus !== 'RUNNING' || busyAction !== null}
                        onClick={() => void sendAction('PAUSE_TIMER')}
                        className="inline-flex min-h-[38px] items-center justify-center gap-1 rounded-lg border border-slate-300 bg-white px-2 text-xs font-semibold text-slate-800 hover:bg-slate-50 disabled:opacity-40"
                      >
                        <Pause className="h-3.5 w-3.5" aria-hidden="true" />
                        Pause
                      </button>
                      <button
                        type="button"
                        disabled={liveState.timerStatus !== 'PAUSED' || busyAction !== null}
                        onClick={() => void sendAction('RESUME_TIMER')}
                        className="inline-flex min-h-[38px] items-center justify-center gap-1 rounded-lg border border-slate-300 bg-white px-2 text-xs font-semibold text-slate-800 hover:bg-slate-50 disabled:opacity-40"
                      >
                        <Play className="h-3.5 w-3.5" aria-hidden="true" />
                        Resume
                      </button>
                    </div>
                  )}
                </div>
              )}

              {/* Leaderboard Visibility Controls */}
              <div className="border-t border-slate-200 pt-4 space-y-2.5">
                <span className="block text-xs font-semibold text-slate-700">
                  Dynamic Leaderboard Settings
                </span>
                <label className="flex items-start gap-2 text-xs text-slate-700 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={liveState.participantCanViewLeaderboard}
                    onChange={(e) =>
                      void sendAction('TOGGLE_LEADERBOARD', {
                        display: liveState.displayLeaderboard,
                        participantCanViewLeaderboard: e.target.checked,
                      })
                    }
                    className="mt-0.5"
                  />
                  <span>
                    Allow participants to view live leaderboard on their devices when displayed
                  </span>
                </label>
              </div>

              {/* Session Pause / Resume / End */}
              <div className="border-t border-slate-200 pt-4 flex flex-wrap gap-2">
                {isLive && (
                  <button
                    type="button"
                    disabled={busyAction !== null}
                    onClick={() =>
                      void sendAction('PAUSE_SESSION', {}, 'Live session paused.')
                    }
                    className="flex-1 inline-flex min-h-[40px] items-center justify-center gap-1.5 rounded-lg border border-amber-300 bg-amber-50 px-3 text-xs font-semibold text-amber-950 hover:bg-amber-100"
                  >
                    <Pause className="h-3.5 w-3.5" aria-hidden="true" />
                    Pause Session
                  </button>
                )}

                {isPaused && (
                  <button
                    type="button"
                    disabled={busyAction !== null}
                    onClick={() =>
                      void sendAction('RESUME_SESSION', {}, 'Live session resumed.')
                    }
                    className="flex-1 inline-flex min-h-[40px] items-center justify-center gap-1.5 rounded-lg bg-teal-900 px-3 text-xs font-semibold text-white hover:bg-teal-800"
                  >
                    <Play className="h-3.5 w-3.5" aria-hidden="true" />
                    Resume Session
                  </button>
                )}

                {(isLive || isPaused) && (
                  <button
                    type="button"
                    disabled={busyAction !== null}
                    onClick={() => setConfirmEndOpen(true)}
                    className="flex-1 inline-flex min-h-[40px] items-center justify-center gap-1.5 rounded-lg border border-red-300 bg-red-50 px-3 text-xs font-semibold text-red-800 hover:bg-red-100"
                  >
                    <Square className="h-3.5 w-3.5" aria-hidden="true" />
                    End Quiz
                  </button>
                )}
              </div>
            </section>

            {/* 2. Question Queue / Revisit Selector */}
            <section className="rounded-xl border border-slate-200 bg-white p-5 space-y-3">
              <div className="flex items-center justify-between">
                <h3 className="font-display text-sm font-bold text-slate-900">
                  Question Queue ({totalQuestions})
                </h3>
                <span className="text-[11px] text-slate-500">
                  {snapshot.quiz.config.allowRevisiting ? 'Revisit Permitted' : 'No Revisit'}
                </span>
              </div>
              {totalQuestions === 0 ? (
                <p className="text-xs text-slate-500">
                  Add questions in the MCQ Question Editor tab before launching.
                </p>
              ) : (
                <div className="max-h-56 overflow-y-auto divide-y divide-slate-100">
                  {snapshot.questions.map((q, idx) => {
                    const isCurrent = idx === liveState.currentQuestionIndex;
                    const wasReleased = liveState.releasedQuestionIds.includes(q.id);
                    const wasSkipped = liveState.skippedQuestionIds.includes(q.id);
                    const canJump =
                      isLive &&
                      !isCurrent &&
                      (!wasReleased || snapshot.quiz.config.allowRevisiting);

                    return (
                      <div
                        key={q.id}
                        className="flex items-center justify-between gap-2 py-2.5 text-xs"
                      >
                        <div className="min-w-0">
                          <p className="truncate font-semibold text-slate-900">
                            <span className="font-mono text-teal-900 mr-1.5">Q{idx + 1}.</span>
                            {q.stem}
                          </p>
                          <p className="font-mono text-[11px] text-slate-500">
                            {q.timerSeconds}s · +{q.marks}m
                            {isCurrent
                              ? ' · Active'
                              : wasSkipped
                                ? ' · Skipped'
                                : wasReleased
                                  ? ' · Released'
                                  : ' · Queued'}
                          </p>
                        </div>
                        {canJump && (
                          <button
                            type="button"
                            disabled={busyAction !== null}
                            onClick={() =>
                              void sendAction(
                                wasReleased ? 'REVISIT_QUESTION' : 'RELEASE_QUESTION',
                                { questionIndex: idx },
                                `${wasReleased ? 'Revisited' : 'Released'} Question ${idx + 1}.`
                              )
                            }
                            className="inline-flex min-h-[32px] shrink-0 items-center gap-1 rounded-md border border-slate-300 bg-white px-2.5 text-[11px] font-semibold text-slate-700 hover:bg-slate-50"
                          >
                            {wasReleased ? (
                              <>
                                <RotateCcw className="h-3 w-3" aria-hidden="true" />
                                Revisit
                              </>
                            ) : (
                              'Release'
                            )}
                          </button>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </section>

            {/* 3. Live Integrity Alerts Summary */}
            <section className="rounded-xl border border-slate-200 bg-white p-5 space-y-3">
              <div className="flex items-center justify-between">
                <h3 className="inline-flex items-center gap-1.5 font-display text-sm font-bold text-slate-900">
                  <ShieldAlert className="h-4 w-4 text-teal-900" aria-hidden="true" />
                  Live Integrity Monitor
                </h3>
                <span className="inline-flex items-center gap-1 font-mono text-xs text-slate-500">
                  <Users className="h-3.5 w-3.5" aria-hidden="true" />
                  {snapshot.integritySummaries.length}
                </span>
              </div>
              {snapshot.integritySummaries.length === 0 ? (
                <p className="text-xs text-slate-500">
                  Integrity signals appear here once participants join the live room.
                </p>
              ) : (
                <div className="max-h-48 overflow-y-auto divide-y divide-slate-100 text-xs">
                  {snapshot.integritySummaries.map((item) => (
                    <div
                      key={item.sessionId}
                      className="flex items-center justify-between gap-2 py-2"
                    >
                      <div className="min-w-0">
                        <p className="truncate font-semibold text-slate-900">
                          {item.participantName}
                        </p>
                        <p className="font-mono text-[11px] text-slate-500">
                          {item.totalEvents} events ·{' '}
                          <span
                            className={
                              item.riskLevel === 'CRITICAL'
                                ? 'font-bold text-red-700'
                                : item.riskLevel === 'SUSPICIOUS' || item.riskLevel === 'WARNING'
                                  ? 'font-semibold text-amber-800'
                                  : 'text-emerald-800'
                            }
                          >
                            {item.riskLevel}
                          </span>
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => onInspectIntegrity(item.sessionId)}
                        className="shrink-0 font-semibold text-teal-900 underline hover:no-underline"
                      >
                        Review
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </section>
          </aside>
        )}
      </div>

      {/* End Live Quiz Confirmation Modal */}
      {confirmEndOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="end-live-quiz-title"
        >
          <div className="w-full max-w-md rounded-xl border border-slate-200 bg-white p-6 space-y-4 shadow-xl">
            <h3 id="end-live-quiz-title" className="font-display text-lg font-bold text-slate-900">
              End Live Quiz &amp; Finalize Rankings?
            </h3>
            <p className="text-sm text-slate-600">
              This will lock all participant responses, compute final rankings with configured
              tie-breakers, and submit the report to the Administrator for official approval and
              publication.
            </p>
            <div className="flex items-center justify-end gap-3 pt-2">
              <button
                type="button"
                onClick={() => setConfirmEndOpen(false)}
                className="min-h-[42px] rounded-lg border border-slate-300 bg-white px-4 text-xs font-semibold text-slate-700"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={busyAction === 'END_LIVE_QUIZ'}
                onClick={() =>
                  void sendAction(
                    'END_LIVE_QUIZ',
                    {},
                    'Live quiz ended. Final scores calculated and submitted to Administrator for approval.'
                  )
                }
                className="min-h-[42px] rounded-lg bg-red-700 px-5 text-xs font-semibold text-white hover:bg-red-800 disabled:opacity-50"
              >
                {busyAction === 'END_LIVE_QUIZ' ? 'Finalizing...' : 'Confirm End Quiz'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
