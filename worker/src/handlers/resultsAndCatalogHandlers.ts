// ============================================================================
// AUTHORITATIVE RESULTS, LIFECYCLE, REGISTRATION & APPROVAL HANDLERS
// Enforces RBAC, capacity registration, server score evaluation, Admin-only
// result publication, and policy-gated answer-key disclosure.
// ============================================================================

import { evaluateIntegritySummary } from '../../../shared/integrity';
import {
  CONSENT_CHECKBOX_LABEL,
  CURRENT_INTEGRITY_POLICY_VERSION,
  computePolicyContentHash,
} from '../../../shared/integrityPolicy';
import { createInitialLiveState } from '../../../shared/liveEngine';
import {
  extractMobileLast4,
  isEncryptedMobilePayload,
  normalizeMobileToE164,
  type MobilePiiFields,
} from '../../../shared/mobilePii';
import { evaluateExamReadiness } from '../../../shared/readiness';
import {
  buildRankedLeaderboard,
  computePercentileRanking,
  evaluateSessionScore,
} from '../../../shared/scoring';
import type {
  EnrollmentConsentRecord,
  ExaminationConfig,
  IntegrityEventRecord,
  LiveQuizSessionState,
  LiveResponseRecord,
  ParticipantProfile,
  QuestionResponseRecord,
  QuizEvent,
  QuizReportRecord,
  QuizSessionRecord,
  ReadinessResult,
  RegistrationRecord,
} from '../../../shared/types';
import { buildEncryptedMobileFields } from '../crypto/mobileCrypto';
import type { AuthenticatedActor, FirestoreStore, TransactionWriteOp, WorkerEnv } from '../types';
import {
  buildParticipantCounterPatch,
  buildQuizSessionCounterPatch,
  computeReconciledQuizCounters,
} from '../utils/counters';
import { WorkerHttpError } from '../utils/errors';
import {
  assertGlobalAdmin,
  assertQuizMasterOrAdminAccess,
  assertValidDocId,
  buildAuditLogOp,
  combineQuestionsWithKeys,
  getQuizOrThrow,
  listAnswerKeys,
  listQuestionsPublic,
  saveQuizReportAndResults,
  stripUndefined,
} from '../utils/helpers';
import { deleteAppealsForQuiz } from './integrityHandlers';

