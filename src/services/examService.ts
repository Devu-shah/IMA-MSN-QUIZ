// ============================================================================
// INDIVIDUAL EXAMINATION ENGINE SERVICE (CLOUDFLARE WORKER BACKED)
// Sensitive mutations (session start, confidential option permutation,
// server-deadline answer submission, and final submission) execute on the
// trusted Cloudflare Worker. Real-time quiz status continues via onSnapshot.
// ============================================================================

import { doc, getDoc } from 'firebase/firestore';
import type {
  ExaminationConfig,
  PublicUser,
  QuizEvent,
  QuizSessionRecord,
  QuizStatus,
} from '../../shared/types';
import { ApiError } from '../lib/api';
import { getOrCreateTabInstanceId } from '../lib/sessionLock';
import { workerPost } from '../lib/workerClient';
import { getDbOrThrow } from './firestoreCore';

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
  sessionConflictDetected?: boolean;
  sessionConflictNotice?: string;
}

export async function startOrResumeExamSession(
  quizId: string,
  _user: PublicUser,
  deviceInfo: {
    viewportWidth: number;
    viewportHeight: number;
    isTabletSuspected: boolean;
    fullscreenSupported: boolean;
  }
): Promise<ExamStartPayload> {
  return workerPost<ExamStartPayload>(
    `/api/exam/${encodeURIComponent(quizId)}/start`,
    { deviceInfo, tabInstanceId: getOrCreateTabInstanceId() }
  );
}

export async function openExamQuestion(
  session: QuizSessionRecord,
  questionId: string
): Promise<QuizSessionRecord> {
  const qIndex = session.questionOrder.indexOf(questionId);
  if (qIndex === -1) return session;

  try {
    const res = await workerPost<{ session: QuizSessionRecord }>(
      `/api/exam/${encodeURIComponent(session.quizId)}/open-question`,
      { questionId, tabInstanceId: getOrCreateTabInstanceId() }
    );
    return res.session;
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
  const { quiz, session, questionId, selectedDisplayOptionIndex, idempotencyKey } = params;

  if (quiz.status !== 'LIVE') {
    throw new ApiError(`Examination is currently ${quiz.status.toLowerCase()}.`, 400);
  }
  if (session.status !== 'IN_PROGRESS') {
    throw new ApiError('Examination has already been submitted.', 409);
  }

  return workerPost<{ saved: boolean; questionId: string; selectedDisplayOptionIndex: number }>(
    `/api/exam/${encodeURIComponent(quiz.id)}/answer`,
    {
      questionId,
      selectedDisplayOptionIndex,
      ...(idempotencyKey ? { idempotencyKey } : {}),
    }
  );
}

export async function submitExamSession(params: {
  sessionId: string;
  quizId?: string;
  autoSubmitted?: boolean;
}): Promise<{
  alreadySubmitted: boolean;
  session: QuizSessionRecord;
  answeredCount: number;
  totalQuestions: number;
}> {
  let quizId = params.quizId?.trim() ?? '';
  if (!quizId) {
    const db = getDbOrThrow();
    const snap = await getDoc(doc(db, 'quiz_sessions', params.sessionId));
    if (!snap.exists()) {
      throw new ApiError('Examination session not found.', 404);
    }
    quizId = (snap.data() as QuizSessionRecord).quizId;
  }

  return workerPost<{
    alreadySubmitted: boolean;
    session: QuizSessionRecord;
    answeredCount: number;
    totalQuestions: number;
  }>(`/api/exam/${encodeURIComponent(quizId)}/submit`, {
    sessionId: params.sessionId,
    autoSubmitted: Boolean(params.autoSubmitted),
  });
}
