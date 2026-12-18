// ============================================================================
// QUIZ CATALOG, QM WORKSPACE, QUESTION BANK, RESULTS & PARTICIPANT FEED SERVICE
// Replaces all /api/qm/* (non-live) and /api/participant/* routes with direct
// Firebase Spark Client SDK Firestore operations + client-side CSV exports.
// ============================================================================

import {
  collection,
  deleteDoc,
  doc,
  documentId,
  getDoc,
  getDocs,
  limit,
  orderBy,
  query,
  runTransaction,
  setDoc,
  startAfter,
  updateDoc,
  where,
  writeBatch,
  type Query,
  type DocumentData,
} from 'firebase/firestore';
import { generateCsv } from '../../shared/csv';
import { parseAndValidateFlyerUrl } from '../../shared/flyerUrl';
import { createInitialLiveState } from '../../shared/liveEngine';
import {
  buildParticipantQuizFeed,
  type ParticipantQuizFeedResponse,
  type ParticipantQuizSummary,
} from '../../shared/quizFeeds';
import { evaluateExamReadiness } from '../../shared/readiness';
import { buildRankedLeaderboard, evaluateSessionScore } from '../../shared/scoring';
import type {
  AnswerKeyRecord,
  ExaminationConfig,
  IntegritySummary,
  LiveQuizSessionState,
  LiveResponseRecord,
  PaginatedResponse,
  ParticipantProfile,
  PublicUser,
  QuestionBankItem,
  QuestionPublic,
  QuestionResponseRecord,
  QuestionWithKey,
  QuizEvent,
  QuizReportRecord,
  QuizSessionRecord,
  ReadinessResult,
  RegistrationRecord,
} from '../../shared/types';
import { ApiError, triggerCsvDownload } from '../lib/api';
import { handleFirestoreError, OperationType } from '../lib/firebase';
import {
  appendAuditLog,
  assertQuizMasterOrAdminAccess,
  commitSetsInBatches,
  genId,
  getDbOrThrow,
  getQuizByIdOrThrow,
  paginateArray,
  safeCountQuery,
  stripUndefined,
  withIndexFallback,
} from './firestoreCore';
import { buildIntegritySummariesForQuiz, listIntegrityEventsByQuiz } from './integrityService';

export interface AssignedQuizSummary extends QuizEvent {
  questionCount: number;
  registrationCount: number;
  activeSessionCount: number;
  submittedSessionCount: number;
  readiness: ReadinessResult;
}

export interface QuizWorkspaceData {
  quiz: QuizEvent;
  questions: QuestionWithKey[];
  readiness: ReadinessResult;
  registrations: RegistrationRecord[];
  sessions: QuizSessionRecord[];
  integritySummaries: IntegritySummary[];
  report: QuizReportRecord | null;
}

export async function listQuestionsByQuiz(quizId: string): Promise<QuestionPublic[]> {
  const db = getDbOrThrow();
  try {
    return await withIndexFallback(
      async () => {
        const snap = await getDocs(
          query(collection(db, 'questions'), where('quizId', '==', quizId), orderBy('orderIndex', 'asc'))
        );
        return snap.docs.map((d) => d.data() as QuestionPublic);
      },
      async () => {
        const snap = await getDocs(query(collection(db, 'questions'), where('quizId', '==', quizId)));
        return snap.docs
          .map((d) => d.data() as QuestionPublic)
          .sort((a, b) => a.orderIndex - b.orderIndex);
      }
    );
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, `questions?quizId=${quizId}`);
  }
}

export async function listAnswerKeysByQuiz(quizId: string): Promise<AnswerKeyRecord[]> {
  const db = getDbOrThrow();
  try {
    const snap = await getDocs(query(collection(db, 'answer_keys'), where('quizId', '==', quizId)));
    return snap.docs.map((d) => d.data() as AnswerKeyRecord);
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, `answer_keys?quizId=${quizId}`);
  }
}

export async function combineQuestionsWithKeys(quizId: string): Promise<QuestionWithKey[]> {
  const [questions, keys] = await Promise.all([
    listQuestionsByQuiz(quizId),
    listAnswerKeysByQuiz(quizId),
  ]);
  const keyMap = new Map(keys.map((k) => [k.questionId, k]));
  return questions.map((q) => {
    const k = keyMap.get(q.id);
    return {
      ...q,
      correctOptionIndex: k?.correctOptionIndex ?? 0,
      explanation: k?.explanation ?? '',
    };
  });
}

export async function listRegistrationsByQuiz(quizId: string): Promise<RegistrationRecord[]> {
  const db = getDbOrThrow();
  try {
    return await withIndexFallback(
      async () => {
        const snap = await getDocs(
          query(
            collection(db, 'registrations'),
            where('quizId', '==', quizId),
            orderBy('registeredAt', 'desc')
          )
        );
        return snap.docs.map((d) => d.data() as RegistrationRecord);
      },
      async () => {
        const snap = await getDocs(
          query(collection(db, 'registrations'), where('quizId', '==', quizId))
        );
        return snap.docs
          .map((d) => d.data() as RegistrationRecord)
          .sort((a, b) => b.registeredAt - a.registeredAt);
      }
    );
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, `registrations?quizId=${quizId}`);
  }
}

export async function listSessionsByQuiz(quizId: string): Promise<QuizSessionRecord[]> {
  const db = getDbOrThrow();
  try {
    const snap = await getDocs(query(collection(db, 'quiz_sessions'), where('quizId', '==', quizId)));
    return snap.docs
      .map((d) => d.data() as QuizSessionRecord)
      .sort((a, b) => b.startedAt - a.startedAt);
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, `quiz_sessions?quizId=${quizId}`);
  }
}

export async function saveQuizReportAndResults(
  db: ReturnType<typeof getDbOrThrow>,
  report: QuizReportRecord,
  quiz: QuizEvent
): Promise<void> {
  const sessions = await listSessionsByQuiz(report.quizId);
  const userBySessionId = new Map(sessions.map((s) => [s.id, s.userId]));
  const updatedAt = Date.now();

  const entries: Array<{ ref: ReturnType<typeof doc>; data: DocumentData }> = [
    { ref: doc(db, 'quiz_reports', report.quizId), data: report as unknown as DocumentData },
    { ref: doc(db, 'quizzes', quiz.id), data: quiz as unknown as DocumentData },
  ];

  for (const entry of report.leaderboard) {
    const resultDocId = `${report.quizId}_${entry.participantId}`;
    const derivedUserId =
      userBySessionId.get(entry.sessionId) ??
      (entry.sessionId.startsWith(`live_${report.quizId}_`)
        ? entry.sessionId.slice(`live_${report.quizId}_`.length)
        : undefined);
    if (!derivedUserId) continue;

    entries.push({
      ref: doc(db, 'quiz_results', resultDocId),
      data: {
        id: resultDocId,
        quizId: report.quizId,
        quizTitle: report.quizTitle,
        sessionId: entry.sessionId,
        userId: derivedUserId,
        uid: derivedUserId,
        participantId: entry.participantId,
        participantName: entry.participantName,
        college: entry.college,
        batchYear: entry.batchYear,
        rank: entry.rank,
        totalScore: entry.totalScore,
        maxPossibleScore: entry.maxPossibleScore,
        correctCount: entry.correctCount,
        incorrectCount: entry.incorrectCount,
        unansweredCount: entry.unansweredCount,
        totalResponseTimeMs: entry.totalResponseTimeMs,
        approvalStatus: report.approvalStatus,
        updatedAt,
      },
    });
  }

  await commitSetsInBatches(db, entries);
}

// ============================================================================
// PARTICIPANT FEED, REGISTRATION & OFFICIAL RESULTS
// ============================================================================

export async function getParticipantQuizFeed(params: {
  upcomingLimit?: number;
  previousLimit?: number;
  seeAllUpcoming?: boolean;
  seeAllPrevious?: boolean;
  userId?: string | null;
}): Promise<ParticipantQuizFeedResponse> {
  const db = getDbOrThrow();
  const upcomingLimit = params.seeAllUpcoming ? 100 : params.upcomingLimit ?? 6;
  const previousLimit = params.seeAllPrevious ? 100 : params.previousLimit ?? 6;
  const maxFetch = params.seeAllUpcoming || params.seeAllPrevious ? 200 : 60;
  const publicStatuses = ['PUBLISHED', 'READY', 'LIVE', 'PAUSED', 'COMPLETED'];

  try {
    const [quizzes, myRegs, mySessions] = await Promise.all([
      withIndexFallback(
        async () => {
          const snap = await getDocs(
            query(
              collection(db, 'quizzes'),
              where('status', 'in', publicStatuses),
              orderBy('updatedAt', 'desc'),
              limit(maxFetch)
            )
          );
          return snap.docs.map((d) => d.data() as QuizEvent);
        },
        async () => {
          const snap = await getDocs(
            query(
              collection(db, 'quizzes'),
              where('status', 'in', publicStatuses),
              limit(maxFetch)
            )
          );
          return snap.docs
            .map((d) => d.data() as QuizEvent)
            .sort((a, b) => b.updatedAt - a.updatedAt);
        }
      ),
      params.userId
        ? getDocs(
            query(collection(db, 'registrations'), where('userId', '==', params.userId), limit(200))
          ).then((s) => s.docs.map((d) => d.data() as RegistrationRecord))
        : Promise.resolve([] as RegistrationRecord[]),
      params.userId
        ? getDocs(
            query(collection(db, 'quiz_sessions'), where('userId', '==', params.userId), limit(200))
          ).then((s) => s.docs.map((d) => d.data() as QuizSessionRecord))
        : Promise.resolve([] as QuizSessionRecord[]),
    ]);

    const myRegByQuiz = new Map(myRegs.map((r) => [r.quizId, r]));
    const mySessionByQuiz = new Map(mySessions.map((s) => [s.quizId, s]));

    const enriched: ParticipantQuizSummary[] = quizzes.map((q) => {
      const reg = myRegByQuiz.get(q.id);
      const session = mySessionByQuiz.get(q.id);
      return {
        ...q,
        registrationCount: typeof q.registeredCount === 'number' ? q.registeredCount : 0,
        isRegistered: Boolean(reg && reg.status === 'REGISTERED'),
        myRegistration: reg ?? null,
        mySessionStatus: session?.status ?? null,
        resultsPublished: q.resultApprovalStatus === 'APPROVED_PUBLISHED',
      };
    });

    return buildParticipantQuizFeed(enriched, { upcomingLimit, previousLimit });
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, 'quizzes');
  }
}

