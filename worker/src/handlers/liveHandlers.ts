// ============================================================================
// AUTHORITATIVE LIVE QUIZ ENGINE HANDLERS (CLOUDFLARE WORKER)
// Moves ALL live session transitions, timer management, answer validation,
// immediate server-side grading, leaderboard calculation, and controlled reveal
// strictly off the browser onto the trusted Cloudflare Worker.
// ============================================================================

import { evaluateIntegritySummary } from '../../../shared/integrity';
import {
  computeEffectiveResponseTimeMs,
  computeLiveDistribution,
  createInitialLiveState,
  gradeLiveResponse,
  recomputeLiveLeaderboard,
  toggleDisplayLeaderboardState,
  validateLiveSubmissionWindow,
} from '../../../shared/liveEngine';
import { evaluateExamReadiness } from '../../../shared/readiness';
import type {
  IntegrityEventRecord,
  IntegrityRiskLevel,
  LeaderboardEntry,
  LiveLeaderboardEntry,
  LiveParticipantSnapshot,
  LiveQuizSessionState,
  LiveResponseRecord,
  ParticipantProfile,
  QuestionPublic,
  QuestionWithKey,
  QuizEvent,
  QuizReportRecord,
  QuizSessionRecord,
  RegistrationRecord,
} from '../../../shared/types';
import type { AuthenticatedActor, FirestoreStore, TransactionWriteOp } from '../types';
import {
  buildParticipantCounterPatch,
  buildQuizSessionCounterPatch,
  computeReconciledQuizCounters,
} from '../utils/counters';
import { WorkerHttpError } from '../utils/errors';
import {
  assertQuizMasterOrAdminAccess,
  assertValidDocId,
  buildAuditLogOp,
  combineQuestionsWithKeys,
  genId,
  getQuizOrThrow,
  saveQuizReportAndResults,
  stripUndefined,
} from '../utils/helpers';
import { deleteAppealsForQuiz, recordSessionConflictEvent } from './integrityHandlers';

export type WorkerLiveResponse = LiveResponseRecord & { isGraded?: boolean };

function toLiveSessionPayload(state: LiveQuizSessionState): Record<string, unknown> {
  return stripUndefined({
    ...state,
    isPaused: state.status === 'PAUSED',
    answersLocked: state.responsesLocked,
    leaderboardVisible: state.displayLeaderboard,
  });
}

function sanitizeLeaderboardEntriesForParticipants(
  entries: LiveLeaderboardEntry[]
): Array<Omit<LiveLeaderboardEntry, 'integrityRiskLevel'>> {
  return entries.map((entry) => {
    const { integrityRiskLevel: _omit, ...publicEntry } = entry;
    void _omit;
    return stripUndefined(publicEntry);
  });
}

async function recomputeAndSyncLeaderboard(params: {
  store: FirestoreStore;
  quiz: QuizEvent;
  questionsWithKeys: QuestionWithKey[];
  liveState: LiveQuizSessionState;
  now: number;
  forceWrite?: boolean;
  prefetchedResponses?: WorkerLiveResponse[];
  prefetchedSessions?: QuizSessionRecord[];
  prefetchedIntegrityEvents?: IntegrityEventRecord[];
}): Promise<{ gradedCount: number; leaderboard: LiveLeaderboardEntry[] }> {
  const { store, quiz, questionsWithKeys, liveState, now } = params;
  const qMap = new Map(questionsWithKeys.map((q) => [q.id, q]));

  const [rawRespDocs, sessionDocs, intDocs] = await Promise.all([
    params.prefetchedResponses
      ? Promise.resolve(null)
      : store.queryCollection<WorkerLiveResponse>('live_responses', [
          { field: 'quizId', op: 'EQUAL', value: quiz.id },
        ]),
    params.prefetchedSessions
      ? Promise.resolve(null)
      : store.queryCollection<QuizSessionRecord>('quiz_sessions', [
          { field: 'quizId', op: 'EQUAL', value: quiz.id },
        ]),
    params.prefetchedIntegrityEvents
      ? Promise.resolve(null)
      : store.queryCollection<IntegrityEventRecord>('integrity_events', [
          { field: 'quizId', op: 'EQUAL', value: quiz.id },
        ]),
  ]);

  const rawResponses: WorkerLiveResponse[] =
    params.prefetchedResponses ?? (rawRespDocs ?? []).map((d) => d.data);
  const sessions: QuizSessionRecord[] =
    params.prefetchedSessions ?? (sessionDocs ?? []).map((d) => d.data);
  const integrityEvents: IntegrityEventRecord[] =
    params.prefetchedIntegrityEvents ?? (intDocs ?? []).map((d) => d.data);

  const ungraded = rawResponses.filter((r) => r.isGraded === false);
  const updatedResponsesMap = new Map<string, WorkerLiveResponse>(
    rawResponses.map((r) => [r.id, r])
  );
  const writeOps: TransactionWriteOp[] = [];

  for (const lr of ungraded) {
    const q = qMap.get(lr.questionId);
    if (!q) continue;
    const effectiveTimeLimit =
      lr.maxMarks > 0 && liveState.currentQuestionId === q.id
        ? Math.max(5, liveState.questionTimeLimitSeconds || q.timerSeconds)
        : Math.max(5, q.timerSeconds || quiz.config.defaultQuestionTimerSeconds || 45);

    const graded = gradeLiveResponse({
      selectedOptionIndex: lr.selectedOptionIndex,
      correctOptionIndex: q.correctOptionIndex,
      questionMarks: q.marks,
      timeLimitSeconds: effectiveTimeLimit,
      responseTimeMs: lr.responseTimeMs,
      scoring: quiz.config.scoring,
    });

    const patched: WorkerLiveResponse = {
      ...lr,
      isCorrect: graded.isCorrect,
      awardedMarks: graded.awardedMarks,
      maxMarks: graded.maxMarks,
      isGraded: true,
    };
    updatedResponsesMap.set(lr.id, patched);

    writeOps.push({
      type: 'patch',
      path: `live_responses/${lr.id}`,
      data: {
        isCorrect: graded.isCorrect,
        awardedMarks: graded.awardedMarks,
        maxMarks: graded.maxMarks,
        isGraded: true,
      },
    });

    const legacyId = `${lr.sessionId}_${lr.questionId}`;
    writeOps.push({
      type: 'set',
      path: `responses/${legacyId}`,
      data: stripUndefined({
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
      }) as Record<string, unknown>,
    });
  }

  if (writeOps.length > 0) {
    await store.batchWrite(writeOps);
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
    now,
  });

  if (ungraded.length > 0 || params.forceWrite) {
    const currentQCount = liveState.currentQuestionId
      ? allResponses.filter((r) => r.questionId === liveState.currentQuestionId).length
      : 0;

    await store.runTransaction(async (tx) => {
      const lsSnap = await tx.getDoc<LiveQuizSessionState>(`live_sessions/${quiz.id}`);
      tx.set(`live_leaderboards/${quiz.id}`, {
        quizId: quiz.id,
        updatedAt: now,
        entries: sanitizeLeaderboardEntriesForParticipants(leaderboard),
      });
      if (lsSnap) {
        tx.patch(
          `live_sessions/${quiz.id}`,
          {
            leaderboardVersion: (lsSnap.data.leaderboardVersion ?? 0) + 1,
            submittedCount: currentQCount,
            updatedAt: now,
          },
          { updateTime: lsSnap.updateTime }
        );
      }
    });
  }

  return { gradedCount: ungraded.length, leaderboard };
}