export async function handleRegisterForQuiz(params: {
  store: FirestoreStore;
  env?: WorkerEnv;
  actor: AuthenticatedActor;
  quizId: string;
  body?: Record<string, unknown>;
  now?: number;
}): Promise<{ registration: RegistrationRecord; consent: EnrollmentConsentRecord }> {
  const { store, env, actor, quizId, body = {} } = params;
  const now = params.now ?? Date.now();
  assertValidDocId(quizId, 'Quiz ID');

  const rawConsent = body.consent;
  if (!rawConsent || typeof rawConsent !== 'object' || Array.isArray(rawConsent)) {
    throw new WorkerHttpError(
      'You must read and accept the Examination Integrity & Fair-Play Notice and Terms & Conditions before registering.',
      400
    );
  }
  const consentPayload = rawConsent as Record<string, unknown>;
  if (consentPayload.accepted !== true) {
    throw new WorkerHttpError(
      'Explicit consent acceptance is required prior to quiz registration.',
      400
    );
  }

  const submittedVersion =
    typeof consentPayload.policyVersion === 'string' ? consentPayload.policyVersion.trim() : '';
  if (!submittedVersion || submittedVersion !== CURRENT_INTEGRITY_POLICY_VERSION) {
    throw new WorkerHttpError(
      'Your examination integrity policy notice is outdated or missing. Please review the latest notice and try again.',
      409
    );
  }

  const submittedHash =
    typeof consentPayload.policyContentHash === 'string'
      ? consentPayload.policyContentHash.trim()
      : '';

  const regId = `${quizId}_${actor.uid}`;
  const { registration, consent } = await store.runTransaction(async (tx) => {
    const [quizSnap, existingRegSnap, profileSnap] = await Promise.all([
      tx.getDoc<QuizEvent>(`quizzes/${quizId}`),
      tx.getDoc<RegistrationRecord>(`registrations/${regId}`),
      tx.getDoc<ParticipantProfile>(`participants/${actor.uid}`),
    ]);

    if (!quizSnap) {
      throw new WorkerHttpError('Quiz event not found.', 404);
    }
    const quiz = quizSnap.data;
    if (!['PUBLISHED', 'READY', 'LIVE'].includes(quiz.status) || !quiz.registrationOpen) {
      throw new WorkerHttpError('Registrations are currently closed for this quiz event.', 400);
    }

    if (existingRegSnap && existingRegSnap.data.status === 'REGISTERED') {
      throw new WorkerHttpError('You are already registered for this examination.', 409);
    }

    const expectedHash = await computePolicyContentHash(quiz.termsAndConditions);
    if (!submittedHash || submittedHash !== expectedHash) {
      throw new WorkerHttpError(
        'Examination integrity notice or Terms & Conditions have changed. Please review the updated disclosure before confirming registration.',
        409
      );
    }

    const currentCount = typeof quiz.registeredCount === 'number' ? quiz.registeredCount : 0;
    if (
      typeof quiz.participantCapacity === 'number' &&
      quiz.participantCapacity > 0 &&
      currentCount >= quiz.participantCapacity
    ) {
      throw new WorkerHttpError(
        'This examination has reached its maximum participant capacity.',
        400
      );
    }

    if (!profileSnap) {
      throw new WorkerHttpError(
        'Please complete your Participant Profile before registering for an examination.',
        400
      );
    }
    const profile = profileSnap.data;

    // Never copy plaintext mobileNumber into registrations; carry encrypted fields or last4 only.
    let regMobileFields: MobilePiiFields = {};
    if (isEncryptedMobilePayload(profile.mobileEncrypted)) {
      regMobileFields = {
        mobileEncrypted: profile.mobileEncrypted,
        ...(profile.mobileLookupHmac ? { mobileLookupHmac: profile.mobileLookupHmac } : {}),
        ...(typeof profile.mobileLookupVersion === 'number'
          ? { mobileLookupVersion: profile.mobileLookupVersion }
          : {}),
        ...(profile.mobileLast4 ? { mobileLast4: profile.mobileLast4 } : {}),
      };
    } else if (typeof profile.mobileNumber === 'string' && profile.mobileNumber.trim()) {
      let normalizedLegacy = '';
      try {
        normalizedLegacy = normalizeMobileToE164(profile.mobileNumber);
      } catch {
        normalizedLegacy = '';
      }
      if (normalizedLegacy && env?.PHONE_ENCRYPTION_KEY_V1 && env?.PHONE_LOOKUP_HMAC_KEY_V1) {
        const encrypted = await buildEncryptedMobileFields(normalizedLegacy, env);
        regMobileFields = {
          mobileEncrypted: encrypted.mobileEncrypted,
          mobileLookupHmac: encrypted.mobileLookupHmac,
          mobileLookupVersion: encrypted.mobileLookupVersion,
          mobileLast4: encrypted.mobileLast4,
        };
      } else if (normalizedLegacy) {
        regMobileFields = {
          mobileLast4: extractMobileLast4(normalizedLegacy),
        };
      }
    } else if (profile.mobileLast4) {
      regMobileFields = { mobileLast4: profile.mobileLast4 };
    }

    const consentRecord: EnrollmentConsentRecord = {
      id: regId,
      quizId,
      userId: actor.uid,
      participantId: profile.participantId,
      policyVersion: CURRENT_INTEGRITY_POLICY_VERSION,
      policyContentHash: expectedHash,
      accepted: true,
      acceptedAt: now,
      declarationText: CONSENT_CHECKBOX_LABEL,
    };

    const record: RegistrationRecord = {
      id: regId,
      quizId,
      userId: actor.uid,
      participantId: profile.participantId,
      fullName: profile.fullName,
      email: profile.email,
      ...regMobileFields,
      college: profile.college,
      batchYear: profile.batchYear,
      state: profile.state,
      ...(profile.studentId ? { studentId: profile.studentId } : {}),
      status: 'REGISTERED',
      registeredAt: now,
      consentId: regId,
      consentPolicyVersion: CURRENT_INTEGRITY_POLICY_VERSION,
      consentPolicyHash: expectedHash,
      consentAcceptedAt: now,
    };

    tx.set(
      `enrollment_consents/${regId}`,
      stripUndefined(consentRecord) as unknown as Record<string, unknown>,
      { exists: false }
    );
    tx.set(
      `registrations/${regId}`,
      stripUndefined({ ...record, uid: actor.uid }) as Record<string, unknown>,
      existingRegSnap ? { updateTime: existingRegSnap.updateTime } : { exists: false }
    );
    tx.patch(
      `quizzes/${quizId}`,
      {
        registeredCount: currentCount + 1,
        updatedAt: now,
      },
      { updateTime: quizSnap.updateTime }
    );
    const participantCounterPatch = buildParticipantCounterPatch(profile, 'registrationCount', 1);
    if (Object.keys(participantCounterPatch).length > 0) {
      tx.patch(
        `participants/${actor.uid}`,
        {
          ...participantCounterPatch,
          updatedAt: now,
        },
        { updateTime: profileSnap.updateTime }
      );
    }

    return { registration: record, consent: consentRecord };
  });

  return { registration, consent };
}