export async function registerForQuiz(
  quizId: string,
  user: PublicUser
): Promise<RegistrationRecord> {
  const db = getDbOrThrow();
  const regId = `${quizId}_${user.id}`;
  const quizRef = doc(db, 'quizzes', quizId);
  const regRef = doc(db, 'registrations', regId);
  const profileRef = doc(db, 'participants', user.id);

  try {
    return await runTransaction(db, async (tx) => {
      const [quizSnap, existingRegSnap, profileSnap] = await Promise.all([
        tx.get(quizRef),
        tx.get(regRef),
        tx.get(profileRef),
      ]);

      if (!quizSnap.exists()) {
        throw new ApiError('Quiz event not found.', 404);
      }
      const quiz = quizSnap.data() as QuizEvent;
      if (!['PUBLISHED', 'READY', 'LIVE'].includes(quiz.status) || !quiz.registrationOpen) {
        throw new ApiError('Registrations are currently closed for this quiz event.', 400);
      }

      if (existingRegSnap.exists()) {
        const existing = existingRegSnap.data() as RegistrationRecord;
        if (existing.status === 'REGISTERED') {
          throw new ApiError('You are already registered for this examination.', 409);
        }
      }

      const currentCount = typeof quiz.registeredCount === 'number' ? quiz.registeredCount : 0;
      if (currentCount >= quiz.participantCapacity) {
        throw new ApiError('This examination has reached its maximum participant capacity.', 400);
      }

      if (!profileSnap.exists()) {
        throw new ApiError(
          'Please complete your Participant Profile before registering for an examination.',
          400
        );
      }
      const profile = profileSnap.data() as ParticipantProfile;
      const now = Date.now();

      const reg: RegistrationRecord = {
        id: regId,
        quizId,
        userId: user.id,
        participantId: profile.participantId,
        fullName: profile.fullName,
        email: profile.email,
        mobileNumber: profile.mobileNumber,
        college: profile.college,
        batchYear: profile.batchYear,
        state: profile.state,
        ...(profile.studentId ? { studentId: profile.studentId } : {}),
        status: 'REGISTERED',
        registeredAt: now,
      };

      tx.set(regRef, stripUndefined({ ...reg, uid: user.id }));
      tx.update(quizRef, {
        registeredCount: currentCount + 1,
        updatedAt: now,
      });

      return reg;
    });
  } catch (err) {
    if (err instanceof ApiError) throw err;
    handleFirestoreError(err, OperationType.WRITE, `registrations/${regId}`);
  }
}

