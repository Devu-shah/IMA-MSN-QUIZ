// ============================================================================
// PLATFORM REPOSITORY ABSTRACTION
// Mirrors all 12 Cloud Firestore collections:
//   users, participants, quizzes, questions, answer_keys, question_bank,
//   registrations, quiz_sessions, responses, integrity_events, quiz_reports,
//   audit_logs
//
// STRICT NO-DEMO-DATA POLICY:
// Initial store is 100% empty. Zero seeded quizzes, users, or results.
//
// FIREBASE CONNECTION PENDING:
// When FIREBASE_SERVICE_ACCOUNT_JSON + FIREBASE_PROJECT_ID are configured,
// swap to FirestoreRepository without altering any API route or UI component.
// ============================================================================

import fs from 'fs';
import path from 'path';
import { FirestoreRepository, resolveFirestoreDatabaseId } from './firestoreRepository';
import type {
  AdminOverviewStats,
  AnswerKeyRecord,
  AuditLogRecord,
  IntegrityEventRecord,
  LiveLeaderboardEntry,
  LiveQuizSessionState,
  LiveResponseRecord,
  PaginatedResponse,
  ParticipantProfile,
  QuestionBankItem,
  QuestionPublic,
  QuestionResponseRecord,
  QuizEvent,
  QuizReportRecord,
  QuizSessionRecord,
  QuizStatus,
  RegistrationRecord,
  UserDirectoryCounts,
  UserRecord,
} from '../../shared/types';

export interface StoreSnapshot {
  users: Record<string, UserRecord>;
  participants: Record<string, ParticipantProfile>;
  quizzes: Record<string, QuizEvent>;
  questions: Record<string, QuestionPublic>;
  answer_keys: Record<string, AnswerKeyRecord>;
  question_bank: Record<string, QuestionBankItem>;
  registrations: Record<string, RegistrationRecord>;
  quiz_sessions: Record<string, QuizSessionRecord>;
  responses: Record<string, QuestionResponseRecord>;
  live_sessions: Record<string, LiveQuizSessionState>;
  live_responses: Record<string, LiveResponseRecord>;
  live_leaderboards: Record<string, LiveLeaderboardEntry>;
  integrity_events: Record<string, IntegrityEventRecord>;
  quiz_reports: Record<string, QuizReportRecord>;
  audit_logs: Record<string, AuditLogRecord>;
}

function createEmptySnapshot(): StoreSnapshot {
  return {
    users: {},
    participants: {},
    quizzes: {},
    questions: {},
    answer_keys: {},
    question_bank: {},
    registrations: {},
    quiz_sessions: {},
    responses: {},
    live_sessions: {},
    live_responses: {},
    live_leaderboards: {},
    integrity_events: {},
    quiz_reports: {},
    audit_logs: {},
  };
}

export interface PlatformRepository {
  readonly mode: 'FIRESTORE' | 'LOCAL_RUNTIME_PENDING_FIREBASE';
  readonly databaseId: string;

  // Users
  getUserById(id: string): Promise<UserRecord | null>;
  getUserByUid(uid: string): Promise<UserRecord | null>;
  getUserByEmail(email: string): Promise<UserRecord | null>;
  listUsers(role?: UserRecord['role']): Promise<UserRecord[]>;
  saveUser(user: UserRecord): Promise<void>;
  deleteUser(userId: string): Promise<void>;

  // Participants
  getParticipantById(userId: string): Promise<ParticipantProfile | null>;
  listParticipants(): Promise<ParticipantProfile[]>;
  saveParticipant(profile: ParticipantProfile): Promise<void>;
  deleteParticipant(userId: string): Promise<void>;

  // Quizzes
  getQuizById(quizId: string): Promise<QuizEvent | null>;
  listQuizzes(): Promise<QuizEvent[]>;
  listPublishedQuizzes(): Promise<QuizEvent[]>;
  saveQuiz(quiz: QuizEvent): Promise<void>;
  deleteQuiz(quizId: string): Promise<void>;

  // Questions & Separated Answer Keys
  listQuestionsByQuiz(quizId: string): Promise<QuestionPublic[]>;
  getQuestionById(questionId: string): Promise<QuestionPublic | null>;
  saveQuestion(question: QuestionPublic): Promise<void>;
  deleteQuestion(questionId: string): Promise<void>;

  listAnswerKeysByQuiz(quizId: string): Promise<AnswerKeyRecord[]>;
  getAnswerKeyByQuestionId(questionId: string): Promise<AnswerKeyRecord | null>;
  saveAnswerKey(key: AnswerKeyRecord): Promise<void>;
  deleteAnswerKey(questionId: string): Promise<void>;

  // Question Bank
  listQuestionBank(): Promise<QuestionBankItem[]>;
  getQuestionBankItem(id: string): Promise<QuestionBankItem | null>;
  saveQuestionBankItem(item: QuestionBankItem): Promise<void>;
  deleteQuestionBankItem(id: string): Promise<void>;

  // Registrations
  getRegistration(quizId: string, userId: string): Promise<RegistrationRecord | null>;
  listRegistrationsByQuiz(quizId: string): Promise<RegistrationRecord[]>;
  listRegistrationsByUser(userId: string): Promise<RegistrationRecord[]>;
  listAllRegistrations(): Promise<RegistrationRecord[]>;
  saveRegistration(reg: RegistrationRecord): Promise<void>;

