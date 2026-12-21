import React, { useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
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
import { doc, onSnapshot } from 'firebase/firestore';
import type { LiveParticipantSnapshot, QuizSessionRecord } from '../../../shared/types';
import { useAuth } from '../../context/AuthContext';
import { ApiError } from '../../lib/api';
import { getPendingFirebaseHandles } from '../../lib/firebase';
import { useIntegrityMonitor } from '../../hooks/useIntegrityMonitor';
import { useLiveQuizSync } from '../../hooks/useLiveQuizSync';
import { submitLiveQuizAnswer } from '../../services/liveQuizService';
import { DynamicLeaderboardView } from '../live/DynamicLeaderboardView';
import { NeuralAtlasIllustration } from '../graphics/ScientificAtlas';
import { ViolationModal } from './ViolationModal';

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
  const { user } = useAuth();
  const { snapshot, setSnapshot, connectionStatus, serverOffsetMs, lastSyncError } =
    useLiveQuizSync<LiveParticipantSnapshot>({
      quizId: initialSnapshot.quiz.id,
      role: 'PARTICIPANT',
      enabled: true,
      initialSnapshot,
    });

  const activeData = snapshot ?? initialSnapshot;
  const { quiz, liveState, currentQuestion, revealedAnswer, myCurrentResponse } = activeData;

  const [selectedIdx, setSelectedIdx] = useState<number | null>(
    myCurrentResponse ? myCurrentResponse.selectedOptionIndex : null
  );
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [remainingMs, setRemainingMs] = useState(0);
  const [showStartSplash, setShowStartSplash] = useState(false);
  const prevStageRef = useRef(liveState.stage);

  // Brief non-blocking Championship Broadcast transition banner when session begins
  useEffect(() => {
    if (prevStageRef.current === 'WAITING_ROOM' && liveState.stage === 'QUESTION_LIVE') {
      setShowStartSplash(true);
      const timer = window.setTimeout(() => setShowStartSplash(false), 1800);
      prevStageRef.current = liveState.stage;
      return () => window.clearTimeout(timer);
    }
    prevStageRef.current = liveState.stage;
  }, [liveState.stage]);

  // Reset local option choice whenever the Quiz Master releases a different question
  useEffect(() => {
    setSubmitError(null);
    if (myCurrentResponse && currentQuestion && myCurrentResponse.questionId === currentQuestion.id) {
      setSelectedIdx(myCurrentResponse.selectedOptionIndex);
    } else {
      setSelectedIdx(null);
    }
  }, [currentQuestion?.id, myCurrentResponse?.questionId, myCurrentResponse?.selectedOptionIndex]);

  // Smooth server-synchronized countdown display (backend validates authoritative deadline)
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
  const resolvedSecurityMode =
    quiz.securityMode ?? quiz.integrityPolicy.securityMode ?? 'ENHANCED';
  const integrity = useIntegrityMonitor({
    enabled: !isSessionEnded,
    sessionId: activeData.sessionId,
    quizId: quiz.id,
    currentQuestionId: currentQuestion?.id,
    policy: quiz.integrityPolicy,
    securityMode: resolvedSecurityMode,
    initialConflictNotice: activeData.sessionConflictNotice ?? null,
    initialViolationCount: activeData.violationCount ?? 0,
    initialKickedOut: Boolean(activeData.kickedOut),
    initialKickedReason: activeData.kickedReason ?? null,
  });
  const syncKickStateRef = useRef(integrity.syncKickState);
  syncKickStateRef.current = integrity.syncKickState;

  useEffect(() => {
    if (isSessionEnded || !activeData.sessionId) return;
    const { db } = getPendingFirebaseHandles();
    if (!db) return;
    const unsub = onSnapshot(
      doc(db, 'quiz_sessions', activeData.sessionId),
      (snap) => {
        if (!snap.exists()) return;
        const sess = snap.data() as QuizSessionRecord;
        syncKickStateRef.current({
          kickedOut: Boolean(sess.kickedOut),
          violationCount: sess.violationCount ?? 0,
          kickedReason: sess.kickedReason ?? null,
        });
      },
      () => {
        // Ignore transient snapshot errors
      }
    );
    return () => unsub();
  }, [activeData.sessionId, isSessionEnded]);

  const handleSubmitAnswer = async () => {
    if (!currentQuestion || selectedIdx === null || submitting || !user) return;
    setSubmitting(true);
    setSubmitError(null);
    try {
      const res = await submitLiveQuizAnswer({
        quizId: quiz.id,
        user,
        sessionId: activeData.sessionId,
        questionId: currentQuestion.id,
        selectedOptionIndex: selectedIdx,
        idempotencyKey: `${activeData.sessionId}_${currentQuestion.id}_${selectedIdx}`,
      });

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
      setSubmitError(
        err instanceof ApiError || err instanceof Error
          ? err.message
          : 'Unable to submit answer. Please retry.'
      );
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
      <div className="min-h-screen bg-[#F4F5EF] dark:bg-[#111B20] text-[#111B20] dark:text-[#E8E8DE] flex flex-col items-center justify-center p-4 transition-colors">
        <div className="w-full max-w-2xl space-y-6">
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
            className="relative overflow-hidden rounded-sm border border-[#111B20]/15 dark:border-[#75838A]/40 bg-white dark:bg-[#172329] p-6 sm:p-8 text-center space-y-5 shadow-sm"
          >
            <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-sm border border-[#3F6212]/40 dark:border-[#B9D96B]/60 bg-[#B9D96B]/20 dark:bg-[#B9D96B]/15 text-[#3F6212] dark:text-[#B9D96B]">
              <Trophy className="h-7 w-7" aria-hidden="true" />
            </div>
            <div className="space-y-2">
              <p className="type-eyebrow text-[#0F766E] dark:text-[#66D6CB]">
                Session concluded
              </p>
              <h1 className="type-page-title text-[#111B20] dark:text-[#E8E8DE]">
                Live quiz session completed
              </h1>
              <p className="type-body text-[#3E4D54] dark:text-[#E8E8DE]/80">
                The Quiz Master has ended <strong className="font-semibold text-[#111B20] dark:text-[#E8E8DE]">{quiz.title}</strong>. All your submitted answers
                have been securely recorded in Cloud Firestore.
              </p>
            </div>

            <div className="grid grid-cols-2 gap-4 rounded-sm border border-[#111B20]/12 dark:border-[#75838A]/30 bg-[#F4F5EF] dark:bg-[#111B20] p-4 text-left">
              <div>
                <span className="type-meta text-[#5A6870] dark:text-[#93A0A6] block">Participant ID</span>
                <span className="font-mono text-sm font-semibold text-[#0F766E] dark:text-[#66D6CB]">
                  {activeData.participantId}
                </span>
              </div>
              <div>
                <span className="type-meta text-[#5A6870] dark:text-[#93A0A6] block">Questions answered</span>
                <span className="font-mono text-sm font-semibold text-[#3F6212] dark:text-[#B9D96B] tabular-nums">
                  {activeData.myAnsweredQuestionIds.length} / {activeData.totalQuestions}
                </span>
              </div>
            </div>

            <p className="type-secondary leading-relaxed text-[#5A6870] dark:text-[#E8E8DE]/75">
              Official final scores and published rankings will appear in your Participant Portal
              once approved by the IMA MSN National Council 2026 Administrator.
            </p>

            <button
              type="button"
              onClick={exitAndReleaseFullscreen}
              className="w-full min-h-[48px] rounded-sm bg-[#B9D96B] px-5 text-sm font-bold text-[#111B20] hover:brightness-105 transition-all"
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
  const timerCritical = liveState.timerStatus === 'RUNNING' && remainingMs > 0 && remainingMs <= 5_000;
  const timerUrgent = liveState.timerStatus === 'RUNNING' && remainingMs <= 10_000;
  const timerWarning = liveState.timerStatus === 'RUNNING' && remainingMs > 10_000 && remainingMs <= totalTimerMs * 0.4;

  const securityModeLabel =
    integrity.securityMode === 'STRICT'
      ? 'Strict Proctored'
      : integrity.securityMode === 'STANDARD'
        ? 'Standard Safe'
        : 'Enhanced Integrity';

  const showingLiveLeaderboard =
    liveState.displayLeaderboard &&
    liveState.participantCanViewLeaderboard &&
    activeData.leaderboard !== null;

  return (
    <div className="relative min-h-screen bg-[#F4F5EF] dark:bg-[#111B20] text-[#111B20] dark:text-[#E8E8DE] flex flex-col exam-no-select transition-colors">
      {/* Dynamic Subtle Anti-Leak Watermark */}
      {quiz.integrityPolicy.enableDynamicWatermark && (
        <div
          aria-hidden="true"
          className="pointer-events-none fixed inset-0 z-10 overflow-hidden opacity-[0.04] select-none flex flex-wrap items-center justify-around gap-12 p-8"
        >
          {Array.from({ length: 12 }).map((_, i) => (
            <span
              key={i}
              className="-rotate-24 font-mono text-xs font-semibold tracking-wider text-[#111B20] dark:text-[#E8E8DE] whitespace-nowrap"
            >
              {activeData.participantId} · {quiz.id}
            </span>
          ))}
        </div>
      )}

      {/* Championship Broadcast Header */}
      <header className="sticky top-0 z-30 border-b border-[#111B20]/15 dark:border-[#75838A]/30 bg-[#EAECE4] dark:bg-[#0C1317]">
        <div className="mx-auto flex max-w-3xl items-center justify-between gap-3 px-4 py-3">
          <div className="min-w-0">
            <p className="truncate font-display text-lg sm:text-xl font-semibold leading-tight text-[#111B20] dark:text-[#E8E8DE]">
              {quiz.title}
            </p>
            <p className="font-mono text-xs text-[#0F766E] dark:text-[#66D6CB] truncate tabular-nums">
              {activeData.participantId} ·{' '}
              {currentQuestion
                ? `Q${liveState.currentQuestionIndex + 1}/${activeData.totalQuestions}`
                : 'Waiting room'}
            </p>
          </div>

          <div className="flex items-center gap-3 shrink-0">
            {currentQuestion && liveState.stage !== 'WAITING_ROOM' && (
              <div className={`text-right ${timerCritical ? 'animate-pulse' : ''}`}>
                <p className="font-sans text-[11px] font-medium text-[#5A6870] dark:text-[#93A0A6]">
                  {liveState.responsesLocked
                    ? 'Locked'
                    : liveState.timerStatus === 'PAUSED'
                      ? 'Paused'
                      : 'Time left'}
                </p>
                <p
                  className={`font-mono text-xl font-semibold leading-tight tabular-nums ${
                    timerUrgent
                      ? 'text-rose-600 dark:text-rose-400'
                      : timerWarning
                        ? 'text-amber-700 dark:text-amber-300'
                        : 'text-[#0F766E] dark:text-[#66D6CB]'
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
                className="min-h-[40px] rounded-sm border border-[#111B20]/20 dark:border-[#75838A]/45 bg-white dark:bg-[#172329] px-4 text-sm font-semibold text-[#111B20] dark:text-[#E8E8DE] hover:border-[#0F766E] dark:hover:border-[#66D6CB] whitespace-nowrap transition-colors"
              >
                Leave room
              </button>
            )}
          </div>
        </div>

        {/* Synchronized Countdown Progress Rail */}
        {currentQuestion && liveState.stage === 'QUESTION_LIVE' && (
          <div className="h-1 w-full bg-[#111B20]/10 dark:bg-[#172329]">
            <div
              className={`h-full transition-[width] duration-200 ${
                timerUrgent
                  ? 'bg-rose-500'
                  : timerWarning
                    ? 'bg-amber-400'
                    : 'bg-[#0F766E] dark:bg-[#66D6CB]'
              }`}
              style={{ width: `${timerProgressPct}%` }}
            />
          </div>
        )}

        {/* Unobtrusive Security & Integrity Strip */}
        <div
          aria-live="polite"
          className="border-t border-[#111B20]/10 dark:border-[#75838A]/20 bg-[#F4F5EF] dark:bg-[#111B20] px-4 py-1.5 text-xs text-[#5A6870] dark:text-[#93A0A6]"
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
              {integrity.violationCount > 0 && (
                <>
                  <span aria-hidden="true">·</span>
                  <span className="whitespace-nowrap tabular-nums">
                    Violations:{' '}
                    <strong className="text-amber-700 dark:text-amber-300">
                      {integrity.violationCount}/{integrity.maxViolations}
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

      {/* MAIN LIVE ARENA */}
      <main className="relative z-20 mx-auto w-full max-w-3xl flex-1 px-4 py-5 pb-28 space-y-4">
        {/* Quiz Start Broadcast Banner */}
        <AnimatePresence>
          {showStartSplash && (
            <motion.div
              initial={{ opacity: 0, y: -10 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -8 }}
              className="rounded-sm border border-[#3F6212] dark:border-[#B9D96B] bg-[#B9D96B]/20 dark:bg-[#172329] px-5 py-3 text-center font-sans text-sm font-semibold text-[#3F6212] dark:text-[#B9D96B]"
            >
              Broadcast live — Quiz Master has released Question 01
            </motion.div>
          )}
        </AnimatePresence>

        {/* Connection / Reconnection Notice */}
        {(!integrity.isOnline || connectionStatus === 'RECONNECTING') && (
          <div
            role="alert"
            className="flex items-center gap-2.5 rounded-sm border border-amber-500/40 bg-amber-50 dark:border-amber-400/50 dark:bg-[#172329] px-4 py-3 text-xs font-medium text-amber-900 dark:text-amber-200"
          >
            <WifiOff className="h-4 w-4 shrink-0 text-amber-700 dark:text-amber-300" aria-hidden="true" />
            <span>
              Reconnecting to live quiz server... You will synchronize automatically with the
              currently active question as soon as your connection returns.
            </span>
          </div>
        )}

        {lastSyncError && (
          <div
            role="alert"
            className="rounded-sm border border-rose-500/45 bg-rose-50 dark:border-rose-400/50 dark:bg-rose-950/50 px-4 py-2.5 text-xs font-medium text-rose-800 dark:text-rose-200"
          >
            {lastSyncError}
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

        {liveState.status === 'PAUSED' && (
          <div
            role="status"
            className="rounded-sm border border-amber-500/40 bg-amber-50 dark:border-amber-400/50 dark:bg-[#172329] px-5 py-4 text-center text-sm font-semibold text-amber-900 dark:text-amber-200"
          >
            Live quiz temporarily paused by the Quiz Master. Please remain on this screen — your
            session will resume automatically.
          </div>
        )}

        {/* VIEW A: DYNAMIC LEADERBOARD */}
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
            className="relative overflow-hidden rounded-sm border border-[#111B20]/15 dark:border-[#75838A]/35 bg-white dark:bg-[#172329] p-6 sm:p-8 space-y-6 shadow-sm"
          >
            <div className="space-y-2.5">
              <p className="type-eyebrow text-[#0F766E] dark:text-[#66D6CB]">
                {quiz.organizingCommittee} · {quiz.category}
              </p>
              <h1 className="type-page-title text-[#111B20] dark:text-[#E8E8DE]">
                {quiz.title}
              </h1>
              {quiz.shortDescription && (
                <p className="type-body text-[#3E4D54] dark:text-[#E8E8DE]/80">{quiz.shortDescription}</p>
              )}
            </div>

            <div className="grid grid-cols-1 gap-4 rounded-sm border border-[#111B20]/12 dark:border-[#75838A]/30 bg-[#F4F5EF] dark:bg-[#111B20] p-4 sm:grid-cols-3">
              <div>
                <span className="type-meta text-[#5A6870] dark:text-[#93A0A6] block">Session status</span>
                <span className="text-sm font-semibold text-[#3F6212] dark:text-[#B9D96B]">
                  {liveState.status === 'LIVE'
                    ? 'Quiz Master has started session'
                    : 'Waiting for Quiz Master to start'}
                </span>
              </div>
              <div>
                <span className="type-meta text-[#5A6870] dark:text-[#93A0A6] block">Scheduled start</span>
                <span className="font-mono text-xs font-semibold text-[#111B20] dark:text-[#E8E8DE] tabular-nums">
                  {quiz.quizStartsAt ? new Date(quiz.quizStartsAt).toLocaleString() : 'Live schedule'}
                </span>
              </div>
              <div>
                <span className="type-meta text-[#5A6870] dark:text-[#93A0A6] block">Connected participants</span>
                <span className="inline-flex items-center gap-1.5 font-mono text-sm font-semibold text-[#0F766E] dark:text-[#66D6CB] tabular-nums">
                  <Users className="h-3.5 w-3.5" aria-hidden="true" />
                  {activeData.connectedParticipantCount}
                </span>
              </div>
            </div>

            <div className="rounded-sm border border-[#0F766E]/30 dark:border-[#66D6CB]/35 bg-[#EAECE4] dark:bg-[#0C1317] p-6 sm:p-8 text-center space-y-3">
              <NeuralAtlasIllustration className="mx-auto w-full max-w-[200px] opacity-65" />
              <div className="flex items-center justify-center gap-2 text-[#3F6212] dark:text-[#B9D96B]">
                <Clock className="h-4 w-4" aria-hidden="true" />
                <h2 className="type-card-title text-[#111B20] dark:text-[#E8E8DE]">
                  {liveState.status === 'LIVE'
                    ? 'Connected — standing by for Question 1'
                    : 'Checked in to live waiting room'}
                </h2>
              </div>
              <p className="mx-auto max-w-md type-secondary leading-relaxed text-[#3E4D54] dark:text-[#E8E8DE]/80">
                Stay on this screen. Questions are controlled live by the Quiz Master and will
                appear automatically the moment they are released.
              </p>
            </div>

            {quiz.instructions && (
              <div className="space-y-1.5 type-secondary text-[#3E4D54] dark:text-[#E8E8DE]/80 border-t border-[#111B20]/12 dark:border-[#75838A]/25 pt-4">
                <p className="font-semibold text-[#111B20] dark:text-[#E8E8DE]">Quiz instructions</p>
                <p className="leading-relaxed">{quiz.instructions}</p>
              </div>
            )}
          </motion.section>
        ) : (
          /* VIEW C: ACTIVE SYNCHRONIZED LIVE QUESTION */
          <motion.section
            key={currentQuestion.id}
            initial={{ opacity: 0, y: 12 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.28, ease: [0.16, 1, 0.3, 1] }}
            className="rounded-sm border border-[#111B20]/15 dark:border-[#75838A]/35 bg-white dark:bg-[#172329] p-6 sm:p-8 space-y-6 shadow-sm"
          >
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#111B20]/12 dark:border-[#75838A]/25 pb-3.5 text-xs">
              <span className="font-mono font-semibold text-[#0F766E] dark:text-[#66D6CB] tabular-nums">
                Question {String(liveState.currentQuestionIndex + 1).padStart(2, '0')} /{' '}
                {String(activeData.totalQuestions).padStart(2, '0')}
              </span>
              <div className="flex items-center gap-4 font-mono tabular-nums">
                <span className="font-semibold text-[#3F6212] dark:text-[#B9D96B]">
                  +{currentQuestion.marks} marks
                </span>
                <span
                  className={
                    timerUrgent
                      ? 'font-semibold text-rose-600 dark:text-rose-400'
                      : timerWarning
                        ? 'font-semibold text-amber-700 dark:text-amber-300'
                        : 'font-semibold text-[#111B20] dark:text-[#E8E8DE]'
                  }
                >
                  {formatClock(remainingMs)}
                </span>
              </div>
            </div>

            <h2 className="type-quiz-question text-[#111B20] dark:text-[#E8E8DE]">
              {currentQuestion.stem}
            </h2>

            {currentQuestion.imageUrl && (
              <div className="overflow-hidden rounded-sm border border-[#111B20]/15 dark:border-[#75838A]/30 bg-[#EAECE4] dark:bg-[#0C1317] p-2">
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
                className="rounded-sm border border-rose-500/45 bg-rose-50 dark:border-rose-400/50 dark:bg-rose-950/50 px-4 py-2.5 text-xs font-medium text-rose-800 dark:text-rose-200"
              >
                {submitError}
              </div>
            )}

            {/* Staggered Broadcast Answer Options */}
            <motion.div
              initial="hidden"
              animate="visible"
              variants={{
                hidden: {},
                visible: { transition: { staggerChildren: 0.045 } },
              }}
              className="space-y-3"
              role="radiogroup"
              aria-label="Live answer options"
            >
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
                    variants={{
                      hidden: { opacity: 0, y: 8 },
                      visible: { opacity: 1, y: 0 },
                    }}
                    type="button"
                    role="radio"
                    aria-checked={isSelected}
                    disabled={!canInteractWithOptions}
                    whileTap={canInteractWithOptions ? { scale: 0.99 } : undefined}
                    onClick={() => setSelectedIdx(idx)}
                    className={`type-quiz-option relative overflow-hidden flex w-full min-h-[58px] items-center gap-3.5 rounded-sm border px-4 py-3.5 text-left transition-colors focus-visible:outline-2 focus-visible:outline-[#0F766E] dark:focus-visible:outline-[#66D6CB] ${
                      isRevealedCorrect
                        ? 'border-[#3F6212] dark:border-[#B9D96B] bg-[#B9D96B]/25 dark:bg-[#B9D96B]/15 text-[#111B20] dark:text-[#E8E8DE] font-semibold'
                        : isRevealedWrongPick
                          ? 'border-rose-500 dark:border-rose-400 bg-rose-50 dark:bg-rose-500/15 text-rose-900 dark:text-rose-100 font-semibold'
                          : isSelected
                            ? 'border-[#0F766E] dark:border-[#66D6CB] bg-[#0F766E]/10 dark:bg-[#66D6CB]/15 text-[#111B20] dark:text-[#E8E8DE] font-semibold'
                            : 'border-[#111B20]/15 dark:border-[#75838A]/35 bg-[#F4F5EF] dark:bg-[#111B20] text-[#111B20] dark:text-[#E8E8DE] hover:border-[#0F766E] dark:hover:border-[#66D6CB]/70 disabled:opacity-75'
                    }`}
                  >
                    {revealedAnswer && (
                      <motion.div
                        aria-hidden="true"
                        initial={{ width: 0 }}
                        animate={{ width: `${distPct}%` }}
                        transition={{ duration: 0.45, ease: [0.16, 1, 0.3, 1] }}
                        className={`pointer-events-none absolute inset-y-0 left-0 ${
                          isRevealedCorrect
                            ? 'bg-[#B9D96B]/30 dark:bg-[#B9D96B]/20'
                            : 'bg-[#111B20]/8 dark:bg-[#75838A]/15'
                        }`}
                      />
                    )}
                    <span
                      className={`relative flex h-8 w-8 shrink-0 items-center justify-center rounded-sm font-mono text-xs font-semibold transition-colors ${
                        isRevealedCorrect
                          ? 'bg-[#B9D96B] text-[#111B20]'
                          : isRevealedWrongPick
                            ? 'bg-rose-500 dark:bg-rose-400 text-white dark:text-[#111B20]'
                            : isSelected
                              ? 'bg-[#0F766E] dark:bg-[#66D6CB] text-white dark:text-[#111B20]'
                              : 'border border-[#111B20]/20 dark:border-[#75838A]/45 bg-white dark:bg-[#172329] text-[#0F766E] dark:text-[#66D6CB]'
                      }`}
                    >
                      {String.fromCharCode(65 + idx)}
                    </span>
                    <span className="relative flex-1 leading-relaxed">{optText}</span>
                    {revealedAnswer && (
                      <span className="relative font-mono text-xs font-semibold tabular-nums text-[#3E4D54] dark:text-[#E8E8DE]/85">
                        {distPct}%
                      </span>
                    )}
                  </motion.button>
                );
              })}
            </motion.div>

            {/* Post-Submission / Locked / Revealed Status Panels */}
            {revealedAnswer ? (
              <div className="space-y-3 border-t border-[#111B20]/12 dark:border-[#75838A]/25 pt-4">
                <div
                  className={`flex items-center justify-between gap-2 rounded-sm border px-4 py-3 text-xs font-semibold ${
                    myCurrentResponse?.isCorrect
                      ? 'border-[#3F6212]/45 bg-[#B9D96B]/20 text-[#3F6212] dark:border-[#B9D96B]/60 dark:bg-[#111B20] dark:text-[#B9D96B]'
                      : myCurrentResponse
                        ? 'border-rose-500/40 bg-rose-50 text-rose-800 dark:border-rose-400/50 dark:bg-[#111B20] dark:text-rose-300'
                        : 'border-[#111B20]/15 bg-[#F4F5EF] text-[#111B20] dark:border-[#75838A]/40 dark:bg-[#111B20] dark:text-[#E8E8DE]'
                  }`}
                >
                  <span className="inline-flex items-center gap-2">
                    {myCurrentResponse?.isCorrect ? (
                      <>
                        <CheckCircle2 className="h-4 w-4 text-[#3F6212] dark:text-[#B9D96B]" aria-hidden="true" />
                        Correct Answer Verified
                      </>
                    ) : myCurrentResponse ? (
                      <>
                        <XCircle className="h-4 w-4 text-rose-600 dark:text-rose-400" aria-hidden="true" />
                        Incorrect — Correct Option is{' '}
                        {String.fromCharCode(65 + revealedAnswer.correctOptionIndex)}
                      </>
                    ) : (
                      <>
                        <Lock className="h-4 w-4 text-[#5A6870] dark:text-[#93A0A6]" aria-hidden="true" />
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
                  <div className="rounded-sm border border-[#0F766E]/30 dark:border-[#66D6CB]/35 bg-[#F4F5EF] dark:bg-[#111B20] p-4 sm:p-5 space-y-1.5">
                    <p className="type-eyebrow text-[#0F766E] dark:text-[#66D6CB]">
                      Clinical explanation
                    </p>
                    <p className="type-secondary leading-relaxed text-[#3E4D54] dark:text-[#E8E8DE]/85">
                      {revealedAnswer.explanation}
                    </p>
                  </div>
                )}

                <p className="text-center type-secondary text-[#5A6870] dark:text-[#93A0A6]">
                  Waiting for the Quiz Master to release the next question...
                </p>
              </div>
            ) : hasSubmittedCurrent ? (
              <div
                role="status"
                className="flex flex-col items-center gap-1.5 rounded-sm border border-[#3F6212]/40 dark:border-[#B9D96B]/50 bg-[#B9D96B]/15 dark:bg-[#111B20] px-4 py-4 text-center"
              >
                <div className="inline-flex items-center gap-1.5 text-sm font-bold text-[#3F6212] dark:text-[#B9D96B]">
                  <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
                  <span>Answer submitted &amp; locked</span>
                </div>
                <p className="type-secondary text-[#3E4D54] dark:text-[#E8E8DE]/80">
                  Recorded on server ({(myCurrentResponse!.responseTimeMs / 1000).toFixed(1)}s).
                  Standing by for the Quiz Master to lock responses or advance...
                </p>
              </div>
            ) : liveState.responsesLocked || remainingMs === 0 ? (
              <div
                role="status"
                className="flex items-center justify-center gap-2 rounded-sm border border-amber-500/40 bg-amber-50 dark:border-amber-400/50 dark:bg-[#111B20] px-4 py-3.5 text-sm font-semibold text-amber-900 dark:text-amber-200"
              >
                <Lock className="h-4 w-4 text-amber-700 dark:text-amber-300" aria-hidden="true" />
                <span>Responses locked for this question. Waiting for the Quiz Master...</span>
              </div>
            ) : null}
          </motion.section>
        )}
      </main>

      {/* Mobile Thumb-Zone Sticky Action Footer */}
      {!showingLiveLeaderboard && currentQuestion && liveState.stage === 'QUESTION_LIVE' && (
        <footer className="fixed bottom-0 left-0 right-0 z-30 border-t border-[#111B20]/15 dark:border-[#75838A]/30 bg-[#EAECE4]/95 dark:bg-[#0C1317]/95 backdrop-blur-sm px-4 py-3">
          <div className="mx-auto flex max-w-3xl items-center justify-between gap-3">
            {hasSubmittedCurrent ? (
              <p className="w-full text-center text-sm font-semibold text-[#3F6212] dark:text-[#B9D96B]">
                Submission confirmed · Waiting for next question
              </p>
            ) : (
              <button
                type="button"
                disabled={!canInteractWithOptions || selectedIdx === null || submitting}
                onClick={() => void handleSubmitAnswer()}
                className="inline-flex min-h-[50px] w-full items-center justify-center gap-2 rounded-sm bg-[#B9D96B] px-5 text-sm font-bold text-[#111B20] hover:brightness-105 disabled:opacity-35 transition-all"
              >
                <Send className="h-4 w-4" aria-hidden="true" />
                {submitting ? 'Submitting answer...' : 'Lock in & submit answer'}
              </button>
            )}
          </div>
        </footer>
      )}
      {/* Blocking Violation Warning / 3-Strike Kicked & Appeal Modal */}
      <ViolationModal
        quizId={quiz.id}
        sessionId={activeData.sessionId}
        violationModal={integrity.violationModal}
        kickedOut={integrity.kickedOut}
        kickedReason={integrity.kickedReason}
        violationCount={integrity.violationCount}
        maxViolations={integrity.maxViolations}
        fullscreenSupported={integrity.fullscreenSupported}
        fullscreenActive={integrity.fullscreenActive}
        onRequestFullscreen={integrity.requestFullscreen}
        onDismissWarning={integrity.dismissWarning}
        onExitQuiz={exitAndReleaseFullscreen}
      />
    </div>
  );
}
