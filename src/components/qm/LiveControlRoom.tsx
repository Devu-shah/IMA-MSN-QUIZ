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

  useEffect(() => {
    if (liveState?.questionTimeLimitSeconds) {
      setTimeLimitDraft(String(liveState.questionTimeLimitSeconds));
    }
  }, [liveState?.currentQuestionId, liveState?.questionTimeLimitSeconds]);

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
      if (
        action === 'START_LIVE_QUIZ' ||
        action === 'END_LIVE_QUIZ' ||
        action === 'PAUSE_SESSION' ||
        action === 'RESUME_SESSION'
      ) {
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
      <div className="rounded-sm border border-[#75838A]/30 bg-[#172329] p-10 text-center text-sm text-[#75838A]">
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
        ? 'LIVE · WAITING TO RELEASE Q1'
        : 'WAITING ROOM · STANDBY'
      : liveState.stage === 'QUESTION_LIVE'
        ? `QUESTION ${liveState.currentQuestionIndex + 1} OF ${totalQuestions} · LIVE`
        : liveState.stage === 'RESPONSES_LOCKED'
          ? `QUESTION ${liveState.currentQuestionIndex + 1} · RESPONSES LOCKED`
          : liveState.stage === 'ANSWER_REVEALED'
            ? `QUESTION ${liveState.currentQuestionIndex + 1} · ANSWER REVEALED`
            : 'SESSION ENDED';

  return (
    <div className="space-y-5">
      {lastSyncError && (
        <div
          role="alert"
          className="rounded-sm border border-amber-400/40 bg-amber-950/30 px-4 py-2.5 text-xs font-medium text-amber-200"
        >
          Live Sync Notice: {lastSyncError}
        </div>
      )}

      {/* TOP BROADCAST COMMAND BAR */}
      <section className="relative overflow-hidden rounded-sm border border-[#75838A]/30 bg-[#0C1317] p-4 sm:p-5">
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-x-0 top-0 h-[2px] bg-[#66D6CB]"
        />
        <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
          <div className="space-y-1">
            <div className="flex flex-wrap items-center gap-2 font-mono text-[11px] tracking-[0.12em] uppercase text-[#75838A]">
              <span className="font-semibold text-[#66D6CB]">{stageLabel}</span>
              <span aria-hidden="true">·</span>
              <span>
                SYNC:{' '}
                <strong
                  className={
                    connectionStatus === 'CONNECTED' ? 'text-[#B9D96B]' : 'text-amber-400'
                  }
                >
                  {connectionStatus === 'CONNECTED' ? 'CONNECTED' : connectionStatus}
                </strong>
              </span>
            </div>
            <h2 className="font-display text-xl font-bold uppercase tracking-wide text-[#E8E8DE] sm:text-2xl">
              {snapshot.quiz.title}
            </h2>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <div className="flex items-center gap-5 rounded-sm border border-[#75838A]/30 bg-[#172329] px-4 py-2 text-xs">
              <div>
                <span className="block font-mono text-[10px] tracking-[0.12em] uppercase text-[#75838A]">
                  Connected
                </span>
                <span className="font-mono text-base font-bold tabular-nums text-[#66D6CB]">
                  {snapshot.connectedParticipantCount}
                  <span className="text-xs font-normal text-[#75838A]">
                    /{snapshot.registeredParticipantCount}
                  </span>
                </span>
              </div>
              <div className="h-7 w-px bg-[#75838A]/25" aria-hidden="true" />
              <div>
                <span className="block font-mono text-[10px] tracking-[0.12em] uppercase text-[#75838A]">
                  Submitted
                </span>
                <span className="font-mono text-base font-bold tabular-nums text-[#E8E8DE]">
                  {submittedCount}
                </span>
              </div>
              <div className="h-7 w-px bg-[#75838A]/25" aria-hidden="true" />
              <div>
                <span className="block font-mono text-[10px] tracking-[0.12em] uppercase text-[#75838A]">
                  Countdown
                </span>
                <span
                  className={`font-mono text-lg font-bold tabular-nums ${
                    liveState.timerStatus === 'RUNNING' && remainingMs <= 10_000
                      ? 'text-rose-400'
                      : 'text-[#B9D96B]'
                  }`}
                >
                  {formatSecondsClock(remainingMs)}
                </span>
              </div>
            </div>

            <button
              type="button"
              disabled={busyAction === 'TOGGLE_LEADERBOARD'}
              onClick={() =>
                void sendAction('TOGGLE_LEADERBOARD', {
                  display: !liveState.displayLeaderboard,
                })
              }
              className={`inline-flex min-h-[46px] items-center gap-2 rounded-sm px-5 text-xs font-bold tracking-[0.12em] uppercase transition-colors whitespace-nowrap shrink-0 ${
                liveState.displayLeaderboard
                  ? 'border border-[#75838A]/50 bg-[#172329] text-[#E8E8DE] hover:border-[#66D6CB] hover:text-[#66D6CB]'
                  : 'bg-[#B9D96B] text-[#111B20] hover:bg-[#66D6CB]'
              }`}
            >
              <Trophy className="h-4 w-4" aria-hidden="true" />
              {liveState.displayLeaderboard ? 'Hide Leaderboard' : 'Display Leaderboard'}
            </button>

            <button
              type="button"
              onClick={() => setProjectionMode((v) => !v)}
              aria-label={projectionMode ? 'Exit stage projection view' : 'Expand stage projection view'}
              className="inline-flex min-h-[46px] items-center gap-1.5 rounded-sm border border-[#75838A]/40 bg-[#172329] px-3.5 text-xs font-semibold tracking-[0.1em] uppercase text-[#E8E8DE] hover:border-[#66D6CB] hover:text-[#66D6CB] whitespace-nowrap shrink-0 transition-colors"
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
      <div className={`grid grid-cols-1 gap-6 ${projectionMode ? '' : 'lg:grid-cols-12'}`}>
        <div className={projectionMode ? 'space-y-4' : 'lg:col-span-8 space-y-4'}>
          {liveState.displayLeaderboard && liveState.stage === 'QUESTION_LIVE' && currentQuestion && (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-sm border border-[#66D6CB]/40 bg-[#172329] px-4 py-2.5 text-xs text-[#E8E8DE]">
              <span>
                Active question runs uninterrupted: Q{liveState.currentQuestionIndex + 1} · Timer{' '}
                <strong className="font-mono tabular-nums text-[#66D6CB]">
                  {formatSecondsClock(remainingMs)}
                </strong>{' '}
                · Submitted:{' '}
                <strong className="font-mono tabular-nums text-[#B9D96B]">
                  {submittedCount}
                </strong>
              </span>
              <button
                type="button"
                onClick={() => void sendAction('TOGGLE_LEADERBOARD', { display: false })}
                className="font-semibold text-[#66D6CB] underline hover:no-underline"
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
            <section className="rounded-sm border border-[#75838A]/30 bg-[#172329] p-6 sm:p-8 space-y-6">
              <div className="space-y-2">
                <p className="font-mono text-[11px] font-semibold tracking-[0.14em] uppercase text-[#66D6CB]">
                  {isLive ? 'Live Session Active · Waiting Room' : 'Pre-Live Readiness & Waiting Room'}
                </p>
                <h3 className="font-display text-2xl font-bold uppercase tracking-wide text-[#E8E8DE] sm:text-3xl">
                  {snapshot.quiz.title}
                </h3>
                <p className="text-sm text-[#A6B1B6] max-w-2xl leading-relaxed">
                  {snapshot.quiz.shortDescription ||
                    'Host-controlled synchronized live quiz. Participants remain in the waiting room until you start the session and release Question 1.'}
                </p>
              </div>

              <div className="grid grid-cols-2 gap-px rounded-sm border border-[#75838A]/30 bg-[#75838A]/25 sm:grid-cols-4 text-xs">
                <div className="bg-[#111B20] p-4">
                  <span className="font-mono text-[10px] tracking-[0.12em] uppercase text-[#75838A] block">
                    Questions Prepared
                  </span>
                  <span className="mt-1 block font-mono text-xl font-bold tabular-nums text-[#E8E8DE]">
                    {totalQuestions}
                  </span>
                </div>
                <div className="bg-[#111B20] p-4">
                  <span className="font-mono text-[10px] tracking-[0.12em] uppercase text-[#75838A] block">
                    Registered
                  </span>
                  <span className="mt-1 block font-mono text-xl font-bold tabular-nums text-[#E8E8DE]">
                    {snapshot.registeredParticipantCount}
                  </span>
                </div>
                <div className="bg-[#111B20] p-4">
                  <span className="font-mono text-[10px] tracking-[0.12em] uppercase text-[#75838A] block">
                    Connected Now
                  </span>
                  <span className="mt-1 block font-mono text-xl font-bold tabular-nums text-[#66D6CB]">
                    {snapshot.connectedParticipantCount}
                  </span>
                </div>
                <div className="bg-[#111B20] p-4">
                  <span className="font-mono text-[10px] tracking-[0.12em] uppercase text-[#75838A] block">
                    Readiness Checks
                  </span>
                  <span
                    className={`mt-1 block font-mono text-xl font-bold tabular-nums ${
                      readiness.isLaunchable ? 'text-[#B9D96B]' : 'text-amber-400'
                    }`}
                  >
                    {readiness.passedMandatory}/{readiness.totalMandatory}
                  </span>
                </div>
              </div>

              {!readiness.isLaunchable && (
                <div className="rounded-sm border border-amber-400/40 bg-amber-950/25 p-4 space-y-2 text-xs">
                  <p className="font-semibold text-amber-200">
                    Complete mandatory readiness checks before starting:
                  </p>
                  <ul className="space-y-1 text-amber-100/90">
                    {readiness.checks
                      .filter((c) => c.mandatory && !c.passed)
                      .map((c) => (
                        <li key={c.key} className="flex items-center gap-2">
                          <XCircle className="h-3.5 w-3.5 shrink-0 text-rose-400" aria-hidden="true" />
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
                    className="inline-flex min-h-[48px] items-center gap-2 rounded-sm bg-[#B9D96B] px-6 text-xs font-bold tracking-[0.12em] uppercase text-[#111B20] hover:bg-[#66D6CB] disabled:opacity-40 transition-colors"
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
                    className="inline-flex min-h-[48px] items-center gap-2 rounded-sm bg-[#B9D96B] px-6 text-xs font-bold tracking-[0.12em] uppercase text-[#111B20] hover:bg-[#66D6CB] disabled:opacity-40 transition-colors"
                  >
                    <Play className="h-4 w-4" aria-hidden="true" />
                    Release Question 1
                  </button>
                )}
              </div>
            </section>
          ) : liveState.stage === 'SESSION_ENDED' ? (
            <section className="rounded-sm border border-[#75838A]/30 bg-[#172329] p-6 sm:p-8 space-y-5">
              <div className="flex items-center gap-2 font-mono text-[11px] font-semibold tracking-[0.12em] uppercase text-[#B9D96B]">
                <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
                <span>Live Quiz Completed · Final Rankings Calculated</span>
              </div>
              <h3 className="font-display text-2xl font-bold uppercase tracking-wide text-[#E8E8DE]">
                Final Results Submitted for Administrator Approval
              </h3>
              <p className="text-sm text-[#A6B1B6] leading-relaxed">
                All responses are locked and final scores have been computed with deterministic
                tie-breakers. Approval status:{' '}
                <strong className="font-mono text-[#E8E8DE]">
                  {snapshot.quiz.resultApprovalStatus.replace(/_/g, ' ')}
                </strong>
                .
              </p>
              <div className="flex flex-wrap gap-3">
                <button
                  type="button"
                  onClick={() => void sendAction('TOGGLE_LEADERBOARD', { display: true })}
                  className="inline-flex min-h-[46px] items-center gap-2 rounded-sm bg-[#B9D96B] px-5 text-xs font-bold tracking-[0.12em] uppercase text-[#111B20] hover:bg-[#66D6CB] transition-colors"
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
                  className="inline-flex min-h-[46px] items-center gap-2 rounded-sm border border-[#66D6CB]/50 bg-[#111B20] px-5 text-xs font-bold tracking-[0.1em] uppercase text-[#66D6CB] hover:bg-[#66D6CB]/10 disabled:opacity-60 transition-colors"
                >
                  <Download className="h-4 w-4" aria-hidden="true" />
                  {exportingCsv ? 'Exporting CSV...' : 'Export Rank-Wise CSV'}
                </button>
                {onViewResults && (
                  <button
                    type="button"
                    onClick={onViewResults}
                    className="inline-flex min-h-[46px] items-center gap-2 rounded-sm border border-[#75838A]/40 bg-[#111B20] px-5 text-xs font-semibold tracking-[0.1em] uppercase text-[#E8E8DE] hover:border-[#E8E8DE] transition-colors"
                  >
                    View Rank-Wise Result Table
                  </button>
                )}
              </div>
            </section>
          ) : currentQuestion ? (
            <section className="rounded-sm border border-[#75838A]/30 bg-[#172329] p-6 sm:p-8 space-y-6">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#75838A]/25 pb-4">
                <div className="font-mono text-xs text-[#A6B1B6]">
                  <span className="font-bold text-[#E8E8DE]">
                    Question {liveState.currentQuestionIndex + 1} of {totalQuestions}
                  </span>
                  <span aria-hidden="true"> · </span>
                  <span className="text-[#66D6CB]">+{currentQuestion.marks} marks</span>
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
                        ? 'font-semibold text-amber-400'
                        : 'font-semibold text-[#B9D96B]'
                    }
                  >
                    {liveState.answerRevealed
                      ? 'ANSWER REVEALED'
                      : liveState.responsesLocked
                        ? 'RESPONSES LOCKED'
                        : liveState.timerStatus === 'PAUSED'
                          ? 'TIMER PAUSED'
                          : 'ACCEPTING RESPONSES'}
                  </span>
                  <span aria-hidden="true" className="text-[#75838A]">
                    |
                  </span>
                  <span className="font-bold text-[#E8E8DE] text-sm">
                    {formatSecondsClock(remainingMs)}
                  </span>
                </div>
              </div>

              <h3
                className={`font-display font-bold leading-snug text-[#E8E8DE] ${
                  projectionMode ? 'text-2xl sm:text-3xl' : 'text-xl sm:text-2xl'
                }`}
              >
                {currentQuestion.stem}
              </h3>

              {currentQuestion.imageUrl && (
                <div className="overflow-hidden rounded-sm border border-[#75838A]/30 bg-[#0C1317] p-3">
                  <img
                    src={currentQuestion.imageUrl}
                    alt="Question clinical figure"
                    referrerPolicy="no-referrer"
                    className="mx-auto max-h-72 object-contain"
                  />
                </div>
              )}

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                {currentQuestion.options.map((optText, idx) => {
                  const count = snapshot.currentDistribution?.optionCounts[idx] ?? 0;
                  const pct = snapshot.currentDistribution?.optionPercentages[idx] ?? 0;
                  const isCorrect =
                    liveState.answerRevealed && idx === currentQuestion.correctOptionIndex;

                  return (
                    <div
                      key={idx}
                      className={`relative overflow-hidden rounded-sm border p-4 transition-colors ${
                        isCorrect
                          ? 'border-[#B9D96B] bg-[#B9D96B]/12'
                          : 'border-[#75838A]/30 bg-[#111B20]'
                      }`}
                    >
                      <div
                        aria-hidden="true"
                        style={{ width: `${pct}%` }}
                        className={`pointer-events-none absolute inset-y-0 left-0 transition-all duration-200 ${
                          isCorrect ? 'bg-[#B9D96B]/20' : 'bg-[#66D6CB]/10'
                        }`}
                      />
                      <div className="relative flex items-start justify-between gap-3">
                        <div className="flex items-start gap-3">
                          <span
                            className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-sm font-mono text-xs font-bold ${
                              isCorrect
                                ? 'bg-[#B9D96B] text-[#111B20]'
                                : 'border border-[#75838A]/40 bg-[#172329] text-[#E8E8DE]'
                            }`}
                          >
                            {String.fromCharCode(65 + idx)}
                          </span>
                          <span
                            className={`font-medium text-[#E8E8DE] leading-snug ${
                              projectionMode ? 'text-lg' : 'text-sm sm:text-base'
                            }`}
                          >
                            {optText}
                          </span>
                        </div>
                        <div className="text-right font-mono text-xs tabular-nums shrink-0">
                          <span className="font-bold text-[#E8E8DE]">{count}</span>
                          <span className="block text-[11px] text-[#75838A]">{pct}%</span>
                        </div>
                      </div>
                      {isCorrect && (
                        <p className="relative mt-2 flex items-center gap-1 text-xs font-semibold text-[#B9D96B]">
                          <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                          Correct Answer
                        </p>
                      )}
                    </div>
                  );
                })}
              </div>

              {liveState.answerRevealed && liveState.explanationVisible && (
                <div className="rounded-sm border border-[#66D6CB]/35 bg-[#111B20] p-4 space-y-1">
                  <p className="font-mono text-[11px] font-semibold tracking-[0.12em] uppercase text-[#66D6CB]">
                    Clinical Explanation
                  </p>
                  <p className="text-sm leading-relaxed text-[#E8E8DE]">
                    {currentQuestion.explanation || 'No explanation provided for this question.'}
                  </p>
                </div>
              )}
            </section>
          ) : null}
        </div>

        {/* HOST CONTROL CONSOLE */}
        {!projectionMode && (
          <aside className="lg:col-span-4 space-y-4">
            <section className="rounded-sm border border-[#75838A]/30 bg-[#172329] p-5 space-y-4">
              <h3 className="font-display text-base font-bold uppercase tracking-wide text-[#E8E8DE]">
                Host Question Controls
              </h3>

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
                    className="inline-flex min-h-[44px] w-full items-center justify-center gap-2 rounded-sm bg-[#B9D96B] px-4 text-xs font-bold tracking-[0.12em] uppercase text-[#111B20] hover:bg-[#66D6CB] disabled:opacity-40 transition-colors"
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
                    className="inline-flex min-h-[44px] w-full items-center justify-center gap-2 rounded-sm bg-[#B9D96B] px-4 text-xs font-bold tracking-[0.12em] uppercase text-[#111B20] hover:bg-[#66D6CB] disabled:opacity-40 transition-colors"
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
                      className="inline-flex min-h-[42px] items-center justify-center gap-1.5 rounded-sm border border-amber-400/40 bg-amber-950/30 px-3 text-xs font-semibold text-amber-200 hover:bg-amber-950/50 disabled:opacity-40 transition-colors"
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
                      className="inline-flex min-h-[42px] items-center justify-center gap-1.5 rounded-sm border border-[#66D6CB]/40 bg-[#111B20] px-3 text-xs font-semibold text-[#66D6CB] hover:bg-[#66D6CB]/10 disabled:opacity-40 transition-colors"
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
                      className="col-span-2 inline-flex min-h-[44px] items-center justify-center gap-2 rounded-sm bg-[#B9D96B] px-4 text-xs font-bold tracking-[0.1em] uppercase text-[#111B20] hover:bg-[#66D6CB] disabled:opacity-40 transition-colors"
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
                        void sendAction('TOGGLE_EXPLANATION', {
                          visible: !liveState.explanationVisible,
                        })
                      }
                      className="inline-flex min-h-[40px] items-center justify-center gap-1.5 rounded-sm border border-[#75838A]/35 bg-[#111B20] px-3 text-xs font-semibold text-[#E8E8DE] hover:border-[#66D6CB] transition-colors"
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
                      className="inline-flex min-h-[40px] items-center justify-center gap-1.5 rounded-sm border border-[#75838A]/35 bg-[#111B20] px-3 text-xs font-semibold text-[#E8E8DE] hover:border-[#66D6CB] transition-colors"
                    >
                      <SkipForward className="h-3.5 w-3.5" aria-hidden="true" />
                      Skip Question
                    </button>
                  </div>
                )}
              </div>

              {!isEnded && (
                <div className="border-t border-[#75838A]/25 pt-4 space-y-3">
                  <div className="flex items-center justify-between">
                    <span className="inline-flex items-center gap-1.5 font-mono text-[11px] font-semibold tracking-[0.1em] uppercase text-[#A6B1B6]">
                      <Timer className="h-3.5 w-3.5 text-[#66D6CB]" aria-hidden="true" />
                      Question Timer
                    </span>
                    <span className="font-mono text-xs text-[#66D6CB]">{liveState.timerStatus}</span>
                  </div>

                  <div className="flex items-center gap-2">
                    <input
                      type="number"
                      min={5}
                      max={600}
                      aria-label="Question time limit in seconds"
                      value={timeLimitDraft}
                      onChange={(e) => setTimeLimitDraft(e.target.value)}
                      className="w-24 min-h-[40px] rounded-sm border border-[#75838A]/35 bg-[#111B20] px-2.5 font-mono text-xs text-[#E8E8DE] focus:border-[#66D6CB] focus:outline-none"
                    />
                    <span className="font-mono text-xs text-[#75838A]">sec</span>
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
                      className="ml-auto min-h-[40px] rounded-sm border border-[#75838A]/35 bg-[#111B20] px-3 text-xs font-semibold text-[#E8E8DE] hover:border-[#66D6CB] transition-colors"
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
                            timeLimitSeconds:
                              Number(timeLimitDraft) || liveState.questionTimeLimitSeconds,
                          })
                        }
                        className="inline-flex min-h-[38px] items-center justify-center gap-1 rounded-sm border border-[#75838A]/35 bg-[#111B20] px-2 text-xs font-semibold text-[#E8E8DE] hover:border-[#66D6CB] transition-colors"
                      >
                        <Clock className="h-3.5 w-3.5" aria-hidden="true" />
                        Start
                      </button>
                      <button
                        type="button"
                        disabled={liveState.timerStatus !== 'RUNNING' || busyAction !== null}
                        onClick={() => void sendAction('PAUSE_TIMER')}
                        className="inline-flex min-h-[38px] items-center justify-center gap-1 rounded-sm border border-[#75838A]/35 bg-[#111B20] px-2 text-xs font-semibold text-[#E8E8DE] hover:border-[#66D6CB] disabled:opacity-40 transition-colors"
                      >
                        <Pause className="h-3.5 w-3.5" aria-hidden="true" />
                        Pause
                      </button>
                      <button
                        type="button"
                        disabled={liveState.timerStatus !== 'PAUSED' || busyAction !== null}
                        onClick={() => void sendAction('RESUME_TIMER')}
                        className="inline-flex min-h-[38px] items-center justify-center gap-1 rounded-sm border border-[#75838A]/35 bg-[#111B20] px-2 text-xs font-semibold text-[#E8E8DE] hover:border-[#66D6CB] disabled:opacity-40 transition-colors"
                      >
                        <Play className="h-3.5 w-3.5" aria-hidden="true" />
                        Resume
                      </button>
                    </div>
                  )}
                </div>
              )}

              <div className="border-t border-[#75838A]/25 pt-4 space-y-2.5">
                <span className="block font-mono text-[11px] font-semibold tracking-[0.1em] uppercase text-[#A6B1B6]">
                  Dynamic Leaderboard Settings
                </span>
                <label className="flex items-start gap-2 text-xs text-[#E8E8DE] cursor-pointer">
                  <input
                    type="checkbox"
                    checked={liveState.participantCanViewLeaderboard}
                    onChange={(e) =>
                      void sendAction('TOGGLE_LEADERBOARD', {
                        display: liveState.displayLeaderboard,
                        participantCanViewLeaderboard: e.target.checked,
                      })
                    }
                    className="mt-0.5 accent-[#66D6CB]"
                  />
                  <span>
                    Allow participants to view live leaderboard on their devices when displayed
                  </span>
                </label>
              </div>

              <div className="border-t border-[#75838A]/25 pt-4 flex flex-wrap gap-2">
                {isLive && (
                  <button
                    type="button"
                    disabled={busyAction !== null}
                    onClick={() =>
                      void sendAction('PAUSE_SESSION', {}, 'Live session paused.')
                    }
                    className="flex-1 inline-flex min-h-[42px] items-center justify-center gap-1.5 rounded-sm border border-amber-400/40 bg-amber-950/30 px-3 text-xs font-semibold text-amber-200 hover:bg-amber-950/50 transition-colors"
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
                    className="flex-1 inline-flex min-h-[42px] items-center justify-center gap-1.5 rounded-sm bg-[#B9D96B] px-3 text-xs font-bold uppercase text-[#111B20] hover:bg-[#66D6CB] transition-colors"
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
                    className="flex-1 inline-flex min-h-[42px] items-center justify-center gap-1.5 rounded-sm border border-rose-500/40 bg-rose-950/30 px-3 text-xs font-semibold text-rose-200 hover:bg-rose-950/50 transition-colors"
                  >
                    <Square className="h-3.5 w-3.5" aria-hidden="true" />
                    End Quiz
                  </button>
                )}
              </div>
            </section>

            <section className="rounded-sm border border-[#75838A]/30 bg-[#172329] p-5 space-y-3">
              <div className="flex items-center justify-between">
                <h3 className="font-display text-base font-bold uppercase tracking-wide text-[#E8E8DE]">
                  Question Queue ({totalQuestions})
                </h3>
                <span className="font-mono text-[11px] text-[#75838A]">
                  {snapshot.quiz.config.allowRevisiting ? 'Revisit Permitted' : 'No Revisit'}
                </span>
              </div>
              {totalQuestions === 0 ? (
                <p className="text-xs text-[#75838A]">
                  Add questions in the MCQ Question Editor tab before launching.
                </p>
              ) : (
                <div className="max-h-56 overflow-y-auto divide-y divide-[#75838A]/20">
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
                          <p className="truncate font-semibold text-[#E8E8DE]">
                            <span className="font-mono text-[#66D6CB] mr-1.5">Q{idx + 1}.</span>
                            {q.stem}
                          </p>
                          <p className="font-mono text-[11px] text-[#75838A]">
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
                            className="inline-flex min-h-[34px] shrink-0 items-center gap-1 rounded-sm border border-[#75838A]/40 bg-[#111B20] px-2.5 text-[11px] font-semibold text-[#E8E8DE] hover:border-[#66D6CB] hover:text-[#66D6CB] transition-colors"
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

            <section className="rounded-sm border border-[#75838A]/30 bg-[#172329] p-5 space-y-3">
              <div className="flex items-center justify-between">
                <h3 className="inline-flex items-center gap-1.5 font-display text-base font-bold uppercase tracking-wide text-[#E8E8DE]">
                  <ShieldAlert className="h-4 w-4 text-[#66D6CB]" aria-hidden="true" />
                  Live Integrity Monitor
                </h3>
                <span className="inline-flex items-center gap-1 font-mono text-xs text-[#75838A]">
                  <Users className="h-3.5 w-3.5" aria-hidden="true" />
                  {snapshot.integritySummaries.length}
                </span>
              </div>
              {snapshot.integritySummaries.length === 0 ? (
                <p className="text-xs text-[#75838A]">
                  Integrity signals appear here once participants join the live room.
                </p>
              ) : (
                <div className="max-h-48 overflow-y-auto divide-y divide-[#75838A]/20 text-xs">
                  {snapshot.integritySummaries.map((item) => (
                    <div
                      key={item.sessionId}
                      className="flex items-center justify-between gap-2 py-2"
                    >
                      <div className="min-w-0">
                        <p className="truncate font-semibold text-[#E8E8DE]">
                          {item.participantName}
                        </p>
                        <p className="font-mono text-[11px] text-[#75838A]">
                          {item.totalEvents} events ·{' '}
                          <span
                            className={
                              item.riskLevel === 'CRITICAL'
                                ? 'font-bold text-rose-400'
                                : item.riskLevel === 'SUSPICIOUS' || item.riskLevel === 'WARNING'
                                  ? 'font-semibold text-amber-400'
                                  : 'text-[#B9D96B]'
                            }
                          >
                            {item.riskLevel}
                          </span>
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => onInspectIntegrity(item.sessionId)}
                        className="shrink-0 font-mono text-[11px] font-semibold uppercase tracking-wider text-[#66D6CB] underline hover:no-underline"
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
          className="fixed inset-0 z-50 flex items-center justify-center bg-[#0C1317]/80 p-4 backdrop-blur-sm"
          role="dialog"
          aria-modal="true"
          aria-labelledby="end-live-quiz-title"
        >
          <div className="w-full max-w-md rounded-sm border border-[#75838A]/40 bg-[#172329] p-6 space-y-4 shadow-2xl">
            <h3
              id="end-live-quiz-title"
              className="font-display text-xl font-bold uppercase tracking-wide text-[#E8E8DE]"
            >
              End Live Quiz &amp; Finalize Rankings?
            </h3>
            <p className="text-sm text-[#A6B1B6] leading-relaxed">
              This will lock all participant responses, compute final rankings with configured
              tie-breakers, and submit the report to the Administrator for official approval and
              publication.
            </p>
            <div className="flex items-center justify-end gap-3 pt-2">
              <button
                type="button"
                onClick={() => setConfirmEndOpen(false)}
                className="min-h-[42px] rounded-sm border border-[#75838A]/40 bg-[#111B20] px-4 text-xs font-semibold uppercase tracking-wider text-[#E8E8DE] hover:border-[#66D6CB]"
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
                className="min-h-[42px] rounded-sm bg-rose-600 px-5 text-xs font-bold uppercase tracking-wider text-white hover:bg-rose-500 disabled:opacity-50"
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