  // Quiz Sessions
  getSessionById(sessionId: string): Promise<QuizSessionRecord | null>;
  getSessionByQuizAndUser(quizId: string, userId: string): Promise<QuizSessionRecord | null>;
  listSessionsByQuiz(quizId: string): Promise<QuizSessionRecord[]>;
  listSessionsByUser(userId: string): Promise<QuizSessionRecord[]>;
  saveSession(session: QuizSessionRecord): Promise<void>;

  // Responses
  listResponsesBySession(sessionId: string): Promise<QuestionResponseRecord[]>;
  listResponsesByQuiz(quizId: string): Promise<QuestionResponseRecord[]>;
  saveResponse(response: QuestionResponseRecord): Promise<void>;

  // Integrity Events
  listIntegrityEventsBySession(sessionId: string): Promise<IntegrityEventRecord[]>;
  listIntegrityEventsByQuiz(quizId: string): Promise<IntegrityEventRecord[]>;
  listAllIntegrityEvents(): Promise<IntegrityEventRecord[]>;
  saveIntegrityEvent(event: IntegrityEventRecord): Promise<void>;

  // Quiz Reports
  getQuizReport(quizId: string): Promise<QuizReportRecord | null>;
  listQuizReports(): Promise<QuizReportRecord[]>;
  saveQuizReport(report: QuizReportRecord): Promise<void>;

  // Live Quiz Collections (Firestore-mirrored)
  getLiveSession(quizId: string): Promise<LiveQuizSessionState | null>;
  saveLiveSession(state: LiveQuizSessionState): Promise<void>;

  getLiveResponse(quizId: string, questionId: string, userId: string): Promise<LiveResponseRecord | null>;
  listLiveResponsesByQuiz(quizId: string): Promise<LiveResponseRecord[]>;
  listLiveResponsesByQuizAndQuestion(quizId: string, questionId: string): Promise<LiveResponseRecord[]>;
  listLiveResponsesByQuizAndUser(quizId: string, userId: string): Promise<LiveResponseRecord[]>;
  saveLiveResponse(response: LiveResponseRecord): Promise<void>;

  listLiveLeaderboardByQuiz(quizId: string): Promise<LiveLeaderboardEntry[]>;
  replaceLiveLeaderboardForQuiz(quizId: string, entries: LiveLeaderboardEntry[]): Promise<void>;

  // Audit Logs
  listAuditLogs(limit?: number): Promise<AuditLogRecord[]>;
  appendAuditLog(log: AuditLogRecord): Promise<void>;

  // Optimized Aggregate Counts (avoid downloading full documents for counts)
  getPlatformStatusCounts(): Promise<{
    hasAdmin: boolean;
    publishedQuizzes: number;
    liveQuizzes: number;
    completedQuizzes: number;
    registeredParticipants: number;
  }>;
  getAdminOverviewCounts(): Promise<AdminOverviewStats>;
  getUserDirectoryCounts(): Promise<UserDirectoryCounts>;
  countRegistrationsByQuiz(quizId: string): Promise<number>;
  countRegistrationsByUser(userId: string): Promise<number>;
  countSessionsByUser(userId: string): Promise<number>;
  countSessionsByQuizAndStatus(quizId: string, status: QuizSessionRecord['status']): Promise<number>;
  countQuestionsByQuiz(quizId: string): Promise<number>;
  countLiveResponsesByQuizAndQuestion(quizId: string, questionId: string): Promise<number>;

  // Paginated & Scoped Queries
  listUsersPage(options?: {
    role?: UserRecord['role'];
    status?: 'ACTIVE' | 'BANNED';
    limit?: number;
    cursor?: string | null;
  }): Promise<PaginatedResponse<UserRecord>>;
  listQuizzesByQuizMaster(userId: string): Promise<QuizEvent[]>;
  listPublishedQuizzesPage(options?: {
    limit?: number;
    cursor?: string | null;
  }): Promise<PaginatedResponse<QuizEvent>>;
  listQuestionBankPage(options?: {
    ownerId?: string;
    isAdmin?: boolean;
    subject?: string;
    category?: string;
    limit?: number;
    cursor?: string | null;
  }): Promise<PaginatedResponse<QuestionBankItem>>;
  listRegistrationsPage(options?: {
    quizId?: string;
    limit?: number;
    cursor?: string | null;
  }): Promise<PaginatedResponse<RegistrationRecord>>;
  listAuditLogsPage(options?: {
    limit?: number;
    cursor?: string | null;
  }): Promise<PaginatedResponse<AuditLogRecord>>;

