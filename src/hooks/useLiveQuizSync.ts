// ============================================================================
// REAL-TIME LIVE QUIZ SYNCHRONIZATION HOOK (FIREBASE SPARK EDITION)
// Uses Cloud Firestore onSnapshot() listeners exclusively — zero WebSockets,
// zero Cloud Functions, zero per-second writes.
// ============================================================================

import { useCallback, useEffect, useRef, useState } from 'react';
import {
  collection,
  doc,
  getDoc,
  limit,
  onSnapshot,
  orderBy,
  query,
  where,
} from 'firebase/firestore';
import { computeLiveDistribution, createInitialLiveState } from '../../shared/liveEngine';
import type {
  AnswerKeyRecord,
  IntegrityEventRecord,
  LiveHostSnapshot,
  LiveLeaderboardEntry,
  LiveParticipantSnapshot,
  LiveQuizSessionState,
  LiveSanitizedQuestion,
  QuestionPublic,
  QuestionWithKey,
  QuizEvent,
  QuizSessionRecord,
} from '../../shared/types';
import { useAuth } from '../context/AuthContext';
import { getPendingFirebaseHandles } from '../lib/firebase';
import { isIndexMissingError } from '../services/firestoreCore';
import { buildIntegritySummariesFromData } from '../services/integrityService';
import {
  getOrInitLiveStateForHost,
  performLiveHostAction,
  type SparkLiveResponse,
} from '../services/liveQuizService';

export type LiveConnectionStatus = 'CONNECTING' | 'CONNECTED' | 'RECONNECTING' | 'DISCONNECTED';

interface UseLiveQuizSyncOptions<T> {
  quizId: string | null;
  role: 'HOST' | 'PARTICIPANT';
  enabled: boolean;
  initialSnapshot?: T | null;
}