export async function getParticipantQuizResults(
  quizId: string,
  userId: string
): Promise<{
  quizTitle: string;
  publishedAt: number;
  myResult: QuizReportRecord['leaderboard'][number] | null;
  leaderboard: Array<Omit<QuizReportRecord['leaderboard'][number], 'integrityRiskLevel'>>;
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
  const db = getDbOrThrow();
  try {
    const [quiz, reportSnap, sessionsSnap] = await Promise.all([
      getQuizByIdOrThrow(quizId),
      getDoc(doc(db, 'quiz_reports', quizId)),
      getDocs(
        query(
          collection(db, 'quiz_sessions'),
          where('quizId', '==', quizId),
          where('userId', '==', userId),
          limit(1)
        )
      ),
    ]);

    const report = reportSnap.exists() ? (reportSnap.data() as QuizReportRecord) : null;
    if (
      quiz.resultApprovalStatus !== 'APPROVED_PUBLISHED' ||
      !report ||
      report.approvalStatus !== 'APPROVED_PUBLISHED'
    ) {
      throw new ApiError('Results have not been approved and published by the Administrator yet.', 403);
    }

    const session = !sessionsSnap.empty
      ? (sessionsSnap.docs[0].data() as QuizSessionRecord)
      : null;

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
      const [questionsWithKeys, responsesSnap, liveResponsesSnap] = await Promise.all([
        combineQuestionsWithKeys(quiz.id),
        getDocs(query(collection(db, 'responses'), where('sessionId', '==', session.id))),
        getDocs(
          query(
            collection(db, 'live_responses'),
            where('quizId', '==', quiz.id),
            where('userId', '==', userId)
          )
        ),
      ]);

      const respByQ = new Map<
        string,
        { selectedOptionIndex: number | null; awardedMarks: number }
      >();
      for (const d of responsesSnap.docs) {
        const r = d.data() as QuestionResponseRecord;
        respByQ.set(r.questionId, {
          selectedOptionIndex: r.selectedOriginalOptionIndex,
          awardedMarks: r.awardedMarks ?? 0,
        });
      }
      for (const d of liveResponsesSnap.docs) {
        const lr = d.data() as LiveResponseRecord;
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

    return {
      quizTitle: quiz.title,
      publishedAt: report.reviewedAt ?? report.preparedAt,
      myResult: quiz.config.showScoreAfterApproval ? myEntry : null,
      leaderboard: quiz.config.leaderboardEnabled
        ? report.leaderboard.map(({ integrityRiskLevel: _r, ...publicRow }) => publicRow)
        : [],
      answerReview,
    };
  } catch (err) {
    if (err instanceof ApiError) throw err;
    handleFirestoreError(err, OperationType.GET, `quiz_reports/${quizId}`);
  }
}

// ============================================================================
// QUIZ MASTER WORKSPACE, QUESTION CRUD & RESULTS PREPARATION
// ============================================================================

export async function listAssignedQuizzes(actor: PublicUser): Promise<AssignedQuizSummary[]> {
  const db = getDbOrThrow();
  try {
    const quizzes =
      actor.role === 'ADMIN'
        ? await withIndexFallback(
            async () => {
              const snap = await getDocs(
                query(collection(db, 'quizzes'), orderBy('updatedAt', 'desc'), limit(100))
              );
              return snap.docs.map((d) => d.data() as QuizEvent);
            },
            async () => {
              const snap = await getDocs(query(collection(db, 'quizzes'), limit(100)));
              return snap.docs
                .map((d) => d.data() as QuizEvent)
                .sort((a, b) => b.updatedAt - a.updatedAt);
            }
          )
        : await withIndexFallback(
            async () => {
              const snap = await getDocs(
                query(
                  collection(db, 'quizzes'),
                  where('assignedQuizMasterIds', 'array-contains', actor.id),
                  orderBy('updatedAt', 'desc'),
                  limit(100)
                )
              );
              return snap.docs.map((d) => d.data() as QuizEvent);
            },
            async () => {
              const snap = await getDocs(
                query(
                  collection(db, 'quizzes'),
                  where('assignedQuizMasterIds', 'array-contains', actor.id),
                  limit(100)
                )
              );
              return snap.docs
                .map((d) => d.data() as QuizEvent)
                .sort((a, b) => b.updatedAt - a.updatedAt);
            }
          );

    return await Promise.all(
      quizzes.map(async (quiz) => {
        const [questions, registrationCount, activeSessionCount, submittedCount, autoSubmittedCount] =
          await Promise.all([
            combineQuestionsWithKeys(quiz.id),
            typeof quiz.registeredCount === 'number'
              ? Promise.resolve(quiz.registeredCount)
              : safeCountQuery(
                  query(
                    collection(db, 'registrations'),
                    where('quizId', '==', quiz.id),
                    where('status', '==', 'REGISTERED')
                  )
                ),
            safeCountQuery(
              query(
                collection(db, 'quiz_sessions'),
                where('quizId', '==', quiz.id),
                where('status', '==', 'IN_PROGRESS')
              )
            ),
            safeCountQuery(
              query(
                collection(db, 'quiz_sessions'),
                where('quizId', '==', quiz.id),
                where('status', '==', 'SUBMITTED')
              )
            ),
            safeCountQuery(
              query(
                collection(db, 'quiz_sessions'),
                where('quizId', '==', quiz.id),
                where('status', '==', 'AUTO_SUBMITTED')
              )
            ),
          ]);
        return {
          ...quiz,
          questionCount: questions.length,
          registrationCount,
          activeSessionCount,
          submittedSessionCount: submittedCount + autoSubmittedCount,
          readiness: evaluateExamReadiness(quiz, questions),
        };
      })
    );
  } catch (err) {
    if (err instanceof ApiError) throw err;
    handleFirestoreError(err, OperationType.LIST, 'quizzes');
  }
}

export async function getQuizWorkspace(
  quizId: string,
  actor: PublicUser
): Promise<QuizWorkspaceData> {
  const db = getDbOrThrow();
  const quiz = await getQuizByIdOrThrow(quizId);
  assertQuizMasterOrAdminAccess(quiz, actor);

  try {
    const [questions, registrations, sessions, integritySummaries, reportSnap] = await Promise.all([
      combineQuestionsWithKeys(quiz.id),
      listRegistrationsByQuiz(quiz.id),
      listSessionsByQuiz(quiz.id),
      buildIntegritySummariesForQuiz(quiz),
      getDoc(doc(db, 'quiz_reports', quiz.id)),
    ]);

    return {
      quiz,
      questions,
      readiness: evaluateExamReadiness(quiz, questions),
      registrations,
      sessions,
      integritySummaries,
      report: reportSnap.exists() ? (reportSnap.data() as QuizReportRecord) : null,
    };
  } catch (err) {
    if (err instanceof ApiError) throw err;
    handleFirestoreError(err, OperationType.GET, `quizzes/${quizId}`);
  }
}

export async function updateQuizConfig(
  quizId: string,
  payload: {
    title?: string;
    instructions?: string;
    config?: Omit<Partial<ExaminationConfig>, 'scoring' | 'integrityPolicy'> & {
      scoring?: Partial<ExaminationConfig['scoring']>;
      integrityPolicy?: Partial<ExaminationConfig['integrityPolicy']>;
    };
  },
  actor: PublicUser
): Promise<{ quiz: QuizEvent; readiness: ReadinessResult }> {
  const db = getDbOrThrow();
  const quiz = await getQuizByIdOrThrow(quizId);
  assertQuizMasterOrAdminAccess(quiz, actor);

  const incomingConfig = payload.config ?? {};
  const incomingScoring = incomingConfig.scoring ?? ({} as Partial<ExaminationConfig['scoring']>);
  const incomingIntegrity =
    incomingConfig.integrityPolicy ?? ({} as Partial<ExaminationConfig['integrityPolicy']>);

  const totalDurationSeconds =
    Number(incomingConfig.totalDurationSeconds) >= 60
      ? Math.floor(Number(incomingConfig.totalDurationSeconds))
      : quiz.config.totalDurationSeconds;

  const updatedConfig: ExaminationConfig = {
    ...quiz.config,
    mode:
      incomingConfig.mode === 'SYNCHRONIZED' || incomingConfig.mode === 'INDIVIDUAL'
        ? incomingConfig.mode
        : quiz.config.mode,
    totalDurationSeconds,
    defaultQuestionTimerSeconds:
      Number(incomingConfig.defaultQuestionTimerSeconds) >= 10
        ? Math.floor(Number(incomingConfig.defaultQuestionTimerSeconds))
        : quiz.config.defaultQuestionTimerSeconds,
    randomizeQuestions:
      typeof incomingConfig.randomizeQuestions === 'boolean'
        ? incomingConfig.randomizeQuestions
        : quiz.config.randomizeQuestions,
    randomizeOptions:
      typeof incomingConfig.randomizeOptions === 'boolean'
        ? incomingConfig.randomizeOptions
        : quiz.config.randomizeOptions,
    allowRevisiting:
      typeof incomingConfig.allowRevisiting === 'boolean'
        ? incomingConfig.allowRevisiting
        : quiz.config.allowRevisiting,
    autoSubmitOnDeadline:
      typeof incomingConfig.autoSubmitOnDeadline === 'boolean'
        ? incomingConfig.autoSubmitOnDeadline
        : quiz.config.autoSubmitOnDeadline,
    answerDisclosurePolicy:
      incomingConfig.answerDisclosurePolicy === 'NEVER' ||
      incomingConfig.answerDisclosurePolicy === 'AFTER_RESULT_APPROVAL' ||
      incomingConfig.answerDisclosurePolicy === 'IMMEDIATE_AFTER_SUBMISSION'
        ? incomingConfig.answerDisclosurePolicy
        : quiz.config.answerDisclosurePolicy,
    showScoreAfterApproval:
      typeof incomingConfig.showScoreAfterApproval === 'boolean'
        ? incomingConfig.showScoreAfterApproval
        : quiz.config.showScoreAfterApproval,
    showLiveLeaderboard:
      typeof incomingConfig.showLiveLeaderboard === 'boolean'
        ? incomingConfig.showLiveLeaderboard
        : quiz.config.showLiveLeaderboard,
    leaderboardEnabled:
      typeof incomingConfig.leaderboardEnabled === 'boolean'
        ? incomingConfig.leaderboardEnabled
        : quiz.config.leaderboardEnabled,
    tieBreakers: Array.isArray(incomingConfig.tieBreakers)
      ? incomingConfig.tieBreakers
      : quiz.config.tieBreakers,
    scoring: {
      ...quiz.config.scoring,
      defaultCorrectMarks:
        Number(incomingScoring.defaultCorrectMarks) > 0
          ? Number(incomingScoring.defaultCorrectMarks)
          : quiz.config.scoring.defaultCorrectMarks,
      defaultIncorrectMarks:
        typeof incomingScoring.defaultIncorrectMarks === 'number'
          ? incomingScoring.defaultIncorrectMarks
          : quiz.config.scoring.defaultIncorrectMarks,
      negativeMarkingEnabled:
        typeof incomingScoring.negativeMarkingEnabled === 'boolean'
          ? incomingScoring.negativeMarkingEnabled
          : quiz.config.scoring.negativeMarkingEnabled,
      negativeMarkValue:
        Number(incomingScoring.negativeMarkValue) >= 0
          ? Number(incomingScoring.negativeMarkValue)
          : quiz.config.scoring.negativeMarkValue,
      timeBonusEnabled:
        typeof incomingScoring.timeBonusEnabled === 'boolean'
          ? incomingScoring.timeBonusEnabled
          : quiz.config.scoring.timeBonusEnabled,
      timeBonusFormula: 'LINEAR_DECAY',
      minScoreLimit:
        incomingScoring.minScoreLimit === null
          ? null
          : Number.isFinite(Number(incomingScoring.minScoreLimit))
            ? Number(incomingScoring.minScoreLimit)
            : quiz.config.scoring.minScoreLimit,
      maxScoreLimit:
        incomingScoring.maxScoreLimit === null
          ? null
          : Number.isFinite(Number(incomingScoring.maxScoreLimit))
            ? Number(incomingScoring.maxScoreLimit)
            : quiz.config.scoring.maxScoreLimit,
    },
    integrityPolicy: {
      ...quiz.config.integrityPolicy,
      requireFullscreen:
        typeof incomingIntegrity.requireFullscreen === 'boolean'
          ? incomingIntegrity.requireFullscreen
          : quiz.config.integrityPolicy.requireFullscreen,
      warningThreshold:
        Number(incomingIntegrity.warningThreshold) > 0
          ? Number(incomingIntegrity.warningThreshold)
          : quiz.config.integrityPolicy.warningThreshold,
      suspiciousThreshold:
        Number(incomingIntegrity.suspiciousThreshold) > 0
          ? Number(incomingIntegrity.suspiciousThreshold)
          : quiz.config.integrityPolicy.suspiciousThreshold,
      criticalThreshold:
        Number(incomingIntegrity.criticalThreshold) > 0
          ? Number(incomingIntegrity.criticalThreshold)
          : quiz.config.integrityPolicy.criticalThreshold,
      restrictCopyPaste:
        typeof incomingIntegrity.restrictCopyPaste === 'boolean'
          ? incomingIntegrity.restrictCopyPaste
          : quiz.config.integrityPolicy.restrictCopyPaste,
      enableDynamicWatermark:
        typeof incomingIntegrity.enableDynamicWatermark === 'boolean'
          ? incomingIntegrity.enableDynamicWatermark
          : quiz.config.integrityPolicy.enableDynamicWatermark,
    },
  };

  const now = Date.now();
  const nextTitle =
    typeof payload.title === 'string' && payload.title.trim().length >= 3
      ? payload.title.trim()
      : quiz.title;
  const nextInstructions =
    typeof payload.instructions === 'string' ? payload.instructions.trim() : quiz.instructions;
  const nextStatus = quiz.status === 'DRAFT' ? 'PREPARATION' : quiz.status;
  const nextDurationMinutes = Math.max(1, Math.round(totalDurationSeconds / 60));

  try {
    await updateDoc(
      doc(db, 'quizzes', quiz.id),
      stripUndefined({
        title: nextTitle,
        instructions: nextInstructions,
        durationMinutes: nextDurationMinutes,
        status: nextStatus,
        config: updatedConfig,
        updatedAt: now,
      })
    );

    const updated: QuizEvent = {
      ...quiz,
      title: nextTitle,
      instructions: nextInstructions,
      durationMinutes: nextDurationMinutes,
      status: nextStatus,
      config: updatedConfig,
      updatedAt: now,
    };

    await appendAuditLog({
      actorId: actor.id,
      actorName: actor.fullName,
      actorRole: actor.role,
      action: 'EXAM_CONFIG_UPDATED',
      targetType: 'QUIZ',
      targetId: updated.id,
      summary: `Updated examination configuration for "${updated.title}" (${updated.config.mode} mode)`,
    });

    const questions = await combineQuestionsWithKeys(updated.id);
    return { quiz: updated, readiness: evaluateExamReadiness(updated, questions) };
  } catch (err) {
    if (err instanceof ApiError) throw err;
    handleFirestoreError(err, OperationType.UPDATE, `quizzes/${quiz.id}`);
  }
}

export async function createQuestion(
  quiz: QuizEvent,
  payload: {
    stem: string;
    options: string[];
    correctOptionIndex: number;
    explanation?: string;
    imageUrl?: string;
    marks?: number;
    timerSeconds?: number;
    category?: string;
  },
  actor: PublicUser
): Promise<QuestionWithKey> {
  const db = getDbOrThrow();
  assertQuizMasterOrAdminAccess(quiz, actor);

  const stem = typeof payload.stem === 'string' ? payload.stem.trim() : '';
  if (stem.length < 3) throw new ApiError('Question text must be at least 3 characters.', 400);

  const cleanOptions = Array.isArray(payload.options)
    ? payload.options.map((o) => (typeof o === 'string' ? o.trim() : ''))
    : [];
  if (cleanOptions.length < 2 || cleanOptions.some((o) => !o)) {
    throw new ApiError('Provide at least 2 non-empty answer options.', 400);
  }

  const correctIdx = Number(payload.correctOptionIndex);
  if (!Number.isInteger(correctIdx) || correctIdx < 0 || correctIdx >= cleanOptions.length) {
    throw new ApiError('Select a valid correct answer option.', 400);
  }

  let safeImageUrl: string | undefined;
  if (typeof payload.imageUrl === 'string' && payload.imageUrl.trim()) {
    const parsed = parseAndValidateFlyerUrl(payload.imageUrl);
    if (!parsed.isValid) {
      throw new ApiError(`Question image URL error: ${parsed.error}`, 400);
    }
    safeImageUrl = parsed.displayUrl;
  }

  try {
    const existingCount = await safeCountQuery(
      query(collection(db, 'questions'), where('quizId', '==', quiz.id))
    );
    const now = Date.now();
    const questionId = genId('q');

    const question: QuestionPublic = {
      id: questionId,
      quizId: quiz.id,
      orderIndex: existingCount,
      stem,
      options: cleanOptions,
      ...(safeImageUrl ? { imageUrl: safeImageUrl } : {}),
      marks: Number(payload.marks) > 0 ? Number(payload.marks) : quiz.config.scoring.defaultCorrectMarks,
      timerSeconds:
        Number(payload.timerSeconds) >= 10
          ? Math.floor(Number(payload.timerSeconds))
          : quiz.config.defaultQuestionTimerSeconds,
      category: typeof payload.category === 'string' ? payload.category.trim() : quiz.category,
      createdBy: actor.id,
      createdAt: now,
      updatedAt: now,
    };

    const answerKey: AnswerKeyRecord = {
      id: questionId,
      quizId: quiz.id,
      questionId,
      correctOptionIndex: correctIdx,
      explanation: typeof payload.explanation === 'string' ? payload.explanation.trim() : '',
      updatedBy: actor.id,
      updatedAt: now,
    };

    const batch = writeBatch(db);
    batch.set(doc(db, 'questions', questionId), stripUndefined(question));
    batch.set(doc(db, 'answer_keys', questionId), stripUndefined(answerKey));
    batch.update(
      doc(db, 'quizzes', quiz.id),
      stripUndefined({
        ...(quiz.status === 'DRAFT' ? { status: 'PREPARATION' } : {}),
        questionCount: existingCount + 1,
        updatedAt: now,
      })
    );
    await batch.commit();

    return {
      ...question,
      correctOptionIndex: answerKey.correctOptionIndex,
      explanation: answerKey.explanation,
    };
  } catch (err) {
    if (err instanceof ApiError) throw err;
    handleFirestoreError(err, OperationType.WRITE, `questions`);
  }
}

export async function updateQuestion(
  quiz: QuizEvent,
  questionId: string,
  payload: {
    stem?: string;
    options?: string[];
    correctOptionIndex?: number;
    explanation?: string;
    imageUrl?: string;
    marks?: number;
    timerSeconds?: number;
    category?: string;
  },
  actor: PublicUser
): Promise<QuestionWithKey> {
  const db = getDbOrThrow();
  assertQuizMasterOrAdminAccess(quiz, actor);

  try {
    const [qSnap, kSnap] = await Promise.all([
      getDoc(doc(db, 'questions', questionId)),
      getDoc(doc(db, 'answer_keys', questionId)),
    ]);

    if (!qSnap.exists()) throw new ApiError('Question not found.', 404);
    const existingQ = qSnap.data() as QuestionPublic;
    if (existingQ.quizId !== quiz.id) throw new ApiError('Question not found.', 404);
    const existingKey = kSnap.exists() ? (kSnap.data() as AnswerKeyRecord) : null;

    const cleanOptions = Array.isArray(payload.options)
      ? payload.options.map((o) => (typeof o === 'string' ? o.trim() : ''))
      : existingQ.options;
    if (cleanOptions.length < 2 || cleanOptions.some((o) => !o)) {
      throw new ApiError('Provide at least 2 non-empty answer options.', 400);
    }

    const correctIdx =
      payload.correctOptionIndex !== undefined
        ? Number(payload.correctOptionIndex)
        : existingKey?.correctOptionIndex ?? 0;
    if (!Number.isInteger(correctIdx) || correctIdx < 0 || correctIdx >= cleanOptions.length) {
      throw new ApiError('Invalid correct answer option index.', 400);
    }

    let safeImageUrl: string | undefined = existingQ.imageUrl;
    if (typeof payload.imageUrl === 'string') {
      if (!payload.imageUrl.trim()) {
        safeImageUrl = undefined;
      } else {
        const parsed = parseAndValidateFlyerUrl(payload.imageUrl);
        if (!parsed.isValid) {
          throw new ApiError(`Question image URL error: ${parsed.error}`, 400);
        }
        safeImageUrl = parsed.displayUrl;
      }
    }

    const now = Date.now();
    const updatedQ: QuestionPublic = {
      ...existingQ,
      stem:
        typeof payload.stem === 'string' && payload.stem.trim().length >= 3
          ? payload.stem.trim()
          : existingQ.stem,
      options: cleanOptions,
      ...(safeImageUrl ? { imageUrl: safeImageUrl } : {}),
      marks: Number(payload.marks) > 0 ? Number(payload.marks) : existingQ.marks,
      timerSeconds:
        Number(payload.timerSeconds) >= 10
          ? Math.floor(Number(payload.timerSeconds))
          : existingQ.timerSeconds,
      category: typeof payload.category === 'string' ? payload.category.trim() : existingQ.category,
      updatedAt: now,
    };
    if (!safeImageUrl) {
      delete updatedQ.imageUrl;
    }

    const updatedKey: AnswerKeyRecord = {
      id: existingQ.id,
      quizId: quiz.id,
      questionId: existingQ.id,
      correctOptionIndex: correctIdx,
      explanation:
        typeof payload.explanation === 'string'
          ? payload.explanation.trim()
          : existingKey?.explanation ?? '',
      updatedBy: actor.id,
      updatedAt: now,
    };

    const batch = writeBatch(db);
    batch.set(doc(db, 'questions', existingQ.id), stripUndefined(updatedQ));
    batch.set(doc(db, 'answer_keys', existingQ.id), stripUndefined(updatedKey));
    await batch.commit();

    return {
      ...updatedQ,
      correctOptionIndex: updatedKey.correctOptionIndex,
      explanation: updatedKey.explanation,
    };
  } catch (err) {
    if (err instanceof ApiError) throw err;
    handleFirestoreError(err, OperationType.UPDATE, `questions/${questionId}`);
  }
}

export async function duplicateQuestion(
  quiz: QuizEvent,
  questionId: string,
  actor: PublicUser
): Promise<QuestionWithKey> {
  const db = getDbOrThrow();
  assertQuizMasterOrAdminAccess(quiz, actor);

  try {
    const [qSnap, kSnap, existingCount] = await Promise.all([
      getDoc(doc(db, 'questions', questionId)),
      getDoc(doc(db, 'answer_keys', questionId)),
      safeCountQuery(query(collection(db, 'questions'), where('quizId', '==', quiz.id))),
    ]);

    if (!qSnap.exists() || !kSnap.exists()) {
      throw new ApiError('Question not found.', 404);
    }
    const srcQ = qSnap.data() as QuestionPublic;
    const srcKey = kSnap.data() as AnswerKeyRecord;
    if (srcQ.quizId !== quiz.id) throw new ApiError('Question not found.', 404);

    const now = Date.now();
    const newId = genId('q');

    const dupQ: QuestionPublic = {
      ...srcQ,
      id: newId,
      stem: `${srcQ.stem} (Copy)`,
      orderIndex: existingCount,
      createdBy: actor.id,
      createdAt: now,
      updatedAt: now,
    };
    const dupKey: AnswerKeyRecord = {
      ...srcKey,
      id: newId,
      questionId: newId,
      updatedBy: actor.id,
      updatedAt: now,
    };

    const batch = writeBatch(db);
    batch.set(doc(db, 'questions', newId), stripUndefined(dupQ));
    batch.set(doc(db, 'answer_keys', newId), stripUndefined(dupKey));
    batch.update(doc(db, 'quizzes', quiz.id), {
      questionCount: existingCount + 1,
      updatedAt: now,
    });
    await batch.commit();

    return {
      ...dupQ,
      correctOptionIndex: dupKey.correctOptionIndex,
      explanation: dupKey.explanation,
    };
  } catch (err) {
    if (err instanceof ApiError) throw err;
    handleFirestoreError(err, OperationType.WRITE, `questions/${questionId}`);
  }
}

export async function deleteQuestion(
  quiz: QuizEvent,
  questionId: string,
  actor: PublicUser
): Promise<void> {
  const db = getDbOrThrow();
  assertQuizMasterOrAdminAccess(quiz, actor);

  try {
    const qSnap = await getDoc(doc(db, 'questions', questionId));
    if (!qSnap.exists()) throw new ApiError('Question not found.', 404);
    const existingQ = qSnap.data() as QuestionPublic;
    if (existingQ.quizId !== quiz.id) throw new ApiError('Question not found.', 404);

    const remaining = (await listQuestionsByQuiz(quiz.id)).filter((q) => q.id !== questionId);
    const batch = writeBatch(db);
    batch.delete(doc(db, 'questions', questionId));
    batch.delete(doc(db, 'answer_keys', questionId));
    const now = Date.now();
    for (let i = 0; i < remaining.length; i += 1) {
      if (remaining[i].orderIndex !== i) {
        batch.update(doc(db, 'questions', remaining[i].id), {
          orderIndex: i,
          updatedAt: now,
        });
      }
    }
    batch.update(doc(db, 'quizzes', quiz.id), {
      questionCount: remaining.length,
      updatedAt: now,
    });
    await batch.commit();
  } catch (err) {
    if (err instanceof ApiError) throw err;
    handleFirestoreError(err, OperationType.DELETE, `questions/${questionId}`);
  }
}

export async function reorderQuestions(
  quiz: QuizEvent,
  questionIds: string[],
  actor: PublicUser
): Promise<QuestionWithKey[]> {
  const db = getDbOrThrow();
  assertQuizMasterOrAdminAccess(quiz, actor);

  try {
    const existing = await listQuestionsByQuiz(quiz.id);
    const byId = new Map(existing.map((q) => [q.id, q]));
    const now = Date.now();
    const reordered: QuestionPublic[] = [];

    let idx = 0;
    for (const id of questionIds) {
      const q = byId.get(id);
      if (q) {
        if (q.orderIndex !== idx) {
          reordered.push({ ...q, orderIndex: idx, updatedAt: now });
        }
        byId.delete(id);
        idx += 1;
      }
    }
    for (const remainingQ of byId.values()) {
      if (remainingQ.orderIndex !== idx) {
        reordered.push({ ...remainingQ, orderIndex: idx, updatedAt: now });
      }
      idx += 1;
    }

    if (reordered.length > 0) {
      await commitSetsInBatches(
        db,
        reordered.map((q) => ({ ref: doc(db, 'questions', q.id), data: q as unknown as DocumentData }))
      );
    }
    return combineQuestionsWithKeys(quiz.id);
  } catch (err) {
    if (err instanceof ApiError) throw err;
    handleFirestoreError(err, OperationType.UPDATE, `questions?quizId=${quiz.id}`);
  }
}

// ============================================================================
// QUESTION BANK MANAGEMENT
// ============================================================================

export async function listQuestionBankPage(
  filters: {
    subject?: string;
    category?: string;
    search?: string;
    limit?: number;
    cursor?: string | null;
  },
  actor: PublicUser
): Promise<PaginatedResponse<QuestionBankItem>> {
  const db = getDbOrThrow();
  const pageLimit = Math.max(1, Math.min(200, filters.limit ?? 25));
  const cursor = filters.cursor ?? null;
  const subject = filters.subject?.trim();
  const category = filters.category?.trim();
  const search = filters.search?.trim().toLowerCase();

  const applyFilters = (baseQuery: Query<DocumentData>): Query<DocumentData> => {
    let q = baseQuery;
    if (subject) q = query(q, where('subject', '==', subject));
    if (category) q = query(q, where('category', '==', category));
    return q;
  };

  try {
    const fetchItems = async (fetchCap: number, useCursor: boolean): Promise<PaginatedResponse<QuestionBankItem>> => {
      const cursorSnap =
        useCursor && cursor ? await getDoc(doc(db, 'question_bank', cursor)) : null;
      const cursorUpdatedAt =
        cursorSnap && cursorSnap.exists() ? (cursorSnap.data() as QuestionBankItem).updatedAt : null;

      if (actor.role === 'ADMIN') {
        return withIndexFallback(
          async () => {
            let q = query(
              applyFilters(collection(db, 'question_bank')),
              orderBy('updatedAt', 'desc'),
              orderBy(documentId(), 'desc')
            );
            if (cursor && cursorUpdatedAt !== null) {
              q = query(q, startAfter(cursorUpdatedAt, cursor));
            }
            const snap = await getDocs(query(q, limit(fetchCap + 1)));
            const hasMore = snap.docs.length > fetchCap;
            const items = snap.docs.slice(0, fetchCap).map((d) => d.data() as QuestionBankItem);
            return {
              items,
              nextCursor: hasMore && items.length > 0 ? items[items.length - 1].id : null,
              hasMore,
            };
          },
          async () => {
            const snap = await getDocs(query(applyFilters(collection(db, 'question_bank')), limit(200)));
            const sorted = snap.docs
              .map((d) => d.data() as QuestionBankItem)
              .sort((a, b) => b.updatedAt - a.updatedAt || b.id.localeCompare(a.id));
            return paginateArray(sorted, fetchCap, useCursor ? cursor : null);
          }
        );
      }

      return withIndexFallback(
        async () => {
          let ownQuery = query(
            applyFilters(query(collection(db, 'question_bank'), where('ownerId', '==', actor.id))),
            orderBy('updatedAt', 'desc'),
            orderBy(documentId(), 'desc')
          );
          let sharedQuery = query(
            applyFilters(
              query(collection(db, 'question_bank'), where('isSharedWithCouncil', '==', true))
            ),
            orderBy('updatedAt', 'desc'),
            orderBy(documentId(), 'desc')
          );
          if (cursor && cursorUpdatedAt !== null) {
            ownQuery = query(ownQuery, startAfter(cursorUpdatedAt, cursor));
            sharedQuery = query(sharedQuery, startAfter(cursorUpdatedAt, cursor));
          }
          const [ownSnap, sharedSnap] = await Promise.all([
            getDocs(query(ownQuery, limit(fetchCap + 1))),
            getDocs(query(sharedQuery, limit(fetchCap + 1))),
          ]);
          const mergedMap = new Map<string, QuestionBankItem>();
          for (const d of [...ownSnap.docs, ...sharedSnap.docs]) {
            const data = d.data() as QuestionBankItem;
            mergedMap.set(data.id, data);
          }
          const sorted = Array.from(mergedMap.values()).sort(
            (a, b) => b.updatedAt - a.updatedAt || b.id.localeCompare(a.id)
          );
          const items = sorted.slice(0, fetchCap);
          const hasMore =
            sorted.length > fetchCap ||
            ownSnap.docs.length > fetchCap ||
            sharedSnap.docs.length > fetchCap;
          return {
            items,
            nextCursor: hasMore && items.length > 0 ? items[items.length - 1].id : null,
            hasMore,
          };
        },
        async () => {
          const [ownSnap, sharedSnap] = await Promise.all([
            getDocs(query(collection(db, 'question_bank'), where('ownerId', '==', actor.id), limit(200))),
            getDocs(
              query(
                collection(db, 'question_bank'),
                where('isSharedWithCouncil', '==', true),
                limit(200)
              )
            ),
          ]);
          const mergedMap = new Map<string, QuestionBankItem>();
          for (const d of [...ownSnap.docs, ...sharedSnap.docs]) {
            const data = d.data() as QuestionBankItem;
            if (subject && data.subject !== subject) continue;
            if (category && data.category !== category) continue;
            mergedMap.set(data.id, data);
          }
          const sorted = Array.from(mergedMap.values()).sort(
            (a, b) => b.updatedAt - a.updatedAt || b.id.localeCompare(a.id)
          );
          return paginateArray(sorted, fetchCap, useCursor ? cursor : null);
        }
      );
    };

    if (!search) {
      return await fetchItems(pageLimit, true);
    }

    const pool = await fetchItems(200, false);
    const matched = pool.items.filter(
      (item) =>
        item.stem.toLowerCase().includes(search) ||
        item.subject.toLowerCase().includes(search) ||
        item.category.toLowerCase().includes(search)
    );
    return {
      items: matched.slice(0, pageLimit),
      nextCursor: null,
      hasMore: false,
    };
  } catch (err) {
    if (err instanceof ApiError) throw err;
    handleFirestoreError(err, OperationType.LIST, 'question_bank');
  }
}

export async function createQuestionBankItem(
  payload: {
    subject?: string;
    category?: string;
    stem: string;
    options: string[];
    correctOptionIndex: number;
    explanation?: string;
    imageUrl?: string;
    defaultMarks?: number;
    defaultTimerSeconds?: number;
    isSharedWithCouncil?: boolean;
  },
  actor: PublicUser
): Promise<QuestionBankItem> {
  const db = getDbOrThrow();

  if (typeof payload.stem !== 'string' || payload.stem.trim().length < 3) {
    throw new ApiError('Question stem is required.', 400);
  }
  if (!Array.isArray(payload.options) || payload.options.length < 2) {
    throw new ApiError('Provide at least 2 options.', 400);
  }
  const cleanOptions = payload.options.map((o) => (typeof o === 'string' ? o.trim() : ''));
  if (cleanOptions.some((o) => !o)) {
    throw new ApiError('All options must be non-empty.', 400);
  }
  const correctIdx = Number(payload.correctOptionIndex);
  if (!Number.isInteger(correctIdx) || correctIdx < 0 || correctIdx >= cleanOptions.length) {
    throw new ApiError('Invalid correct option index.', 400);
  }

  let safeImageUrl: string | undefined;
  if (typeof payload.imageUrl === 'string' && payload.imageUrl.trim()) {
    const parsed = parseAndValidateFlyerUrl(payload.imageUrl);
    if (!parsed.isValid) throw new ApiError(parsed.error ?? 'Invalid image URL.', 400);
    safeImageUrl = parsed.displayUrl;
  }

  const now = Date.now();
  const id = genId('qb');
  const item: QuestionBankItem = {
    id,
    subject:
      typeof payload.subject === 'string' && payload.subject.trim()
        ? payload.subject.trim()
        : 'General Medicine',
    category:
      typeof payload.category === 'string' && payload.category.trim()
        ? payload.category.trim()
        : 'Clinical',
    stem: payload.stem.trim(),
    options: cleanOptions,
    correctOptionIndex: correctIdx,
    explanation: typeof payload.explanation === 'string' ? payload.explanation.trim() : '',
    ...(safeImageUrl ? { imageUrl: safeImageUrl } : {}),
    defaultMarks: Number(payload.defaultMarks) > 0 ? Number(payload.defaultMarks) : 4,
    defaultTimerSeconds:
      Number(payload.defaultTimerSeconds) >= 10
        ? Math.floor(Number(payload.defaultTimerSeconds))
        : 45,
    ownerId: actor.id,
    ownerName: actor.fullName,
    isSharedWithCouncil: Boolean(payload.isSharedWithCouncil),
    createdAt: now,
    updatedAt: now,
  };

  try {
    await setDoc(doc(db, 'question_bank', id), stripUndefined(item));
    return item;
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, `question_bank/${id}`);
  }
}