  // Batched Related Writes
  saveUserAndParticipant(user: UserRecord, profile: ParticipantProfile): Promise<void>;
  saveQuestionWithKey(
    question: QuestionPublic,
    answerKey: AnswerKeyRecord,
    quizUpdate?: { quizId: string; status?: QuizStatus; questionCount?: number }
  ): Promise<void>;
  deleteQuestionAndReindex(quizId: string, questionId: string): Promise<void>;
  saveQuestionsBatch(questions: QuestionPublic[]): Promise<void>;
  saveQuestionBankItemsBatch(items: QuestionBankItem[]): Promise<void>;
  saveQuestionsWithKeysBatch(
    questions: QuestionPublic[],
    answerKeys: AnswerKeyRecord[],
    quizUpdate?: { quizId: string; questionCount?: number }
  ): Promise<void>;
  saveSessionsBatch(sessions: QuizSessionRecord[]): Promise<void>;
  saveResponsesBatch(responses: QuestionResponseRecord[]): Promise<void>;
  saveQuizReportAndQuiz(report: QuizReportRecord, quiz: QuizEvent): Promise<void>;
  registerParticipantForQuiz(reg: RegistrationRecord): Promise<void>;
  saveLiveSubmissionBatch(params: {
    liveRecord: LiveResponseRecord;
    legacyRecord: QuestionResponseRecord;
    leaderboardEntries: LiveLeaderboardEntry[];
    liveSessionState: LiveQuizSessionState;
  }): Promise<void>;
  removeQuizMasterFromQuizzesAndDeleteUser(userId: string): Promise<void>;
}

/**
 * Local persistent JSON repository used ONLY while Firebase project credentials
 * remain pending. Stores genuine user-created data with zero fabricated records.
 */
export class LocalJsonRepository implements PlatformRepository {
  public readonly mode = 'LOCAL_RUNTIME_PENDING_FIREBASE' as const;
  public readonly databaseId: string;
  private readonly filePath: string;
  private data: StoreSnapshot;

  constructor(filePath: string, databaseId = resolveFirestoreDatabaseId()) {
    this.filePath = path.resolve(filePath);
    this.databaseId = databaseId;
    this.data = this.loadFromDisk();
  }

  private loadFromDisk(): StoreSnapshot {
    try {
      if (fs.existsSync(this.filePath)) {
        const raw = fs.readFileSync(this.filePath, 'utf8');
        const parsed = JSON.parse(raw) as Partial<StoreSnapshot>;
        return { ...createEmptySnapshot(), ...parsed };
      }
    } catch {
      // Fall back to clean empty store if corrupt
    }
    return createEmptySnapshot();
  }

