// ============================================================================
// INDIVIDUAL EXAMINATION ENGINE SERVICE (FIREBASE SPARK CLIENT SDK)
// Replaces /api/exam/:quizId/* routes with direct Firestore reads/writes +
// real-time onSnapshot quiz status observation in ExamRoom.
//
// Security & Trust Design:
// - Option & question randomization is stored on quiz_sessions/{quizId}_{userId}
// - Responses store selectedOriginalOptionIndex ONLY (participants never write
//   isCorrect or awardedMarks — enforced by firestore.rules!)
// - Firestore Security Rules enforce request.time.toMillis() <= session.deadlineAt
// ============================================================================

import {
  collection,
  doc,
  getDoc,
  getDocs,
  query,
  setDoc,
  updateDoc,
  where,
} from 'firebase/firestore';
import { evaluateIntegritySummary } from '../../shared/integrity';
import type {
  ExaminationConfig,
  PublicUser,
  QuestionPublic,
  QuestionResponseRecord,
  QuizEvent,
  QuizSessionRecord,
  QuizStatus,
  RegistrationRecord,
} from '../../shared/types';
import { ApiError } from '../lib/api';
import { handleFirestoreError, OperationType } from '../lib/firebase';
import { getDbOrThrow, getQuizByIdOrThrow, seededShuffle, stripUndefined } from './firestoreCore';
import { listIntegrityEventsBySession } from './integrityService';
import { listQuestionsByQuiz } from './quizCatalogService';

