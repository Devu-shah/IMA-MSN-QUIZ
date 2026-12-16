// ============================================================================
// REAL-TIME HOST-CONTROLLED LIVE QUIZ HUB (WebSocket + Server Authority)
// Synchronizes Quiz Master Control Room & all connected Participant devices
// over port 3000 (/ws/live) with zero polling, presence tracking, per-quiz
// concurrency-safe locking, automatic server deadline locking, and strict
// server-side filtering (zero unreleased question or unrevealed key leaks).
// ============================================================================

import type { Server as HttpServer } from 'http';
import { WebSocket, WebSocketServer } from 'ws';
import { evaluateIntegritySummary } from '../shared/integrity';
import {
  computeLiveDistribution,
  createInitialLiveState,
  recomputeLiveLeaderboard,
} from '../shared/liveEngine';
import type {
  IntegrityEventRecord,
  IntegrityRiskLevel,
  IntegritySummary,
  LiveHostSnapshot,
  LiveLeaderboardEntry,
  LiveParticipantSnapshot,
  LiveQuizSessionState,
  LiveResponseRecord,
  QuestionPublic,
  QuestionWithKey,
  QuizEvent,
  QuizSessionRecord,
} from '../shared/types';
import { verifySessionToken } from './auth';
import type { PlatformRepository } from './db/repository';

interface SharedLiveBroadcastContext {
  now: number;
  quiz: QuizEvent;
  liveState: LiveQuizSessionState;
  totalQuestions: number;
  currentQuestion: QuestionPublic | null;
  submittedCountForCurrentQuestion: number;
  revealedAnswer: LiveParticipantSnapshot['revealedAnswer'];
  fullLeaderboard: LiveLeaderboardEntry[] | null;
}

interface LiveClientSocket {
  ws: WebSocket;
  userId: string;
  role: 'HOST' | 'PARTICIPANT';
  quizId: string;
  authenticated: boolean;
}

export class LiveQuizHub {
  private readonly repo: PlatformRepository;
  private wss: WebSocketServer | null = null;
  private readonly hostSocketsByQuiz = new Map<string, Set<LiveClientSocket>>();
  private readonly participantSocketsByQuiz = new Map<string, Map<string, Set<LiveClientSocket>>>();
  private readonly deadlineTimersByQuiz = new Map<string, NodeJS.Timeout>();
  private readonly quizLocks = new Map<string, Promise<void>>();

  constructor(repo: PlatformRepository) {
    this.repo = repo;
  }

  public attach(httpServer: HttpServer): void {
    this.wss = new WebSocketServer({ noServer: true });

    httpServer.on('upgrade', (request, socket, head) => {
      const url = request.url ?? '';
      if (url === '/ws/live' || url.startsWith('/ws/live?')) {
        socket.on('error', () => {
          // Ignore client socket teardown errors during upgrade
        });
        this.wss!.handleUpgrade(request, socket, head, (ws) => {
          this.handleConnection(ws);
        });
      }
      // Do not destroy other upgrade paths so Vite or proxy upgrades remain unaffected
    });
  }

  /**
   * Serializes mutations per quizId so concurrent participant submissions never
   * cause duplicate score increments or inconsistent leaderboard rankings.
   */
  public async withQuizLock<T>(quizId: string, fn: () => Promise<T>): Promise<T> {
    const prev = this.quizLocks.get(quizId) ?? Promise.resolve();
    let release!: () => void;
    const next = new Promise<void>((resolve) => {
      release = resolve;
    });
    const chained = prev.then(() => next);
    this.quizLocks.set(quizId, chained);

    await prev;
    try {
      return await fn();
    } finally {
      release();
      if (this.quizLocks.get(quizId) === chained) {
        this.quizLocks.delete(quizId);
      }
    }
  }

  public getConnectedParticipantCount(quizId: string): number {
    const map = this.participantSocketsByQuiz.get(quizId);
    if (!map) return 0;
    let count = 0;
    for (const set of map.values()) {
      if (set.size > 0) count += 1;
    }
    return count;
  }