export function useLiveQuizSync<T extends LiveHostSnapshot | LiveParticipantSnapshot>(
  options: UseLiveQuizSyncOptions<T>
) {
  const { quizId, role, enabled, initialSnapshot = null } = options;
  const { user } = useAuth();

  const [snapshot, setSnapshot] = useState<T | null>(initialSnapshot);
  const [connectionStatus, setConnectionStatus] = useState<LiveConnectionStatus>('DISCONNECTED');
  const [lastSyncError, setLastSyncError] = useState<string | null>(null);
  const [serverOffsetMs, setServerOffsetMs] = useState<number>(() =>
    initialSnapshot ? initialSnapshot.serverNow - Date.now() : 0
  );

  const initialSnapshotRef = useRef(initialSnapshot);
  if (initialSnapshot && !initialSnapshotRef.current) {
    initialSnapshotRef.current = initialSnapshot;
  }

  const applySnapshot = useCallback((next: T) => {
    setServerOffsetMs(next.serverNow - Date.now());
    setSnapshot(next);
    setLastSyncError(null);
  }, []);

  // Host auto-lock guard ref
  const autoLockedDeadlineKeyRef = useRef<string | null>(null);

  useEffect(() => {
    const { db } = getPendingFirebaseHandles();
    if (!enabled || !quizId || !db || !user) {
      setConnectionStatus('DISCONNECTED');
      return;
    }

    let cancelled = false;
    setConnectionStatus('CONNECTING');
    setLastSyncError(null);

    if (role === 'HOST') {
      let quiz: QuizEvent | null = null;
      let liveState: LiveQuizSessionState | null = null;
      let questions: QuestionPublic[] = [];
      let answerKeys: AnswerKeyRecord[] = [];
      let responses: SparkLiveResponse[] = [];
      let sessions: QuizSessionRecord[] = [];
      let integrityEvents: IntegrityEventRecord[] = [];
      let leaderboardEntries: LiveLeaderboardEntry[] = [];
      let initAttempted = false;
      let autoLockTimer: number | null = null;
      let subscribedQuestionId: string | null = null;
      let unsubActiveResponses: (() => void) | null = null;
      let unsubIntegrity: (() => void) | null = null;
      let lastIntegrityQuiz: QuizEvent | null = null;
      let lastIntegritySessions: QuizSessionRecord[] | null = null;
      let lastIntegrityEvents: IntegrityEventRecord[] | null = null;
      let cachedIntegritySummaries: ReturnType<typeof buildIntegritySummariesFromData> = [];

      const rebuildHostSnapshot = () => {
        if (cancelled || !quiz || !liveState) return;

        const keyMap = new Map(answerKeys.map((k) => [k.questionId, k]));
        const questionsWithKeys: QuestionWithKey[] = [...questions]
          .sort((a, b) => a.orderIndex - b.orderIndex)
          .map((q) => {
            const k = keyMap.get(q.id);
            return {
              ...q,
              correctOptionIndex: k?.correctOptionIndex ?? 0,
              explanation: k?.explanation ?? '',
            };
          });

        const currentQ = liveState.currentQuestionId
          ? questionsWithKeys.find((q) => q.id === liveState!.currentQuestionId) ?? null
          : null;

        const currentDistribution = currentQ
          ? computeLiveDistribution(responses, currentQ.id, currentQ.options.length)
          : null;

        if (
          lastIntegrityQuiz !== quiz ||
          lastIntegritySessions !== sessions ||
          lastIntegrityEvents !== integrityEvents
        ) {
          cachedIntegritySummaries = buildIntegritySummariesFromData(quiz, sessions, integrityEvents);
          lastIntegrityQuiz = quiz;
          lastIntegritySessions = sessions;
          lastIntegrityEvents = integrityEvents;
        }
        const integritySummaries = cachedIntegritySummaries;
        const activeCutoff = Date.now() - 120_000;
        const connectedCount = sessions.filter(
          (s) => s.status === 'IN_PROGRESS' && s.lastActiveAt >= activeCutoff
        ).length;

        const nextHostSnapshot: LiveHostSnapshot = {
          serverNow: Date.now(),
          quiz,
          liveState,
          questions: questionsWithKeys,
          connectedParticipantCount: Math.max(connectedCount, sessions.filter((s) => s.status === 'IN_PROGRESS').length),
          registeredParticipantCount:
            typeof quiz.registeredCount === 'number' ? quiz.registeredCount : sessions.length,
          currentDistribution,
          leaderboard: [...leaderboardEntries].sort((a, b) => a.rank - b.rank),
          integritySummaries,
        };

        setConnectionStatus('CONNECTED');
        applySnapshot(nextHostSnapshot as T);

        // Schedule automatic deadline lock cleanly from shared questionDeadlineAt
        if (autoLockTimer) {
          window.clearTimeout(autoLockTimer);
          autoLockTimer = null;
        }
        if (
          liveState.status === 'LIVE' &&
          liveState.stage === 'QUESTION_LIVE' &&
          liveState.timerStatus === 'RUNNING' &&
          !liveState.responsesLocked &&
          liveState.questionDeadlineAt !== null &&
          liveState.currentQuestionId
        ) {
          const lockKey = `${liveState.currentQuestionId}_${liveState.questionDeadlineAt}`;
          if (autoLockedDeadlineKeyRef.current !== lockKey) {
            const delay = Math.max(0, liveState.questionDeadlineAt - Date.now() + 350);
            autoLockTimer = window.setTimeout(() => {
              if (cancelled || autoLockedDeadlineKeyRef.current === lockKey) return;
              autoLockedDeadlineKeyRef.current = lockKey;
              void performLiveHostAction({
                quizId,
                action: 'AUTO_LOCK_EXPIRED',
                actor: user,
              }).catch((err) => {
                if (!cancelled) {
                  setLastSyncError(
                    err instanceof Error ? err.message : 'Auto-lock on timer expiry failed.'
                  );
                }
              });
            }, delay);
          }
        }
      };

      const onError = (err: unknown) => {
        if (cancelled) return;
        setConnectionStatus('RECONNECTING');
        setLastSyncError(err instanceof Error ? err.message : 'Firestore live listener error.');
      };

      const syncActiveResponsesSubscription = (questionId: string | null) => {
        if (subscribedQuestionId === questionId) return;
        if (unsubActiveResponses) {
          unsubActiveResponses();
          unsubActiveResponses = null;
        }
        subscribedQuestionId = questionId;
        responses = [];
        if (!questionId) return;

        unsubActiveResponses = onSnapshot(
          query(
            collection(db, 'live_responses'),
            where('quizId', '==', quizId),
            where('questionId', '==', questionId),
            limit(1000)
          ),
          (snap) => {
            if (cancelled || subscribedQuestionId !== questionId) return;
            responses = snap.docs.map((d) => d.data() as SparkLiveResponse);
            rebuildHostSnapshot();
          },
          onError
        );
      };

      const subscribeIntegrityEvents = (ordered: boolean) => {
        if (unsubIntegrity) {
          unsubIntegrity();
          unsubIntegrity = null;
        }
        const intQuery = ordered
          ? query(
              collection(db, 'integrity_events'),
              where('quizId', '==', quizId),
              orderBy('timestamp', 'desc'),
              limit(500)
            )
          : query(collection(db, 'integrity_events'), where('quizId', '==', quizId), limit(500));

        unsubIntegrity = onSnapshot(
          intQuery,
          (snap) => {
            integrityEvents = snap.docs.map((d) => d.data() as IntegrityEventRecord);
            rebuildHostSnapshot();
          },
          (err) => {
            if (ordered && isIndexMissingError(err)) {
              subscribeIntegrityEvents(false);
              return;
            }
            onError(err);
          }
        );
      };

      subscribeIntegrityEvents(true);

      const unsubs = [
        onSnapshot(
          doc(db, 'quizzes', quizId),
          (snap) => {
            if (!snap.exists()) return;
            quiz = snap.data() as QuizEvent;
            if (!liveState && !initAttempted) {
              initAttempted = true;
              void getOrInitLiveStateForHost(quiz)
                .then((st) => {
                  if (!cancelled && !liveState) {
                    liveState = st;
                    syncActiveResponsesSubscription(st.currentQuestionId);
                    rebuildHostSnapshot();
                  }
                })
                .catch(onError);
            }
            rebuildHostSnapshot();
          },
          onError
        ),
        onSnapshot(
          doc(db, 'live_sessions', quizId),
          (snap) => {
            if (snap.exists()) {
              liveState = snap.data() as LiveQuizSessionState;
              syncActiveResponsesSubscription(liveState.currentQuestionId);
              rebuildHostSnapshot();
            } else if (quiz && !initAttempted) {
              initAttempted = true;
              void getOrInitLiveStateForHost(quiz)
                .then((st) => {
                  if (!cancelled) {
                    liveState = st;
                    syncActiveResponsesSubscription(st.currentQuestionId);
                    rebuildHostSnapshot();
                  }
                })
                .catch(onError);
            }
          },
          onError
        ),
        onSnapshot(
          query(collection(db, 'questions'), where('quizId', '==', quizId), limit(500)),
          (snap) => {
            questions = snap.docs.map((d) => d.data() as QuestionPublic);
            rebuildHostSnapshot();
          },
          onError
        ),
        onSnapshot(
          query(collection(db, 'answer_keys'), where('quizId', '==', quizId), limit(500)),
          (snap) => {
            answerKeys = snap.docs.map((d) => d.data() as AnswerKeyRecord);
            rebuildHostSnapshot();
          },
          onError
        ),
        onSnapshot(
          query(collection(db, 'quiz_sessions'), where('quizId', '==', quizId), limit(1000)),
          (snap) => {
            sessions = snap.docs.map((d) => d.data() as QuizSessionRecord);
            rebuildHostSnapshot();
          },
          onError
        ),
        onSnapshot(
          doc(db, 'live_leaderboards', quizId),
          (snap) => {
            if (snap.exists()) {
              const data = snap.data() as { entries?: LiveLeaderboardEntry[] };
              leaderboardEntries = Array.isArray(data.entries) ? data.entries : [];
            } else {
              leaderboardEntries = [];
            }
            rebuildHostSnapshot();
          },
          onError
        ),
      ];

      return () => {
        cancelled = true;
        if (autoLockTimer) window.clearTimeout(autoLockTimer);
        if (unsubActiveResponses) unsubActiveResponses();
        if (unsubIntegrity) unsubIntegrity();
        for (const unsub of unsubs) {
          unsub();
        }
      };
    }

    // PARTICIPANT ROLE: Selective document listeners — never exposes future questions or unrevealed answer keys
    const baseSeed = (initialSnapshotRef.current as LiveParticipantSnapshot | null) ?? null;
    let quizEvent: QuizEvent | null = null;
    let liveState: LiveQuizSessionState =
      baseSeed?.liveState ?? createInitialLiveState(quizId, 45, false);
    let myResponses: SparkLiveResponse[] = [];
    let leaderboardEntries: LiveLeaderboardEntry[] | null = baseSeed?.leaderboard ?? null;
    let unsubLeaderboard: (() => void) | null = null;

    const questionCache = new Map<string, LiveSanitizedQuestion>();
    if (baseSeed?.currentQuestion) {
      questionCache.set(baseSeed.currentQuestion.id, baseSeed.currentQuestion);
    }
    const keyCache = new Map<string, { correctOptionIndex: number; explanation: string }>();
    if (baseSeed?.revealedAnswer) {
      keyCache.set(baseSeed.revealedAnswer.questionId, {
        correctOptionIndex: baseSeed.revealedAnswer.correctOptionIndex,
        explanation: baseSeed.revealedAnswer.explanation ?? '',
      });
    }

    const rebuildParticipantSnapshot = () => {
      if (cancelled) return;

      const activeQId = liveState.currentQuestionId;
      const currentQuestion = activeQId ? questionCache.get(activeQId) ?? baseSeed?.currentQuestion ?? null : null;
      const safeCurrentQuestion =
        currentQuestion && activeQId && currentQuestion.id === activeQId ? currentQuestion : null;

      let revealedAnswer: LiveParticipantSnapshot['revealedAnswer'] = null;
      if (liveState.answerRevealed && activeQId && safeCurrentQuestion) {
        const revealedPayload = liveState.revealedAnswerData;
        if (revealedPayload && revealedPayload.questionId === activeQId) {
          revealedAnswer = {
            questionId: activeQId,
            correctOptionIndex: revealedPayload.correctOptionIndex,
            explanation: liveState.explanationVisible ? revealedPayload.explanation : null,
            distribution: revealedPayload.distribution ?? {
              questionId: activeQId,
              totalSubmitted: liveState.submittedCount ?? 0,
              optionCounts: safeCurrentQuestion.options.map(() => 0),
              optionPercentages: safeCurrentQuestion.options.map(() => 0),
            },
          };
        } else {
          const keyData = keyCache.get(activeQId);
          if (keyData) {
            revealedAnswer = {
              questionId: activeQId,
              correctOptionIndex: keyData.correctOptionIndex,
              explanation: liveState.explanationVisible ? keyData.explanation : null,
              distribution: {
                questionId: activeQId,
                totalSubmitted: liveState.submittedCount ?? 0,
                optionCounts: safeCurrentQuestion.options.map(() => 0),
                optionPercentages: safeCurrentQuestion.options.map(() => 0),
              },
            };
          }
        }
      }

      const myCurrentRaw = activeQId
        ? myResponses.find((r) => r.questionId === activeQId) ?? null
        : null;

      const canViewLb = Boolean(liveState.displayLeaderboard && liveState.participantCanViewLeaderboard);
      const visibleLb = canViewLb ? leaderboardEntries ?? [] : null;
      const myLbEntry =
        visibleLb && user ? visibleLb.find((e) => e.userId === (user.uid ?? user.id)) ?? null : null;

      const nextQuizMeta = quizEvent
        ? {
            id: quizEvent.id,
            title: quizEvent.title,
            shortDescription: quizEvent.shortDescription,
            organizingCommittee: quizEvent.organizingCommittee,
            category: quizEvent.category,
            quizStartsAt: quizEvent.quizStartsAt,
            durationMinutes: quizEvent.durationMinutes,
            instructions: quizEvent.instructions,
            status: quizEvent.status,
            resultApprovalStatus: quizEvent.resultApprovalStatus,
            securityMode:
              quizEvent.config.securityMode ??
              quizEvent.config.integrityPolicy.securityMode ??
              'ENHANCED',
            integrityPolicy: quizEvent.config.integrityPolicy,
            scoring: quizEvent.config.scoring,
          }
        : baseSeed?.quiz;

      if (!nextQuizMeta) return;

      const actorUid = user.uid ?? user.id;
      const nextSnapshot: LiveParticipantSnapshot = {
        serverNow: Date.now(),
        quiz: nextQuizMeta,
        sessionId: baseSeed?.sessionId ?? `live_${quizId}_${actorUid}`,
        participantId: baseSeed?.participantId ?? user.participantId ?? actorUid,
        totalQuestions: quizEvent?.questionCount ?? baseSeed?.totalQuestions ?? 0,
        liveState,
        connectedParticipantCount: 0,
        submittedCountForCurrentQuestion: liveState.submittedCount ?? 0,
        currentQuestion: safeCurrentQuestion,
        revealedAnswer,
        myCurrentResponse: myCurrentRaw
          ? {
              questionId: myCurrentRaw.questionId,
              selectedOptionIndex: myCurrentRaw.selectedOptionIndex,
              submittedAt: myCurrentRaw.submittedAt,
              responseTimeMs: myCurrentRaw.responseTimeMs,
              ...(liveState.answerRevealed && myCurrentRaw.isGraded !== false
                ? {
                    isCorrect: myCurrentRaw.isCorrect,
                    awardedMarks: myCurrentRaw.awardedMarks,
                  }
                : {}),
            }
          : baseSeed?.myCurrentResponse && baseSeed.myCurrentResponse.questionId === activeQId
            ? baseSeed.myCurrentResponse
            : null,
        myAnsweredQuestionIds:
          myResponses.length > 0
            ? myResponses.map((r) => r.questionId)
            : baseSeed?.myAnsweredQuestionIds ?? [],
        leaderboard: visibleLb,
        myLeaderboardEntry: myLbEntry,
        integrityRiskLevel: baseSeed?.integrityRiskLevel ?? 'NORMAL',
        ...(baseSeed?.sessionConflictDetected
          ? {
              sessionConflictDetected: baseSeed.sessionConflictDetected,
              sessionConflictNotice: baseSeed.sessionConflictNotice,
            }
          : {}),
      };

      setConnectionStatus('CONNECTED');
      applySnapshot(nextSnapshot as T);
    };

    const ensureLeaderboardSubscription = (shouldSub: boolean) => {
      if (shouldSub && !unsubLeaderboard) {
        unsubLeaderboard = onSnapshot(
          doc(db, 'live_leaderboards', quizId),
          (snap) => {
            if (cancelled) return;
            if (snap.exists()) {
              const data = snap.data() as { entries?: LiveLeaderboardEntry[] };
              leaderboardEntries = Array.isArray(data.entries)
                ? [...data.entries].sort((a, b) => a.rank - b.rank)
                : [];
            } else {
              leaderboardEntries = [];
            }
            rebuildParticipantSnapshot();
          },
          () => {
            // Non-blocking if leaderboard restricted
          }
        );
      } else if (!shouldSub && unsubLeaderboard) {
        unsubLeaderboard();
        unsubLeaderboard = null;
        leaderboardEntries = null;
      }
    };

    const onError = (err: unknown) => {
      if (cancelled) return;
      setConnectionStatus('RECONNECTING');
      setLastSyncError(err instanceof Error ? err.message : 'Unable to sync live quiz state.');
    };

    // Fetch static quiz metadata once only if join snapshot didn't supply it;
    // real-time status/stage/pause/end updates arrive via live_sessions/{quizId}
    // to prevent 100x fan-out storms when participants join and update counters.
    if (!baseSeed?.quiz) {
      void getDoc(doc(db, 'quizzes', quizId))
        .then((snap) => {
          if (!cancelled && snap.exists()) {
            quizEvent = snap.data() as QuizEvent;
            rebuildParticipantSnapshot();
          }
        })
        .catch(() => {
          // Non-blocking fallback
        });
    }

    const unsubs = [
      onSnapshot(
        doc(db, 'live_sessions', quizId),
        async (snap) => {
          if (cancelled || !snap.exists()) return;
          liveState = snap.data() as LiveQuizSessionState;

          const qId = liveState.currentQuestionId;
          if (qId && !questionCache.has(qId)) {
            try {
              const qSnap = await getDoc(doc(db, 'questions', qId));
              if (qSnap.exists()) {
                const q = qSnap.data() as QuestionPublic;
                questionCache.set(qId, {
                  id: q.id,
                  orderIndex: q.orderIndex,
                  stem: q.stem,
                  options: q.options,
                  imageUrl: q.imageUrl,
                  marks: q.marks,
                  timerSeconds: q.timerSeconds,
                  category: q.category,
                });
              }
            } catch {
              // Wait until readable
            }
          }

          if (
            liveState.answerRevealed &&
            qId &&
            liveState.revealedAnswerData &&
            liveState.revealedAnswerData.questionId === qId
          ) {
            keyCache.set(qId, {
              correctOptionIndex: liveState.revealedAnswerData.correctOptionIndex,
              explanation: liveState.revealedAnswerData.explanation ?? '',
            });
          }

          ensureLeaderboardSubscription(
            Boolean(liveState.displayLeaderboard && liveState.participantCanViewLeaderboard)
          );
          rebuildParticipantSnapshot();
        },
        onError
      ),
      onSnapshot(
        query(
          collection(db, 'live_responses'),
          where('quizId', '==', quizId),
          where('userId', '==', user.uid ?? user.id),
          limit(150)
        ),
        (snap) => {
          myResponses = snap.docs.map((d) => d.data() as SparkLiveResponse);
          rebuildParticipantSnapshot();
        },
        onError
      ),
    ];

    ensureLeaderboardSubscription(
      Boolean(liveState.displayLeaderboard && liveState.participantCanViewLeaderboard)
    );

    return () => {
      cancelled = true;
      if (unsubLeaderboard) {
        unsubLeaderboard();
        unsubLeaderboard = null;
      }
      for (const unsub of unsubs) {
        unsub();
      }
    };
  }, [quizId, role, enabled, user, applySnapshot]);

  return {
    snapshot,
    setSnapshot: applySnapshot,
    connectionStatus,
    serverOffsetMs,
    lastSyncError,
  };
}
