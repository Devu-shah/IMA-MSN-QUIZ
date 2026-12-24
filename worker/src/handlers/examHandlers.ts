// ============================================================================
// AUTHORITATIVE EXAMINATION WORKFLOW HANDLERS (CLOUDFLARE WORKER)
// Controls session creation, confidential option randomization, server deadlines,
// idempotent answer recording (display -> original mapping), and final submission.
// ============================================================================

import type {
  ParticipantProfile,
  QuestionPublic,
  QuestionResponseRecord,
  QuizEvent,
  QuizSessionRecord,
  RegistrationRecord,
} from '../../../shared/types';
import type { AuthenticatedActor, FirestoreStore } from '../types';
import {
  buildParticipantCounterPatch,
  buildQuizSessionCounterPatch,
} from '../utils/counters';
import { WorkerHttpError } from '../utils/errors';
import {
  assertValidDocId,
  cryptoShuffle,
  genId,
  getQuizOrThrow,
  listQuestionsPublic,
  stripUndefined,
} from '../utils/helpers';
import { recordSessionConflictEvent } from './integrityHandlers';

export interface ExamSessionSecretRecord {
  id: string;
  quizId: string;
  userId: string;
  optionMaps: Record<string, number[]>;
  createdAt: number;
}

export interface ExamStartResponse {
  serverNow: number;
  quiz: {
    id: string;
    title: string;
    status: string;
    instructions: string;
    config: unknown;
  };
  session: QuizSessionRecord;
  questions: Array<{
    id: string;
    stem: string;
    options: string[];
    imageUrl?: string;
    marks: number;
    timerSeconds: number;
    category?: string;
  }>;
  savedDisplaySelections: Record<string, number>;
  integrityRiskLevel: 'NORMAL' | 'WARNING' | 'SUSPICIOUS' | 'CRITICAL';
  sessionConflictDetected?: boolean;
  sessionConflictNotice?: string;
}

function buildSanitizedQuestions(
  questions: QuestionPublic[],
  questionOrder: string[],
  optionMaps: Record<string, number[]>
) {
  const qById = new Map(questions.map((q) => [q.id, q]));
  return questionOrder
    .map((qid) => qById.get(qid))
    .filter((q): q is QuestionPublic => Boolean(q))
    .map((q) => {
      const permutation =
        optionMaps[q.id] && optionMaps[q.id].length === q.options.length
          ? optionMaps[q.id]
          : q.options.map((_, i) => i);
      const displayOptions = permutation.map((origIdx) => q.options[origIdx]);
      return {
        id: q.id,
        stem: q.stem,
        options: displayOptions,
        ...(q.imageUrl ? { imageUrl: q.imageUrl } : {}),
        marks: q.marks,
        timerSeconds: q.timerSeconds,
        ...(q.category ? { category: q.category } : {}),
      };
    });
}

async function resolveServerOptionMaps(
  store: FirestoreStore,
  session: QuizSessionRecord
): Promise<Record<string, number[]>> {
  const secretSnap = await store.getDoc<ExamSessionSecretRecord>(
    `quiz_session_secrets/${session.id}`
  );
  if (secretSnap?.data?.optionMaps) {
    return secretSnap.data.optionMaps;
  }
  return session.optionMaps ?? {};
}