  /**
   * Immediately terminates all active live WebSocket sessions for a user
   * (called when an Administrator bans or deletes the user account).
   */
  public disconnectUser(userId: string, reason = 'Account access revoked by Administrator'): void {
    const affectedQuizIds = new Set<string>();

    for (const [quizId, hosts] of this.hostSocketsByQuiz.entries()) {
      for (const client of Array.from(hosts)) {
        if (client.userId === userId) {
          this.removeClient(client);
          if (client.ws.readyState === WebSocket.OPEN) {
            client.ws.send(JSON.stringify({ type: 'ERROR', error: reason }));
            client.ws.close(4003, reason);
          }
        }
      }
    }

    for (const [quizId, userMap] of this.participantSocketsByQuiz.entries()) {
      const sockets = userMap.get(userId);
      if (!sockets) continue;
      for (const client of Array.from(sockets)) {
        this.removeClient(client);
        affectedQuizIds.add(quizId);
        if (client.ws.readyState === WebSocket.OPEN) {
          client.ws.send(JSON.stringify({ type: 'ERROR', error: reason }));
          client.ws.close(4003, reason);
        }
      }
    }

    for (const quizId of affectedQuizIds) {
      void this.broadcastPresenceToHosts(quizId);
    }
  }

  public async getOrInitLiveState(quiz: QuizEvent): Promise<LiveQuizSessionState> {
    const existing = await this.repo.getLiveSession(quiz.id);
    if (existing) {
      return existing;
    }
    const fresh = createInitialLiveState(
      quiz.id,
      quiz.config.defaultQuestionTimerSeconds,
      quiz.config.showLiveLeaderboard
    );
    await this.repo.saveLiveSession(fresh);
    return fresh;
  }

  /**
   * Schedules a single server-side timer for the exact questionDeadlineAt so
   * responses automatically lock at 00:00 with ZERO per-second DB writes.
   */
  public scheduleDeadlineLock(quizId: string, state: LiveQuizSessionState): void {
    const prevTimer = this.deadlineTimersByQuiz.get(quizId);
    if (prevTimer) {
      clearTimeout(prevTimer);
      this.deadlineTimersByQuiz.delete(quizId);
    }

    if (
      state.status !== 'LIVE' ||
      state.stage !== 'QUESTION_LIVE' ||
      state.timerStatus !== 'RUNNING' ||
      state.responsesLocked ||
      !state.questionDeadlineAt
    ) {
      return;
    }

    const delayMs = Math.max(0, state.questionDeadlineAt - Date.now()) + 150;
    const timer = setTimeout(() => {
      this.deadlineTimersByQuiz.delete(quizId);
      void this.lockExpiredQuestionIfDue(quizId);
    }, delayMs);

    this.deadlineTimersByQuiz.set(quizId, timer);
  }

  public clearDeadlineTimer(quizId: string): void {
    const prevTimer = this.deadlineTimersByQuiz.get(quizId);
    if (prevTimer) {
      clearTimeout(prevTimer);
      this.deadlineTimersByQuiz.delete(quizId);
    }
  }

  private async lockExpiredQuestionIfDue(quizId: string): Promise<void> {
    let changed = false;
    await this.withQuizLock(quizId, async () => {
      const state = await this.repo.getLiveSession(quizId);
      if (!state) return;
      const now = Date.now();
      if (
        state.status === 'LIVE' &&
        state.stage === 'QUESTION_LIVE' &&
        state.timerStatus === 'RUNNING' &&
        !state.responsesLocked &&
        state.questionDeadlineAt !== null &&
        now >= state.questionDeadlineAt
      ) {
        const locked: LiveQuizSessionState = {
          ...state,
          stage: 'RESPONSES_LOCKED',
          timerStatus: 'EXPIRED',
          responsesLocked: true,
          updatedAt: now,
        };
        await this.repo.saveLiveSession(locked);
        changed = true;
      }
    });

    if (changed) {
      await this.broadcastQuizUpdate(quizId, 'TIMER_EXPIRED_LOCKED');
    }
  }