export async function deleteQuestionBankItem(itemId: string, actor: PublicUser): Promise<void> {
  const db = getDbOrThrow();
  try {
    const snap = await getDoc(doc(db, 'question_bank', itemId));
    if (!snap.exists()) throw new ApiError('Question bank item not found.', 404);
    const item = snap.data() as QuestionBankItem;
    if (actor.role !== 'ADMIN' && item.ownerId !== actor.id) {
      throw new ApiError('Only the question owner or Administrator can delete this bank item.', 403);
    }
    await deleteDoc(doc(db, 'question_bank', itemId));
  } catch (err) {
    if (err instanceof ApiError) throw err;
    handleFirestoreError(err, OperationType.DELETE, `question_bank/${itemId}`);
  }
}

export async function importQuestionBankItems(
  items: Array<Record<string, unknown>>,
  actor: PublicUser
): Promise<{ importedCount: number; items: QuestionBankItem[] }> {
  const db = getDbOrThrow();
  if (!Array.isArray(items) || items.length === 0 || items.length > 200) {
    throw new ApiError('Provide a JSON array of 1 to 200 question items.', 400);
  }

  const created: QuestionBankItem[] = [];
  const now = Date.now();
  for (const raw of items) {
    if (
      !raw ||
      typeof raw.stem !== 'string' ||
      raw.stem.trim().length < 3 ||
      !Array.isArray(raw.options) ||
      raw.options.length < 2
    ) {
      continue;
    }
    const cleanOptions = raw.options.map((o) => (typeof o === 'string' ? o.trim() : ''));
    if (cleanOptions.some((o) => !o)) continue;
    const idx = Number(raw.correctOptionIndex);
    if (!Number.isInteger(idx) || idx < 0 || idx >= cleanOptions.length) continue;

    created.push({
      id: genId('qb'),
      subject:
        typeof raw.subject === 'string' && raw.subject.trim() ? raw.subject.trim() : 'General',
      category:
        typeof raw.category === 'string' && raw.category.trim() ? raw.category.trim() : 'Imported',
      stem: raw.stem.trim(),
      options: cleanOptions,
      correctOptionIndex: idx,
      explanation: typeof raw.explanation === 'string' ? raw.explanation.trim() : '',
      defaultMarks: Number(raw.defaultMarks) > 0 ? Number(raw.defaultMarks) : 4,
      defaultTimerSeconds:
        Number(raw.defaultTimerSeconds) >= 10 ? Math.floor(Number(raw.defaultTimerSeconds)) : 45,
      ownerId: actor.id,
      ownerName: actor.fullName,
      isSharedWithCouncil: Boolean(raw.isSharedWithCouncil),
      createdAt: now,
      updatedAt: now,
    });
  }

  try {
    if (created.length > 0) {
      await commitSetsInBatches(
        db,
        created.map((item) => ({
          ref: doc(db, 'question_bank', item.id),
          data: item as unknown as DocumentData,
        }))
      );
    }
    return { importedCount: created.length, items: created };
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, 'question_bank');
  }
}