export async function handleStartExam(params: {
  store: FirestoreStore;
  actor: AuthenticatedActor;
  quizId: string;
  body: Record<string, unknown>;
  now?: number;
}): Promise<ExamStartResponse> {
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
  const tabInstanceId =
    typeof body.tabInstanceId === 'string' && body.tabInstanceId.trim()
      ? body.tabInstanceId.trim().slice(0, 80)
      : undefined;

  const sessionId = `${quizId}_${actor.uid}`;

  const [quiz, regSnap, questions] = await Promise.all([
    getQuizOrThrow(store, quizId),
    store.getDoc<RegistrationRecord>(`registrations/${quizId}_${actor.uid}`),
    listQuestionsPublic(store, quizId),
  ]);

  if (quiz.status !== 'LIVE' && quiz.status !== 'PAUSED') {
    throw new WorkerHttpError(
      `This examination is not currently live (status: ${quiz.status}).`,
      400
    );
  }

  const reg = regSnap?.data ?? null;
  if (!reg || reg.status !== 'REGISTERED') {
    throw new WorkerHttpError(
      'You must register for this event before entering the examination.',
      403
    );
  }

  if (questions.length === 0) {
    throw new WorkerHttpError('This examination has no configured questions.', 400);
  }

  const {
    session,
    optionMaps,
    expiredAutoSubmitted,
    conflictPreviousTabId,
  } = await store.runTransaction(async (tx) => {
    const [existingSnap, existingSecret, txQuizSnap, txProfileSnap] = await Promise.all([
      tx.getDoc<QuizSessionRecord>(`quiz_sessions/${sessionId}`),
      tx.getDoc<ExamSessionSecretRecord>(`quiz_session_secrets/${sessionId}`),
      tx.getDoc<QuizEvent>(`quizzes/${quizId}`),
      tx.getDoc<ParticipantProfile>(`participants/${actor.uid}`),
    ]);

    if (existingSnap) {
      const existing = existingSnap.data;
      if (existing.status !== 'IN_PROGRESS') {
        throw new WorkerHttpError(
          'Your examination has already been submitted. Duplicate attempts are not permitted.',
          409,
          { session: { ...existing, optionMaps: {} } }
        );
      }

      if (now >= existing.deadlineAt && quiz.config.autoSubmitOnDeadline) {
        const autoSess: QuizSessionRecord = {
          ...existing,
          status: 'AUTO_SUBMITTED',
          autoSubmitted: true,
          submittedAt: existing.deadlineAt,
          lastActiveAt: now,
        };
        tx.patch(
          `quiz_sessions/${sessionId}`,
          {
            status: 'AUTO_SUBMITTED',
            autoSubmitted: true,
            submittedAt: existing.deadlineAt,
            lastActiveAt: now,
          },
          { updateTime: existingSnap.updateTime }
        );
        const quizCounterPatch = buildQuizSessionCounterPatch(txQuizSnap?.data, -1, 1);
        if (txQuizSnap && Object.keys(quizCounterPatch).length > 0) {
          tx.patch(
            `quizzes/${quizId}`,
            { ...quizCounterPatch, updatedAt: now },
            { updateTime: txQuizSnap.updateTime }
          );
        }
        return {
          session: autoSess,
          optionMaps: existingSecret?.data.optionMaps ?? existing.optionMaps ?? {},
          expiredAutoSubmitted: true,
          conflictPreviousTabId: null as string | null,
        };
      }

      const isSimultaneousConflict = Boolean(
        tabInstanceId &&
          existing.activeTabId &&
          existing.activeTabId !== tabInstanceId &&
          now - (existing.lastHeartbeatAt ?? existing.lastActiveAt) <= 60_000
      );

      const nextAttemptId = existing.attemptId || genId('att');
      const nextActiveTabId = tabInstanceId ?? existing.activeTabId;
      const resumed: QuizSessionRecord = {
        ...existing,
        attemptId: nextAttemptId,
        ...(nextActiveTabId ? { activeTabId: nextActiveTabId } : {}),
        lastHeartbeatAt: now,
        lastActiveAt: now,
      };
      tx.patch(
        `quiz_sessions/${sessionId}`,
        stripUndefined({
          attemptId: nextAttemptId,
          ...(nextActiveTabId ? { activeTabId: nextActiveTabId } : {}),
          lastHeartbeatAt: now,
          lastActiveAt: now,
        }) as Record<string, unknown>,
        { updateTime: existingSnap.updateTime }
      );
      return {
        session: resumed,
        optionMaps: existingSecret?.data.optionMaps ?? existing.optionMaps ?? {},
        expiredAutoSubmitted: false,
        conflictPreviousTabId: isSimultaneousConflict ? (existing.activeTabId ?? null) : null,
      };
    }

    const baseIds = questions.map((q) => q.id);
    const questionOrder =
      quiz.config.mode === 'INDIVIDUAL' && quiz.config.randomizeQuestions
        ? cryptoShuffle(baseIds)
        : baseIds;

    const generatedOptionMaps: Record<string, number[]> = {};
    for (const q of questions) {
      const indices = q.options.map((_, i) => i);
      generatedOptionMaps[q.id] = quiz.config.randomizeOptions
        ? cryptoShuffle(indices)
        : indices;
    }

    const firstQId = questionOrder[0];
    const createdSession: QuizSessionRecord = {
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
      questionOrder,
      // Confidential optionMaps are kept server-side in quiz_session_secrets
      optionMaps: {},
      startedAt: now,
      deadlineAt: now + Math.max(60, quiz.config.totalDurationSeconds) * 1000,
      lastActiveAt: now,
      currentQuestionIndex: 0,
      questionOpenedAt: firstQId ? { [firstQId]: now } : {},
      submittedAt: null,
      autoSubmitted: false,
      status: 'IN_PROGRESS',
      deviceInfo,
    };

    const secretRecord: ExamSessionSecretRecord = {
      id: sessionId,
      quizId: quiz.id,
      userId: actor.uid,
      optionMaps: generatedOptionMaps,
      createdAt: now,
    };

    tx.set(
      `quiz_sessions/${sessionId}`,
      stripUndefined(createdSession) as unknown as Record<string, unknown>,
      { exists: false }
    );
    tx.set(
      `quiz_session_secrets/${sessionId}`,
      stripUndefined(secretRecord) as unknown as Record<string, unknown>,
      { exists: false }
    );
    const quizCounterPatch = buildQuizSessionCounterPatch(txQuizSnap?.data, 1, 0);
    if (txQuizSnap && Object.keys(quizCounterPatch).length > 0) {
      tx.patch(
        `quizzes/${quizId}`,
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

    return {
      session: createdSession,
      optionMaps: generatedOptionMaps,
      expiredAutoSubmitted: false,
      conflictPreviousTabId: null as string | null,
    };
  });

  let activeSession = session;
  let sessionConflictDetected = false;
  if (!expiredAutoSubmitted && conflictPreviousTabId && tabInstanceId) {
    sessionConflictDetected = true;
    const conflictOutcome = await recordSessionConflictEvent({
      store,
      quiz,
      session,
      actor,
      previousTabId: conflictPreviousTabId,
      incomingTabId: tabInstanceId,
      now,
    });
    activeSession = conflictOutcome.updatedSession;
  }

  if (expiredAutoSubmitted) {
    throw new WorkerHttpError(
      'Examination time has expired and your responses have been auto-submitted.',
      409,
      { session: { ...session, optionMaps: {} } }
    );
  }

  const respDocs = await store.queryCollection<QuestionResponseRecord>('responses', [
    { field: 'sessionId', op: 'EQUAL', value: session.id },
  ]);

  const savedDisplaySelections: Record<string, number> = {};
  for (const d of respDocs) {
    const r = d.data;
    if (r.selectedOriginalOptionIndex === null || r.selectedOriginalOptionIndex === undefined) {
      continue;
    }
    const perm = optionMaps[r.questionId];
    const displayIdx = perm ? perm.indexOf(r.selectedOriginalOptionIndex) : r.selectedOriginalOptionIndex;
    if (displayIdx >= 0) {
      savedDisplaySelections[r.questionId] = displayIdx;
    }
  }

  return {
    serverNow: now,
    quiz: {
      id: quiz.id,
      title: quiz.title,
      status: quiz.status,
      instructions: quiz.instructions,
      config: quiz.config,
    },
    session: { ...activeSession, optionMaps: {} },
    questions: buildSanitizedQuestions(questions, activeSession.questionOrder, optionMaps),
    savedDisplaySelections,
    integrityRiskLevel: activeSession.integrityRiskLevel ?? 'NORMAL',
    ...(sessionConflictDetected
      ? {
          sessionConflictDetected: true,
          sessionConflictNotice:
            'Another active browser tab or session was detected for this attempt. Your single active session has been transferred here and this conflict has been logged for review.',
        }
      : {}),
  };
}

export async function handleOpenExamQuestion(params: {
  store: FirestoreStore;
  actor: AuthenticatedActor;
  quizId: string;
  body: Record<string, unknown>;
  now?: number;
}): Promise<{ session: QuizSessionRecord }> {
  const { store, actor, quizId, body } = params;
  const now = params.now ?? Date.now();
  assertValidDocId(quizId, 'Quiz ID');

  const questionId = typeof body.questionId === 'string' ? body.questionId.trim() : '';
  assertValidDocId(questionId, 'Question ID');
  const sessionId = `${quizId}_${actor.uid}`;
  const quiz = await getQuizOrThrow(store, quizId);
  const securityMode =
    quiz.config.securityMode ?? quiz.config.integrityPolicy.securityMode ?? 'ENHANCED';

  const updated = await store.runTransaction(async (tx) => {
    const snap = await tx.getDoc<QuizSessionRecord>(`quiz_sessions/${sessionId}`);
    if (!snap) {
      throw new WorkerHttpError('Examination session not found.', 404);
    }
    const sess = snap.data;
    if (sess.userId !== actor.uid) {
      throw new WorkerHttpError('Access denied for this examination session.', 403);
    }
    if (sess.status !== 'IN_PROGRESS') {
      throw new WorkerHttpError('Examination session has already been finalized.', 409);
    }
    if (sess.kickedOut) {
      throw new WorkerHttpError(
        sess.kickedReason || 'You have been removed from this quiz after 3 rule violations. Submit an appeal to request reinstatement.',
        403,
        { kickedOut: true }
      );
    }
    const qIndex = sess.questionOrder.indexOf(questionId);
    if (qIndex === -1) {
      throw new WorkerHttpError('Question is not part of this examination session.', 400);
    }
    if (
      quiz.config.mode === 'INDIVIDUAL' &&
      (!quiz.config.allowRevisiting || securityMode === 'STRICT') &&
      qIndex < sess.currentQuestionIndex
    ) {
      throw new WorkerHttpError(
        'Revisiting previous questions is disabled for this examination.',
        403
      );
    }
    if (now > sess.deadlineAt + 2000) {
      throw new WorkerHttpError('Examination deadline has already expired.', 409);
    }

    const openedAt = { ...(sess.questionOpenedAt ?? {}) };
    const alreadyOpened = Boolean(openedAt[questionId]);
    const indexChanged = sess.currentQuestionIndex !== qIndex;
    const isFresh = now - (sess.lastActiveAt ?? 0) < 30_000;
    if (alreadyOpened && (!indexChanged || (quiz.config.allowRevisiting && securityMode !== 'STRICT' && isFresh))) {
      return {
        ...sess,
        optionMaps: {},
        currentQuestionIndex: qIndex,
      };
    }

    if (!alreadyOpened) {
      openedAt[questionId] = now;
    }
    tx.patch(
      `quiz_sessions/${sessionId}`,
      {
        currentQuestionIndex: qIndex,
        questionOpenedAt: openedAt,
        lastActiveAt: now,
        lastHeartbeatAt: now,
      },
      { updateTime: snap.updateTime }
    );

    return {
      ...sess,
      optionMaps: {},
      currentQuestionIndex: qIndex,
      questionOpenedAt: openedAt,
      lastActiveAt: now,
      lastHeartbeatAt: now,
    };
  });

  return { session: updated };
}

export async function handleSubmitExamAnswer(params: {
  store: FirestoreStore;
  actor: AuthenticatedActor;
  quizId: string;
  body: Record<string, unknown>;
  now?: number;
}): Promise<{ saved: boolean; questionId: string; selectedDisplayOptionIndex: number }> {
  const { store, actor, quizId, body } = params;
  const now = params.now ?? Date.now();
  assertValidDocId(quizId, 'Quiz ID');

  const questionId = typeof body.questionId === 'string' ? body.questionId.trim() : '';
  assertValidDocId(questionId, 'Question ID');

  const selectedDisplayOptionIndex = Number(body.selectedDisplayOptionIndex);
  if (!Number.isInteger(selectedDisplayOptionIndex) || selectedDisplayOptionIndex < 0) {
    throw new WorkerHttpError('Invalid option selection.', 400);
  }

  const idempotencyKey =
    typeof body.idempotencyKey === 'string' && body.idempotencyKey.trim()
      ? body.idempotencyKey.trim().slice(0, 200)
      : undefined;

  const sessionId = `${quizId}_${actor.uid}`;
  const [quiz, questionSnap] = await Promise.all([
    getQuizOrThrow(store, quizId),
    store.getDoc<QuestionPublic>(`questions/${questionId}`),
  ]);

  if (quiz.status !== 'LIVE') {
    throw new WorkerHttpError(`Examination is currently ${quiz.status.toLowerCase()}.`, 400);
  }
  if (!questionSnap || questionSnap.data.quizId !== quiz.id) {
    throw new WorkerHttpError('Question not found for this examination.', 404);
  }

  const question = questionSnap.data;
  if (selectedDisplayOptionIndex >= question.options.length) {
    throw new WorkerHttpError('Selected option index is out of range for this question.', 400);
  }

  const outcome = await store.runTransaction(async (tx) => {
    const sessSnap = await tx.getDoc<QuizSessionRecord>(`quiz_sessions/${sessionId}`);
    if (!sessSnap) {
      throw new WorkerHttpError('Examination session not found.', 404);
    }
    const session = sessSnap.data;
    if (session.userId !== actor.uid) {
      throw new WorkerHttpError('Access denied for this examination session.', 403);
    }
    if (session.status !== 'IN_PROGRESS') {
      throw new WorkerHttpError('Examination has already been submitted.', 409);
    }
    if (session.kickedOut) {
      throw new WorkerHttpError(
        session.kickedReason || 'You have been removed from this quiz after 3 rule violations. Submit an appeal to request reinstatement.',
        403,
        { kickedOut: true }
      );
    }
    if (!session.questionOrder.includes(questionId)) {
      throw new WorkerHttpError('Question is not assigned to this examination session.', 400);
    }

    if (now > session.deadlineAt + 2000) {
      const txQuizSnap = await tx.getDoc<QuizEvent>(`quizzes/${quizId}`);
      tx.patch(
        `quiz_sessions/${sessionId}`,
        {
          status: 'AUTO_SUBMITTED',
          autoSubmitted: true,
          submittedAt: session.deadlineAt,
          lastActiveAt: now,
        },
        { updateTime: sessSnap.updateTime }
      );
      const quizCounterPatch = buildQuizSessionCounterPatch(txQuizSnap?.data, -1, 1);
      if (txQuizSnap && Object.keys(quizCounterPatch).length > 0) {
        tx.patch(
          `quizzes/${quizId}`,
          { ...quizCounterPatch, updatedAt: now },
          { updateTime: txQuizSnap.updateTime }
        );
      }
      return { expired: true as const };
    }

    const secretSnap = await tx.getDoc<ExamSessionSecretRecord>(`quiz_session_secrets/${sessionId}`);
    const optionMaps = secretSnap?.data.optionMaps ?? session.optionMaps ?? {};
    const perm = optionMaps[questionId] ?? question.options.map((_, i) => i);
    if (selectedDisplayOptionIndex >= perm.length) {
      throw new WorkerHttpError('Invalid option selection.', 400);
    }
    const selectedOriginalOptionIndex = perm[selectedDisplayOptionIndex];
    if (
      !Number.isInteger(selectedOriginalOptionIndex) ||
      selectedOriginalOptionIndex < 0 ||
      selectedOriginalOptionIndex >= question.options.length
    ) {
      throw new WorkerHttpError('Invalid option mapping for this question.', 400);
    }

    const recordId = `${session.id}_${questionId}`;
    const existingResp = await tx.getDoc<QuestionResponseRecord>(`responses/${recordId}`);
    if (
      existingResp &&
      idempotencyKey &&
      existingResp.data.idempotencyKey === idempotencyKey
    ) {
      return { expired: false as const };
    }

    const deliveredAt =
      quiz.config.mode === 'SYNCHRONIZED' && quiz.config.synchronizedQuestionStartedAt
        ? quiz.config.synchronizedQuestionStartedAt
        : session.questionOpenedAt[questionId] ?? session.startedAt;

    const responseTimeMs = Math.max(0, now - deliveredAt);

    const record: QuestionResponseRecord = {
      id: recordId,
      quizId: quiz.id,
      sessionId: session.id,
      userId: session.userId,
      participantId: session.participantId,
      questionId,
      selectedOriginalOptionIndex,
      deliveredAt,
      answeredAt: now,
      responseTimeMs,
      ...(idempotencyKey ? { idempotencyKey } : {}),
      updatedAt: now,
    };

    const nextOpenedAt = {
      ...(session.questionOpenedAt ?? {}),
      ...(session.questionOpenedAt?.[questionId] ? {} : { [questionId]: deliveredAt }),
    };

    tx.set(
      `responses/${recordId}`,
      stripUndefined(record) as unknown as Record<string, unknown>
    );
    tx.patch(
      `quiz_sessions/${sessionId}`,
      {
        lastActiveAt: now,
        questionOpenedAt: nextOpenedAt,
      },
      { updateTime: sessSnap.updateTime }
    );

    return { expired: false as const };
  });

  if (outcome.expired) {
    throw new WorkerHttpError('Examination deadline passed. Session auto-submitted.', 409);
  }

  return {
    saved: true,
    questionId,
    selectedDisplayOptionIndex,
  };
}

export async function handleSubmitExamSession(params: {
  store: FirestoreStore;
  actor: AuthenticatedActor;
  quizId: string;
  body: Record<string, unknown>;
  now?: number;
}): Promise<{
  alreadySubmitted: boolean;
  session: QuizSessionRecord;
  answeredCount: number;
  totalQuestions: number;
}> {
  const { store, actor, quizId, body } = params;
  const now = params.now ?? Date.now();
  assertValidDocId(quizId, 'Quiz ID');

  const requestedSessionId =
    typeof body.sessionId === 'string' && body.sessionId.trim()
      ? body.sessionId.trim()
      : `${quizId}_${actor.uid}`;
  assertValidDocId(requestedSessionId, 'Session ID');

  const result = await store.runTransaction(async (tx) => {
    const [snap, txQuizSnap] = await Promise.all([
      tx.getDoc<QuizSessionRecord>(`quiz_sessions/${requestedSessionId}`),
      tx.getDoc<QuizEvent>(`quizzes/${quizId}`),
    ]);
    if (!snap) {
      throw new WorkerHttpError('Examination session not found.', 404);
    }
    const session = snap.data;
    if (session.quizId !== quizId || session.userId !== actor.uid) {
      throw new WorkerHttpError('Access denied for this examination session.', 403);
    }

    if (session.status !== 'IN_PROGRESS') {
      return {
        alreadySubmitted: true,
        session: { ...session, optionMaps: {} },
      };
    }

    const autoSubmitted = Boolean(body.autoSubmitted) || now >= session.deadlineAt;
    const nextStatus: QuizSessionRecord['status'] = autoSubmitted
      ? 'AUTO_SUBMITTED'
      : 'SUBMITTED';

    tx.patch(
      `quiz_sessions/${session.id}`,
      {
        status: nextStatus,
        autoSubmitted,
        submittedAt: now,
        lastActiveAt: now,
      },
      { updateTime: snap.updateTime }
    );
    const quizCounterPatch = buildQuizSessionCounterPatch(txQuizSnap?.data, -1, 1);
    if (txQuizSnap && Object.keys(quizCounterPatch).length > 0) {
      tx.patch(
        `quizzes/${quizId}`,
        { ...quizCounterPatch, updatedAt: now },
        { updateTime: txQuizSnap.updateTime }
      );
    }

    return {
      alreadySubmitted: false,
      session: {
        ...session,
        optionMaps: {},
        status: nextStatus,
        autoSubmitted,
        submittedAt: now,
        lastActiveAt: now,
      },
    };
  });

  const respDocs = await store.queryCollection<QuestionResponseRecord>('responses', [
    { field: 'sessionId', op: 'EQUAL', value: result.session.id },
  ]);

  return {
    alreadySubmitted: result.alreadySubmitted,
    session: result.session,
    answeredCount: respDocs.length,
    totalQuestions: result.session.questionOrder.length,
  };
}