  public async computeLiveLeaderboard(
    quiz: QuizEvent,
    pendingResponse?: LiveResponseRecord
  ): Promise<LiveLeaderboardEntry[]> {
    const [questions, rawResponses, sessions, integrityEvents] = await Promise.all([
      this.repo.listQuestionsByQuiz(quiz.id),
      this.repo.listLiveResponsesByQuiz(quiz.id),
      this.repo.listSessionsByQuiz(quiz.id),
      this.repo.listIntegrityEventsByQuiz(quiz.id),
    ]);

    const responseMap = new Map(rawResponses.map((r) => [r.id, r]));
    if (pendingResponse) {
      responseMap.set(pendingResponse.id, pendingResponse);
    }
    const responses = Array.from(responseMap.values());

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

    return recomputeLiveLeaderboard({
      quizId: quiz.id,
      questions,
      responses,
      scoring: quiz.config.scoring,
      tieBreakers: quiz.config.tieBreakers,
      integrityRiskByUserId: riskByUserId,
    });
  }

  public async recomputeAndPersistLeaderboard(quiz: QuizEvent): Promise<LiveLeaderboardEntry[]> {
    const ranked = await this.computeLiveLeaderboard(quiz);
    await this.repo.replaceLiveLeaderboardForQuiz(quiz.id, ranked);
    return ranked;
  }

  public async buildHostSnapshot(quizId: string): Promise<LiveHostSnapshot | null> {
    const quiz = await this.repo.getQuizById(quizId);
    if (!quiz) return null;

    let liveState = await this.getOrInitLiveState(quiz);
    const now = Date.now();

    // Auto-lock lazily if deadline passed while server had no active timer
    if (
      liveState.status === 'LIVE' &&
      liveState.stage === 'QUESTION_LIVE' &&
      liveState.timerStatus === 'RUNNING' &&
      !liveState.responsesLocked &&
      liveState.questionDeadlineAt !== null &&
      now >= liveState.questionDeadlineAt
    ) {
      liveState = {
        ...liveState,
        stage: 'RESPONSES_LOCKED',
        timerStatus: 'EXPIRED',
        responsesLocked: true,
        updatedAt: now,
      };
      await this.repo.saveLiveSession(liveState);
    }

    const [questionsPublic, answerKeys, registeredCount, sessions, integrityEvents, leaderboard] =
      await Promise.all([
        this.repo.listQuestionsByQuiz(quiz.id),
        this.repo.listAnswerKeysByQuiz(quiz.id),
        typeof quiz.registeredCount === 'number'
          ? Promise.resolve(quiz.registeredCount)
          : this.repo.countRegistrationsByQuiz(quiz.id),
        this.repo.listSessionsByQuiz(quiz.id),
        this.repo.listIntegrityEventsByQuiz(quiz.id),
        this.repo.listLiveLeaderboardByQuiz(quiz.id),
      ]);

    const keyMap = new Map(answerKeys.map((k) => [k.questionId, k]));
    const questions: QuestionWithKey[] = questionsPublic.map((q) => ({
      ...q,
      correctOptionIndex: keyMap.get(q.id)?.correctOptionIndex ?? 0,
      explanation: keyMap.get(q.id)?.explanation ?? '',
    }));

    let currentDistribution = null;
    if (liveState.currentQuestionId) {
      const currentQ = questions.find((q) => q.id === liveState.currentQuestionId);
      if (currentQ) {
        const qResponses = await this.repo.listLiveResponsesByQuizAndQuestion(quiz.id, currentQ.id);
        currentDistribution = computeLiveDistribution(qResponses, currentQ.id, currentQ.options.length);
      }
    }

    const eventsBySession = new Map<string, IntegrityEventRecord[]>();
    for (const ev of integrityEvents) {
      const arr = eventsBySession.get(ev.sessionId) ?? [];
      arr.push(ev);
      eventsBySession.set(ev.sessionId, arr);
    }

    const integritySummaries: IntegritySummary[] = sessions.map((session) =>
      evaluateIntegritySummary({
        sessionId: session.id,
        quizId: quiz.id,
        quizTitle: quiz.title,
        participantId: session.participantId,
        participantName: session.participantName,
        college: session.college,
        events: eventsBySession.get(session.id) ?? [],
        policy: quiz.config.integrityPolicy,
      })
    );

    return {
      serverNow: now,
      quiz,
      liveState,
      questions,
      connectedParticipantCount: this.getConnectedParticipantCount(quiz.id),
      registeredParticipantCount: registeredCount,
      currentDistribution,
      leaderboard,
      integritySummaries,
    };
  }

