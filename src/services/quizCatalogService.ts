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
  increment,
  limit,
  orderBy,
  query,
  setDoc,
  startAfter,
  where,
  writeBatch,
  type Query,
  type DocumentData,
} from 'firebase/firestore';
import { generateCsv } from '../../shared/csv';
import { parseAndValidateFlyerUrl } from '../../shared/flyerUrl';
import {
  buildParticipantQuizFeed,
  type ParticipantQuizFeedResponse,
  type ParticipantQuizSummary,
} from '../../shared/quizFeeds';
import { getIntegrityPolicyForSecurityMode } from '../../shared/integrity';
import { formatMaskedMobile } from '../../shared/mobilePii';
import { evaluateExamReadiness } from '../../shared/readiness';
import { batchDecryptMobilesPaginated } from './piiService';
import type {
  AnswerKeyRecord,
  ExaminationConfig,
  ExaminationSecurityMode,
  IntegritySummary,
  PaginatedResponse,
  PublicUser,
  QuestionBankItem,
  QuestionPublic,
  QuestionWithKey,
  QuizEvent,
  QuizReportRecord,
  QuizSessionRecord,
  ReadinessResult,
  RegistrationRecord,
} from '../../shared/types';
import { ApiError, triggerCsvDownload } from '../lib/api';
import { getPendingFirebaseHandles, handleFirestoreError, OperationType } from '../lib/firebase';
import { workerGet, workerPost } from '../lib/workerClient';
import {
  appendAuditLog,
  assertQuizMasterOrAdminAccess,
  buildAuditLogEntry,
  commitSetsInBatches,
  fetchDocsByIds,
  genId,
  getDbOrThrow,
  getQuizByIdOrThrow,
  paginateArray,
  safeCountQuery,
  stripUndefined,
  withIndexFallback,
} from './firestoreCore';
import { buildIntegritySummariesFromData, listIntegrityEventsByQuiz } from './integrityService';

export function buildSummaryReadiness(quiz: QuizEvent, questionCount: number): ReadinessResult {
  if (questionCount === 0) {
    return evaluateExamReadiness(quiz, []);
  }
  const placeholderQuestions: QuestionWithKey[] = [
    {
      id: '_summary_check',
      quizId: quiz.id,
      orderIndex: 0,
      stem: 'Configured Question',
      options: ['Option A', 'Option B'],
      marks: Math.max(1, quiz.config.scoring.defaultCorrectMarks || 1),
      timerSeconds: Math.max(10, quiz.config.defaultQuestionTimerSeconds || 45),
      correctOptionIndex: 0,
      explanation: '',
      createdBy: quiz.createdBy,
      createdAt: quiz.createdAt,
      updatedAt: quiz.updatedAt,
    },
  ];
  const base = evaluateExamReadiness(quiz, placeholderQuestions);
  const qCheck = base.checks.find((c) => c.key === 'question_count');
  if (qCheck) {
    qCheck.detail = `${questionCount} question${questionCount === 1 ? '' : 's'} configured.`;
  }
  return base;
}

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

export async function listQuestionsByQuiz(
  quizId: string,
  maxLimit = 500
): Promise<QuestionPublic[]> {
  const db = getDbOrThrow();
  try {
    return await withIndexFallback(
      async () => {
        const snap = await getDocs(
          query(
            collection(db, 'questions'),
            where('quizId', '==', quizId),
            orderBy('orderIndex', 'asc'),
            limit(maxLimit)
          )
        );
        return snap.docs.map((d) => d.data() as QuestionPublic);
      },
      async () => {
        const snap = await getDocs(
          query(collection(db, 'questions'), where('quizId', '==', quizId), limit(maxLimit))
        );
        return snap.docs
          .map((d) => d.data() as QuestionPublic)
          .sort((a, b) => a.orderIndex - b.orderIndex);
      }
    );
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, `questions?quizId=${quizId}`);
  }
}

