// ============================================================================
// HOST-CONTROLLED LIVE QUIZ ENGINE SERVICE (CLOUDFLARE WORKER BACKED)
// Authoritative state transitions, timer controls, answer grading,
// leaderboard calculation, and answer reveal execute on the Cloudflare Worker.
// Cloud Firestore onSnapshot() remains the real-time broadcast layer.
// ============================================================================

import type {
  LiveParticipantSnapshot,
  LiveQuizSessionState,
  LiveResponseRecord,
  PublicUser,
  QuizEvent,
} from '../../shared/types';
import { ApiError } from '../lib/api';
import { getOrCreateTabInstanceId } from '../lib/sessionLock';
import { workerPost } from '../lib/workerClient';

export type SparkLiveResponse = LiveResponseRecord & { isGraded?: boolean };

export async function getOrInitLiveStateForHost(quiz: QuizEvent): Promise<LiveQuizSessionState> {
  const res = await workerPost<{ liveState: LiveQuizSessionState }>(
    `/api/live/${encodeURIComponent(quiz.id)}/host-action`,
    { action: 'INIT_LIVE_SESSION' }
  );
  return res.liveState;
}

export async function performLiveHostAction(params: {
  quizId: string;
  action: string;
  body?: Record<string, unknown>;
  actor: PublicUser;
}): Promise<LiveQuizSessionState> {
  const { quizId, action, body = {} } = params;
  const res = await workerPost<{ liveState: LiveQuizSessionState }>(
    `/api/live/${encodeURIComponent(quizId)}/host-action`,
    { action, ...body }
  );
  return res.liveState;
}

export async function joinLiveQuizRoom(
  quizId: string,
  _user: PublicUser,
  deviceInfo: {
    viewportWidth: number;
    viewportHeight: number;
    isTabletSuspected: boolean;
    fullscreenSupported: boolean;
  }
): Promise<LiveParticipantSnapshot> {
  return workerPost<LiveParticipantSnapshot>(
    `/api/live/${encodeURIComponent(quizId)}/join`,
    { deviceInfo, tabInstanceId: getOrCreateTabInstanceId() }
  );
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
  const { quizId, sessionId, questionId, selectedOptionIndex, idempotencyKey } = params;
  if (!Number.isInteger(selectedOptionIndex) || selectedOptionIndex < 0) {
    throw new ApiError('Select a valid answer option.', 400);
  }

  return workerPost<{
    saved: boolean;
    questionId: string;
    selectedOptionIndex: number;
    submittedAt: number;
    responseTimeMs: number;
  }>(`/api/live/${encodeURIComponent(quizId)}/answer`, {
    sessionId,
    questionId,
    selectedOptionIndex,
    ...(idempotencyKey ? { idempotencyKey } : {}),
  });
}