  private persist(): void {
    const dir = path.dirname(this.filePath);
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }
    const tmp = `${this.filePath}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(this.data, null, 2), 'utf8');
    fs.renameSync(tmp, this.filePath);
  }

  async getUserById(id: string): Promise<UserRecord | null> {
    return this.data.users[id] ?? null;
  }

  async getUserByUid(uid: string): Promise<UserRecord | null> {
    if (this.data.users[uid]) return this.data.users[uid];
    return Object.values(this.data.users).find((u) => u.uid === uid) ?? null;
  }

  async getUserByEmail(email: string): Promise<UserRecord | null> {
    const norm = email.trim().toLowerCase();
    return Object.values(this.data.users).find((u) => u.email.toLowerCase() === norm) ?? null;
  }

  async listUsers(role?: UserRecord['role']): Promise<UserRecord[]> {
    const list = Object.values(this.data.users);
    return role ? list.filter((u) => u.role === role) : list;
  }

  async saveUser(user: UserRecord): Promise<void> {
    this.data.users[user.id] = {
      ...user,
      name: user.fullName,
      email: user.email.trim().toLowerCase(),
      accountStatus: user.isBanned ? 'BANNED' : user.isActive ? 'ACTIVE' : 'INACTIVE',
    };
    this.persist();
  }

  async deleteUser(userId: string): Promise<void> {
    delete this.data.users[userId];
    delete this.data.participants[userId];
    for (const [k, v] of Object.entries(this.data.registrations)) {
      if (v.userId === userId) delete this.data.registrations[k];
    }
    for (const [k, v] of Object.entries(this.data.quiz_sessions)) {
      if (v.userId === userId) delete this.data.quiz_sessions[k];
    }
    for (const [k, v] of Object.entries(this.data.responses)) {
      if (v.userId === userId) delete this.data.responses[k];
    }
    for (const [k, v] of Object.entries(this.data.live_responses)) {
      if (v.userId === userId) delete this.data.live_responses[k];
    }
    for (const [k, v] of Object.entries(this.data.integrity_events)) {
      if (v.userId === userId) delete this.data.integrity_events[k];
    }
    for (const [k, v] of Object.entries(this.data.live_leaderboards)) {
      if (v.userId === userId) delete this.data.live_leaderboards[k];
    }
    this.persist();
  }

  async getParticipantById(userId: string): Promise<ParticipantProfile | null> {
    return this.data.participants[userId] ?? null;
  }

  async listParticipants(): Promise<ParticipantProfile[]> {
    return Object.values(this.data.participants).sort((a, b) => b.createdAt - a.createdAt);
  }

  async saveParticipant(profile: ParticipantProfile): Promise<void> {
    this.data.participants[profile.id] = profile;
    this.persist();
  }

  async deleteParticipant(userId: string): Promise<void> {
    delete this.data.participants[userId];
    this.persist();
  }

  async getQuizById(quizId: string): Promise<QuizEvent | null> {
    return this.data.quizzes[quizId] ?? null;
  }

  async listQuizzes(): Promise<QuizEvent[]> {
    return Object.values(this.data.quizzes).sort((a, b) => b.updatedAt - a.updatedAt);
  }

  async listPublishedQuizzes(): Promise<QuizEvent[]> {
    const visible = new Set(['PUBLISHED', 'READY', 'LIVE', 'PAUSED', 'COMPLETED']);
    return Object.values(this.data.quizzes)
      .filter((q) => visible.has(q.status))
      .sort((a, b) => b.updatedAt - a.updatedAt);
  }

  async saveQuiz(quiz: QuizEvent): Promise<void> {
    this.data.quizzes[quiz.id] = quiz;
    this.persist();
  }

  async deleteQuiz(quizId: string): Promise<void> {
    delete this.data.quizzes[quizId];
    for (const [k, v] of Object.entries(this.data.questions)) {
      if (v.quizId === quizId) delete this.data.questions[k];
    }
    for (const [k, v] of Object.entries(this.data.answer_keys)) {
      if (v.quizId === quizId) delete this.data.answer_keys[k];
    }
    for (const [k, v] of Object.entries(this.data.registrations)) {
      if (v.quizId === quizId) delete this.data.registrations[k];
    }
    for (const [k, v] of Object.entries(this.data.quiz_sessions)) {
      if (v.quizId === quizId) delete this.data.quiz_sessions[k];
    }
    for (const [k, v] of Object.entries(this.data.responses)) {
      if (v.quizId === quizId) delete this.data.responses[k];
    }
    delete this.data.live_sessions[quizId];
    for (const [k, v] of Object.entries(this.data.live_responses)) {
      if (v.quizId === quizId) delete this.data.live_responses[k];
    }
    for (const [k, v] of Object.entries(this.data.live_leaderboards)) {
      if (v.quizId === quizId) delete this.data.live_leaderboards[k];
    }
    for (const [k, v] of Object.entries(this.data.integrity_events)) {
      if (v.quizId === quizId) delete this.data.integrity_events[k];
    }
    delete this.data.quiz_reports[quizId];
    this.persist();
  }

  async listQuestionsByQuiz(quizId: string): Promise<QuestionPublic[]> {
    return Object.values(this.data.questions)
      .filter((q) => q.quizId === quizId)
      .sort((a, b) => a.orderIndex - b.orderIndex);
  }

  async getQuestionById(questionId: string): Promise<QuestionPublic | null> {
    return this.data.questions[questionId] ?? null;
  }

  async saveQuestion(question: QuestionPublic): Promise<void> {
    this.data.questions[question.id] = question;
    this.persist();
  }

  async deleteQuestion(questionId: string): Promise<void> {
    delete this.data.questions[questionId];
    delete this.data.answer_keys[questionId];
    this.persist();
  }

  async listAnswerKeysByQuiz(quizId: string): Promise<AnswerKeyRecord[]> {
    return Object.values(this.data.answer_keys).filter((k) => k.quizId === quizId);
  }

  async getAnswerKeyByQuestionId(questionId: string): Promise<AnswerKeyRecord | null> {
    return this.data.answer_keys[questionId] ?? null;
  }

  async saveAnswerKey(key: AnswerKeyRecord): Promise<void> {
    this.data.answer_keys[key.questionId] = key;
    this.persist();
  }

  async deleteAnswerKey(questionId: string): Promise<void> {
    delete this.data.answer_keys[questionId];
    this.persist();
  }

  async listQuestionBank(): Promise<QuestionBankItem[]> {
    return Object.values(this.data.question_bank).sort((a, b) => b.updatedAt - a.updatedAt);
  }

  async getQuestionBankItem(id: string): Promise<QuestionBankItem | null> {
    return this.data.question_bank[id] ?? null;
  }

  async saveQuestionBankItem(item: QuestionBankItem): Promise<void> {
    this.data.question_bank[item.id] = item;
    this.persist();
  }

  async deleteQuestionBankItem(id: string): Promise<void> {
    delete this.data.question_bank[id];
    this.persist();
  }

  async getRegistration(quizId: string, userId: string): Promise<RegistrationRecord | null> {
    const id = `${quizId}_${userId}`;
    return this.data.registrations[id] ?? null;
  }

  async listRegistrationsByQuiz(quizId: string): Promise<RegistrationRecord[]> {
    return Object.values(this.data.registrations)
      .filter((r) => r.quizId === quizId)
      .sort((a, b) => b.registeredAt - a.registeredAt);
  }

  async listRegistrationsByUser(userId: string): Promise<RegistrationRecord[]> {
    return Object.values(this.data.registrations)
      .filter((r) => r.userId === userId)
      .sort((a, b) => b.registeredAt - a.registeredAt);
  }

  async listAllRegistrations(): Promise<RegistrationRecord[]> {
    return Object.values(this.data.registrations).sort((a, b) => b.registeredAt - a.registeredAt);
  }

  async saveRegistration(reg: RegistrationRecord): Promise<void> {
    this.data.registrations[reg.id] = reg;
    this.persist();
  }

  async getSessionById(sessionId: string): Promise<QuizSessionRecord | null> {
    return this.data.quiz_sessions[sessionId] ?? null;
  }

  async getSessionByQuizAndUser(quizId: string, userId: string): Promise<QuizSessionRecord | null> {
    return (
      Object.values(this.data.quiz_sessions).find(
        (s) => s.quizId === quizId && s.userId === userId
      ) ?? null
    );
  }

  async listSessionsByQuiz(quizId: string): Promise<QuizSessionRecord[]> {
    return Object.values(this.data.quiz_sessions)
      .filter((s) => s.quizId === quizId)
      .sort((a, b) => b.startedAt - a.startedAt);
  }

  async listSessionsByUser(userId: string): Promise<QuizSessionRecord[]> {
    return Object.values(this.data.quiz_sessions)
      .filter((s) => s.userId === userId)
      .sort((a, b) => b.startedAt - a.startedAt);
  }

  async saveSession(session: QuizSessionRecord): Promise<void> {
    this.data.quiz_sessions[session.id] = session;
    this.persist();
  }

  async listResponsesBySession(sessionId: string): Promise<QuestionResponseRecord[]> {
    return Object.values(this.data.responses).filter((r) => r.sessionId === sessionId);
  }

  async listResponsesByQuiz(quizId: string): Promise<QuestionResponseRecord[]> {
    return Object.values(this.data.responses).filter((r) => r.quizId === quizId);
  }

  async saveResponse(response: QuestionResponseRecord): Promise<void> {
    this.data.responses[response.id] = response;
    this.persist();
  }

  async listIntegrityEventsBySession(sessionId: string): Promise<IntegrityEventRecord[]> {
    return Object.values(this.data.integrity_events)
      .filter((e) => e.sessionId === sessionId)
      .sort((a, b) => a.timestamp - b.timestamp);
  }

  async listIntegrityEventsByQuiz(quizId: string): Promise<IntegrityEventRecord[]> {
    return Object.values(this.data.integrity_events)
      .filter((e) => e.quizId === quizId)
      .sort((a, b) => a.timestamp - b.timestamp);
  }

  async listAllIntegrityEvents(): Promise<IntegrityEventRecord[]> {
    return Object.values(this.data.integrity_events).sort((a, b) => b.timestamp - a.timestamp);
  }

  async saveIntegrityEvent(event: IntegrityEventRecord): Promise<void> {
    this.data.integrity_events[event.id] = event;
    this.persist();
  }

  async getQuizReport(quizId: string): Promise<QuizReportRecord | null> {
    return this.data.quiz_reports[quizId] ?? null;
  }

  async listQuizReports(): Promise<QuizReportRecord[]> {
    return Object.values(this.data.quiz_reports).sort((a, b) => b.preparedAt - a.preparedAt);
  }

  async saveQuizReport(report: QuizReportRecord): Promise<void> {
    this.data.quiz_reports[report.quizId] = report;
    this.persist();
  }

  async getLiveSession(quizId: string): Promise<LiveQuizSessionState | null> {
    return this.data.live_sessions[quizId] ?? null;
  }

  async saveLiveSession(state: LiveQuizSessionState): Promise<void> {
    this.data.live_sessions[state.quizId] = state;
    this.persist();
  }

  async getLiveResponse(
    quizId: string,
    questionId: string,
    userId: string
  ): Promise<LiveResponseRecord | null> {
    const id = `${quizId}_${questionId}_${userId}`;
    return this.data.live_responses[id] ?? null;
  }

  async listLiveResponsesByQuiz(quizId: string): Promise<LiveResponseRecord[]> {
    return Object.values(this.data.live_responses).filter((r) => r.quizId === quizId);
  }

  async listLiveResponsesByQuizAndQuestion(
    quizId: string,
    questionId: string
  ): Promise<LiveResponseRecord[]> {
    return Object.values(this.data.live_responses).filter(
      (r) => r.quizId === quizId && r.questionId === questionId
    );
  }

  async listLiveResponsesByQuizAndUser(
    quizId: string,
    userId: string
  ): Promise<LiveResponseRecord[]> {
    return Object.values(this.data.live_responses).filter(
      (r) => r.quizId === quizId && r.userId === userId
    );
  }

  async saveLiveResponse(response: LiveResponseRecord): Promise<void> {
    this.data.live_responses[response.id] = response;
    this.persist();
  }

  async listLiveLeaderboardByQuiz(quizId: string): Promise<LiveLeaderboardEntry[]> {
    return Object.values(this.data.live_leaderboards)
      .filter((e) => e.quizId === quizId)
      .sort((a, b) => a.rank - b.rank);
  }

  async replaceLiveLeaderboardForQuiz(
    quizId: string,
    entries: LiveLeaderboardEntry[]
  ): Promise<void> {
    for (const [k, v] of Object.entries(this.data.live_leaderboards)) {
      if (v.quizId === quizId) {
        delete this.data.live_leaderboards[k];
      }
    }
    for (const entry of entries) {
      this.data.live_leaderboards[entry.id] = entry;
    }
    this.persist();
  }

  async listAuditLogs(limit = 200): Promise<AuditLogRecord[]> {
    return Object.values(this.data.audit_logs)
      .sort((a, b) => b.timestamp - a.timestamp)
      .slice(0, limit);
  }

  async appendAuditLog(log: AuditLogRecord): Promise<void> {
    this.data.audit_logs[log.id] = log;
    this.persist();
  }

  async getPlatformStatusCounts(): Promise<{
    hasAdmin: boolean;
    publishedQuizzes: number;
    liveQuizzes: number;
    completedQuizzes: number;
    registeredParticipants: number;
  }> {
    const users = Object.values(this.data.users);
    const quizzes = Object.values(this.data.quizzes);
    const publishedStatuses = new Set(['PUBLISHED', 'READY', 'LIVE', 'PAUSED', 'COMPLETED']);
    return {
      hasAdmin: users.some((u) => u.role === 'ADMIN'),
      publishedQuizzes: quizzes.filter((q) => publishedStatuses.has(q.status)).length,
      liveQuizzes: quizzes.filter((q) => q.status === 'LIVE' || q.status === 'PAUSED').length,
      completedQuizzes: quizzes.filter((q) => q.status === 'COMPLETED').length,
      registeredParticipants: Object.keys(this.data.participants).length,
    };
  }

  async getAdminOverviewCounts(): Promise<AdminOverviewStats> {
    const quizzes = Object.values(this.data.quizzes);
    const reports = Object.values(this.data.quiz_reports);
    return {
      totalQuizzes: quizzes.length,
      upcomingQuizzes: quizzes.filter((q) => q.status === 'PUBLISHED' || q.status === 'READY').length,
      activeQuizzes: quizzes.filter((q) => q.status === 'LIVE' || q.status === 'PAUSED').length,
      completedQuizzes: quizzes.filter((q) => q.status === 'COMPLETED' || q.status === 'ARCHIVED').length,
      registeredParticipants: Object.keys(this.data.participants).length,
      quizzesUnderPreparation: quizzes.filter((q) => q.status === 'DRAFT' || q.status === 'PREPARATION').length,
      resultsAwaitingApproval: reports.filter((r) => r.approvalStatus === 'AWAITING_APPROVAL').length,
      totalUsers: Object.keys(this.data.users).length,
    };
  }

  async getUserDirectoryCounts(): Promise<UserDirectoryCounts> {
    const users = Object.values(this.data.users);
    return {
      total: users.length,
      admins: users.filter((u) => u.role === 'ADMIN').length,
      quizMasters: users.filter((u) => u.role === 'QUIZ_MASTER').length,
      participants: users.filter((u) => u.role === 'PARTICIPANT').length,
      banned: users.filter((u) => Boolean(u.isBanned)).length,
    };
  }

  async countRegistrationsByQuiz(quizId: string): Promise<number> {
    return Object.values(this.data.registrations).filter(
      (r) => r.quizId === quizId && r.status === 'REGISTERED'
    ).length;
  }

  async countRegistrationsByUser(userId: string): Promise<number> {
    return Object.values(this.data.registrations).filter(
      (r) => r.userId === userId && r.status === 'REGISTERED'
    ).length;
  }

  async countSessionsByUser(userId: string): Promise<number> {
    return Object.values(this.data.quiz_sessions).filter((s) => s.userId === userId).length;
  }

  async countSessionsByQuizAndStatus(
    quizId: string,
    status: QuizSessionRecord['status']
  ): Promise<number> {
    return Object.values(this.data.quiz_sessions).filter(
      (s) => s.quizId === quizId && s.status === status
    ).length;
  }

  async countQuestionsByQuiz(quizId: string): Promise<number> {
    return Object.values(this.data.questions).filter((q) => q.quizId === quizId).length;
  }

  async countLiveResponsesByQuizAndQuestion(quizId: string, questionId: string): Promise<number> {
    return Object.values(this.data.live_responses).filter(
      (r) => r.quizId === quizId && r.questionId === questionId
    ).length;
  }

  private paginateArray<T extends { id: string }>(
    sorted: T[],
    limit = 25,
    cursor?: string | null
  ): PaginatedResponse<T> {
    const pageLimit = Math.max(1, Math.min(200, limit));
    let startIdx = 0;
    if (cursor) {
      const idx = sorted.findIndex((item) => item.id === cursor);
      if (idx >= 0) startIdx = idx + 1;
    }
    const slice = sorted.slice(startIdx, startIdx + pageLimit);
    const hasMore = startIdx + pageLimit < sorted.length;
    return {
      items: slice,
      nextCursor: hasMore && slice.length > 0 ? slice[slice.length - 1].id : null,
      hasMore,
    };
  }

  async listUsersPage(options?: {
    role?: UserRecord['role'];
    status?: 'ACTIVE' | 'BANNED';
    limit?: number;
    cursor?: string | null;
  }): Promise<PaginatedResponse<UserRecord>> {
    const filtered = Object.values(this.data.users)
      .filter((u) => {
        if (options?.role && u.role !== options.role) return false;
        if (options?.status === 'BANNED' && !u.isBanned) return false;
        if (options?.status === 'ACTIVE' && (u.isBanned || !u.isActive)) return false;
        return true;
      })
      .sort((a, b) => b.createdAt - a.createdAt);
    return this.paginateArray(filtered, options?.limit ?? 25, options?.cursor);
  }

  async listQuizzesByQuizMaster(userId: string): Promise<QuizEvent[]> {
    return Object.values(this.data.quizzes)
      .filter((q) => q.assignedQuizMasterIds.includes(userId))
      .sort((a, b) => b.updatedAt - a.updatedAt);
  }

  async listPublishedQuizzesPage(options?: {
    limit?: number;
    cursor?: string | null;
  }): Promise<PaginatedResponse<QuizEvent>> {
    const all = await this.listPublishedQuizzes();
    return this.paginateArray(all, options?.limit ?? 40, options?.cursor);
  }

  async listQuestionBankPage(options?: {
    ownerId?: string;
    isAdmin?: boolean;
    subject?: string;
    category?: string;
    limit?: number;
    cursor?: string | null;
  }): Promise<PaginatedResponse<QuestionBankItem>> {
    const filtered = Object.values(this.data.question_bank)
      .filter((item) => {
        if (!options?.isAdmin && options?.ownerId) {
          if (item.ownerId !== options.ownerId && !item.isSharedWithCouncil) return false;
        }
        if (options?.subject && item.subject.toLowerCase() !== options.subject.toLowerCase()) {
          return false;
        }
        if (options?.category && item.category.toLowerCase() !== options.category.toLowerCase()) {
          return false;
        }
        return true;
      })
      .sort((a, b) => b.updatedAt - a.updatedAt);
    return this.paginateArray(filtered, options?.limit ?? 25, options?.cursor);
  }

  async listRegistrationsPage(options?: {
    quizId?: string;
    limit?: number;
    cursor?: string | null;
  }): Promise<PaginatedResponse<RegistrationRecord>> {
    const list = options?.quizId
      ? await this.listRegistrationsByQuiz(options.quizId)
      : await this.listAllRegistrations();
    return this.paginateArray(list, options?.limit ?? 50, options?.cursor);
  }

  async listAuditLogsPage(options?: {
    limit?: number;
    cursor?: string | null;
  }): Promise<PaginatedResponse<AuditLogRecord>> {
    const sorted = Object.values(this.data.audit_logs).sort((a, b) => b.timestamp - a.timestamp);
    return this.paginateArray(sorted, options?.limit ?? 50, options?.cursor);
  }

  async saveUserAndParticipant(user: UserRecord, profile: ParticipantProfile): Promise<void> {
    this.data.users[user.id] = {
      ...user,
      name: user.fullName,
      email: user.email.trim().toLowerCase(),
      accountStatus: user.isBanned ? 'BANNED' : user.isActive ? 'ACTIVE' : 'INACTIVE',
    };
    this.data.participants[profile.id] = profile;
    this.persist();
  }

  async saveQuestionWithKey(
    question: QuestionPublic,
    answerKey: AnswerKeyRecord,
    quizUpdate?: { quizId: string; status?: QuizStatus; questionCount?: number }
  ): Promise<void> {
    this.data.questions[question.id] = question;
    this.data.answer_keys[answerKey.questionId] = answerKey;
    if (quizUpdate && this.data.quizzes[quizUpdate.quizId]) {
      const q = this.data.quizzes[quizUpdate.quizId];
      this.data.quizzes[quizUpdate.quizId] = {
        ...q,
        ...(quizUpdate.status ? { status: quizUpdate.status } : {}),
        ...(typeof quizUpdate.questionCount === 'number'
          ? { questionCount: quizUpdate.questionCount }
          : {}),
        updatedAt: Date.now(),
      };
    }
    this.persist();
  }

  async deleteQuestionAndReindex(quizId: string, questionId: string): Promise<void> {
    delete this.data.questions[questionId];
    delete this.data.answer_keys[questionId];
    const remaining = Object.values(this.data.questions)
      .filter((q) => q.quizId === quizId)
      .sort((a, b) => a.orderIndex - b.orderIndex);
    for (let i = 0; i < remaining.length; i += 1) {
      if (remaining[i].orderIndex !== i) {
        this.data.questions[remaining[i].id] = { ...remaining[i], orderIndex: i };
      }
    }
    if (this.data.quizzes[quizId]) {
      this.data.quizzes[quizId] = {
        ...this.data.quizzes[quizId],
        questionCount: remaining.length,
        updatedAt: Date.now(),
      };
    }
    this.persist();
  }

  async saveQuestionsBatch(questions: QuestionPublic[]): Promise<void> {
    for (const q of questions) {
      this.data.questions[q.id] = q;
    }
    this.persist();
  }

  async saveQuestionBankItemsBatch(items: QuestionBankItem[]): Promise<void> {
    for (const item of items) {
      this.data.question_bank[item.id] = item;
    }
    this.persist();
  }

  async saveQuestionsWithKeysBatch(
    questions: QuestionPublic[],
    answerKeys: AnswerKeyRecord[],
    quizUpdate?: { quizId: string; questionCount?: number }
  ): Promise<void> {
    for (const q of questions) {
      this.data.questions[q.id] = q;
    }
    for (const k of answerKeys) {
      this.data.answer_keys[k.questionId] = k;
    }
    if (quizUpdate && this.data.quizzes[quizUpdate.quizId]) {
      this.data.quizzes[quizUpdate.quizId] = {
        ...this.data.quizzes[quizUpdate.quizId],
        ...(typeof quizUpdate.questionCount === 'number'
          ? { questionCount: quizUpdate.questionCount }
          : {}),
        updatedAt: Date.now(),
      };
    }
    this.persist();
  }

  async saveSessionsBatch(sessions: QuizSessionRecord[]): Promise<void> {
    for (const s of sessions) {
      this.data.quiz_sessions[s.id] = s;
    }
    this.persist();
  }

  async saveResponsesBatch(responses: QuestionResponseRecord[]): Promise<void> {
    for (const r of responses) {
      this.data.responses[r.id] = r;
    }
    this.persist();
  }

  async saveQuizReportAndQuiz(report: QuizReportRecord, quiz: QuizEvent): Promise<void> {
    this.data.quiz_reports[report.quizId] = report;
    this.data.quizzes[quiz.id] = quiz;
    this.persist();
  }

  async registerParticipantForQuiz(reg: RegistrationRecord): Promise<void> {
    this.data.registrations[reg.id] = reg;
    const quiz = this.data.quizzes[reg.quizId];
    if (quiz) {
      this.data.quizzes[reg.quizId] = {
        ...quiz,
        registeredCount: await this.countRegistrationsByQuiz(reg.quizId),
      };
    }
    this.persist();
  }

  async saveLiveSubmissionBatch(params: {
    liveRecord: LiveResponseRecord;
    legacyRecord: QuestionResponseRecord;
    leaderboardEntries: LiveLeaderboardEntry[];
    liveSessionState: LiveQuizSessionState;
  }): Promise<void> {
    this.data.live_responses[params.liveRecord.id] = params.liveRecord;
    this.data.responses[params.legacyRecord.id] = params.legacyRecord;
    await this.replaceLiveLeaderboardForQuiz(
      params.liveRecord.quizId,
      params.leaderboardEntries
    );
    this.data.live_sessions[params.liveSessionState.quizId] = params.liveSessionState;
    this.persist();
  }

  async removeQuizMasterFromQuizzesAndDeleteUser(userId: string): Promise<void> {
    for (const quiz of Object.values(this.data.quizzes)) {
      if (quiz.assignedQuizMasterIds.includes(userId)) {
        this.data.quizzes[quiz.id] = {
          ...quiz,
          assignedQuizMasterIds: quiz.assignedQuizMasterIds.filter((id) => id !== userId),
          updatedAt: Date.now(),
        };
      }
    }
    await this.deleteUser(userId);
  }
}

export function isFirebaseServerConfigured(): boolean {
  const hasProject = Boolean(process.env.FIREBASE_PROJECT_ID?.trim());
  const hasJson = Boolean(process.env.FIREBASE_SERVICE_ACCOUNT_JSON?.trim());
  const hasSplit = Boolean(
    process.env.FIREBASE_CLIENT_EMAIL?.trim() && process.env.FIREBASE_PRIVATE_KEY?.trim()
  );
  return hasProject && (hasJson || hasSplit);
}

function localStorePathFor(databaseId: string): string {
  const safeName = databaseId.replace(/[^a-zA-Z0-9_-]/g, '') || 'default';
  return path.resolve(process.cwd(), 'data', `${safeName}-store.json`);
}

export function createPlatformRepository(): PlatformRepository {
  const databaseId = resolveFirestoreDatabaseId();
  if (isFirebaseServerConfigured()) {
    try {
      return new FirestoreRepository(databaseId);
    } catch (err) {
      console.error(
        'Failed to initialize Cloud Firestore Admin SDK; falling back to local runtime store:',
        err instanceof Error ? err.message : err
      );
    }
  }
  return new LocalJsonRepository(localStorePathFor(databaseId), databaseId);
}

/**
 * Probes the configured Cloud Firestore database (`(default)` by default).
 * Connects directly to Cloud Firestore when available, or gracefully falls back
 * to local JSON persistence if Cloud Firestore is not yet initialized.
 */
export async function createConnectedPlatformRepository(): Promise<{
  repo: PlatformRepository;
  databaseId: string;
  firestoreNotice: string | null;
}> {
  const databaseId = resolveFirestoreDatabaseId();
  if (isFirebaseServerConfigured()) {
    try {
      const firestoreRepo = new FirestoreRepository(databaseId);
      await firestoreRepo.ping();
      console.log(`Connected to Cloud Firestore database: "${databaseId}"`);
      return { repo: firestoreRepo, databaseId, firestoreNotice: null };
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      const isNotFound = msg.includes('NOT_FOUND') || msg.includes('does not exist');
      const notice = isNotFound
        ? `Cloud Firestore database "${databaseId}" has not been created yet in Firebase Console. Running on local persistence until you click Create Database in Firebase Console.`
        : `Cloud Firestore "${databaseId}" temporarily unreachable (${msg}). Running on local persistence.`;
      console.warn(notice);
      return {
        repo: new LocalJsonRepository(localStorePathFor(databaseId), databaseId),
        databaseId,
        firestoreNotice: notice,
      };
    }
  }

  return {
    repo: new LocalJsonRepository(localStorePathFor(databaseId), databaseId),
    databaseId,
    firestoreNotice: null,
  };
}