  private async buildSharedBroadcastContext(
    quizId: string
  ): Promise<SharedLiveBroadcastContext | null> {
    const quiz = await this.repo.getQuizById(quizId);
    if (!quiz) return null;

    let liveState = await this.getOrInitLiveState(quiz);
    const now = Date.now();

    if (
      liveState.status === 'LIVE' &&
      liveState.stage === 'QUESTION_LIVE' &&
      liveState.timerStatus === 'RUNNING' &&
      !liveState.responsesLocked &&
      liveState.questionDeadlineAt !== null &&
      now >= liveState.questionDeadlineAt
    ) {
      liveState = {
        ...liveState,
        stage: 'RESPONSES_LOCKED',
        timerStatus: 'EXPIRED',
        responsesLocked: true,
        updatedAt: now,
      };
      await this.repo.saveLiveSession(liveState);
    }

    const hasActiveQuestion =
      Boolean(liveState.currentQuestionId) &&
      liveState.stage !== 'WAITING_ROOM' &&
      liveState.stage !== 'SESSION_ENDED';

    const [totalQuestions, currentQuestion, fullLeaderboard] = await Promise.all([
      typeof quiz.questionCount === 'number'
        ? Promise.resolve(quiz.questionCount)
        : this.repo.countQuestionsByQuiz(quiz.id),
      hasActiveQuestion && liveState.currentQuestionId
        ? this.repo.getQuestionById(liveState.currentQuestionId)
        : Promise.resolve(null),
      liveState.displayLeaderboard && liveState.participantCanViewLeaderboard
        ? this.repo.listLiveLeaderboardByQuiz(quiz.id)
        : Promise.resolve(null),
    ]);

    let submittedCountForCurrentQuestion = 0;
    let revealedAnswer: LiveParticipantSnapshot['revealedAnswer'] = null;

    if (hasActiveQuestion && currentQuestion && currentQuestion.quizId === quiz.id) {
      if (liveState.answerRevealed) {
        const [qResponses, key] = await Promise.all([
          this.repo.listLiveResponsesByQuizAndQuestion(quiz.id, currentQuestion.id),
          this.repo.getAnswerKeyByQuestionId(currentQuestion.id),
        ]);
        submittedCountForCurrentQuestion = qResponses.length;
        if (key) {
          revealedAnswer = {
            questionId: currentQuestion.id,
            correctOptionIndex: key.correctOptionIndex,
            explanation: liveState.explanationVisible ? key.explanation || null : null,
            distribution: computeLiveDistribution(
              qResponses,
              currentQuestion.id,
              currentQuestion.options.length
            ),
          };
        }
      } else {
        submittedCountForCurrentQuestion = await this.repo.countLiveResponsesByQuizAndQuestion(
          quiz.id,
          currentQuestion.id
        );
      }
    }

    return {
      now,
      quiz,
      liveState,
      totalQuestions,
      currentQuestion: currentQuestion && currentQuestion.quizId === quiz.id ? currentQuestion : null,
      submittedCountForCurrentQuestion,
      revealedAnswer,
      fullLeaderboard,
    };
  }