export async function listAnswerKeysByQuiz(
  quizId: string,
  maxLimit = 500
): Promise<AnswerKeyRecord[]> {
  const db = getDbOrThrow();
  try {
    const snap = await getDocs(
      query(collection(db, 'answer_keys'), where('quizId', '==', quizId), limit(maxLimit))
    );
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

export async function listRegistrationsByQuiz(
  quizId: string,
  maxLimit = 1000
): Promise<RegistrationRecord[]> {
  const db = getDbOrThrow();
  try {
    return await withIndexFallback(
      async () => {
        const snap = await getDocs(
          query(
            collection(db, 'registrations'),
            where('quizId', '==', quizId),
            orderBy('registeredAt', 'desc'),
            limit(maxLimit)
          )
        );
        return snap.docs.map((d) => d.data() as RegistrationRecord);
      },
      async () => {
        const snap = await getDocs(
          query(collection(db, 'registrations'), where('quizId', '==', quizId), limit(maxLimit))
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

export async function listSessionsByQuiz(
  quizId: string,
  maxLimit = 1000
): Promise<QuizSessionRecord[]> {
  const db = getDbOrThrow();
  try {
    return await withIndexFallback(
      async () => {
        const snap = await getDocs(
          query(
            collection(db, 'quiz_sessions'),
            where('quizId', '==', quizId),
            orderBy('startedAt', 'desc'),
            limit(maxLimit)
          )
        );
        return snap.docs.map((d) => d.data() as QuizSessionRecord);
      },
      async () => {
        const snap = await getDocs(
          query(collection(db, 'quiz_sessions'), where('quizId', '==', quizId), limit(maxLimit))
        );
        return snap.docs
          .map((d) => d.data() as QuizSessionRecord)
          .sort((a, b) => b.startedAt - a.startedAt);
      }
    );
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, `quiz_sessions?quizId=${quizId}`);
  }
}

// ============================================================================
// PARTICIPANT FEED, REGISTRATION & OFFICIAL RESULTS
// ============================================================================

const PARTICIPANT_FEED_CACHE_TTL_MS = 60_000;
const participantFeedCache = new Map<
  string,
  { value: ParticipantQuizFeedResponse; expiresAt: number }
>();
const inflightParticipantFeeds = new Map<string, Promise<ParticipantQuizFeedResponse>>();

export function invalidateParticipantQuizFeedCache(): void {
  participantFeedCache.clear();
}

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
  const maxFetch = params.seeAllUpcoming || params.seeAllPrevious ? 100 : 30;
  const publicStatuses = ['PUBLISHED', 'READY', 'LIVE', 'PAUSED', 'COMPLETED'];

  const cacheKey = `${params.userId ?? 'anon'}:${upcomingLimit}:${previousLimit}:${maxFetch}`;
  const cached = participantFeedCache.get(cacheKey);
  if (cached && cached.expiresAt > Date.now()) {
    return cached.value;
  }
  const inflight = inflightParticipantFeeds.get(cacheKey);
  if (inflight) {
    return inflight;
  }

  const run = (async (): Promise<ParticipantQuizFeedResponse> => {
    const quizzes = await withIndexFallback(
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
    );

    const quizIds = quizzes.map((q) => q.id);
    let myRegs: RegistrationRecord[] = [];
    let mySessions: QuizSessionRecord[] = [];

    if (params.userId && quizIds.length > 0) {
      if (quizIds.length <= 30) {
        const [regSnap, sessSnap] = await Promise.all([
          getDocs(
            query(
              collection(db, 'registrations'),
              where('userId', '==', params.userId),
              where('quizId', 'in', quizIds)
            )
          ),
          getDocs(
            query(
              collection(db, 'quiz_sessions'),
              where('quizId', 'in', quizIds),
              where('userId', '==', params.userId)
            )
          ),
        ]);
        myRegs = regSnap.docs.map((d) => d.data() as RegistrationRecord);
        mySessions = sessSnap.docs.map((d) => d.data() as QuizSessionRecord);
      } else {
        [myRegs, mySessions] = await Promise.all([
          withIndexFallback(
            async () => {
              const s = await getDocs(
                query(
                  collection(db, 'registrations'),
                  where('userId', '==', params.userId),
                  orderBy('registeredAt', 'desc'),
                  limit(100)
                )
              );
              return s.docs.map((d) => d.data() as RegistrationRecord);
            },
            async () => {
              const s = await getDocs(
                query(collection(db, 'registrations'), where('userId', '==', params.userId), limit(100))
              );
              return s.docs
                .map((d) => d.data() as RegistrationRecord)
                .sort((a, b) => b.registeredAt - a.registeredAt);
            }
          ),
          withIndexFallback(
            async () => {
              const s = await getDocs(
                query(
                  collection(db, 'quiz_sessions'),
                  where('userId', '==', params.userId),
                  orderBy('startedAt', 'desc'),
                  limit(100)
                )
              );
              return s.docs.map((d) => d.data() as QuizSessionRecord);
            },
            async () => {
              const s = await getDocs(
                query(collection(db, 'quiz_sessions'), where('userId', '==', params.userId), limit(100))
              );
              return s.docs
                .map((d) => d.data() as QuizSessionRecord)
                .sort((a, b) => b.startedAt - a.startedAt);
            }
          ),
        ]);
      }
    }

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

    const result = buildParticipantQuizFeed(enriched, { upcomingLimit, previousLimit });
    participantFeedCache.set(cacheKey, {
      value: result,
      expiresAt: Date.now() + PARTICIPANT_FEED_CACHE_TTL_MS,
    });
    return result;
  })();

  inflightParticipantFeeds.set(cacheKey, run);
  try {
    return await run;
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, 'quizzes');
  } finally {
    if (inflightParticipantFeeds.get(cacheKey) === run) {
      inflightParticipantFeeds.delete(cacheKey);
    }
  }
}

export interface RegistrationConsentSubmission {
  accepted: boolean;
  policyVersion: string;
  policyContentHash: string;
}

export async function registerForQuiz(
  quizId: string,
  _user: PublicUser,
  consent: RegistrationConsentSubmission
): Promise<RegistrationRecord> {
  const res = await workerPost<{ registration: RegistrationRecord }>(
    `/api/participant/quizzes/${encodeURIComponent(quizId)}/register`,
    { consent }
  );
  invalidateParticipantQuizFeedCache();
  return res.registration;
}

export async function getParticipantQuizResults(
  quizId: string,
  _userId: string
): Promise<{
  quizTitle: string;
  publishedAt: number;
  totalParticipants?: number;
  percentile?: number | null;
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
  return workerGet(`/api/participant/quizzes/${encodeURIComponent(quizId)}/results`);
}

// ============================================================================
// QUIZ MASTER WORKSPACE, QUESTION CRUD & RESULTS PREPARATION
// ============================================================================

export async function listAssignedQuizzes(
  actor: PublicUser,
  options?: { limit?: number }
): Promise<AssignedQuizSummary[]> {
  const db = getDbOrThrow();
  const maxQuizzes = Math.max(1, Math.min(100, options?.limit ?? 50));
  const authUid = getPendingFirebaseHandles().auth?.currentUser?.uid;
  const qmActorId = authUid || actor.uid || actor.id;

  let quizzes: QuizEvent[] = [];
  try {
    quizzes =
      actor.role === 'ADMIN'
        ? await withIndexFallback(
            async () => {
              const snap = await getDocs(
                query(collection(db, 'quizzes'), orderBy('updatedAt', 'desc'), limit(maxQuizzes))
              );
              return snap.docs.map((d) => d.data() as QuizEvent);
            },
            async () => {
              const snap = await getDocs(query(collection(db, 'quizzes'), limit(maxQuizzes)));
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
                  where('assignedQuizMasterIds', 'array-contains', qmActorId),
                  orderBy('updatedAt', 'desc'),
                  limit(maxQuizzes)
                )
              );
              return snap.docs.map((d) => d.data() as QuizEvent);
            },
            async () => {
              const snap = await getDocs(
                query(
                  collection(db, 'quizzes'),
                  where('assignedQuizMasterIds', 'array-contains', qmActorId),
                  limit(maxQuizzes)
                )
              );
              return snap.docs
                .map((d) => d.data() as QuizEvent)
                .sort((a, b) => b.updatedAt - a.updatedAt);
            }
          );
  } catch (err) {
    if (err instanceof ApiError) throw err;
    handleFirestoreError(err, OperationType.LIST, 'quizzes');
  }

  const safeCountOrZero = async (q: Query<DocumentData>): Promise<number> => {
    try {
      return await safeCountQuery(q);
    } catch {
      return 0;
    }
  };

  return await Promise.all(
    quizzes.map(async (quiz) => {
      const [questionCount, registrationCount, activeSessionCount, submittedSessionCount] =
        await Promise.all([
          typeof quiz.questionCount === 'number'
            ? Promise.resolve(quiz.questionCount)
            : safeCountOrZero(query(collection(db, 'questions'), where('quizId', '==', quiz.id))),
          typeof quiz.registeredCount === 'number'
            ? Promise.resolve(quiz.registeredCount)
            : safeCountOrZero(
                query(
                  collection(db, 'registrations'),
                  where('quizId', '==', quiz.id),
                  where('status', '==', 'REGISTERED')
                )
              ),
          typeof quiz.activeSessionCount === 'number'
            ? Promise.resolve(quiz.activeSessionCount)
            : safeCountOrZero(
                query(
                  collection(db, 'quiz_sessions'),
                  where('quizId', '==', quiz.id),
                  where('status', '==', 'IN_PROGRESS')
                )
              ),
          typeof quiz.submittedSessionCount === 'number'
            ? Promise.resolve(quiz.submittedSessionCount)
            : safeCountOrZero(
                query(
                  collection(db, 'quiz_sessions'),
                  where('quizId', '==', quiz.id),
                  where('status', 'in', ['SUBMITTED', 'AUTO_SUBMITTED'])
                )
              ),
        ]);
      return {
        ...quiz,
        questionCount,
        registrationCount,
        activeSessionCount,
        submittedSessionCount,
        readiness: buildSummaryReadiness(quiz, questionCount),
      };
    })
  );
}

export async function getQuizWorkspace(
  quizId: string,
  actor: PublicUser
): Promise<QuizWorkspaceData> {
  const db = getDbOrThrow();
  const quiz = await getQuizByIdOrThrow(quizId);
  assertQuizMasterOrAdminAccess(quiz, actor);

  try {
    const [questions, registrations, sessions, integrityEvents, reportSnap] = await Promise.all([
      combineQuestionsWithKeys(quiz.id),
      listRegistrationsByQuiz(quiz.id),
      listSessionsByQuiz(quiz.id),
      listIntegrityEventsByQuiz(quiz.id),
      getDoc(doc(db, 'quiz_reports', quiz.id)),
    ]);
    const integritySummaries = buildIntegritySummariesFromData(quiz, sessions, integrityEvents);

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
  actor: PublicUser,
  existingQuestions?: QuestionWithKey[]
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
    securityMode: (() => {
      const candidate =
        incomingConfig.securityMode ?? incomingIntegrity.securityMode;
      if (candidate === 'STANDARD' || candidate === 'ENHANCED' || candidate === 'STRICT') {
        return candidate;
      }
      return quiz.config.securityMode ?? quiz.config.integrityPolicy.securityMode ?? 'ENHANCED';
    })(),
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
    allowRevisiting: (() => {
      const nextMode =
        incomingConfig.securityMode ??
        incomingIntegrity.securityMode ??
        quiz.config.securityMode ??
        quiz.config.integrityPolicy.securityMode ??
        'ENHANCED';
      if (nextMode === 'STRICT') return false;
      return typeof incomingConfig.allowRevisiting === 'boolean'
        ? incomingConfig.allowRevisiting
        : quiz.config.allowRevisiting;
    })(),
    allowMultipleAttempts:
      typeof incomingConfig.allowMultipleAttempts === 'boolean'
        ? incomingConfig.allowMultipleAttempts
        : quiz.config.allowMultipleAttempts ?? false,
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
    integrityPolicy: (() => {
      const nextMode: ExaminationSecurityMode =
        incomingConfig.securityMode === 'STANDARD' ||
        incomingConfig.securityMode === 'ENHANCED' ||
        incomingConfig.securityMode === 'STRICT'
          ? incomingConfig.securityMode
          : incomingIntegrity.securityMode === 'STANDARD' ||
              incomingIntegrity.securityMode === 'ENHANCED' ||
              incomingIntegrity.securityMode === 'STRICT'
            ? incomingIntegrity.securityMode
            : quiz.config.securityMode ?? quiz.config.integrityPolicy.securityMode ?? 'ENHANCED';

      const basePolicy = getIntegrityPolicyForSecurityMode(nextMode, quiz.config.integrityPolicy);
      const moderateThreshold =
        Number(incomingIntegrity.moderateThreshold) > 0
          ? Math.floor(Number(incomingIntegrity.moderateThreshold))
          : basePolicy.moderateThreshold ?? basePolicy.warningThreshold;
      const highThreshold =
        Number(incomingIntegrity.highThreshold) > moderateThreshold
          ? Math.floor(Number(incomingIntegrity.highThreshold))
          : basePolicy.highThreshold ?? basePolicy.suspiciousThreshold;

      return {
        ...basePolicy,
        securityMode: nextMode,
        requireFullscreen:
          typeof incomingIntegrity.requireFullscreen === 'boolean'
            ? incomingIntegrity.requireFullscreen
            : basePolicy.requireFullscreen,
        moderateThreshold,
        highThreshold,
        warningThreshold:
          Number(incomingIntegrity.warningThreshold) > 0
            ? Number(incomingIntegrity.warningThreshold)
            : moderateThreshold,
        suspiciousThreshold:
          Number(incomingIntegrity.suspiciousThreshold) > 0
            ? Number(incomingIntegrity.suspiciousThreshold)
            : highThreshold,
        criticalThreshold:
          Number(incomingIntegrity.criticalThreshold) > 0
            ? Number(incomingIntegrity.criticalThreshold)
            : Math.max(highThreshold + 5, basePolicy.criticalThreshold),
        restrictCopyPaste:
          typeof incomingIntegrity.restrictCopyPaste === 'boolean'
            ? incomingIntegrity.restrictCopyPaste
            : basePolicy.restrictCopyPaste,
        enableDynamicWatermark:
          typeof incomingIntegrity.enableDynamicWatermark === 'boolean'
            ? incomingIntegrity.enableDynamicWatermark
            : basePolicy.enableDynamicWatermark,
        maxEventsPerMinute:
          Number(incomingIntegrity.maxEventsPerMinute) >= 10
            ? Math.min(180, Math.floor(Number(incomingIntegrity.maxEventsPerMinute)))
            : basePolicy.maxEventsPerMinute,
        requireAdminReviewOnHighRisk:
          typeof incomingIntegrity.requireAdminReviewOnHighRisk === 'boolean'
            ? incomingIntegrity.requireAdminReviewOnHighRisk
            : basePolicy.requireAdminReviewOnHighRisk,
      };
    })(),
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
    const batch = writeBatch(db);
    batch.update(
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
    const auditEntry = buildAuditLogEntry(db, {
      actorId: actor.id,
      actorName: actor.fullName,
      actorRole: actor.role,
      action: 'EXAM_CONFIG_UPDATED',
      targetType: 'QUIZ',
      targetId: quiz.id,
      summary: `Updated examination configuration for "${nextTitle}" (${updatedConfig.mode} mode)`,
      timestamp: now,
    });
    batch.set(auditEntry.ref, auditEntry.data);
    await batch.commit();

    const updated: QuizEvent = {
      ...quiz,
      title: nextTitle,
      instructions: nextInstructions,
      durationMinutes: nextDurationMinutes,
      status: nextStatus,
      config: updatedConfig,
      updatedAt: now,
    };

    const questions = existingQuestions ?? (await combineQuestionsWithKeys(updated.id));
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
    const now = Date.now();
    const reindexUpdates: Array<{ id: string; orderIndex: number }> = [];
    for (let i = 0; i < remaining.length; i += 1) {
      if (remaining[i].orderIndex !== i) {
        reindexUpdates.push({ id: remaining[i].id, orderIndex: i });
      }
    }

    if (reindexUpdates.length + 3 <= 400) {
      const batch = writeBatch(db);
      batch.delete(doc(db, 'questions', questionId));
      batch.delete(doc(db, 'answer_keys', questionId));
      for (const item of reindexUpdates) {
        batch.update(doc(db, 'questions', item.id), {
          orderIndex: item.orderIndex,
          updatedAt: now,
        });
      }
      batch.update(doc(db, 'quizzes', quiz.id), {
        questionCount: remaining.length,
        updatedAt: now,
      });
      await batch.commit();
    } else {
      for (let i = 0; i < reindexUpdates.length; i += 400) {
        const chunk = reindexUpdates.slice(i, i + 400);
        const batch = writeBatch(db);
        for (const item of chunk) {
          batch.update(doc(db, 'questions', item.id), {
            orderIndex: item.orderIndex,
            updatedAt: now,
          });
        }
        await batch.commit();
      }
      const finalBatch = writeBatch(db);
      finalBatch.delete(doc(db, 'questions', questionId));
      finalBatch.delete(doc(db, 'answer_keys', questionId));
      finalBatch.update(doc(db, 'quizzes', quiz.id), {
        questionCount: remaining.length,
        updatedAt: now,
      });
      await finalBatch.commit();
    }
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
    const [existing, keys] = await Promise.all([
      listQuestionsByQuiz(quiz.id),
      listAnswerKeysByQuiz(quiz.id),
    ]);
    const byId = new Map(existing.map((q) => [q.id, q]));
    const now = Date.now();
    const updatedList: QuestionPublic[] = [];
    const changedUpdates: Array<{ id: string; orderIndex: number }> = [];

    let idx = 0;
    for (const id of questionIds) {
      const q = byId.get(id);
      if (q) {
        if (q.orderIndex !== idx) {
          changedUpdates.push({ id: q.id, orderIndex: idx });
          updatedList.push({ ...q, orderIndex: idx, updatedAt: now });
        } else {
          updatedList.push(q);
        }
        byId.delete(id);
        idx += 1;
      }
    }
    for (const remainingQ of byId.values()) {
      if (remainingQ.orderIndex !== idx) {
        changedUpdates.push({ id: remainingQ.id, orderIndex: idx });
        updatedList.push({ ...remainingQ, orderIndex: idx, updatedAt: now });
      } else {
        updatedList.push(remainingQ);
      }
      idx += 1;
    }

    for (let i = 0; i < changedUpdates.length; i += 400) {
      const batch = writeBatch(db);
      for (const item of changedUpdates.slice(i, i + 400)) {
        batch.update(doc(db, 'questions', item.id), {
          orderIndex: item.orderIndex,
          updatedAt: now,
        });
      }
      await batch.commit();
    }

    const keyMap = new Map(keys.map((k) => [k.questionId, k]));
    return updatedList.map((q) => {
      const k = keyMap.get(q.id);
      return {
        ...q,
        correctOptionIndex: k?.correctOptionIndex ?? 0,
        explanation: k?.explanation ?? '',
      };
    });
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

      const qbActorId = actor.uid || actor.id;
      return withIndexFallback(
        async () => {
          let ownQuery = query(
            applyFilters(query(collection(db, 'question_bank'), where('ownerId', '==', qbActorId))),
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
            getDocs(query(collection(db, 'question_bank'), where('ownerId', '==', qbActorId), limit(200))),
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

  const uniqueBankIds = Array.from(new Set(bankItemIds.filter((v) => typeof v === 'string' && v.trim())));
  if (uniqueBankIds.length === 0) {
    throw new ApiError('Select at least one valid question from the Question Bank.', 400);
  }

  try {
    const [existingCount, bankItems] = await Promise.all([
      safeCountQuery(query(collection(db, 'questions'), where('quizId', '==', quiz.id))),
      actor.role === 'ADMIN'
        ? fetchDocsByIds<QuestionBankItem>(db, 'question_bank', uniqueBankIds).then((map) =>
            uniqueBankIds
              .map((id) => map.get(id))
              .filter((item): item is QuestionBankItem => Boolean(item))
          )
        : Promise.all(uniqueBankIds.map((bid) => getDoc(doc(db, 'question_bank', bid)))).then(
            (snaps) =>
              snaps
                .filter((s) => s.exists())
                .map((s) => s.data() as QuestionBankItem)
          ),
    ]);

    let nextOrder = existingCount;
    const now = Date.now();
    const entries: Array<{ ref: ReturnType<typeof doc>; data: DocumentData }> = [];
    let importedCount = 0;

    for (const item of bankItems) {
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
      const quizPatch = stripUndefined({
        questionCount:
          entries.length < 400
            ? existingCount + importedCount
            : typeof quiz.questionCount === 'number'
              ? increment(importedCount)
              : existingCount + importedCount,
        ...(quiz.status === 'DRAFT' ? { status: 'PREPARATION' } : {}),
        updatedAt: now,
      });
      await commitSetsInBatches(db, entries, {
        onLastBatch: (batch) => batch.update(doc(db, 'quizzes', quiz.id), quizPatch),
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
  _actor: PublicUser
): Promise<{ quiz: QuizEvent; readiness?: ReadinessResult }> {
  return workerPost<{ quiz: QuizEvent; readiness?: ReadinessResult }>(
    `/api/qm/quizzes/${encodeURIComponent(quizId)}/control`,
    { action }
  );
}

export async function prepareQuizResults(
  quizId: string,
  _actor: PublicUser
): Promise<{ report: QuizReportRecord; quiz: QuizEvent }> {
  return workerPost<{ report: QuizReportRecord; quiz: QuizEvent }>(
    `/api/qm/quizzes/${encodeURIComponent(quizId)}/prepare-results`
  );
}

export async function exportQuizResultsCsv(
  quizId: string,
  actor: PublicUser,
  options?: { includeFullMobile?: boolean }
): Promise<void> {
  const db = getDbOrThrow();
  const quiz = await getQuizByIdOrThrow(quizId);
  assertQuizMasterOrAdminAccess(quiz, actor);
  const includeFullMobile = options?.includeFullMobile === true;
  if (includeFullMobile && actor.role !== 'ADMIN') {
    throw new ApiError(
      'Administrator privileges are required to export full participant mobile numbers.',
      403
    );
  }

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

    const decryptedMap = includeFullMobile
      ? await batchDecryptMobilesPaginated(
          'registrations',
          activeRegistrations.map((r) => r.id),
          'quiz_results_csv_export'
        )
      : {};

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
        reg
          ? includeFullMobile
            ? decryptedMap[reg.id]?.mobileNumber ?? formatMaskedMobile(reg)
            : formatMaskedMobile(reg)
          : '',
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
      includeFullMobile
        ? decryptedMap[r.id]?.mobileNumber ?? formatMaskedMobile(r)
        : formatMaskedMobile(r),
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
        'MSN ID',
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
