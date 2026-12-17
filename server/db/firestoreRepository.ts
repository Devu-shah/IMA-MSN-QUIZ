// ============================================================================
// CLOUD FIRESTORE REPOSITORY (Firebase Admin SDK)
// Implements PlatformRepository directly against the user's Cloud Firestore
// project across all collections:
//   users, participants, quizzes, questions, answer_keys, question_bank,
//   registrations, quiz_sessions, responses, live_sessions, live_responses,
//   live_leaderboards, integrity_events, quiz_reports, quiz_results, audit_logs
// ============================================================================

import fs from 'fs';
import path from 'path';
import { cert, getApps, initializeApp, type App, type ServiceAccount } from 'firebase-admin/app';
import { getAuth, type DecodedIdToken } from 'firebase-admin/auth';
import { FieldPath, FieldValue, getFirestore, type Firestore } from 'firebase-admin/firestore';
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
import type { PlatformRepository } from './repository';

const ADMIN_APP_NAME = 'ima-msn-platform-admin';

interface AppletConfigFile {
  projectId?: string;
  firestoreDatabaseId?: string;
}

function readAppletConfigFile(): AppletConfigFile | null {
  try {
    const configPath = path.resolve(process.cwd(), 'firebase-applet-config.json');
    if (!fs.existsSync(configPath)) return null;
    const raw = fs.readFileSync(configPath, 'utf-8');
    const parsed = JSON.parse(raw) as AppletConfigFile;
    if (
      parsed.projectId === 'remixed-project-id' ||
      parsed.firestoreDatabaseId === 'remixed-firestore-database-id'
    ) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

function resolveServiceAccount(): { projectId: string; serviceAccount: ServiceAccount } {
  const envProjectId = process.env.FIREBASE_PROJECT_ID?.trim() ?? '';
  const rawJson = process.env.FIREBASE_SERVICE_ACCOUNT_JSON?.trim() ?? '';

  if (rawJson) {
    const parsed = JSON.parse(rawJson) as {
      project_id?: string;
      client_email?: string;
      private_key?: string;
      projectId?: string;
      clientEmail?: string;
      privateKey?: string;
    };
    const projectId = envProjectId || parsed.project_id || parsed.projectId || '';
    const clientEmail = parsed.client_email || parsed.clientEmail || '';
    const privateKey = (parsed.private_key || parsed.privateKey || '').replace(/\\n/g, '\n');

    if (!projectId || !clientEmail || !privateKey) {
      throw new Error('FIREBASE_SERVICE_ACCOUNT_JSON is missing project_id, client_email, or private_key.');
    }

    return {
      projectId,
      serviceAccount: { projectId, clientEmail, privateKey },
    };
  }

  const clientEmail = process.env.FIREBASE_CLIENT_EMAIL?.trim() ?? '';
  const privateKey = (process.env.FIREBASE_PRIVATE_KEY ?? '').replace(/\\n/g, '\n').trim();

  if (!envProjectId || !clientEmail || !privateKey) {
    throw new Error(
      'Missing Firebase Admin credentials (FIREBASE_PROJECT_ID + FIREBASE_SERVICE_ACCOUNT_JSON or FIREBASE_CLIENT_EMAIL/FIREBASE_PRIVATE_KEY).'
    );
  }

  return {
    projectId: envProjectId,
    serviceAccount: { projectId: envProjectId, clientEmail, privateKey },
  };
}

export const DEFAULT_FIRESTORE_DATABASE_ID = '(default)';

export function resolveFirestoreDatabaseId(): string {
  const configured = process.env.FIREBASE_DATABASE_ID?.trim();
  if (configured) {
    return configured.toLowerCase() === 'default' ? DEFAULT_FIRESTORE_DATABASE_ID : configured;
  }
  const applet = readAppletConfigFile();
  const appletDb = applet?.firestoreDatabaseId?.trim();
  if (appletDb) {
    return appletDb;
  }
  return DEFAULT_FIRESTORE_DATABASE_ID;
}

function readFirebaseConfigEnvProjectId(): string | undefined {
  const raw = process.env.FIREBASE_CONFIG?.trim();
  if (!raw || !raw.startsWith('{')) return undefined;
  try {
    const parsed = JSON.parse(raw) as { projectId?: string };
    return parsed.projectId?.trim() || undefined;
  } catch {
    return undefined;
  }
}

export function getOrCreateFirebaseAdminApp(): App {
  const existing = getApps().find((a) => a.name === ADMIN_APP_NAME);
  if (existing) {
    return existing;
  }
  const hasCreds = Boolean(
    process.env.FIREBASE_SERVICE_ACCOUNT_JSON?.trim() ||
      (process.env.FIREBASE_CLIENT_EMAIL?.trim() && process.env.FIREBASE_PRIVATE_KEY?.trim())
  );
  if (hasCreds) {
    const { projectId, serviceAccount } = resolveServiceAccount();
    return initializeApp(
      {
        credential: cert(serviceAccount),
        projectId,
      },
      ADMIN_APP_NAME
    );
  }
  const defaultApp = getApps()[0];
  if (defaultApp) {
    return defaultApp;
  }
  const applet = readAppletConfigFile();
  const projectId =
    process.env.FIREBASE_PROJECT_ID?.trim() ||
    process.env.VITE_FIREBASE_PROJECT_ID?.trim() ||
    process.env.GCLOUD_PROJECT?.trim() ||
    process.env.GOOGLE_CLOUD_PROJECT?.trim() ||
    readFirebaseConfigEnvProjectId() ||
    applet?.projectId?.trim();
  if (!projectId) {
    throw new Error('Firebase Project ID is not configured for ID token verification.');
  }
  return initializeApp({ projectId }, ADMIN_APP_NAME);
}

/**
 * Verifies a Firebase Client ID Token strictly on the server using firebase-admin/auth.
 */
export async function verifyFirebaseIdToken(idToken: string): Promise<DecodedIdToken> {
  const app = getOrCreateFirebaseAdminApp();
  return getAuth(app).verifyIdToken(idToken);
}

function getOrCreateFirestore(databaseId: string): Firestore {
  const app = getOrCreateFirebaseAdminApp();

  const db =
    databaseId === '(default)' ? getFirestore(app) : getFirestore(app, databaseId);

  try {
    db.settings({ ignoreUndefinedProperties: true });
  } catch {
    // Already initialized settings on hot reuse
  }
  return db;
}

export class FirestoreRepository implements PlatformRepository {
  public readonly mode = 'FIRESTORE' as const;
  public readonly databaseId: string;
  private readonly db: Firestore;

  constructor(databaseId?: string) {
    this.databaseId = databaseId ? databaseId.trim() : resolveFirestoreDatabaseId();
    this.db = getOrCreateFirestore(this.databaseId);
  }

  async ping(): Promise<void> {
    await this.db.collection('users').limit(1).get();
  }

  private async deleteDocsInBatches(refs: FirebaseFirestore.DocumentReference[]): Promise<void> {
    const CHUNK = 400;
    for (let i = 0; i < refs.length; i += CHUNK) {
      const batch = this.db.batch();
      for (const ref of refs.slice(i, i + CHUNK)) {
        batch.delete(ref);
      }
      await batch.commit();
    }
  }

  private async commitSetsInBatches(
    entries: Array<{ ref: FirebaseFirestore.DocumentReference; data: FirebaseFirestore.DocumentData }>
  ): Promise<void> {
    const CHUNK = 400;
    for (let i = 0; i < entries.length; i += CHUNK) {
      const batch = this.db.batch();
      for (const entry of entries.slice(i, i + CHUNK)) {
        batch.set(entry.ref, entry.data);
      }
      await batch.commit();
    }
  }

  private async countQuery(query: FirebaseFirestore.Query): Promise<number> {
    const snap = await query.count().get();
    return snap.data().count;
  }

  private isIndexMissingError(err: unknown): boolean {
    if (!err || typeof err !== 'object') return false;
    const msg = err instanceof Error ? err.message : String(err);
    const code = (err as { code?: unknown }).code;
    return code === 9 || msg.includes('FAILED_PRECONDITION') || msg.includes('requires an index');
  }

  private async withIndexFallback<T>(
    indexedQuery: () => Promise<T>,
    fallbackQuery: () => Promise<T>
  ): Promise<T> {
    try {
      return await indexedQuery();
    } catch (err) {
      if (this.isIndexMissingError(err)) {
        return await fallbackQuery();
      }
      throw err;
    }
  }

  private normalizeUser(user: UserRecord): UserRecord {
    return {
      ...user,
      name: user.fullName,
      email: user.email.trim().toLowerCase(),
      accountStatus: user.isBanned ? 'BANNED' : user.isActive ? 'ACTIVE' : 'INACTIVE',
    };
  }

  private toLiveSessionPayload(state: LiveQuizSessionState): Record<string, unknown> {
    return {
      ...state,
      isPaused: state.status === 'PAUSED',
      answersLocked: state.responsesLocked,
      leaderboardVisible: state.displayLeaderboard,
    };
  }

  private async buildQuizResultsEntries(
    report: QuizReportRecord
  ): Promise<Array<{ ref: FirebaseFirestore.DocumentReference; data: FirebaseFirestore.DocumentData }>> {
    if (report.leaderboard.length === 0) return [];
    const needsLookup = report.leaderboard.some(
      (entry) => !entry.sessionId.startsWith(`live_${report.quizId}_`)
    );
    const sessions = needsLookup ? await this.listSessionsByQuiz(report.quizId) : [];
    const userBySessionId = new Map(sessions.map((s) => [s.id, s.userId]));
    const updatedAt = Date.now();

    return report.leaderboard.map((entry) => {
      const resultDocId = `${report.quizId}_${entry.participantId}`;
      const derivedUserId =
        userBySessionId.get(entry.sessionId) ??
        (entry.sessionId.startsWith(`live_${report.quizId}_`)
          ? entry.sessionId.slice(`live_${report.quizId}_`.length)
          : undefined);
      return {
        ref: this.db.collection('quiz_results').doc(resultDocId),
        data: {
          id: resultDocId,
          quizId: report.quizId,
          quizTitle: report.quizTitle,
          sessionId: entry.sessionId,
          userId: derivedUserId,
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
      };
    });
  }

  // --------------------------------------------------------------------------
  // Users
  // --------------------------------------------------------------------------
  async getUserById(id: string): Promise<UserRecord | null> {
    const snap = await this.db.collection('users').doc(id).get();
    return snap.exists ? (snap.data() as UserRecord) : null;
  }

  async getUserByUid(uid: string): Promise<UserRecord | null> {
    const byDoc = await this.getUserById(uid);
    if (byDoc) return byDoc;
    const snap = await this.db.collection('users').where('uid', '==', uid).limit(1).get();
    if (!snap.empty) {
      return snap.docs[0].data() as UserRecord;
    }
    return null;
  }

  async getUserByEmail(email: string): Promise<UserRecord | null> {
    const norm = email.trim().toLowerCase();
    const snap = await this.db.collection('users').where('email', '==', norm).limit(1).get();
    if (!snap.empty) {
      return snap.docs[0].data() as UserRecord;
    }
    return null;
  }

  async listUsers(role?: UserRecord['role']): Promise<UserRecord[]> {
    const query = role
      ? this.db.collection('users').where('role', '==', role)
      : this.db.collection('users');
    const snap = await query.get();
    return snap.docs.map((d) => d.data() as UserRecord);
  }

  async saveUser(user: UserRecord): Promise<void> {
    await this.db.collection('users').doc(user.id).set(this.normalizeUser(user));
  }

  async deleteUser(userId: string): Promise<void> {
    const relatedCollections = [
      'registrations',
      'quiz_sessions',
      'responses',
      'live_responses',
      'integrity_events',
      'quiz_results',
    ];

    const refs: FirebaseFirestore.DocumentReference[] = [
      this.db.collection('users').doc(userId),
      this.db.collection('participants').doc(userId),
    ];

    const snaps = await Promise.all(
      relatedCollections.map((col) => this.db.collection(col).where('userId', '==', userId).get())
    );
    for (const snap of snaps) {
      for (const doc of snap.docs) {
        refs.push(doc.ref);
      }
    }

    await this.deleteDocsInBatches(refs);
  }

  // --------------------------------------------------------------------------
  // Participants
  // --------------------------------------------------------------------------
  async getParticipantById(userId: string): Promise<ParticipantProfile | null> {
    const snap = await this.db.collection('participants').doc(userId).get();
    return snap.exists ? (snap.data() as ParticipantProfile) : null;
  }

  async listParticipants(): Promise<ParticipantProfile[]> {
    const snap = await this.db.collection('participants').get();
    return snap.docs
      .map((d) => d.data() as ParticipantProfile)
      .sort((a, b) => b.createdAt - a.createdAt);
  }

  async saveParticipant(profile: ParticipantProfile): Promise<void> {
    await this.db.collection('participants').doc(profile.id).set(profile);
  }

  async deleteParticipant(userId: string): Promise<void> {
    await this.db.collection('participants').doc(userId).delete();
  }

  // --------------------------------------------------------------------------
  // Quizzes
  // --------------------------------------------------------------------------
  async getQuizById(quizId: string): Promise<QuizEvent | null> {
    const snap = await this.db.collection('quizzes').doc(quizId).get();
    return snap.exists ? (snap.data() as QuizEvent) : null;
  }

  async listQuizzes(): Promise<QuizEvent[]> {
    const snap = await this.db.collection('quizzes').orderBy('updatedAt', 'desc').get();
    return snap.docs.map((d) => d.data() as QuizEvent);
  }

  async listPublishedQuizzes(): Promise<QuizEvent[]> {
    return this.withIndexFallback(
      async () => {
        const snap = await this.db
          .collection('quizzes')
          .where('status', 'in', ['PUBLISHED', 'READY', 'LIVE', 'PAUSED', 'COMPLETED'])
          .orderBy('updatedAt', 'desc')
          .get();
        return snap.docs.map((d) => d.data() as QuizEvent);
      },
      async () => {
        const snap = await this.db
          .collection('quizzes')
          .where('status', 'in', ['PUBLISHED', 'READY', 'LIVE', 'PAUSED', 'COMPLETED'])
          .get();
        return snap.docs
          .map((d) => d.data() as QuizEvent)
          .sort((a, b) => b.updatedAt - a.updatedAt);
      }
    );
  }

  async saveQuiz(quiz: QuizEvent): Promise<void> {
    await this.db.collection('quizzes').doc(quiz.id).set(quiz);
  }

  async deleteQuiz(quizId: string): Promise<void> {
    const relatedCollections = [
      'questions',
      'answer_keys',
      'registrations',
      'quiz_sessions',
      'responses',
      'live_responses',
      'integrity_events',
      'quiz_results',
    ];

    const refs: FirebaseFirestore.DocumentReference[] = [
      this.db.collection('quizzes').doc(quizId),
      this.db.collection('live_sessions').doc(quizId),
      this.db.collection('live_leaderboards').doc(quizId),
      this.db.collection('quiz_reports').doc(quizId),
    ];

    const snaps = await Promise.all(
      relatedCollections.map((col) => this.db.collection(col).where('quizId', '==', quizId).get())
    );
    for (const snap of snaps) {
      for (const doc of snap.docs) {
        refs.push(doc.ref);
      }
    }

    await this.deleteDocsInBatches(refs);
  }

  // --------------------------------------------------------------------------
  // Questions & Separated Answer Keys
  // --------------------------------------------------------------------------
  async listQuestionsByQuiz(quizId: string): Promise<QuestionPublic[]> {
    return this.withIndexFallback(
      async () => {
        const snap = await this.db
          .collection('questions')
          .where('quizId', '==', quizId)
          .orderBy('orderIndex', 'asc')
          .get();
        return snap.docs.map((d) => d.data() as QuestionPublic);
      },
      async () => {
        const snap = await this.db.collection('questions').where('quizId', '==', quizId).get();
        return snap.docs
          .map((d) => d.data() as QuestionPublic)
          .sort((a, b) => a.orderIndex - b.orderIndex);
      }
    );
  }

  async getQuestionById(questionId: string): Promise<QuestionPublic | null> {
    const snap = await this.db.collection('questions').doc(questionId).get();
    return snap.exists ? (snap.data() as QuestionPublic) : null;
  }

  async saveQuestion(question: QuestionPublic): Promise<void> {
    await this.db.collection('questions').doc(question.id).set(question);
  }

  async deleteQuestion(questionId: string): Promise<void> {
    const batch = this.db.batch();
    batch.delete(this.db.collection('questions').doc(questionId));
    batch.delete(this.db.collection('answer_keys').doc(questionId));
    await batch.commit();
  }

  async listAnswerKeysByQuiz(quizId: string): Promise<AnswerKeyRecord[]> {
    const snap = await this.db.collection('answer_keys').where('quizId', '==', quizId).get();
    return snap.docs.map((d) => d.data() as AnswerKeyRecord);
  }

  async getAnswerKeyByQuestionId(questionId: string): Promise<AnswerKeyRecord | null> {
    const snap = await this.db.collection('answer_keys').doc(questionId).get();
    return snap.exists ? (snap.data() as AnswerKeyRecord) : null;
  }

  async saveAnswerKey(key: AnswerKeyRecord): Promise<void> {
    await this.db.collection('answer_keys').doc(key.questionId).set(key);
  }

  async deleteAnswerKey(questionId: string): Promise<void> {
    await this.db.collection('answer_keys').doc(questionId).delete();
  }

  // --------------------------------------------------------------------------
  // Question Bank
  // --------------------------------------------------------------------------
  async listQuestionBank(): Promise<QuestionBankItem[]> {
    const snap = await this.db.collection('question_bank').get();
    return snap.docs
      .map((d) => d.data() as QuestionBankItem)
      .sort((a, b) => b.updatedAt - a.updatedAt);
  }

  async getQuestionBankItem(id: string): Promise<QuestionBankItem | null> {
    const snap = await this.db.collection('question_bank').doc(id).get();
    return snap.exists ? (snap.data() as QuestionBankItem) : null;
  }

  async saveQuestionBankItem(item: QuestionBankItem): Promise<void> {
    await this.db.collection('question_bank').doc(item.id).set(item);
  }

  async deleteQuestionBankItem(id: string): Promise<void> {
    await this.db.collection('question_bank').doc(id).delete();
  }

  // --------------------------------------------------------------------------
  // Registrations
  // --------------------------------------------------------------------------
  async getRegistration(quizId: string, userId: string): Promise<RegistrationRecord | null> {
    const snap = await this.db.collection('registrations').doc(`${quizId}_${userId}`).get();
    return snap.exists ? (snap.data() as RegistrationRecord) : null;
  }

  async listRegistrationsByQuiz(quizId: string): Promise<RegistrationRecord[]> {
    return this.withIndexFallback(
      async () => {
        const snap = await this.db
          .collection('registrations')
          .where('quizId', '==', quizId)
          .orderBy('registeredAt', 'desc')
          .get();
        return snap.docs.map((d) => d.data() as RegistrationRecord);
      },
      async () => {
        const snap = await this.db.collection('registrations').where('quizId', '==', quizId).get();
        return snap.docs
          .map((d) => d.data() as RegistrationRecord)
          .sort((a, b) => b.registeredAt - a.registeredAt);
      }
    );
  }

  async listRegistrationsByUser(userId: string): Promise<RegistrationRecord[]> {
    const snap = await this.db.collection('registrations').where('userId', '==', userId).get();
    return snap.docs
      .map((d) => d.data() as RegistrationRecord)
      .sort((a, b) => b.registeredAt - a.registeredAt);
  }

  async listAllRegistrations(): Promise<RegistrationRecord[]> {
    const snap = await this.db.collection('registrations').get();
    return snap.docs
      .map((d) => d.data() as RegistrationRecord)
      .sort((a, b) => b.registeredAt - a.registeredAt);
  }

  async saveRegistration(reg: RegistrationRecord): Promise<void> {
    await this.db.collection('registrations').doc(reg.id).set(reg);
  }

  // --------------------------------------------------------------------------
  // Quiz Sessions
  // --------------------------------------------------------------------------
  async getSessionById(sessionId: string): Promise<QuizSessionRecord | null> {
    const snap = await this.db.collection('quiz_sessions').doc(sessionId).get();
    return snap.exists ? (snap.data() as QuizSessionRecord) : null;
  }

  async getSessionByQuizAndUser(quizId: string, userId: string): Promise<QuizSessionRecord | null> {
    const snap = await this.db
      .collection('quiz_sessions')
      .where('quizId', '==', quizId)
      .where('userId', '==', userId)
      .limit(1)
      .get();
    if (!snap.empty) {
      return snap.docs[0].data() as QuizSessionRecord;
    }
    return null;
  }

  async listSessionsByQuiz(quizId: string): Promise<QuizSessionRecord[]> {
    const snap = await this.db.collection('quiz_sessions').where('quizId', '==', quizId).get();
    return snap.docs
      .map((d) => d.data() as QuizSessionRecord)
      .sort((a, b) => b.startedAt - a.startedAt);
  }

  async listSessionsByUser(userId: string): Promise<QuizSessionRecord[]> {
    const snap = await this.db.collection('quiz_sessions').where('userId', '==', userId).get();
    return snap.docs
      .map((d) => d.data() as QuizSessionRecord)
      .sort((a, b) => b.startedAt - a.startedAt);
  }

  async saveSession(session: QuizSessionRecord): Promise<void> {
    await this.db.collection('quiz_sessions').doc(session.id).set(session);
  }

  // --------------------------------------------------------------------------
  // Responses
  // --------------------------------------------------------------------------
  async listResponsesBySession(sessionId: string): Promise<QuestionResponseRecord[]> {
    const snap = await this.db.collection('responses').where('sessionId', '==', sessionId).get();
    return snap.docs.map((d) => d.data() as QuestionResponseRecord);
  }

  async listResponsesByQuiz(quizId: string): Promise<QuestionResponseRecord[]> {
    const snap = await this.db.collection('responses').where('quizId', '==', quizId).get();
    return snap.docs.map((d) => d.data() as QuestionResponseRecord);
  }

  async saveResponse(response: QuestionResponseRecord): Promise<void> {
    await this.db.collection('responses').doc(response.id).set(response);
  }

  // --------------------------------------------------------------------------
  // Integrity Events
  // --------------------------------------------------------------------------
  async listIntegrityEventsBySession(sessionId: string): Promise<IntegrityEventRecord[]> {
    const snap = await this.db
      .collection('integrity_events')
      .where('sessionId', '==', sessionId)
      .get();
    return snap.docs
      .map((d) => d.data() as IntegrityEventRecord)
      .sort((a, b) => a.timestamp - b.timestamp);
  }

  async listIntegrityEventsByQuiz(quizId: string): Promise<IntegrityEventRecord[]> {
    const snap = await this.db.collection('integrity_events').where('quizId', '==', quizId).get();
    return snap.docs
      .map((d) => d.data() as IntegrityEventRecord)
      .sort((a, b) => a.timestamp - b.timestamp);
  }

  async listAllIntegrityEvents(): Promise<IntegrityEventRecord[]> {
    const snap = await this.db.collection('integrity_events').get();
    return snap.docs
      .map((d) => d.data() as IntegrityEventRecord)
      .sort((a, b) => b.timestamp - a.timestamp);
  }

  async saveIntegrityEvent(event: IntegrityEventRecord): Promise<void> {
    await this.db.collection('integrity_events').doc(event.id).set(event);
  }

  // --------------------------------------------------------------------------
  // Quiz Reports & Official Participant Results
  // --------------------------------------------------------------------------
  async getQuizReport(quizId: string): Promise<QuizReportRecord | null> {
    const snap = await this.db.collection('quiz_reports').doc(quizId).get();
    return snap.exists ? (snap.data() as QuizReportRecord) : null;
  }

  async listQuizReports(): Promise<QuizReportRecord[]> {
    const snap = await this.db.collection('quiz_reports').get();
    return snap.docs
      .map((d) => d.data() as QuizReportRecord)
      .sort((a, b) => b.preparedAt - a.preparedAt);
  }

  async saveQuizReport(report: QuizReportRecord): Promise<void> {
    const resultEntries = await this.buildQuizResultsEntries(report);
    await this.commitSetsInBatches([
      { ref: this.db.collection('quiz_reports').doc(report.quizId), data: report },
      ...resultEntries,
    ]);
  }

  // --------------------------------------------------------------------------
  // Host-Controlled Live Quiz Collections
  // --------------------------------------------------------------------------
  async getLiveSession(quizId: string): Promise<LiveQuizSessionState | null> {
    const snap = await this.db.collection('live_sessions').doc(quizId).get();
    return snap.exists ? (snap.data() as LiveQuizSessionState) : null;
  }

  async saveLiveSession(state: LiveQuizSessionState): Promise<void> {
    await this.db.collection('live_sessions').doc(state.quizId).set(this.toLiveSessionPayload(state));
  }

  async getLiveResponse(
    quizId: string,
    questionId: string,
    userId: string
  ): Promise<LiveResponseRecord | null> {
    const snap = await this.db
      .collection('live_responses')
      .doc(`${quizId}_${questionId}_${userId}`)
      .get();
    return snap.exists ? (snap.data() as LiveResponseRecord) : null;
  }

  async listLiveResponsesByQuiz(quizId: string): Promise<LiveResponseRecord[]> {
    const snap = await this.db.collection('live_responses').where('quizId', '==', quizId).get();
    return snap.docs.map((d) => d.data() as LiveResponseRecord);
  }

  async listLiveResponsesByQuizAndQuestion(
    quizId: string,
    questionId: string
  ): Promise<LiveResponseRecord[]> {
    const snap = await this.db
      .collection('live_responses')
      .where('quizId', '==', quizId)
      .where('questionId', '==', questionId)
      .get();
    return snap.docs.map((d) => d.data() as LiveResponseRecord);
  }

  async listLiveResponsesByQuizAndUser(
    quizId: string,
    userId: string
  ): Promise<LiveResponseRecord[]> {
    const snap = await this.db
      .collection('live_responses')
      .where('quizId', '==', quizId)
      .where('userId', '==', userId)
      .get();
    return snap.docs.map((d) => d.data() as LiveResponseRecord);
  }

  async saveLiveResponse(response: LiveResponseRecord): Promise<void> {
    await this.db.collection('live_responses').doc(response.id).set(response);
  }

  /**
   * Single-document leaderboard storage at live_leaderboards/{quizId}
   * Minimizes Firestore reads/writes (1 read/write instead of N) and aligns
   * directly with firebase/firestore.rules live_leaderboards/{quizId}.
   */
  async listLiveLeaderboardByQuiz(quizId: string): Promise<LiveLeaderboardEntry[]> {
    const snap = await this.db.collection('live_leaderboards').doc(quizId).get();
    if (!snap.exists) return [];
    const data = snap.data() as { entries?: LiveLeaderboardEntry[] };
    return Array.isArray(data.entries)
      ? [...data.entries].sort((a, b) => a.rank - b.rank)
      : [];
  }

  async replaceLiveLeaderboardForQuiz(
    quizId: string,
    entries: LiveLeaderboardEntry[]
  ): Promise<void> {
    await this.db.collection('live_leaderboards').doc(quizId).set({
      quizId,
      updatedAt: Date.now(),
      entries,
    });
  }

  // --------------------------------------------------------------------------
  // Audit Logs
  // --------------------------------------------------------------------------
  async listAuditLogs(limit = 200): Promise<AuditLogRecord[]> {
    const snap = await this.db
      .collection('audit_logs')
      .orderBy('timestamp', 'desc')
      .limit(limit)
      .get();
    return snap.docs.map((d) => d.data() as AuditLogRecord);
  }

  async appendAuditLog(log: AuditLogRecord): Promise<void> {
    await this.db.collection('audit_logs').doc(log.id).set(log);
  }

  // --------------------------------------------------------------------------
  // Optimized Aggregate Counts (avoid reading full collections)
  // --------------------------------------------------------------------------
  async getPlatformStatusCounts(): Promise<{
    hasAdmin: boolean;
    publishedQuizzes: number;
    liveQuizzes: number;
    completedQuizzes: number;
    registeredParticipants: number;
  }> {
    const [adminSnap, publishedQuizzes, liveQuizzes, completedQuizzes, registeredParticipants] =
      await Promise.all([
        this.db.collection('users').where('role', '==', 'ADMIN').limit(1).get(),
        this.countQuery(
          this.db
            .collection('quizzes')
            .where('status', 'in', ['PUBLISHED', 'READY', 'LIVE', 'PAUSED', 'COMPLETED'])
        ),
        this.countQuery(
          this.db.collection('quizzes').where('status', 'in', ['LIVE', 'PAUSED'])
        ),
        this.countQuery(this.db.collection('quizzes').where('status', '==', 'COMPLETED')),
        this.countQuery(this.db.collection('participants')),
      ]);

    return {
      hasAdmin: !adminSnap.empty,
      publishedQuizzes,
      liveQuizzes,
      completedQuizzes,
      registeredParticipants,
    };
  }

  async getAdminOverviewCounts(): Promise<AdminOverviewStats> {
    const [
      totalQuizzes,
      upcomingQuizzes,
      activeQuizzes,
      completedQuizzes,
      registeredParticipants,
      quizzesUnderPreparation,
      resultsAwaitingApproval,
      totalUsers,
    ] = await Promise.all([
      this.countQuery(this.db.collection('quizzes')),
      this.countQuery(
        this.db.collection('quizzes').where('status', 'in', ['PUBLISHED', 'READY'])
      ),
      this.countQuery(this.db.collection('quizzes').where('status', 'in', ['LIVE', 'PAUSED'])),
      this.countQuery(
        this.db.collection('quizzes').where('status', 'in', ['COMPLETED', 'ARCHIVED'])
      ),
      this.countQuery(this.db.collection('participants')),
      this.countQuery(
        this.db.collection('quizzes').where('status', 'in', ['DRAFT', 'PREPARATION'])
      ),
      this.countQuery(
        this.db.collection('quiz_reports').where('approvalStatus', '==', 'AWAITING_APPROVAL')
      ),
      this.countQuery(this.db.collection('users')),
    ]);

    return {
      totalQuizzes,
      upcomingQuizzes,
      activeQuizzes,
      completedQuizzes,
      registeredParticipants,
      quizzesUnderPreparation,
      resultsAwaitingApproval,
      totalUsers,
    };
  }

  async getUserDirectoryCounts(): Promise<UserDirectoryCounts> {
    const [total, admins, quizMasters, participants, banned] = await Promise.all([
      this.countQuery(this.db.collection('users')),
      this.countQuery(this.db.collection('users').where('role', '==', 'ADMIN')),
      this.countQuery(this.db.collection('users').where('role', '==', 'QUIZ_MASTER')),
      this.countQuery(this.db.collection('users').where('role', '==', 'PARTICIPANT')),
      this.countQuery(this.db.collection('users').where('isBanned', '==', true)),
    ]);
    return { total, admins, quizMasters, participants, banned };
  }

  async countRegistrationsByQuiz(quizId: string): Promise<number> {
    return this.countQuery(
      this.db
        .collection('registrations')
        .where('quizId', '==', quizId)
        .where('status', '==', 'REGISTERED')
    );
  }

  async countRegistrationsByUser(userId: string): Promise<number> {
    return this.countQuery(
      this.db
        .collection('registrations')
        .where('userId', '==', userId)
        .where('status', '==', 'REGISTERED')
    );
  }

  async countSessionsByUser(userId: string): Promise<number> {
    return this.countQuery(this.db.collection('quiz_sessions').where('userId', '==', userId));
  }

  async countSessionsByQuizAndStatus(
    quizId: string,
    status: QuizSessionRecord['status']
  ): Promise<number> {
    return this.countQuery(
      this.db
        .collection('quiz_sessions')
        .where('quizId', '==', quizId)
        .where('status', '==', status)
    );
  }

  async countQuestionsByQuiz(quizId: string): Promise<number> {
    return this.countQuery(this.db.collection('questions').where('quizId', '==', quizId));
  }

  async countLiveResponsesByQuizAndQuestion(quizId: string, questionId: string): Promise<number> {
    return this.countQuery(
      this.db
        .collection('live_responses')
        .where('quizId', '==', quizId)
        .where('questionId', '==', questionId)
    );
  }

  // --------------------------------------------------------------------------
  // Paginated & Scoped Queries
  // --------------------------------------------------------------------------
  private paginateFallbackArray<T extends { id: string }>(
    sorted: T[],
    pageLimit: number,
    cursor?: string | null
  ): PaginatedResponse<T> {
    let startIdx = 0;
    if (cursor) {
      const idx = sorted.findIndex((item) => item.id === cursor);
      if (idx >= 0) startIdx = idx + 1;
    }
    const items = sorted.slice(startIdx, startIdx + pageLimit);
    const hasMore = startIdx + pageLimit < sorted.length;
    return {
      items,
      nextCursor: hasMore && items.length > 0 ? items[items.length - 1].id : null,
      hasMore,
    };
  }

  async listUsersPage(options?: {
    role?: UserRecord['role'];
    status?: 'ACTIVE' | 'BANNED';
    limit?: number;
    cursor?: string | null;
  }): Promise<PaginatedResponse<UserRecord>> {
    const pageLimit = Math.max(1, Math.min(200, options?.limit ?? 25));
    const cursor = options?.cursor ?? null;

    return this.withIndexFallback(
      async () => {
        let query: FirebaseFirestore.Query = this.db.collection('users');
        if (options?.role) {
          query = query.where('role', '==', options.role);
        }
        if (options?.status === 'BANNED') {
          query = query.where('isBanned', '==', true);
        } else if (options?.status === 'ACTIVE') {
          query = query.where('isActive', '==', true);
        }

        query = query.orderBy('createdAt', 'desc').orderBy(FieldPath.documentId(), 'desc');

        if (cursor) {
          const cursorDoc = await this.db.collection('users').doc(cursor).get();
          if (cursorDoc.exists) {
            query = query.startAfter(cursorDoc);
          }
        }

        // Fetch slightly more when filtering ACTIVE in-memory for legacy docs lacking explicit isBanned=false
        const fetchLimit = options?.status === 'ACTIVE' ? pageLimit * 2 + 1 : pageLimit + 1;
        const snap = await query.limit(fetchLimit).get();
        let docs = snap.docs.map((d) => d.data() as UserRecord);
        if (options?.status === 'ACTIVE') {
          docs = docs.filter((u) => !u.isBanned && u.isActive);
        }
        const hasMore = docs.length > pageLimit || snap.docs.length === fetchLimit;
        const items = docs.slice(0, pageLimit);
        return {
          items,
          nextCursor: hasMore && items.length > 0 ? items[items.length - 1].id : null,
          hasMore,
        };
      },
      async () => {
        let query: FirebaseFirestore.Query = this.db.collection('users');
        if (options?.role) query = query.where('role', '==', options.role);
        if (options?.status === 'BANNED') query = query.where('isBanned', '==', true);
        const snap = await query.get();
        const filtered = snap.docs
          .map((d) => d.data() as UserRecord)
          .filter((u) => {
            if (options?.status === 'ACTIVE' && (u.isBanned || !u.isActive)) return false;
            return true;
          })
          .sort((a, b) => b.createdAt - a.createdAt || b.id.localeCompare(a.id));
        return this.paginateFallbackArray(filtered, pageLimit, cursor);
      }
    );
  }

  async listQuizzesByQuizMaster(userId: string): Promise<QuizEvent[]> {
    return this.withIndexFallback(
      async () => {
        const snap = await this.db
          .collection('quizzes')
          .where('assignedQuizMasterIds', 'array-contains', userId)
          .orderBy('updatedAt', 'desc')
          .get();
        return snap.docs.map((d) => d.data() as QuizEvent);
      },
      async () => {
        const snap = await this.db
          .collection('quizzes')
          .where('assignedQuizMasterIds', 'array-contains', userId)
          .get();
        return snap.docs.map((d) => d.data() as QuizEvent).sort((a, b) => b.updatedAt - a.updatedAt);
      }
    );
  }

  async listPublishedQuizzesPage(options?: {
    limit?: number;
    cursor?: string | null;
  }): Promise<PaginatedResponse<QuizEvent>> {
    const pageLimit = Math.max(1, Math.min(200, options?.limit ?? 40));
    const cursor = options?.cursor ?? null;

    return this.withIndexFallback(
      async () => {
        let query: FirebaseFirestore.Query = this.db
          .collection('quizzes')
          .where('status', 'in', ['PUBLISHED', 'READY', 'LIVE', 'PAUSED', 'COMPLETED'])
          .orderBy('updatedAt', 'desc')
          .orderBy(FieldPath.documentId(), 'desc');
        if (cursor) {
          const cursorDoc = await this.db.collection('quizzes').doc(cursor).get();
          if (cursorDoc.exists) {
            query = query.startAfter(cursorDoc);
          }
        }
        const snap = await query.limit(pageLimit + 1).get();
        const hasMore = snap.docs.length > pageLimit;
        const items = snap.docs.slice(0, pageLimit).map((d) => d.data() as QuizEvent);
        return {
          items,
          nextCursor: hasMore && items.length > 0 ? items[items.length - 1].id : null,
          hasMore,
        };
      },
      async () => {
        const all = await this.listPublishedQuizzes();
        return this.paginateFallbackArray(all, pageLimit, cursor);
      }
    );
  }

  async listQuestionBankPage(options?: {
    ownerId?: string;
    isAdmin?: boolean;
    subject?: string;
    category?: string;
    limit?: number;
    cursor?: string | null;
  }): Promise<PaginatedResponse<QuestionBankItem>> {
    const pageLimit = Math.max(1, Math.min(200, options?.limit ?? 25));
    const cursor = options?.cursor ?? null;
    const subject = options?.subject?.trim();
    const category = options?.category?.trim();

    const applyFilters = (q: FirebaseFirestore.Query): FirebaseFirestore.Query => {
      let next = q;
      if (subject) next = next.where('subject', '==', subject);
      if (category) next = next.where('category', '==', category);
      return next;
    };

    const cursorSnap = cursor ? await this.db.collection('question_bank').doc(cursor).get() : null;
    const cursorUpdatedAt =
      cursorSnap && cursorSnap.exists ? (cursorSnap.data() as QuestionBankItem).updatedAt : null;

    if (options?.isAdmin || !options?.ownerId) {
      return this.withIndexFallback(
        async () => {
          let query = applyFilters(this.db.collection('question_bank'))
            .orderBy('updatedAt', 'desc')
            .orderBy(FieldPath.documentId(), 'desc');
          if (cursor && cursorUpdatedAt !== null) {
            query = query.startAfter(cursorUpdatedAt, cursor);
          }
          const snap = await query.limit(pageLimit + 1).get();
          const hasMore = snap.docs.length > pageLimit;
          const items = snap.docs.slice(0, pageLimit).map((d) => d.data() as QuestionBankItem);
          return {
            items,
            nextCursor: hasMore && items.length > 0 ? items[items.length - 1].id : null,
            hasMore,
          };
        },
        async () => {
          const all = await this.listQuestionBank();
          const filtered = all.filter((item) => {
            if (subject && item.subject !== subject) return false;
            if (category && item.category !== category) return false;
            return true;
          });
          return this.paginateFallbackArray(filtered, pageLimit, cursor);
        }
      );
    }

    const ownerId = options.ownerId;
    return this.withIndexFallback(
      async () => {
        let ownQuery = applyFilters(
          this.db.collection('question_bank').where('ownerId', '==', ownerId)
        )
          .orderBy('updatedAt', 'desc')
          .orderBy(FieldPath.documentId(), 'desc');

        let sharedQuery = applyFilters(
          this.db.collection('question_bank').where('isSharedWithCouncil', '==', true)
        )
          .orderBy('updatedAt', 'desc')
          .orderBy(FieldPath.documentId(), 'desc');

        if (cursor && cursorUpdatedAt !== null) {
          ownQuery = ownQuery.startAfter(cursorUpdatedAt, cursor);
          sharedQuery = sharedQuery.startAfter(cursorUpdatedAt, cursor);
        }

        const [ownSnap, sharedSnap] = await Promise.all([
          ownQuery.limit(pageLimit + 1).get(),
          sharedQuery.limit(pageLimit + 1).get(),
        ]);

        const mergedMap = new Map<string, QuestionBankItem>();
        for (const doc of [...ownSnap.docs, ...sharedSnap.docs]) {
          const data = doc.data() as QuestionBankItem;
          mergedMap.set(data.id, data);
        }
        const sorted = Array.from(mergedMap.values()).sort(
          (a, b) => b.updatedAt - a.updatedAt || b.id.localeCompare(a.id)
        );
        const items = sorted.slice(0, pageLimit);
        const hasMore =
          sorted.length > pageLimit ||
          ownSnap.docs.length > pageLimit ||
          sharedSnap.docs.length > pageLimit;
        return {
          items,
          nextCursor: hasMore && items.length > 0 ? items[items.length - 1].id : null,
          hasMore,
        };
      },
      async () => {
        const [ownSnap, sharedSnap] = await Promise.all([
          this.db.collection('question_bank').where('ownerId', '==', ownerId).get(),
          this.db.collection('question_bank').where('isSharedWithCouncil', '==', true).get(),
        ]);
        const mergedMap = new Map<string, QuestionBankItem>();
        for (const doc of [...ownSnap.docs, ...sharedSnap.docs]) {
          const data = doc.data() as QuestionBankItem;
          if (subject && data.subject !== subject) continue;
          if (category && data.category !== category) continue;
          mergedMap.set(data.id, data);
        }
        const sorted = Array.from(mergedMap.values()).sort(
          (a, b) => b.updatedAt - a.updatedAt || b.id.localeCompare(a.id)
        );
        return this.paginateFallbackArray(sorted, pageLimit, cursor);
      }
    );
  }

  async listRegistrationsPage(options?: {
    quizId?: string;
    limit?: number;
    cursor?: string | null;
  }): Promise<PaginatedResponse<RegistrationRecord>> {
    const pageLimit = Math.max(1, Math.min(200, options?.limit ?? 50));
    const cursor = options?.cursor ?? null;

    return this.withIndexFallback(
      async () => {
        let query: FirebaseFirestore.Query = this.db.collection('registrations');
        if (options?.quizId) {
          query = query.where('quizId', '==', options.quizId);
        }
        query = query.orderBy('registeredAt', 'desc').orderBy(FieldPath.documentId(), 'desc');
        if (cursor) {
          const cursorDoc = await this.db.collection('registrations').doc(cursor).get();
          if (cursorDoc.exists) {
            query = query.startAfter(cursorDoc);
          }
        }
        const snap = await query.limit(pageLimit + 1).get();
        const hasMore = snap.docs.length > pageLimit;
        const items = snap.docs.slice(0, pageLimit).map((d) => d.data() as RegistrationRecord);
        return {
          items,
          nextCursor: hasMore && items.length > 0 ? items[items.length - 1].id : null,
          hasMore,
        };
      },
      async () => {
        const all = options?.quizId
          ? await this.listRegistrationsByQuiz(options.quizId)
          : await this.listAllRegistrations();
        return this.paginateFallbackArray(all, pageLimit, cursor);
      }
    );
  }

  async listAuditLogsPage(options?: {
    limit?: number;
    cursor?: string | null;
  }): Promise<PaginatedResponse<AuditLogRecord>> {
    const pageLimit = Math.max(1, Math.min(200, options?.limit ?? 50));
    const cursor = options?.cursor ?? null;

    let query: FirebaseFirestore.Query = this.db
      .collection('audit_logs')
      .orderBy('timestamp', 'desc');
    if (cursor) {
      const cursorDoc = await this.db.collection('audit_logs').doc(cursor).get();
      if (cursorDoc.exists) {
        query = query.startAfter(cursorDoc);
      }
    }
    const snap = await query.limit(pageLimit + 1).get();
    const hasMore = snap.docs.length > pageLimit;
    const items = snap.docs.slice(0, pageLimit).map((d) => d.data() as AuditLogRecord);
    return {
      items,
      nextCursor: hasMore && items.length > 0 ? items[items.length - 1].id : null,
      hasMore,
    };
  }

  // --------------------------------------------------------------------------
  // Batched Related Writes
  // --------------------------------------------------------------------------
  async saveUserAndParticipant(user: UserRecord, profile: ParticipantProfile): Promise<void> {
    const batch = this.db.batch();
    batch.set(this.db.collection('users').doc(user.id), this.normalizeUser(user));
    batch.set(this.db.collection('participants').doc(profile.id), profile);
    await batch.commit();
  }

  async saveQuestionWithKey(
    question: QuestionPublic,
    answerKey: AnswerKeyRecord,
    quizUpdate?: { quizId: string; status?: QuizStatus; questionCount?: number }
  ): Promise<void> {
    const batch = this.db.batch();
    batch.set(this.db.collection('questions').doc(question.id), question);
    batch.set(this.db.collection('answer_keys').doc(answerKey.questionId), answerKey);
    if (quizUpdate) {
      const quizRef = this.db.collection('quizzes').doc(quizUpdate.quizId);
      const patch: Record<string, unknown> = { updatedAt: Date.now() };
      if (quizUpdate.status) patch.status = quizUpdate.status;
      if (typeof quizUpdate.questionCount === 'number') {
        patch.questionCount = quizUpdate.questionCount;
      }
      batch.update(quizRef, patch);
    }
    await batch.commit();
  }

  async deleteQuestionAndReindex(quizId: string, questionId: string): Promise<void> {
    const remaining = (await this.listQuestionsByQuiz(quizId)).filter((q) => q.id !== questionId);
    const batch = this.db.batch();
    batch.delete(this.db.collection('questions').doc(questionId));
    batch.delete(this.db.collection('answer_keys').doc(questionId));
    const now = Date.now();
    for (let i = 0; i < remaining.length; i += 1) {
      if (remaining[i].orderIndex !== i) {
        batch.update(this.db.collection('questions').doc(remaining[i].id), {
          orderIndex: i,
          updatedAt: now,
        });
      }
    }
    batch.update(this.db.collection('quizzes').doc(quizId), {
      questionCount: remaining.length,
      updatedAt: now,
    });
    await batch.commit();
  }

  async saveQuestionsBatch(questions: QuestionPublic[]): Promise<void> {
    await this.commitSetsInBatches(
      questions.map((q) => ({ ref: this.db.collection('questions').doc(q.id), data: q }))
    );
  }

  async saveQuestionBankItemsBatch(items: QuestionBankItem[]): Promise<void> {
    await this.commitSetsInBatches(
      items.map((item) => ({
        ref: this.db.collection('question_bank').doc(item.id),
        data: item,
      }))
    );
  }

  async saveQuestionsWithKeysBatch(
    questions: QuestionPublic[],
    answerKeys: AnswerKeyRecord[],
    quizUpdate?: { quizId: string; questionCount?: number }
  ): Promise<void> {
    const entries: Array<{
      ref: FirebaseFirestore.DocumentReference;
      data: FirebaseFirestore.DocumentData;
    }> = [
      ...questions.map((q) => ({ ref: this.db.collection('questions').doc(q.id), data: q })),
      ...answerKeys.map((k) => ({
        ref: this.db.collection('answer_keys').doc(k.questionId),
        data: k,
      })),
    ];
    await this.commitSetsInBatches(entries);
    if (quizUpdate) {
      const patch: Record<string, unknown> = { updatedAt: Date.now() };
      if (typeof quizUpdate.questionCount === 'number') {
        patch.questionCount = quizUpdate.questionCount;
      }
      await this.db.collection('quizzes').doc(quizUpdate.quizId).update(patch);
    }
  }

  async saveSessionsBatch(sessions: QuizSessionRecord[]): Promise<void> {
    await this.commitSetsInBatches(
      sessions.map((s) => ({ ref: this.db.collection('quiz_sessions').doc(s.id), data: s }))
    );
  }

  async saveResponsesBatch(responses: QuestionResponseRecord[]): Promise<void> {
    await this.commitSetsInBatches(
      responses.map((r) => ({ ref: this.db.collection('responses').doc(r.id), data: r }))
    );
  }

  async saveQuizReportAndQuiz(report: QuizReportRecord, quiz: QuizEvent): Promise<void> {
    const resultEntries = await this.buildQuizResultsEntries(report);
    await this.commitSetsInBatches([
      { ref: this.db.collection('quiz_reports').doc(report.quizId), data: report },
      { ref: this.db.collection('quizzes').doc(quiz.id), data: quiz },
      ...resultEntries,
    ]);
  }

  async registerParticipantForQuiz(reg: RegistrationRecord): Promise<void> {
    const existing = await this.getRegistration(reg.quizId, reg.userId);
    const shouldIncrement = !existing || existing.status !== 'REGISTERED';
    const batch = this.db.batch();
    batch.set(this.db.collection('registrations').doc(reg.id), reg);
    if (shouldIncrement) {
      batch.update(this.db.collection('quizzes').doc(reg.quizId), {
        registeredCount: FieldValue.increment(1),
      });
    }
    await batch.commit();
  }

  async saveLiveSubmissionBatch(params: {
    liveRecord: LiveResponseRecord;
    legacyRecord: QuestionResponseRecord;
    leaderboardEntries: LiveLeaderboardEntry[];
    liveSessionState: LiveQuizSessionState;
  }): Promise<void> {
    const batch = this.db.batch();
    batch.set(
      this.db.collection('live_responses').doc(params.liveRecord.id),
      params.liveRecord
    );
    batch.set(
      this.db.collection('responses').doc(params.legacyRecord.id),
      params.legacyRecord
    );
    batch.set(
      this.db.collection('live_leaderboards').doc(params.liveRecord.quizId),
      {
        quizId: params.liveRecord.quizId,
        updatedAt: Date.now(),
        entries: params.leaderboardEntries,
      }
    );
    batch.set(
      this.db.collection('live_sessions').doc(params.liveSessionState.quizId),
      this.toLiveSessionPayload(params.liveSessionState)
    );
    await batch.commit();
  }

  async removeQuizMasterFromQuizzesAndDeleteUser(userId: string): Promise<void> {
    const assignedQuizzes = await this.listQuizzesByQuizMaster(userId);
    if (assignedQuizzes.length > 0) {
      const now = Date.now();
      const CHUNK = 400;
      for (let i = 0; i < assignedQuizzes.length; i += CHUNK) {
        const batch = this.db.batch();
        for (const quiz of assignedQuizzes.slice(i, i + CHUNK)) {
          batch.update(this.db.collection('quizzes').doc(quiz.id), {
            assignedQuizMasterIds: quiz.assignedQuizMasterIds.filter((id) => id !== userId),
            updatedAt: now,
          });
        }
        await batch.commit();
      }
    }
    await this.deleteUser(userId);
  }
}