  public async buildParticipantSnapshot(
    quizId: string,
    userId: string,
    sharedCtx?: SharedLiveBroadcastContext
  ): Promise<LiveParticipantSnapshot | null> {
    const reg = await this.repo.getRegistration(quizId, userId);
    if (!reg || reg.status !== 'REGISTERED') return null;

    const ctx = sharedCtx ?? (await this.buildSharedBroadcastContext(quizId));
    if (!ctx) return null;

    const { quiz, liveState, now } = ctx;

    // Ensure a participant session record exists for integrity logging
    let session: QuizSessionRecord | null = await this.repo.getSessionByQuizAndUser(quiz.id, userId);
    if (!session) {
      const questions = await this.repo.listQuestionsByQuiz(quiz.id);
      session = {
        id: `live_${quiz.id}_${userId}`,
        quizId: quiz.id,
        userId,
        participantId: reg.participantId,
        participantName: reg.fullName,
        college: reg.college,
        batchYear: reg.batchYear,
        questionOrder: questions.map((q) => q.id),
        optionMaps: {},
        startedAt: now,
        deadlineAt: now + Math.max(300, quiz.config.totalDurationSeconds) * 1000,
        lastActiveAt: now,
        currentQuestionIndex: Math.max(0, liveState.currentQuestionIndex),
        questionOpenedAt: {},
        submittedAt: null,
        autoSubmitted: false,
        status: liveState.status === 'ENDED' ? 'SUBMITTED' : 'IN_PROGRESS',
        deviceInfo: {
          viewportWidth: 0,
          viewportHeight: 0,
          isTabletSuspected: false,
          fullscreenSupported: false,
        },
      };
      await this.repo.saveSession(session);
    }

    const [myResponses, integrityEvents] = await Promise.all([
      this.repo.listLiveResponsesByQuizAndUser(quiz.id, userId),
      this.repo.listIntegrityEventsBySession(session.id),
    ]);

    const integritySummary = evaluateIntegritySummary({
      sessionId: session.id,
      quizId: quiz.id,
      quizTitle: quiz.title,
      participantId: session.participantId,
      participantName: session.participantName,
      college: session.college,
      events: integrityEvents,
      policy: quiz.config.integrityPolicy,
    });

    // STRICT ISOLATION: Only emit the single currently released question — NEVER unreleased questions!
    let currentQuestion = null;
    let myCurrentResponse = null;

    if (
      ctx.currentQuestion &&
      liveState.stage !== 'WAITING_ROOM' &&
      liveState.stage !== 'SESSION_ENDED'
    ) {
      const q = ctx.currentQuestion;
      currentQuestion = {
        id: q.id,
        orderIndex: q.orderIndex,
        stem: q.stem,
        options: q.options,
        imageUrl: q.imageUrl,
        marks: q.marks,
        timerSeconds: liveState.questionTimeLimitSeconds || q.timerSeconds,
        category: q.category,
      };

      const mine = myResponses.find((r) => r.questionId === q.id);
      if (mine) {
        myCurrentResponse = {
          questionId: mine.questionId,
          selectedOptionIndex: mine.selectedOptionIndex,
          submittedAt: mine.submittedAt,
          responseTimeMs: mine.responseTimeMs,
          ...(liveState.answerRevealed
            ? { isCorrect: mine.isCorrect, awardedMarks: mine.awardedMarks }
            : {}),
        };
      }
    }

    // STRICT LEADERBOARD VISIBILITY GATE: Only send leaderboard to participant if host displays AND permits it
    let leaderboard: LiveLeaderboardEntry[] | null = null;
    let myLeaderboardEntry: LiveLeaderboardEntry | null = null;
    if (liveState.displayLeaderboard && liveState.participantCanViewLeaderboard && ctx.fullLeaderboard) {
      myLeaderboardEntry = ctx.fullLeaderboard.find((e) => e.userId === userId) ?? null;
      leaderboard =
        liveState.leaderboardVisibleLimit > 0
          ? ctx.fullLeaderboard.slice(0, liveState.leaderboardVisibleLimit)
          : ctx.fullLeaderboard;
    }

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
      participantId: reg.participantId,
      totalQuestions: ctx.totalQuestions,
      liveState,
      connectedParticipantCount: this.getConnectedParticipantCount(quiz.id),
      submittedCountForCurrentQuestion: ctx.submittedCountForCurrentQuestion,
      currentQuestion,
      revealedAnswer: ctx.revealedAnswer,
      myCurrentResponse,
      myAnsweredQuestionIds: myResponses.map((r) => r.questionId),
      leaderboard,
      myLeaderboardEntry,
      integrityRiskLevel: integritySummary.riskLevel,
    };
  }

  public async broadcastQuizUpdate(quizId: string, eventReason = 'STATE_UPDATED'): Promise<void> {
    const hosts = this.hostSocketsByQuiz.get(quizId);
    const participantMap = this.participantSocketsByQuiz.get(quizId);

    if (hosts && hosts.size > 0) {
      const hostSnapshot = await this.buildHostSnapshot(quizId);
      if (hostSnapshot) {
        const msg = JSON.stringify({
          type: 'HOST_SYNC',
          reason: eventReason,
          payload: hostSnapshot,
        });
        for (const client of hosts) {
          if (client.ws.readyState === WebSocket.OPEN) {
            client.ws.send(msg);
          }
        }
      }
    }

    if (participantMap && participantMap.size > 0) {
      const sharedCtx = await this.buildSharedBroadcastContext(quizId);
      if (!sharedCtx) return;

      for (const [userId, sockets] of participantMap.entries()) {
        const openSockets = Array.from(sockets).filter((c) => c.ws.readyState === WebSocket.OPEN);
        if (openSockets.length === 0) continue;

        const participantSnapshot = await this.buildParticipantSnapshot(quizId, userId, sharedCtx);
        if (!participantSnapshot) continue;

        const msg = JSON.stringify({
          type: 'PARTICIPANT_SYNC',
          reason: eventReason,
          payload: participantSnapshot,
        });
        for (const client of openSockets) {
          client.ws.send(msg);
        }
      }
    }
  }

  private handleConnection(ws: WebSocket): void {
    let clientRecord: LiveClientSocket | null = null;

    // Close unauthenticated sockets promptly
    const authTimeout = setTimeout(() => {
      if (!clientRecord?.authenticated && ws.readyState === WebSocket.OPEN) {
        ws.close(4001, 'Authentication timeout');
      }
    }, 8000);

    ws.on('message', async (raw) => {
      try {
        const parsed = JSON.parse(String(raw)) as {
          type?: string;
          token?: string;
          quizId?: string;
        };

        if (parsed.type === 'PING') {
          if (ws.readyState === WebSocket.OPEN) {
            ws.send(JSON.stringify({ type: 'PONG', serverNow: Date.now() }));
          }
          return;
        }

        if (parsed.type !== 'AUTH' || !parsed.token || !parsed.quizId) {
          return;
        }

        const payload = verifySessionToken(parsed.token);
        if (!payload) {
          ws.send(JSON.stringify({ type: 'ERROR', error: 'Invalid or expired session token.' }));
          ws.close(4002, 'Unauthorized');
          return;
        }

        const user = await this.repo.getUserById(payload.sub);
        const quiz = await this.repo.getQuizById(parsed.quizId);
        if (!user || !quiz) {
          ws.send(JSON.stringify({ type: 'ERROR', error: 'Quiz or user account not found.' }));
          ws.close(4003, 'Forbidden');
          return;
        }
        if (user.isBanned || !user.isActive) {
          ws.send(
            JSON.stringify({
              type: 'ERROR',
              error: 'Your account has been banned or deactivated from accessing this portal.',
            })
          );
          ws.close(4003, 'Forbidden');
          return;
        }

        let role: 'HOST' | 'PARTICIPANT' | null = null;
        if (
          user.role === 'ADMIN' ||
          (user.role === 'QUIZ_MASTER' && quiz.assignedQuizMasterIds.includes(user.id))
        ) {
          role = 'HOST';
        } else if (user.role === 'PARTICIPANT') {
          const reg = await this.repo.getRegistration(quiz.id, user.id);
          if (reg && reg.status === 'REGISTERED') {
            role = 'PARTICIPANT';
          }
        }

        if (!role) {
          ws.send(
            JSON.stringify({
              type: 'ERROR',
              error: 'You are not authorized to join this live quiz room.',
            })
          );
          ws.close(4003, 'Forbidden');
          return;
        }

        clearTimeout(authTimeout);
        if (clientRecord) {
          this.removeClient(clientRecord);
        }

        clientRecord = {
          ws,
          userId: user.id,
          role,
          quizId: quiz.id,
          authenticated: true,
        };

        if (role === 'HOST') {
          let set = this.hostSocketsByQuiz.get(quiz.id);
          if (!set) {
            set = new Set();
            this.hostSocketsByQuiz.set(quiz.id, set);
          }
          set.add(clientRecord);

          const snapshot = await this.buildHostSnapshot(quiz.id);
          if (snapshot && ws.readyState === WebSocket.OPEN) {
            ws.send(JSON.stringify({ type: 'HOST_SYNC', reason: 'CONNECTED', payload: snapshot }));
          }
        } else {
          let userMap = this.participantSocketsByQuiz.get(quiz.id);
          if (!userMap) {
            userMap = new Map();
            this.participantSocketsByQuiz.set(quiz.id, userMap);
          }
          let set = userMap.get(user.id);
          if (!set) {
            set = new Set();
            userMap.set(user.id, set);
          }
          set.add(clientRecord);

          const snapshot = await this.buildParticipantSnapshot(quiz.id, user.id);
          if (snapshot && ws.readyState === WebSocket.OPEN) {
            ws.send(
              JSON.stringify({ type: 'PARTICIPANT_SYNC', reason: 'CONNECTED', payload: snapshot })
            );
          }
          // Push updated connected participant count to hosts immediately
          await this.broadcastPresenceToHosts(quiz.id);
        }
      } catch {
        // Ignore malformed messages safely
      }
    });

    ws.on('close', () => {
      clearTimeout(authTimeout);
      if (clientRecord) {
        const quizId = clientRecord.quizId;
        const wasParticipant = clientRecord.role === 'PARTICIPANT';
        this.removeClient(clientRecord);
        clientRecord = null;
        if (wasParticipant) {
          void this.broadcastPresenceToHosts(quizId);
        }
      }
    });

    ws.on('error', () => {
      clearTimeout(authTimeout);
      if (clientRecord) {
        this.removeClient(clientRecord);
        clientRecord = null;
      }
    });
  }

  private removeClient(client: LiveClientSocket): void {
    if (client.role === 'HOST') {
      const set = this.hostSocketsByQuiz.get(client.quizId);
      set?.delete(client);
      if (set && set.size === 0) {
        this.hostSocketsByQuiz.delete(client.quizId);
      }
    } else {
      const userMap = this.participantSocketsByQuiz.get(client.quizId);
      const set = userMap?.get(client.userId);
      set?.delete(client);
      if (set && set.size === 0) {
        userMap?.delete(client.userId);
      }
      if (userMap && userMap.size === 0) {
        this.participantSocketsByQuiz.delete(client.quizId);
      }
    }
  }

  private async broadcastPresenceToHosts(quizId: string): Promise<void> {
    const hosts = this.hostSocketsByQuiz.get(quizId);
    if (!hosts || hosts.size === 0) return;
    const hostSnapshot = await this.buildHostSnapshot(quizId);
    if (!hostSnapshot) return;
    const msg = JSON.stringify({
      type: 'HOST_SYNC',
      reason: 'PRESENCE_UPDATED',
      payload: hostSnapshot,
    });
    for (const client of hosts) {
      if (client.ws.readyState === WebSocket.OPEN) {
        client.ws.send(msg);
      }
    }
  }
}