export async function handleControlQuiz(params: {
  store: FirestoreStore;
  actor: AuthenticatedActor;
  quizId: string;
  body: Record<string, unknown>;
  now?: number;
}): Promise<{ quiz: QuizEvent; readiness?: ReadinessResult }> {
  const { store, actor, quizId, body } = params;
  const now = params.now ?? Date.now();
  assertValidDocId(quizId, 'Quiz ID');

  const action = typeof body.action === 'string' ? body.action.trim() : '';
  const quiz = await getQuizOrThrow(store, quizId);
  assertQuizMasterOrAdminAccess(quiz, actor);

  const questions = await combineQuestionsWithKeys(store, quiz.id);

  const toLivePayload = (state: LiveQuizSessionState) =>
    stripUndefined({
      ...state,
      isPaused: state.status === 'PAUSED',
      answersLocked: state.responsesLocked,
      leaderboardVisible: state.displayLeaderboard,
    }) as Record<string, unknown>;

  const getOrInitLiveState = async (q: QuizEvent): Promise<LiveQuizSessionState> => {
    const snap = await store.getDoc<LiveQuizSessionState>(`live_sessions/${q.id}`);
    if (snap) return snap.data;
    return createInitialLiveState(
      q.id,
      q.config.defaultQuestionTimerSeconds,
      q.config.showLiveLeaderboard,
      now
    );
  };

  if (action === 'MARK_READY') {
    const readiness = evaluateExamReadiness(quiz, questions);
    if (!readiness.isLaunchable) {
      throw new WorkerHttpError(
        'Examination cannot be marked Ready until all mandatory readiness checks pass.',
        400,
        { readiness }
      );
    }
    const updated: QuizEvent = { ...quiz, status: 'READY', updatedAt: now };
    await store.batchWrite([
      {
        type: 'patch',
        path: `quizzes/${quiz.id}`,
        data: { status: 'READY', updatedAt: now },
      },
      buildAuditLogOp({
        actorId: actor.uid,
        actorName: actor.user.fullName,
        actorRole: actor.role,
        action: 'QUIZ_STATUS_CHANGED',
        targetType: 'QUIZ',
        targetId: quiz.id,
        summary: `Marked examination "${quiz.title}" as READY`,
        now,
      }),
    ]);
    return { quiz: updated, readiness };
  }

  if (action === 'START') {
    const readiness = evaluateExamReadiness(quiz, questions);
    if (!readiness.isLaunchable) {
      throw new WorkerHttpError(
        'Cannot start examination: mandatory readiness checklist requirements are incomplete.',
        400,
        { readiness }
      );
    }
    const nextConfig: ExaminationConfig = {
      ...quiz.config,
      synchronizedCurrentQuestionIndex: 0,
      synchronizedQuestionStartedAt: quiz.config.mode === 'SYNCHRONIZED' ? now : null,
    };
    const updated: QuizEvent = {
      ...quiz,
      status: 'LIVE',
      startedAt: quiz.startedAt ?? now,
      pausedAt: null,
      config: nextConfig,
      updatedAt: now,
    };
    const ops: TransactionWriteOp[] = [
      {
        type: 'patch',
        path: `quizzes/${quiz.id}`,
        data: stripUndefined({
          status: 'LIVE',
          startedAt: updated.startedAt,
          pausedAt: null,
          config: nextConfig,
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
        summary: `Started examination "${quiz.title}" (${quiz.config.mode} mode)`,
        now,
      }),
    ];
    if (updated.config.mode === 'SYNCHRONIZED') {
      const liveState = await getOrInitLiveState(updated);
      ops.push({
        type: 'set',
        path: `live_sessions/${updated.id}`,
        data: toLivePayload({
          ...liveState,
          status: 'LIVE',
          stage: liveState.currentQuestionId ? liveState.stage : 'WAITING_ROOM',
          updatedAt: now,
        }),
      });
    }
    await store.batchWrite(ops);
    return { quiz: updated, readiness };
  }

  if (action === 'PAUSE') {
    if (quiz.status !== 'LIVE') {
      throw new WorkerHttpError('Only a live examination can be paused.', 400);
    }
    const updated: QuizEvent = { ...quiz, status: 'PAUSED', pausedAt: now, updatedAt: now };
    const ops: TransactionWriteOp[] = [
      {
        type: 'patch',
        path: `quizzes/${quiz.id}`,
        data: { status: 'PAUSED', pausedAt: now, updatedAt: now },
      },
      buildAuditLogOp({
        actorId: actor.uid,
        actorName: actor.user.fullName,
        actorRole: actor.role,
        action: 'EXAM_PAUSED',
        targetType: 'QUIZ',
        targetId: quiz.id,
        summary: `Paused examination "${quiz.title}"`,
        now,
      }),
    ];
    if (updated.config.mode === 'SYNCHRONIZED') {
      const liveState = await getOrInitLiveState(updated);
      ops.push({
        type: 'set',
        path: `live_sessions/${updated.id}`,
        data: toLivePayload({
          ...liveState,
          status: 'PAUSED',
          timerStatus: liveState.timerStatus === 'RUNNING' ? 'PAUSED' : liveState.timerStatus,
          timerPausedRemainingMs:
            liveState.timerStatus === 'RUNNING' && liveState.questionDeadlineAt
              ? Math.max(0, liveState.questionDeadlineAt - now)
              : liveState.timerPausedRemainingMs,
          questionDeadlineAt: null,
          updatedAt: now,
        }),
      });
    }
    await store.batchWrite(ops);
    return { quiz: updated };
  }

  if (action === 'RESUME') {
    if (quiz.status !== 'PAUSED') {
      throw new WorkerHttpError('Only a paused examination can be resumed.', 400);
    }
    const pauseDuration = quiz.pausedAt ? Math.max(0, now - quiz.pausedAt) : 0;
    const sessDocs = await store.queryCollection<QuizSessionRecord>('quiz_sessions', [
      { field: 'quizId', op: 'EQUAL', value: quiz.id },
    ]);
    const ops: TransactionWriteOp[] = sessDocs
      .filter((d) => d.data.status === 'IN_PROGRESS')
      .map((d) => ({
        type: 'patch' as const,
        path: `quiz_sessions/${d.data.id}`,
        data: { deadlineAt: d.data.deadlineAt + pauseDuration },
      }));

    const updated: QuizEvent = { ...quiz, status: 'LIVE', pausedAt: null, updatedAt: now };
    ops.push(
      {
        type: 'patch',
        path: `quizzes/${quiz.id}`,
        data: { status: 'LIVE', pausedAt: null, updatedAt: now },
      },
      buildAuditLogOp({
        actorId: actor.uid,
        actorName: actor.user.fullName,
        actorRole: actor.role,
        action: 'EXAM_RESUMED',
        targetType: 'QUIZ',
        targetId: quiz.id,
        summary: `Resumed examination "${quiz.title}"`,
        now,
      })
    );

    if (updated.config.mode === 'SYNCHRONIZED') {
      const liveState = await getOrInitLiveState(updated);
      const shouldResumeTimer =
        liveState.stage === 'QUESTION_LIVE' &&
        !liveState.responsesLocked &&
        liveState.timerPausedRemainingMs !== null;
      ops.push({
        type: 'set',
        path: `live_sessions/${updated.id}`,
        data: toLivePayload({
          ...liveState,
          status: 'LIVE',
          timerStatus: shouldResumeTimer ? 'RUNNING' : liveState.timerStatus,
          questionDeadlineAt: shouldResumeTimer
            ? now + Math.max(1000, liveState.timerPausedRemainingMs ?? 5000)
            : liveState.questionDeadlineAt,
          timerPausedRemainingMs: shouldResumeTimer ? null : liveState.timerPausedRemainingMs,
          timerTotalPausedMs: liveState.timerTotalPausedMs + pauseDuration,
          updatedAt: now,
        }),
      });
    }
    await store.batchWrite(ops);
    return { quiz: updated };
  }

  if (action === 'SYNC_NEXT_QUESTION') {
    if (quiz.status !== 'LIVE' || quiz.config.mode !== 'SYNCHRONIZED') {
      throw new WorkerHttpError(
        'Synchronized question advance is only available for live synchronized exams.',
        400
      );
    }
    const nextIdx = Math.min(
      Math.max(0, questions.length - 1),
      quiz.config.synchronizedCurrentQuestionIndex + 1
    );
    const nextConfig: ExaminationConfig = {
      ...quiz.config,
      synchronizedCurrentQuestionIndex: nextIdx,
      synchronizedQuestionStartedAt: now,
    };
    await store.patchDoc(
      `quizzes/${quiz.id}`,
      stripUndefined({ config: nextConfig, updatedAt: now }) as Record<string, unknown>
    );
    return { quiz: { ...quiz, config: nextConfig, updatedAt: now } };
  }

  if (action === 'END') {
    const sessDocs = await store.queryCollection<QuizSessionRecord>('quiz_sessions', [
      { field: 'quizId', op: 'EQUAL', value: quiz.id },
    ]);
    const toClose = sessDocs.filter((d) => d.data.status === 'IN_PROGRESS');
    const ops: TransactionWriteOp[] = toClose.map((d) => ({
      type: 'patch' as const,
      path: `quiz_sessions/${d.data.id}`,
      data: {
        status: 'AUTO_SUBMITTED',
        autoSubmitted: true,
        submittedAt: now,
        lastActiveAt: now,
      },
    }));

    const counterPatch = buildQuizSessionCounterPatch(quiz, -toClose.length, toClose.length);
    const updated: QuizEvent = {
      ...quiz,
      ...counterPatch,
      status: 'COMPLETED',
      endedAt: now,
      pausedAt: null,
      updatedAt: now,
    };

    ops.push(
      {
        type: 'patch',
        path: `quizzes/${quiz.id}`,
        data: {
          ...counterPatch,
          status: 'COMPLETED',
          endedAt: now,
          pausedAt: null,
          updatedAt: now,
        },
      },
      buildAuditLogOp({
        actorId: actor.uid,
        actorName: actor.user.fullName,
        actorRole: actor.role,
        action: 'EXAM_ENDED',
        targetType: 'QUIZ',
        targetId: quiz.id,
        summary: `Ended examination "${quiz.title}" and auto-submitted open sessions`,
        now,
      })
    );

    if (updated.config.mode === 'SYNCHRONIZED') {
      const liveState = await getOrInitLiveState(updated);
      ops.push({
        type: 'set',
        path: `live_sessions/${updated.id}`,
        data: toLivePayload({
          ...liveState,
          status: 'ENDED',
          stage: 'SESSION_ENDED',
          timerStatus: 'LOCKED',
          responsesLocked: true,
          questionDeadlineAt: null,
          timerPausedRemainingMs: null,
          updatedAt: now,
        }),
      });
    }

    await store.batchWrite(ops);
    await deleteAppealsForQuiz({
      store,
      quizId: quiz.id,
      actor,
      quizTitle: quiz.title,
      now,
    });
    return { quiz: updated };
  }

  throw new WorkerHttpError('Unsupported examination control action.', 400);
}

export async function handlePrepareQuizResults(params: {
  store: FirestoreStore;
  actor: AuthenticatedActor;
  quizId: string;
  now?: number;
}): Promise<{ report: QuizReportRecord; quiz: QuizEvent }> {
  const { store, actor, quizId } = params;
  const now = params.now ?? Date.now();
  assertValidDocId(quizId, 'Quiz ID');

  const quiz = await getQuizOrThrow(store, quizId);
  assertQuizMasterOrAdminAccess(quiz, actor);

  const [
    questions,
    answerKeys,
    regDocs,
    sessDocs,
    rawRespDocs,
    liveRespDocs,
    intDocs,
  ] = await Promise.all([
    listQuestionsPublic(store, quiz.id),
    listAnswerKeys(store, quiz.id),
    store.queryCollection<RegistrationRecord>('registrations', [
      { field: 'quizId', op: 'EQUAL', value: quiz.id },
    ]),
    store.queryCollection<QuizSessionRecord>('quiz_sessions', [
      { field: 'quizId', op: 'EQUAL', value: quiz.id },
    ]),
    store.queryCollection<QuestionResponseRecord>('responses', [
      { field: 'quizId', op: 'EQUAL', value: quiz.id },
    ]),
    store.queryCollection<LiveResponseRecord>('live_responses', [
      { field: 'quizId', op: 'EQUAL', value: quiz.id },
    ]),
    store.queryCollection<IntegrityEventRecord>('integrity_events', [
      { field: 'quizId', op: 'EQUAL', value: quiz.id },
    ]),
  ]);

  const registrations = regDocs.map((d) => d.data);
  const rawSessions = sessDocs.map((d) => d.data);
  const rawResponses = rawRespDocs.map((d) => d.data);
  const liveResponses = liveRespDocs.map((d) => d.data);
  const integrityEvents = intDocs.map((d) => d.data);

  const activeRegistrations = registrations.filter((r) => r.status === 'REGISTERED');
  const totalRegistered = activeRegistrations.length;
  const regByUserId = new Map(activeRegistrations.map((r) => [r.userId, r]));

  const sessions = [...rawSessions];
  const sessionByUserId = new Map(sessions.map((s) => [s.userId, s]));
  const sessionOps: TransactionWriteOp[] = [];

  for (const lr of liveResponses) {
    if (!sessionByUserId.has(lr.userId)) {
      const reg = regByUserId.get(lr.userId);
      const synthetic: QuizSessionRecord = {
        id: lr.sessionId || `live_${quiz.id}_${lr.userId}`,
        quizId: quiz.id,
        userId: lr.userId,
        participantId: reg?.participantId ?? lr.participantId,
        participantName: reg?.fullName ?? lr.participantName,
        college: reg?.college ?? lr.college,
        batchYear: reg?.batchYear ?? lr.batchYear,
        questionOrder: questions.map((q) => q.id),
        optionMaps: {},
        startedAt: lr.releasedAt ?? now,
        deadlineAt: quiz.endedAt ?? now,
        lastActiveAt: lr.submittedAt ?? now,
        currentQuestionIndex: Math.max(0, questions.length - 1),
        questionOpenedAt: {},
        submittedAt: quiz.endedAt ?? lr.submittedAt ?? now,
        autoSubmitted: true,
        status: 'AUTO_SUBMITTED',
        deviceInfo: {
          viewportWidth: 0,
          viewportHeight: 0,
          isTabletSuspected: false,
          fullscreenSupported: false,
        },
      };
      sessions.push(synthetic);
      sessionByUserId.set(lr.userId, synthetic);
      sessionOps.push({
        type: 'set',
        path: `quiz_sessions/${synthetic.id}`,
        data: stripUndefined(synthetic) as unknown as Record<string, unknown>,
      });
    }
  }

  if (quiz.status === 'COMPLETED' || quiz.endedAt !== null) {
    for (let i = 0; i < sessions.length; i += 1) {
      if (sessions[i].status === 'IN_PROGRESS') {
        const closed: QuizSessionRecord = {
          ...sessions[i],
          status: 'AUTO_SUBMITTED',
          autoSubmitted: true,
          submittedAt: quiz.endedAt ?? now,
          lastActiveAt: now,
        };
        sessions[i] = closed;
        sessionOps.push({
          type: 'patch',
          path: `quiz_sessions/${closed.id}`,
          data: {
            status: 'AUTO_SUBMITTED',
            autoSubmitted: true,
            submittedAt: closed.submittedAt,
            lastActiveAt: now,
          },
        });
      }
    }
  }

  const responseBySessionAndQ = new Map<string, QuestionResponseRecord>();
  for (const r of rawResponses) {
    const key = `${r.sessionId}_${r.questionId}`;
    const existing = responseBySessionAndQ.get(key);
    if (!existing || r.updatedAt >= existing.updatedAt) {
      responseBySessionAndQ.set(key, r);
    }
  }

  const liveResponseByUserAndQ = new Map<string, LiveResponseRecord>();
  for (const lr of liveResponses) {
    const key = `${lr.userId}_${lr.questionId}`;
    if (!liveResponseByUserAndQ.has(key)) {
      liveResponseByUserAndQ.set(key, lr);
    }
    const sess = sessionByUserId.get(lr.userId);
    const sessId = sess?.id ?? lr.sessionId;
    const respKey = `${sessId}_${lr.questionId}`;
    if (!responseBySessionAndQ.has(respKey)) {
      responseBySessionAndQ.set(respKey, {
        id: respKey,
        quizId: quiz.id,
        sessionId: sessId,
        userId: lr.userId,
        participantId: lr.participantId,
        questionId: lr.questionId,
        selectedOriginalOptionIndex: lr.selectedOptionIndex,
        deliveredAt: lr.releasedAt,
        answeredAt: lr.submittedAt,
        responseTimeMs: lr.responseTimeMs,
        isCorrect: lr.isCorrect,
        awardedMarks: lr.awardedMarks,
        ...(lr.idempotencyKey ? { idempotencyKey: lr.idempotencyKey } : {}),
        updatedAt: lr.submittedAt,
      });
    }
  }
  const mergedResponses = Array.from(responseBySessionAndQ.values());

  const eventsBySession = new Map<string, IntegrityEventRecord[]>();
  for (const ev of integrityEvents) {
    const arr = eventsBySession.get(ev.sessionId) ?? [];
    arr.push(ev);
    eventsBySession.set(ev.sessionId, arr);
  }

  const integritySummaries = sessions.map((session) =>
    evaluateIntegritySummary({
      sessionId: session.id,
      quizId: quiz.id,
      quizTitle: quiz.title,
      participantId: session.participantId,
      participantName: session.participantName,
      college: session.college,
      events: eventsBySession.get(session.id) ?? [],
      policy: quiz.config.integrityPolicy,
      session,
    })
  );

  const userIdsWithResponses = new Set(mergedResponses.map((r) => r.userId));
  const sessionsToEvaluate = sessions.filter(
    (s) => s.status !== 'IN_PROGRESS' || userIdsWithResponses.has(s.userId)
  );

  const riskBySessionId = new Map(integritySummaries.map((s) => [s.sessionId, s.riskLevel]));
  const evaluations = [];
  const gradedResponsesToSave: QuestionResponseRecord[] = [];
  const questionMarksById = new Map(
    questions.map((q) => [
      q.id,
      q.marks > 0 ? q.marks : quiz.config.scoring.defaultCorrectMarks,
    ])
  );

  for (const session of sessionsToEvaluate) {
    const sessionResponses = mergedResponses.filter((r) => r.sessionId === session.id);
    const ev = evaluateSessionScore({
      session,
      questions,
      answerKeys,
      responses: sessionResponses,
      scoring: quiz.config.scoring,
      defaultQuestionTimerSeconds: quiz.config.defaultQuestionTimerSeconds,
    });

    if (
      quiz.config.mode === 'SYNCHRONIZED' &&
      quiz.config.scoring.timeBonusEnabled &&
      liveResponses.length > 0
    ) {
      let adjustedRawTotal = 0;
      for (const gr of ev.gradedResponses) {
        const lr = liveResponseByUserAndQ.get(`${session.userId}_${gr.questionId}`);
        const qMax =
          questionMarksById.get(gr.questionId) ?? quiz.config.scoring.defaultCorrectMarks;
        if (lr && gr.isCorrect && lr.isCorrect && lr.maxMarks === qMax) {
          gr.awardedMarks = lr.awardedMarks;
        }
        adjustedRawTotal += gr.awardedMarks;
      }
      let clamped = Math.round(adjustedRawTotal * 100) / 100;
      if (
        quiz.config.scoring.minScoreLimit !== null &&
        quiz.config.scoring.minScoreLimit !== undefined
      ) {
        clamped = Math.max(quiz.config.scoring.minScoreLimit, clamped);
      }
      if (
        quiz.config.scoring.maxScoreLimit !== null &&
        quiz.config.scoring.maxScoreLimit !== undefined
      ) {
        clamped = Math.min(quiz.config.scoring.maxScoreLimit, clamped);
      }
      ev.totalScore = Math.round(clamped * 100) / 100;
    }

    gradedResponsesToSave.push(...ev.gradedResponses);
    evaluations.push({
      ...ev,
      integrityRiskLevel: riskBySessionId.get(session.id) ?? 'NORMAL',
    });
  }

  const leaderboard = buildRankedLeaderboard(evaluations, quiz.config.tieBreakers);
  const scores = leaderboard.map((e) => e.totalScore);
  const avg =
    scores.length > 0
      ? Math.round((scores.reduce((sum, s) => sum + s, 0) / scores.length) * 100) / 100
      : 0;

  const report: QuizReportRecord = {
    id: quiz.id,
    quizId: quiz.id,
    quizTitle: quiz.title,
    preparedBy: actor.uid,
    preparedByName: actor.user.fullName,
    preparedAt: now,
    totalRegistered,
    totalStarted: sessions.length,
    totalSubmitted: sessionsToEvaluate.length,
    averageScore: avg,
    highestScore: scores.length > 0 ? Math.max(...scores) : 0,
    lowestScore: scores.length > 0 ? Math.min(...scores) : 0,
    flaggedSessionsCount: integritySummaries.filter((s) => s.flaggedForHumanReview).length,
    ...(quiz.retainedViolators && quiz.retainedViolators.length > 0
      ? { retainedViolators: quiz.retainedViolators }
      : {}),
    leaderboard,
    approvalStatus: 'AWAITING_APPROVAL',
  };

  const reconciledCounters = computeReconciledQuizCounters(registrations, sessions);
  const updatedQuiz: QuizEvent = {
    ...quiz,
    ...reconciledCounters,
    resultApprovalStatus: 'AWAITING_APPROVAL',
    updatedAt: now,
  };
  delete updatedQuiz.resultRejectionReason;

  const responseOps: TransactionWriteOp[] = gradedResponsesToSave.map((r) => ({
    type: 'set',
    path: `responses/${r.id}`,
    data: stripUndefined(r) as unknown as Record<string, unknown>,
  }));

  await saveQuizReportAndResults(
    store,
    report,
    updatedQuiz,
    [
      ...sessionOps,
      ...responseOps,
      buildAuditLogOp({
        actorId: actor.uid,
        actorName: actor.user.fullName,
        actorRole: actor.role,
        action: 'RESULTS_PREPARED',
        targetType: 'REPORT',
        targetId: quiz.id,
        summary: `Prepared scored results for "${quiz.title}" (${sessionsToEvaluate.length} participants ranked) for Administrator approval`,
        now,
      }),
    ],
    now
  );

  return { report, quiz: updatedQuiz };
}

export async function handleDecideQuizReport(params: {
  store: FirestoreStore;
  actor: AuthenticatedActor;
  quizId: string;
  body: Record<string, unknown>;
  now?: number;
}): Promise<{ report: QuizReportRecord; quiz: QuizEvent }> {
  const { store, actor, quizId, body } = params;
  const now = params.now ?? Date.now();
  assertGlobalAdmin(actor);
  assertValidDocId(quizId, 'Quiz ID');

  const decision = body.decision;
  if (decision !== 'APPROVE' && decision !== 'REJECT') {
    throw new WorkerHttpError('Decision must be APPROVE or REJECT.', 400);
  }
  const notes = typeof body.notes === 'string' ? body.notes.trim().slice(0, 1000) : '';

  const [quiz, reportSnap] = await Promise.all([
    getQuizOrThrow(store, quizId),
    store.getDoc<QuizReportRecord>(`quiz_reports/${quizId}`),
  ]);

  if (!reportSnap) {
    throw new WorkerHttpError('Prepared examination report not found.', 404);
  }
  const report = reportSnap.data;
  const nextApprovalStatus = decision === 'APPROVE' ? 'APPROVED_PUBLISHED' : 'REJECTED';

  const updatedReport: QuizReportRecord = {
    ...report,
    approvalStatus: nextApprovalStatus,
    reviewedBy: actor.uid,
    reviewedByName: actor.user.fullName,
    reviewedAt: now,
    ...(notes ? { reviewNotes: notes } : {}),
  };

  const updatedQuiz: QuizEvent = {
    ...quiz,
    resultApprovalStatus: nextApprovalStatus,
    ...(decision === 'REJECT' && notes ? { resultRejectionReason: notes } : {}),
    updatedAt: now,
  };
  if (decision === 'APPROVE') delete updatedQuiz.resultRejectionReason;

  await saveQuizReportAndResults(
    store,
    updatedReport,
    updatedQuiz,
    [
      buildAuditLogOp({
        actorId: actor.uid,
        actorName: actor.user.fullName,
        actorRole: actor.role,
        action: decision === 'APPROVE' ? 'RESULTS_APPROVED_PUBLISHED' : 'RESULTS_REJECTED',
        targetType: 'REPORT',
        targetId: quiz.id,
        summary:
          decision === 'APPROVE'
            ? `Approved and published final results for "${quiz.title}"`
            : `Rejected prepared results for "${quiz.title}"${notes ? `: ${notes}` : ''}`,
        now,
      }),
    ],
    now
  );

  return { report: updatedReport, quiz: updatedQuiz };
}

export async function handleGetParticipantResults(params: {
  store: FirestoreStore;
  actor: AuthenticatedActor;
  quizId: string;
}): Promise<{
  quizTitle: string;
  publishedAt: number;
  totalParticipants: number;
  percentile: number | null;
  myResult: QuizReportRecord['leaderboard'][number] | null;
  leaderboard: Array<{
    rank: number;
    participantId: string;
    participantName: string;
    college: string;
    totalScore: number;
    maxPossibleScore: number;
  }>;
  answerReview: Array<{
    questionId: string;
    stem: string;
    options: string[];
    selectedOptionIndex: number | null;
    correctOptionIndex: number;
    explanation: string;
    awardedMarks: number;
    maxMarks: number;
  }> | null;
}> {
  const { store, actor, quizId } = params;
  assertValidDocId(quizId, 'Quiz ID');

  const [quiz, reportSnap, sessionDocs] = await Promise.all([
    getQuizOrThrow(store, quizId),
    store.getDoc<QuizReportRecord>(`quiz_reports/${quizId}`),
    store.queryCollection<QuizSessionRecord>('quiz_sessions', [
      { field: 'quizId', op: 'EQUAL', value: quizId },
      { field: 'userId', op: 'EQUAL', value: actor.uid },
    ]),
  ]);

  const report = reportSnap?.data ?? null;
  if (
    quiz.resultApprovalStatus !== 'APPROVED_PUBLISHED' ||
    !report ||
    report.approvalStatus !== 'APPROVED_PUBLISHED'
  ) {
    throw new WorkerHttpError(
      'Results have not been approved and published by the Administrator yet.',
      403
    );
  }

  const session = sessionDocs[0]?.data ?? null;
  const myEntry = session
    ? report.leaderboard.find((e) => e.sessionId === session.id) ?? null
    : null;

  let answerReview: Array<{
    questionId: string;
    stem: string;
    options: string[];
    selectedOptionIndex: number | null;
    correctOptionIndex: number;
    explanation: string;
    awardedMarks: number;
    maxMarks: number;
  }> | null = null;

  if (
    session &&
    (quiz.config.answerDisclosurePolicy === 'AFTER_RESULT_APPROVAL' ||
      quiz.config.answerDisclosurePolicy === 'IMMEDIATE_AFTER_SUBMISSION')
  ) {
    const [questionsWithKeys, respDocs, liveRespDocs] = await Promise.all([
      combineQuestionsWithKeys(store, quiz.id),
      store.queryCollection<QuestionResponseRecord>('responses', [
        { field: 'sessionId', op: 'EQUAL', value: session.id },
      ]),
      store.queryCollection<LiveResponseRecord>('live_responses', [
        { field: 'quizId', op: 'EQUAL', value: quiz.id },
        { field: 'userId', op: 'EQUAL', value: actor.uid },
      ]),
    ]);

    const respByQ = new Map<string, { selectedOptionIndex: number | null; awardedMarks: number }>();
    for (const d of respDocs) {
      const r = d.data;
      respByQ.set(r.questionId, {
        selectedOptionIndex: r.selectedOriginalOptionIndex,
        awardedMarks: r.awardedMarks ?? 0,
      });
    }
    for (const d of liveRespDocs) {
      const lr = d.data;
      if (!respByQ.has(lr.questionId)) {
        respByQ.set(lr.questionId, {
          selectedOptionIndex: lr.selectedOptionIndex,
          awardedMarks: lr.awardedMarks ?? 0,
        });
      }
    }

    answerReview = questionsWithKeys.map((q) => {
      const r = respByQ.get(q.id);
      return {
        questionId: q.id,
        stem: q.stem,
        options: q.options,
        selectedOptionIndex: r?.selectedOptionIndex ?? null,
        correctOptionIndex: q.correctOptionIndex,
        explanation: q.explanation,
        awardedMarks: r?.awardedMarks ?? 0,
        maxMarks: q.marks,
      };
    });
  }

  const totalParticipants = report.leaderboard.length;
  const percentile =
    quiz.config.showScoreAfterApproval && myEntry && totalParticipants > 0
      ? computePercentileRanking(
          myEntry.rank,
          totalParticipants,
          report.leaderboard.map((e) => e.rank)
        )
      : null;

  return {
    quizTitle: quiz.title,
    publishedAt: report.reviewedAt ?? report.preparedAt,
    totalParticipants,
    percentile,
    myResult: quiz.config.showScoreAfterApproval ? myEntry : null,
    leaderboard: quiz.config.leaderboardEnabled
      ? report.leaderboard.slice(0, 3).map((row) => ({
          rank: row.rank,
          participantId: row.participantId,
          participantName: row.participantName,
          college: row.college,
          totalScore: row.totalScore,
          maxPossibleScore: row.maxPossibleScore,
        }))
      : [],
    answerReview,
  };
}
