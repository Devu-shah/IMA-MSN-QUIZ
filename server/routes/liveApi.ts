// ============================================================================
// HOST-CONTROLLED LIVE QUIZ & DYNAMIC LEADERBOARD REST ROUTES
// Works in tandem with LiveQuizHub (/ws/live) for real-time push updates.
// ============================================================================

import crypto from 'crypto';
import type { Response, Router } from 'express';
import { evaluateIntegritySummary } from '../../shared/integrity';
import {
  computeEffectiveResponseTimeMs,
  gradeLiveResponse,
  toggleDisplayLeaderboardState,
  validateLiveSubmissionWindow,
} from '../../shared/liveEngine';
import { evaluateExamReadiness } from '../../shared/readiness';
import type {
  AuditLogRecord,
  IntegrityEventRecord,
  IntegrityRiskLevel,
  LeaderboardEntry,
  LiveQuizSessionState,
  LiveResponseRecord,
  QuestionResponseRecord,
  QuizEvent,
  QuizReportRecord,
  UserRecord,
} from '../../shared/types';
import { createAuthMiddleware, type AuthenticatedRequest } from '../auth';
import type { PlatformRepository } from '../db/repository';
import type { LiveQuizHub } from '../liveHub';

function genId(prefix: string): string {
  return `${prefix}_${crypto.randomBytes(6).toString('hex')}`;
}