export async function importBankItemsToQuiz(
  quizId: string,
  bankItemIds: string[],
  actor: PublicUser
): Promise<{ importedCount: number; questions: QuestionWithKey[] }> {
  const db = getDbOrThrow();
  const quiz = await getQuizByIdOrThrow(quizId);
  assertQuizMasterOrAdminAccess(quiz, actor);

  if (!Array.isArray(bankItemIds) || bankItemIds.length === 0) {
    throw new ApiError('Select at least one question from the Question Bank.', 400);
  }

  try {
    const [existingCount, bankSnaps] = await Promise.all([
      safeCountQuery(query(collection(db, 'questions'), where('quizId', '==', quiz.id))),
      Promise.all(bankItemIds.map((bid) => getDoc(doc(db, 'question_bank', bid)))),
    ]);

    let nextOrder = existingCount;
    const now = Date.now();
    const entries: Array<{ ref: ReturnType<typeof doc>; data: DocumentData }> = [];
    let importedCount = 0;

    for (const snap of bankSnaps) {
      if (!snap.exists()) continue;
      const item = snap.data() as QuestionBankItem;
      const canAccess =
        actor.role === 'ADMIN' || item.ownerId === actor.id || item.isSharedWithCouncil;
      if (!canAccess) continue;

      const questionId = genId('q');
      const q: QuestionPublic = {
        id: questionId,
        quizId: quiz.id,
        orderIndex: nextOrder,
        stem: item.stem,
        options: [...item.options],
        ...(item.imageUrl ? { imageUrl: item.imageUrl } : {}),
        marks: item.defaultMarks,
        timerSeconds: item.defaultTimerSeconds,
        category: item.category,
        createdBy: actor.id,
        createdAt: now,
        updatedAt: now,
      };
      const k: AnswerKeyRecord = {
        id: questionId,
        quizId: quiz.id,
        questionId,
        correctOptionIndex: item.correctOptionIndex,
        explanation: item.explanation,
        updatedBy: actor.id,
        updatedAt: now,
      };

      entries.push({ ref: doc(db, 'questions', questionId), data: q as unknown as DocumentData });
      entries.push({ ref: doc(db, 'answer_keys', questionId), data: k as unknown as DocumentData });
      nextOrder += 1;
      importedCount += 1;
    }

    if (entries.length > 0) {
      await commitSetsInBatches(db, entries);
      await updateDoc(doc(db, 'quizzes', quiz.id), {
        questionCount: existingCount + importedCount,
        ...(quiz.status === 'DRAFT' ? { status: 'PREPARATION' } : {}),
        updatedAt: now,
      });
    }

    return {
      importedCount,
      questions: await combineQuestionsWithKeys(quiz.id),
    };
  } catch (err) {
    if (err instanceof ApiError) throw err;
    handleFirestoreError(err, OperationType.WRITE, `questions?quizId=${quizId}`);
  }
}

