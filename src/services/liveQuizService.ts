// ============================================================================
// HOST-CONTROLLED LIVE QUIZ ENGINE SERVICE (FIREBASE SPARK CLIENT SDK)
// Replaces Express /ws/live + /api/live/* + /api/qm/quizzes/:quizId/live/*
// + Cloud Tasks deadline locking with direct Firestore state & onSnapshot sync.
//
// Spark Architecture & Security Notes:
// 1. Zero per-second DB writes: timers rely strictly on shared `questionDeadlineAt`.
// 2. Security-rule-enforced submission window: `firestore.rules` rejects participant
//    submissions if `responsesLocked == true`, `stage != 'QUESTION_LIVE'`, or
//    `request.time.toMillis() > liveSession.questionDeadlineAt + 3000`.
// 3. Authoritative grading: participants write `isGraded: false, isCorrect: false,
//    awardedMarks: 0` (prevented from self-grading in rules). The Quiz Master's
//    Control Room (which has read access to `answer_keys`) grades incoming responses
//    and maintains `live_leaderboards/{quizId}`.
// ============================================================================

import {
  collection,
  doc,
  getDoc,
  getDocs,
  limit,
  query,
  setDoc,
  updateDoc,
  where,
  writeBatch,
  type DocumentData,
} from 'firebase/firestore';
import { evaluateIntegritySummary } from '../../shared/integrity';
import {
  computeEffectiveResponseTimeMs,
  createInitialLiveState,
  gradeLiveResponse,
  recomputeLiveLeaderboard,
  toggleDisplayLeaderboardState,
  validateLiveSubmissionWindow,
} from '../../shared/liveEngine';
import { evaluateExamReadiness } from '../../shared/readiness';
import type {
  IntegrityEventRecord,
  IntegrityRiskLevel,
  LeaderboardEntry,
  LiveLeaderboardEntry,
  LiveParticipantSnapshot,
  LiveQuizSessionState,
  LiveResponseRecord,
  PublicUser,
  QuestionPublic,
  QuestionResponseRecord,
  QuestionWithKey,
  QuizEvent,
  QuizReportRecord,
  QuizSessionRecord,
  RegistrationRecord,
} from '../../shared/types';
import { ApiError } from '../lib/api';
import { handleFirestoreError, OperationType } from '../lib/firebase';
import {
  appendAuditLog,
  assertQuizMasterOrAdminAccess,
  commitSetsInBatches,
  getDbOrThrow,
  getQuizByIdOrThrow,
  stripUndefined,
} from './firestoreCore';
import { listIntegrityEventsByQuiz, listIntegrityEventsBySession } from './integrityService';
import {
  combineQuestionsWithKeys,
  listQuestionsByQuiz,
  listRegistrationsByQuiz,
  listSessionsByQuiz,
  saveQuizReportAndResults,
} from './quizCatalogService';

export type SparkLiveResponse = LiveResponseRecord & { isGraded?: boolean };

function toLiveSessionPayload(state: LiveQuizSessionState): Record<string, unknown> {
  return stripUndefined({
    ...state,
    isPaused: state.status === 'PAUSED',
    answersLocked: state.responsesLocked,
    leaderboardVisible: state.displayLeaderboard,
  });
}

export async function getOrInitLiveStateForHost(quiz: QuizEvent): Promise<LiveQuizSessionState> {
  const db = getDbOrThrow();
  try {
    const snap = await getDoc(doc(db, 'live_sessions', quiz.id));
    if (snap.exists()) {
      return snap.data() as LiveQuizSessionState;
    }
    const fresh = createInitialLiveState(
      quiz.id,
      quiz.config.defaultQuestionTimerSeconds,
      quiz.config.showLiveLeaderboard
    );
    await setDoc(doc(db, 'live_sessions', quiz.id), toLiveSessionPayload(fresh));
    return fresh;
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `live_sessions/${quiz.id}`);
  }
}