export interface ExamStartPayload {
  serverNow: number;
  quiz: {
    id: string;
    title: string;
    status: QuizStatus;
    instructions: string;
    config: ExaminationConfig;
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
}

function buildParticipantQuestions(questions: QuestionPublic[], session: QuizSessionRecord) {
  const qById = new Map(questions.map((q) => [q.id, q]));
  return session.questionOrder
    .map((qid) => qById.get(qid))
    .filter((q): q is QuestionPublic => Boolean(q))
    .map((q) => {
      const permutation = session.optionMaps[q.id] ?? q.options.map((_, i) => i);
      const displayOptions = permutation.map((origIdx) => q.options[origIdx]);
      return {
        id: q.id,
        stem: q.stem,
        options: displayOptions,
        imageUrl: q.imageUrl,
        marks: q.marks,
        timerSeconds: q.timerSeconds,
        category: q.category,
      };
    });
}

export async function startOrResumeExamSession(
  quizId: string,
  user: PublicUser,
  deviceInfo: {
    viewportWidth: number;
    viewportHeight: number;
    isTabletSuspected: boolean;
    fullscreenSupported: boolean;
  }
): Promise<ExamStartPayload> {
  const db = getDbOrThrow();
  const sessionId = `${quizId}_${user.id}`;

  try {
    const [quiz, regSnap, questions, sessionSnap] = await Promise.all([
      getQuizByIdOrThrow(quizId),
      getDoc(doc(db, 'registrations', `${quizId}_${user.id}`)),
      listQuestionsByQuiz(quizId),
      getDoc(doc(db, 'quiz_sessions', sessionId)),
    ]);

    if (quiz.status !== 'LIVE' && quiz.status !== 'PAUSED') {
      throw new ApiError(
        `This examination is not currently live (status: ${quiz.status}).`,
        400
      );
    }

    const reg = regSnap.exists() ? (regSnap.data() as RegistrationRecord) : null;
    if (!reg || reg.status !== 'REGISTERED') {
      throw new ApiError('You must register for this event before entering the examination.', 403);
    }

    if (questions.length === 0) {
      throw new ApiError('This examination has no configured questions.', 400);
    }

    const now = Date.now();
    let session = sessionSnap.exists() ? (sessionSnap.data() as QuizSessionRecord) : null;

    if (session && session.status !== 'IN_PROGRESS') {
      throw new ApiError(
        'Your examination has already been submitted. Duplicate attempts are not permitted.',
        409,
        { session }
      );
    }

    if (!session) {
      const baseIds = questions.map((q) => q.id);
      const questionOrder =
        quiz.config.mode === 'INDIVIDUAL' && quiz.config.randomizeQuestions
          ? seededShuffle(baseIds, `${quiz.id}_${user.id}_questions`)
          : baseIds;

      const optionMaps: Record<string, number[]> = {};
      for (const q of questions) {
        const indices = q.options.map((_, i) => i);
        optionMaps[q.id] = quiz.config.randomizeOptions
          ? seededShuffle(indices, `${quiz.id}_${user.id}_${q.id}`)
          : indices;
      }

      const firstQId = questionOrder[0];
      session = {
        id: sessionId,
        quizId: quiz.id,
        userId: user.id,
        participantId: reg.participantId,
        participantName: reg.fullName,
        college: reg.college,
        batchYear: reg.batchYear,
        questionOrder,
        optionMaps,
        startedAt: now,
        deadlineAt: now + quiz.config.totalDurationSeconds * 1000,
        lastActiveAt: now,
        currentQuestionIndex: 0,
        questionOpenedAt: firstQId ? { [firstQId]: now } : {},
        submittedAt: null,
        autoSubmitted: false,
        status: 'IN_PROGRESS',
        deviceInfo,
      };
      await setDoc(doc(db, 'quiz_sessions', sessionId), stripUndefined(session));
    } else {
      session = { ...session, lastActiveAt: now };
      await updateDoc(doc(db, 'quiz_sessions', session.id), { lastActiveAt: now });
    }

    if (now >= session.deadlineAt && quiz.config.autoSubmitOnDeadline) {
      session = {
        ...session,
        status: 'AUTO_SUBMITTED',
        autoSubmitted: true,
        submittedAt: session.deadlineAt,
        lastActiveAt: now,
      };
      await updateDoc(doc(db, 'quiz_sessions', session.id), {
        status: 'AUTO_SUBMITTED',
        autoSubmitted: true,
        submittedAt: session.deadlineAt,
        lastActiveAt: now,
      });
      throw new ApiError(
        'Examination time has expired and your responses have been auto-submitted.',
        409,
        { session }
      );
    }

    const [respSnap, events] = await Promise.all([
      getDocs(query(collection(db, 'responses'), where('sessionId', '==', session.id))),
      listIntegrityEventsBySession(session.id).catch(() => []),
    ]);

    const savedDisplaySelections: Record<string, number> = {};
    for (const d of respSnap.docs) {
      const r = d.data() as QuestionResponseRecord;
      if (r.selectedOriginalOptionIndex === null) continue;
      const perm = session.optionMaps[r.questionId];
      const displayIdx = perm
        ? perm.indexOf(r.selectedOriginalOptionIndex)
        : r.selectedOriginalOptionIndex;
      if (displayIdx >= 0) {
        savedDisplaySelections[r.questionId] = displayIdx;
      }
    }

    const integritySummary = evaluateIntegritySummary({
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
        status: quiz.status,
        instructions: quiz.instructions,
        config: quiz.config,
      },
      session,
      questions: buildParticipantQuestions(questions, session),
      savedDisplaySelections,
      integrityRiskLevel: integritySummary.riskLevel,
    };
  } catch (err) {
    if (err instanceof ApiError) throw err;
    handleFirestoreError(err, OperationType.WRITE, `quiz_sessions/${sessionId}`);
  }
}

export async function openExamQuestion(
  session: QuizSessionRecord,
  questionId: string
): Promise<QuizSessionRecord> {
  const db = getDbOrThrow();
  const qIndex = session.questionOrder.indexOf(questionId);
  if (qIndex === -1) return session;

  const now = Date.now();
  const openedAt = { ...session.questionOpenedAt };
  if (!openedAt[questionId]) {
    openedAt[questionId] = now;
  }

  try {
    await updateDoc(doc(db, 'quiz_sessions', session.id), {
      currentQuestionIndex: qIndex,
      questionOpenedAt: openedAt,
      lastActiveAt: now,
    });
    return {
      ...session,
      currentQuestionIndex: qIndex,
      questionOpenedAt: openedAt,
      lastActiveAt: now,
    };
  } catch {
    return session;
  }
}

export async function submitExamAnswer(params: {
  quiz: QuizEvent;
  session: QuizSessionRecord;
  questionId: string;
  selectedDisplayOptionIndex: number;
  idempotencyKey?: string;
}): Promise<{ saved: boolean; questionId: string; selectedDisplayOptionIndex: number }> {
  const db = getDbOrThrow();
  const { quiz, session, questionId, selectedDisplayOptionIndex, idempotencyKey } = params;

  if (quiz.status !== 'LIVE') {
    throw new ApiError(`Examination is currently ${quiz.status.toLowerCase()}.`, 400);
  }
  if (session.status !== 'IN_PROGRESS') {
    throw new ApiError('Examination has already been submitted.', 409);
  }

  const now = Date.now();
  if (now > session.deadlineAt + 2000) {
    await updateDoc(doc(db, 'quiz_sessions', session.id), {
      status: 'AUTO_SUBMITTED',
      autoSubmitted: true,
      submittedAt: session.deadlineAt,
      lastActiveAt: now,
    }).catch(() => {});
    throw new ApiError('Examination deadline passed. Session auto-submitted.', 409);
  }

  const permutation = session.optionMaps[questionId] ?? [0, 1, 2, 3];
  if (
    !Number.isInteger(selectedDisplayOptionIndex) ||
    selectedDisplayOptionIndex < 0 ||
    selectedDisplayOptionIndex >= permutation.length
  ) {
    throw new ApiError('Invalid option selection.', 400);
  }

  const selectedOriginalOptionIndex = permutation[selectedDisplayOptionIndex];
  const deliveredAt =
    quiz.config.mode === 'SYNCHRONIZED' && quiz.config.synchronizedQuestionStartedAt
      ? quiz.config.synchronizedQuestionStartedAt
      : session.questionOpenedAt[questionId] ?? session.startedAt;

  const responseTimeMs = Math.max(0, now - deliveredAt);
  const recordId = `${session.id}_${questionId}`;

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

  try {
    await setDoc(doc(db, 'responses', recordId), stripUndefined(record));
    await updateDoc(doc(db, 'quiz_sessions', session.id), {
      lastActiveAt: now,
      questionOpenedAt: {
        ...session.questionOpenedAt,
        [questionId]: deliveredAt,
      },
    }).catch(() => {});

    return {
      saved: true,
      questionId,
      selectedDisplayOptionIndex,
    };
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `responses/${recordId}`);
  }
}

