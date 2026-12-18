import React, { useEffect, useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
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
import { useAuth } from '../../context/AuthContext';
import { ApiError } from '../../lib/api';
import { useLiveQuizSync } from '../../hooks/useLiveQuizSync';
import { performLiveHostAction } from '../../services/liveQuizService';
import { exportQuizResultsCsv } from '../../services/quizCatalogService';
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
  const { user } = useAuth();
  const { snapshot, connectionStatus, serverOffsetMs, lastSyncError } =
    useLiveQuizSync<LiveHostSnapshot>({
      quizId,
      role: 'HOST',
      enabled: Boolean(quizId),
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
    if (!user) return;
    setBusyAction(action);
    try {
      await performLiveHostAction({
        quizId,
        action,
        body: payload,
        actor: user,
      });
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
      onFeedback(
        'error',
        err instanceof ApiError || err instanceof Error ? err.message : 'Live control action failed.'
      );
    } finally {
      setBusyAction(null);
      setConfirmEndOpen(false);
    }
  };

  if (!snapshot || !liveState) {
    return (
      <div className="rounded-sm border border-[#111B20]/15 bg-white p-10 text-center text-sm text-[#5A6870] dark:border-[#75838A]/30 dark:bg-[#172329] dark:text-[#75838A]">
        Connecting to Live Quiz Control Room...
      </div>
    );
  }

  const totalQuestions = snapshot.questions.length;
  const submittedCount = snapshot.currentDistribution?.totalSubmitted ?? 0;
  const hasNextQuestion = liveState.currentQuestionIndex + 1 < totalQuestions;
  const canRevisitPrevious =
    snapshot.quiz.config.allowRevisiting && liveState.currentQuestionIndex > 0;
  const isWaitingToStart = liveState.status === 'WAITING';
  const isLive = liveState.status === 'LIVE';
  const isPaused = liveState.status === 'PAUSED';
  const isEnded = liveState.status === 'ENDED';
  const hasActiveQuestion = (isLive || isPaused) && liveState.currentQuestionIndex >= 0;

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
          className="rounded-sm border border-amber-500/40 bg-amber-50 px-4 py-2.5 text-xs font-medium text-amber-900 dark:border-amber-400/40 dark:bg-amber-950/30 dark:text-amber-200"
        >
          Live Sync Notice: {lastSyncError}
        </div>
      )}

      {/* TOP BROADCAST STATUS TELEMETRY BAR (Controls live inside the unified Host Control Panel below) */}
      <section className="relative overflow-hidden rounded-sm border border-[#111B20]/15 bg-[#EAECE4] p-4 sm:p-5 dark:border-[#75838A]/30 dark:bg-[#0C1317]">
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-x-0 top-0 h-[2px] bg-[#0F766E] dark:bg-[#66D6CB]"
        />
        <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
          <div className="space-y-1">
            <div className="flex flex-wrap items-center gap-2 font-mono text-[11px] tracking-[0.12em] uppercase text-[#5A6870] dark:text-[#75838A]">
              <span className="font-semibold text-[#0F766E] dark:text-[#66D6CB]">
                {stageLabel}
              </span>
              <span aria-hidden="true">·</span>
              <span>
                SYNC:{' '}
                <strong
                  className={
                    connectionStatus === 'CONNECTED'
                      ? 'text-[#3F6212] dark:text-[#B9D96B]'
                      : 'text-amber-600 dark:text-amber-400'
                  }
                >
                  {connectionStatus === 'CONNECTED' ? 'CONNECTED' : connectionStatus}
                </strong>
              </span>
            </div>
            <h2 className="font-display text-xl font-bold uppercase tracking-wide text-[#111B20] sm:text-2xl dark:text-[#E8E8DE]">
              {snapshot.quiz.title}
            </h2>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <div className="flex items-center gap-5 rounded-sm border border-[#111B20]/15 bg-white px-4 py-2 text-xs dark:border-[#75838A]/30 dark:bg-[#172329]">
              <div>
                <span className="block font-mono text-[10px] tracking-[0.12em] uppercase text-[#5A6870] dark:text-[#75838A]">
                  Connected
                </span>
                <span className="font-mono text-base font-bold tabular-nums text-[#0F766E] dark:text-[#66D6CB]">
                  {snapshot.connectedParticipantCount}
                  <span className="text-xs font-normal text-[#5A6870] dark:text-[#75838A]">
                    /{snapshot.registeredParticipantCount}
                  </span>
                </span>
              </div>
              <div className="h-7 w-px bg-[#111B20]/15 dark:bg-[#75838A]/25" aria-hidden="true" />
              <div>
                <span className="block font-mono text-[10px] tracking-[0.12em] uppercase text-[#5A6870] dark:text-[#75838A]">
                  Submitted
                </span>
                <span className="font-mono text-base font-bold tabular-nums text-[#111B20] dark:text-[#E8E8DE]">
                  {submittedCount}
                </span>
              </div>
              <div className="h-7 w-px bg-[#111B20]/15 dark:bg-[#75838A]/25" aria-hidden="true" />
              <div>
                <span className="block font-mono text-[10px] tracking-[0.12em] uppercase text-[#5A6870] dark:text-[#75838A]">
                  Countdown
                </span>
                <span
                  className={`font-mono text-lg font-bold tabular-nums ${
                    liveState.timerStatus === 'RUNNING' && remainingMs <= 10_000
                      ? 'text-rose-600 dark:text-rose-400'
                      : 'text-[#3F6212] dark:text-[#B9D96B]'
                  }`}
                >
                  {formatSecondsClock(remainingMs)}
                </span>
              </div>
            </div>

            {projectionMode && (
              <button
                type="button"
                onClick={() => setProjectionMode(false)}
                aria-label="Exit stage projection view and return to Host Control Panel"
                className="inline-flex min-h-[46px] items-center gap-1.5 rounded-sm border border-[#111B20]/25 bg-white px-4 text-xs font-semibold tracking-[0.1em] uppercase text-[#111B20] hover:border-[#0F766E] hover:text-[#0F766E] whitespace-nowrap shrink-0 transition-colors dark:border-[#75838A]/40 dark:bg-[#172329] dark:text-[#E8E8DE] dark:hover:border-[#66D6CB] dark:hover:text-[#66D6CB]"
              >
                <Minimize2 className="h-4 w-4" aria-hidden="true" />
                Exit Stage View
              </button>
            )}
          </div>
        </div>
      </section>

      {/* MAIN LIVE STAGE + UNIFIED HOST CONTROL PANEL */}
      <div className={`grid grid-cols-1 gap-6 ${projectionMode ? '' : 'lg:grid-cols-12'}`}>
        <div className={projectionMode ? 'space-y-4' : 'lg:col-span-7 xl:col-span-8 space-y-4'}>
          {liveState.displayLeaderboard && liveState.stage === 'QUESTION_LIVE' && currentQuestion && (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-sm border border-[#0F766E]/35 bg-white px-4 py-2.5 text-xs text-[#111B20] dark:border-[#66D6CB]/40 dark:bg-[#172329] dark:text-[#E8E8DE]">
              <span>
                Active question runs uninterrupted: Q{liveState.currentQuestionIndex + 1} · Timer{' '}
                <strong className="font-mono tabular-nums text-[#0F766E] dark:text-[#66D6CB]">
                  {formatSecondsClock(remainingMs)}
                </strong>{' '}
                · Submitted:{' '}
                <strong className="font-mono tabular-nums text-[#3F6212] dark:text-[#B9D96B]">
                  {submittedCount}
                </strong>
              </span>
              <button
                type="button"
                onClick={() => void sendAction('TOGGLE_LEADERBOARD', { display: false })}
                className="font-semibold text-[#0F766E] underline hover:no-underline dark:text-[#66D6CB]"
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
            <section className="rounded-sm border border-[#111B20]/15 bg-white p-6 sm:p-8 space-y-6 dark:border-[#75838A]/30 dark:bg-[#172329]">
              <div className="space-y-2">
                <p className="font-mono text-[11px] font-semibold tracking-[0.14em] uppercase text-[#0F766E] dark:text-[#66D6CB]">
                  {isLive ? 'Live Session Active · Waiting Room' : 'Pre-Live Readiness & Waiting Room'}
                </p>
                <h3 className="font-display text-2xl font-bold uppercase tracking-wide text-[#111B20] sm:text-3xl dark:text-[#E8E8DE]">
                  {snapshot.quiz.title}
                </h3>
                <p className="text-sm text-[#3E4D54] max-w-2xl leading-relaxed dark:text-[#A6B1B6]">
                  {snapshot.quiz.shortDescription ||
                    'Host-controlled synchronized live quiz. Use the Host Control Panel to start the session and release Question 1 to all connected participant devices.'}
                </p>
              </div>

              <div className="grid grid-cols-2 gap-px rounded-sm border border-[#111B20]/15 bg-[#111B20]/12 sm:grid-cols-4 text-xs dark:border-[#75838A]/30 dark:bg-[#75838A]/25">
                <div className="bg-[#F4F5EF] p-4 dark:bg-[#111B20]">
                  <span className="font-mono text-[10px] tracking-[0.12em] uppercase text-[#5A6870] dark:text-[#75838A] block">
                    Questions Prepared
                  </span>
                  <span className="mt-1 block font-mono text-xl font-bold tabular-nums text-[#111B20] dark:text-[#E8E8DE]">
                    {totalQuestions}
                  </span>
                </div>
                <div className="bg-[#F4F5EF] p-4 dark:bg-[#111B20]">
                  <span className="font-mono text-[10px] tracking-[0.12em] uppercase text-[#5A6870] dark:text-[#75838A] block">
                    Registered
                  </span>
                  <span className="mt-1 block font-mono text-xl font-bold tabular-nums text-[#111B20] dark:text-[#E8E8DE]">
                    {snapshot.registeredParticipantCount}
                  </span>
                </div>
                <div className="bg-[#F4F5EF] p-4 dark:bg-[#111B20]">
                  <span className="font-mono text-[10px] tracking-[0.12em] uppercase text-[#5A6870] dark:text-[#75838A] block">
                    Connected Now
                  </span>
                  <span className="mt-1 block font-mono text-xl font-bold tabular-nums text-[#0F766E] dark:text-[#66D6CB]">
                    {snapshot.connectedParticipantCount}
                  </span>
                </div>
                <div className="bg-[#F4F5EF] p-4 dark:bg-[#111B20]">
                  <span className="font-mono text-[10px] tracking-[0.12em] uppercase text-[#5A6870] dark:text-[#75838A] block">
                    Readiness Checks
                  </span>
                  <span
                    className={`mt-1 block font-mono text-xl font-bold tabular-nums ${
                      readiness.isLaunchable
                        ? 'text-[#3F6212] dark:text-[#B9D96B]'
                        : 'text-amber-600 dark:text-amber-400'
                    }`}
                  >
                    {readiness.passedMandatory}/{readiness.totalMandatory}
                  </span>
                </div>
              </div>

              {!readiness.isLaunchable && (
                <div className="rounded-sm border border-amber-500/40 bg-amber-50 p-4 space-y-2 text-xs dark:border-amber-400/40 dark:bg-amber-950/25">
                  <p className="font-semibold text-amber-900 dark:text-amber-200">
                    Complete mandatory readiness checks before starting:
                  </p>
                  <ul className="space-y-1 text-amber-800 dark:text-amber-100/90">
                    {readiness.checks
                      .filter((c) => c.mandatory && !c.passed)
                      .map((c) => (
                        <li key={c.key} className="flex items-center gap-2">
                          <XCircle className="h-3.5 w-3.5 shrink-0 text-rose-600 dark:text-rose-400" aria-hidden="true" />
                          <span>
                            {c.label}: {c.detail}
                          </span>
                        </li>
                      ))}
                  </ul>
                </div>
              )}
            </section>
          ) : liveState.stage === 'SESSION_ENDED' ? (
            <section className="rounded-sm border border-[#111B20]/15 bg-white p-6 sm:p-8 space-y-5 dark:border-[#75838A]/30 dark:bg-[#172329]">
              <div className="flex items-center gap-2 font-mono text-[11px] font-semibold tracking-[0.12em] uppercase text-[#3F6212] dark:text-[#B9D96B]">
                <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
                <span>Live Quiz Completed · Final Rankings Calculated</span>
              </div>
              <h3 className="font-display text-2xl font-bold uppercase tracking-wide text-[#111B20] dark:text-[#E8E8DE]">
                Final Results Submitted for Administrator Approval
              </h3>
              <p className="text-sm text-[#3E4D54] leading-relaxed dark:text-[#A6B1B6]">
                All responses are locked and final scores have been computed with deterministic
                tie-breakers. Approval status:{' '}
                <strong className="font-mono text-[#111B20] dark:text-[#E8E8DE]">
                  {snapshot.quiz.resultApprovalStatus.replace(/_/g, ' ')}
                </strong>
                .
              </p>
              <div className="flex flex-wrap gap-3">
                <button
                  type="button"
                  disabled={exportingCsv}
                  onClick={async () => {
                    if (!user) return;
                    setExportingCsv(true);
                    try {
                      await exportQuizResultsCsv(snapshot.quiz.id, user);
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
                  className="inline-flex min-h-[46px] items-center gap-2 rounded-sm border border-[#0F766E]/45 bg-[#F4F5EF] px-5 text-xs font-bold tracking-[0.1em] uppercase text-[#0F766E] hover:bg-[#0F766E]/10 disabled:opacity-60 transition-colors dark:border-[#66D6CB]/50 dark:bg-[#111B20] dark:text-[#66D6CB] dark:hover:bg-[#66D6CB]/10"
                >
                  <Download className="h-4 w-4" aria-hidden="true" />
                  {exportingCsv ? 'Exporting CSV...' : 'Export Rank-Wise CSV'}
                </button>
                {onViewResults && (
                  <button
                    type="button"
                    onClick={onViewResults}
                    className="inline-flex min-h-[46px] items-center gap-2 rounded-sm border border-[#111B20]/25 bg-white px-5 text-xs font-semibold tracking-[0.1em] uppercase text-[#111B20] hover:border-[#111B20] transition-colors dark:border-[#75838A]/40 dark:bg-[#111B20] dark:text-[#E8E8DE] dark:hover:border-[#E8E8DE]"
                  >
                    View Rank-Wise Result Table
                  </button>
                )}
              </div>
            </section>
          ) : currentQuestion ? (
            <section className="rounded-sm border border-[#111B20]/15 bg-white p-6 sm:p-8 space-y-6 dark:border-[#75838A]/30 dark:bg-[#172329]">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#111B20]/15 pb-4 dark:border-[#75838A]/25">
                <div className="font-mono text-xs text-[#3E4D54] dark:text-[#A6B1B6]">
                  <span className="font-bold text-[#111B20] dark:text-[#E8E8DE]">
                    Question {liveState.currentQuestionIndex + 1} of {totalQuestions}
                  </span>
                  <span aria-hidden="true"> · </span>
                  <span className="text-[#0F766E] dark:text-[#66D6CB]">
                    +{currentQuestion.marks} marks
                  </span>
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
                        ? 'font-semibold text-amber-700 dark:text-amber-400'
                        : 'font-semibold text-[#3F6212] dark:text-[#B9D96B]'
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
                  <span aria-hidden="true" className="text-[#5A6870] dark:text-[#75838A]">
                    |
                  </span>
                  <span className="font-bold text-[#111B20] dark:text-[#E8E8DE] text-sm">
                    {formatSecondsClock(remainingMs)}
                  </span>
                </div>
              </div>

              <h3
                className={`font-display font-bold leading-snug text-[#111B20] dark:text-[#E8E8DE] ${
                  projectionMode ? 'text-2xl sm:text-3xl' : 'text-xl sm:text-2xl'
                }`}
              >
                {currentQuestion.stem}
              </h3>

              {currentQuestion.imageUrl && (
                <div className="overflow-hidden rounded-sm border border-[#111B20]/15 bg-[#EAECE4] p-3 dark:border-[#75838A]/30 dark:bg-[#0C1317]">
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
                          ? 'border-[#3F6212] bg-[#B9D96B]/20 dark:border-[#B9D96B] dark:bg-[#B9D96B]/12'
                          : 'border-[#111B20]/15 bg-[#F4F5EF] dark:border-[#75838A]/30 dark:bg-[#111B20]'
                      }`}
                    >
                      <div
                        aria-hidden="true"
                        style={{ width: `${pct}%` }}
                        className={`pointer-events-none absolute inset-y-0 left-0 transition-all duration-200 ${
                          isCorrect
                            ? 'bg-[#B9D96B]/30 dark:bg-[#B9D96B]/20'
                            : 'bg-[#0F766E]/10 dark:bg-[#66D6CB]/10'
                        }`}
                      />
                      <div className="relative flex items-start justify-between gap-3">
                        <div className="flex items-start gap-3">
                          <span
                            className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-sm font-mono text-xs font-bold ${
                              isCorrect
                                ? 'bg-[#B9D96B] text-[#111B20]'
                                : 'border border-[#111B20]/20 bg-white text-[#111B20] dark:border-[#75838A]/40 dark:bg-[#172329] dark:text-[#E8E8DE]'
                            }`}
                          >
                            {String.fromCharCode(65 + idx)}
                          </span>
                          <span
                            className={`font-medium text-[#111B20] dark:text-[#E8E8DE] leading-snug ${
                              projectionMode ? 'text-lg' : 'text-sm sm:text-base'
                            }`}
                          >
                            {optText}
                          </span>
                        </div>
                        <div className="text-right font-mono text-xs tabular-nums shrink-0">
                          <span className="font-bold text-[#111B20] dark:text-[#E8E8DE]">
                            {count}
                          </span>
                          <span className="block text-[11px] text-[#5A6870] dark:text-[#75838A]">
                            {pct}%
                          </span>
                        </div>
                      </div>
                      {isCorrect && (
                        <p className="relative mt-2 flex items-center gap-1 text-xs font-semibold text-[#3F6212] dark:text-[#B9D96B]">
                          <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                          Correct Answer
                        </p>
                      )}
                    </div>
                  );
                })}
              </div>

              {liveState.answerRevealed && liveState.explanationVisible && (
                <div className="rounded-sm border border-[#0F766E]/35 bg-[#F4F5EF] p-4 space-y-1 dark:border-[#66D6CB]/35 dark:bg-[#111B20]">
                  <p className="font-mono text-[11px] font-semibold tracking-[0.12em] uppercase text-[#0F766E] dark:text-[#66D6CB]">
                    Clinical Explanation
                  </p>
                  <p className="text-sm leading-relaxed text-[#111B20] dark:text-[#E8E8DE]">
                    {currentQuestion.explanation || 'No explanation provided for this question.'}
                  </p>
                </div>
              )}
            </section>
          ) : null}
        </div>

        {/* UNIFIED HOST CONTROL PANEL (Three Logically Organized Groups) */}
        {!projectionMode && (
          <aside className="lg:col-span-5 xl:col-span-4 space-y-4">
            <section
              aria-label="Host Control Panel"
              className="rounded-sm border border-[#111B20]/20 bg-white shadow-sm dark:border-[#66D6CB]/35 dark:bg-[#172329] overflow-hidden"
            >
              <div className="border-b border-[#111B20]/15 bg-[#EAECE4] px-5 py-3.5 dark:border-[#75838A]/30 dark:bg-[#0C1317]">
                <p className="font-mono text-[10px] font-bold uppercase tracking-[0.16em] text-[#0F766E] dark:text-[#66D6CB]">
                  Unified Command Console
                </p>
                <h3 className="font-display text-lg font-extrabold uppercase tracking-wide text-[#111B20] dark:text-[#E8E8DE]">
                  Host Control Panel
                </h3>
              </div>

              <div className="p-5 space-y-5">
                {/* GROUP A: QUESTION NAVIGATION (PROMINENT) */}
                <div className="rounded-sm border border-[#111B20]/15 bg-[#F4F5EF] p-4 space-y-3 dark:border-[#75838A]/35 dark:bg-[#111B20]">
                  <div className="flex items-center justify-between">
                    <span className="font-mono text-[11px] font-bold uppercase tracking-[0.12em] text-[#0F766E] dark:text-[#66D6CB]">
                      A. Question Navigation
                    </span>
                    <span className="font-mono text-[11px] text-[#5A6870] dark:text-[#75838A] tabular-nums">
                      {liveState.currentQuestionIndex >= 0
                        ? `Q${liveState.currentQuestionIndex + 1} / ${totalQuestions}`
                        : `0 / ${totalQuestions}`}
                    </span>
                  </div>

                  {isEnded ? (
                    <p className="text-xs text-[#5A6870] dark:text-[#75838A]">
                      Examination concluded. Question navigation is closed.
                    </p>
                  ) : isWaitingToStart ? (
                    <p className="text-xs text-[#3E4D54] dark:text-[#A6B1B6]">
                      Start the examination under Session Controls below to unlock question release.
                    </p>
                  ) : liveState.currentQuestionIndex < 0 ? (
                    <button
                      type="button"
                      disabled={totalQuestions === 0 || busyAction !== null || isPaused}
                      onClick={() =>
                        void sendAction(
                          'RELEASE_QUESTION',
                          { questionIndex: 0 },
                          'Question 1 released to all connected participants.'
                        )
                      }
                      className="inline-flex min-h-[46px] w-full items-center justify-center gap-2 rounded-sm bg-[#B9D96B] px-4 text-xs font-extrabold tracking-[0.1em] uppercase text-[#111B20] hover:brightness-105 disabled:opacity-45 transition-all"
                    >
                      <Play className="h-4 w-4" aria-hidden="true" />
                      Release Question 1 (Q1)
                    </button>
                  ) : (
                    <div className="space-y-2.5">
                      <div className="grid grid-cols-2 gap-2">
                        {snapshot.quiz.config.allowRevisiting && (
                          <button
                            type="button"
                            disabled={!canRevisitPrevious || !isLive || busyAction !== null}
                            onClick={() =>
                              void sendAction(
                                'REVISIT_QUESTION',
                                { questionIndex: liveState.currentQuestionIndex - 1 },
                                `Returned to Question ${liveState.currentQuestionIndex}.`
                              )
                            }
                            className="inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-sm border border-[#111B20]/25 bg-white px-3 text-xs font-bold uppercase tracking-wider text-[#111B20] hover:border-[#0F766E] hover:text-[#0F766E] disabled:opacity-40 transition-colors dark:border-[#75838A]/45 dark:bg-[#172329] dark:text-[#E8E8DE] dark:hover:border-[#66D6CB] dark:hover:text-[#66D6CB]"
                          >
                            <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
                            Previous Q
                          </button>
                        )}

                        <button
                          type="button"
                          disabled={!hasNextQuestion || !isLive || busyAction !== null}
                          onClick={() =>
                            void sendAction(
                              'NEXT_QUESTION',
                              {},
                              `Released Question ${liveState.currentQuestionIndex + 2} to all connected devices.`
                            )
                          }
                          className={`${
                            snapshot.quiz.config.allowRevisiting ? '' : 'col-span-2'
                          } inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-sm bg-[#B9D96B] px-3 text-xs font-extrabold tracking-wider uppercase text-[#111B20] hover:brightness-105 disabled:opacity-40 transition-all`}
                        >
                          <span>
                            {hasNextQuestion
                              ? `Next (Q${liveState.currentQuestionIndex + 2})`
                              : 'Final Question'}
                          </span>
                          <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
                        </button>
                      </div>

                      <div className="grid grid-cols-3 gap-2">
                        <button
                          type="button"
                          disabled={!isLive || busyAction !== null}
                          onClick={() =>
                            void sendAction('SKIP_QUESTION', {}, 'Question skipped.')
                          }
                          className="inline-flex min-h-[40px] items-center justify-center gap-1 rounded-sm border border-[#111B20]/20 bg-white px-2 text-xs font-semibold text-[#111B20] hover:border-[#0F766E] disabled:opacity-40 transition-colors dark:border-[#75838A]/40 dark:bg-[#172329] dark:text-[#E8E8DE] dark:hover:border-[#66D6CB]"
                        >
                          <SkipForward className="h-3.5 w-3.5" aria-hidden="true" />
                          Skip
                        </button>

                        <button
                          type="button"
                          disabled={!isLive || liveState.responsesLocked || busyAction !== null}
                          onClick={() =>
                            void sendAction('LOCK_RESPONSES', {}, 'Responses locked for current question.')
                          }
                          className="inline-flex min-h-[40px] items-center justify-center gap-1 rounded-sm border border-amber-600/35 bg-amber-50 px-2 text-xs font-semibold text-amber-900 hover:bg-amber-100 disabled:opacity-40 transition-colors dark:border-amber-400/40 dark:bg-amber-950/35 dark:text-amber-200 dark:hover:bg-amber-950/55"
                        >
                          <Lock className="h-3.5 w-3.5" aria-hidden="true" />
                          Lock
                        </button>

                        <button
                          type="button"
                          disabled={!hasActiveQuestion || liveState.answerRevealed || busyAction !== null}
                          onClick={() =>
                            void sendAction(
                              'REVEAL_ANSWER',
                              { showExplanation: true },
                              'Correct answer revealed.'
                            )
                          }
                          className="inline-flex min-h-[40px] items-center justify-center gap-1 rounded-sm border border-[#0F766E]/40 bg-white px-2 text-xs font-semibold text-[#0F766E] hover:bg-[#0F766E]/10 disabled:opacity-40 transition-colors dark:border-[#66D6CB]/45 dark:bg-[#172329] dark:text-[#66D6CB] dark:hover:bg-[#66D6CB]/10"
                        >
                          <Eye className="h-3.5 w-3.5" aria-hidden="true" />
                          Reveal
                        </button>
                      </div>
                    </div>
                  )}
                </div>

                {/* GROUP B: DISPLAY & TOOLS (Leaderboard, Explanation, Stage View, Timer) */}
                <div className="rounded-sm border border-[#111B20]/15 bg-[#F4F5EF] p-4 space-y-3.5 dark:border-[#75838A]/35 dark:bg-[#111B20]">
                  <span className="block font-mono text-[11px] font-bold uppercase tracking-[0.12em] text-[#0F766E] dark:text-[#66D6CB]">
                    B. Display &amp; Tools
                  </span>

                  <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-1 xl:grid-cols-2">
                    <button
                      type="button"
                      disabled={busyAction === 'TOGGLE_LEADERBOARD'}
                      onClick={() =>
                        void sendAction('TOGGLE_LEADERBOARD', {
                          display: !liveState.displayLeaderboard,
                        })
                      }
                      className={`inline-flex min-h-[42px] items-center justify-center gap-1.5 rounded-sm px-3 text-xs font-bold tracking-wider uppercase transition-colors ${
                        liveState.displayLeaderboard
                          ? 'border border-[#0F766E] bg-[#0F766E] text-white dark:border-[#66D6CB] dark:bg-[#66D6CB] dark:text-[#111B20]'
                          : 'bg-[#B9D96B] text-[#111B20] hover:brightness-105'
                      }`}
                    >
                      <Trophy className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                      {liveState.displayLeaderboard ? 'Hide Leaderboard' : 'Display Leaderboard'}
                    </button>

                    <button
                      type="button"
                      onClick={() => setProjectionMode((v) => !v)}
                      aria-label={
                        projectionMode ? 'Exit stage projection view' : 'Expand stage projection view'
                      }
                      className="inline-flex min-h-[42px] items-center justify-center gap-1.5 rounded-sm border border-[#111B20]/25 bg-white px-3 text-xs font-semibold tracking-wider uppercase text-[#111B20] hover:border-[#0F766E] hover:text-[#0F766E] transition-colors dark:border-[#75838A]/45 dark:bg-[#172329] dark:text-[#E8E8DE] dark:hover:border-[#66D6CB] dark:hover:text-[#66D6CB]"
                    >
                      <Maximize2 className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                      Stage View
                    </button>
                  </div>

                  {hasActiveQuestion && (
                    <button
                      type="button"
                      disabled={busyAction !== null}
                      onClick={() =>
                        void sendAction('TOGGLE_EXPLANATION', {
                          visible: !liveState.explanationVisible,
                        })
                      }
                      className="inline-flex min-h-[40px] w-full items-center justify-center gap-1.5 rounded-sm border border-[#111B20]/20 bg-white px-3 text-xs font-semibold text-[#111B20] hover:border-[#0F766E] transition-colors dark:border-[#75838A]/40 dark:bg-[#172329] dark:text-[#E8E8DE] dark:hover:border-[#66D6CB]"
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
                  )}

                  <label className="flex items-start gap-2 rounded-sm border border-[#111B20]/10 bg-white p-2.5 text-xs text-[#111B20] cursor-pointer dark:border-[#75838A]/25 dark:bg-[#172329] dark:text-[#E8E8DE]">
                    <input
                      type="checkbox"
                      checked={liveState.participantCanViewLeaderboard}
                      onChange={(e) =>
                        void sendAction('TOGGLE_LEADERBOARD', {
                          display: liveState.displayLeaderboard,
                          participantCanViewLeaderboard: e.target.checked,
                        })
                      }
                      className="mt-0.5 accent-[#0F766E] dark:accent-[#66D6CB]"
                    />
                    <span>Show live leaderboard on participant devices when displayed</span>
                  </label>

                  {!isEnded && (
                    <div className="border-t border-[#111B20]/12 pt-3 space-y-2.5 dark:border-[#75838A]/25">
                      <div className="flex items-center justify-between">
                        <span className="inline-flex items-center gap-1.5 font-mono text-[11px] font-semibold tracking-[0.1em] uppercase text-[#3E4D54] dark:text-[#A6B1B6]">
                          <Timer className="h-3.5 w-3.5 text-[#0F766E] dark:text-[#66D6CB]" aria-hidden="true" />
                          Question Timer
                        </span>
                        <span className="font-mono text-xs font-semibold text-[#0F766E] dark:text-[#66D6CB]">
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
                          className="w-24 min-h-[38px] rounded-sm border border-[#111B20]/20 bg-white px-2.5 font-mono text-xs text-[#111B20] focus:border-[#0F766E] focus:outline-none dark:border-[#75838A]/35 dark:bg-[#172329] dark:text-[#E8E8DE] dark:focus:border-[#66D6CB]"
                        />
                        <span className="font-mono text-xs text-[#5A6870] dark:text-[#75838A]">
                          sec
                        </span>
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
                          className="ml-auto min-h-[38px] rounded-sm border border-[#111B20]/20 bg-white px-3 text-xs font-semibold text-[#111B20] hover:border-[#0F766E] transition-colors dark:border-[#75838A]/35 dark:bg-[#172329] dark:text-[#E8E8DE] dark:hover:border-[#66D6CB]"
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
                            className="inline-flex min-h-[36px] items-center justify-center gap-1 rounded-sm border border-[#111B20]/20 bg-white px-2 text-xs font-semibold text-[#111B20] hover:border-[#0F766E] transition-colors dark:border-[#75838A]/35 dark:bg-[#172329] dark:text-[#E8E8DE] dark:hover:border-[#66D6CB]"
                          >
                            <Clock className="h-3.5 w-3.5" aria-hidden="true" />
                            Start
                          </button>
                          <button
                            type="button"
                            disabled={liveState.timerStatus !== 'RUNNING' || busyAction !== null}
                            onClick={() => void sendAction('PAUSE_TIMER')}
                            className="inline-flex min-h-[36px] items-center justify-center gap-1 rounded-sm border border-[#111B20]/20 bg-white px-2 text-xs font-semibold text-[#111B20] hover:border-[#0F766E] disabled:opacity-40 transition-colors dark:border-[#75838A]/35 dark:bg-[#172329] dark:text-[#E8E8DE] dark:hover:border-[#66D6CB]"
                          >
                            <Pause className="h-3.5 w-3.5" aria-hidden="true" />
                            Pause
                          </button>
                          <button
                            type="button"
                            disabled={liveState.timerStatus !== 'PAUSED' || busyAction !== null}
                            onClick={() => void sendAction('RESUME_TIMER')}
                            className="inline-flex min-h-[36px] items-center justify-center gap-1 rounded-sm border border-[#111B20]/20 bg-white px-2 text-xs font-semibold text-[#111B20] hover:border-[#0F766E] disabled:opacity-40 transition-colors dark:border-[#75838A]/35 dark:bg-[#172329] dark:text-[#E8E8DE] dark:hover:border-[#66D6CB]"
                          >
                            <Play className="h-3.5 w-3.5" aria-hidden="true" />
                            Resume
                          </button>
                        </div>
                      )}
                    </div>
                  )}
                </div>

                {/* GROUP C: SESSION CONTROLS (Start, Pause, Resume, End) */}
                <div className="rounded-sm border border-[#111B20]/15 bg-[#F4F5EF] p-4 space-y-3 dark:border-[#75838A]/35 dark:bg-[#111B20]">
                  <span className="block font-mono text-[11px] font-bold uppercase tracking-[0.12em] text-[#0F766E] dark:text-[#66D6CB]">
                    C. Session Controls
                  </span>

                  {isWaitingToStart && (
                    <button
                      type="button"
                      disabled={!readiness.isLaunchable || busyAction !== null}
                      onClick={() =>
                        void sendAction(
                          'START_LIVE_QUIZ',
                          {},
                          'Examination started! Connected participants are synced — release Question 1 when ready.'
                        )
                      }
                      className="inline-flex min-h-[46px] w-full items-center justify-center gap-2 rounded-sm bg-[#B9D96B] px-4 text-xs font-extrabold tracking-[0.12em] uppercase text-[#111B20] hover:brightness-105 disabled:opacity-45 transition-all"
                    >
                      <Play className="h-4 w-4" aria-hidden="true" />
                      Start Examination
                    </button>
                  )}

                  {(isLive || isPaused) && (
                    <div className="flex flex-wrap gap-2">
                      {isLive && (
                        <button
                          type="button"
                          disabled={busyAction !== null}
                          onClick={() =>
                            void sendAction('PAUSE_SESSION', {}, 'Examination session paused.')
                          }
                          className="flex-1 inline-flex min-h-[42px] items-center justify-center gap-1.5 rounded-sm border border-amber-600/40 bg-amber-50 px-3 text-xs font-bold uppercase tracking-wider text-amber-900 hover:bg-amber-100 transition-colors dark:border-amber-400/40 dark:bg-amber-950/35 dark:text-amber-200 dark:hover:bg-amber-950/55"
                        >
                          <Pause className="h-3.5 w-3.5" aria-hidden="true" />
                          Pause Exam
                        </button>
                      )}

                      {isPaused && (
                        <button
                          type="button"
                          disabled={busyAction !== null}
                          onClick={() =>
                            void sendAction('RESUME_SESSION', {}, 'Examination session resumed.')
                          }
                          className="flex-1 inline-flex min-h-[42px] items-center justify-center gap-1.5 rounded-sm bg-[#B9D96B] px-3 text-xs font-extrabold uppercase tracking-wider text-[#111B20] hover:brightness-105 transition-all"
                        >
                          <Play className="h-3.5 w-3.5" aria-hidden="true" />
                          Resume Exam
                        </button>
                      )}

                      <button
                        type="button"
                        disabled={busyAction !== null}
                        onClick={() => setConfirmEndOpen(true)}
                        className="flex-1 inline-flex min-h-[42px] items-center justify-center gap-1.5 rounded-sm border border-rose-600/45 bg-rose-50 px-3 text-xs font-bold uppercase tracking-wider text-rose-800 hover:bg-rose-100 transition-colors dark:border-rose-500/45 dark:bg-rose-950/35 dark:text-rose-200 dark:hover:bg-rose-950/55"
                      >
                        <Square className="h-3.5 w-3.5" aria-hidden="true" />
                        End Exam
                      </button>
                    </div>
                  )}

                  {isEnded && (
                    <p className="font-mono text-xs text-[#3F6212] dark:text-[#B9D96B]">
                      Session Completed &amp; Finalized
                    </p>
                  )}
                </div>
              </div>
            </section>

            {/* QUESTION QUEUE */}
            <section className="rounded-sm border border-[#111B20]/15 bg-white p-5 space-y-3 dark:border-[#75838A]/30 dark:bg-[#172329]">
              <div className="flex items-center justify-between">
                <h3 className="font-display text-base font-bold uppercase tracking-wide text-[#111B20] dark:text-[#E8E8DE]">
                  Question Queue ({totalQuestions})
                </h3>
                <span className="font-mono text-[11px] text-[#5A6870] dark:text-[#75838A]">
                  {snapshot.quiz.config.allowRevisiting ? 'Revisit Permitted' : 'No Revisit'}
                </span>
              </div>
              {totalQuestions === 0 ? (
                <p className="text-xs text-[#5A6870] dark:text-[#75838A]">
                  Add questions in the MCQ Question Editor tab before launching.
                </p>
              ) : (
                <div className="max-h-56 overflow-y-auto divide-y divide-[#111B20]/12 dark:divide-[#75838A]/20">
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
                          <p className="truncate font-semibold text-[#111B20] dark:text-[#E8E8DE]">
                            <span className="font-mono text-[#0F766E] dark:text-[#66D6CB] mr-1.5">
                              Q{idx + 1}.
                            </span>
                            {q.stem}
                          </p>
                          <p className="font-mono text-[11px] text-[#5A6870] dark:text-[#75838A]">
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
                            className="inline-flex min-h-[34px] shrink-0 items-center gap-1 rounded-sm border border-[#111B20]/20 bg-[#F4F5EF] px-2.5 text-[11px] font-semibold text-[#111B20] hover:border-[#0F766E] hover:text-[#0F766E] transition-colors dark:border-[#75838A]/40 dark:bg-[#111B20] dark:text-[#E8E8DE] dark:hover:border-[#66D6CB] dark:hover:text-[#66D6CB]"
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

            {/* LIVE INTEGRITY MONITOR */}
            <section className="rounded-sm border border-[#111B20]/15 bg-white p-5 space-y-3 dark:border-[#75838A]/30 dark:bg-[#172329]">
              <div className="flex items-center justify-between">
                <h3 className="inline-flex items-center gap-1.5 font-display text-base font-bold uppercase tracking-wide text-[#111B20] dark:text-[#E8E8DE]">
                  <ShieldAlert className="h-4 w-4 text-[#0F766E] dark:text-[#66D6CB]" aria-hidden="true" />
                  Live Integrity Monitor
                </h3>
                <span className="inline-flex items-center gap-1 font-mono text-xs text-[#5A6870] dark:text-[#75838A]">
                  <Users className="h-3.5 w-3.5" aria-hidden="true" />
                  {snapshot.integritySummaries.length}
                </span>
              </div>
              {snapshot.integritySummaries.length === 0 ? (
                <p className="text-xs text-[#5A6870] dark:text-[#75838A]">
                  Integrity signals appear here once participants join the live room.
                </p>
              ) : (
                <div className="max-h-48 overflow-y-auto divide-y divide-[#111B20]/12 dark:divide-[#75838A]/20 text-xs">
                  {snapshot.integritySummaries.map((item) => (
                    <div
                      key={item.sessionId}
                      className="flex items-center justify-between gap-2 py-2"
                    >
                      <div className="min-w-0">
                        <p className="truncate font-semibold text-[#111B20] dark:text-[#E8E8DE]">
                          {item.participantName}
                        </p>
                        <p className="font-mono text-[11px] text-[#5A6870] dark:text-[#75838A]">
                          {item.totalEvents} events ·{' '}
                          <span
                            className={
                              item.riskLevel === 'CRITICAL'
                                ? 'font-bold text-rose-600 dark:text-rose-400'
                                : item.riskLevel === 'SUSPICIOUS' || item.riskLevel === 'WARNING'
                                  ? 'font-semibold text-amber-600 dark:text-amber-400'
                                  : 'text-[#3F6212] dark:text-[#B9D96B]'
                            }
                          >
                            {item.riskLevel}
                          </span>
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => onInspectIntegrity(item.sessionId)}
                        className="shrink-0 font-mono text-[11px] font-semibold uppercase tracking-wider text-[#0F766E] underline hover:no-underline dark:text-[#66D6CB]"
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
          className="fixed inset-0 z-50 flex items-center justify-center bg-[#111B20]/60 p-4 backdrop-blur-sm dark:bg-[#0C1317]/80"
          role="dialog"
          aria-modal="true"
          aria-labelledby="end-live-quiz-title"
        >
          <div className="w-full max-w-md rounded-sm border border-[#111B20]/20 bg-white p-6 space-y-4 shadow-2xl dark:border-[#75838A]/40 dark:bg-[#172329]">
            <h3
              id="end-live-quiz-title"
              className="font-display text-xl font-bold uppercase tracking-wide text-[#111B20] dark:text-[#E8E8DE]"
            >
              End Live Quiz &amp; Finalize Rankings?
            </h3>
            <p className="text-sm text-[#3E4D54] leading-relaxed dark:text-[#A6B1B6]">
              This will lock all participant responses, compute final rankings with configured
              tie-breakers, and submit the report to the Administrator for official approval and
              publication.
            </p>
            <div className="flex items-center justify-end gap-3 pt-2">
              <button
                type="button"
                onClick={() => setConfirmEndOpen(false)}
                className="min-h-[42px] rounded-sm border border-[#111B20]/25 bg-[#F4F5EF] px-4 text-xs font-semibold uppercase tracking-wider text-[#111B20] hover:border-[#0F766E] dark:border-[#75838A]/40 dark:bg-[#111B20] dark:text-[#E8E8DE] dark:hover:border-[#66D6CB]"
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