// ============================================================================
// EXAM CONTROL, RESULTS PREPARATION & CSV EXPORT
// ============================================================================

export async function controlQuiz(
  quizId: string,
  action: 'MARK_READY' | 'START' | 'PAUSE' | 'RESUME' | 'SYNC_NEXT_QUESTION' | 'END',
  actor: PublicUser
): Promise<{ quiz: QuizEvent; readiness?: ReadinessResult }> {
  const db = getDbOrThrow();
  const quiz = await getQuizByIdOrThrow(quizId);
  assertQuizMasterOrAdminAccess(quiz, actor);

  const now = Date.now();
  const questions = await combineQuestionsWithKeys(quiz.id);

  const toLivePayload = (state: LiveQuizSessionState) => ({
    ...state,
    isPaused: state.status === 'PAUSED',
    answersLocked: state.responsesLocked,
    leaderboardVisible: state.displayLeaderboard,
  });

  const getOrInitLiveState = async (q: QuizEvent): Promise<LiveQuizSessionState> => {
    const snap = await getDoc(doc(db, 'live_sessions', q.id));
    if (snap.exists()) return snap.data() as LiveQuizSessionState;
    return createInitialLiveState(
      q.id,
      q.config.defaultQuestionTimerSeconds,
      q.config.showLiveLeaderboard
    );
  };

  try {
    if (action === 'MARK_READY') {
      const readiness = evaluateExamReadiness(quiz, questions);
      if (!readiness.isLaunchable) {
        throw new ApiError(
          'Examination cannot be marked Ready until all mandatory readiness checks pass.',
          400,
          { readiness }
        );
      }
      await updateDoc(doc(db, 'quizzes', quiz.id), { status: 'READY', updatedAt: now });
      const updated: QuizEvent = { ...quiz, status: 'READY', updatedAt: now };
      await appendAuditLog({
        actorId: actor.id,
        actorName: actor.fullName,
        actorRole: actor.role,
        action: 'QUIZ_STATUS_CHANGED',
        targetType: 'QUIZ',
        targetId: quiz.id,
        summary: `Marked examination "${quiz.title}" as READY`,
      });
      return { quiz: updated, readiness };
    }

    if (action === 'START') {
      const readiness = evaluateExamReadiness(quiz, questions);
      if (!readiness.isLaunchable) {
        throw new ApiError(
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
      await updateDoc(
        doc(db, 'quizzes', quiz.id),
        stripUndefined({
          status: 'LIVE',
          startedAt: updated.startedAt,
          pausedAt: null,
          config: nextConfig,
          updatedAt: now,
        })
      );

      if (updated.config.mode === 'SYNCHRONIZED') {
        const liveState = await getOrInitLiveState(updated);
        await setDoc(
          doc(db, 'live_sessions', updated.id),
          stripUndefined(
            toLivePayload({
              ...liveState,
              status: 'LIVE',
              stage: liveState.currentQuestionId ? liveState.stage : 'WAITING_ROOM',
              updatedAt: now,
            })
          )
        );
      }

      await appendAuditLog({
        actorId: actor.id,
        actorName: actor.fullName,
        actorRole: actor.role,
        action: 'EXAM_STARTED',
        targetType: 'QUIZ',
        targetId: quiz.id,
        summary: `Started examination "${quiz.title}" (${quiz.config.mode} mode)`,
      });
      return { quiz: updated, readiness };
    }

    if (action === 'PAUSE') {
      if (quiz.status !== 'LIVE') {
        throw new ApiError('Only a live examination can be paused.', 400);
      }
      await updateDoc(doc(db, 'quizzes', quiz.id), {
        status: 'PAUSED',
        pausedAt: now,
        updatedAt: now,
      });
      const updated: QuizEvent = { ...quiz, status: 'PAUSED', pausedAt: now, updatedAt: now };

      if (updated.config.mode === 'SYNCHRONIZED') {
        const liveState = await getOrInitLiveState(updated);
        await setDoc(
          doc(db, 'live_sessions', updated.id),
          stripUndefined(
            toLivePayload({
              ...liveState,
              status: 'PAUSED',
              timerStatus:
                liveState.timerStatus === 'RUNNING' ? 'PAUSED' : liveState.timerStatus,
              timerPausedRemainingMs:
                liveState.timerStatus === 'RUNNING' && liveState.questionDeadlineAt
                  ? Math.max(0, liveState.questionDeadlineAt - now)
                  : liveState.timerPausedRemainingMs,
              questionDeadlineAt: null,
              updatedAt: now,
            })
          )
        );
      }

      await appendAuditLog({
        actorId: actor.id,
        actorName: actor.fullName,
        actorRole: actor.role,
        action: 'EXAM_PAUSED',
        targetType: 'QUIZ',
        targetId: quiz.id,
        summary: `Paused examination "${quiz.title}"`,
      });
      return { quiz: updated };
    }

    if (action === 'RESUME') {
      if (quiz.status !== 'PAUSED') {
        throw new ApiError('Only a paused examination can be resumed.', 400);
      }
      const pauseDuration = quiz.pausedAt ? Math.max(0, now - quiz.pausedAt) : 0;
      const sessions = await listSessionsByQuiz(quiz.id);
      const sessionsToExtend = sessions
        .filter((s) => s.status === 'IN_PROGRESS')
        .map((s) => ({ ...s, deadlineAt: s.deadlineAt + pauseDuration }));

      if (sessionsToExtend.length > 0) {
        await commitSetsInBatches(
          db,
          sessionsToExtend.map((s) => ({
            ref: doc(db, 'quiz_sessions', s.id),
            data: s as unknown as DocumentData,
          }))
        );
      }

      await updateDoc(doc(db, 'quizzes', quiz.id), {
        status: 'LIVE',
        pausedAt: null,
        updatedAt: now,
      });
      const updated: QuizEvent = { ...quiz, status: 'LIVE', pausedAt: null, updatedAt: now };

      if (updated.config.mode === 'SYNCHRONIZED') {
        const liveState = await getOrInitLiveState(updated);
        const shouldResumeTimer =
          liveState.stage === 'QUESTION_LIVE' &&
          !liveState.responsesLocked &&
          liveState.timerPausedRemainingMs !== null;
        await setDoc(
          doc(db, 'live_sessions', updated.id),
          stripUndefined(
            toLivePayload({
              ...liveState,
              status: 'LIVE',
              timerStatus: shouldResumeTimer ? 'RUNNING' : liveState.timerStatus,
              questionDeadlineAt: shouldResumeTimer
                ? now + Math.max(1000, liveState.timerPausedRemainingMs ?? 5000)
                : liveState.questionDeadlineAt,
              timerPausedRemainingMs: shouldResumeTimer
                ? null
                : liveState.timerPausedRemainingMs,
              timerTotalPausedMs: liveState.timerTotalPausedMs + pauseDuration,
              updatedAt: now,
            })
          )
        );
      }

      await appendAuditLog({
        actorId: actor.id,
        actorName: actor.fullName,
        actorRole: actor.role,
        action: 'EXAM_RESUMED',
        targetType: 'QUIZ',
        targetId: quiz.id,
        summary: `Resumed examination "${quiz.title}"`,
      });
      return { quiz: updated };
    }

    if (action === 'SYNC_NEXT_QUESTION') {
      if (quiz.status !== 'LIVE' || quiz.config.mode !== 'SYNCHRONIZED') {
        throw new ApiError(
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
      await updateDoc(doc(db, 'quizzes', quiz.id), stripUndefined({ config: nextConfig, updatedAt: now }));
      return { quiz: { ...quiz, config: nextConfig, updatedAt: now } };
    }

    if (action === 'END') {
      const sessions = await listSessionsByQuiz(quiz.id);
      const sessionsToSubmit = sessions
        .filter((s) => s.status === 'IN_PROGRESS')
        .map((s) => ({
          ...s,
          status: 'AUTO_SUBMITTED' as const,
          autoSubmitted: true,
          submittedAt: now,
          lastActiveAt: now,
        }));
      if (sessionsToSubmit.length > 0) {
        await commitSetsInBatches(
          db,
          sessionsToSubmit.map((s) => ({
            ref: doc(db, 'quiz_sessions', s.id),
            data: s as unknown as DocumentData,
          }))
        );
      }

      await updateDoc(doc(db, 'quizzes', quiz.id), {
        status: 'COMPLETED',
        endedAt: now,
        pausedAt: null,
        updatedAt: now,
      });
      const updated: QuizEvent = {
        ...quiz,
        status: 'COMPLETED',
        endedAt: now,
        pausedAt: null,
        updatedAt: now,
      };

      if (updated.config.mode === 'SYNCHRONIZED') {
        const liveState = await getOrInitLiveState(updated);
        await setDoc(
          doc(db, 'live_sessions', updated.id),
          stripUndefined(
            toLivePayload({
              ...liveState,
              status: 'ENDED',
              stage: 'SESSION_ENDED',
              timerStatus: 'LOCKED',
              responsesLocked: true,
              questionDeadlineAt: null,
              timerPausedRemainingMs: null,
              updatedAt: now,
            })
          )
        );
      }

      await appendAuditLog({
        actorId: actor.id,
        actorName: actor.fullName,
        actorRole: actor.role,
        action: 'EXAM_ENDED',
        targetType: 'QUIZ',
        targetId: quiz.id,
        summary: `Ended examination "${quiz.title}" and auto-submitted open sessions`,
      });
      return { quiz: updated };
    }

    throw new ApiError('Unsupported examination control action.', 400);
  } catch (err) {
    if (err instanceof ApiError) throw err;
    handleFirestoreError(err, OperationType.UPDATE, `quizzes/${quizId}`);
  }
}

export async function prepareQuizResults(
  quizId: string,
  actor: PublicUser
): Promise<{ report: QuizReportRecord; quiz: QuizEvent }> {
  const db = getDbOrThrow();
  const quiz = await getQuizByIdOrThrow(quizId);
  assertQuizMasterOrAdminAccess(quiz, actor);

  try {
    const [
      questions,
      answerKeys,
      registrations,
      rawSessions,
      rawResponsesSnap,
      liveResponsesSnap,
      integrityEvents,
    ] = await Promise.all([
      listQuestionsByQuiz(quiz.id),
      listAnswerKeysByQuiz(quiz.id),
      listRegistrationsByQuiz(quiz.id),
      listSessionsByQuiz(quiz.id),
      getDocs(query(collection(db, 'responses'), where('quizId', '==', quiz.id))),
      getDocs(query(collection(db, 'live_responses'), where('quizId', '==', quiz.id))),
      listIntegrityEventsByQuiz(quiz.id),
    ]);

    const rawResponses = rawResponsesSnap.docs.map((d) => d.data() as QuestionResponseRecord);
    const liveResponses = liveResponsesSnap.docs.map((d) => d.data() as LiveResponseRecord);

    const now = Date.now();
    const activeRegistrations = registrations.filter((r) => r.status === 'REGISTERED');
    const totalRegistered = activeRegistrations.length;
    const regByUserId = new Map(activeRegistrations.map((r) => [r.userId, r]));

    const sessions = [...rawSessions];
    const sessionByUserId = new Map(sessions.map((s) => [s.userId, s]));
    const synthesizedSessions: QuizSessionRecord[] = [];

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
        synthesizedSessions.push(synthetic);
      }
    }

    const closedOpenSessions: QuizSessionRecord[] = [];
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
          closedOpenSessions.push(closed);
        }
      }
    }

    if (synthesizedSessions.length > 0 || closedOpenSessions.length > 0) {
      await commitSetsInBatches(
        db,
        [...synthesizedSessions, ...closedOpenSessions].map((s) => ({
          ref: doc(db, 'quiz_sessions', s.id),
          data: s as unknown as DocumentData,
        }))
      );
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

    const eventsBySession = new Map<string, typeof integrityEvents>();
    for (const ev of integrityEvents) {
      const arr = eventsBySession.get(ev.sessionId) ?? [];
      arr.push(ev);
      eventsBySession.set(ev.sessionId, arr);
    }

    const { evaluateIntegritySummary } = await import('../../shared/integrity');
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

    if (gradedResponsesToSave.length > 0) {
      await commitSetsInBatches(
        db,
        gradedResponsesToSave.map((r) => ({
          ref: doc(db, 'responses', r.id),
          data: r as unknown as DocumentData,
        }))
      );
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
      preparedBy: actor.id,
      preparedByName: actor.fullName,
      preparedAt: now,
      totalRegistered,
      totalStarted: sessions.length,
      totalSubmitted: sessionsToEvaluate.length,
      averageScore: avg,
      highestScore: scores.length > 0 ? Math.max(...scores) : 0,
      lowestScore: scores.length > 0 ? Math.min(...scores) : 0,
      flaggedSessionsCount: integritySummaries.filter((s) => s.flaggedForHumanReview).length,
      leaderboard,
      approvalStatus: 'AWAITING_APPROVAL',
    };

    const updatedQuiz: QuizEvent = {
      ...quiz,
      resultApprovalStatus: 'AWAITING_APPROVAL',
      updatedAt: now,
    };
    delete updatedQuiz.resultRejectionReason;

    await saveQuizReportAndResults(db, report, updatedQuiz);

    await appendAuditLog({
      actorId: actor.id,
      actorName: actor.fullName,
      actorRole: actor.role,
      action: 'RESULTS_PREPARED',
      targetType: 'REPORT',
      targetId: quiz.id,
      summary: `Prepared scored results for "${quiz.title}" (${sessionsToEvaluate.length} participants ranked) for Administrator approval`,
    });

    return { report, quiz: updatedQuiz };
  } catch (err) {
    if (err instanceof ApiError) throw err;
    handleFirestoreError(err, OperationType.WRITE, `quiz_reports/${quizId}`);
  }
}