export async function gradeUngradedLiveResponsesAndSyncLeaderboard(params: {
  quiz: QuizEvent;
  questionsWithKeys: QuestionWithKey[];
  liveState?: LiveQuizSessionState | null;
  responses?: SparkLiveResponse[];
  sessions?: QuizSessionRecord[];
  integrityEvents?: IntegrityEventRecord[];
  forceLeaderboardWrite?: boolean;
}): Promise<{
  gradedCount: number;
  leaderboard: LiveLeaderboardEntry[];
}> {
  const db = getDbOrThrow();
  const { quiz, questionsWithKeys } = params;
  const qMap = new Map(questionsWithKeys.map((q) => [q.id, q]));

  const [rawResponses, sessions, integrityEvents] = await Promise.all([
    params.responses
      ? Promise.resolve(params.responses)
      : getDocs(query(collection(db, 'live_responses'), where('quizId', '==', quiz.id))).then((s) =>
          s.docs.map((d) => d.data() as SparkLiveResponse)
        ),
    params.sessions ? Promise.resolve(params.sessions) : listSessionsByQuiz(quiz.id),
    params.integrityEvents
      ? Promise.resolve(params.integrityEvents)
      : listIntegrityEventsByQuiz(quiz.id),
  ]);

  const ungraded = rawResponses.filter((r) => r.isGraded === false);
  const now = Date.now();
  const updatedResponsesMap = new Map(rawResponses.map((r) => [r.id, r]));

  if (ungraded.length > 0) {
    const batch = writeBatch(db);
    for (const lr of ungraded) {
      const q = qMap.get(lr.questionId);
      if (!q) continue;
      const effectiveTimeLimit =
        lr.maxMarks > 0 && params.liveState?.currentQuestionId === q.id
          ? Math.max(5, params.liveState.questionTimeLimitSeconds || q.timerSeconds)
          : Math.max(5, q.timerSeconds || quiz.config.defaultQuestionTimerSeconds || 45);

      const graded = gradeLiveResponse({
        selectedOptionIndex: lr.selectedOptionIndex,
        correctOptionIndex: q.correctOptionIndex,
        questionMarks: q.marks,
        timeLimitSeconds: effectiveTimeLimit,
        responseTimeMs: lr.responseTimeMs,
        scoring: quiz.config.scoring,
      });

      const patched: SparkLiveResponse = {
        ...lr,
        isCorrect: graded.isCorrect,
        awardedMarks: graded.awardedMarks,
        maxMarks: graded.maxMarks,
        isGraded: true,
      };
      updatedResponsesMap.set(lr.id, patched);

      batch.update(doc(db, 'live_responses', lr.id), {
        isCorrect: graded.isCorrect,
        awardedMarks: graded.awardedMarks,
        maxMarks: graded.maxMarks,
        isGraded: true,
      });

      const legacyId = `${lr.sessionId}_${lr.questionId}`;
      batch.set(
        doc(db, 'responses', legacyId),
        stripUndefined({
          id: legacyId,
          quizId: quiz.id,
          sessionId: lr.sessionId,
          userId: lr.userId,
          participantId: lr.participantId,
          questionId: lr.questionId,
          selectedOriginalOptionIndex: lr.selectedOptionIndex,
          deliveredAt: lr.releasedAt,
          answeredAt: lr.submittedAt,
          responseTimeMs: lr.responseTimeMs,
          isCorrect: graded.isCorrect,
          awardedMarks: graded.awardedMarks,
          ...(lr.idempotencyKey ? { idempotencyKey: lr.idempotencyKey } : {}),
          updatedAt: now,
        })
      );
    }
    await batch.commit();
  }

  const allResponses = Array.from(updatedResponsesMap.values());
  const eventsBySession = new Map<string, IntegrityEventRecord[]>();
  for (const ev of integrityEvents) {
    const arr = eventsBySession.get(ev.sessionId) ?? [];
    arr.push(ev);
    eventsBySession.set(ev.sessionId, arr);
  }

  const riskByUserId = new Map<string, IntegrityRiskLevel>();
  for (const s of sessions) {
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
    riskByUserId.set(s.userId, summary.riskLevel);
  }

  const leaderboard = recomputeLiveLeaderboard({
    quizId: quiz.id,
    questions: questionsWithKeys,
    responses: allResponses,
    scoring: quiz.config.scoring,
    tieBreakers: quiz.config.tieBreakers,
    integrityRiskByUserId: riskByUserId,
  });

  if (ungraded.length > 0 || params.forceLeaderboardWrite) {
    await setDoc(doc(db, 'live_leaderboards', quiz.id), {
      quizId: quiz.id,
      updatedAt: now,
      entries: stripUndefined(leaderboard),
    });

    if (params.liveState && ungraded.length > 0) {
      const currentQCount = params.liveState.currentQuestionId
        ? allResponses.filter((r) => r.questionId === params.liveState!.currentQuestionId).length
        : 0;
      await updateDoc(doc(db, 'live_sessions', quiz.id), {
        leaderboardVersion: (params.liveState.leaderboardVersion ?? 0) + 1,
        submittedCount: currentQCount,
        updatedAt: now,
      }).catch(() => {});
    }
  }

  return { gradedCount: ungraded.length, leaderboard };
}