export async function handleJoinLiveQuiz(params: {
  store: FirestoreStore;
  actor: AuthenticatedActor;
  quizId: string;
  body: Record<string, unknown>;
  now?: number;
}): Promise<LiveParticipantSnapshot> {
  const { store, actor, quizId, body } = params;
  const now = params.now ?? Date.now();
  assertValidDocId(quizId, 'Quiz ID');

  const rawDev = (body.deviceInfo ?? {}) as Record<string, unknown>;
  const deviceInfo = {
    viewportWidth: Number.isFinite(Number(rawDev.viewportWidth))
      ? Math.max(0, Math.floor(Number(rawDev.viewportWidth)))
      : 0,
    viewportHeight: Number.isFinite(Number(rawDev.viewportHeight))
      ? Math.max(0, Math.floor(Number(rawDev.viewportHeight)))
      : 0,
    isTabletSuspected: Boolean(rawDev.isTabletSuspected),
    fullscreenSupported: Boolean(rawDev.fullscreenSupported),
  };

  const [quiz, regSnap, liveSnap, existingSessDocs, myRespDocs] = await Promise.all([
    getQuizOrThrow(store, quizId),
    store.getDoc<RegistrationRecord>(`registrations/${quizId}_${actor.uid}`),
    store.getDoc<LiveQuizSessionState>(`live_sessions/${quizId}`),
    store.queryCollection<QuizSessionRecord>('quiz_sessions', [
      { field: 'quizId', op: 'EQUAL', value: quizId },
      { field: 'userId', op: 'EQUAL', value: actor.uid },
    ]),
    store.queryCollection<WorkerLiveResponse>('live_responses', [
      { field: 'quizId', op: 'EQUAL', value: quizId },
      { field: 'userId', op: 'EQUAL', value: actor.uid },
    ]),
  ]);

  if (!['PUBLISHED', 'READY', 'LIVE', 'PAUSED', 'COMPLETED'].includes(quiz.status)) {
    throw new WorkerHttpError('This quiz event is not open for participants.', 400);
  }

  const reg = regSnap?.data ?? null;
  if (!reg || reg.status !== 'REGISTERED') {
    throw new WorkerHttpError(
      'You must register for this event before joining the live quiz room.',
      403
    );
  }

  const tabInstanceId =
    typeof body.tabInstanceId === 'string' && body.tabInstanceId.trim()
      ? body.tabInstanceId.trim().slice(0, 80)
      : undefined;

  const sessionId = existingSessDocs[0]?.data.id ?? `live_${quiz.id}_${actor.uid}`;
  const { session, conflictPreviousTabId } = await store.runTransaction(async (tx) => {
    const [sessSnap, txQuizSnap, txProfileSnap] = await Promise.all([
      tx.getDoc<QuizSessionRecord>(`quiz_sessions/${sessionId}`),
      tx.getDoc<QuizEvent>(`quizzes/${quiz.id}`),
      tx.getDoc<ParticipantProfile>(`participants/${actor.uid}`),
    ]);
    if (sessSnap) {
      const existing = sessSnap.data;
      const isConflict = Boolean(
        tabInstanceId &&
          existing.activeTabId &&
          existing.activeTabId !== tabInstanceId &&
          now - (existing.lastHeartbeatAt ?? existing.lastActiveAt) <= 60_000
      );
      const nextAttemptId = existing.attemptId || genId('att');
      const nextTabId = tabInstanceId ?? existing.activeTabId;

      tx.patch(
        `quiz_sessions/${sessionId}`,
        stripUndefined({
          attemptId: nextAttemptId,
          ...(nextTabId ? { activeTabId: nextTabId } : {}),
          lastHeartbeatAt: now,
          lastActiveAt: now,
          deviceInfo,
        }) as Record<string, unknown>,
        { updateTime: sessSnap.updateTime }
      );
      return {
        session: {
          ...existing,
          attemptId: nextAttemptId,
          ...(nextTabId ? { activeTabId: nextTabId } : {}),
          lastHeartbeatAt: now,
          lastActiveAt: now,
          deviceInfo,
        },
        conflictPreviousTabId: isConflict ? (existing.activeTabId ?? null) : null,
      };
    }
    const created: QuizSessionRecord = {
      id: sessionId,
      quizId: quiz.id,
      userId: actor.uid,
      participantId: reg.participantId,
      participantName: reg.fullName,
      college: reg.college,
      batchYear: reg.batchYear,
      attemptId: genId('att'),
      ...(tabInstanceId ? { activeTabId: tabInstanceId } : {}),
      lastHeartbeatAt: now,
      conflictCount: 0,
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
    tx.set(
      `quiz_sessions/${sessionId}`,
      stripUndefined(created) as unknown as Record<string, unknown>,
      { exists: false }
    );
    const quizCounterPatch = buildQuizSessionCounterPatch(txQuizSnap?.data, 1, 0);
    if (txQuizSnap && Object.keys(quizCounterPatch).length > 0) {
      tx.patch(
        `quizzes/${quiz.id}`,
        { ...quizCounterPatch, updatedAt: now },
        { updateTime: txQuizSnap.updateTime }
      );
    }
    const profileCounterPatch = buildParticipantCounterPatch(
      txProfileSnap?.data,
      'sessionCount',
      1
    );
    if (txProfileSnap && Object.keys(profileCounterPatch).length > 0) {
      tx.patch(
        `participants/${actor.uid}`,
        { ...profileCounterPatch, updatedAt: now },
        { updateTime: txProfileSnap.updateTime }
      );
    }
    return { session: created, conflictPreviousTabId: null as string | null };
  });

  let sessionConflictDetected = false;
  if (conflictPreviousTabId && tabInstanceId) {
    sessionConflictDetected = true;
    await recordSessionConflictEvent({
      store,
      quiz,
      session,
      actor,
      previousTabId: conflictPreviousTabId,
      incomingTabId: tabInstanceId,
      now,
    });
  }

  const liveState: LiveQuizSessionState =
    liveSnap?.data ??
    createInitialLiveState(
      quiz.id,
      quiz.config.defaultQuestionTimerSeconds,
      quiz.config.showLiveLeaderboard,
      now
    );

  let currentQuestion: LiveParticipantSnapshot['currentQuestion'] = null;
  if (liveState.currentQuestionId) {
    const qSnap = await store.getDoc<QuestionPublic>(`questions/${liveState.currentQuestionId}`);
    if (qSnap && qSnap.data.quizId === quiz.id) {
      const q = qSnap.data;
      currentQuestion = {
        id: q.id,
        orderIndex: q.orderIndex,
        stem: q.stem,
        options: q.options,
        ...(q.imageUrl ? { imageUrl: q.imageUrl } : {}),
        marks: q.marks,
        timerSeconds: q.timerSeconds,
        ...(q.category ? { category: q.category } : {}),
      };
    }
  }

  const myResponses = myRespDocs.map((d) => d.data);
  const myCurrentRaw = liveState.currentQuestionId
    ? myResponses.find((r) => r.questionId === liveState.currentQuestionId) ?? null
    : null;

  let revealedAnswer: LiveParticipantSnapshot['revealedAnswer'] = null;
  if (liveState.answerRevealed && liveState.currentQuestionId && currentQuestion) {
    if (
      liveState.revealedAnswerData &&
      liveState.revealedAnswerData.questionId === liveState.currentQuestionId
    ) {
      revealedAnswer = {
        ...liveState.revealedAnswerData,
        explanation: liveState.explanationVisible
          ? liveState.revealedAnswerData.explanation
          : null,
      };
    } else {
      const keySnap = await store.getDoc<{ correctOptionIndex: number; explanation?: string }>(
        `answer_keys/${liveState.currentQuestionId}`
      );
      if (keySnap) {
        revealedAnswer = {
          questionId: liveState.currentQuestionId,
          correctOptionIndex: keySnap.data.correctOptionIndex,
          explanation: liveState.explanationVisible ? keySnap.data.explanation ?? '' : null,
          distribution: {
            questionId: liveState.currentQuestionId,
            totalSubmitted: liveState.submittedCount ?? 0,
            optionCounts: currentQuestion.options.map(() => 0),
            optionPercentages: currentQuestion.options.map(() => 0),
          },
        };
      }
    }
  }

  let leaderboard: LiveLeaderboardEntry[] | null = null;
  let myLeaderboardEntry: LiveLeaderboardEntry | null = null;
  if (liveState.displayLeaderboard && liveState.participantCanViewLeaderboard) {
    const lbSnap = await store.getDoc<{ entries?: LiveLeaderboardEntry[] }>(
      `live_leaderboards/${quiz.id}`
    );
    if (lbSnap) {
      leaderboard = Array.isArray(lbSnap.data.entries)
        ? [...lbSnap.data.entries].sort((a, b) => a.rank - b.rank)
        : [];
      myLeaderboardEntry = leaderboard.find((e) => e.userId === actor.uid) ?? null;
    }
  }

  const intDocs = await store.queryCollection<IntegrityEventRecord>('integrity_events', [
    { field: 'sessionId', op: 'EQUAL', value: session.id },
  ]);
  const intSummary = evaluateIntegritySummary({
    sessionId: session.id,
    quizId: quiz.id,
    participantId: session.participantId,
    participantName: session.participantName,
    college: session.college,
    events: intDocs.map((d) => d.data),
    policy: quiz.config.integrityPolicy,
    session,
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
      securityMode: quiz.config.securityMode ?? quiz.config.integrityPolicy.securityMode ?? 'ENHANCED',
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
    violationCount: session.violationCount ?? 0,
    kickedOut: Boolean(session.kickedOut),
    ...(session.kickedReason ? { kickedReason: session.kickedReason } : {}),
    ...(sessionConflictDetected
      ? {
          sessionConflictDetected: true,
          sessionConflictNotice:
            'Another active browser tab or device session was detected for this attempt. Keep only this active window open; the conflict has been logged for review.',
        }
      : {}),
  };
}

export async function handleSubmitLiveAnswer(params: {
  store: FirestoreStore;
  actor: AuthenticatedActor;
  quizId: string;
  body: Record<string, unknown>;
  now?: number;
}): Promise<{
  saved: boolean;
  questionId: string;
  selectedOptionIndex: number;
  submittedAt: number;
  responseTimeMs: number;
}> {
  const { store, actor, quizId, body } = params;
  const now = params.now ?? Date.now();
  assertValidDocId(quizId, 'Quiz ID');

  const questionId = typeof body.questionId === 'string' ? body.questionId.trim() : '';
  assertValidDocId(questionId, 'Question ID');

  const selectedOptionIndex = Number(body.selectedOptionIndex);
  if (!Number.isInteger(selectedOptionIndex) || selectedOptionIndex < 0) {
    throw new WorkerHttpError('Select a valid answer option.', 400);
  }

  const sessionId =
    typeof body.sessionId === 'string' && isValidSessionOwnership(body.sessionId, quizId, actor.uid)
      ? body.sessionId.trim()
      : `live_${quizId}_${actor.uid}`;

  const idempotencyKey =
    typeof body.idempotencyKey === 'string' && body.idempotencyKey.trim()
      ? body.idempotencyKey.trim().slice(0, 200)
      : undefined;

  const respId = `${quizId}_${questionId}_${actor.uid}`;

  const [quiz, qSnap, keySnap] = await Promise.all([
    getQuizOrThrow(store, quizId),
    store.getDoc<QuestionPublic>(`questions/${questionId}`),
    store.getDoc<{ correctOptionIndex: number }>(`answer_keys/${questionId}`),
  ]);

  if (!qSnap || qSnap.data.quizId !== quiz.id) {
    throw new WorkerHttpError('Active question could not be found.', 404);
  }
  const question = qSnap.data;
  if (selectedOptionIndex >= question.options.length) {
    throw new WorkerHttpError('Selected option index is out of range.', 400);
  }
  if (!keySnap) {
    throw new WorkerHttpError('Answer key configuration is missing for this question.', 500);
  }

  const txOutcome = await store.runTransaction(async (tx) => {
    const [regSnap, liveSnap, existingRespSnap, sessSnap] = await Promise.all([
      tx.getDoc<RegistrationRecord>(`registrations/${quizId}_${actor.uid}`),
      tx.getDoc<LiveQuizSessionState>(`live_sessions/${quizId}`),
      tx.getDoc<WorkerLiveResponse>(`live_responses/${respId}`),
      tx.getDoc<QuizSessionRecord>(`quiz_sessions/${sessionId}`),
    ]);

    const reg = regSnap?.data ?? null;
    if (!reg || reg.status !== 'REGISTERED') {
      throw new WorkerHttpError('You are not registered for this quiz.', 403);
    }

    if (sessSnap?.data.kickedOut) {
      throw new WorkerHttpError(
        sessSnap.data.kickedReason || 'You have been removed from this quiz after 3 rule violations. Submit an appeal to request reinstatement.',
        403,
        { kickedOut: true }
      );
    }

    if (!liveSnap) {
      throw new WorkerHttpError('Live quiz session is not currently active.', 409);
    }
    const liveState = liveSnap.data;

    const windowCheck = validateLiveSubmissionWindow({ liveState, questionId, now });
    if (!windowCheck.allowed) {
      if (windowCheck.shouldLockExpired) {
        tx.patch(
          `live_sessions/${quizId}`,
          {
            stage: liveState.answerRevealed ? 'ANSWER_REVEALED' : 'RESPONSES_LOCKED',
            timerStatus: 'EXPIRED',
            responsesLocked: true,
            timerPausedRemainingMs: null,
            updatedAt: now,
          },
          { updateTime: liveSnap.updateTime }
        );
      }
      return {
        rejected: true as const,
        reason: windowCheck.reason ?? 'Answer submission is currently closed.',
      };
    }

    if (existingRespSnap) {
      const existing = existingRespSnap.data;
      if (idempotencyKey && existing.idempotencyKey === idempotencyKey) {
        return {
          rejected: false as const,
          idempotentHit: true as const,
          result: {
            saved: true,
            questionId,
            selectedOptionIndex: existing.selectedOptionIndex,
            submittedAt: existing.submittedAt,
            responseTimeMs: existing.responseTimeMs,
          },
        };
      }
      throw new WorkerHttpError(
        'Your answer for this question has already been submitted and locked.',
        409
      );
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

    const graded = gradeLiveResponse({
      selectedOptionIndex,
      correctOptionIndex: keySnap.data.correctOptionIndex,
      questionMarks: question.marks,
      timeLimitSeconds: effectiveTimeLimit,
      responseTimeMs,
      scoring: quiz.config.scoring,
    });

    const liveRecord: WorkerLiveResponse = {
      id: respId,
      quizId,
      questionId,
      sessionId,
      userId: actor.uid,
      participantId: reg.participantId,
      participantName: reg.fullName,
      college: reg.college,
      batchYear: reg.batchYear,
      selectedOptionIndex,
      releasedAt,
      submittedAt: now,
      responseTimeMs,
      isCorrect: graded.isCorrect,
      awardedMarks: graded.awardedMarks,
      maxMarks: graded.maxMarks,
      isGraded: true,
      ...(idempotencyKey ? { idempotencyKey } : {}),
    };

    const legacyId = `${sessionId}_${questionId}`;
    const legacyRecord = {
      id: legacyId,
      quizId,
      sessionId,
      userId: actor.uid,
      participantId: reg.participantId,
      questionId,
      selectedOriginalOptionIndex: selectedOptionIndex,
      deliveredAt: releasedAt,
      answeredAt: now,
      responseTimeMs,
      isCorrect: graded.isCorrect,
      awardedMarks: graded.awardedMarks,
      ...(idempotencyKey ? { idempotencyKey } : {}),
      updatedAt: now,
    };

    tx.set(
      `live_responses/${respId}`,
      stripUndefined(liveRecord) as unknown as Record<string, unknown>,
      { exists: false }
    );
    tx.set(`responses/${legacyId}`, stripUndefined(legacyRecord));

    return {
      rejected: false as const,
      idempotentHit: false as const,
      liveRecord,
      result: {
        saved: true,
        questionId,
        selectedOptionIndex,
        submittedAt: now,
        responseTimeMs,
      },
    };
  });

  if (txOutcome.rejected) {
    throw new WorkerHttpError(txOutcome.reason, 409);
  }

  if (txOutcome.idempotentHit) {
    return txOutcome.result;
  }

  const [allQuestionsDocs, sessionDocs, intDocs] = await Promise.all([
    store.queryCollection<QuestionPublic>('questions', [
      { field: 'quizId', op: 'EQUAL', value: quiz.id },
    ]),
    store.queryCollection<QuizSessionRecord>('quiz_sessions', [
      { field: 'quizId', op: 'EQUAL', value: quizId },
    ]),
    store.queryCollection<IntegrityEventRecord>('integrity_events', [
      { field: 'quizId', op: 'EQUAL', value: quizId },
    ]),
  ]);
  const allQuestions = allQuestionsDocs.map((d) => d.data).sort((a, b) => a.orderIndex - b.orderIndex);

  // Serialized leaderboard recomputation via live_sessions updateTime lock
  await store.runTransaction(async (tx) => {
    const lsSnap = await tx.getDoc<LiveQuizSessionState>(`live_sessions/${quizId}`);
    if (!lsSnap) return;

    const allRespDocs = await store.queryCollection<WorkerLiveResponse>('live_responses', [
      { field: 'quizId', op: 'EQUAL', value: quizId },
    ]);
    const allResponses = allRespDocs.map((d) => d.data);
    if (!allResponses.some((r) => r.id === respId)) {
      allResponses.push(txOutcome.liveRecord);
    }

    const sessions = sessionDocs.map((d) => d.data);
    const eventsBySession = new Map<string, IntegrityEventRecord[]>();
    for (const ev of intDocs.map((d) => d.data)) {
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
      quizId,
      questions: allQuestions,
      responses: allResponses,
      scoring: quiz.config.scoring,
      tieBreakers: quiz.config.tieBreakers,
      integrityRiskByUserId: riskByUserId,
      now,
    });

    const currentQCount = lsSnap.data.currentQuestionId
      ? allResponses.filter((r) => r.questionId === lsSnap.data.currentQuestionId).length
      : 0;

    tx.set(`live_leaderboards/${quizId}`, {
      quizId,
      updatedAt: now,
      entries: sanitizeLeaderboardEntriesForParticipants(leaderboard),
    });
    tx.patch(
      `live_sessions/${quizId}`,
      {
        leaderboardVersion: (lsSnap.data.leaderboardVersion ?? 0) + 1,
        submittedCount: currentQCount,
        updatedAt: now,
      },
      { updateTime: lsSnap.updateTime }
    );
  });

  return txOutcome.result;
}

function isValidSessionOwnership(sessionId: string, quizId: string, uid: string): boolean {
  return sessionId === `live_${quizId}_${uid}` || sessionId === `${quizId}_${uid}`;
}

export async function handleLiveHostAction(params: {
  store: FirestoreStore;
  actor: AuthenticatedActor;
  quizId: string;
  body: Record<string, unknown>;
  now?: number;
}): Promise<{ liveState: LiveQuizSessionState }> {
  const { store, actor, quizId, body } = params;
  const now = params.now ?? Date.now();
  assertValidDocId(quizId, 'Quiz ID');

  const action = typeof body.action === 'string' ? body.action.trim() : '';
  if (!action) {
    throw new WorkerHttpError('Live control action is required.', 400);
  }

  const quiz = await getQuizOrThrow(store, quizId);
  assertQuizMasterOrAdminAccess(quiz, actor);

  const questionsWithKeys = await combineQuestionsWithKeys(store, quiz.id);

  let existingSnap = await store.getDoc<LiveQuizSessionState>(`live_sessions/${quiz.id}`);
  if (!existingSnap) {
    const fresh = createInitialLiveState(
      quiz.id,
      quiz.config.defaultQuestionTimerSeconds,
      quiz.config.showLiveLeaderboard,
      now
    );
    await store.setDoc(`live_sessions/${quiz.id}`, toLiveSessionPayload(fresh));
    existingSnap = {
      id: quiz.id,
      path: `live_sessions/${quiz.id}`,
      data: fresh,
    };
  }
  let liveState = existingSnap.data;

  if (action === 'INIT_LIVE_SESSION') {
    return { liveState };
  }

  const releaseAtIndex = async (
    targetIdx: number,
    customTimeSeconds?: number,
    isRevisit = false
  ): Promise<LiveQuizSessionState> => {
    if (targetIdx < 0 || targetIdx >= questionsWithKeys.length) {
      throw new WorkerHttpError('Selected question index is out of range.', 400);
    }
    const targetQ = questionsWithKeys[targetIdx];
    const timeLimitSec =
      typeof customTimeSeconds === 'number' && customTimeSeconds >= 5 && customTimeSeconds <= 600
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
      revealedAnswerData: null,
      submittedCount: 0,
      updatedAt: now,
    };

    await store.batchWrite([
      {
        type: 'set',
        path: `live_sessions/${quiz.id}`,
        data: toLiveSessionPayload(nextState),
      },
      {
        type: 'patch',
        path: `quizzes/${quiz.id}`,
        data: stripUndefined({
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
        }) as Record<string, unknown>,
      },
      buildAuditLogOp({
        actorId: actor.uid,
        actorName: actor.user.fullName,
        actorRole: actor.role,
        action: 'LIVE_QUESTION_RELEASED',
        targetType: 'QUIZ',
        targetId: quiz.id,
        summary: `${isRevisit ? 'Revisited' : 'Released'} Q${targetIdx + 1} (${timeLimitSec}s timer) in live quiz "${quiz.title}"`,
        now,
      }),
    ]);

    return nextState;
  };

  switch (action) {
    case 'START_LIVE_QUIZ': {
      const readiness = evaluateExamReadiness(quiz, questionsWithKeys);
      if (!readiness.isLaunchable) {
        throw new WorkerHttpError(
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
      await store.batchWrite([
        {
          type: 'set',
          path: `live_sessions/${quiz.id}`,
          data: toLiveSessionPayload(nextState),
        },
        {
          type: 'patch',
          path: `quizzes/${quiz.id}`,
          data: stripUndefined({
            status: 'LIVE',
            startedAt: quiz.startedAt ?? now,
            pausedAt: null,
            config: { ...quiz.config, mode: 'SYNCHRONIZED' },
            updatedAt: now,
          }) as Record<string, unknown>,
        },
        buildAuditLogOp({
          actorId: actor.uid,
          actorName: actor.user.fullName,
          actorRole: actor.role,
          action: 'EXAM_STARTED',
          targetType: 'QUIZ',
          targetId: quiz.id,
          summary: `Started host-controlled live quiz "${quiz.title}"`,
          now,
        }),
      ]);
      return { liveState: nextState };
    }

    case 'RELEASE_QUESTION': {
      if (quiz.status !== 'LIVE' && liveState.status !== 'LIVE') {
        const readiness = evaluateExamReadiness(quiz, questionsWithKeys);
        if (!readiness.isLaunchable) {
          throw new WorkerHttpError(
            'Complete mandatory readiness checks before releasing questions.',
            400,
            { readiness }
          );
        }
      }
      await recomputeAndSyncLeaderboard({ store, quiz, questionsWithKeys, liveState, now });
      const reqIdx =
        typeof body.questionIndex === 'number'
          ? Math.floor(body.questionIndex)
          : liveState.currentQuestionIndex < 0
            ? 0
            : liveState.currentQuestionIndex;
      const customTime =
        typeof body.timeLimitSeconds === 'number' ? body.timeLimitSeconds : undefined;
      return { liveState: await releaseAtIndex(reqIdx, customTime, false) };
    }

    case 'START_TIMER': {
      if (liveState.status !== 'LIVE' || !liveState.currentQuestionId) {
        throw new WorkerHttpError('Release a question before starting the timer.', 400);
      }
      const sec =
        typeof body.timeLimitSeconds === 'number' &&
        body.timeLimitSeconds >= 5 &&
        body.timeLimitSeconds <= 600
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
      await store.setDoc(`live_sessions/${quiz.id}`, toLiveSessionPayload(nextState));
      return { liveState: nextState };
    }

    case 'PAUSE_TIMER': {
      if (liveState.timerStatus !== 'RUNNING' || !liveState.questionDeadlineAt) {
        throw new WorkerHttpError('Question timer is not currently running.', 400);
      }
      const remainingMs = Math.max(0, liveState.questionDeadlineAt - now);
      const nextState: LiveQuizSessionState = {
        ...liveState,
        timerStatus: 'PAUSED',
        timerPausedRemainingMs: remainingMs,
        questionDeadlineAt: null,
        updatedAt: now,
      };
      await store.setDoc(`live_sessions/${quiz.id}`, toLiveSessionPayload(nextState));
      return { liveState: nextState };
    }

    case 'RESUME_TIMER': {
      if (liveState.timerStatus !== 'PAUSED') {
        throw new WorkerHttpError('Question timer is not paused.', 400);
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
      await store.setDoc(`live_sessions/${quiz.id}`, toLiveSessionPayload(nextState));
      return { liveState: nextState };
    }

    case 'SET_QUESTION_TIME_LIMIT': {
      const sec = Math.floor(Number(body.timeLimitSeconds));
      if (!Number.isFinite(sec) || sec < 5 || sec > 600) {
        throw new WorkerHttpError('Question time limit must be between 5 and 600 seconds.', 400);
      }
      const targetQId =
        typeof body.questionId === 'string' && body.questionId.trim()
          ? body.questionId.trim()
          : liveState.currentQuestionId;

      if (targetQId) {
        assertValidDocId(targetQId, 'Question ID');
        await store
          .patchDoc(`questions/${targetQId}`, {
            timerSeconds: sec,
            updatedAt: now,
          })
          .catch(() => {});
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
        await store.setDoc(`live_sessions/${quiz.id}`, toLiveSessionPayload(nextState));
        return { liveState: nextState };
      }
      return { liveState };
    }

    case 'AUTO_LOCK_EXPIRED':
    case 'LOCK_RESPONSES': {
      if (!liveState.currentQuestionId) {
        throw new WorkerHttpError('No active question to lock.', 400);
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
      await store.setDoc(`live_sessions/${quiz.id}`, toLiveSessionPayload(nextState));
      await recomputeAndSyncLeaderboard({
        store,
        quiz,
        questionsWithKeys,
        liveState: nextState,
        now,
        forceWrite: true,
      });
      if (!isExpired) {
        await store.batchWrite([
          buildAuditLogOp({
            actorId: actor.uid,
            actorName: actor.user.fullName,
            actorRole: actor.role,
            action: 'LIVE_RESPONSES_LOCKED',
            targetType: 'QUIZ',
            targetId: quiz.id,
            summary: `Locked responses for Q${liveState.currentQuestionIndex + 1} in "${quiz.title}"`,
            now,
          }),
        ]);
      }
      return { liveState: nextState };
    }

    case 'REVEAL_ANSWER': {
      if (!liveState.currentQuestionId) {
        throw new WorkerHttpError('No active question to reveal.', 400);
      }
      const showExp = typeof body.showExplanation === 'boolean' ? body.showExplanation : true;
      const activeQ = questionsWithKeys.find((q) => q.id === liveState.currentQuestionId);
      if (!activeQ) {
        throw new WorkerHttpError('Active question not found.', 404);
      }

      const respDocs = await store.queryCollection<WorkerLiveResponse>('live_responses', [
        { field: 'quizId', op: 'EQUAL', value: quiz.id },
      ]);
      const rawResponses = respDocs.map((d) => d.data);
      const distribution = computeLiveDistribution(
        rawResponses,
        activeQ.id,
        activeQ.options.length
      );

      const nextState: LiveQuizSessionState = {
        ...liveState,
        stage: 'ANSWER_REVEALED',
        timerStatus: 'LOCKED',
        responsesLocked: true,
        answerRevealed: true,
        explanationVisible: showExp,
        revealedAnswerData: {
          questionId: activeQ.id,
          correctOptionIndex: activeQ.correctOptionIndex,
          explanation: showExp ? activeQ.explanation : null,
          distribution,
        },
        updatedAt: now,
      };
      await store.batchWrite([
        {
          type: 'set',
          path: `live_sessions/${quiz.id}`,
          data: toLiveSessionPayload(nextState),
        },
        buildAuditLogOp({
          actorId: actor.uid,
          actorName: actor.user.fullName,
          actorRole: actor.role,
          action: 'LIVE_ANSWER_REVEALED',
          targetType: 'QUIZ',
          targetId: quiz.id,
          summary: `Revealed answer for Q${liveState.currentQuestionIndex + 1} in "${quiz.title}"`,
          now,
        }),
      ]);
      await recomputeAndSyncLeaderboard({
        store,
        quiz,
        questionsWithKeys,
        liveState: nextState,
        now,
        forceWrite: true,
        prefetchedResponses: rawResponses,
      });
      return { liveState: nextState };
    }

    case 'TOGGLE_EXPLANATION': {
      const visible =
        typeof body.visible === 'boolean' ? body.visible : !liveState.explanationVisible;
      let nextRevealed = liveState.revealedAnswerData ?? null;
      if (liveState.answerRevealed && liveState.currentQuestionId) {
        const activeQ = questionsWithKeys.find((q) => q.id === liveState.currentQuestionId);
        if (activeQ && nextRevealed) {
          nextRevealed = {
            ...nextRevealed,
            explanation: visible ? activeQ.explanation : null,
          };
        }
      }
      const nextState: LiveQuizSessionState = {
        ...liveState,
        explanationVisible: visible,
        ...(nextRevealed !== undefined ? { revealedAnswerData: nextRevealed } : {}),
        updatedAt: now,
      };
      await store.setDoc(`live_sessions/${quiz.id}`, toLiveSessionPayload(nextState));
      return { liveState: nextState };
    }

    case 'NEXT_QUESTION': {
      if (liveState.status !== 'LIVE') {
        throw new WorkerHttpError('Start or resume the live session before advancing.', 400);
      }
      const nextIdx = liveState.currentQuestionIndex + 1;
      if (nextIdx >= questionsWithKeys.length) {
        throw new WorkerHttpError(
          'This is already the final question. Click "End Quiz" when ready.',
          400
        );
      }
      await recomputeAndSyncLeaderboard({ store, quiz, questionsWithKeys, liveState, now });
      return { liveState: await releaseAtIndex(nextIdx, undefined, false) };
    }

    case 'SKIP_QUESTION': {
      if (liveState.status !== 'LIVE') {
        throw new WorkerHttpError('Session must be live to skip a question.', 400);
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
      await store.batchWrite([
        buildAuditLogOp({
          actorId: actor.uid,
          actorName: actor.user.fullName,
          actorRole: actor.role,
          action: 'LIVE_QUESTION_SKIPPED',
          targetType: 'QUIZ',
          targetId: quiz.id,
          summary: `Skipped Q${liveState.currentQuestionIndex + 1} in "${quiz.title}"`,
          now,
        }),
      ]);

      const nextIdx = liveState.currentQuestionIndex + 1;
      if (nextIdx < questionsWithKeys.length) {
        return { liveState: await releaseAtIndex(nextIdx, undefined, false) };
      }
      const nextState: LiveQuizSessionState = {
        ...liveState,
        stage: 'RESPONSES_LOCKED',
        responsesLocked: true,
        timerStatus: 'LOCKED',
        updatedAt: now,
      };
      await store.setDoc(`live_sessions/${quiz.id}`, toLiveSessionPayload(nextState));
      return { liveState: nextState };
    }

    case 'REVISIT_QUESTION': {
      if (!quiz.config.allowRevisiting) {
        throw new WorkerHttpError(
          'Revisiting questions is disabled in Examination Configuration. Enable "Allow revisiting previous questions" to permit revisits.',
          403
        );
      }
      const targetIdx = Math.floor(Number(body.questionIndex));
      if (!Number.isFinite(targetIdx) || targetIdx < 0 || targetIdx >= questionsWithKeys.length) {
        throw new WorkerHttpError('Invalid question index to revisit.', 400);
      }
      return { liveState: await releaseAtIndex(targetIdx, undefined, true) };
    }

    case 'PAUSE_SESSION': {
      if (liveState.status !== 'LIVE') {
        throw new WorkerHttpError('Only an active live session can be paused.', 400);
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
      await store.batchWrite([
        {
          type: 'set',
          path: `live_sessions/${quiz.id}`,
          data: toLiveSessionPayload(nextState),
        },
        {
          type: 'patch',
          path: `quizzes/${quiz.id}`,
          data: {
            status: 'PAUSED',
            pausedAt: now,
            updatedAt: now,
          },
        },
        buildAuditLogOp({
          actorId: actor.uid,
          actorName: actor.user.fullName,
          actorRole: actor.role,
          action: 'EXAM_PAUSED',
          targetType: 'QUIZ',
          targetId: quiz.id,
          summary: `Paused live quiz "${quiz.title}"`,
          now,
        }),
      ]);
      return { liveState: nextState };
    }

    case 'RESUME_SESSION': {
      if (liveState.status !== 'PAUSED') {
        throw new WorkerHttpError('Only a paused live session can be resumed.', 400);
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
      await store.batchWrite([
        {
          type: 'set',
          path: `live_sessions/${quiz.id}`,
          data: toLiveSessionPayload(nextState),
        },
        {
          type: 'patch',
          path: `quizzes/${quiz.id}`,
          data: {
            status: 'LIVE',
            pausedAt: null,
            updatedAt: now,
          },
        },
        buildAuditLogOp({
          actorId: actor.uid,
          actorName: actor.user.fullName,
          actorRole: actor.role,
          action: 'EXAM_RESUMED',
          targetType: 'QUIZ',
          targetId: quiz.id,
          summary: `Resumed live quiz "${quiz.title}"`,
          now,
        }),
      ]);
      return { liveState: nextState };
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

      await recomputeAndSyncLeaderboard({
        store,
        quiz,
        questionsWithKeys,
        liveState: nextState,
        now,
        forceWrite: true,
      });

      await store.batchWrite([
        {
          type: 'set',
          path: `live_sessions/${quiz.id}`,
          data: toLiveSessionPayload(nextState),
        },
        buildAuditLogOp({
          actorId: actor.uid,
          actorName: actor.user.fullName,
          actorRole: actor.role,
          action: 'LIVE_LEADERBOARD_TOGGLED',
          targetType: 'QUIZ',
          targetId: quiz.id,
          summary: `${nextDisplay ? 'Displayed' : 'Hid'} live leaderboard in "${quiz.title}" (participant visibility: ${nextState.participantCanViewLeaderboard ? 'enabled' : 'restricted'})`,
          now,
        }),
      ]);
      return { liveState: nextState };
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
      await store.setDoc(`live_sessions/${quiz.id}`, toLiveSessionPayload(nextState));

      const [sessDocs, intDocs, regDocs] = await Promise.all([
        store.queryCollection<QuizSessionRecord>('quiz_sessions', [
          { field: 'quizId', op: 'EQUAL', value: quiz.id },
        ]),
        store.queryCollection<IntegrityEventRecord>('integrity_events', [
          { field: 'quizId', op: 'EQUAL', value: quiz.id },
        ]),
        typeof quiz.registeredCount === 'number'
          ? Promise.resolve([])
          : store.queryCollection<RegistrationRecord>('registrations', [
              { field: 'quizId', op: 'EQUAL', value: quiz.id },
            ]),
      ]);

      const sessions = sessDocs.map((d) => d.data);
      const closeOps: TransactionWriteOp[] = sessions
        .filter((s) => s.status === 'IN_PROGRESS')
        .map((s) => ({
          type: 'patch' as const,
          path: `quiz_sessions/${s.id}`,
          data: {
            status: 'SUBMITTED',
            submittedAt: now,
            lastActiveAt: now,
          },
        }));
      if (closeOps.length > 0) {
        await store.batchWrite(closeOps);
      }

      const freshSessions: QuizSessionRecord[] = sessions.map((s) =>
        s.status === 'IN_PROGRESS'
          ? {
              ...s,
              status: 'SUBMITTED',
              submittedAt: now,
              lastActiveAt: now,
            }
          : s
      );
      const integrityEvents = intDocs.map((d) => d.data);
      const registrations = regDocs.map((d) => d.data);

      const { leaderboard: baseBoard } = await recomputeAndSyncLeaderboard({
        store,
        quiz,
        questionsWithKeys,
        liveState: nextState,
        now,
        forceWrite: true,
        prefetchedSessions: freshSessions,
        prefetchedIntegrityEvents: integrityEvents,
      });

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
        await store.setDoc(`live_leaderboards/${quiz.id}`, {
          quizId: quiz.id,
          updatedAt: now,
          entries: sanitizeLeaderboardEntriesForParticipants(completeLiveBoard),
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
        integrityRiskLevel: entry.integrityRiskLevel ?? 'NORMAL',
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
        preparedBy: actor.uid,
        preparedByName: actor.user.fullName,
        preparedAt: now,
        totalRegistered,
        totalStarted: Math.max(freshSessions.length, completeLiveBoard.length),
        totalSubmitted: Math.max(freshSessions.length, completeLiveBoard.length),
        averageScore,
        highestScore: scores.length > 0 ? Math.max(...scores) : 0,
        lowestScore: scores.length > 0 ? Math.min(...scores) : 0,
        flaggedSessionsCount: flaggedCount,
        ...(quiz.retainedViolators && quiz.retainedViolators.length > 0
          ? { retainedViolators: quiz.retainedViolators }
          : {}),
        leaderboard: reportLeaderboard,
        approvalStatus: 'AWAITING_APPROVAL',
      };

      const reconciledSessionCounters = computeReconciledQuizCounters([], freshSessions);
      const completedQuiz: QuizEvent = {
        ...quiz,
        registeredCount: totalRegistered,
        activeSessionCount: reconciledSessionCounters.activeSessionCount,
        submittedSessionCount: reconciledSessionCounters.submittedSessionCount,
        status: 'COMPLETED',
        endedAt: now,
        pausedAt: null,
        resultApprovalStatus: 'AWAITING_APPROVAL',
        updatedAt: now,
      };
      delete completedQuiz.resultRejectionReason;

      await saveQuizReportAndResults(
        store,
        report,
        completedQuiz,
        [
          buildAuditLogOp({
            actorId: actor.uid,
            actorName: actor.user.fullName,
            actorRole: actor.role,
            action: 'EXAM_ENDED',
            targetType: 'QUIZ',
            targetId: quiz.id,
            summary: `Ended live quiz "${quiz.title}", finalized ${completeLiveBoard.length} rankings, and submitted results for Administrator approval`,
            now,
          }),
        ],
        now
      );

      await deleteAppealsForQuiz({
        store,
        quizId: quiz.id,
        actor,
        quizTitle: quiz.title,
        now,
      });

      return { liveState: nextState };
    }

    default:
      throw new WorkerHttpError(`Unsupported live control action: ${action}`, 400);
  }
}