export async function submitExamSession(params: {
  sessionId: string;
  autoSubmitted?: boolean;
}): Promise<{
  alreadySubmitted: boolean;
  session: QuizSessionRecord;
  answeredCount: number;
  totalQuestions: number;
}> {
  const db = getDbOrThrow();
  try {
    const snap = await getDoc(doc(db, 'quiz_sessions', params.sessionId));
    if (!snap.exists()) {
      throw new ApiError('Examination session not found.', 404);
    }
    const session = snap.data() as QuizSessionRecord;

    if (session.status !== 'IN_PROGRESS') {
      const respSnap = await getDocs(
        query(collection(db, 'responses'), where('sessionId', '==', session.id))
      );
      return {
        alreadySubmitted: true,
        session,
        answeredCount: respSnap.size,
        totalQuestions: session.questionOrder.length,
      };
    }

    const now = Date.now();
    const autoSubmitted = Boolean(params.autoSubmitted) || now >= session.deadlineAt;
    const nextStatus = autoSubmitted ? 'AUTO_SUBMITTED' : 'SUBMITTED';

    await updateDoc(doc(db, 'quiz_sessions', session.id), {
      status: nextStatus,
      autoSubmitted,
      submittedAt: now,
      lastActiveAt: now,
    });

    const submittedSession: QuizSessionRecord = {
      ...session,
      status: nextStatus,
      autoSubmitted,
      submittedAt: now,
      lastActiveAt: now,
    };

    const respSnap = await getDocs(
      query(collection(db, 'responses'), where('sessionId', '==', session.id))
    );

    return {
      alreadySubmitted: false,
      session: submittedSession,
      answeredCount: respSnap.size,
      totalQuestions: session.questionOrder.length,
    };
  } catch (err) {
    if (err instanceof ApiError) throw err;
    handleFirestoreError(err, OperationType.UPDATE, `quiz_sessions/${params.sessionId}`);
  }
}