export async function performLiveHostAction(params: {
  quizId: string;
  action: string;
  body?: Record<string, unknown>;
  actor: PublicUser;
}): Promise<LiveQuizSessionState> {
  const db = getDbOrThrow();
  const { quizId, action, body = {}, actor } = params;
  const quiz = await getQuizByIdOrThrow(quizId);
  assertQuizMasterOrAdminAccess(quiz, actor);

  try {
    const questionsWithKeys = await combineQuestionsWithKeys(quiz.id);
    let liveState = await getOrInitLiveStateForHost(quiz);
    const now = Date.now();

    const releaseAtIndex = async (
      targetIdx: number,
      customTimeSeconds?: number,
      isRevisit = false
    ): Promise<LiveQuizSessionState> => {
      if (targetIdx < 0 || targetIdx >= questionsWithKeys.length) {
        throw new ApiError('Selected question index is out of range.', 400);
      }
      const targetQ = questionsWithKeys[targetIdx];
      const timeLimitSec =
        typeof customTimeSeconds === 'number' && customTimeSeconds >= 5
          ? Math.floor(customTimeSeconds)
          : Math.max(5, targetQ.timerSeconds || quiz.config.defaultQuestionTimerSeconds || 45);

      const releasedIds = liveState.releasedQuestionIds.includes(targetQ.id)
        ? liveState.releasedQuestionIds
        : [...liveState.releasedQuestionIds, targetQ.id];

      const nextState: LiveQuizSessionState = {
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
        submittedCount: 0,
        updatedAt: now,
      };

      const batch = writeBatch(db);
      batch.set(doc(db, 'live_sessions', quiz.id), toLiveSessionPayload(nextState));
      batch.update(
        doc(db, 'quizzes', quiz.id),
        stripUndefined({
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
        })
      );
      await batch.commit();

      await appendAuditLog({
        actorId: actor.id,
        actorName: actor.fullName,
        actorRole: actor.role,
        action: 'LIVE_QUESTION_RELEASED',
        targetType: 'QUIZ',
        targetId: quiz.id,
        summary: `${isRevisit ? 'Revisited' : 'Released'} Q${targetIdx + 1} (${timeLimitSec}s timer) in live quiz "${quiz.title}"`,
      });
      return nextState;
    };

    switch (action) {
      case 'START_LIVE_QUIZ': {
        const readiness = evaluateExamReadiness(quiz, questionsWithKeys);
        if (!readiness.isLaunchable) {
          throw new ApiError(
            'Cannot start live quiz: mandatory readiness checklist requirements are incomplete.',
            400,
            { readiness }
          );
        }
        const nextState: LiveQuizSessionState = {
          ...liveState,
          status: 'LIVE',
          stage: liveState.currentQuestionId ? liveState.stage : 'WAITING_ROOM',
          updatedAt: now,
        };
        const batch = writeBatch(db);
        batch.set(doc(db, 'live_sessions', quiz.id), toLiveSessionPayload(nextState));
        batch.update(
          doc(db, 'quizzes', quiz.id),
          stripUndefined({
            status: 'LIVE',
            startedAt: quiz.startedAt ?? now,
            pausedAt: null,
            config: { ...quiz.config, mode: 'SYNCHRONIZED' },
            updatedAt: now,
          })
        );
        await batch.commit();
        await appendAuditLog({
          actorId: actor.id,
          actorName: actor.fullName,
          actorRole: actor.role,
          action: 'EXAM_STARTED',
          targetType: 'QUIZ',
          targetId: quiz.id,
          summary: `Started host-controlled live quiz "${quiz.title}"`,
        });
        return nextState;
      }

      case 'RELEASE_QUESTION': {
        if (quiz.status !== 'LIVE' && liveState.status !== 'LIVE') {
          const readiness = evaluateExamReadiness(quiz, questionsWithKeys);
          if (!readiness.isLaunchable) {
            throw new ApiError(
              'Complete mandatory readiness checks before releasing questions.',
              400,
              { readiness }
            );
          }
        }
        await gradeUngradedLiveResponsesAndSyncLeaderboard({
          quiz,
          questionsWithKeys,
          liveState,
        });
        const reqIdx =
          typeof body.questionIndex === 'number'
            ? Math.floor(body.questionIndex)
            : liveState.currentQuestionIndex < 0
              ? 0
              : liveState.currentQuestionIndex;
        const customTime =
          typeof body.timeLimitSeconds === 'number' ? body.timeLimitSeconds : undefined;
        return await releaseAtIndex(reqIdx, customTime, false);
      }

      case 'START_TIMER': {
        if (liveState.status !== 'LIVE' || !liveState.currentQuestionId) {
          throw new ApiError('Release a question before starting the timer.', 400);
        }
        const sec =
          typeof body.timeLimitSeconds === 'number' && body.timeLimitSeconds >= 5
            ? Math.floor(body.timeLimitSeconds)
            : liveState.questionTimeLimitSeconds;
        const nextState: LiveQuizSessionState = {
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
        await setDoc(doc(db, 'live_sessions', quiz.id), toLiveSessionPayload(nextState));
        return nextState;
      }

      case 'PAUSE_TIMER': {
        if (liveState.timerStatus !== 'RUNNING' || !liveState.questionDeadlineAt) {
          throw new ApiError('Question timer is not currently running.', 400);
        }
        const remainingMs = Math.max(0, liveState.questionDeadlineAt - now);
        const nextState: LiveQuizSessionState = {
          ...liveState,
          timerStatus: 'PAUSED',
          timerPausedRemainingMs: remainingMs,
          questionDeadlineAt: null,
          updatedAt: now,
        };
        await setDoc(doc(db, 'live_sessions', quiz.id), toLiveSessionPayload(nextState));
        return nextState;
      }

      case 'RESUME_TIMER': {
        if (liveState.timerStatus !== 'PAUSED') {
          throw new ApiError('Question timer is not paused.', 400);
        }
        const remainingMs = Math.max(1000, liveState.timerPausedRemainingMs ?? 10_000);
        const pausedInterval = Math.max(0, now - liveState.updatedAt);
        const nextState: LiveQuizSessionState = {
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
        await setDoc(doc(db, 'live_sessions', quiz.id), toLiveSessionPayload(nextState));
        return nextState;
      }

      case 'SET_QUESTION_TIME_LIMIT': {
        const sec = Math.floor(Number(body.timeLimitSeconds));
        if (!Number.isFinite(sec) || sec < 5 || sec > 600) {
          throw new ApiError('Question time limit must be between 5 and 600 seconds.', 400);
        }
        const targetQId =
          typeof body.questionId === 'string' && body.questionId
            ? body.questionId
            : liveState.currentQuestionId;

        if (targetQId) {
          await updateDoc(doc(db, 'questions', targetQId), {
            timerSeconds: sec,
            updatedAt: now,
          }).catch(() => {});
        }

        if (!targetQId || targetQId === liveState.currentQuestionId) {
          const nextDeadline =
            liveState.timerStatus === 'RUNNING' && liveState.questionReleasedAt
              ? liveState.questionReleasedAt + liveState.timerTotalPausedMs + sec * 1000
              : liveState.questionDeadlineAt;

          const nextState: LiveQuizSessionState = {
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
          await setDoc(doc(db, 'live_sessions', quiz.id), toLiveSessionPayload(nextState));
          return nextState;
        }
        return liveState;
      }

      case 'AUTO_LOCK_EXPIRED':
      case 'LOCK_RESPONSES': {
        if (!liveState.currentQuestionId) {
          throw new ApiError('No active question to lock.', 400);
        }
        const isExpired = action === 'AUTO_LOCK_EXPIRED';
        const nextState: LiveQuizSessionState = {
          ...liveState,
          stage: liveState.answerRevealed ? 'ANSWER_REVEALED' : 'RESPONSES_LOCKED',
          timerStatus: isExpired ? 'EXPIRED' : 'LOCKED',
          responsesLocked: true,
          timerPausedRemainingMs: null,
          updatedAt: now,
        };
        await setDoc(doc(db, 'live_sessions', quiz.id), toLiveSessionPayload(nextState));
        await gradeUngradedLiveResponsesAndSyncLeaderboard({
          quiz,
          questionsWithKeys,
          liveState: nextState,
          forceLeaderboardWrite: true,
        });
        if (!isExpired) {
          await appendAuditLog({
            actorId: actor.id,
            actorName: actor.fullName,
            actorRole: actor.role,
            action: 'LIVE_RESPONSES_LOCKED',
            targetType: 'QUIZ',
            targetId: quiz.id,
            summary: `Locked responses for Q${liveState.currentQuestionIndex + 1} in "${quiz.title}"`,
          });
        }
        return nextState;
      }

      case 'REVEAL_ANSWER': {
        if (!liveState.currentQuestionId) {
          throw new ApiError('No active question to reveal.', 400);
        }
        const showExp =
          typeof body.showExplanation === 'boolean' ? body.showExplanation : true;
        const nextState: LiveQuizSessionState = {
          ...liveState,
          stage: 'ANSWER_REVEALED',
          timerStatus: 'LOCKED',
          responsesLocked: true,
          answerRevealed: true,
          explanationVisible: showExp,
          updatedAt: now,
        };
        await setDoc(doc(db, 'live_sessions', quiz.id), toLiveSessionPayload(nextState));
        await gradeUngradedLiveResponsesAndSyncLeaderboard({
          quiz,
          questionsWithKeys,
          liveState: nextState,
          forceLeaderboardWrite: true,
        });
        await appendAuditLog({
          actorId: actor.id,
          actorName: actor.fullName,
          actorRole: actor.role,
          action: 'LIVE_ANSWER_REVEALED',
          targetType: 'QUIZ',
          targetId: quiz.id,
          summary: `Revealed answer for Q${liveState.currentQuestionIndex + 1} in "${quiz.title}"`,
        });
        return nextState;
      }

      case 'TOGGLE_EXPLANATION': {
        const nextState: LiveQuizSessionState = {
          ...liveState,
          explanationVisible:
            typeof body.visible === 'boolean' ? body.visible : !liveState.explanationVisible,
          updatedAt: now,
        };
        await setDoc(doc(db, 'live_sessions', quiz.id), toLiveSessionPayload(nextState));
        return nextState;
      }

      case 'NEXT_QUESTION': {
        if (liveState.status !== 'LIVE') {
          throw new ApiError('Start or resume the live session before advancing.', 400);
        }
        const nextIdx = liveState.currentQuestionIndex + 1;
        if (nextIdx >= questionsWithKeys.length) {
          throw new ApiError('This is already the final question. Click "End Quiz" when ready.', 400);
        }
        await gradeUngradedLiveResponsesAndSyncLeaderboard({
          quiz,
          questionsWithKeys,
          liveState,
        });
        return await releaseAtIndex(nextIdx, undefined, false);
      }

      case 'SKIP_QUESTION': {
        if (liveState.status !== 'LIVE') {
          throw new ApiError('Session must be live to skip a question.', 400);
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
        await appendAuditLog({
          actorId: actor.id,
          actorName: actor.fullName,
          actorRole: actor.role,
          action: 'LIVE_QUESTION_SKIPPED',
          targetType: 'QUIZ',
          targetId: quiz.id,
          summary: `Skipped Q${liveState.currentQuestionIndex + 1} in "${quiz.title}"`,
        });

        const nextIdx = liveState.currentQuestionIndex + 1;
        if (nextIdx < questionsWithKeys.length) {
          return await releaseAtIndex(nextIdx, undefined, false);
        }
        const nextState: LiveQuizSessionState = {
          ...liveState,
          stage: 'RESPONSES_LOCKED',
          responsesLocked: true,
          timerStatus: 'LOCKED',
          updatedAt: now,
        };
        await setDoc(doc(db, 'live_sessions', quiz.id), toLiveSessionPayload(nextState));
        return nextState;
      }

      case 'REVISIT_QUESTION': {
        if (!quiz.config.allowRevisiting) {
          throw new ApiError(
            'Revisiting questions is disabled in Examination Configuration. Enable "Allow revisiting previous questions" to permit revisits.',
            403
          );
        }
        const targetIdx = Math.floor(Number(body.questionIndex));
        if (!Number.isFinite(targetIdx) || targetIdx < 0 || targetIdx >= questionsWithKeys.length) {
          throw new ApiError('Invalid question index to revisit.', 400);
        }
        return await releaseAtIndex(targetIdx, undefined, true);
      }

      case 'PAUSE_SESSION': {
        if (liveState.status !== 'LIVE') {
          throw new ApiError('Only an active live session can be paused.', 400);
        }
        const remainingMs =
          liveState.timerStatus === 'RUNNING' && liveState.questionDeadlineAt
            ? Math.max(0, liveState.questionDeadlineAt - now)
            : liveState.timerPausedRemainingMs;

        const nextState: LiveQuizSessionState = {
          ...liveState,
          status: 'PAUSED',
          timerStatus: liveState.timerStatus === 'RUNNING' ? 'PAUSED' : liveState.timerStatus,
          timerPausedRemainingMs: remainingMs,
          questionDeadlineAt: null,
          updatedAt: now,
        };
        const batch = writeBatch(db);
        batch.set(doc(db, 'live_sessions', quiz.id), toLiveSessionPayload(nextState));
        batch.update(doc(db, 'quizzes', quiz.id), {
          status: 'PAUSED',
          pausedAt: now,
          updatedAt: now,
        });
        await batch.commit();
        await appendAuditLog({
          actorId: actor.id,
          actorName: actor.fullName,
          actorRole: actor.role,
          action: 'EXAM_PAUSED',
          targetType: 'QUIZ',
          targetId: quiz.id,
          summary: `Paused live quiz "${quiz.title}"`,
        });
        return nextState;
      }

      case 'RESUME_SESSION': {
        if (liveState.status !== 'PAUSED') {
          throw new ApiError('Only a paused live session can be resumed.', 400);
        }
        const pausedDuration = quiz.pausedAt ? Math.max(0, now - quiz.pausedAt) : 0;
        const shouldResumeTimer =
          liveState.stage === 'QUESTION_LIVE' &&
          !liveState.responsesLocked &&
          liveState.timerPausedRemainingMs !== null;

        const nextState: LiveQuizSessionState = {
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
        const batch = writeBatch(db);
        batch.set(doc(db, 'live_sessions', quiz.id), toLiveSessionPayload(nextState));
        batch.update(doc(db, 'quizzes', quiz.id), {
          status: 'LIVE',
          pausedAt: null,
          updatedAt: now,
        });
        await batch.commit();
        await appendAuditLog({
          actorId: actor.id,
          actorName: actor.fullName,
          actorRole: actor.role,
          action: 'EXAM_RESUMED',
          targetType: 'QUIZ',
          targetId: quiz.id,
          summary: `Resumed live quiz "${quiz.title}"`,
        });
        return nextState;
      }

      case 'TOGGLE_LEADERBOARD': {
        const nextDisplay =
          typeof body.display === 'boolean' ? body.display : !liveState.displayLeaderboard;

        const nextState = toggleDisplayLeaderboardState(liveState, nextDisplay, {
          participantCanViewLeaderboard:
            typeof body.participantCanViewLeaderboard === 'boolean'
              ? body.participantCanViewLeaderboard
              : undefined,
          leaderboardVisibleLimit:
            typeof body.leaderboardVisibleLimit === 'number'
              ? body.leaderboardVisibleLimit
              : undefined,
          now,
        });

        await gradeUngradedLiveResponsesAndSyncLeaderboard({
          quiz,
          questionsWithKeys,
          liveState: nextState,
          forceLeaderboardWrite: true,
        });

        await setDoc(doc(db, 'live_sessions', quiz.id), toLiveSessionPayload(nextState));
        await appendAuditLog({
          actorId: actor.id,
          actorName: actor.fullName,
          actorRole: actor.role,
          action: 'LIVE_LEADERBOARD_TOGGLED',
          targetType: 'QUIZ',
          targetId: quiz.id,
          summary: `${nextDisplay ? 'Displayed' : 'Hid'} live leaderboard in "${quiz.title}" (participant visibility: ${nextState.participantCanViewLeaderboard ? 'enabled' : 'restricted'})`,
        });
        return nextState;
      }

      case 'END_LIVE_QUIZ': {
        const nextState: LiveQuizSessionState = {
          ...liveState,
          status: 'ENDED',
          stage: 'SESSION_ENDED',
          timerStatus: 'LOCKED',
          responsesLocked: true,
          questionDeadlineAt: null,
          timerPausedRemainingMs: null,
          updatedAt: now,
        };
        await setDoc(doc(db, 'live_sessions', quiz.id), toLiveSessionPayload(nextState));

        const sessions = await listSessionsByQuiz(quiz.id);
        const sessionsToClose = sessions
          .filter((s) => s.status === 'IN_PROGRESS')
          .map((s) => ({
            ...s,
            status: 'SUBMITTED' as const,
            submittedAt: now,
            lastActiveAt: now,
          }));
        if (sessionsToClose.length > 0) {
          await commitSetsInBatches(
            db,
            sessionsToClose.map((s) => ({
              ref: doc(db, 'quiz_sessions', s.id),
              data: s as unknown as DocumentData,
            }))
          );
        }

        const { leaderboard: baseBoard } = await gradeUngradedLiveResponsesAndSyncLeaderboard({
          quiz,
          questionsWithKeys,
          liveState: nextState,
          forceLeaderboardWrite: true,
        });

        const [registrations, integrityEvents, freshSessions] = await Promise.all([
          typeof quiz.registeredCount === 'number'
            ? Promise.resolve([] as RegistrationRecord[])
            : listRegistrationsByQuiz(quiz.id),
          listIntegrityEventsByQuiz(quiz.id),
          listSessionsByQuiz(quiz.id),
        ]);

        const totalRegistered =
          typeof quiz.registeredCount === 'number'
            ? quiz.registeredCount
            : registrations.filter((r) => r.status === 'REGISTERED').length;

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
        if (
          quiz.config.scoring.minScoreLimit !== null &&
          quiz.config.scoring.minScoreLimit !== undefined
        ) {
          clampedZeroScore = Math.max(quiz.config.scoring.minScoreLimit, clampedZeroScore);
        }
        if (
          quiz.config.scoring.maxScoreLimit !== null &&
          quiz.config.scoring.maxScoreLimit !== undefined
        ) {
          clampedZeroScore = Math.min(quiz.config.scoring.maxScoreLimit, clampedZeroScore);
        }

        const rankedUserIds = new Set(baseBoard.map((e) => e.userId));
        const zeroAnswerSessions = freshSessions
          .filter((s) => !rankedUserIds.has(s.userId))
          .sort((a, b) => a.participantId.localeCompare(b.participantId));

        const completeLiveBoard: LiveLeaderboardEntry[] = [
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
          await setDoc(doc(db, 'live_leaderboards', quiz.id), {
            quizId: quiz.id,
            updatedAt: now,
            entries: stripUndefined(completeLiveBoard),
          });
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
          preparedBy: actor.id,
          preparedByName: actor.fullName,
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
          updatedAt: now,
        };
        delete completedQuiz.resultRejectionReason;

        await saveQuizReportAndResults(db, report, completedQuiz);

        await appendAuditLog({
          actorId: actor.id,
          actorName: actor.fullName,
          actorRole: actor.role,
          action: 'EXAM_ENDED',
          targetType: 'QUIZ',
          targetId: quiz.id,
          summary: `Ended live quiz "${quiz.title}", finalized ${completeLiveBoard.length} rankings, and submitted results for Administrator approval`,
        });

        return nextState;
      }

      default:
        throw new ApiError(`Unsupported live control action: ${action}`, 400);
    }
  } catch (err) {
    if (err instanceof ApiError) throw err;
    handleFirestoreError(err, OperationType.WRITE, `live_sessions/${quizId}`);
  }
}

// ============================================================================
// PARTICIPANT LIVE ROOM JOIN & ANSWER SUBMISSION
// ============================================================================

export async function joinLiveQuizRoom(
  quizId: string,
  user: PublicUser,
  deviceInfo: {
    viewportWidth: number;
    viewportHeight: number;
    isTabletSuspected: boolean;
    fullscreenSupported: boolean;
  }
): Promise<LiveParticipantSnapshot> {
  const db = getDbOrThrow();

  try {
    const [quiz, regSnap, liveSnap, existingSessSnap, myLiveRespSnap] = await Promise.all([
      getQuizByIdOrThrow(quizId),
      getDoc(doc(db, 'registrations', `${quizId}_${user.id}`)),
      getDoc(doc(db, 'live_sessions', quizId)).catch(() => null),
      getDocs(
        query(
          collection(db, 'quiz_sessions'),
          where('quizId', '==', quizId),
          where('userId', '==', user.id),
          limit(1)
        )
      ),
      getDocs(
        query(
          collection(db, 'live_responses'),
          where('quizId', '==', quizId),
          where('userId', '==', user.id)
        )
      ),
    ]);

    if (!['PUBLISHED', 'READY', 'LIVE', 'PAUSED', 'COMPLETED'].includes(quiz.status)) {
      throw new ApiError('This quiz event is not open for participants.', 400);
    }

    const reg = regSnap.exists() ? (regSnap.data() as RegistrationRecord) : null;
    if (!reg || reg.status !== 'REGISTERED') {
      throw new ApiError('You must register for this event before joining the live quiz room.', 403);
    }

    const now = Date.now();
    let session: QuizSessionRecord;
    if (!existingSessSnap.empty) {
      session = existingSessSnap.docs[0].data() as QuizSessionRecord;
      await updateDoc(doc(db, 'quiz_sessions', session.id), {
        lastActiveAt: now,
        deviceInfo,
      }).catch(() => {});
    } else {
      const sessionId = `live_${quiz.id}_${user.id}`;
      session = {
        id: sessionId,
        quizId: quiz.id,
        userId: user.id,
        participantId: reg.participantId,
        participantName: reg.fullName,
        college: reg.college,
        batchYear: reg.batchYear,
        questionOrder: [],
        optionMaps: {},
        startedAt: now,
        deadlineAt: now + Math.max(60, quiz.config.totalDurationSeconds) * 1000,
        lastActiveAt: now,
        currentQuestionIndex: 0,
        questionOpenedAt: {},
        submittedAt: null,
        autoSubmitted: false,
        status: 'IN_PROGRESS',
        deviceInfo,
      };
      await setDoc(doc(db, 'quiz_sessions', sessionId), stripUndefined(session));
    }

    const liveState: LiveQuizSessionState =
      liveSnap && liveSnap.exists()
        ? (liveSnap.data() as LiveQuizSessionState)
        : createInitialLiveState(
            quiz.id,
            quiz.config.defaultQuestionTimerSeconds,
            quiz.config.showLiveLeaderboard
          );

    let currentQuestion: LiveParticipantSnapshot['currentQuestion'] = null;
    if (liveState.currentQuestionId) {
      const qSnap = await getDoc(doc(db, 'questions', liveState.currentQuestionId)).catch(() => null);
      if (qSnap && qSnap.exists()) {
        const q = qSnap.data() as QuestionPublic;
        currentQuestion = {
          id: q.id,
          orderIndex: q.orderIndex,
          stem: q.stem,
          options: q.options,
          imageUrl: q.imageUrl,
          marks: q.marks,
          timerSeconds: q.timerSeconds,
          category: q.category,
        };
      }
    }

    const myResponses = myLiveRespSnap.docs.map((d) => d.data() as LiveResponseRecord);
    const myCurrentRaw = liveState.currentQuestionId
      ? myResponses.find((r) => r.questionId === liveState.currentQuestionId) ?? null
      : null;

    let revealedAnswer: LiveParticipantSnapshot['revealedAnswer'] = null;
    if (liveState.answerRevealed && liveState.currentQuestionId && currentQuestion) {
      const keySnap = await getDoc(doc(db, 'answer_keys', liveState.currentQuestionId)).catch(
        () => null
      );
      if (keySnap && keySnap.exists()) {
        const keyData = keySnap.data() as { correctOptionIndex: number; explanation?: string };
        revealedAnswer = {
          questionId: liveState.currentQuestionId,
          correctOptionIndex: keyData.correctOptionIndex,
          explanation: liveState.explanationVisible ? keyData.explanation ?? '' : null,
          distribution: {
            questionId: liveState.currentQuestionId,
            totalSubmitted: liveState.submittedCount ?? 0,
            optionCounts: currentQuestion.options.map(() => 0),
            optionPercentages: currentQuestion.options.map(() => 0),
          },
        };
      }
    }

    let leaderboard: LiveLeaderboardEntry[] | null = null;
    let myLeaderboardEntry: LiveLeaderboardEntry | null = null;
    if (liveState.displayLeaderboard && liveState.participantCanViewLeaderboard) {
      const lbSnap = await getDoc(doc(db, 'live_leaderboards', quiz.id)).catch(() => null);
      if (lbSnap && lbSnap.exists()) {
        const data = lbSnap.data() as { entries?: LiveLeaderboardEntry[] };
        leaderboard = Array.isArray(data.entries)
          ? [...data.entries].sort((a, b) => a.rank - b.rank)
          : [];
        myLeaderboardEntry = leaderboard.find((e) => e.userId === user.id) ?? null;
      }
    }

    const events = await listIntegrityEventsBySession(session.id).catch(() => []);
    const intSummary = evaluateIntegritySummary({
      sessionId: session.id,
      quizId: quiz.id,
      participantId: session.participantId,
      participantName: session.participantName,
      college: session.college,
      events,
      policy: quiz.config.integrityPolicy,
    });

    return {
      serverNow: now,
      quiz: {
        id: quiz.id,
        title: quiz.title,
        shortDescription: quiz.shortDescription,
        organizingCommittee: quiz.organizingCommittee,
        category: quiz.category,
        quizStartsAt: quiz.quizStartsAt,
        durationMinutes: quiz.durationMinutes,
        instructions: quiz.instructions,
        status: quiz.status,
        resultApprovalStatus: quiz.resultApprovalStatus,
        integrityPolicy: quiz.config.integrityPolicy,
        scoring: quiz.config.scoring,
      },
      sessionId: session.id,
      participantId: session.participantId,
      totalQuestions: quiz.questionCount ?? 0,
      liveState,
      connectedParticipantCount: 0,
      submittedCountForCurrentQuestion: liveState.submittedCount ?? 0,
      currentQuestion,
      revealedAnswer,
      myCurrentResponse: myCurrentRaw
        ? {
            questionId: myCurrentRaw.questionId,
            selectedOptionIndex: myCurrentRaw.selectedOptionIndex,
            submittedAt: myCurrentRaw.submittedAt,
            responseTimeMs: myCurrentRaw.responseTimeMs,
            ...(liveState.answerRevealed
              ? {
                  isCorrect: myCurrentRaw.isCorrect,
                  awardedMarks: myCurrentRaw.awardedMarks,
                }
              : {}),
          }
        : null,
      myAnsweredQuestionIds: myResponses.map((r) => r.questionId),
      leaderboard,
      myLeaderboardEntry,
      integrityRiskLevel: intSummary.riskLevel,
    };
  } catch (err) {
    if (err instanceof ApiError) throw err;
    handleFirestoreError(err, OperationType.GET, `live_sessions/${quizId}`);
  }
}

export async function submitLiveQuizAnswer(params: {
  quizId: string;
  user: PublicUser;
  sessionId: string;
  questionId: string;
  selectedOptionIndex: number;
  idempotencyKey?: string;
}): Promise<{
  saved: boolean;
  questionId: string;
  selectedOptionIndex: number;
  submittedAt: number;
  responseTimeMs: number;
}> {
  const db = getDbOrThrow();
  const { quizId, user, sessionId, questionId, selectedOptionIndex, idempotencyKey } = params;

  if (!Number.isInteger(selectedOptionIndex) || selectedOptionIndex < 0) {
    throw new ApiError('Select a valid answer option.', 400);
  }

  const respId = `${quizId}_${questionId}_${user.id}`;
  try {
    const [regSnap, liveSnap, existingSnap, qSnap] = await Promise.all([
      getDoc(doc(db, 'registrations', `${quizId}_${user.id}`)),
      getDoc(doc(db, 'live_sessions', quizId)),
      getDoc(doc(db, 'live_responses', respId)),
      getDoc(doc(db, 'questions', questionId)),
    ]);

    const reg = regSnap.exists() ? (regSnap.data() as RegistrationRecord) : null;
    if (!reg || reg.status !== 'REGISTERED') {
      throw new ApiError('You are not registered for this quiz.', 403);
    }

    if (!liveSnap.exists()) {
      throw new ApiError('Live quiz session is not currently active.', 409);
    }
    const liveState = liveSnap.data() as LiveQuizSessionState;
    const now = Date.now();

    const windowCheck = validateLiveSubmissionWindow({ liveState, questionId, now });
    if (!windowCheck.allowed) {
      throw new ApiError(windowCheck.reason ?? 'Answer submission is currently closed.', 409);
    }

    if (existingSnap.exists()) {
      const existingResp = existingSnap.data() as LiveResponseRecord;
      if (idempotencyKey && existingResp.idempotencyKey === idempotencyKey) {
        return {
          saved: true,
          questionId,
          selectedOptionIndex: existingResp.selectedOptionIndex,
          submittedAt: existingResp.submittedAt,
          responseTimeMs: existingResp.responseTimeMs,
        };
      }
      throw new ApiError('Your answer for this question has already been submitted and locked.', 409);
    }

    if (!qSnap.exists()) {
      throw new ApiError('Active question could not be found.', 404);
    }
    const question = qSnap.data() as QuestionPublic;
    if (selectedOptionIndex >= question.options.length) {
      throw new ApiError('Selected option index is out of range.', 400);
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

    const liveRecord: SparkLiveResponse = {
      id: respId,
      quizId,
      questionId,
      sessionId,
      userId: user.id,
      participantId: reg.participantId,
      participantName: reg.fullName,
      college: reg.college,
      batchYear: reg.batchYear,
      selectedOptionIndex,
      releasedAt,
      submittedAt: now,
      responseTimeMs,
      isCorrect: false,
      awardedMarks: 0,
      maxMarks: question.marks,
      isGraded: false,
      ...(idempotencyKey ? { idempotencyKey } : {}),
    };

    const legacyRecord: QuestionResponseRecord = {
      id: `${sessionId}_${questionId}`,
      quizId,
      sessionId,
      userId: user.id,
      participantId: reg.participantId,
      questionId,
      selectedOriginalOptionIndex: selectedOptionIndex,
      deliveredAt: releasedAt,
      answeredAt: now,
      responseTimeMs,
      ...(idempotencyKey ? { idempotencyKey } : {}),
      updatedAt: now,
    };

    const batch = writeBatch(db);
    batch.set(doc(db, 'live_responses', respId), stripUndefined(liveRecord));
    batch.set(doc(db, 'responses', legacyRecord.id), stripUndefined(legacyRecord));
    await batch.commit();

    return {
      saved: true,
      questionId,
      selectedOptionIndex,
      submittedAt: now,
      responseTimeMs,
    };
  } catch (err) {
    if (err instanceof ApiError) throw err;
    handleFirestoreError(err, OperationType.WRITE, `live_responses/${respId}`);
  }
}