export async function exportQuizResultsCsv(quizId: string, actor: PublicUser): Promise<void> {
  const db = getDbOrThrow();
  const quiz = await getQuizByIdOrThrow(quizId);
  assertQuizMasterOrAdminAccess(quiz, actor);

  try {
    const [reportSnap, registrations, sessions, questions] = await Promise.all([
      getDoc(doc(db, 'quiz_reports', quiz.id)),
      listRegistrationsByQuiz(quiz.id),
      listSessionsByQuiz(quiz.id),
      listQuestionsByQuiz(quiz.id),
    ]);

    if (!reportSnap.exists()) {
      throw new ApiError(
        'No generated results report found for this quiz yet. Generate results first.',
        400
      );
    }

    const report = reportSnap.data() as QuizReportRecord;
    const activeRegistrations = registrations.filter((r) => r.status === 'REGISTERED');
    const regByUserId = new Map(activeRegistrations.map((r) => [r.userId, r]));
    const regByParticipantId = new Map(activeRegistrations.map((r) => [r.participantId, r]));
    const sessionById = new Map(sessions.map((s) => [s.id, s]));

    const totalQuestions = questions.length;
    const maxPossibleScore =
      report.leaderboard[0]?.maxPossibleScore ??
      Math.round(
        questions.reduce(
          (sum, q) => sum + (q.marks > 0 ? q.marks : quiz.config.scoring.defaultCorrectMarks),
          0
        ) * 100
      ) / 100;

    const rankedUserIds = new Set<string>();
    const rankedParticipantIds = new Set<string>();

    const rankedRows = report.leaderboard.map((entry) => {
      const sess = sessionById.get(entry.sessionId);
      if (sess?.userId) rankedUserIds.add(sess.userId);
      rankedParticipantIds.add(entry.participantId);
      const reg =
        (sess?.userId ? regByUserId.get(sess.userId) : undefined) ??
        regByParticipantId.get(entry.participantId);

      const statusLabel =
        sess?.status === 'AUTO_SUBMITTED'
          ? 'Auto-Submitted'
          : sess?.status === 'IN_PROGRESS'
            ? 'In Progress'
            : 'Submitted';

      const pct =
        entry.maxPossibleScore > 0
          ? Math.round((entry.totalScore / entry.maxPossibleScore) * 10000) / 100
          : 0;

      return [
        entry.rank,
        entry.participantId,
        entry.participantName,
        reg?.email ?? '',
        reg?.mobileNumber ?? '',
        entry.college,
        entry.batchYear,
        reg?.state ?? '',
        reg?.studentId ?? '',
        statusLabel,
        entry.totalScore,
        entry.maxPossibleScore,
        pct,
        entry.correctCount,
        entry.incorrectCount,
        entry.unansweredCount,
        (entry.totalResponseTimeMs / 1000).toFixed(2),
        entry.submittedAt ? new Date(entry.submittedAt).toISOString() : '',
        entry.integrityRiskLevel,
      ];
    });

    const unattemptedRegs = activeRegistrations
      .filter((r) => !rankedUserIds.has(r.userId) && !rankedParticipantIds.has(r.participantId))
      .sort(
        (a, b) =>
          a.fullName.localeCompare(b.fullName) || a.participantId.localeCompare(b.participantId)
      );

    const unattemptedRows = unattemptedRegs.map((r) => [
      'Not Attempted',
      r.participantId,
      r.fullName,
      r.email,
      r.mobileNumber,
      r.college,
      r.batchYear,
      r.state,
      r.studentId ?? '',
      'Not Attempted',
      0,
      maxPossibleScore,
      0,
      0,
      0,
      totalQuestions,
      '0.00',
      '',
      'N/A',
    ]);

    const csv = generateCsv(
      [
        'Rank',
        'Participant ID',
        'Full Name',
        'Email',
        'Mobile Number',
        'College',
        'Batch Year',
        'State',
        'Student ID',
        'Participation Status',
        'Score',
        'Max Possible Score',
        'Score (%)',
        'Correct',
        'Incorrect',
        'Unanswered',
        'Total Response Time (s)',
        'Submitted At (ISO)',
        'Integrity Risk',
      ],
      [...rankedRows, ...unattemptedRows]
    );

    const safeSlug =
      quiz.title
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-+|-+$/g, '')
        .slice(0, 48) || quiz.id;

    triggerCsvDownload(csv, `imamsn-2026-results-${safeSlug}.csv`);
  } catch (err) {
    if (err instanceof ApiError) throw err;
    handleFirestoreError(err, OperationType.GET, `quiz_reports/${quizId}`);
  }
}