export function mountLiveQuizRoutes(
  router: Router,
  repo: PlatformRepository,
  liveHub: LiveQuizHub
): void {
  const { requireAuth, requireRole } = createAuthMiddleware(repo);

  const logAudit = async (params: {
    req: AuthenticatedRequest;
    action: AuditLogRecord['action'];
    targetType: AuditLogRecord['targetType'];
    targetId: string;
    summary: string;
    metadata?: Record<string, string | number | boolean | null>;
  }) => {
    await repo.appendAuditLog({
      id: genId('audit'),
      actorId: params.req.user?.id ?? 'system',
      actorName: params.req.user?.fullName ?? 'System',
      actorRole: (params.req.user?.role ?? 'QUIZ_MASTER') as UserRecord['role'],
      action: params.action,
      targetType: params.targetType,
      targetId: params.targetId,
      summary: params.summary,
      metadata: params.metadata,
      timestamp: Date.now(),
    });
  };

  const assertHostAccess = async (
    req: AuthenticatedRequest,
    res: Response,
    quizId: string
  ): Promise<QuizEvent | null> => {
    const quiz = await repo.getQuizById(quizId);
    if (!quiz) {
      res.status(404).json({ error: 'Quiz event not found.' });
      return null;
    }
    if (req.user?.role === 'ADMIN') return quiz;
    if (req.user?.role === 'QUIZ_MASTER' && quiz.assignedQuizMasterIds.includes(req.user.id)) {
      return quiz;
    }
    res.status(403).json({
      error: 'You are not assigned as a Quiz Master for this live quiz.',
    });
    return null;
  };

  // --------------------------------------------------------------------------
  // 1. HOST LIVE CONTROL ROOM: GET SNAPSHOT
  // --------------------------------------------------------------------------
  router.get(
    '/qm/quizzes/:quizId/live',
    requireAuth,
    requireRole('QUIZ_MASTER', 'ADMIN'),
    async (req: AuthenticatedRequest, res) => {
      const quiz = await assertHostAccess(req, res, req.params.quizId);
      if (!quiz) return;

      const snapshot = await liveHub.buildHostSnapshot(quiz.id);
      if (!snapshot) {
        res.status(404).json({ error: 'Live session not found.' });
        return;
      }
      res.json(snapshot);
    }
  );

  // --------------------------------------------------------------------------
  // 2. HOST LIVE CONTROL ROOM: AUTHORITATIVE LIVE ACTIONS
  // --------------------------------------------------------------------------
  router.post(
    '/qm/quizzes/:quizId/live/action',
    requireAuth,
    requireRole('QUIZ_MASTER', 'ADMIN'),
    async (req: AuthenticatedRequest, res) => {
      const quizCheck = await assertHostAccess(req, res, req.params.quizId);
      if (!quizCheck) return;

      const action = typeof req.body?.action === 'string' ? req.body.action : '';
      let errorStatus: number | null = null;
      let errorBody: Record<string, unknown> | null = null;
      let broadcastReason = action;

      await liveHub.withQuizLock(quizCheck.id, async () => {
        const quiz = await repo.getQuizById(quizCheck.id);
        if (!quiz) {
          errorStatus = 404;
          errorBody = { error: 'Quiz event not found.' };
          return;
        }

        const [questionsPublic, answerKeys] = await Promise.all([
          repo.listQuestionsByQuiz(quiz.id),
          repo.listAnswerKeysByQuiz(quiz.id),
        ]);
        const keyMap = new Map(answerKeys.map((k) => [k.questionId, k]));
        const questionsWithKeys = questionsPublic.map((q) => ({
          ...q,
          correctOptionIndex: keyMap.get(q.id)?.correctOptionIndex ?? 0,
          explanation: keyMap.get(q.id)?.explanation ?? '',
        }));

        let liveState = await liveHub.getOrInitLiveState(quiz);
        const now = Date.now();

        const releaseAtIndex = async (
          targetIdx: number,
          customTimeSeconds?: number,
          isRevisit = false
        ): Promise<boolean> => {
          if (targetIdx < 0 || targetIdx >= questionsWithKeys.length) {
            errorStatus = 400;
            errorBody = { error: 'Selected question index is out of range.' };
            return false;
          }
          const targetQ = questionsWithKeys[targetIdx];
          const timeLimitSec =
            typeof customTimeSeconds === 'number' && customTimeSeconds >= 5
              ? Math.floor(customTimeSeconds)
              : Math.max(5, targetQ.timerSeconds || quiz.config.defaultQuestionTimerSeconds || 45);

          const releasedIds = liveState.releasedQuestionIds.includes(targetQ.id)
            ? liveState.releasedQuestionIds
            : [...liveState.releasedQuestionIds, targetQ.id];

          liveState = {
            ...liveState,
            status: 'LIVE',
            stage: 'QUESTION_LIVE',
            currentQuestionIndex: targetIdx,
            currentQuestionId: targetQ.id,
            releasedQuestionIds: releasedIds,
            questionTimeLimitSeconds: timeLimitSec,
            questionReleasedAt: now,
            questionDeadlineAt: now + timeLimitSec * 1000,
            timerStatus: 'RUNNING',
            timerPausedRemainingMs: null,
            timerTotalPausedMs: 0,
            responsesLocked: false,
            answerRevealed: false,
            explanationVisible: false,
            updatedAt: now,
          };

          await repo.saveLiveSession(liveState);
          await repo.saveQuiz({
            ...quiz,
            status: 'LIVE',
            startedAt: quiz.startedAt ?? now,
            pausedAt: null,
            config: {
              ...quiz.config,
              mode: 'SYNCHRONIZED',
              synchronizedCurrentQuestionIndex: targetIdx,
              synchronizedQuestionStartedAt: now,
            },
            updatedAt: now,
          });
          liveHub.scheduleDeadlineLock(quiz.id, liveState);

          await logAudit({
            req,
            action: 'LIVE_QUESTION_RELEASED',
            targetType: 'QUIZ',
            targetId: quiz.id,
            summary: `${isRevisit ? 'Revisited' : 'Released'} Q${targetIdx + 1} (${timeLimitSec}s timer) in live quiz "${quiz.title}"`,
          });
          return true;
        };

        switch (action) {
          case 'START_LIVE_QUIZ': {
            const readiness = evaluateExamReadiness(quiz, questionsWithKeys);
            if (!readiness.isLaunchable) {
              errorStatus = 400;
              errorBody = {
                error:
                  'Cannot start live quiz: mandatory readiness checklist requirements are incomplete.',
                readiness,
              };
              return;
            }

            liveState = {
              ...liveState,
              status: 'LIVE',
              stage: liveState.currentQuestionId ? liveState.stage : 'WAITING_ROOM',
              updatedAt: now,
            };
            await repo.saveLiveSession(liveState);
            await repo.saveQuiz({
              ...quiz,
              status: 'LIVE',
              startedAt: quiz.startedAt ?? now,
              pausedAt: null,
              config: {
                ...quiz.config,
                mode: 'SYNCHRONIZED',
              },
              updatedAt: now,
            });
            await logAudit({
              req,
              action: 'EXAM_STARTED',
              targetType: 'QUIZ',
              targetId: quiz.id,
              summary: `Started host-controlled live quiz "${quiz.title}"`,
            });
            break;
          }

          case 'RELEASE_QUESTION': {
            if (quiz.status !== 'LIVE' && liveState.status !== 'LIVE') {
              const readiness = evaluateExamReadiness(quiz, questionsWithKeys);
              if (!readiness.isLaunchable) {
                errorStatus = 400;
                errorBody = {
                  error: 'Complete mandatory readiness checks before releasing questions.',
                  readiness,
                };
                return;
              }
            }
            const reqIdx =
              typeof req.body?.questionIndex === 'number'
                ? Math.floor(req.body.questionIndex)
                : liveState.currentQuestionIndex < 0
                  ? 0
                  : liveState.currentQuestionIndex;
            const customTime =
              typeof req.body?.timeLimitSeconds === 'number'
                ? req.body.timeLimitSeconds
                : undefined;
            await releaseAtIndex(reqIdx, customTime, false);
            break;
          }

          case 'START_TIMER': {
            if (liveState.status !== 'LIVE' || !liveState.currentQuestionId) {
              errorStatus = 400;
              errorBody = { error: 'Release a question before starting the timer.' };
              return;
            }
            const sec =
              typeof req.body?.timeLimitSeconds === 'number' && req.body.timeLimitSeconds >= 5
                ? Math.floor(req.body.timeLimitSeconds)
                : liveState.questionTimeLimitSeconds;
            liveState = {
              ...liveState,
              stage: 'QUESTION_LIVE',
              questionTimeLimitSeconds: sec,
              questionReleasedAt: liveState.questionReleasedAt ?? now,
              questionDeadlineAt: now + sec * 1000,
              timerStatus: 'RUNNING',
              timerPausedRemainingMs: null,
              responsesLocked: false,
              updatedAt: now,
            };
            await repo.saveLiveSession(liveState);
            liveHub.scheduleDeadlineLock(quiz.id, liveState);
            break;
          }

          case 'PAUSE_TIMER': {
            if (liveState.timerStatus !== 'RUNNING' || !liveState.questionDeadlineAt) {
              errorStatus = 400;
              errorBody = { error: 'Question timer is not currently running.' };
              return;
            }
            const remainingMs = Math.max(0, liveState.questionDeadlineAt - now);
            liveState = {
              ...liveState,
              timerStatus: 'PAUSED',
              timerPausedRemainingMs: remainingMs,
              questionDeadlineAt: null,
              updatedAt: now,
            };
            await repo.saveLiveSession(liveState);
            liveHub.clearDeadlineTimer(quiz.id);
            break;
          }

          case 'RESUME_TIMER': {
            if (liveState.timerStatus !== 'PAUSED') {
              errorStatus = 400;
              errorBody = { error: 'Question timer is not paused.' };
              return;
            }
            const remainingMs = Math.max(1000, liveState.timerPausedRemainingMs ?? 10_000);
            const pausedInterval = Math.max(0, now - liveState.updatedAt);
            liveState = {
              ...liveState,
              status: 'LIVE',
              stage: 'QUESTION_LIVE',
              timerStatus: 'RUNNING',
              timerPausedRemainingMs: null,
              timerTotalPausedMs: liveState.timerTotalPausedMs + pausedInterval,
              questionDeadlineAt: now + remainingMs,
              responsesLocked: false,
              updatedAt: now,
            };
            await repo.saveLiveSession(liveState);
            liveHub.scheduleDeadlineLock(quiz.id, liveState);
            break;
          }

          case 'SET_QUESTION_TIME_LIMIT': {
            const sec = Math.floor(Number(req.body?.timeLimitSeconds));
            if (!Number.isFinite(sec) || sec < 5 || sec > 600) {
              errorStatus = 400;
              errorBody = { error: 'Question time limit must be between 5 and 600 seconds.' };
              return;
            }
            const targetQId =
              typeof req.body?.questionId === 'string' && req.body.questionId
                ? req.body.questionId
                : liveState.currentQuestionId;

            if (targetQId) {
              const q = await repo.getQuestionById(targetQId);
              if (q && q.quizId === quiz.id) {
                await repo.saveQuestion({ ...q, timerSeconds: sec, updatedAt: now });
              }
            }

            if (!targetQId || targetQId === liveState.currentQuestionId) {
              const nextDeadline =
                liveState.timerStatus === 'RUNNING' && liveState.questionReleasedAt
                  ? liveState.questionReleasedAt + liveState.timerTotalPausedMs + sec * 1000
                  : liveState.questionDeadlineAt;

              liveState = {
                ...liveState,
                questionTimeLimitSeconds: sec,
                questionDeadlineAt:
                  nextDeadline !== null ? Math.max(now + 2000, nextDeadline) : null,
                timerPausedRemainingMs:
                  liveState.timerStatus === 'PAUSED'
                    ? Math.min(sec * 1000, liveState.timerPausedRemainingMs ?? sec * 1000)
                    : liveState.timerPausedRemainingMs,
                updatedAt: now,
              };
              await repo.saveLiveSession(liveState);
              liveHub.scheduleDeadlineLock(quiz.id, liveState);
            }
            break;
          }

          case 'LOCK_RESPONSES': {
            if (!liveState.currentQuestionId) {
              errorStatus = 400;
              errorBody = { error: 'No active question to lock.' };
              return;
            }
            liveState = {
              ...liveState,
              stage: liveState.answerRevealed ? 'ANSWER_REVEALED' : 'RESPONSES_LOCKED',
              timerStatus: 'LOCKED',
              responsesLocked: true,
              timerPausedRemainingMs: null,
              updatedAt: now,
            };
            await repo.saveLiveSession(liveState);
            liveHub.clearDeadlineTimer(quiz.id);
            await logAudit({
              req,
              action: 'LIVE_RESPONSES_LOCKED',
              targetType: 'QUIZ',
              targetId: quiz.id,
              summary: `Locked responses for Q${liveState.currentQuestionIndex + 1} in "${quiz.title}"`,
            });
            break;
          }

          case 'REVEAL_ANSWER': {
            if (!liveState.currentQuestionId) {
              errorStatus = 400;
              errorBody = { error: 'No active question to reveal.' };
              return;
            }
            const showExp =
              typeof req.body?.showExplanation === 'boolean'
                ? req.body.showExplanation
                : true;
            liveState = {
              ...liveState,
              stage: 'ANSWER_REVEALED',
              timerStatus: 'LOCKED',
              responsesLocked: true,
              answerRevealed: true,
              explanationVisible: showExp,
              updatedAt: now,
            };
            await repo.saveLiveSession(liveState);
            liveHub.clearDeadlineTimer(quiz.id);
            await logAudit({
              req,
              action: 'LIVE_ANSWER_REVEALED',
              targetType: 'QUIZ',
              targetId: quiz.id,
              summary: `Revealed answer for Q${liveState.currentQuestionIndex + 1} in "${quiz.title}"`,
            });
            break;
          }

          case 'TOGGLE_EXPLANATION': {
            liveState = {
              ...liveState,
              explanationVisible:
                typeof req.body?.visible === 'boolean'
                  ? req.body.visible
                  : !liveState.explanationVisible,
              updatedAt: now,
            };
            await repo.saveLiveSession(liveState);
            break;
          }

          case 'NEXT_QUESTION': {
            if (liveState.status !== 'LIVE') {
              errorStatus = 400;
              errorBody = { error: 'Start or resume the live session before advancing.' };
              return;
            }
            const nextIdx = liveState.currentQuestionIndex + 1;
            if (nextIdx >= questionsWithKeys.length) {
              errorStatus = 400;
              errorBody = {
                error: 'This is already the final question. Click "End Quiz" when ready.',
              };
              return;
            }
            await releaseAtIndex(nextIdx, undefined, false);
            break;
          }

          case 'SKIP_QUESTION': {
            if (liveState.status !== 'LIVE') {
              errorStatus = 400;
              errorBody = { error: 'Session must be live to skip a question.' };
              return;
            }
            if (
              liveState.currentQuestionId &&
              !liveState.skippedQuestionIds.includes(liveState.currentQuestionId)
            ) {
              liveState = {
                ...liveState,
                skippedQuestionIds: [...liveState.skippedQuestionIds, liveState.currentQuestionId],
              };
            }
            await logAudit({
              req,
              action: 'LIVE_QUESTION_SKIPPED',
              targetType: 'QUIZ',
              targetId: quiz.id,
              summary: `Skipped Q${liveState.currentQuestionIndex + 1} in "${quiz.title}"`,
            });

            const nextIdx = liveState.currentQuestionIndex + 1;
            if (nextIdx < questionsWithKeys.length) {
              await releaseAtIndex(nextIdx, undefined, false);
            } else {
              liveState = {
                ...liveState,
                stage: 'RESPONSES_LOCKED',
                responsesLocked: true,
                timerStatus: 'LOCKED',
                updatedAt: now,
              };
              await repo.saveLiveSession(liveState);
              liveHub.clearDeadlineTimer(quiz.id);
            }
            break;
          }

          case 'REVISIT_QUESTION': {
            if (!quiz.config.allowRevisiting) {
              errorStatus = 403;
              errorBody = {
                error:
                  'Revisiting questions is disabled in Examination Configuration. Enable "Allow revisiting previous questions" to permit revisits.',
              };
              return;
            }
            const targetIdx = Math.floor(Number(req.body?.questionIndex));
            if (!Number.isFinite(targetIdx) || targetIdx < 0 || targetIdx >= questionsWithKeys.length) {
              errorStatus = 400;
              errorBody = { error: 'Invalid question index to revisit.' };
              return;
            }
            await releaseAtIndex(targetIdx, undefined, true);
            break;
          }

          case 'PAUSE_SESSION': {
            if (liveState.status !== 'LIVE') {
              errorStatus = 400;
              errorBody = { error: 'Only an active live session can be paused.' };
              return;
            }
            const remainingMs =
              liveState.timerStatus === 'RUNNING' && liveState.questionDeadlineAt
                ? Math.max(0, liveState.questionDeadlineAt - now)
                : liveState.timerPausedRemainingMs;

            liveState = {
              ...liveState,
              status: 'PAUSED',
              timerStatus:
                liveState.timerStatus === 'RUNNING' ? 'PAUSED' : liveState.timerStatus,
              timerPausedRemainingMs: remainingMs,
              questionDeadlineAt: null,
              updatedAt: now,
            };
            await repo.saveLiveSession(liveState);
            await repo.saveQuiz({ ...quiz, status: 'PAUSED', pausedAt: now, updatedAt: now });
            liveHub.clearDeadlineTimer(quiz.id);

            await logAudit({
              req,
              action: 'EXAM_PAUSED',
              targetType: 'QUIZ',
              targetId: quiz.id,
              summary: `Paused live quiz "${quiz.title}"`,
            });
            break;
          }

          case 'RESUME_SESSION': {
            if (liveState.status !== 'PAUSED') {
              errorStatus = 400;
              errorBody = { error: 'Only a paused live session can be resumed.' };
              return;
            }
            const pausedDuration = quiz.pausedAt ? Math.max(0, now - quiz.pausedAt) : 0;
            const shouldResumeTimer =
              liveState.stage === 'QUESTION_LIVE' &&
              !liveState.responsesLocked &&
              liveState.timerPausedRemainingMs !== null;

            liveState = {
              ...liveState,
              status: 'LIVE',
              timerStatus: shouldResumeTimer ? 'RUNNING' : liveState.timerStatus,
              questionDeadlineAt: shouldResumeTimer
                ? now + Math.max(1000, liveState.timerPausedRemainingMs ?? 5000)
                : liveState.questionDeadlineAt,
              timerPausedRemainingMs: shouldResumeTimer ? null : liveState.timerPausedRemainingMs,
              timerTotalPausedMs: liveState.timerTotalPausedMs + pausedDuration,
              updatedAt: now,
            };
            await repo.saveLiveSession(liveState);
            await repo.saveQuiz({ ...quiz, status: 'LIVE', pausedAt: null, updatedAt: now });
            liveHub.scheduleDeadlineLock(quiz.id, liveState);

            await logAudit({
              req,
              action: 'EXAM_RESUMED',
              targetType: 'QUIZ',
              targetId: quiz.id,
              summary: `Resumed live quiz "${quiz.title}"`,
            });
            break;
          }

          case 'TOGGLE_LEADERBOARD': {
            // CRITICAL GUARANTEE: Never resets, pauses, or interrupts the active quiz session or timer!
            const nextDisplay =
              typeof req.body?.display === 'boolean'
                ? req.body.display
                : !liveState.displayLeaderboard;

            liveState = toggleDisplayLeaderboardState(liveState, nextDisplay, {
              participantCanViewLeaderboard:
                typeof req.body?.participantCanViewLeaderboard === 'boolean'
                  ? req.body.participantCanViewLeaderboard
                  : undefined,
              leaderboardVisibleLimit:
                typeof req.body?.leaderboardVisibleLimit === 'number'
                  ? req.body.leaderboardVisibleLimit
                  : undefined,
              now,
            });

            await repo.saveLiveSession(liveState);
            await logAudit({
              req,
              action: 'LIVE_LEADERBOARD_TOGGLED',
              targetType: 'QUIZ',
              targetId: quiz.id,
              summary: `${nextDisplay ? 'Displayed' : 'Hid'} live leaderboard in "${quiz.title}" (participant visibility: ${liveState.participantCanViewLeaderboard ? 'enabled' : 'restricted'})`,
            });
            break;
          }

          case 'END_LIVE_QUIZ': {
            liveHub.clearDeadlineTimer(quiz.id);
            liveState = {
              ...liveState,
              status: 'ENDED',
              stage: 'SESSION_ENDED',
              timerStatus: 'LOCKED',
              responsesLocked: true,
              questionDeadlineAt: null,
              timerPausedRemainingMs: null,
              updatedAt: now,
            };
            await repo.saveLiveSession(liveState);

            // Lock all active participant sessions in a single WriteBatch
            const sessions = await repo.listSessionsByQuiz(quiz.id);
            const sessionsToClose = sessions
              .filter((s) => s.status === 'IN_PROGRESS')
              .map((s) => ({
                ...s,
                status: 'SUBMITTED' as const,
                submittedAt: now,
                lastActiveAt: now,
              }));
            if (sessionsToClose.length > 0) {
              await repo.saveSessionsBatch(sessionsToClose);
            }

            // Recompute final backend-maintained leaderboard & create official report for Admin approval
            const baseBoard = await liveHub.recomputeAndPersistLeaderboard(quiz);
            const [totalRegistered, integrityEvents, freshSessions] = await Promise.all([
              typeof quiz.registeredCount === 'number'
                ? Promise.resolve(quiz.registeredCount)
                : repo.countRegistrationsByQuiz(quiz.id),
              repo.listIntegrityEventsByQuiz(quiz.id),
              repo.listSessionsByQuiz(quiz.id),
            ]);

            const sessionByUser = new Map(freshSessions.map((s) => [s.userId, s]));
            const eventsBySession = new Map<string, IntegrityEventRecord[]>();
            for (const ev of integrityEvents) {
              const arr = eventsBySession.get(ev.sessionId) ?? [];
              arr.push(ev);
              eventsBySession.set(ev.sessionId, arr);
            }

            const riskBySession = new Map<string, IntegrityRiskLevel>();
            const flaggedCount = freshSessions.filter((s) => {
              const summary = evaluateIntegritySummary({
                sessionId: s.id,
                quizId: quiz.id,
                quizTitle: quiz.title,
                participantId: s.participantId,
                participantName: s.participantName,
                college: s.college,
                events: eventsBySession.get(s.id) ?? [],
                policy: quiz.config.integrityPolicy,
              });
              riskBySession.set(s.id, summary.riskLevel);
              return summary.flaggedForHumanReview;
            }).length;

            const totalQuestions = questionsWithKeys.length;
            const maxPossibleScore =
              Math.round(
                questionsWithKeys.reduce(
                  (sum, q) => sum + (q.marks > 0 ? q.marks : quiz.config.scoring.defaultCorrectMarks),
                  0
                ) * 100
              ) / 100;

            let clampedZeroScore = 0;
            if (quiz.config.scoring.minScoreLimit !== null && quiz.config.scoring.minScoreLimit !== undefined) {
              clampedZeroScore = Math.max(quiz.config.scoring.minScoreLimit, clampedZeroScore);
            }
            if (quiz.config.scoring.maxScoreLimit !== null && quiz.config.scoring.maxScoreLimit !== undefined) {
              clampedZeroScore = Math.min(quiz.config.scoring.maxScoreLimit, clampedZeroScore);
            }

            const rankedUserIds = new Set(baseBoard.map((e) => e.userId));
            const zeroAnswerSessions = freshSessions
              .filter((s) => !rankedUserIds.has(s.userId))
              .sort((a, b) => a.participantId.localeCompare(b.participantId));

            const completeLiveBoard = [
              ...baseBoard,
              ...zeroAnswerSessions.map((s, idx) => ({
                id: `${quiz.id}_${s.userId}`,
                quizId: quiz.id,
                userId: s.userId,
                participantId: s.participantId,
                participantName: s.participantName,
                college: s.college,
                batchYear: s.batchYear,
                totalScore: clampedZeroScore,
                maxPossibleScore,
                correctCount: 0,
                incorrectCount: 0,
                answeredCount: 0,
                totalResponseTimeMs: 0,
                lastSubmittedAt: s.submittedAt ?? now,
                integrityRiskLevel: riskBySession.get(s.id) ?? ('NORMAL' as const),
                updatedAt: now,
                rank: baseBoard.length + idx + 1,
              })),
            ];

            if (zeroAnswerSessions.length > 0) {
              await repo.replaceLiveLeaderboardForQuiz(quiz.id, completeLiveBoard);
            }

            const reportLeaderboard: LeaderboardEntry[] = completeLiveBoard.map((entry) => ({
              rank: entry.rank,
              sessionId: sessionByUser.get(entry.userId)?.id ?? `live_${quiz.id}_${entry.userId}`,
              participantId: entry.participantId,
              participantName: entry.participantName,
              college: entry.college,
              batchYear: entry.batchYear,
              totalScore: entry.totalScore,
              maxPossibleScore: entry.maxPossibleScore,
              correctCount: entry.correctCount,
              incorrectCount: entry.incorrectCount,
              unansweredCount: Math.max(0, totalQuestions - entry.answeredCount),
              totalResponseTimeMs: entry.totalResponseTimeMs,
              submittedAt: entry.lastSubmittedAt,
              integrityRiskLevel: entry.integrityRiskLevel,
            }));

            const scores = reportLeaderboard.map((e) => e.totalScore);
            const averageScore =
              scores.length > 0
                ? Math.round((scores.reduce((sum, v) => sum + v, 0) / scores.length) * 100) / 100
                : 0;

            const report: QuizReportRecord = {
              id: quiz.id,
              quizId: quiz.id,
              quizTitle: quiz.title,
              preparedBy: req.user!.id,
              preparedByName: req.user!.fullName,
              preparedAt: now,
              totalRegistered,
              totalStarted: Math.max(freshSessions.length, completeLiveBoard.length),
              totalSubmitted: Math.max(freshSessions.length, completeLiveBoard.length),
              averageScore,
              highestScore: scores.length > 0 ? Math.max(...scores) : 0,
              lowestScore: scores.length > 0 ? Math.min(...scores) : 0,
              flaggedSessionsCount: flaggedCount,
              leaderboard: reportLeaderboard,
              approvalStatus: 'AWAITING_APPROVAL',
            };

            const completedQuiz: QuizEvent = {
              ...quiz,
              status: 'COMPLETED',
              endedAt: now,
              pausedAt: null,
              resultApprovalStatus: 'AWAITING_APPROVAL',
              resultRejectionReason: undefined,
              updatedAt: now,
            };
            await repo.saveQuizReportAndQuiz(report, completedQuiz);

            await logAudit({
              req,
              action: 'EXAM_ENDED',
              targetType: 'QUIZ',
              targetId: quiz.id,
              summary: `Ended live quiz "${quiz.title}", finalized ${completeLiveBoard.length} rankings, and submitted results for Administrator approval`,
            });
            broadcastReason = 'SESSION_ENDED';
            break;
          }

          default: {
            errorStatus = 400;
            errorBody = { error: `Unsupported live control action: ${action}` };
            return;
          }
        }
      });

      if (errorStatus && errorBody) {
        res.status(errorStatus).json(errorBody);
        return;
      }

      await liveHub.broadcastQuizUpdate(quizCheck.id, broadcastReason);
      const snapshot = await liveHub.buildHostSnapshot(quizCheck.id);
      res.json(snapshot);
    }
  );

  // --------------------------------------------------------------------------
  // 3. PARTICIPANT LIVE QUIZ: JOIN WAITING ROOM / RECONNECT & SYNC
  // --------------------------------------------------------------------------
  router.post(
    '/live/:quizId/join',
    requireAuth,
    requireRole('PARTICIPANT'),
    async (req: AuthenticatedRequest, res) => {
      const quiz = await repo.getQuizById(req.params.quizId);
      if (!quiz) {
        res.status(404).json({ error: 'Quiz event not found.' });
        return;
      }
      if (!['PUBLISHED', 'READY', 'LIVE', 'PAUSED', 'COMPLETED'].includes(quiz.status)) {
        res.status(400).json({ error: 'This quiz event is not open for participants.' });
        return;
      }

      const reg = await repo.getRegistration(quiz.id, req.user!.id);
      if (!reg || reg.status !== 'REGISTERED') {
        res.status(403).json({
          error: 'You must register for this event before joining the live quiz room.',
        });
        return;
      }

      const snapshot = await liveHub.buildParticipantSnapshot(quiz.id, req.user!.id);
      if (!snapshot) {
        res.status(404).json({ error: 'Unable to initialize live participant session.' });
        return;
      }

      // Record device info on participant's session for integrity monitoring
      const existingSession = await repo.getSessionById(snapshot.sessionId);
      if (existingSession) {
        await repo.saveSession({
          ...existingSession,
          lastActiveAt: Date.now(),
          deviceInfo: {
            viewportWidth: Number(req.body?.viewportWidth) || existingSession.deviceInfo.viewportWidth,
            viewportHeight:
              Number(req.body?.viewportHeight) || existingSession.deviceInfo.viewportHeight,
            isTabletSuspected: Boolean(req.body?.isTabletSuspected),
            fullscreenSupported: Boolean(req.body?.fullscreenSupported),
          },
        });
      }

      res.json(snapshot);
    }
  );

  // --------------------------------------------------------------------------
  // 4. PARTICIPANT LIVE QUIZ: AUTHORITATIVE ANSWER SUBMISSION + DYNAMIC SCORING
  // --------------------------------------------------------------------------
  router.post(
    '/live/:quizId/respond',
    requireAuth,
    requireRole('PARTICIPANT'),
    async (req: AuthenticatedRequest, res) => {
      const quizId = req.params.quizId;
      const userId = req.user!.id;
      const { questionId, selectedOptionIndex, idempotencyKey } = req.body ?? {};

      if (typeof questionId !== 'string' || !questionId.trim()) {
        res.status(400).json({ error: 'questionId is required.' });
        return;
      }

      const optIdx = Number(selectedOptionIndex);
      if (!Number.isInteger(optIdx) || optIdx < 0) {
        res.status(400).json({ error: 'Select a valid answer option.' });
        return;
      }

      let errorStatus: number | null = null;
      let errorMsg: string | null = null;
      let savedResponse: LiveResponseRecord | null = null;
      let shouldBroadcast = false;
      let broadcastReason = 'RESPONSE_SUBMITTED';

      await liveHub.withQuizLock(quizId, async () => {
        const [quiz, reg] = await Promise.all([
          repo.getQuizById(quizId),
          repo.getRegistration(quizId, userId),
        ]);

        if (!quiz) {
          errorStatus = 404;
          errorMsg = 'Quiz event not found.';
          return;
        }
        if (!reg || reg.status !== 'REGISTERED') {
          errorStatus = 403;
          errorMsg = 'You are not registered for this quiz.';
          return;
        }

        const liveState = await liveHub.getOrInitLiveState(quiz);
        const now = Date.now();

        const windowCheck = validateLiveSubmissionWindow({
          liveState,
          questionId,
          now,
        });

        if (!windowCheck.allowed) {
          if (windowCheck.shouldLockExpired) {
            await repo.saveLiveSession({
              ...liveState,
              stage: 'RESPONSES_LOCKED',
              timerStatus: 'EXPIRED',
              responsesLocked: true,
              updatedAt: now,
            });
            liveHub.clearDeadlineTimer(quiz.id);
            shouldBroadcast = true;
            broadcastReason = 'TIMER_EXPIRED_LOCKED';
          }
          errorStatus = 409;
          errorMsg = windowCheck.reason ?? 'Answer submission is currently closed.';
          return;
        }

        // Idempotency / duplicate submission lock: once submitted, cannot change or double-score
        const existingResp = await repo.getLiveResponse(quiz.id, questionId, userId);
        if (existingResp) {
          if (
            typeof idempotencyKey === 'string' &&
            existingResp.idempotencyKey &&
            existingResp.idempotencyKey === idempotencyKey
          ) {
            savedResponse = existingResp;
            return;
          }
          errorStatus = 409;
          errorMsg = 'Your answer for this question has already been submitted and locked.';
          return;
        }

        const [question, answerKey] = await Promise.all([
          repo.getQuestionById(questionId),
          repo.getAnswerKeyByQuestionId(questionId),
        ]);

        if (!question || question.quizId !== quiz.id || !answerKey) {
          errorStatus = 404;
          errorMsg = 'Active question could not be found.';
          return;
        }
        if (optIdx >= question.options.length) {
          errorStatus = 400;
          errorMsg = 'Selected option index is out of range.';
          return;
        }

        const releasedAt = liveState.questionReleasedAt ?? now;
        const effectiveTimeLimit =
          liveState.questionTimeLimitSeconds > 0
            ? liveState.questionTimeLimitSeconds
            : question.timerSeconds;

        const responseTimeMs = computeEffectiveResponseTimeMs({
          releasedAt,
          submittedAt: now,
          timerTotalPausedMs: liveState.timerTotalPausedMs,
          timeLimitSeconds: effectiveTimeLimit,
        });

        // Trusted server-side scoring against isolated answer_keys
        const graded = gradeLiveResponse({
          selectedOptionIndex: optIdx,
          correctOptionIndex: answerKey.correctOptionIndex,
          questionMarks: question.marks,
          timeLimitSeconds: effectiveTimeLimit,
          responseTimeMs,
          scoring: quiz.config.scoring,
        });

        const session = await repo.getSessionByQuizAndUser(quiz.id, userId);
        const sessionId = session?.id ?? `live_${quiz.id}_${userId}`;

        const liveRecord: LiveResponseRecord = {
          id: `${quiz.id}_${questionId}_${userId}`,
          quizId: quiz.id,
          questionId,
          sessionId,
          userId,
          participantId: reg.participantId,
          participantName: reg.fullName,
          college: reg.college,
          batchYear: reg.batchYear,
          selectedOptionIndex: optIdx,
          releasedAt,
          submittedAt: now,
          responseTimeMs,
          isCorrect: graded.isCorrect,
          awardedMarks: graded.awardedMarks,
          maxMarks: graded.maxMarks,
          idempotencyKey: typeof idempotencyKey === 'string' ? idempotencyKey : undefined,
        };

        // Mirror into standard `responses` collection for unified post-approval answer review
        const legacyRecord: QuestionResponseRecord = {
          id: `${sessionId}_${questionId}`,
          quizId: quiz.id,
          sessionId,
          userId,
          participantId: reg.participantId,
          questionId,
          selectedOriginalOptionIndex: optIdx,
          deliveredAt: releasedAt,
          answeredAt: now,
          responseTimeMs,
          isCorrect: graded.isCorrect,
          awardedMarks: graded.awardedMarks,
          idempotencyKey: liveRecord.idempotencyKey,
          updatedAt: now,
        };

        // Recompute leaderboard with the incoming submission and commit all 4 docs in 1 WriteBatch
        const leaderboardEntries = await liveHub.computeLiveLeaderboard(quiz, liveRecord);
        await repo.saveLiveSubmissionBatch({
          liveRecord,
          legacyRecord,
          leaderboardEntries,
          liveSessionState: {
            ...liveState,
            leaderboardVersion: liveState.leaderboardVersion + 1,
            submittedCount: (liveState.submittedCount ?? 0) + 1,
            updatedAt: now,
          },
        });

        savedResponse = liveRecord;
        shouldBroadcast = true;
      });

      if (shouldBroadcast) {
        await liveHub.broadcastQuizUpdate(quizId, broadcastReason);
      }

      if (errorStatus && errorMsg) {
        res.status(errorStatus).json({ error: errorMsg });
        return;
      }

      // STRICT ANTI-LEAK: Never return isCorrect or awardedMarks until host reveals answer
      res.status(201).json({
        saved: true,
        questionId,
        selectedOptionIndex: savedResponse!.selectedOptionIndex,
        submittedAt: savedResponse!.submittedAt,
        responseTimeMs: savedResponse!.responseTimeMs,
      });
    }
  );
}
