"use strict";
var __create = Object.create;
var __defProp = Object.defineProperty;
var __getOwnPropDesc = Object.getOwnPropertyDescriptor;
var __getOwnPropNames = Object.getOwnPropertyNames;
var __getProtoOf = Object.getPrototypeOf;
var __hasOwnProp = Object.prototype.hasOwnProperty;
var __export = (target, all) => {
  for (var name in all)
    __defProp(target, name, { get: all[name], enumerable: true });
};
var __copyProps = (to, from, except, desc) => {
  if (from && typeof from === "object" || typeof from === "function") {
    for (let key of __getOwnPropNames(from))
      if (!__hasOwnProp.call(to, key) && key !== except)
        __defProp(to, key, { get: () => from[key], enumerable: !(desc = __getOwnPropDesc(from, key)) || desc.enumerable });
  }
  return to;
};
var __toESM = (mod, isNodeMode, target) => (target = mod != null ? __create(__getProtoOf(mod)) : {}, __copyProps(
  // If the importer is in node compatibility mode or this is not an ESM
  // file that has been converted to a CommonJS file using a Babel-
  // compatible transform (i.e. "__esModule" has not been set), then set
  // "default" to the CommonJS "module.exports" for node compatibility.
  isNodeMode || !mod || !mod.__esModule ? __defProp(target, "default", { value: mod, enumerable: true }) : target,
  mod
));
var __toCommonJS = (mod) => __copyProps(__defProp({}, "__esModule", { value: true }), mod);

// src/index.ts
var index_exports = {};
__export(index_exports, {
  api: () => api,
  lockLiveQuestionTask: () => lockLiveQuestionTask
});
module.exports = __toCommonJS(index_exports);
var import_config = require("dotenv/config");
var import_express2 = __toESM(require("express"));
var import_https = require("firebase-functions/v2/https");

// ../server/db/firestoreRepository.ts
var import_fs = __toESM(require("fs"), 1);
var import_path = __toESM(require("path"), 1);
var import_app = require("firebase-admin/app");
var import_auth = require("firebase-admin/auth");
var import_firestore = require("firebase-admin/firestore");
var ADMIN_APP_NAME = "ima-msn-platform-admin";
function readAppletConfigFile() {
  try {
    const configPath = import_path.default.resolve(process.cwd(), "firebase-applet-config.json");
    if (!import_fs.default.existsSync(configPath)) return null;
    const raw = import_fs.default.readFileSync(configPath, "utf-8");
    const parsed = JSON.parse(raw);
    if (parsed.projectId === "remixed-project-id" || parsed.firestoreDatabaseId === "remixed-firestore-database-id") {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}
function resolveServiceAccount() {
  const envProjectId = process.env.FIREBASE_PROJECT_ID?.trim() ?? "";
  const rawJson = process.env.FIREBASE_SERVICE_ACCOUNT_JSON?.trim() ?? "";
  if (rawJson) {
    const parsed = JSON.parse(rawJson);
    const projectId = envProjectId || parsed.project_id || parsed.projectId || "";
    const clientEmail2 = parsed.client_email || parsed.clientEmail || "";
    const privateKey2 = (parsed.private_key || parsed.privateKey || "").replace(/\\n/g, "\n");
    if (!projectId || !clientEmail2 || !privateKey2) {
      throw new Error("FIREBASE_SERVICE_ACCOUNT_JSON is missing project_id, client_email, or private_key.");
    }
    return {
      projectId,
      serviceAccount: { projectId, clientEmail: clientEmail2, privateKey: privateKey2 }
    };
  }
  const clientEmail = process.env.FIREBASE_CLIENT_EMAIL?.trim() ?? "";
  const privateKey = (process.env.FIREBASE_PRIVATE_KEY ?? "").replace(/\\n/g, "\n").trim();
  if (!envProjectId || !clientEmail || !privateKey) {
    throw new Error(
      "Missing Firebase Admin credentials (FIREBASE_PROJECT_ID + FIREBASE_SERVICE_ACCOUNT_JSON or FIREBASE_CLIENT_EMAIL/FIREBASE_PRIVATE_KEY)."
    );
  }
  return {
    projectId: envProjectId,
    serviceAccount: { projectId: envProjectId, clientEmail, privateKey }
  };
}
var DEFAULT_FIRESTORE_DATABASE_ID = "(default)";
function resolveFirestoreDatabaseId() {
  const configured = process.env.FIREBASE_DATABASE_ID?.trim();
  if (configured) {
    return configured.toLowerCase() === "default" ? DEFAULT_FIRESTORE_DATABASE_ID : configured;
  }
  const applet = readAppletConfigFile();
  const appletDb = applet?.firestoreDatabaseId?.trim();
  if (appletDb) {
    return appletDb;
  }
  return DEFAULT_FIRESTORE_DATABASE_ID;
}
function readFirebaseConfigEnvProjectId() {
  const raw = process.env.FIREBASE_CONFIG?.trim();
  if (!raw || !raw.startsWith("{")) return void 0;
  try {
    const parsed = JSON.parse(raw);
    return parsed.projectId?.trim() || void 0;
  } catch {
    return void 0;
  }
}
function getOrCreateFirebaseAdminApp() {
  const existing = (0, import_app.getApps)().find((a) => a.name === ADMIN_APP_NAME);
  if (existing) {
    return existing;
  }
  const hasCreds = Boolean(
    process.env.FIREBASE_SERVICE_ACCOUNT_JSON?.trim() || process.env.FIREBASE_CLIENT_EMAIL?.trim() && process.env.FIREBASE_PRIVATE_KEY?.trim()
  );
  if (hasCreds) {
    const { projectId: projectId2, serviceAccount } = resolveServiceAccount();
    return (0, import_app.initializeApp)(
      {
        credential: (0, import_app.cert)(serviceAccount),
        projectId: projectId2
      },
      ADMIN_APP_NAME
    );
  }
  const defaultApp = (0, import_app.getApps)()[0];
  if (defaultApp) {
    return defaultApp;
  }
  const applet = readAppletConfigFile();
  const projectId = process.env.FIREBASE_PROJECT_ID?.trim() || process.env.VITE_FIREBASE_PROJECT_ID?.trim() || process.env.GCLOUD_PROJECT?.trim() || process.env.GOOGLE_CLOUD_PROJECT?.trim() || readFirebaseConfigEnvProjectId() || applet?.projectId?.trim();
  if (!projectId) {
    throw new Error("Firebase Project ID is not configured for ID token verification.");
  }
  return (0, import_app.initializeApp)({ projectId }, ADMIN_APP_NAME);
}
async function verifyFirebaseIdToken(idToken) {
  const app = getOrCreateFirebaseAdminApp();
  return (0, import_auth.getAuth)(app).verifyIdToken(idToken);
}
function getOrCreateFirestore(databaseId) {
  const app = getOrCreateFirebaseAdminApp();
  const db = databaseId === "(default)" ? (0, import_firestore.getFirestore)(app) : (0, import_firestore.getFirestore)(app, databaseId);
  try {
    db.settings({ ignoreUndefinedProperties: true });
  } catch {
  }
  return db;
}
var FirestoreRepository = class {
  constructor(databaseId) {
    this.mode = "FIRESTORE";
    this.databaseId = databaseId ? databaseId.trim() : resolveFirestoreDatabaseId();
    this.db = getOrCreateFirestore(this.databaseId);
  }
  async ping() {
    await this.db.collection("users").limit(1).get();
  }
  async deleteDocsInBatches(refs) {
    const CHUNK = 400;
    for (let i = 0; i < refs.length; i += CHUNK) {
      const batch = this.db.batch();
      for (const ref of refs.slice(i, i + CHUNK)) {
        batch.delete(ref);
      }
      await batch.commit();
    }
  }
  async commitSetsInBatches(entries) {
    const CHUNK = 400;
    for (let i = 0; i < entries.length; i += CHUNK) {
      const batch = this.db.batch();
      for (const entry of entries.slice(i, i + CHUNK)) {
        batch.set(entry.ref, entry.data);
      }
      await batch.commit();
    }
  }
  async countQuery(query) {
    const snap = await query.count().get();
    return snap.data().count;
  }
  isIndexMissingError(err) {
    if (!err || typeof err !== "object") return false;
    const msg = err instanceof Error ? err.message : String(err);
    const code = err.code;
    return code === 9 || msg.includes("FAILED_PRECONDITION") || msg.includes("requires an index");
  }
  async withIndexFallback(indexedQuery, fallbackQuery) {
    try {
      return await indexedQuery();
    } catch (err) {
      if (this.isIndexMissingError(err)) {
        return await fallbackQuery();
      }
      throw err;
    }
  }
  normalizeUser(user) {
    return {
      ...user,
      name: user.fullName,
      email: user.email.trim().toLowerCase(),
      accountStatus: user.isBanned ? "BANNED" : user.isActive ? "ACTIVE" : "INACTIVE"
    };
  }
  toLiveSessionPayload(state) {
    return {
      ...state,
      isPaused: state.status === "PAUSED",
      answersLocked: state.responsesLocked,
      leaderboardVisible: state.displayLeaderboard
    };
  }
  async buildQuizResultsEntries(report) {
    if (report.leaderboard.length === 0) return [];
    const needsLookup = report.leaderboard.some(
      (entry) => !entry.sessionId.startsWith(`live_${report.quizId}_`)
    );
    const sessions = needsLookup ? await this.listSessionsByQuiz(report.quizId) : [];
    const userBySessionId = new Map(sessions.map((s) => [s.id, s.userId]));
    const updatedAt = Date.now();
    return report.leaderboard.map((entry) => {
      const resultDocId = `${report.quizId}_${entry.participantId}`;
      const derivedUserId = userBySessionId.get(entry.sessionId) ?? (entry.sessionId.startsWith(`live_${report.quizId}_`) ? entry.sessionId.slice(`live_${report.quizId}_`.length) : void 0);
      return {
        ref: this.db.collection("quiz_results").doc(resultDocId),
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
          updatedAt
        }
      };
    });
  }
  // --------------------------------------------------------------------------
  // Users
  // --------------------------------------------------------------------------
  async getUserById(id) {
    const snap = await this.db.collection("users").doc(id).get();
    return snap.exists ? snap.data() : null;
  }
  async getUserByUid(uid) {
    const byDoc = await this.getUserById(uid);
    if (byDoc) return byDoc;
    const snap = await this.db.collection("users").where("uid", "==", uid).limit(1).get();
    if (!snap.empty) {
      return snap.docs[0].data();
    }
    return null;
  }
  async getUserByEmail(email) {
    const norm = email.trim().toLowerCase();
    const snap = await this.db.collection("users").where("email", "==", norm).limit(1).get();
    if (!snap.empty) {
      return snap.docs[0].data();
    }
    return null;
  }
  async listUsers(role) {
    const query = role ? this.db.collection("users").where("role", "==", role) : this.db.collection("users");
    const snap = await query.get();
    return snap.docs.map((d) => d.data());
  }
  async saveUser(user) {
    await this.db.collection("users").doc(user.id).set(this.normalizeUser(user));
  }
  async deleteUser(userId) {
    const relatedCollections = [
      "registrations",
      "quiz_sessions",
      "responses",
      "live_responses",
      "integrity_events",
      "quiz_results"
    ];
    const refs = [
      this.db.collection("users").doc(userId),
      this.db.collection("participants").doc(userId)
    ];
    const snaps = await Promise.all(
      relatedCollections.map((col) => this.db.collection(col).where("userId", "==", userId).get())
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
  async getParticipantById(userId) {
    const snap = await this.db.collection("participants").doc(userId).get();
    return snap.exists ? snap.data() : null;
  }
  async listParticipants() {
    const snap = await this.db.collection("participants").get();
    return snap.docs.map((d) => d.data()).sort((a, b) => b.createdAt - a.createdAt);
  }
  async saveParticipant(profile) {
    await this.db.collection("participants").doc(profile.id).set(profile);
  }
  async deleteParticipant(userId) {
    await this.db.collection("participants").doc(userId).delete();
  }
  // --------------------------------------------------------------------------
  // Quizzes
  // --------------------------------------------------------------------------
  async getQuizById(quizId) {
    const snap = await this.db.collection("quizzes").doc(quizId).get();
    return snap.exists ? snap.data() : null;
  }
  async listQuizzes() {
    const snap = await this.db.collection("quizzes").orderBy("updatedAt", "desc").get();
    return snap.docs.map((d) => d.data());
  }
  async listPublishedQuizzes() {
    return this.withIndexFallback(
      async () => {
        const snap = await this.db.collection("quizzes").where("status", "in", ["PUBLISHED", "READY", "LIVE", "PAUSED", "COMPLETED"]).orderBy("updatedAt", "desc").get();
        return snap.docs.map((d) => d.data());
      },
      async () => {
        const snap = await this.db.collection("quizzes").where("status", "in", ["PUBLISHED", "READY", "LIVE", "PAUSED", "COMPLETED"]).get();
        return snap.docs.map((d) => d.data()).sort((a, b) => b.updatedAt - a.updatedAt);
      }
    );
  }
  async saveQuiz(quiz) {
    await this.db.collection("quizzes").doc(quiz.id).set(quiz);
  }
  async deleteQuiz(quizId) {
    const relatedCollections = [
      "questions",
      "answer_keys",
      "registrations",
      "quiz_sessions",
      "responses",
      "live_responses",
      "integrity_events",
      "quiz_results"
    ];
    const refs = [
      this.db.collection("quizzes").doc(quizId),
      this.db.collection("live_sessions").doc(quizId),
      this.db.collection("live_leaderboards").doc(quizId),
      this.db.collection("quiz_reports").doc(quizId)
    ];
    const snaps = await Promise.all(
      relatedCollections.map((col) => this.db.collection(col).where("quizId", "==", quizId).get())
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
  async listQuestionsByQuiz(quizId) {
    return this.withIndexFallback(
      async () => {
        const snap = await this.db.collection("questions").where("quizId", "==", quizId).orderBy("orderIndex", "asc").get();
        return snap.docs.map((d) => d.data());
      },
      async () => {
        const snap = await this.db.collection("questions").where("quizId", "==", quizId).get();
        return snap.docs.map((d) => d.data()).sort((a, b) => a.orderIndex - b.orderIndex);
      }
    );
  }
  async getQuestionById(questionId) {
    const snap = await this.db.collection("questions").doc(questionId).get();
    return snap.exists ? snap.data() : null;
  }
  async saveQuestion(question) {
    await this.db.collection("questions").doc(question.id).set(question);
  }
  async deleteQuestion(questionId) {
    const batch = this.db.batch();
    batch.delete(this.db.collection("questions").doc(questionId));
    batch.delete(this.db.collection("answer_keys").doc(questionId));
    await batch.commit();
  }
  async listAnswerKeysByQuiz(quizId) {
    const snap = await this.db.collection("answer_keys").where("quizId", "==", quizId).get();
    return snap.docs.map((d) => d.data());
  }
  async getAnswerKeyByQuestionId(questionId) {
    const snap = await this.db.collection("answer_keys").doc(questionId).get();
    return snap.exists ? snap.data() : null;
  }
  async saveAnswerKey(key) {
    await this.db.collection("answer_keys").doc(key.questionId).set(key);
  }
  async deleteAnswerKey(questionId) {
    await this.db.collection("answer_keys").doc(questionId).delete();
  }
  // --------------------------------------------------------------------------
  // Question Bank
  // --------------------------------------------------------------------------
  async listQuestionBank() {
    const snap = await this.db.collection("question_bank").get();
    return snap.docs.map((d) => d.data()).sort((a, b) => b.updatedAt - a.updatedAt);
  }
  async getQuestionBankItem(id) {
    const snap = await this.db.collection("question_bank").doc(id).get();
    return snap.exists ? snap.data() : null;
  }
  async saveQuestionBankItem(item) {
    await this.db.collection("question_bank").doc(item.id).set(item);
  }
  async deleteQuestionBankItem(id) {
    await this.db.collection("question_bank").doc(id).delete();
  }
  // --------------------------------------------------------------------------
  // Registrations
  // --------------------------------------------------------------------------
  async getRegistration(quizId, userId) {
    const snap = await this.db.collection("registrations").doc(`${quizId}_${userId}`).get();
    return snap.exists ? snap.data() : null;
  }
  async listRegistrationsByQuiz(quizId) {
    return this.withIndexFallback(
      async () => {
        const snap = await this.db.collection("registrations").where("quizId", "==", quizId).orderBy("registeredAt", "desc").get();
        return snap.docs.map((d) => d.data());
      },
      async () => {
        const snap = await this.db.collection("registrations").where("quizId", "==", quizId).get();
        return snap.docs.map((d) => d.data()).sort((a, b) => b.registeredAt - a.registeredAt);
      }
    );
  }
  async listRegistrationsByUser(userId) {
    const snap = await this.db.collection("registrations").where("userId", "==", userId).get();
    return snap.docs.map((d) => d.data()).sort((a, b) => b.registeredAt - a.registeredAt);
  }
  async listAllRegistrations() {
    const snap = await this.db.collection("registrations").get();
    return snap.docs.map((d) => d.data()).sort((a, b) => b.registeredAt - a.registeredAt);
  }
  async saveRegistration(reg) {
    await this.db.collection("registrations").doc(reg.id).set(reg);
  }
  // --------------------------------------------------------------------------
  // Quiz Sessions
  // --------------------------------------------------------------------------
  async getSessionById(sessionId) {
    const snap = await this.db.collection("quiz_sessions").doc(sessionId).get();
    return snap.exists ? snap.data() : null;
  }
  async getSessionByQuizAndUser(quizId, userId) {
    const snap = await this.db.collection("quiz_sessions").where("quizId", "==", quizId).where("userId", "==", userId).limit(1).get();
    if (!snap.empty) {
      return snap.docs[0].data();
    }
    return null;
  }
  async listSessionsByQuiz(quizId) {
    const snap = await this.db.collection("quiz_sessions").where("quizId", "==", quizId).get();
    return snap.docs.map((d) => d.data()).sort((a, b) => b.startedAt - a.startedAt);
  }
  async listSessionsByUser(userId) {
    const snap = await this.db.collection("quiz_sessions").where("userId", "==", userId).get();
    return snap.docs.map((d) => d.data()).sort((a, b) => b.startedAt - a.startedAt);
  }
  async saveSession(session) {
    await this.db.collection("quiz_sessions").doc(session.id).set(session);
  }
  // --------------------------------------------------------------------------
  // Responses
  // --------------------------------------------------------------------------
  async listResponsesBySession(sessionId) {
    const snap = await this.db.collection("responses").where("sessionId", "==", sessionId).get();
    return snap.docs.map((d) => d.data());
  }
  async listResponsesByQuiz(quizId) {
    const snap = await this.db.collection("responses").where("quizId", "==", quizId).get();
    return snap.docs.map((d) => d.data());
  }
  async saveResponse(response) {
    await this.db.collection("responses").doc(response.id).set(response);
  }
  // --------------------------------------------------------------------------
  // Integrity Events
  // --------------------------------------------------------------------------
  async listIntegrityEventsBySession(sessionId) {
    const snap = await this.db.collection("integrity_events").where("sessionId", "==", sessionId).get();
    return snap.docs.map((d) => d.data()).sort((a, b) => a.timestamp - b.timestamp);
  }
  async listIntegrityEventsByQuiz(quizId) {
    const snap = await this.db.collection("integrity_events").where("quizId", "==", quizId).get();
    return snap.docs.map((d) => d.data()).sort((a, b) => a.timestamp - b.timestamp);
  }
  async listAllIntegrityEvents() {
    const snap = await this.db.collection("integrity_events").get();
    return snap.docs.map((d) => d.data()).sort((a, b) => b.timestamp - a.timestamp);
  }
  async saveIntegrityEvent(event) {
    await this.db.collection("integrity_events").doc(event.id).set(event);
  }
  // --------------------------------------------------------------------------
  // Quiz Reports & Official Participant Results
  // --------------------------------------------------------------------------
  async getQuizReport(quizId) {
    const snap = await this.db.collection("quiz_reports").doc(quizId).get();
    return snap.exists ? snap.data() : null;
  }
  async listQuizReports() {
    const snap = await this.db.collection("quiz_reports").get();
    return snap.docs.map((d) => d.data()).sort((a, b) => b.preparedAt - a.preparedAt);
  }
  async saveQuizReport(report) {
    const resultEntries = await this.buildQuizResultsEntries(report);
    await this.commitSetsInBatches([
      { ref: this.db.collection("quiz_reports").doc(report.quizId), data: report },
      ...resultEntries
    ]);
  }
  // --------------------------------------------------------------------------
  // Host-Controlled Live Quiz Collections
  // --------------------------------------------------------------------------
  async getLiveSession(quizId) {
    const snap = await this.db.collection("live_sessions").doc(quizId).get();
    return snap.exists ? snap.data() : null;
  }
  async saveLiveSession(state) {
    await this.db.collection("live_sessions").doc(state.quizId).set(this.toLiveSessionPayload(state));
  }
  async getLiveResponse(quizId, questionId, userId) {
    const snap = await this.db.collection("live_responses").doc(`${quizId}_${questionId}_${userId}`).get();
    return snap.exists ? snap.data() : null;
  }
  async listLiveResponsesByQuiz(quizId) {
    const snap = await this.db.collection("live_responses").where("quizId", "==", quizId).get();
    return snap.docs.map((d) => d.data());
  }
  async listLiveResponsesByQuizAndQuestion(quizId, questionId) {
    const snap = await this.db.collection("live_responses").where("quizId", "==", quizId).where("questionId", "==", questionId).get();
    return snap.docs.map((d) => d.data());
  }
  async listLiveResponsesByQuizAndUser(quizId, userId) {
    const snap = await this.db.collection("live_responses").where("quizId", "==", quizId).where("userId", "==", userId).get();
    return snap.docs.map((d) => d.data());
  }
  async saveLiveResponse(response) {
    await this.db.collection("live_responses").doc(response.id).set(response);
  }
  /**
   * Single-document leaderboard storage at live_leaderboards/{quizId}
   * Minimizes Firestore reads/writes (1 read/write instead of N) and aligns
   * directly with firebase/firestore.rules live_leaderboards/{quizId}.
   */
  async listLiveLeaderboardByQuiz(quizId) {
    const snap = await this.db.collection("live_leaderboards").doc(quizId).get();
    if (!snap.exists) return [];
    const data = snap.data();
    return Array.isArray(data.entries) ? [...data.entries].sort((a, b) => a.rank - b.rank) : [];
  }
  async replaceLiveLeaderboardForQuiz(quizId, entries) {
    await this.db.collection("live_leaderboards").doc(quizId).set({
      quizId,
      updatedAt: Date.now(),
      entries
    });
  }
  // --------------------------------------------------------------------------
  // Audit Logs
  // --------------------------------------------------------------------------
  async listAuditLogs(limit = 200) {
    const snap = await this.db.collection("audit_logs").orderBy("timestamp", "desc").limit(limit).get();
    return snap.docs.map((d) => d.data());
  }
  async appendAuditLog(log) {
    await this.db.collection("audit_logs").doc(log.id).set(log);
  }
  // --------------------------------------------------------------------------
  // Optimized Aggregate Counts (avoid reading full collections)
  // --------------------------------------------------------------------------
  async getPlatformStatusCounts() {
    const [adminSnap, publishedQuizzes, liveQuizzes, completedQuizzes, registeredParticipants] = await Promise.all([
      this.db.collection("users").where("role", "==", "ADMIN").limit(1).get(),
      this.countQuery(
        this.db.collection("quizzes").where("status", "in", ["PUBLISHED", "READY", "LIVE", "PAUSED", "COMPLETED"])
      ),
      this.countQuery(
        this.db.collection("quizzes").where("status", "in", ["LIVE", "PAUSED"])
      ),
      this.countQuery(this.db.collection("quizzes").where("status", "==", "COMPLETED")),
      this.countQuery(this.db.collection("participants"))
    ]);
    return {
      hasAdmin: !adminSnap.empty,
      publishedQuizzes,
      liveQuizzes,
      completedQuizzes,
      registeredParticipants
    };
  }
  async getAdminOverviewCounts() {
    const [
      totalQuizzes,
      upcomingQuizzes,
      activeQuizzes,
      completedQuizzes,
      registeredParticipants,
      quizzesUnderPreparation,
      resultsAwaitingApproval,
      totalUsers
    ] = await Promise.all([
      this.countQuery(this.db.collection("quizzes")),
      this.countQuery(
        this.db.collection("quizzes").where("status", "in", ["PUBLISHED", "READY"])
      ),
      this.countQuery(this.db.collection("quizzes").where("status", "in", ["LIVE", "PAUSED"])),
      this.countQuery(
        this.db.collection("quizzes").where("status", "in", ["COMPLETED", "ARCHIVED"])
      ),
      this.countQuery(this.db.collection("participants")),
      this.countQuery(
        this.db.collection("quizzes").where("status", "in", ["DRAFT", "PREPARATION"])
      ),
      this.countQuery(
        this.db.collection("quiz_reports").where("approvalStatus", "==", "AWAITING_APPROVAL")
      ),
      this.countQuery(this.db.collection("users"))
    ]);
    return {
      totalQuizzes,
      upcomingQuizzes,
      activeQuizzes,
      completedQuizzes,
      registeredParticipants,
      quizzesUnderPreparation,
      resultsAwaitingApproval,
      totalUsers
    };
  }
  async getUserDirectoryCounts() {
    const [total, admins, quizMasters, participants, banned] = await Promise.all([
      this.countQuery(this.db.collection("users")),
      this.countQuery(this.db.collection("users").where("role", "==", "ADMIN")),
      this.countQuery(this.db.collection("users").where("role", "==", "QUIZ_MASTER")),
      this.countQuery(this.db.collection("users").where("role", "==", "PARTICIPANT")),
      this.countQuery(this.db.collection("users").where("isBanned", "==", true))
    ]);
    return { total, admins, quizMasters, participants, banned };
  }
  async countRegistrationsByQuiz(quizId) {
    return this.countQuery(
      this.db.collection("registrations").where("quizId", "==", quizId).where("status", "==", "REGISTERED")
    );
  }
  async countRegistrationsByUser(userId) {
    return this.countQuery(
      this.db.collection("registrations").where("userId", "==", userId).where("status", "==", "REGISTERED")
    );
  }
  async countSessionsByUser(userId) {
    return this.countQuery(this.db.collection("quiz_sessions").where("userId", "==", userId));
  }
  async countSessionsByQuizAndStatus(quizId, status) {
    return this.countQuery(
      this.db.collection("quiz_sessions").where("quizId", "==", quizId).where("status", "==", status)
    );
  }
  async countQuestionsByQuiz(quizId) {
    return this.countQuery(this.db.collection("questions").where("quizId", "==", quizId));
  }
  async countLiveResponsesByQuizAndQuestion(quizId, questionId) {
    return this.countQuery(
      this.db.collection("live_responses").where("quizId", "==", quizId).where("questionId", "==", questionId)
    );
  }
  // --------------------------------------------------------------------------
  // Paginated & Scoped Queries
  // --------------------------------------------------------------------------
  paginateFallbackArray(sorted, pageLimit, cursor) {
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
      hasMore
    };
  }
  async listUsersPage(options) {
    const pageLimit = Math.max(1, Math.min(200, options?.limit ?? 25));
    const cursor = options?.cursor ?? null;
    return this.withIndexFallback(
      async () => {
        let query = this.db.collection("users");
        if (options?.role) {
          query = query.where("role", "==", options.role);
        }
        if (options?.status === "BANNED") {
          query = query.where("isBanned", "==", true);
        } else if (options?.status === "ACTIVE") {
          query = query.where("isActive", "==", true);
        }
        query = query.orderBy("createdAt", "desc").orderBy(import_firestore.FieldPath.documentId(), "desc");
        if (cursor) {
          const cursorDoc = await this.db.collection("users").doc(cursor).get();
          if (cursorDoc.exists) {
            query = query.startAfter(cursorDoc);
          }
        }
        const fetchLimit = options?.status === "ACTIVE" ? pageLimit * 2 + 1 : pageLimit + 1;
        const snap = await query.limit(fetchLimit).get();
        let docs = snap.docs.map((d) => d.data());
        if (options?.status === "ACTIVE") {
          docs = docs.filter((u) => !u.isBanned && u.isActive);
        }
        const hasMore = docs.length > pageLimit || snap.docs.length === fetchLimit;
        const items = docs.slice(0, pageLimit);
        return {
          items,
          nextCursor: hasMore && items.length > 0 ? items[items.length - 1].id : null,
          hasMore
        };
      },
      async () => {
        let query = this.db.collection("users");
        if (options?.role) query = query.where("role", "==", options.role);
        if (options?.status === "BANNED") query = query.where("isBanned", "==", true);
        const snap = await query.get();
        const filtered = snap.docs.map((d) => d.data()).filter((u) => {
          if (options?.status === "ACTIVE" && (u.isBanned || !u.isActive)) return false;
          return true;
        }).sort((a, b) => b.createdAt - a.createdAt || b.id.localeCompare(a.id));
        return this.paginateFallbackArray(filtered, pageLimit, cursor);
      }
    );
  }
  async listQuizzesByQuizMaster(userId) {
    return this.withIndexFallback(
      async () => {
        const snap = await this.db.collection("quizzes").where("assignedQuizMasterIds", "array-contains", userId).orderBy("updatedAt", "desc").get();
        return snap.docs.map((d) => d.data());
      },
      async () => {
        const snap = await this.db.collection("quizzes").where("assignedQuizMasterIds", "array-contains", userId).get();
        return snap.docs.map((d) => d.data()).sort((a, b) => b.updatedAt - a.updatedAt);
      }
    );
  }
  async listPublishedQuizzesPage(options) {
    const pageLimit = Math.max(1, Math.min(200, options?.limit ?? 40));
    const cursor = options?.cursor ?? null;
    return this.withIndexFallback(
      async () => {
        let query = this.db.collection("quizzes").where("status", "in", ["PUBLISHED", "READY", "LIVE", "PAUSED", "COMPLETED"]).orderBy("updatedAt", "desc").orderBy(import_firestore.FieldPath.documentId(), "desc");
        if (cursor) {
          const cursorDoc = await this.db.collection("quizzes").doc(cursor).get();
          if (cursorDoc.exists) {
            query = query.startAfter(cursorDoc);
          }
        }
        const snap = await query.limit(pageLimit + 1).get();
        const hasMore = snap.docs.length > pageLimit;
        const items = snap.docs.slice(0, pageLimit).map((d) => d.data());
        return {
          items,
          nextCursor: hasMore && items.length > 0 ? items[items.length - 1].id : null,
          hasMore
        };
      },
      async () => {
        const all = await this.listPublishedQuizzes();
        return this.paginateFallbackArray(all, pageLimit, cursor);
      }
    );
  }
  async listQuestionBankPage(options) {
    const pageLimit = Math.max(1, Math.min(200, options?.limit ?? 25));
    const cursor = options?.cursor ?? null;
    const subject = options?.subject?.trim();
    const category = options?.category?.trim();
    const applyFilters = (q) => {
      let next = q;
      if (subject) next = next.where("subject", "==", subject);
      if (category) next = next.where("category", "==", category);
      return next;
    };
    const cursorSnap = cursor ? await this.db.collection("question_bank").doc(cursor).get() : null;
    const cursorUpdatedAt = cursorSnap && cursorSnap.exists ? cursorSnap.data().updatedAt : null;
    if (options?.isAdmin || !options?.ownerId) {
      return this.withIndexFallback(
        async () => {
          let query = applyFilters(this.db.collection("question_bank")).orderBy("updatedAt", "desc").orderBy(import_firestore.FieldPath.documentId(), "desc");
          if (cursor && cursorUpdatedAt !== null) {
            query = query.startAfter(cursorUpdatedAt, cursor);
          }
          const snap = await query.limit(pageLimit + 1).get();
          const hasMore = snap.docs.length > pageLimit;
          const items = snap.docs.slice(0, pageLimit).map((d) => d.data());
          return {
            items,
            nextCursor: hasMore && items.length > 0 ? items[items.length - 1].id : null,
            hasMore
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
          this.db.collection("question_bank").where("ownerId", "==", ownerId)
        ).orderBy("updatedAt", "desc").orderBy(import_firestore.FieldPath.documentId(), "desc");
        let sharedQuery = applyFilters(
          this.db.collection("question_bank").where("isSharedWithCouncil", "==", true)
        ).orderBy("updatedAt", "desc").orderBy(import_firestore.FieldPath.documentId(), "desc");
        if (cursor && cursorUpdatedAt !== null) {
          ownQuery = ownQuery.startAfter(cursorUpdatedAt, cursor);
          sharedQuery = sharedQuery.startAfter(cursorUpdatedAt, cursor);
        }
        const [ownSnap, sharedSnap] = await Promise.all([
          ownQuery.limit(pageLimit + 1).get(),
          sharedQuery.limit(pageLimit + 1).get()
        ]);
        const mergedMap = /* @__PURE__ */ new Map();
        for (const doc of [...ownSnap.docs, ...sharedSnap.docs]) {
          const data = doc.data();
          mergedMap.set(data.id, data);
        }
        const sorted = Array.from(mergedMap.values()).sort(
          (a, b) => b.updatedAt - a.updatedAt || b.id.localeCompare(a.id)
        );
        const items = sorted.slice(0, pageLimit);
        const hasMore = sorted.length > pageLimit || ownSnap.docs.length > pageLimit || sharedSnap.docs.length > pageLimit;
        return {
          items,
          nextCursor: hasMore && items.length > 0 ? items[items.length - 1].id : null,
          hasMore
        };
      },
      async () => {
        const [ownSnap, sharedSnap] = await Promise.all([
          this.db.collection("question_bank").where("ownerId", "==", ownerId).get(),
          this.db.collection("question_bank").where("isSharedWithCouncil", "==", true).get()
        ]);
        const mergedMap = /* @__PURE__ */ new Map();
        for (const doc of [...ownSnap.docs, ...sharedSnap.docs]) {
          const data = doc.data();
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
  async listRegistrationsPage(options) {
    const pageLimit = Math.max(1, Math.min(200, options?.limit ?? 50));
    const cursor = options?.cursor ?? null;
    return this.withIndexFallback(
      async () => {
        let query = this.db.collection("registrations");
        if (options?.quizId) {
          query = query.where("quizId", "==", options.quizId);
        }
        query = query.orderBy("registeredAt", "desc").orderBy(import_firestore.FieldPath.documentId(), "desc");
        if (cursor) {
          const cursorDoc = await this.db.collection("registrations").doc(cursor).get();
          if (cursorDoc.exists) {
            query = query.startAfter(cursorDoc);
          }
        }
        const snap = await query.limit(pageLimit + 1).get();
        const hasMore = snap.docs.length > pageLimit;
        const items = snap.docs.slice(0, pageLimit).map((d) => d.data());
        return {
          items,
          nextCursor: hasMore && items.length > 0 ? items[items.length - 1].id : null,
          hasMore
        };
      },
      async () => {
        const all = options?.quizId ? await this.listRegistrationsByQuiz(options.quizId) : await this.listAllRegistrations();
        return this.paginateFallbackArray(all, pageLimit, cursor);
      }
    );
  }
  async listAuditLogsPage(options) {
    const pageLimit = Math.max(1, Math.min(200, options?.limit ?? 50));
    const cursor = options?.cursor ?? null;
    let query = this.db.collection("audit_logs").orderBy("timestamp", "desc");
    if (cursor) {
      const cursorDoc = await this.db.collection("audit_logs").doc(cursor).get();
      if (cursorDoc.exists) {
        query = query.startAfter(cursorDoc);
      }
    }
    const snap = await query.limit(pageLimit + 1).get();
    const hasMore = snap.docs.length > pageLimit;
    const items = snap.docs.slice(0, pageLimit).map((d) => d.data());
    return {
      items,
      nextCursor: hasMore && items.length > 0 ? items[items.length - 1].id : null,
      hasMore
    };
  }
  // --------------------------------------------------------------------------
  // Batched Related Writes
  // --------------------------------------------------------------------------
  async saveUserAndParticipant(user, profile) {
    const batch = this.db.batch();
    batch.set(this.db.collection("users").doc(user.id), this.normalizeUser(user));
    batch.set(this.db.collection("participants").doc(profile.id), profile);
    await batch.commit();
  }
  async saveQuestionWithKey(question, answerKey, quizUpdate) {
    const batch = this.db.batch();
    batch.set(this.db.collection("questions").doc(question.id), question);
    batch.set(this.db.collection("answer_keys").doc(answerKey.questionId), answerKey);
    if (quizUpdate) {
      const quizRef = this.db.collection("quizzes").doc(quizUpdate.quizId);
      const patch = { updatedAt: Date.now() };
      if (quizUpdate.status) patch.status = quizUpdate.status;
      if (typeof quizUpdate.questionCount === "number") {
        patch.questionCount = quizUpdate.questionCount;
      }
      batch.update(quizRef, patch);
    }
    await batch.commit();
  }
  async deleteQuestionAndReindex(quizId, questionId) {
    const remaining = (await this.listQuestionsByQuiz(quizId)).filter((q) => q.id !== questionId);
    const batch = this.db.batch();
    batch.delete(this.db.collection("questions").doc(questionId));
    batch.delete(this.db.collection("answer_keys").doc(questionId));
    const now = Date.now();
    for (let i = 0; i < remaining.length; i += 1) {
      if (remaining[i].orderIndex !== i) {
        batch.update(this.db.collection("questions").doc(remaining[i].id), {
          orderIndex: i,
          updatedAt: now
        });
      }
    }
    batch.update(this.db.collection("quizzes").doc(quizId), {
      questionCount: remaining.length,
      updatedAt: now
    });
    await batch.commit();
  }
  async saveQuestionsBatch(questions) {
    await this.commitSetsInBatches(
      questions.map((q) => ({ ref: this.db.collection("questions").doc(q.id), data: q }))
    );
  }
  async saveQuestionBankItemsBatch(items) {
    await this.commitSetsInBatches(
      items.map((item) => ({
        ref: this.db.collection("question_bank").doc(item.id),
        data: item
      }))
    );
  }
  async saveQuestionsWithKeysBatch(questions, answerKeys, quizUpdate) {
    const entries = [
      ...questions.map((q) => ({ ref: this.db.collection("questions").doc(q.id), data: q })),
      ...answerKeys.map((k) => ({
        ref: this.db.collection("answer_keys").doc(k.questionId),
        data: k
      }))
    ];
    await this.commitSetsInBatches(entries);
    if (quizUpdate) {
      const patch = { updatedAt: Date.now() };
      if (typeof quizUpdate.questionCount === "number") {
        patch.questionCount = quizUpdate.questionCount;
      }
      await this.db.collection("quizzes").doc(quizUpdate.quizId).update(patch);
    }
  }
  async saveSessionsBatch(sessions) {
    await this.commitSetsInBatches(
      sessions.map((s) => ({ ref: this.db.collection("quiz_sessions").doc(s.id), data: s }))
    );
  }
  async saveResponsesBatch(responses) {
    await this.commitSetsInBatches(
      responses.map((r) => ({ ref: this.db.collection("responses").doc(r.id), data: r }))
    );
  }
  async saveQuizReportAndQuiz(report, quiz) {
    const resultEntries = await this.buildQuizResultsEntries(report);
    await this.commitSetsInBatches([
      { ref: this.db.collection("quiz_reports").doc(report.quizId), data: report },
      { ref: this.db.collection("quizzes").doc(quiz.id), data: quiz },
      ...resultEntries
    ]);
  }
  async registerParticipantForQuiz(reg) {
    const existing = await this.getRegistration(reg.quizId, reg.userId);
    const shouldIncrement = !existing || existing.status !== "REGISTERED";
    const batch = this.db.batch();
    batch.set(this.db.collection("registrations").doc(reg.id), reg);
    if (shouldIncrement) {
      batch.update(this.db.collection("quizzes").doc(reg.quizId), {
        registeredCount: import_firestore.FieldValue.increment(1)
      });
    }
    await batch.commit();
  }
  async saveLiveSubmissionBatch(params) {
    const batch = this.db.batch();
    batch.set(
      this.db.collection("live_responses").doc(params.liveRecord.id),
      params.liveRecord
    );
    batch.set(
      this.db.collection("responses").doc(params.legacyRecord.id),
      params.legacyRecord
    );
    batch.set(
      this.db.collection("live_leaderboards").doc(params.liveRecord.quizId),
      {
        quizId: params.liveRecord.quizId,
        updatedAt: Date.now(),
        entries: params.leaderboardEntries
      }
    );
    batch.set(
      this.db.collection("live_sessions").doc(params.liveSessionState.quizId),
      this.toLiveSessionPayload(params.liveSessionState)
    );
    await batch.commit();
  }
  async removeQuizMasterFromQuizzesAndDeleteUser(userId) {
    const assignedQuizzes = await this.listQuizzesByQuizMaster(userId);
    if (assignedQuizzes.length > 0) {
      const now = Date.now();
      const CHUNK = 400;
      for (let i = 0; i < assignedQuizzes.length; i += CHUNK) {
        const batch = this.db.batch();
        for (const quiz of assignedQuizzes.slice(i, i + CHUNK)) {
          batch.update(this.db.collection("quizzes").doc(quiz.id), {
            assignedQuizMasterIds: quiz.assignedQuizMasterIds.filter((id) => id !== userId),
            updatedAt: now
          });
        }
        await batch.commit();
      }
    }
    await this.deleteUser(userId);
  }
};

// ../server/liveHub.ts
var import_ws = require("ws");

// ../shared/integrity.ts
var DEFAULT_INTEGRITY_POLICY = {
  requireFullscreen: true,
  warningThreshold: 2,
  suspiciousThreshold: 6,
  criticalThreshold: 11,
  debounceWindowMs: 1500,
  correlationWindowMs: 2500,
  restrictCopyPaste: true,
  enableDynamicWatermark: true
};
var EVENT_WEIGHTS = {
  FULLSCREEN_EXIT: 2.5,
  TAB_HIDDEN: 2.5,
  FOCUS_LOST: 1.5,
  PICTURE_IN_PICTURE_CHANGE: 2,
  PAGE_INTERRUPTION: 2,
  COPY_ATTEMPT: 2,
  PASTE_ATTEMPT: 2,
  CONTEXT_MENU_ATTEMPT: 1,
  FOCUS_RESTORED: 0,
  TAB_VISIBLE: 0
};
var INTERRUPTIVE_TYPES = /* @__PURE__ */ new Set([
  "FULLSCREEN_EXIT",
  "TAB_HIDDEN",
  "FOCUS_LOST",
  "PICTURE_IN_PICTURE_CHANGE",
  "PAGE_INTERRUPTION",
  "COPY_ATTEMPT",
  "PASTE_ATTEMPT",
  "CONTEXT_MENU_ATTEMPT"
]);
function classifyEventSeverity(eventType) {
  switch (eventType) {
    case "FULLSCREEN_EXIT":
    case "TAB_HIDDEN":
    case "PICTURE_IN_PICTURE_CHANGE":
      return "HIGH";
    case "FOCUS_LOST":
    case "PAGE_INTERRUPTION":
    case "COPY_ATTEMPT":
    case "PASTE_ATTEMPT":
      return "MEDIUM";
    case "CONTEXT_MENU_ATTEMPT":
      return "LOW";
    case "FOCUS_RESTORED":
    case "TAB_VISIBLE":
    default:
      return "INFO";
  }
}
function shouldDebounceEvent(recentEvents, candidateType, candidateTimestamp, debounceWindowMs) {
  if (candidateType === "FOCUS_RESTORED" || candidateType === "TAB_VISIBLE") {
    return false;
  }
  for (let i = recentEvents.length - 1; i >= 0; i -= 1) {
    const prev = recentEvents[i];
    const delta = candidateTimestamp - prev.timestamp;
    if (delta > debounceWindowMs) {
      break;
    }
    if (prev.eventType === candidateType && delta >= 0) {
      return true;
    }
  }
  return false;
}
function evaluateIntegritySummary(params) {
  const {
    sessionId,
    quizId,
    quizTitle,
    participantId,
    participantName,
    college,
    events,
    policy = DEFAULT_INTEGRITY_POLICY
  } = params;
  const sorted = [...events].sort((a, b) => a.timestamp - b.timestamp);
  const violationCounts = {};
  let totalInterruptionDurationMs = 0;
  let lastEventType = null;
  let lastEventAt = null;
  const incidents = [];
  for (const ev of sorted) {
    lastEventType = ev.eventType;
    lastEventAt = ev.timestamp;
    if (ev.interruptionDurationMs > 0) {
      totalInterruptionDurationMs += ev.interruptionDurationMs;
    }
    if (INTERRUPTIVE_TYPES.has(ev.eventType)) {
      violationCounts[ev.eventType] = (violationCounts[ev.eventType] ?? 0) + 1;
      const currentIncident = incidents[incidents.length - 1];
      if (currentIncident && ev.timestamp - currentIncident[currentIncident.length - 1].timestamp <= policy.correlationWindowMs) {
        currentIncident.push(ev);
      } else {
        incidents.push([ev]);
      }
    }
  }
  let riskScore = 0;
  let correlatedIncidents = 0;
  for (const incident of incidents) {
    let maxWeight = 0;
    const uniqueTypes = /* @__PURE__ */ new Set();
    for (const ev of incident) {
      uniqueTypes.add(ev.eventType);
      const w = EVENT_WEIGHTS[ev.eventType] ?? 1;
      if (w > maxWeight) maxWeight = w;
    }
    if (uniqueTypes.size > 1) {
      correlatedIncidents += 1;
      riskScore += maxWeight + 0.5;
    } else {
      riskScore += maxWeight;
    }
  }
  if (totalInterruptionDurationMs >= 3e4 && incidents.length > 1) {
    riskScore += Math.min(4, Math.floor(totalInterruptionDurationMs / 3e4));
  }
  riskScore = Math.round(riskScore * 10) / 10;
  let riskLevel = "NORMAL";
  if (incidents.length === 0) {
    riskLevel = "NORMAL";
  } else if (incidents.length === 1) {
    riskLevel = riskScore >= policy.warningThreshold ? "WARNING" : "NORMAL";
  } else if (riskScore >= policy.criticalThreshold) {
    riskLevel = "CRITICAL";
  } else if (riskScore >= policy.suspiciousThreshold) {
    riskLevel = "SUSPICIOUS";
  } else if (riskScore >= policy.warningThreshold) {
    riskLevel = "WARNING";
  }
  const totalInterruptiveEvents = Object.values(violationCounts).reduce((sum, n) => sum + (n ?? 0), 0);
  return {
    sessionId,
    quizId,
    quizTitle,
    participantId,
    participantName,
    college,
    totalEvents: totalInterruptiveEvents,
    violationCounts,
    totalInterruptionDurationMs,
    correlatedIncidents,
    riskScore,
    riskLevel,
    flaggedForHumanReview: riskLevel === "SUSPICIOUS" || riskLevel === "CRITICAL",
    lastEventType,
    lastEventAt
  };
}

// ../shared/scoring.ts
function roundScore(val) {
  return Math.round(val * 100) / 100;
}
function scoreSingleResponse(input) {
  const {
    selectedOriginalOptionIndex,
    correctOptionIndex,
    questionMaxMarks,
    questionMaxTimeSeconds,
    responseTimeMs,
    scoring
  } = input;
  if (selectedOriginalOptionIndex === null || selectedOriginalOptionIndex === void 0 || Number.isNaN(selectedOriginalOptionIndex)) {
    return {
      isCorrect: false,
      isAnswered: false,
      awardedMarks: 0
    };
  }
  const maxMarks = Math.max(0, questionMaxMarks > 0 ? questionMaxMarks : scoring.defaultCorrectMarks);
  const isCorrect = selectedOriginalOptionIndex === correctOptionIndex;
  if (isCorrect) {
    if (scoring.timeBonusEnabled) {
      const maxTimeMs = Math.max(1e3, questionMaxTimeSeconds * 1e3);
      const clampedResponseMs = Math.max(0, Math.min(responseTimeMs, maxTimeMs));
      const ratioRemaining = 1 - clampedResponseMs / maxTimeMs;
      return {
        isCorrect: true,
        isAnswered: true,
        awardedMarks: roundScore(Math.max(0, maxMarks * ratioRemaining))
      };
    }
    return {
      isCorrect: true,
      isAnswered: true,
      awardedMarks: roundScore(maxMarks)
    };
  }
  if (scoring.negativeMarkingEnabled) {
    const deduction = Math.abs(scoring.negativeMarkValue);
    return {
      isCorrect: false,
      isAnswered: true,
      awardedMarks: roundScore(-deduction)
    };
  }
  return {
    isCorrect: false,
    isAnswered: true,
    awardedMarks: roundScore(scoring.defaultIncorrectMarks)
  };
}
function evaluateSessionScore(params) {
  const { session, questions, answerKeys, responses, scoring, defaultQuestionTimerSeconds } = params;
  const keyByQuestionId = /* @__PURE__ */ new Map();
  for (const k of answerKeys) {
    keyByQuestionId.set(k.questionId, k);
  }
  const latestResponseByQ = /* @__PURE__ */ new Map();
  for (const r of responses) {
    if (r.sessionId !== session.id) continue;
    const existing = latestResponseByQ.get(r.questionId);
    if (!existing || r.updatedAt >= existing.updatedAt) {
      latestResponseByQ.set(r.questionId, r);
    }
  }
  let rawTotal = 0;
  let maxPossibleScore = 0;
  let correctCount = 0;
  let incorrectCount = 0;
  let unansweredCount = 0;
  let totalResponseTimeMs = 0;
  const gradedResponses = [];
  for (const q of questions) {
    const qMaxMarks = q.marks > 0 ? q.marks : scoring.defaultCorrectMarks;
    maxPossibleScore += qMaxMarks;
    const key = keyByQuestionId.get(q.id);
    const resp = latestResponseByQ.get(q.id);
    if (!resp || resp.selectedOriginalOptionIndex === null || !key) {
      unansweredCount += 1;
      continue;
    }
    const effectiveTimerSec = q.timerSeconds > 0 ? q.timerSeconds : defaultQuestionTimerSeconds;
    const safeResponseTimeMs = Math.max(0, resp.responseTimeMs);
    const graded = scoreSingleResponse({
      selectedOriginalOptionIndex: resp.selectedOriginalOptionIndex,
      correctOptionIndex: key.correctOptionIndex,
      questionMaxMarks: qMaxMarks,
      questionMaxTimeSeconds: effectiveTimerSec,
      responseTimeMs: safeResponseTimeMs,
      scoring
    });
    rawTotal += graded.awardedMarks;
    totalResponseTimeMs += safeResponseTimeMs;
    if (graded.isCorrect) {
      correctCount += 1;
    } else if (graded.isAnswered) {
      incorrectCount += 1;
    } else {
      unansweredCount += 1;
    }
    gradedResponses.push({
      ...resp,
      isCorrect: graded.isCorrect,
      awardedMarks: graded.awardedMarks
    });
  }
  let clampedScore = roundScore(rawTotal);
  if (scoring.minScoreLimit !== null && scoring.minScoreLimit !== void 0) {
    clampedScore = Math.max(scoring.minScoreLimit, clampedScore);
  }
  if (scoring.maxScoreLimit !== null && scoring.maxScoreLimit !== void 0) {
    clampedScore = Math.min(scoring.maxScoreLimit, clampedScore);
  }
  return {
    sessionId: session.id,
    participantId: session.participantId,
    participantName: session.participantName,
    college: session.college,
    batchYear: session.batchYear,
    totalScore: roundScore(clampedScore),
    maxPossibleScore: roundScore(maxPossibleScore),
    correctCount,
    incorrectCount,
    unansweredCount,
    totalResponseTimeMs,
    submittedAt: session.submittedAt ?? session.lastActiveAt,
    gradedResponses
  };
}
function buildRankedLeaderboard(evaluations, tieBreakers) {
  const effectiveTieBreakers = tieBreakers.length > 0 ? tieBreakers : ["TOTAL_RESPONSE_TIME_ASC", "CORRECT_COUNT_DESC", "EARLIER_SUBMISSION_ASC"];
  const sorted = [...evaluations].sort((a, b) => {
    if (b.totalScore !== a.totalScore) {
      return b.totalScore - a.totalScore;
    }
    for (const criterion of effectiveTieBreakers) {
      if (criterion === "TOTAL_RESPONSE_TIME_ASC" && a.totalResponseTimeMs !== b.totalResponseTimeMs) {
        return a.totalResponseTimeMs - b.totalResponseTimeMs;
      }
      if (criterion === "CORRECT_COUNT_DESC" && a.correctCount !== b.correctCount) {
        return b.correctCount - a.correctCount;
      }
      if (criterion === "FEWER_INCORRECT_ASC" && a.incorrectCount !== b.incorrectCount) {
        return a.incorrectCount - b.incorrectCount;
      }
      if (criterion === "EARLIER_SUBMISSION_ASC" && a.submittedAt !== b.submittedAt) {
        return a.submittedAt - b.submittedAt;
      }
    }
    return a.participantId.localeCompare(b.participantId);
  });
  return sorted.map((item, idx) => ({
    rank: idx + 1,
    sessionId: item.sessionId,
    participantId: item.participantId,
    participantName: item.participantName,
    college: item.college,
    batchYear: item.batchYear,
    totalScore: item.totalScore,
    maxPossibleScore: item.maxPossibleScore,
    correctCount: item.correctCount,
    incorrectCount: item.incorrectCount,
    unansweredCount: item.unansweredCount,
    totalResponseTimeMs: item.totalResponseTimeMs,
    submittedAt: item.submittedAt,
    integrityRiskLevel: item.integrityRiskLevel
  }));
}

// ../shared/liveEngine.ts
function roundScore2(val) {
  return Math.round(val * 100) / 100;
}
function createInitialLiveState(quizId, defaultQuestionTimerSeconds, participantCanViewLeaderboard = false, now = Date.now()) {
  return {
    quizId,
    status: "WAITING",
    stage: "WAITING_ROOM",
    currentQuestionIndex: -1,
    currentQuestionId: null,
    releasedQuestionIds: [],
    skippedQuestionIds: [],
    questionTimeLimitSeconds: Math.max(5, Math.floor(defaultQuestionTimerSeconds || 45)),
    questionReleasedAt: null,
    questionDeadlineAt: null,
    timerStatus: "IDLE",
    timerPausedRemainingMs: null,
    timerTotalPausedMs: 0,
    responsesLocked: false,
    answerRevealed: false,
    explanationVisible: false,
    displayLeaderboard: false,
    participantCanViewLeaderboard,
    leaderboardVisibleLimit: 10,
    leaderboardVersion: 0,
    updatedAt: now
  };
}
function computeEffectiveResponseTimeMs(params) {
  const rawMs = params.submittedAt - params.releasedAt - Math.max(0, params.timerTotalPausedMs);
  const maxMs = Math.max(1e3, params.timeLimitSeconds * 1e3);
  return Math.max(0, Math.min(Math.round(rawMs), maxMs));
}
function validateLiveSubmissionWindow(params) {
  const { liveState, questionId, now, networkGraceMs = 1500 } = params;
  if (liveState.status === "WAITING") {
    return { allowed: false, reason: "The Quiz Master has not started the live quiz yet." };
  }
  if (liveState.status === "PAUSED") {
    return { allowed: false, reason: "The live quiz is currently paused by the Quiz Master." };
  }
  if (liveState.status === "ENDED" || liveState.stage === "SESSION_ENDED") {
    return { allowed: false, reason: "This live quiz session has already ended." };
  }
  if (!liveState.currentQuestionId || liveState.currentQuestionId !== questionId) {
    return {
      allowed: false,
      reason: "Submissions are only accepted for the currently active live question."
    };
  }
  if (liveState.responsesLocked || liveState.stage !== "QUESTION_LIVE") {
    return {
      allowed: false,
      reason: "Responses are locked for this question."
    };
  }
  if (liveState.timerStatus === "PAUSED") {
    return {
      allowed: false,
      reason: "The question timer is currently paused by the Quiz Master."
    };
  }
  if (liveState.questionDeadlineAt !== null && now > liveState.questionDeadlineAt + networkGraceMs) {
    return {
      allowed: false,
      reason: "The countdown timer has expired and responses are locked.",
      shouldLockExpired: true
    };
  }
  return { allowed: true };
}
function toggleDisplayLeaderboardState(state, display, options) {
  const now = options?.now ?? Date.now();
  return {
    ...state,
    displayLeaderboard: display,
    participantCanViewLeaderboard: typeof options?.participantCanViewLeaderboard === "boolean" ? options.participantCanViewLeaderboard : state.participantCanViewLeaderboard,
    leaderboardVisibleLimit: typeof options?.leaderboardVisibleLimit === "number" && options.leaderboardVisibleLimit >= 0 ? Math.floor(options.leaderboardVisibleLimit) : state.leaderboardVisibleLimit,
    updatedAt: now
  };
}
function computeLiveDistribution(responses, questionId, optionCount) {
  const counts = Array.from({ length: Math.max(0, optionCount) }, () => 0);
  let totalSubmitted = 0;
  for (const r of responses) {
    if (r.questionId !== questionId) continue;
    totalSubmitted += 1;
    if (r.selectedOptionIndex >= 0 && r.selectedOptionIndex < counts.length) {
      counts[r.selectedOptionIndex] += 1;
    }
  }
  const optionPercentages = counts.map(
    (c) => totalSubmitted > 0 ? Math.round(c / totalSubmitted * 100) : 0
  );
  return {
    questionId,
    totalSubmitted,
    optionCounts: counts,
    optionPercentages
  };
}
function gradeLiveResponse(params) {
  const maxMarks = Math.max(
    0,
    params.questionMarks > 0 ? params.questionMarks : params.scoring.defaultCorrectMarks
  );
  const graded = scoreSingleResponse({
    selectedOriginalOptionIndex: params.selectedOptionIndex,
    correctOptionIndex: params.correctOptionIndex,
    questionMaxMarks: maxMarks,
    questionMaxTimeSeconds: params.timeLimitSeconds,
    responseTimeMs: params.responseTimeMs,
    scoring: params.scoring
  });
  return {
    isCorrect: graded.isCorrect,
    awardedMarks: graded.awardedMarks,
    maxMarks
  };
}
function recomputeLiveLeaderboard(params) {
  const {
    quizId,
    questions,
    responses,
    scoring,
    tieBreakers,
    integrityRiskByUserId,
    now = Date.now()
  } = params;
  const maxPossibleScore = roundScore2(
    questions.reduce(
      (sum, q) => sum + (q.marks > 0 ? q.marks : scoring.defaultCorrectMarks),
      0
    )
  );
  const dedupByUserAndQuestion = /* @__PURE__ */ new Map();
  for (const resp of responses) {
    if (resp.quizId !== quizId) continue;
    const key = `${resp.userId}_${resp.questionId}`;
    if (!dedupByUserAndQuestion.has(key)) {
      dedupByUserAndQuestion.set(key, resp);
    }
  }
  const byUser = /* @__PURE__ */ new Map();
  for (const resp of dedupByUserAndQuestion.values()) {
    let agg = byUser.get(resp.userId);
    if (!agg) {
      agg = {
        userId: resp.userId,
        participantId: resp.participantId,
        participantName: resp.participantName,
        college: resp.college,
        batchYear: resp.batchYear,
        rawScore: 0,
        correctCount: 0,
        incorrectCount: 0,
        answeredCount: 0,
        totalResponseTimeMs: 0,
        lastSubmittedAt: resp.submittedAt
      };
      byUser.set(resp.userId, agg);
    }
    agg.rawScore += resp.awardedMarks;
    agg.answeredCount += 1;
    if (resp.isCorrect) {
      agg.correctCount += 1;
    } else {
      agg.incorrectCount += 1;
    }
    agg.totalResponseTimeMs += Math.max(0, resp.responseTimeMs);
    if (resp.submittedAt > agg.lastSubmittedAt) {
      agg.lastSubmittedAt = resp.submittedAt;
    }
  }
  const effectiveTieBreakers = tieBreakers.length > 0 ? tieBreakers : ["TOTAL_RESPONSE_TIME_ASC", "CORRECT_COUNT_DESC", "EARLIER_SUBMISSION_ASC"];
  const entries = Array.from(byUser.values()).map((agg) => {
    let clamped = roundScore2(agg.rawScore);
    if (scoring.minScoreLimit !== null && scoring.minScoreLimit !== void 0) {
      clamped = Math.max(scoring.minScoreLimit, clamped);
    }
    if (scoring.maxScoreLimit !== null && scoring.maxScoreLimit !== void 0) {
      clamped = Math.min(scoring.maxScoreLimit, clamped);
    }
    return {
      id: `${quizId}_${agg.userId}`,
      quizId,
      userId: agg.userId,
      participantId: agg.participantId,
      participantName: agg.participantName,
      college: agg.college,
      batchYear: agg.batchYear,
      totalScore: roundScore2(clamped),
      maxPossibleScore,
      correctCount: agg.correctCount,
      incorrectCount: agg.incorrectCount,
      answeredCount: agg.answeredCount,
      totalResponseTimeMs: agg.totalResponseTimeMs,
      lastSubmittedAt: agg.lastSubmittedAt,
      integrityRiskLevel: integrityRiskByUserId?.get(agg.userId) ?? "NORMAL",
      updatedAt: now
    };
  });
  entries.sort((a, b) => {
    if (b.totalScore !== a.totalScore) {
      return b.totalScore - a.totalScore;
    }
    for (const criterion of effectiveTieBreakers) {
      if (criterion === "TOTAL_RESPONSE_TIME_ASC" && a.totalResponseTimeMs !== b.totalResponseTimeMs) {
        return a.totalResponseTimeMs - b.totalResponseTimeMs;
      }
      if (criterion === "CORRECT_COUNT_DESC" && a.correctCount !== b.correctCount) {
        return b.correctCount - a.correctCount;
      }
      if (criterion === "FEWER_INCORRECT_ASC" && a.incorrectCount !== b.incorrectCount) {
        return a.incorrectCount - b.incorrectCount;
      }
      if (criterion === "EARLIER_SUBMISSION_ASC" && a.lastSubmittedAt !== b.lastSubmittedAt) {
        return a.lastSubmittedAt - b.lastSubmittedAt;
      }
    }
    return a.participantId.localeCompare(b.participantId);
  });
  return entries.map((entry, idx) => ({
    ...entry,
    rank: idx + 1
  }));
}

// ../server/auth.ts
var import_crypto = __toESM(require("crypto"), 1);
var SESSION_SECRET = process.env.SESSION_SECRET && process.env.SESSION_SECRET.trim().length >= 16 ? process.env.SESSION_SECRET.trim() : import_crypto.default.randomBytes(32).toString("hex");
var TOKEN_TTL_MS = 1e3 * 60 * 60 * 12;
function toPublicUser(user) {
  const { passwordHash: _h, passwordSalt: _s, ...pub } = user;
  return pub;
}
function hashPassword(password) {
  const salt = import_crypto.default.randomBytes(16).toString("hex");
  const hash = import_crypto.default.scryptSync(password, salt, 64).toString("hex");
  return { hash, salt };
}
function verifyPassword(password, salt, expectedHash) {
  const derived = import_crypto.default.scryptSync(password, salt, 64);
  const expectedBuf = Buffer.from(expectedHash, "hex");
  if (derived.length !== expectedBuf.length) {
    return false;
  }
  return import_crypto.default.timingSafeEqual(derived, expectedBuf);
}
function base64UrlEncode(input) {
  return Buffer.from(input, "utf8").toString("base64").replace(/=/g, "").replace(/\+/g, "-").replace(/\//g, "_");
}
function base64UrlDecode(input) {
  const padded = input.replace(/-/g, "+").replace(/_/g, "/");
  const padLen = (4 - padded.length % 4) % 4;
  return Buffer.from(padded + "=".repeat(padLen), "base64").toString("utf8");
}
function signSessionToken(user) {
  const now = Date.now();
  const payload = {
    sub: user.id,
    role: user.role,
    email: user.email,
    iat: now,
    exp: now + TOKEN_TTL_MS
  };
  const headerB64 = base64UrlEncode(JSON.stringify({ alg: "HS256", typ: "JWT" }));
  const payloadB64 = base64UrlEncode(JSON.stringify(payload));
  const data = `${headerB64}.${payloadB64}`;
  const sig = import_crypto.default.createHmac("sha256", SESSION_SECRET).update(data).digest("base64").replace(/=/g, "").replace(/\+/g, "-").replace(/\//g, "_");
  return `${data}.${sig}`;
}
function verifySessionToken(token) {
  const parts = token.split(".");
  if (parts.length !== 3) return null;
  const [headerB64, payloadB64, sigB64] = parts;
  const data = `${headerB64}.${payloadB64}`;
  const expectedSig = import_crypto.default.createHmac("sha256", SESSION_SECRET).update(data).digest("base64").replace(/=/g, "").replace(/\+/g, "-").replace(/\//g, "_");
  const sigBuf = Buffer.from(sigB64);
  const expBuf = Buffer.from(expectedSig);
  if (sigBuf.length !== expBuf.length || !import_crypto.default.timingSafeEqual(sigBuf, expBuf)) {
    return null;
  }
  try {
    const payload = JSON.parse(base64UrlDecode(payloadB64));
    if (!payload.sub || !payload.role || typeof payload.exp !== "number") {
      return null;
    }
    if (Date.now() > payload.exp) {
      return null;
    }
    return payload;
  } catch {
    return null;
  }
}
function createAuthMiddleware(repo) {
  const extractUserRecord = async (req) => {
    const authHeader = req.headers.authorization;
    if (!authHeader || !authHeader.startsWith("Bearer ")) {
      return null;
    }
    const token = authHeader.slice("Bearer ".length).trim();
    if (!token) return null;
    const payload = verifySessionToken(token);
    if (!payload) return null;
    return await repo.getUserById(payload.sub);
  };
  const optionalAuth = async (req, _res, next) => {
    try {
      const user = await extractUserRecord(req);
      if (user && user.isActive && !user.isBanned) {
        req.user = toPublicUser(user);
      }
      next();
    } catch {
      next();
    }
  };
  const requireAuth = async (req, res, next) => {
    try {
      const user = await extractUserRecord(req);
      if (!user) {
        res.status(401).json({ error: "Authentication required. Please sign in." });
        return;
      }
      if (user.isBanned) {
        res.status(403).json({
          error: user.banReason ? `Your account has been banned from accessing this portal. Reason: ${user.banReason}` : "Your account has been banned from accessing this portal by an Administrator."
        });
        return;
      }
      if (!user.isActive) {
        res.status(403).json({ error: "Your account has been deactivated by an Administrator." });
        return;
      }
      req.user = toPublicUser(user);
      next();
    } catch {
      res.status(401).json({ error: "Invalid authentication session." });
    }
  };
  const requireRole = (...roles) => {
    return (req, res, next) => {
      if (!req.user) {
        res.status(401).json({ error: "Authentication required." });
        return;
      }
      if (!roles.includes(req.user.role)) {
        res.status(403).json({
          error: `Access denied. Required role: ${roles.join(" or ")}.`
        });
        return;
      }
      next();
    };
  };
  return { optionalAuth, requireAuth, requireRole };
}

// ../server/liveHub.ts
var LiveQuizHub = class {
  constructor(repo) {
    this.wss = null;
    this.hostSocketsByQuiz = /* @__PURE__ */ new Map();
    this.participantSocketsByQuiz = /* @__PURE__ */ new Map();
    this.deadlineTimersByQuiz = /* @__PURE__ */ new Map();
    this.quizLocks = /* @__PURE__ */ new Map();
    this.repo = repo;
  }
  attach(httpServer) {
    this.wss = new import_ws.WebSocketServer({ noServer: true });
    httpServer.on("upgrade", (request, socket, head) => {
      const url = request.url ?? "";
      if (url === "/ws/live" || url.startsWith("/ws/live?")) {
        socket.on("error", () => {
        });
        this.wss.handleUpgrade(request, socket, head, (ws) => {
          this.handleConnection(ws);
        });
      }
    });
  }
  /**
   * Serializes mutations per quizId so concurrent participant submissions never
   * cause duplicate score increments or inconsistent leaderboard rankings.
   */
  async withQuizLock(quizId, fn) {
    const prev = this.quizLocks.get(quizId) ?? Promise.resolve();
    let release;
    const next = new Promise((resolve) => {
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
  getConnectedParticipantCount(quizId) {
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
  disconnectUser(userId, reason = "Account access revoked by Administrator") {
    const affectedQuizIds = /* @__PURE__ */ new Set();
    for (const [quizId, hosts] of this.hostSocketsByQuiz.entries()) {
      for (const client of Array.from(hosts)) {
        if (client.userId === userId) {
          this.removeClient(client);
          if (client.ws.readyState === import_ws.WebSocket.OPEN) {
            client.ws.send(JSON.stringify({ type: "ERROR", error: reason }));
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
        if (client.ws.readyState === import_ws.WebSocket.OPEN) {
          client.ws.send(JSON.stringify({ type: "ERROR", error: reason }));
          client.ws.close(4003, reason);
        }
      }
    }
    for (const quizId of affectedQuizIds) {
      void this.broadcastPresenceToHosts(quizId);
    }
  }
  async getOrInitLiveState(quiz) {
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
  scheduleDeadlineLock(quizId, state) {
    const prevTimer = this.deadlineTimersByQuiz.get(quizId);
    if (prevTimer) {
      clearTimeout(prevTimer);
      this.deadlineTimersByQuiz.delete(quizId);
    }
    if (state.status !== "LIVE" || state.stage !== "QUESTION_LIVE" || state.timerStatus !== "RUNNING" || state.responsesLocked || !state.questionDeadlineAt) {
      return;
    }
    const delayMs = Math.max(0, state.questionDeadlineAt - Date.now()) + 150;
    const timer = setTimeout(() => {
      this.deadlineTimersByQuiz.delete(quizId);
      void this.lockExpiredQuestionIfDue(quizId);
    }, delayMs);
    this.deadlineTimersByQuiz.set(quizId, timer);
  }
  clearDeadlineTimer(quizId) {
    const prevTimer = this.deadlineTimersByQuiz.get(quizId);
    if (prevTimer) {
      clearTimeout(prevTimer);
      this.deadlineTimersByQuiz.delete(quizId);
    }
  }
  async lockExpiredQuestionIfDue(quizId) {
    let changed = false;
    await this.withQuizLock(quizId, async () => {
      const state = await this.repo.getLiveSession(quizId);
      if (!state) return;
      const now = Date.now();
      if (state.status === "LIVE" && state.stage === "QUESTION_LIVE" && state.timerStatus === "RUNNING" && !state.responsesLocked && state.questionDeadlineAt !== null && now >= state.questionDeadlineAt) {
        const locked = {
          ...state,
          stage: "RESPONSES_LOCKED",
          timerStatus: "EXPIRED",
          responsesLocked: true,
          updatedAt: now
        };
        await this.repo.saveLiveSession(locked);
        changed = true;
      }
    });
    if (changed) {
      await this.broadcastQuizUpdate(quizId, "TIMER_EXPIRED_LOCKED");
    }
  }
  async computeLiveLeaderboard(quiz, pendingResponse) {
    const [questions, rawResponses, sessions, integrityEvents] = await Promise.all([
      this.repo.listQuestionsByQuiz(quiz.id),
      this.repo.listLiveResponsesByQuiz(quiz.id),
      this.repo.listSessionsByQuiz(quiz.id),
      this.repo.listIntegrityEventsByQuiz(quiz.id)
    ]);
    const responseMap = new Map(rawResponses.map((r) => [r.id, r]));
    if (pendingResponse) {
      responseMap.set(pendingResponse.id, pendingResponse);
    }
    const responses = Array.from(responseMap.values());
    const eventsBySession = /* @__PURE__ */ new Map();
    for (const ev of integrityEvents) {
      const arr = eventsBySession.get(ev.sessionId) ?? [];
      arr.push(ev);
      eventsBySession.set(ev.sessionId, arr);
    }
    const riskByUserId = /* @__PURE__ */ new Map();
    for (const s of sessions) {
      const summary = evaluateIntegritySummary({
        sessionId: s.id,
        quizId: quiz.id,
        quizTitle: quiz.title,
        participantId: s.participantId,
        participantName: s.participantName,
        college: s.college,
        events: eventsBySession.get(s.id) ?? [],
        policy: quiz.config.integrityPolicy
      });
      riskByUserId.set(s.userId, summary.riskLevel);
    }
    return recomputeLiveLeaderboard({
      quizId: quiz.id,
      questions,
      responses,
      scoring: quiz.config.scoring,
      tieBreakers: quiz.config.tieBreakers,
      integrityRiskByUserId: riskByUserId
    });
  }
  async recomputeAndPersistLeaderboard(quiz) {
    const ranked = await this.computeLiveLeaderboard(quiz);
    await this.repo.replaceLiveLeaderboardForQuiz(quiz.id, ranked);
    return ranked;
  }
  async buildHostSnapshot(quizId) {
    const quiz = await this.repo.getQuizById(quizId);
    if (!quiz) return null;
    let liveState = await this.getOrInitLiveState(quiz);
    const now = Date.now();
    if (liveState.status === "LIVE" && liveState.stage === "QUESTION_LIVE" && liveState.timerStatus === "RUNNING" && !liveState.responsesLocked && liveState.questionDeadlineAt !== null && now >= liveState.questionDeadlineAt) {
      liveState = {
        ...liveState,
        stage: "RESPONSES_LOCKED",
        timerStatus: "EXPIRED",
        responsesLocked: true,
        updatedAt: now
      };
      await this.repo.saveLiveSession(liveState);
    }
    const [questionsPublic, answerKeys, registeredCount, sessions, integrityEvents, leaderboard] = await Promise.all([
      this.repo.listQuestionsByQuiz(quiz.id),
      this.repo.listAnswerKeysByQuiz(quiz.id),
      typeof quiz.registeredCount === "number" ? Promise.resolve(quiz.registeredCount) : this.repo.countRegistrationsByQuiz(quiz.id),
      this.repo.listSessionsByQuiz(quiz.id),
      this.repo.listIntegrityEventsByQuiz(quiz.id),
      this.repo.listLiveLeaderboardByQuiz(quiz.id)
    ]);
    const keyMap = new Map(answerKeys.map((k) => [k.questionId, k]));
    const questions = questionsPublic.map((q) => ({
      ...q,
      correctOptionIndex: keyMap.get(q.id)?.correctOptionIndex ?? 0,
      explanation: keyMap.get(q.id)?.explanation ?? ""
    }));
    let currentDistribution = null;
    if (liveState.currentQuestionId) {
      const currentQ = questions.find((q) => q.id === liveState.currentQuestionId);
      if (currentQ) {
        const qResponses = await this.repo.listLiveResponsesByQuizAndQuestion(quiz.id, currentQ.id);
        currentDistribution = computeLiveDistribution(qResponses, currentQ.id, currentQ.options.length);
      }
    }
    const eventsBySession = /* @__PURE__ */ new Map();
    for (const ev of integrityEvents) {
      const arr = eventsBySession.get(ev.sessionId) ?? [];
      arr.push(ev);
      eventsBySession.set(ev.sessionId, arr);
    }
    const integritySummaries = sessions.map(
      (session) => evaluateIntegritySummary({
        sessionId: session.id,
        quizId: quiz.id,
        quizTitle: quiz.title,
        participantId: session.participantId,
        participantName: session.participantName,
        college: session.college,
        events: eventsBySession.get(session.id) ?? [],
        policy: quiz.config.integrityPolicy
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
      integritySummaries
    };
  }
  async buildSharedBroadcastContext(quizId) {
    const quiz = await this.repo.getQuizById(quizId);
    if (!quiz) return null;
    let liveState = await this.getOrInitLiveState(quiz);
    const now = Date.now();
    if (liveState.status === "LIVE" && liveState.stage === "QUESTION_LIVE" && liveState.timerStatus === "RUNNING" && !liveState.responsesLocked && liveState.questionDeadlineAt !== null && now >= liveState.questionDeadlineAt) {
      liveState = {
        ...liveState,
        stage: "RESPONSES_LOCKED",
        timerStatus: "EXPIRED",
        responsesLocked: true,
        updatedAt: now
      };
      await this.repo.saveLiveSession(liveState);
    }
    const hasActiveQuestion = Boolean(liveState.currentQuestionId) && liveState.stage !== "WAITING_ROOM" && liveState.stage !== "SESSION_ENDED";
    const [totalQuestions, currentQuestion, fullLeaderboard] = await Promise.all([
      typeof quiz.questionCount === "number" ? Promise.resolve(quiz.questionCount) : this.repo.countQuestionsByQuiz(quiz.id),
      hasActiveQuestion && liveState.currentQuestionId ? this.repo.getQuestionById(liveState.currentQuestionId) : Promise.resolve(null),
      liveState.displayLeaderboard && liveState.participantCanViewLeaderboard ? this.repo.listLiveLeaderboardByQuiz(quiz.id) : Promise.resolve(null)
    ]);
    let submittedCountForCurrentQuestion = 0;
    let revealedAnswer = null;
    if (hasActiveQuestion && currentQuestion && currentQuestion.quizId === quiz.id) {
      if (liveState.answerRevealed) {
        const [qResponses, key] = await Promise.all([
          this.repo.listLiveResponsesByQuizAndQuestion(quiz.id, currentQuestion.id),
          this.repo.getAnswerKeyByQuestionId(currentQuestion.id)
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
            )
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
      fullLeaderboard
    };
  }
  async buildParticipantSnapshot(quizId, userId, sharedCtx) {
    const reg = await this.repo.getRegistration(quizId, userId);
    if (!reg || reg.status !== "REGISTERED") return null;
    const ctx = sharedCtx ?? await this.buildSharedBroadcastContext(quizId);
    if (!ctx) return null;
    const { quiz, liveState, now } = ctx;
    let session = await this.repo.getSessionByQuizAndUser(quiz.id, userId);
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
        deadlineAt: now + Math.max(300, quiz.config.totalDurationSeconds) * 1e3,
        lastActiveAt: now,
        currentQuestionIndex: Math.max(0, liveState.currentQuestionIndex),
        questionOpenedAt: {},
        submittedAt: null,
        autoSubmitted: false,
        status: liveState.status === "ENDED" ? "SUBMITTED" : "IN_PROGRESS",
        deviceInfo: {
          viewportWidth: 0,
          viewportHeight: 0,
          isTabletSuspected: false,
          fullscreenSupported: false
        }
      };
      await this.repo.saveSession(session);
    }
    const [myResponses, integrityEvents] = await Promise.all([
      this.repo.listLiveResponsesByQuizAndUser(quiz.id, userId),
      this.repo.listIntegrityEventsBySession(session.id)
    ]);
    const integritySummary = evaluateIntegritySummary({
      sessionId: session.id,
      quizId: quiz.id,
      quizTitle: quiz.title,
      participantId: session.participantId,
      participantName: session.participantName,
      college: session.college,
      events: integrityEvents,
      policy: quiz.config.integrityPolicy
    });
    let currentQuestion = null;
    let myCurrentResponse = null;
    if (ctx.currentQuestion && liveState.stage !== "WAITING_ROOM" && liveState.stage !== "SESSION_ENDED") {
      const q = ctx.currentQuestion;
      currentQuestion = {
        id: q.id,
        orderIndex: q.orderIndex,
        stem: q.stem,
        options: q.options,
        imageUrl: q.imageUrl,
        marks: q.marks,
        timerSeconds: liveState.questionTimeLimitSeconds || q.timerSeconds,
        category: q.category
      };
      const mine = myResponses.find((r) => r.questionId === q.id);
      if (mine) {
        myCurrentResponse = {
          questionId: mine.questionId,
          selectedOptionIndex: mine.selectedOptionIndex,
          submittedAt: mine.submittedAt,
          responseTimeMs: mine.responseTimeMs,
          ...liveState.answerRevealed ? { isCorrect: mine.isCorrect, awardedMarks: mine.awardedMarks } : {}
        };
      }
    }
    let leaderboard = null;
    let myLeaderboardEntry = null;
    if (liveState.displayLeaderboard && liveState.participantCanViewLeaderboard && ctx.fullLeaderboard) {
      myLeaderboardEntry = ctx.fullLeaderboard.find((e) => e.userId === userId) ?? null;
      leaderboard = liveState.leaderboardVisibleLimit > 0 ? ctx.fullLeaderboard.slice(0, liveState.leaderboardVisibleLimit) : ctx.fullLeaderboard;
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
        scoring: quiz.config.scoring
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
      integrityRiskLevel: integritySummary.riskLevel
    };
  }
  async broadcastQuizUpdate(quizId, eventReason = "STATE_UPDATED") {
    const hosts = this.hostSocketsByQuiz.get(quizId);
    const participantMap = this.participantSocketsByQuiz.get(quizId);
    if (hosts && hosts.size > 0) {
      const hostSnapshot = await this.buildHostSnapshot(quizId);
      if (hostSnapshot) {
        const msg = JSON.stringify({
          type: "HOST_SYNC",
          reason: eventReason,
          payload: hostSnapshot
        });
        for (const client of hosts) {
          if (client.ws.readyState === import_ws.WebSocket.OPEN) {
            client.ws.send(msg);
          }
        }
      }
    }
    if (participantMap && participantMap.size > 0) {
      const sharedCtx = await this.buildSharedBroadcastContext(quizId);
      if (!sharedCtx) return;
      for (const [userId, sockets] of participantMap.entries()) {
        const openSockets = Array.from(sockets).filter((c) => c.ws.readyState === import_ws.WebSocket.OPEN);
        if (openSockets.length === 0) continue;
        const participantSnapshot = await this.buildParticipantSnapshot(quizId, userId, sharedCtx);
        if (!participantSnapshot) continue;
        const msg = JSON.stringify({
          type: "PARTICIPANT_SYNC",
          reason: eventReason,
          payload: participantSnapshot
        });
        for (const client of openSockets) {
          client.ws.send(msg);
        }
      }
    }
  }
  handleConnection(ws) {
    let clientRecord = null;
    const authTimeout = setTimeout(() => {
      if (!clientRecord?.authenticated && ws.readyState === import_ws.WebSocket.OPEN) {
        ws.close(4001, "Authentication timeout");
      }
    }, 8e3);
    ws.on("message", async (raw) => {
      try {
        const parsed = JSON.parse(String(raw));
        if (parsed.type === "PING") {
          if (ws.readyState === import_ws.WebSocket.OPEN) {
            ws.send(JSON.stringify({ type: "PONG", serverNow: Date.now() }));
          }
          return;
        }
        if (parsed.type !== "AUTH" || !parsed.token || !parsed.quizId) {
          return;
        }
        const payload = verifySessionToken(parsed.token);
        if (!payload) {
          ws.send(JSON.stringify({ type: "ERROR", error: "Invalid or expired session token." }));
          ws.close(4002, "Unauthorized");
          return;
        }
        const user = await this.repo.getUserById(payload.sub);
        const quiz = await this.repo.getQuizById(parsed.quizId);
        if (!user || !quiz) {
          ws.send(JSON.stringify({ type: "ERROR", error: "Quiz or user account not found." }));
          ws.close(4003, "Forbidden");
          return;
        }
        if (user.isBanned || !user.isActive) {
          ws.send(
            JSON.stringify({
              type: "ERROR",
              error: "Your account has been banned or deactivated from accessing this portal."
            })
          );
          ws.close(4003, "Forbidden");
          return;
        }
        let role = null;
        if (user.role === "ADMIN" || user.role === "QUIZ_MASTER" && quiz.assignedQuizMasterIds.includes(user.id)) {
          role = "HOST";
        } else if (user.role === "PARTICIPANT") {
          const reg = await this.repo.getRegistration(quiz.id, user.id);
          if (reg && reg.status === "REGISTERED") {
            role = "PARTICIPANT";
          }
        }
        if (!role) {
          ws.send(
            JSON.stringify({
              type: "ERROR",
              error: "You are not authorized to join this live quiz room."
            })
          );
          ws.close(4003, "Forbidden");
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
          authenticated: true
        };
        if (role === "HOST") {
          let set = this.hostSocketsByQuiz.get(quiz.id);
          if (!set) {
            set = /* @__PURE__ */ new Set();
            this.hostSocketsByQuiz.set(quiz.id, set);
          }
          set.add(clientRecord);
          const snapshot = await this.buildHostSnapshot(quiz.id);
          if (snapshot && ws.readyState === import_ws.WebSocket.OPEN) {
            ws.send(JSON.stringify({ type: "HOST_SYNC", reason: "CONNECTED", payload: snapshot }));
          }
        } else {
          let userMap = this.participantSocketsByQuiz.get(quiz.id);
          if (!userMap) {
            userMap = /* @__PURE__ */ new Map();
            this.participantSocketsByQuiz.set(quiz.id, userMap);
          }
          let set = userMap.get(user.id);
          if (!set) {
            set = /* @__PURE__ */ new Set();
            userMap.set(user.id, set);
          }
          set.add(clientRecord);
          const snapshot = await this.buildParticipantSnapshot(quiz.id, user.id);
          if (snapshot && ws.readyState === import_ws.WebSocket.OPEN) {
            ws.send(
              JSON.stringify({ type: "PARTICIPANT_SYNC", reason: "CONNECTED", payload: snapshot })
            );
          }
          await this.broadcastPresenceToHosts(quiz.id);
        }
      } catch {
      }
    });
    ws.on("close", () => {
      clearTimeout(authTimeout);
      if (clientRecord) {
        const quizId = clientRecord.quizId;
        const wasParticipant = clientRecord.role === "PARTICIPANT";
        this.removeClient(clientRecord);
        clientRecord = null;
        if (wasParticipant) {
          void this.broadcastPresenceToHosts(quizId);
        }
      }
    });
    ws.on("error", () => {
      clearTimeout(authTimeout);
      if (clientRecord) {
        this.removeClient(clientRecord);
        clientRecord = null;
      }
    });
  }
  removeClient(client) {
    if (client.role === "HOST") {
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
  async broadcastPresenceToHosts(quizId) {
    const hosts = this.hostSocketsByQuiz.get(quizId);
    if (!hosts || hosts.size === 0) return;
    const hostSnapshot = await this.buildHostSnapshot(quizId);
    if (!hostSnapshot) return;
    const msg = JSON.stringify({
      type: "HOST_SYNC",
      reason: "PRESENCE_UPDATED",
      payload: hostSnapshot
    });
    for (const client of hosts) {
      if (client.ws.readyState === import_ws.WebSocket.OPEN) {
        client.ws.send(msg);
      }
    }
  }
};

// ../server/routes/api.ts
var import_crypto3 = __toESM(require("crypto"), 1);
var import_express = require("express");

// ../shared/flyerUrl.ts
var PRIVATE_OR_LOCAL_HOST_PATTERNS = [
  /^localhost$/i,
  /^127\./,
  /^0\.0\.0\.0$/,
  /^::1$/,
  /^\[::1\]$/,
  /^10\./,
  /^192\.168\./,
  /^169\.254\./,
  /^172\.(1[6-9]|2\d|3[0-1])\./,
  /\.local$/i,
  /\.internal$/i
];
function isBlockedHostname(hostname) {
  const normalized = hostname.trim().toLowerCase();
  if (!normalized) return true;
  return PRIVATE_OR_LOCAL_HOST_PATTERNS.some((pattern) => pattern.test(normalized));
}
function extractGoogleDriveFileId(rawUrl) {
  let parsed;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    return null;
  }
  const host = parsed.hostname.toLowerCase();
  const isGoogleDriveHost = host === "drive.google.com" || host === "docs.google.com" || host === "drive.usercontent.google.com" || host === "lh3.googleusercontent.com";
  if (!isGoogleDriveHost) {
    return null;
  }
  const pathMatch = parsed.pathname.match(/\/(?:file\/d|d)\/([a-zA-Z0-9_-]{10,})/);
  if (pathMatch && pathMatch[1]) {
    return pathMatch[1];
  }
  const idParam = parsed.searchParams.get("id");
  if (idParam && /^[a-zA-Z0-9_-]{10,}$/.test(idParam)) {
    return idParam;
  }
  return null;
}
function parseAndValidateFlyerUrl(rawInput) {
  const trimmed = rawInput.trim();
  if (!trimmed) {
    return {
      isValid: true,
      sourceType: "NONE",
      originalUrl: "",
      displayUrl: "",
      warnings: []
    };
  }
  let parsed;
  try {
    parsed = new URL(trimmed);
  } catch {
    return {
      isValid: false,
      sourceType: "NONE",
      originalUrl: trimmed,
      displayUrl: "",
      error: "Enter a valid full URL starting with https://",
      warnings: []
    };
  }
  if (parsed.protocol !== "https:") {
    return {
      isValid: false,
      sourceType: "NONE",
      originalUrl: trimmed,
      displayUrl: "",
      error: "Only secure HTTPS URLs are permitted for event flyers and images.",
      warnings: []
    };
  }
  if (isBlockedHostname(parsed.hostname)) {
    return {
      isValid: false,
      sourceType: "NONE",
      originalUrl: trimmed,
      displayUrl: "",
      error: "Private, localhost, or internal network URLs are not allowed.",
      warnings: []
    };
  }
  const host = parsed.hostname.toLowerCase();
  const isDriveDomain = host === "drive.google.com" || host === "docs.google.com" || host === "drive.usercontent.google.com";
  if (isDriveDomain) {
    const fileId = extractGoogleDriveFileId(trimmed);
    if (!fileId) {
      return {
        isValid: false,
        sourceType: "GOOGLE_DRIVE",
        originalUrl: trimmed,
        displayUrl: "",
        error: "Could not extract a Google Drive file ID from this link. Paste a standard sharing link such as https://drive.google.com/file/d/<FILE_ID>/view.",
        warnings: []
      };
    }
    return {
      isValid: true,
      sourceType: "GOOGLE_DRIVE",
      originalUrl: trimmed,
      driveFileId: fileId,
      // Google Drive thumbnail endpoint is the most reliable cross-origin image embed for publicly shared files,
      // with googleusercontent direct link as secondary fallback.
      displayUrl: `https://drive.google.com/thumbnail?id=${encodeURIComponent(fileId)}&sz=w1600`,
      fallbackUrl: `https://lh3.googleusercontent.com/d/${encodeURIComponent(fileId)}`,
      warnings: [
        'Ensure the Google Drive file sharing setting is set to "Anyone with the link \u2014 Viewer".',
        "Google Drive does not guarantee direct image rendering for all file formats or rate-limited links; verify the live preview before publishing."
      ]
    };
  }
  const warnings = [];
  const lowerPath = parsed.pathname.toLowerCase();
  const looksLikeImage = /\.(png|jpe?g|webp|gif|avif|svg)$/.test(lowerPath);
  if (!looksLikeImage) {
    warnings.push(
      "This HTTPS URL does not end with a standard image file extension (.png, .jpg, .webp). Verify that the preview renders properly."
    );
  }
  return {
    isValid: true,
    sourceType: "EXTERNAL_HTTPS",
    originalUrl: trimmed,
    displayUrl: parsed.toString(),
    warnings
  };
}

// ../shared/quizFeeds.ts
function parseTimestamp(iso) {
  if (!iso || typeof iso !== "string") return null;
  const ms = Date.parse(iso);
  return Number.isFinite(ms) ? ms : null;
}
function isUpcomingScheduledQuiz(quiz, now = Date.now()) {
  if (quiz.status !== "PUBLISHED" && quiz.status !== "READY") {
    return false;
  }
  const startMs = parseTimestamp(quiz.quizStartsAt);
  if (startMs === null) {
    return true;
  }
  return startMs > now;
}
function isPreviousCompletedQuiz(quiz) {
  return quiz.status === "COMPLETED";
}
function buildParticipantQuizFeed(items, options) {
  const now = options?.now ?? Date.now();
  const upcomingLimit = Math.max(1, Math.min(100, options?.upcomingLimit ?? 6));
  const previousLimit = Math.max(1, Math.min(100, options?.previousLimit ?? 6));
  const liveQuizzes = items.filter((q) => {
    if (q.status === "LIVE" || q.status === "PAUSED") return true;
    if (q.status === "READY" || q.status === "PUBLISHED") {
      const startMs = parseTimestamp(q.quizStartsAt);
      return startMs !== null && startMs <= now;
    }
    return false;
  }).sort((a, b) => {
    const aLive = a.status === "LIVE" || a.status === "PAUSED" ? 0 : 1;
    const bLive = b.status === "LIVE" || b.status === "PAUSED" ? 0 : 1;
    if (aLive !== bLive) return aLive - bLive;
    return (parseTimestamp(a.quizStartsAt) ?? a.createdAt) - (parseTimestamp(b.quizStartsAt) ?? b.createdAt);
  });
  const allUpcoming = items.filter((q) => isUpcomingScheduledQuiz(q, now)).sort((a, b) => {
    const aStart = parseTimestamp(a.quizStartsAt) ?? Number.MAX_SAFE_INTEGER;
    const bStart = parseTimestamp(b.quizStartsAt) ?? Number.MAX_SAFE_INTEGER;
    return aStart - bStart;
  });
  const allPrevious = items.filter((q) => isPreviousCompletedQuiz(q)).sort((a, b) => {
    const aDate = a.endedAt ?? parseTimestamp(a.quizStartsAt) ?? a.updatedAt;
    const bDate = b.endedAt ?? parseTimestamp(b.quizStartsAt) ?? b.updatedAt;
    return bDate - aDate;
  });
  const upcomingQuizzes = allUpcoming.slice(0, upcomingLimit);
  const previousQuizzes = allPrevious.slice(0, previousLimit);
  return {
    liveQuizzes,
    upcomingQuizzes,
    previousQuizzes,
    totalLive: liveQuizzes.length,
    totalUpcoming: allUpcoming.length,
    totalPrevious: allPrevious.length,
    hasMoreUpcoming: allUpcoming.length > upcomingQuizzes.length,
    hasMorePrevious: allPrevious.length > previousQuizzes.length,
    generatedAt: now
  };
}

// ../shared/readiness.ts
function evaluateExamReadiness(quiz, questions) {
  const checks = [];
  const hasTitleAndInstructions = quiz.title.trim().length >= 3 && quiz.instructions.trim().length >= 10;
  checks.push({
    key: "title_instructions",
    label: "Examination title and participant instructions",
    passed: hasTitleAndInstructions,
    detail: hasTitleAndInstructions ? "Title and clear participant instructions are configured." : "Provide an examination title (min 3 chars) and instructions (min 10 chars).",
    mandatory: true
  });
  const validDuration = quiz.config.totalDurationSeconds >= 60 && quiz.config.defaultQuestionTimerSeconds >= 10;
  checks.push({
    key: "timers",
    label: "Examination duration and question timer limits",
    passed: validDuration,
    detail: validDuration ? `Total duration ${Math.round(quiz.config.totalDurationSeconds / 60)} min; default question timer ${quiz.config.defaultQuestionTimerSeconds}s.` : "Total duration must be at least 60 seconds and default question timer at least 10 seconds.",
    mandatory: true
  });
  const hasQuestions = questions.length >= 1;
  checks.push({
    key: "question_count",
    label: "At least one MCQ question authored",
    passed: hasQuestions,
    detail: hasQuestions ? `${questions.length} question${questions.length === 1 ? "" : "s"} configured.` : "Add at least one multiple-choice question before launching.",
    mandatory: true
  });
  let invalidQuestionCount = 0;
  for (const q of questions) {
    const validStem = q.stem.trim().length >= 3;
    const validOptions = Array.isArray(q.options) && q.options.length >= 2 && q.options.every((opt) => opt.trim().length > 0);
    const validKey = Number.isInteger(q.correctOptionIndex) && q.correctOptionIndex >= 0 && q.correctOptionIndex < q.options.length;
    const validMarks = q.marks > 0;
    if (!validStem || !validOptions || !validKey || !validMarks) {
      invalidQuestionCount += 1;
    }
  }
  const allQuestionsValid = hasQuestions && invalidQuestionCount === 0;
  checks.push({
    key: "answer_keys_valid",
    label: "All questions have valid options, marks, and separated answer keys",
    passed: allQuestionsValid,
    detail: allQuestionsValid ? "Every question has complete options, positive marks, and a verified server-side answer key." : hasQuestions ? `${invalidQuestionCount} question(s) have missing text, empty options, invalid marks, or an unset correct answer.` : "Pending authored questions.",
    mandatory: true
  });
  const scoringCoherent = quiz.config.scoring.defaultCorrectMarks > 0 && (!quiz.config.scoring.negativeMarkingEnabled || quiz.config.scoring.negativeMarkValue >= 0) && (quiz.config.scoring.minScoreLimit === null || quiz.config.scoring.maxScoreLimit === null || quiz.config.scoring.minScoreLimit <= quiz.config.scoring.maxScoreLimit);
  checks.push({
    key: "scoring_policy",
    label: "Trusted scoring policy configured",
    passed: scoringCoherent,
    detail: scoringCoherent ? `Correct: +${quiz.config.scoring.defaultCorrectMarks}, Negative marking: ${quiz.config.scoring.negativeMarkingEnabled ? `-${quiz.config.scoring.negativeMarkValue}` : "Off"}, Time bonus: ${quiz.config.scoring.timeBonusEnabled ? "Enabled" : "Off"}.` : "Check default marks, negative marking value, and min/max score bounds.",
    mandatory: true
  });
  const hasQuizMaster = quiz.assignedQuizMasterIds.length >= 1;
  checks.push({
    key: "assigned_qm",
    label: "Authorized Quiz Master assigned",
    passed: hasQuizMaster,
    detail: hasQuizMaster ? `${quiz.assignedQuizMasterIds.length} Quiz Master(s) assigned to manage this examination.` : "Administrator must assign at least one Quiz Master.",
    mandatory: true
  });
  const isPublishedOrReady = quiz.status === "PUBLISHED" || quiz.status === "READY" || quiz.status === "LIVE" || quiz.status === "PAUSED";
  checks.push({
    key: "event_published",
    label: "Event published to Participant Portal",
    passed: isPublishedOrReady,
    detail: isPublishedOrReady ? `Event status is ${quiz.status}.` : "Administrator should publish the event so participants can discover and register.",
    mandatory: false
  });
  const hasFlyer = Boolean(quiz.flyer && quiz.flyer.displayUrl);
  checks.push({
    key: "event_flyer",
    label: "Event flyer attached (optional)",
    passed: hasFlyer,
    detail: hasFlyer ? `Flyer linked via ${quiz.flyer?.sourceType === "GOOGLE_DRIVE" ? "Google Drive" : "HTTPS URL"}.` : "No flyer attached; institutional fallback banner will be shown.",
    mandatory: false
  });
  const mandatoryChecks = checks.filter((c) => c.mandatory);
  const passedMandatory = mandatoryChecks.filter((c) => c.passed).length;
  return {
    isLaunchable: passedMandatory === mandatoryChecks.length,
    passedMandatory,
    totalMandatory: mandatoryChecks.length,
    checks
  };
}

// ../shared/csv.ts
var DANGEROUS_PREFIX = /^[=+\-@\t\r]/;
function escapeCsvCell(value) {
  if (value === null || value === void 0) return "";
  let str = String(value);
  if (DANGEROUS_PREFIX.test(str)) {
    str = `'${str}`;
  }
  if (/[",\n\r]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}
function generateCsv(headers, rows) {
  const headerLine = headers.map((h) => escapeCsvCell(h)).join(",");
  const bodyLines = rows.map((row) => row.map((cell) => escapeCsvCell(cell)).join(","));
  return [headerLine, ...bodyLines].join("\r\n");
}

// ../server/db/repository.ts
function isFirebaseServerConfigured() {
  const hasProject = Boolean(process.env.FIREBASE_PROJECT_ID?.trim());
  const hasJson = Boolean(process.env.FIREBASE_SERVICE_ACCOUNT_JSON?.trim());
  const hasSplit = Boolean(
    process.env.FIREBASE_CLIENT_EMAIL?.trim() && process.env.FIREBASE_PRIVATE_KEY?.trim()
  );
  return hasProject && (hasJson || hasSplit);
}

// ../server/seedUsers.ts
var SUPER_ADMIN_EMAIL = "devanshshah768@gmail.com";
function isSuperAdminEmail(email) {
  return email.trim().toLowerCase() === SUPER_ADMIN_EMAIL;
}
async function ensureInitialPlatformUsers(repo) {
  const now = Date.now();
  const existingAdmin = await repo.getUserByEmail(SUPER_ADMIN_EMAIL);
  if (!existingAdmin) {
    const { hash, salt } = hashPassword("Devansh@123");
    const superAdmin = {
      id: "usr_super_admin_devansh",
      email: SUPER_ADMIN_EMAIL,
      fullName: "Devansh Shah",
      role: "ADMIN",
      passwordHash: hash,
      passwordSalt: salt,
      organization: "IMA MSN National Council 2026",
      designation: "Super Administrator",
      createdAt: now,
      updatedAt: now,
      isActive: true,
      isBanned: false,
      bannedAt: null,
      bannedBy: null,
      isSuperAdmin: true
    };
    await repo.saveUser(superAdmin);
  } else if (existingAdmin.role !== "ADMIN" || !existingAdmin.isActive || existingAdmin.isBanned || !existingAdmin.isSuperAdmin) {
    await repo.saveUser({
      ...existingAdmin,
      role: "ADMIN",
      isActive: true,
      isBanned: false,
      banReason: void 0,
      bannedAt: null,
      bannedBy: null,
      isSuperAdmin: true,
      updatedAt: now
    });
  }
  const existingQm = await repo.getUserByEmail("quizzer@msn.com");
  if (!existingQm) {
    const { hash, salt } = hashPassword("Quizzer@123");
    const qmUser = {
      id: "qm_official_quizzer",
      email: "quizzer@msn.com",
      fullName: "MSN Official Quiz Master",
      role: "QUIZ_MASTER",
      passwordHash: hash,
      passwordSalt: salt,
      organization: "IMA MSN National Council 2026",
      designation: "National Quiz Master",
      createdAt: now,
      updatedAt: now,
      isActive: true,
      isBanned: false,
      bannedAt: null,
      bannedBy: null
    };
    await repo.saveUser(qmUser);
  }
  const existingParticipant = await repo.getUserByEmail("participant@msn.com");
  if (!existingParticipant) {
    const { hash, salt } = hashPassword("Participant@123");
    const participantUserId = "part_official_msn";
    const participantCode = "IMAMSN-2026-100001";
    const participantUser = {
      id: participantUserId,
      email: "participant@msn.com",
      fullName: "MSN Registered Participant",
      role: "PARTICIPANT",
      passwordHash: hash,
      passwordSalt: salt,
      organization: "IMA Medical Students Network",
      participantId: participantCode,
      createdAt: now,
      updatedAt: now,
      isActive: true,
      isBanned: false,
      bannedAt: null,
      bannedBy: null
    };
    const participantProfile = {
      id: participantUserId,
      participantId: participantCode,
      fullName: "MSN Registered Participant",
      email: "participant@msn.com",
      mobileNumber: "9876543210",
      college: "IMA Medical Students Network",
      batchYear: "2023",
      state: "Maharashtra",
      studentId: "MSN-2026-001",
      phoneVerified: false,
      createdAt: now,
      updatedAt: now
    };
    await repo.saveUser(participantUser);
    await repo.saveParticipant(participantProfile);
  } else {
    const existingProfile = await repo.getParticipantById(existingParticipant.id);
    if (!existingProfile && existingParticipant.role === "PARTICIPANT") {
      const code = existingParticipant.participantId || "IMAMSN-2026-100001";
      await repo.saveParticipant({
        id: existingParticipant.id,
        participantId: code,
        fullName: existingParticipant.fullName,
        email: existingParticipant.email,
        mobileNumber: "9876543210",
        college: existingParticipant.organization || "IMA Medical Students Network",
        batchYear: "2023",
        state: "Maharashtra",
        studentId: "MSN-2026-001",
        phoneVerified: false,
        createdAt: existingParticipant.createdAt,
        updatedAt: now
      });
    }
  }
}

// ../server/routes/liveApi.ts
var import_crypto2 = __toESM(require("crypto"), 1);
function genId(prefix) {
  return `${prefix}_${import_crypto2.default.randomBytes(6).toString("hex")}`;
}
function mountLiveQuizRoutes(router, repo, liveHub) {
  const { requireAuth, requireRole } = createAuthMiddleware(repo);
  const logAudit = async (params) => {
    await repo.appendAuditLog({
      id: genId("audit"),
      actorId: params.req.user?.id ?? "system",
      actorName: params.req.user?.fullName ?? "System",
      actorRole: params.req.user?.role ?? "QUIZ_MASTER",
      action: params.action,
      targetType: params.targetType,
      targetId: params.targetId,
      summary: params.summary,
      metadata: params.metadata,
      timestamp: Date.now()
    });
  };
  const assertHostAccess = async (req, res, quizId) => {
    const quiz = await repo.getQuizById(quizId);
    if (!quiz) {
      res.status(404).json({ error: "Quiz event not found." });
      return null;
    }
    if (req.user?.role === "ADMIN") return quiz;
    if (req.user?.role === "QUIZ_MASTER" && quiz.assignedQuizMasterIds.includes(req.user.id)) {
      return quiz;
    }
    res.status(403).json({
      error: "You are not assigned as a Quiz Master for this live quiz."
    });
    return null;
  };
  router.get(
    "/qm/quizzes/:quizId/live",
    requireAuth,
    requireRole("QUIZ_MASTER", "ADMIN"),
    async (req, res) => {
      const quiz = await assertHostAccess(req, res, req.params.quizId);
      if (!quiz) return;
      const snapshot = await liveHub.buildHostSnapshot(quiz.id);
      if (!snapshot) {
        res.status(404).json({ error: "Live session not found." });
        return;
      }
      res.json(snapshot);
    }
  );
  router.post(
    "/qm/quizzes/:quizId/live/action",
    requireAuth,
    requireRole("QUIZ_MASTER", "ADMIN"),
    async (req, res) => {
      const quizCheck = await assertHostAccess(req, res, req.params.quizId);
      if (!quizCheck) return;
      const action = typeof req.body?.action === "string" ? req.body.action : "";
      let errorStatus = null;
      let errorBody = null;
      let broadcastReason = action;
      await liveHub.withQuizLock(quizCheck.id, async () => {
        const quiz = await repo.getQuizById(quizCheck.id);
        if (!quiz) {
          errorStatus = 404;
          errorBody = { error: "Quiz event not found." };
          return;
        }
        const [questionsPublic, answerKeys] = await Promise.all([
          repo.listQuestionsByQuiz(quiz.id),
          repo.listAnswerKeysByQuiz(quiz.id)
        ]);
        const keyMap = new Map(answerKeys.map((k) => [k.questionId, k]));
        const questionsWithKeys = questionsPublic.map((q) => ({
          ...q,
          correctOptionIndex: keyMap.get(q.id)?.correctOptionIndex ?? 0,
          explanation: keyMap.get(q.id)?.explanation ?? ""
        }));
        let liveState = await liveHub.getOrInitLiveState(quiz);
        const now = Date.now();
        const releaseAtIndex = async (targetIdx, customTimeSeconds, isRevisit = false) => {
          if (targetIdx < 0 || targetIdx >= questionsWithKeys.length) {
            errorStatus = 400;
            errorBody = { error: "Selected question index is out of range." };
            return false;
          }
          const targetQ = questionsWithKeys[targetIdx];
          const timeLimitSec = typeof customTimeSeconds === "number" && customTimeSeconds >= 5 ? Math.floor(customTimeSeconds) : Math.max(5, targetQ.timerSeconds || quiz.config.defaultQuestionTimerSeconds || 45);
          const releasedIds = liveState.releasedQuestionIds.includes(targetQ.id) ? liveState.releasedQuestionIds : [...liveState.releasedQuestionIds, targetQ.id];
          liveState = {
            ...liveState,
            status: "LIVE",
            stage: "QUESTION_LIVE",
            currentQuestionIndex: targetIdx,
            currentQuestionId: targetQ.id,
            releasedQuestionIds: releasedIds,
            questionTimeLimitSeconds: timeLimitSec,
            questionReleasedAt: now,
            questionDeadlineAt: now + timeLimitSec * 1e3,
            timerStatus: "RUNNING",
            timerPausedRemainingMs: null,
            timerTotalPausedMs: 0,
            responsesLocked: false,
            answerRevealed: false,
            explanationVisible: false,
            updatedAt: now
          };
          await repo.saveLiveSession(liveState);
          await repo.saveQuiz({
            ...quiz,
            status: "LIVE",
            startedAt: quiz.startedAt ?? now,
            pausedAt: null,
            config: {
              ...quiz.config,
              mode: "SYNCHRONIZED",
              synchronizedCurrentQuestionIndex: targetIdx,
              synchronizedQuestionStartedAt: now
            },
            updatedAt: now
          });
          liveHub.scheduleDeadlineLock(quiz.id, liveState);
          await logAudit({
            req,
            action: "LIVE_QUESTION_RELEASED",
            targetType: "QUIZ",
            targetId: quiz.id,
            summary: `${isRevisit ? "Revisited" : "Released"} Q${targetIdx + 1} (${timeLimitSec}s timer) in live quiz "${quiz.title}"`
          });
          return true;
        };
        switch (action) {
          case "START_LIVE_QUIZ": {
            const readiness = evaluateExamReadiness(quiz, questionsWithKeys);
            if (!readiness.isLaunchable) {
              errorStatus = 400;
              errorBody = {
                error: "Cannot start live quiz: mandatory readiness checklist requirements are incomplete.",
                readiness
              };
              return;
            }
            liveState = {
              ...liveState,
              status: "LIVE",
              stage: liveState.currentQuestionId ? liveState.stage : "WAITING_ROOM",
              updatedAt: now
            };
            await repo.saveLiveSession(liveState);
            await repo.saveQuiz({
              ...quiz,
              status: "LIVE",
              startedAt: quiz.startedAt ?? now,
              pausedAt: null,
              config: {
                ...quiz.config,
                mode: "SYNCHRONIZED"
              },
              updatedAt: now
            });
            await logAudit({
              req,
              action: "EXAM_STARTED",
              targetType: "QUIZ",
              targetId: quiz.id,
              summary: `Started host-controlled live quiz "${quiz.title}"`
            });
            break;
          }
          case "RELEASE_QUESTION": {
            if (quiz.status !== "LIVE" && liveState.status !== "LIVE") {
              const readiness = evaluateExamReadiness(quiz, questionsWithKeys);
              if (!readiness.isLaunchable) {
                errorStatus = 400;
                errorBody = {
                  error: "Complete mandatory readiness checks before releasing questions.",
                  readiness
                };
                return;
              }
            }
            const reqIdx = typeof req.body?.questionIndex === "number" ? Math.floor(req.body.questionIndex) : liveState.currentQuestionIndex < 0 ? 0 : liveState.currentQuestionIndex;
            const customTime = typeof req.body?.timeLimitSeconds === "number" ? req.body.timeLimitSeconds : void 0;
            await releaseAtIndex(reqIdx, customTime, false);
            break;
          }
          case "START_TIMER": {
            if (liveState.status !== "LIVE" || !liveState.currentQuestionId) {
              errorStatus = 400;
              errorBody = { error: "Release a question before starting the timer." };
              return;
            }
            const sec = typeof req.body?.timeLimitSeconds === "number" && req.body.timeLimitSeconds >= 5 ? Math.floor(req.body.timeLimitSeconds) : liveState.questionTimeLimitSeconds;
            liveState = {
              ...liveState,
              stage: "QUESTION_LIVE",
              questionTimeLimitSeconds: sec,
              questionReleasedAt: liveState.questionReleasedAt ?? now,
              questionDeadlineAt: now + sec * 1e3,
              timerStatus: "RUNNING",
              timerPausedRemainingMs: null,
              responsesLocked: false,
              updatedAt: now
            };
            await repo.saveLiveSession(liveState);
            liveHub.scheduleDeadlineLock(quiz.id, liveState);
            break;
          }
          case "PAUSE_TIMER": {
            if (liveState.timerStatus !== "RUNNING" || !liveState.questionDeadlineAt) {
              errorStatus = 400;
              errorBody = { error: "Question timer is not currently running." };
              return;
            }
            const remainingMs = Math.max(0, liveState.questionDeadlineAt - now);
            liveState = {
              ...liveState,
              timerStatus: "PAUSED",
              timerPausedRemainingMs: remainingMs,
              questionDeadlineAt: null,
              updatedAt: now
            };
            await repo.saveLiveSession(liveState);
            liveHub.clearDeadlineTimer(quiz.id);
            break;
          }
          case "RESUME_TIMER": {
            if (liveState.timerStatus !== "PAUSED") {
              errorStatus = 400;
              errorBody = { error: "Question timer is not paused." };
              return;
            }
            const remainingMs = Math.max(1e3, liveState.timerPausedRemainingMs ?? 1e4);
            const pausedInterval = Math.max(0, now - liveState.updatedAt);
            liveState = {
              ...liveState,
              status: "LIVE",
              stage: "QUESTION_LIVE",
              timerStatus: "RUNNING",
              timerPausedRemainingMs: null,
              timerTotalPausedMs: liveState.timerTotalPausedMs + pausedInterval,
              questionDeadlineAt: now + remainingMs,
              responsesLocked: false,
              updatedAt: now
            };
            await repo.saveLiveSession(liveState);
            liveHub.scheduleDeadlineLock(quiz.id, liveState);
            break;
          }
          case "SET_QUESTION_TIME_LIMIT": {
            const sec = Math.floor(Number(req.body?.timeLimitSeconds));
            if (!Number.isFinite(sec) || sec < 5 || sec > 600) {
              errorStatus = 400;
              errorBody = { error: "Question time limit must be between 5 and 600 seconds." };
              return;
            }
            const targetQId = typeof req.body?.questionId === "string" && req.body.questionId ? req.body.questionId : liveState.currentQuestionId;
            if (targetQId) {
              const q = await repo.getQuestionById(targetQId);
              if (q && q.quizId === quiz.id) {
                await repo.saveQuestion({ ...q, timerSeconds: sec, updatedAt: now });
              }
            }
            if (!targetQId || targetQId === liveState.currentQuestionId) {
              const nextDeadline = liveState.timerStatus === "RUNNING" && liveState.questionReleasedAt ? liveState.questionReleasedAt + liveState.timerTotalPausedMs + sec * 1e3 : liveState.questionDeadlineAt;
              liveState = {
                ...liveState,
                questionTimeLimitSeconds: sec,
                questionDeadlineAt: nextDeadline !== null ? Math.max(now + 2e3, nextDeadline) : null,
                timerPausedRemainingMs: liveState.timerStatus === "PAUSED" ? Math.min(sec * 1e3, liveState.timerPausedRemainingMs ?? sec * 1e3) : liveState.timerPausedRemainingMs,
                updatedAt: now
              };
              await repo.saveLiveSession(liveState);
              liveHub.scheduleDeadlineLock(quiz.id, liveState);
            }
            break;
          }
          case "LOCK_RESPONSES": {
            if (!liveState.currentQuestionId) {
              errorStatus = 400;
              errorBody = { error: "No active question to lock." };
              return;
            }
            liveState = {
              ...liveState,
              stage: liveState.answerRevealed ? "ANSWER_REVEALED" : "RESPONSES_LOCKED",
              timerStatus: "LOCKED",
              responsesLocked: true,
              timerPausedRemainingMs: null,
              updatedAt: now
            };
            await repo.saveLiveSession(liveState);
            liveHub.clearDeadlineTimer(quiz.id);
            await logAudit({
              req,
              action: "LIVE_RESPONSES_LOCKED",
              targetType: "QUIZ",
              targetId: quiz.id,
              summary: `Locked responses for Q${liveState.currentQuestionIndex + 1} in "${quiz.title}"`
            });
            break;
          }
          case "REVEAL_ANSWER": {
            if (!liveState.currentQuestionId) {
              errorStatus = 400;
              errorBody = { error: "No active question to reveal." };
              return;
            }
            const showExp = typeof req.body?.showExplanation === "boolean" ? req.body.showExplanation : true;
            liveState = {
              ...liveState,
              stage: "ANSWER_REVEALED",
              timerStatus: "LOCKED",
              responsesLocked: true,
              answerRevealed: true,
              explanationVisible: showExp,
              updatedAt: now
            };
            await repo.saveLiveSession(liveState);
            liveHub.clearDeadlineTimer(quiz.id);
            await logAudit({
              req,
              action: "LIVE_ANSWER_REVEALED",
              targetType: "QUIZ",
              targetId: quiz.id,
              summary: `Revealed answer for Q${liveState.currentQuestionIndex + 1} in "${quiz.title}"`
            });
            break;
          }
          case "TOGGLE_EXPLANATION": {
            liveState = {
              ...liveState,
              explanationVisible: typeof req.body?.visible === "boolean" ? req.body.visible : !liveState.explanationVisible,
              updatedAt: now
            };
            await repo.saveLiveSession(liveState);
            break;
          }
          case "NEXT_QUESTION": {
            if (liveState.status !== "LIVE") {
              errorStatus = 400;
              errorBody = { error: "Start or resume the live session before advancing." };
              return;
            }
            const nextIdx = liveState.currentQuestionIndex + 1;
            if (nextIdx >= questionsWithKeys.length) {
              errorStatus = 400;
              errorBody = {
                error: 'This is already the final question. Click "End Quiz" when ready.'
              };
              return;
            }
            await releaseAtIndex(nextIdx, void 0, false);
            break;
          }
          case "SKIP_QUESTION": {
            if (liveState.status !== "LIVE") {
              errorStatus = 400;
              errorBody = { error: "Session must be live to skip a question." };
              return;
            }
            if (liveState.currentQuestionId && !liveState.skippedQuestionIds.includes(liveState.currentQuestionId)) {
              liveState = {
                ...liveState,
                skippedQuestionIds: [...liveState.skippedQuestionIds, liveState.currentQuestionId]
              };
            }
            await logAudit({
              req,
              action: "LIVE_QUESTION_SKIPPED",
              targetType: "QUIZ",
              targetId: quiz.id,
              summary: `Skipped Q${liveState.currentQuestionIndex + 1} in "${quiz.title}"`
            });
            const nextIdx = liveState.currentQuestionIndex + 1;
            if (nextIdx < questionsWithKeys.length) {
              await releaseAtIndex(nextIdx, void 0, false);
            } else {
              liveState = {
                ...liveState,
                stage: "RESPONSES_LOCKED",
                responsesLocked: true,
                timerStatus: "LOCKED",
                updatedAt: now
              };
              await repo.saveLiveSession(liveState);
              liveHub.clearDeadlineTimer(quiz.id);
            }
            break;
          }
          case "REVISIT_QUESTION": {
            if (!quiz.config.allowRevisiting) {
              errorStatus = 403;
              errorBody = {
                error: 'Revisiting questions is disabled in Examination Configuration. Enable "Allow revisiting previous questions" to permit revisits.'
              };
              return;
            }
            const targetIdx = Math.floor(Number(req.body?.questionIndex));
            if (!Number.isFinite(targetIdx) || targetIdx < 0 || targetIdx >= questionsWithKeys.length) {
              errorStatus = 400;
              errorBody = { error: "Invalid question index to revisit." };
              return;
            }
            await releaseAtIndex(targetIdx, void 0, true);
            break;
          }
          case "PAUSE_SESSION": {
            if (liveState.status !== "LIVE") {
              errorStatus = 400;
              errorBody = { error: "Only an active live session can be paused." };
              return;
            }
            const remainingMs = liveState.timerStatus === "RUNNING" && liveState.questionDeadlineAt ? Math.max(0, liveState.questionDeadlineAt - now) : liveState.timerPausedRemainingMs;
            liveState = {
              ...liveState,
              status: "PAUSED",
              timerStatus: liveState.timerStatus === "RUNNING" ? "PAUSED" : liveState.timerStatus,
              timerPausedRemainingMs: remainingMs,
              questionDeadlineAt: null,
              updatedAt: now
            };
            await repo.saveLiveSession(liveState);
            await repo.saveQuiz({ ...quiz, status: "PAUSED", pausedAt: now, updatedAt: now });
            liveHub.clearDeadlineTimer(quiz.id);
            await logAudit({
              req,
              action: "EXAM_PAUSED",
              targetType: "QUIZ",
              targetId: quiz.id,
              summary: `Paused live quiz "${quiz.title}"`
            });
            break;
          }
          case "RESUME_SESSION": {
            if (liveState.status !== "PAUSED") {
              errorStatus = 400;
              errorBody = { error: "Only a paused live session can be resumed." };
              return;
            }
            const pausedDuration = quiz.pausedAt ? Math.max(0, now - quiz.pausedAt) : 0;
            const shouldResumeTimer = liveState.stage === "QUESTION_LIVE" && !liveState.responsesLocked && liveState.timerPausedRemainingMs !== null;
            liveState = {
              ...liveState,
              status: "LIVE",
              timerStatus: shouldResumeTimer ? "RUNNING" : liveState.timerStatus,
              questionDeadlineAt: shouldResumeTimer ? now + Math.max(1e3, liveState.timerPausedRemainingMs ?? 5e3) : liveState.questionDeadlineAt,
              timerPausedRemainingMs: shouldResumeTimer ? null : liveState.timerPausedRemainingMs,
              timerTotalPausedMs: liveState.timerTotalPausedMs + pausedDuration,
              updatedAt: now
            };
            await repo.saveLiveSession(liveState);
            await repo.saveQuiz({ ...quiz, status: "LIVE", pausedAt: null, updatedAt: now });
            liveHub.scheduleDeadlineLock(quiz.id, liveState);
            await logAudit({
              req,
              action: "EXAM_RESUMED",
              targetType: "QUIZ",
              targetId: quiz.id,
              summary: `Resumed live quiz "${quiz.title}"`
            });
            break;
          }
          case "TOGGLE_LEADERBOARD": {
            const nextDisplay = typeof req.body?.display === "boolean" ? req.body.display : !liveState.displayLeaderboard;
            liveState = toggleDisplayLeaderboardState(liveState, nextDisplay, {
              participantCanViewLeaderboard: typeof req.body?.participantCanViewLeaderboard === "boolean" ? req.body.participantCanViewLeaderboard : void 0,
              leaderboardVisibleLimit: typeof req.body?.leaderboardVisibleLimit === "number" ? req.body.leaderboardVisibleLimit : void 0,
              now
            });
            await repo.saveLiveSession(liveState);
            await logAudit({
              req,
              action: "LIVE_LEADERBOARD_TOGGLED",
              targetType: "QUIZ",
              targetId: quiz.id,
              summary: `${nextDisplay ? "Displayed" : "Hid"} live leaderboard in "${quiz.title}" (participant visibility: ${liveState.participantCanViewLeaderboard ? "enabled" : "restricted"})`
            });
            break;
          }
          case "END_LIVE_QUIZ": {
            liveHub.clearDeadlineTimer(quiz.id);
            liveState = {
              ...liveState,
              status: "ENDED",
              stage: "SESSION_ENDED",
              timerStatus: "LOCKED",
              responsesLocked: true,
              questionDeadlineAt: null,
              timerPausedRemainingMs: null,
              updatedAt: now
            };
            await repo.saveLiveSession(liveState);
            const sessions = await repo.listSessionsByQuiz(quiz.id);
            const sessionsToClose = sessions.filter((s) => s.status === "IN_PROGRESS").map((s) => ({
              ...s,
              status: "SUBMITTED",
              submittedAt: now,
              lastActiveAt: now
            }));
            if (sessionsToClose.length > 0) {
              await repo.saveSessionsBatch(sessionsToClose);
            }
            const baseBoard = await liveHub.recomputeAndPersistLeaderboard(quiz);
            const [totalRegistered, integrityEvents, freshSessions] = await Promise.all([
              typeof quiz.registeredCount === "number" ? Promise.resolve(quiz.registeredCount) : repo.countRegistrationsByQuiz(quiz.id),
              repo.listIntegrityEventsByQuiz(quiz.id),
              repo.listSessionsByQuiz(quiz.id)
            ]);
            const sessionByUser = new Map(freshSessions.map((s) => [s.userId, s]));
            const eventsBySession = /* @__PURE__ */ new Map();
            for (const ev of integrityEvents) {
              const arr = eventsBySession.get(ev.sessionId) ?? [];
              arr.push(ev);
              eventsBySession.set(ev.sessionId, arr);
            }
            const riskBySession = /* @__PURE__ */ new Map();
            const flaggedCount = freshSessions.filter((s) => {
              const summary = evaluateIntegritySummary({
                sessionId: s.id,
                quizId: quiz.id,
                quizTitle: quiz.title,
                participantId: s.participantId,
                participantName: s.participantName,
                college: s.college,
                events: eventsBySession.get(s.id) ?? [],
                policy: quiz.config.integrityPolicy
              });
              riskBySession.set(s.id, summary.riskLevel);
              return summary.flaggedForHumanReview;
            }).length;
            const totalQuestions = questionsWithKeys.length;
            const maxPossibleScore = Math.round(
              questionsWithKeys.reduce(
                (sum, q) => sum + (q.marks > 0 ? q.marks : quiz.config.scoring.defaultCorrectMarks),
                0
              ) * 100
            ) / 100;
            let clampedZeroScore = 0;
            if (quiz.config.scoring.minScoreLimit !== null && quiz.config.scoring.minScoreLimit !== void 0) {
              clampedZeroScore = Math.max(quiz.config.scoring.minScoreLimit, clampedZeroScore);
            }
            if (quiz.config.scoring.maxScoreLimit !== null && quiz.config.scoring.maxScoreLimit !== void 0) {
              clampedZeroScore = Math.min(quiz.config.scoring.maxScoreLimit, clampedZeroScore);
            }
            const rankedUserIds = new Set(baseBoard.map((e) => e.userId));
            const zeroAnswerSessions = freshSessions.filter((s) => !rankedUserIds.has(s.userId)).sort((a, b) => a.participantId.localeCompare(b.participantId));
            const completeLiveBoard = [
              ...baseBoard,
              ...zeroAnswerSessions.map((s, idx) => ({
                id: `${quiz.id}_${s.userId}`,
                quizId: quiz.id,
                userId: s.userId,
                participantId: s.participantId,
                participantName: s.participantName,
                college: s.college,
                batchYear: s.batchYear,
                totalScore: clampedZeroScore,
                maxPossibleScore,
                correctCount: 0,
                incorrectCount: 0,
                answeredCount: 0,
                totalResponseTimeMs: 0,
                lastSubmittedAt: s.submittedAt ?? now,
                integrityRiskLevel: riskBySession.get(s.id) ?? "NORMAL",
                updatedAt: now,
                rank: baseBoard.length + idx + 1
              }))
            ];
            if (zeroAnswerSessions.length > 0) {
              await repo.replaceLiveLeaderboardForQuiz(quiz.id, completeLiveBoard);
            }
            const reportLeaderboard = completeLiveBoard.map((entry) => ({
              rank: entry.rank,
              sessionId: sessionByUser.get(entry.userId)?.id ?? `live_${quiz.id}_${entry.userId}`,
              participantId: entry.participantId,
              participantName: entry.participantName,
              college: entry.college,
              batchYear: entry.batchYear,
              totalScore: entry.totalScore,
              maxPossibleScore: entry.maxPossibleScore,
              correctCount: entry.correctCount,
              incorrectCount: entry.incorrectCount,
              unansweredCount: Math.max(0, totalQuestions - entry.answeredCount),
              totalResponseTimeMs: entry.totalResponseTimeMs,
              submittedAt: entry.lastSubmittedAt,
              integrityRiskLevel: entry.integrityRiskLevel
            }));
            const scores = reportLeaderboard.map((e) => e.totalScore);
            const averageScore = scores.length > 0 ? Math.round(scores.reduce((sum, v) => sum + v, 0) / scores.length * 100) / 100 : 0;
            const report = {
              id: quiz.id,
              quizId: quiz.id,
              quizTitle: quiz.title,
              preparedBy: req.user.id,
              preparedByName: req.user.fullName,
              preparedAt: now,
              totalRegistered,
              totalStarted: Math.max(freshSessions.length, completeLiveBoard.length),
              totalSubmitted: Math.max(freshSessions.length, completeLiveBoard.length),
              averageScore,
              highestScore: scores.length > 0 ? Math.max(...scores) : 0,
              lowestScore: scores.length > 0 ? Math.min(...scores) : 0,
              flaggedSessionsCount: flaggedCount,
              leaderboard: reportLeaderboard,
              approvalStatus: "AWAITING_APPROVAL"
            };
            const completedQuiz = {
              ...quiz,
              status: "COMPLETED",
              endedAt: now,
              pausedAt: null,
              resultApprovalStatus: "AWAITING_APPROVAL",
              resultRejectionReason: void 0,
              updatedAt: now
            };
            await repo.saveQuizReportAndQuiz(report, completedQuiz);
            await logAudit({
              req,
              action: "EXAM_ENDED",
              targetType: "QUIZ",
              targetId: quiz.id,
              summary: `Ended live quiz "${quiz.title}", finalized ${completeLiveBoard.length} rankings, and submitted results for Administrator approval`
            });
            broadcastReason = "SESSION_ENDED";
            break;
          }
          default: {
            errorStatus = 400;
            errorBody = { error: `Unsupported live control action: ${action}` };
            return;
          }
        }
      });
      if (errorStatus && errorBody) {
        res.status(errorStatus).json(errorBody);
        return;
      }
      await liveHub.broadcastQuizUpdate(quizCheck.id, broadcastReason);
      const snapshot = await liveHub.buildHostSnapshot(quizCheck.id);
      res.json(snapshot);
    }
  );
  router.post(
    "/live/:quizId/join",
    requireAuth,
    requireRole("PARTICIPANT"),
    async (req, res) => {
      const quiz = await repo.getQuizById(req.params.quizId);
      if (!quiz) {
        res.status(404).json({ error: "Quiz event not found." });
        return;
      }
      if (!["PUBLISHED", "READY", "LIVE", "PAUSED", "COMPLETED"].includes(quiz.status)) {
        res.status(400).json({ error: "This quiz event is not open for participants." });
        return;
      }
      const reg = await repo.getRegistration(quiz.id, req.user.id);
      if (!reg || reg.status !== "REGISTERED") {
        res.status(403).json({
          error: "You must register for this event before joining the live quiz room."
        });
        return;
      }
      const snapshot = await liveHub.buildParticipantSnapshot(quiz.id, req.user.id);
      if (!snapshot) {
        res.status(404).json({ error: "Unable to initialize live participant session." });
        return;
      }
      const existingSession = await repo.getSessionById(snapshot.sessionId);
      if (existingSession) {
        await repo.saveSession({
          ...existingSession,
          lastActiveAt: Date.now(),
          deviceInfo: {
            viewportWidth: Number(req.body?.viewportWidth) || existingSession.deviceInfo.viewportWidth,
            viewportHeight: Number(req.body?.viewportHeight) || existingSession.deviceInfo.viewportHeight,
            isTabletSuspected: Boolean(req.body?.isTabletSuspected),
            fullscreenSupported: Boolean(req.body?.fullscreenSupported)
          }
        });
      }
      res.json(snapshot);
    }
  );
  router.post(
    "/live/:quizId/respond",
    requireAuth,
    requireRole("PARTICIPANT"),
    async (req, res) => {
      const quizId = req.params.quizId;
      const userId = req.user.id;
      const { questionId, selectedOptionIndex, idempotencyKey } = req.body ?? {};
      if (typeof questionId !== "string" || !questionId.trim()) {
        res.status(400).json({ error: "questionId is required." });
        return;
      }
      const optIdx = Number(selectedOptionIndex);
      if (!Number.isInteger(optIdx) || optIdx < 0) {
        res.status(400).json({ error: "Select a valid answer option." });
        return;
      }
      let errorStatus = null;
      let errorMsg = null;
      let savedResponse = null;
      let shouldBroadcast = false;
      let broadcastReason = "RESPONSE_SUBMITTED";
      await liveHub.withQuizLock(quizId, async () => {
        const [quiz, reg] = await Promise.all([
          repo.getQuizById(quizId),
          repo.getRegistration(quizId, userId)
        ]);
        if (!quiz) {
          errorStatus = 404;
          errorMsg = "Quiz event not found.";
          return;
        }
        if (!reg || reg.status !== "REGISTERED") {
          errorStatus = 403;
          errorMsg = "You are not registered for this quiz.";
          return;
        }
        const liveState = await liveHub.getOrInitLiveState(quiz);
        const now = Date.now();
        const windowCheck = validateLiveSubmissionWindow({
          liveState,
          questionId,
          now
        });
        if (!windowCheck.allowed) {
          if (windowCheck.shouldLockExpired) {
            await repo.saveLiveSession({
              ...liveState,
              stage: "RESPONSES_LOCKED",
              timerStatus: "EXPIRED",
              responsesLocked: true,
              updatedAt: now
            });
            liveHub.clearDeadlineTimer(quiz.id);
            shouldBroadcast = true;
            broadcastReason = "TIMER_EXPIRED_LOCKED";
          }
          errorStatus = 409;
          errorMsg = windowCheck.reason ?? "Answer submission is currently closed.";
          return;
        }
        const existingResp = await repo.getLiveResponse(quiz.id, questionId, userId);
        if (existingResp) {
          if (typeof idempotencyKey === "string" && existingResp.idempotencyKey && existingResp.idempotencyKey === idempotencyKey) {
            savedResponse = existingResp;
            return;
          }
          errorStatus = 409;
          errorMsg = "Your answer for this question has already been submitted and locked.";
          return;
        }
        const [question, answerKey] = await Promise.all([
          repo.getQuestionById(questionId),
          repo.getAnswerKeyByQuestionId(questionId)
        ]);
        if (!question || question.quizId !== quiz.id || !answerKey) {
          errorStatus = 404;
          errorMsg = "Active question could not be found.";
          return;
        }
        if (optIdx >= question.options.length) {
          errorStatus = 400;
          errorMsg = "Selected option index is out of range.";
          return;
        }
        const releasedAt = liveState.questionReleasedAt ?? now;
        const effectiveTimeLimit = liveState.questionTimeLimitSeconds > 0 ? liveState.questionTimeLimitSeconds : question.timerSeconds;
        const responseTimeMs = computeEffectiveResponseTimeMs({
          releasedAt,
          submittedAt: now,
          timerTotalPausedMs: liveState.timerTotalPausedMs,
          timeLimitSeconds: effectiveTimeLimit
        });
        const graded = gradeLiveResponse({
          selectedOptionIndex: optIdx,
          correctOptionIndex: answerKey.correctOptionIndex,
          questionMarks: question.marks,
          timeLimitSeconds: effectiveTimeLimit,
          responseTimeMs,
          scoring: quiz.config.scoring
        });
        const session = await repo.getSessionByQuizAndUser(quiz.id, userId);
        const sessionId = session?.id ?? `live_${quiz.id}_${userId}`;
        const liveRecord = {
          id: `${quiz.id}_${questionId}_${userId}`,
          quizId: quiz.id,
          questionId,
          sessionId,
          userId,
          participantId: reg.participantId,
          participantName: reg.fullName,
          college: reg.college,
          batchYear: reg.batchYear,
          selectedOptionIndex: optIdx,
          releasedAt,
          submittedAt: now,
          responseTimeMs,
          isCorrect: graded.isCorrect,
          awardedMarks: graded.awardedMarks,
          maxMarks: graded.maxMarks,
          idempotencyKey: typeof idempotencyKey === "string" ? idempotencyKey : void 0
        };
        const legacyRecord = {
          id: `${sessionId}_${questionId}`,
          quizId: quiz.id,
          sessionId,
          userId,
          participantId: reg.participantId,
          questionId,
          selectedOriginalOptionIndex: optIdx,
          deliveredAt: releasedAt,
          answeredAt: now,
          responseTimeMs,
          isCorrect: graded.isCorrect,
          awardedMarks: graded.awardedMarks,
          idempotencyKey: liveRecord.idempotencyKey,
          updatedAt: now
        };
        const leaderboardEntries = await liveHub.computeLiveLeaderboard(quiz, liveRecord);
        await repo.saveLiveSubmissionBatch({
          liveRecord,
          legacyRecord,
          leaderboardEntries,
          liveSessionState: {
            ...liveState,
            leaderboardVersion: liveState.leaderboardVersion + 1,
            submittedCount: (liveState.submittedCount ?? 0) + 1,
            updatedAt: now
          }
        });
        savedResponse = liveRecord;
        shouldBroadcast = true;
      });
      if (shouldBroadcast) {
        await liveHub.broadcastQuizUpdate(quizId, broadcastReason);
      }
      if (errorStatus && errorMsg) {
        res.status(errorStatus).json({ error: errorMsg });
        return;
      }
      res.status(201).json({
        saved: true,
        questionId,
        selectedOptionIndex: savedResponse.selectedOptionIndex,
        submittedAt: savedResponse.submittedAt,
        responseTimeMs: savedResponse.responseTimeMs
      });
    }
  );
}

// ../server/routes/api.ts
function genId2(prefix) {
  return `${prefix}_${import_crypto3.default.randomBytes(6).toString("hex")}`;
}
function genParticipantCode() {
  const num = import_crypto3.default.randomInt(1e5, 999999);
  return `IMAMSN-2026-${num}`;
}
function shuffleArray(items) {
  const copy = [...items];
  for (let i = copy.length - 1; i > 0; i -= 1) {
    const j = import_crypto3.default.randomInt(0, i + 1);
    const tmp = copy[i];
    copy[i] = copy[j];
    copy[j] = tmp;
  }
  return copy;
}
function createDefaultExamConfig(durationMinutes) {
  const totalSec = Math.max(60, Math.round(durationMinutes * 60));
  return {
    mode: "SYNCHRONIZED",
    totalDurationSeconds: totalSec,
    defaultQuestionTimerSeconds: 45,
    randomizeQuestions: false,
    randomizeOptions: false,
    allowRevisiting: true,
    autoSubmitOnDeadline: true,
    answerDisclosurePolicy: "AFTER_RESULT_APPROVAL",
    showScoreAfterApproval: true,
    showLiveLeaderboard: false,
    leaderboardEnabled: true,
    tieBreakers: ["TOTAL_RESPONSE_TIME_ASC", "CORRECT_COUNT_DESC", "EARLIER_SUBMISSION_ASC"],
    scoring: {
      defaultCorrectMarks: 4,
      defaultIncorrectMarks: 0,
      negativeMarkingEnabled: false,
      negativeMarkValue: 1,
      timeBonusEnabled: false,
      timeBonusFormula: "LINEAR_DECAY",
      minScoreLimit: 0,
      maxScoreLimit: null
    },
    integrityPolicy: { ...DEFAULT_INTEGRITY_POLICY },
    synchronizedCurrentQuestionIndex: 0,
    synchronizedQuestionStartedAt: null
  };
}
var VALID_INTEGRITY_TYPES = /* @__PURE__ */ new Set([
  "FULLSCREEN_EXIT",
  "FOCUS_LOST",
  "FOCUS_RESTORED",
  "TAB_HIDDEN",
  "TAB_VISIBLE",
  "PICTURE_IN_PICTURE_CHANGE",
  "PAGE_INTERRUPTION",
  "COPY_ATTEMPT",
  "PASTE_ATTEMPT",
  "CONTEXT_MENU_ATTEMPT"
]);
function createApiRouter(repo, liveHub, runtimeInfo) {
  const router = (0, import_express.Router)();
  const { optionalAuth, requireAuth, requireRole } = createAuthMiddleware(repo);
  if (liveHub) {
    mountLiveQuizRoutes(router, repo, liveHub);
  }
  const activeDatabaseId = runtimeInfo?.databaseId ?? repo.databaseId;
  const activeFirestoreNotice = runtimeInfo?.firestoreNotice ?? null;
  const logAudit = async (params) => {
    const actor = params.actorOverride ?? {
      id: params.req.user?.id ?? "system",
      name: params.req.user?.fullName ?? "System",
      role: params.req.user?.role ?? "ADMIN"
    };
    await repo.appendAuditLog({
      id: genId2("audit"),
      actorId: actor.id,
      actorName: actor.name,
      actorRole: actor.role,
      action: params.action,
      targetType: params.targetType,
      targetId: params.targetId,
      summary: params.summary,
      metadata: params.metadata,
      timestamp: Date.now()
    });
  };
  const assertQuizMasterOrAdminAccess = async (req, res, quizId) => {
    const quiz = await repo.getQuizById(quizId);
    if (!quiz) {
      res.status(404).json({ error: "Quiz event not found." });
      return null;
    }
    if (req.user?.role === "ADMIN") {
      return quiz;
    }
    if (req.user?.role === "QUIZ_MASTER" && quiz.assignedQuizMasterIds.includes(req.user.id)) {
      return quiz;
    }
    res.status(403).json({
      error: "You are not assigned as a Quiz Master for this examination."
    });
    return null;
  };
  const combineQuestionsWithKeys = async (quizId) => {
    const [questions, keys] = await Promise.all([
      repo.listQuestionsByQuiz(quizId),
      repo.listAnswerKeysByQuiz(quizId)
    ]);
    const keyMap = new Map(keys.map((k) => [k.questionId, k]));
    return questions.map((q) => {
      const k = keyMap.get(q.id);
      return {
        ...q,
        correctOptionIndex: k?.correctOptionIndex ?? 0,
        explanation: k?.explanation ?? ""
      };
    });
  };
  const buildIntegritySummariesForQuiz = async (quiz) => {
    const [sessions, events] = await Promise.all([
      repo.listSessionsByQuiz(quiz.id),
      repo.listIntegrityEventsByQuiz(quiz.id)
    ]);
    const bySession = /* @__PURE__ */ new Map();
    for (const ev of events) {
      const arr = bySession.get(ev.sessionId) ?? [];
      arr.push(ev);
      bySession.set(ev.sessionId, arr);
    }
    return sessions.map(
      (session) => evaluateIntegritySummary({
        sessionId: session.id,
        quizId: quiz.id,
        quizTitle: quiz.title,
        participantId: session.participantId,
        participantName: session.participantName,
        college: session.college,
        events: bySession.get(session.id) ?? [],
        policy: quiz.config.integrityPolicy
      })
    );
  };
  router.get("/status", async (_req, res) => {
    try {
      const counts = await repo.getPlatformStatusCounts();
      const payload = {
        firebaseClientConfigured: Boolean(
          process.env.VITE_FIREBASE_API_KEY?.trim() && process.env.VITE_FIREBASE_PROJECT_ID?.trim()
        ),
        firebaseServerConfigured: isFirebaseServerConfigured(),
        persistenceMode: repo.mode,
        databaseId: activeDatabaseId,
        firestoreNotice: activeFirestoreNotice,
        adminInitialized: counts.hasAdmin,
        adminEnvPasscodeConfigured: Boolean(process.env.ADMIN_BOOTSTRAP_PASSCODE?.trim()),
        publicStats: {
          publishedQuizzes: counts.publishedQuizzes,
          liveQuizzes: counts.liveQuizzes,
          completedQuizzes: counts.completedQuizzes,
          registeredParticipants: counts.registeredParticipants
        }
      };
      res.json(payload);
    } catch (err) {
      const rawMsg = err instanceof Error ? err.message : "Database connection error";
      console.error("Error in GET /api/status:", rawMsg);
      res.status(503).json({
        firebaseClientConfigured: Boolean(
          process.env.VITE_FIREBASE_API_KEY?.trim() && process.env.VITE_FIREBASE_PROJECT_ID?.trim()
        ),
        firebaseServerConfigured: isFirebaseServerConfigured(),
        persistenceMode: repo.mode,
        databaseId: activeDatabaseId,
        firestoreNotice: activeFirestoreNotice ?? rawMsg,
        adminInitialized: false,
        adminEnvPasscodeConfigured: Boolean(process.env.ADMIN_BOOTSTRAP_PASSCODE?.trim()),
        publicStats: {
          publishedQuizzes: 0,
          liveQuizzes: 0,
          completedQuizzes: 0,
          registeredParticipants: 0
        },
        error: rawMsg
      });
    }
  });
  router.post("/auth/admin/bootstrap", async (req, res) => {
    const statusCounts = await repo.getPlatformStatusCounts();
    if (statusCounts.hasAdmin) {
      res.status(409).json({
        error: "An institutional Administrator account is already configured. Please sign in."
      });
      return;
    }
    const { fullName, email, password, bootstrapPasscode, designation } = req.body ?? {};
    const envPasscode = (process.env.ADMIN_BOOTSTRAP_PASSCODE ?? "").trim();
    if (envPasscode) {
      const provided = typeof bootstrapPasscode === "string" ? bootstrapPasscode.trim() : "";
      const a = Buffer.from(provided);
      const b = Buffer.from(envPasscode);
      if (a.length !== b.length || !import_crypto3.default.timingSafeEqual(a, b)) {
        res.status(403).json({ error: "Invalid server-configured Administrator bootstrap passcode." });
        return;
      }
    }
    if (typeof fullName !== "string" || fullName.trim().length < 2) {
      res.status(400).json({ error: "Enter the Administrator full name (minimum 2 characters)." });
      return;
    }
    if (typeof email !== "string" || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) {
      res.status(400).json({ error: "Enter a valid institutional email address." });
      return;
    }
    if (typeof password !== "string" || password.length < 8) {
      res.status(400).json({ error: "Password must be at least 8 characters long." });
      return;
    }
    const existingEmail = await repo.getUserByEmail(email);
    if (existingEmail) {
      res.status(409).json({ error: "An account with this email already exists." });
      return;
    }
    const { hash, salt } = hashPassword(password);
    const now = Date.now();
    const adminUser = {
      id: genId2("usr"),
      email: email.trim().toLowerCase(),
      fullName: fullName.trim(),
      role: "ADMIN",
      passwordHash: hash,
      passwordSalt: salt,
      organization: "IMA MSN National Council 2026",
      designation: typeof designation === "string" && designation.trim() ? designation.trim() : "National Council Administrator",
      createdAt: now,
      updatedAt: now,
      isActive: true
    };
    await repo.saveUser(adminUser);
    await logAudit({
      req,
      actorOverride: { id: adminUser.id, name: adminUser.fullName, role: "ADMIN" },
      action: "ADMIN_INITIALIZED",
      targetType: "SYSTEM",
      targetId: adminUser.id,
      summary: `Initial institutional Administrator account claimed by ${adminUser.fullName} (${adminUser.email})`
    });
    const token = signSessionToken(adminUser);
    res.status(201).json({
      token,
      user: toPublicUser(adminUser),
      participantProfile: null
    });
  });
  router.post("/auth/login", async (req, res) => {
    try {
      const { email, password, expectedRole } = req.body ?? {};
      if (typeof email !== "string" || typeof password !== "string" || !email.trim() || !password) {
        res.status(400).json({ error: "Email and password are required." });
        return;
      }
      const user = await repo.getUserByEmail(email);
      if (!user) {
        res.status(401).json({ error: "Invalid email or password." });
        return;
      }
      const valid = verifyPassword(password, user.passwordSalt, user.passwordHash);
      if (!valid) {
        res.status(401).json({ error: "Invalid email or password." });
        return;
      }
      if (user.isBanned) {
        res.status(403).json({
          error: user.banReason ? `Your account has been banned from accessing this portal. Reason: ${user.banReason}` : "Your account has been banned from accessing this portal by an Administrator."
        });
        return;
      }
      if (!user.isActive) {
        res.status(403).json({
          error: "Your account has been deactivated by an Administrator."
        });
        return;
      }
      if (expectedRole && user.role !== expectedRole) {
        res.status(403).json({
          error: `This account has role ${user.role.replace("_", " ")} and cannot sign into the ${String(expectedRole).replace("_", " ")} portal.`
        });
        return;
      }
      const now = Date.now();
      const updatedUser = {
        ...user,
        lastLoginAt: now,
        updatedAt: Math.max(user.updatedAt, now)
      };
      await repo.saveUser(updatedUser);
      const participantProfile = updatedUser.role === "PARTICIPANT" ? await repo.getParticipantById(updatedUser.id) : null;
      const token = signSessionToken(updatedUser);
      res.json({
        token,
        user: toPublicUser(updatedUser),
        participantProfile
      });
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : "Unable to complete sign-in."
      });
    }
  });
  router.post("/auth/firebase", async (req, res) => {
    try {
      const { idToken, registrationProfile } = req.body ?? {};
      if (typeof idToken !== "string" || !idToken.trim()) {
        res.status(400).json({ error: "Firebase ID token is required." });
        return;
      }
      const decoded = await verifyFirebaseIdToken(idToken.trim());
      const uid = decoded.uid;
      const rawEmail = typeof decoded.email === "string" ? decoded.email.trim().toLowerCase() : "";
      const emailVerified = Boolean(decoded.email_verified);
      const signInProvider = typeof decoded.firebase?.sign_in_provider === "string" ? decoded.firebase.sign_in_provider : "firebase";
      if (!uid || !rawEmail) {
        res.status(400).json({
          error: "Your Firebase Authentication account must include a valid email address."
        });
        return;
      }
      const now = Date.now();
      let user = await repo.getUserByUid(uid);
      if (!user) {
        const byEmail = await repo.getUserByEmail(rawEmail);
        if (byEmail) {
          if (!emailVerified && byEmail.uid && byEmail.uid !== uid) {
            res.status(403).json({
              error: "This email is already associated with another sign-in method. Please sign in with your verified email or link accounts."
            });
            return;
          }
          if (!emailVerified && signInProvider === "password") {
            res.status(409).json({
              error: "An account with this email already exists. Please sign in with your existing method or Continue with Google."
            });
            return;
          }
          user = byEmail;
        }
      }
      const regInput = registrationProfile && typeof registrationProfile === "object" ? registrationProfile : {};
      const submittedName = typeof regInput.fullName === "string" && regInput.fullName.trim().length >= 2 ? regInput.fullName.trim() : "";
      const tokenDisplayName = typeof decoded.name === "string" && decoded.name.trim().length >= 2 ? decoded.name.trim() : "";
      const fallbackName = rawEmail.split("@")[0] || "Participant";
      if (user) {
        if (user.isBanned || user.accountStatus === "BANNED") {
          res.status(403).json({
            error: user.banReason ? `Your account has been banned from accessing this portal. Reason: ${user.banReason}` : "Your account has been banned from accessing this portal by an Administrator."
          });
          return;
        }
        if (!user.isActive || user.accountStatus === "INACTIVE") {
          res.status(403).json({
            error: "Your account has been deactivated by an Administrator."
          });
          return;
        }
        const providers = Array.from(
          /* @__PURE__ */ new Set([...user.authProviders ?? [], signInProvider])
        );
        user = {
          ...user,
          uid,
          fullName: user.fullName || submittedName || tokenDisplayName || fallbackName,
          authProviders: providers,
          lastLoginAt: now,
          updatedAt: now
        };
        await repo.saveUser(user);
      } else {
        const participantId = genParticipantCode();
        const resolvedName = submittedName || tokenDisplayName || fallbackName;
        const college = typeof regInput.college === "string" ? regInput.college.trim() : "";
        const batchYear = typeof regInput.batchYear === "string" ? regInput.batchYear.trim() : "";
        const mobileNumber = typeof regInput.mobileNumber === "string" ? regInput.mobileNumber.trim() : "";
        const state = typeof regInput.state === "string" ? regInput.state.trim() : "";
        const studentId = typeof regInput.studentId === "string" && regInput.studentId.trim() ? regInput.studentId.trim() : void 0;
        const placeholderCred = hashPassword(import_crypto3.default.randomBytes(24).toString("hex"));
        user = {
          id: uid,
          uid,
          email: rawEmail,
          fullName: resolvedName,
          name: resolvedName,
          role: "PARTICIPANT",
          passwordHash: placeholderCred.hash,
          passwordSalt: placeholderCred.salt,
          organization: college || "IMA Medical Students Network",
          college: college || void 0,
          batchYear: batchYear || void 0,
          mobile: mobileNumber || void 0,
          participantId,
          accountStatus: "ACTIVE",
          authProviders: [signInProvider],
          createdAt: now,
          updatedAt: now,
          lastLoginAt: now,
          isActive: true,
          isBanned: false,
          bannedAt: null,
          bannedBy: null
        };
        const profile = {
          id: user.id,
          uid,
          participantId,
          fullName: resolvedName,
          email: rawEmail,
          mobileNumber,
          college,
          batchYear,
          state,
          studentId,
          phoneVerified: false,
          createdAt: now,
          updatedAt: now
        };
        await repo.saveUserAndParticipant(user, profile);
      }
      let participantProfile = null;
      if (user.role === "PARTICIPANT") {
        participantProfile = await repo.getParticipantById(user.id);
        if (!participantProfile) {
          const participantId = user.participantId || genParticipantCode();
          participantProfile = {
            id: user.id,
            uid,
            participantId,
            fullName: user.fullName,
            email: user.email,
            mobileNumber: user.mobile ?? "",
            college: user.college ?? user.organization ?? "",
            batchYear: user.batchYear ?? "",
            state: "",
            phoneVerified: false,
            createdAt: now,
            updatedAt: now
          };
          if (!user.participantId) {
            user = { ...user, participantId };
            await repo.saveUserAndParticipant(user, participantProfile);
          } else {
            await repo.saveParticipant(participantProfile);
          }
        }
      }
      const needsProfileCompletion = user.role === "PARTICIPANT" && (!participantProfile?.college || !participantProfile?.mobileNumber || !participantProfile?.batchYear || !participantProfile?.state);
      const token = signSessionToken(user);
      res.json({
        token,
        user: toPublicUser(user),
        participantProfile,
        needsProfileCompletion
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Unable to verify Firebase credentials.";
      const statusCode = msg.toLowerCase().includes("token") || msg.toLowerCase().includes("argument") ? 401 : 500;
      res.status(statusCode).json({ error: msg });
    }
  });
  router.post("/auth/participant/register", async (req, res) => {
    const { fullName, email, password, mobileNumber, college, batchYear, state, studentId } = req.body ?? {};
    if (typeof fullName !== "string" || fullName.trim().length < 2) {
      res.status(400).json({ error: "Full name is required (minimum 2 characters)." });
      return;
    }
    if (typeof email !== "string" || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) {
      res.status(400).json({ error: "Enter a valid email address." });
      return;
    }
    if (typeof password !== "string" || password.length < 8) {
      res.status(400).json({ error: "Password must be at least 8 characters." });
      return;
    }
    if (typeof mobileNumber !== "string" || !/^[0-9+\-\s]{10,15}$/.test(mobileNumber.trim())) {
      res.status(400).json({ error: "Enter a valid 10-digit mobile number." });
      return;
    }
    if (typeof college !== "string" || college.trim().length < 2) {
      res.status(400).json({ error: "Medical college name is required." });
      return;
    }
    if (typeof batchYear !== "string" || !batchYear.trim()) {
      res.status(400).json({ error: "Batch year is required." });
      return;
    }
    if (typeof state !== "string" || !state.trim()) {
      res.status(400).json({ error: "State / UT is required." });
      return;
    }
    const existing = await repo.getUserByEmail(email);
    if (existing) {
      res.status(409).json({ error: "An account with this email is already registered. Please sign in." });
      return;
    }
    const now = Date.now();
    const userId = genId2("part");
    const participantId = genParticipantCode();
    const { hash, salt } = hashPassword(password);
    const user = {
      id: userId,
      email: email.trim().toLowerCase(),
      fullName: fullName.trim(),
      name: fullName.trim(),
      role: "PARTICIPANT",
      passwordHash: hash,
      passwordSalt: salt,
      organization: college.trim(),
      college: college.trim(),
      batchYear: batchYear.trim(),
      mobile: mobileNumber.trim(),
      participantId,
      accountStatus: "ACTIVE",
      authProviders: ["password"],
      createdAt: now,
      updatedAt: now,
      lastLoginAt: now,
      isActive: true,
      isBanned: false,
      bannedAt: null,
      bannedBy: null
    };
    const profile = {
      id: userId,
      participantId,
      fullName: fullName.trim(),
      email: email.trim().toLowerCase(),
      mobileNumber: mobileNumber.trim(),
      college: college.trim(),
      batchYear: batchYear.trim(),
      state: state.trim(),
      studentId: typeof studentId === "string" && studentId.trim() ? studentId.trim() : void 0,
      phoneVerified: false,
      createdAt: now,
      updatedAt: now
    };
    await repo.saveUserAndParticipant(user, profile);
    const token = signSessionToken(user);
    res.status(201).json({
      token,
      user: toPublicUser(user),
      participantProfile: profile
    });
  });
  router.get("/auth/me", requireAuth, async (req, res) => {
    const participantProfile = req.user?.role === "PARTICIPANT" ? await repo.getParticipantById(req.user.id) : null;
    res.json({ user: req.user, participantProfile });
  });
  router.put(
    "/participant/profile",
    requireAuth,
    requireRole("PARTICIPANT"),
    async (req, res) => {
      const { fullName, mobileNumber, college, batchYear, state, studentId } = req.body ?? {};
      if (typeof fullName !== "string" || fullName.trim().length < 2) {
        res.status(400).json({ error: "Full name is required (minimum 2 characters)." });
        return;
      }
      if (typeof mobileNumber !== "string" || !/^[0-9+\-\s]{10,15}$/.test(mobileNumber.trim())) {
        res.status(400).json({ error: "Enter a valid 10-digit mobile number." });
        return;
      }
      if (typeof college !== "string" || college.trim().length < 2) {
        res.status(400).json({ error: "Medical college name is required." });
        return;
      }
      if (typeof batchYear !== "string" || !batchYear.trim()) {
        res.status(400).json({ error: "Batch year is required." });
        return;
      }
      if (typeof state !== "string" || !state.trim()) {
        res.status(400).json({ error: "State / UT is required." });
        return;
      }
      const existingUser = await repo.getUserById(req.user.id);
      if (!existingUser) {
        res.status(404).json({ error: "User account not found." });
        return;
      }
      const existingProfile = await repo.getParticipantById(existingUser.id);
      const participantId = existingProfile?.participantId || existingUser.participantId || genParticipantCode();
      const now = Date.now();
      const updatedUser = {
        ...existingUser,
        fullName: fullName.trim(),
        name: fullName.trim(),
        organization: college.trim(),
        college: college.trim(),
        batchYear: batchYear.trim(),
        mobile: mobileNumber.trim(),
        participantId,
        updatedAt: now
      };
      const updatedProfile = {
        id: existingUser.id,
        uid: existingUser.uid,
        participantId,
        fullName: fullName.trim(),
        email: existingUser.email,
        mobileNumber: mobileNumber.trim(),
        college: college.trim(),
        batchYear: batchYear.trim(),
        state: state.trim(),
        studentId: typeof studentId === "string" && studentId.trim() ? studentId.trim() : void 0,
        phoneVerified: existingProfile?.phoneVerified ?? false,
        createdAt: existingProfile?.createdAt ?? existingUser.createdAt,
        updatedAt: now
      };
      await repo.saveUserAndParticipant(updatedUser, updatedProfile);
      res.json({
        user: toPublicUser(updatedUser),
        participantProfile: updatedProfile
      });
    }
  );
  router.get("/admin/overview", requireAuth, requireRole("ADMIN"), async (_req, res) => {
    const stats = await repo.getAdminOverviewCounts();
    res.json(stats);
  });
  router.get("/admin/quiz-masters", requireAuth, requireRole("ADMIN"), async (_req, res) => {
    try {
      const qms = await repo.listUsers("QUIZ_MASTER");
      res.json(qms.map(toPublicUser));
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : "Failed to list Quiz Masters." });
    }
  });
  router.get("/admin/users", requireAuth, requireRole("ADMIN"), async (req, res) => {
    try {
      const rawRole = typeof req.query.role === "string" ? req.query.role.trim() : "";
      const roleFilter = rawRole === "ADMIN" || rawRole === "QUIZ_MASTER" || rawRole === "PARTICIPANT" ? rawRole : void 0;
      const rawStatus = typeof req.query.status === "string" ? req.query.status.trim() : "";
      const statusFilter = rawStatus === "ACTIVE" || rawStatus === "BANNED" ? rawStatus : void 0;
      const rawLimit = Number(req.query.limit);
      const limit = Number.isFinite(rawLimit) && rawLimit > 0 ? Math.min(100, Math.floor(rawLimit)) : 25;
      const cursor = typeof req.query.cursor === "string" && req.query.cursor.trim() ? req.query.cursor.trim() : null;
      const [page, counts] = await Promise.all([
        repo.listUsersPage({
          role: roleFilter,
          status: statusFilter,
          limit,
          cursor
        }),
        repo.getUserDirectoryCounts()
      ]);
      const entries = await Promise.all(
        page.items.map(async (u) => {
          const [profile, registrationCount, sessionCount] = await Promise.all([
            u.role === "PARTICIPANT" ? repo.getParticipantById(u.id) : Promise.resolve(null),
            repo.countRegistrationsByUser(u.id),
            repo.countSessionsByUser(u.id)
          ]);
          return {
            ...toPublicUser(u),
            isSuperAdmin: Boolean(u.isSuperAdmin || isSuperAdminEmail(u.email)),
            participantProfile: profile,
            registrationCount,
            sessionCount
          };
        })
      );
      const responseBody = {
        items: entries,
        nextCursor: page.nextCursor,
        hasMore: page.hasMore,
        counts
      };
      res.json(responseBody);
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : "Failed to load user directory." });
    }
  });
  router.post("/admin/users", requireAuth, requireRole("ADMIN"), async (req, res) => {
    try {
      const {
        fullName,
        email,
        password,
        role,
        organization,
        designation,
        mobileNumber,
        college,
        batchYear,
        state,
        studentId
      } = req.body ?? {};
      const validRoles = ["ADMIN", "QUIZ_MASTER", "PARTICIPANT"];
      if (typeof role !== "string" || !validRoles.includes(role)) {
        res.status(400).json({ error: "Select a valid role (ADMIN, QUIZ_MASTER, or PARTICIPANT)." });
        return;
      }
      if (typeof fullName !== "string" || fullName.trim().length < 2) {
        res.status(400).json({ error: "Full name is required (minimum 2 characters)." });
        return;
      }
      if (typeof email !== "string" || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) {
        res.status(400).json({ error: "Enter a valid email address." });
        return;
      }
      if (typeof password !== "string" || password.length < 6) {
        res.status(400).json({ error: "Password must be at least 6 characters." });
        return;
      }
      const normEmail = email.trim().toLowerCase();
      const existing = await repo.getUserByEmail(normEmail);
      if (existing) {
        res.status(409).json({ error: "A user with this email already exists." });
        return;
      }
      const now = Date.now();
      const { hash, salt } = hashPassword(password);
      const typedRole = role;
      const prefix = typedRole === "ADMIN" ? "usr" : typedRole === "QUIZ_MASTER" ? "qm" : "part";
      const userId = genId2(prefix);
      const participantCode = typedRole === "PARTICIPANT" ? genParticipantCode() : void 0;
      const user = {
        id: userId,
        email: normEmail,
        fullName: fullName.trim(),
        role: typedRole,
        passwordHash: hash,
        passwordSalt: salt,
        organization: typeof organization === "string" && organization.trim() ? organization.trim() : typeof college === "string" && college.trim() ? college.trim() : "",
        designation: typeof designation === "string" && designation.trim() ? designation.trim() : typedRole === "ADMIN" ? "Administrator" : typedRole === "QUIZ_MASTER" ? "Quiz Master" : void 0,
        participantId: participantCode,
        createdAt: now,
        updatedAt: now,
        isActive: true,
        isBanned: false,
        bannedAt: null,
        bannedBy: null,
        isSuperAdmin: isSuperAdminEmail(normEmail)
      };
      let profile = null;
      if (typedRole === "PARTICIPANT" && participantCode) {
        profile = {
          id: userId,
          participantId: participantCode,
          fullName: user.fullName,
          email: normEmail,
          mobileNumber: typeof mobileNumber === "string" && mobileNumber.trim() ? mobileNumber.trim() : "0000000000",
          college: typeof college === "string" && college.trim() ? college.trim() : user.organization || "IMA Medical Students Network",
          batchYear: typeof batchYear === "string" && batchYear.trim() ? batchYear.trim() : "2024",
          state: typeof state === "string" && state.trim() ? state.trim() : "Not Specified",
          studentId: typeof studentId === "string" && studentId.trim() ? studentId.trim() : void 0,
          phoneVerified: false,
          createdAt: now,
          updatedAt: now
        };
        await repo.saveUserAndParticipant(user, profile);
      } else {
        await repo.saveUser(user);
      }
      await logAudit({
        req,
        action: "USER_CREATED",
        targetType: "USER",
        targetId: user.id,
        summary: `Created ${typedRole} account for ${user.fullName} (${user.email})`
      });
      const entry = {
        ...toPublicUser(user),
        participantProfile: profile,
        registrationCount: 0,
        sessionCount: 0
      };
      res.status(201).json(entry);
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : "Failed to create user." });
    }
  });
  router.put("/admin/users/:userId", requireAuth, requireRole("ADMIN"), async (req, res) => {
    try {
      const target = await repo.getUserById(req.params.userId);
      if (!target) {
        res.status(404).json({ error: "User not found." });
        return;
      }
      const targetIsSuperAdmin = Boolean(target.isSuperAdmin || isSuperAdminEmail(target.email));
      const {
        fullName,
        email,
        role,
        password,
        organization,
        designation,
        isActive,
        mobileNumber,
        college,
        batchYear,
        state,
        studentId
      } = req.body ?? {};
      const validRoles = ["ADMIN", "QUIZ_MASTER", "PARTICIPANT"];
      const nextRole = typeof role === "string" && validRoles.includes(role) ? role : target.role;
      if (targetIsSuperAdmin && nextRole !== "ADMIN") {
        res.status(403).json({ error: "Super Administrator role cannot be changed." });
        return;
      }
      if (targetIsSuperAdmin && isActive === false) {
        res.status(403).json({ error: "Super Administrator account cannot be deactivated." });
        return;
      }
      let nextEmail = target.email;
      if (typeof email === "string" && email.trim()) {
        const candidate = email.trim().toLowerCase();
        if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(candidate)) {
          res.status(400).json({ error: "Enter a valid email address." });
          return;
        }
        if (targetIsSuperAdmin && candidate !== target.email.toLowerCase()) {
          res.status(403).json({ error: "Super Administrator email cannot be reassigned." });
          return;
        }
        if (candidate !== target.email.toLowerCase()) {
          const conflict = await repo.getUserByEmail(candidate);
          if (conflict && conflict.id !== target.id) {
            res.status(409).json({ error: "Another user already uses this email address." });
            return;
          }
          nextEmail = candidate;
        }
      }
      let passwordHash = target.passwordHash;
      let passwordSalt = target.passwordSalt;
      if (typeof password === "string" && password.length > 0) {
        if (password.length < 6) {
          res.status(400).json({ error: "New password must be at least 6 characters." });
          return;
        }
        const hashed = hashPassword(password);
        passwordHash = hashed.hash;
        passwordSalt = hashed.salt;
      }
      const now = Date.now();
      const nextParticipantId = nextRole === "PARTICIPANT" ? target.participantId || genParticipantCode() : target.participantId;
      const updatedUser = {
        ...target,
        fullName: typeof fullName === "string" && fullName.trim().length >= 2 ? fullName.trim() : target.fullName,
        email: nextEmail,
        role: nextRole,
        passwordHash,
        passwordSalt,
        organization: typeof organization === "string" ? organization.trim() : target.organization,
        designation: typeof designation === "string" ? designation.trim() : target.designation,
        participantId: nextParticipantId,
        isActive: typeof isActive === "boolean" ? isActive : target.isActive,
        updatedAt: now
      };
      let profile = await repo.getParticipantById(target.id);
      if (nextRole === "PARTICIPANT") {
        profile = {
          id: target.id,
          participantId: nextParticipantId || genParticipantCode(),
          fullName: updatedUser.fullName,
          email: updatedUser.email,
          mobileNumber: typeof mobileNumber === "string" && mobileNumber.trim() ? mobileNumber.trim() : profile?.mobileNumber || "0000000000",
          college: typeof college === "string" && college.trim() ? college.trim() : profile?.college || updatedUser.organization || "IMA Medical Students Network",
          batchYear: typeof batchYear === "string" && batchYear.trim() ? batchYear.trim() : profile?.batchYear || "2024",
          state: typeof state === "string" && state.trim() ? state.trim() : profile?.state || "Not Specified",
          studentId: typeof studentId === "string" ? studentId.trim() || void 0 : profile?.studentId,
          phoneVerified: profile?.phoneVerified ?? false,
          createdAt: profile?.createdAt ?? target.createdAt,
          updatedAt: now
        };
        await repo.saveUserAndParticipant(updatedUser, profile);
      } else {
        await repo.saveUser(updatedUser);
      }
      if (!updatedUser.isActive) {
        liveHub?.disconnectUser(updatedUser.id, "Your account was deactivated by an Administrator.");
      }
      await logAudit({
        req,
        action: "USER_UPDATED",
        targetType: "USER",
        targetId: updatedUser.id,
        summary: `Updated user ${updatedUser.fullName} (${updatedUser.email}, role: ${updatedUser.role})`
      });
      const [registrationCount, sessionCount] = await Promise.all([
        repo.countRegistrationsByUser(updatedUser.id),
        repo.countSessionsByUser(updatedUser.id)
      ]);
      const entry = {
        ...toPublicUser(updatedUser),
        isSuperAdmin: Boolean(updatedUser.isSuperAdmin || isSuperAdminEmail(updatedUser.email)),
        participantProfile: profile,
        registrationCount,
        sessionCount
      };
      res.json(entry);
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : "Failed to update user." });
    }
  });
  router.post(
    "/admin/users/:userId/ban",
    requireAuth,
    requireRole("ADMIN"),
    async (req, res) => {
      try {
        const target = await repo.getUserById(req.params.userId);
        if (!target) {
          res.status(404).json({ error: "User not found." });
          return;
        }
        const { banned, reason } = req.body ?? {};
        const shouldBan = Boolean(banned);
        if (shouldBan && (target.isSuperAdmin || isSuperAdminEmail(target.email))) {
          res.status(403).json({ error: "Super Administrator cannot be banned." });
          return;
        }
        if (shouldBan && req.user?.id === target.id) {
          res.status(400).json({ error: "You cannot ban your own active Administrator account." });
          return;
        }
        const now = Date.now();
        const updated = {
          ...target,
          isBanned: shouldBan,
          banReason: shouldBan && typeof reason === "string" && reason.trim() ? reason.trim() : void 0,
          bannedAt: shouldBan ? now : null,
          bannedBy: shouldBan ? req.user?.id ?? null : null,
          updatedAt: now
        };
        await repo.saveUser(updated);
        if (shouldBan) {
          liveHub?.disconnectUser(
            updated.id,
            updated.banReason ? `Your account has been banned. Reason: ${updated.banReason}` : "Your account has been banned by an Administrator."
          );
        }
        await logAudit({
          req,
          action: shouldBan ? "USER_BANNED" : "USER_UNBANNED",
          targetType: "USER",
          targetId: updated.id,
          summary: shouldBan ? `Banned user ${updated.fullName} (${updated.email})${updated.banReason ? ` \u2014 Reason: ${updated.banReason}` : ""}` : `Restored portal access (unbanned) for ${updated.fullName} (${updated.email})`
        });
        res.json(toPublicUser(updated));
      } catch (err) {
        res.status(500).json({ error: err instanceof Error ? err.message : "Failed to update ban status." });
      }
    }
  );
  router.delete(
    "/admin/users/:userId",
    requireAuth,
    requireRole("ADMIN"),
    async (req, res) => {
      try {
        const target = await repo.getUserById(req.params.userId);
        if (!target) {
          res.status(404).json({ error: "User not found." });
          return;
        }
        if (target.isSuperAdmin || isSuperAdminEmail(target.email)) {
          res.status(403).json({ error: "Super Administrator account cannot be deleted." });
          return;
        }
        if (req.user?.id === target.id) {
          res.status(400).json({ error: "You cannot delete your own active Administrator account." });
          return;
        }
        liveHub?.disconnectUser(target.id, "Your account has been deleted by an Administrator.");
        await repo.removeQuizMasterFromQuizzesAndDeleteUser(target.id);
        await logAudit({
          req,
          action: "USER_DELETED",
          targetType: "USER",
          targetId: target.id,
          summary: `Permanently deleted ${target.role} account ${target.fullName} (${target.email})`
        });
        res.json({ deleted: true, userId: target.id });
      } catch (err) {
        res.status(500).json({ error: err instanceof Error ? err.message : "Failed to delete user." });
      }
    }
  );
  router.post("/admin/quiz-masters", requireAuth, requireRole("ADMIN"), async (req, res) => {
    const { fullName, email, password, organization, designation } = req.body ?? {};
    if (typeof fullName !== "string" || fullName.trim().length < 2) {
      res.status(400).json({ error: "Quiz Master full name is required." });
      return;
    }
    if (typeof email !== "string" || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) {
      res.status(400).json({ error: "Valid email address is required." });
      return;
    }
    if (typeof password !== "string" || password.length < 8) {
      res.status(400).json({ error: "Temporary password must be at least 8 characters." });
      return;
    }
    const existing = await repo.getUserByEmail(email);
    if (existing) {
      res.status(409).json({ error: "A user with this email already exists." });
      return;
    }
    const now = Date.now();
    const { hash, salt } = hashPassword(password);
    const qm = {
      id: genId2("qm"),
      email: email.trim().toLowerCase(),
      fullName: fullName.trim(),
      role: "QUIZ_MASTER",
      passwordHash: hash,
      passwordSalt: salt,
      organization: typeof organization === "string" ? organization.trim() : "",
      designation: typeof designation === "string" ? designation.trim() : "Quiz Master",
      createdAt: now,
      updatedAt: now,
      isActive: true
    };
    await repo.saveUser(qm);
    await logAudit({
      req,
      action: "QUIZ_MASTER_CREATED",
      targetType: "USER",
      targetId: qm.id,
      summary: `Created Quiz Master account for ${qm.fullName} (${qm.email})`
    });
    res.status(201).json(toPublicUser(qm));
  });
  router.get("/admin/quizzes", requireAuth, requireRole("ADMIN"), async (_req, res) => {
    const quizzes = await repo.listQuizzes();
    const enriched = await Promise.all(
      quizzes.map(async (quiz) => {
        const [questions, registrationCount, activeSessionCount, submittedCount, autoSubmittedCount] = await Promise.all([
          combineQuestionsWithKeys(quiz.id),
          typeof quiz.registeredCount === "number" ? Promise.resolve(quiz.registeredCount) : repo.countRegistrationsByQuiz(quiz.id),
          repo.countSessionsByQuizAndStatus(quiz.id, "IN_PROGRESS"),
          repo.countSessionsByQuizAndStatus(quiz.id, "SUBMITTED"),
          repo.countSessionsByQuizAndStatus(quiz.id, "AUTO_SUBMITTED")
        ]);
        return {
          ...quiz,
          questionCount: questions.length,
          registrationCount,
          activeSessionCount,
          submittedSessionCount: submittedCount + autoSubmittedCount,
          readiness: evaluateExamReadiness(quiz, questions)
        };
      })
    );
    res.json(enriched);
  });
  router.post("/admin/quizzes", requireAuth, requireRole("ADMIN"), async (req, res) => {
    const body = req.body ?? {};
    const title = typeof body.title === "string" ? body.title.trim() : "";
    if (title.length < 3) {
      res.status(400).json({ error: "Event title must be at least 3 characters." });
      return;
    }
    const durationMinutes = Number(body.durationMinutes) > 0 ? Number(body.durationMinutes) : 30;
    const participantCapacity = Number(body.participantCapacity) > 0 ? Math.floor(Number(body.participantCapacity)) : 500;
    let flyer = null;
    if (typeof body.flyerUrl === "string" && body.flyerUrl.trim()) {
      const parsed = parseAndValidateFlyerUrl(body.flyerUrl);
      if (!parsed.isValid) {
        res.status(400).json({ error: parsed.error ?? "Invalid flyer URL." });
        return;
      }
      if (parsed.sourceType !== "NONE") {
        flyer = {
          originalUrl: parsed.originalUrl,
          displayUrl: parsed.displayUrl,
          fallbackUrl: parsed.fallbackUrl,
          sourceType: parsed.sourceType,
          driveFileId: parsed.driveFileId,
          updatedAt: Date.now(),
          updatedBy: req.user.id
        };
      }
    }
    const now = Date.now();
    const initialStatus = body.status === "PUBLISHED" || body.status === "PREPARATION" || body.status === "DRAFT" ? body.status : "DRAFT";
    const assignedIds = Array.isArray(body.assignedQuizMasterIds) ? body.assignedQuizMasterIds.filter((id) => typeof id === "string") : [];
    const quiz = {
      id: genId2("quiz"),
      title,
      shortDescription: typeof body.shortDescription === "string" ? body.shortDescription.trim() : "",
      detailedDescription: typeof body.detailedDescription === "string" ? body.detailedDescription.trim() : "",
      organizingCommittee: typeof body.organizingCommittee === "string" && body.organizingCommittee.trim() ? body.organizingCommittee.trim() : "IMA MSN National Council 2026",
      category: typeof body.category === "string" ? body.category.trim() : "General Medical Quiz",
      competitionScope: body.competitionScope === "STATE_LEVEL" || body.competitionScope === "INTERCOLLEGE" ? body.competitionScope : "NATIONAL_COUNCIL",
      eligibilityCriteria: typeof body.eligibilityCriteria === "string" ? body.eligibilityCriteria.trim() : "",
      targetAudience: typeof body.targetAudience === "string" ? body.targetAudience.trim() : "",
      collegeRestrictions: typeof body.collegeRestrictions === "string" ? body.collegeRestrictions.trim() : "",
      yearRestrictions: typeof body.yearRestrictions === "string" ? body.yearRestrictions.trim() : "",
      registrationOpensAt: typeof body.registrationOpensAt === "string" ? body.registrationOpensAt.trim() : "",
      registrationClosesAt: typeof body.registrationClosesAt === "string" ? body.registrationClosesAt.trim() : "",
      registrationOpen: Boolean(body.registrationOpen ?? initialStatus === "PUBLISHED"),
      quizStartsAt: typeof body.quizStartsAt === "string" ? body.quizStartsAt.trim() : "",
      durationMinutes,
      participantCapacity,
      contactName: typeof body.contactName === "string" ? body.contactName.trim() : "",
      contactEmail: typeof body.contactEmail === "string" ? body.contactEmail.trim() : "",
      contactPhone: typeof body.contactPhone === "string" ? body.contactPhone.trim() : "",
      instructions: typeof body.instructions === "string" && body.instructions.trim() ? body.instructions.trim() : "Read every question carefully. Keep the examination window in fullscreen and do not switch tabs during the test.",
      termsAndConditions: typeof body.termsAndConditions === "string" ? body.termsAndConditions.trim() : "",
      flyer,
      status: initialStatus,
      resultApprovalStatus: "NOT_PREPARED",
      assignedQuizMasterIds: assignedIds,
      config: createDefaultExamConfig(durationMinutes),
      startedAt: null,
      pausedAt: null,
      endedAt: null,
      createdBy: req.user.id,
      createdAt: now,
      updatedAt: now
    };
    await repo.saveQuiz(quiz);
    await logAudit({
      req,
      action: "QUIZ_CREATED",
      targetType: "QUIZ",
      targetId: quiz.id,
      summary: `Created quiz event "${quiz.title}" (${quiz.status})`
    });
    if (flyer) {
      await logAudit({
        req,
        action: "FLYER_UPDATED",
        targetType: "QUIZ",
        targetId: quiz.id,
        summary: `Attached ${flyer.sourceType} flyer to "${quiz.title}"`
      });
    }
    res.status(201).json(quiz);
  });
  router.put("/admin/quizzes/:quizId", requireAuth, requireRole("ADMIN"), async (req, res) => {
    const quiz = await repo.getQuizById(req.params.quizId);
    if (!quiz) {
      res.status(404).json({ error: "Quiz event not found." });
      return;
    }
    const body = req.body ?? {};
    const prevStatus = quiz.status;
    const prevFlyerUrl = quiz.flyer?.originalUrl ?? "";
    let nextFlyer = quiz.flyer;
    let flyerAction = "NONE";
    if (body.removeFlyer === true) {
      if (quiz.flyer) flyerAction = "REMOVED";
      nextFlyer = null;
    } else if (typeof body.flyerUrl === "string") {
      const trimmed = body.flyerUrl.trim();
      if (!trimmed) {
        if (quiz.flyer) flyerAction = "REMOVED";
        nextFlyer = null;
      } else if (trimmed !== prevFlyerUrl) {
        const parsed = parseAndValidateFlyerUrl(trimmed);
        if (!parsed.isValid) {
          res.status(400).json({ error: parsed.error ?? "Invalid flyer URL." });
          return;
        }
        nextFlyer = {
          originalUrl: parsed.originalUrl,
          displayUrl: parsed.displayUrl,
          fallbackUrl: parsed.fallbackUrl,
          sourceType: parsed.sourceType,
          driveFileId: parsed.driveFileId,
          updatedAt: Date.now(),
          updatedBy: req.user.id
        };
        flyerAction = "UPDATED";
      }
    }
    const nextDurationMinutes = body.durationMinutes !== void 0 && Number(body.durationMinutes) > 0 ? Number(body.durationMinutes) : quiz.durationMinutes;
    const allowedStatuses = [
      "DRAFT",
      "PREPARATION",
      "READY",
      "PUBLISHED",
      "LIVE",
      "PAUSED",
      "COMPLETED",
      "ARCHIVED"
    ];
    const nextStatus = typeof body.status === "string" && allowedStatuses.includes(body.status) ? body.status : quiz.status;
    const updated = {
      ...quiz,
      title: typeof body.title === "string" && body.title.trim().length >= 3 ? body.title.trim() : quiz.title,
      shortDescription: typeof body.shortDescription === "string" ? body.shortDescription.trim() : quiz.shortDescription,
      detailedDescription: typeof body.detailedDescription === "string" ? body.detailedDescription.trim() : quiz.detailedDescription,
      organizingCommittee: typeof body.organizingCommittee === "string" ? body.organizingCommittee.trim() : quiz.organizingCommittee,
      category: typeof body.category === "string" ? body.category.trim() : quiz.category,
      competitionScope: body.competitionScope === "STATE_LEVEL" || body.competitionScope === "INTERCOLLEGE" || body.competitionScope === "NATIONAL_COUNCIL" ? body.competitionScope : quiz.competitionScope,
      eligibilityCriteria: typeof body.eligibilityCriteria === "string" ? body.eligibilityCriteria.trim() : quiz.eligibilityCriteria,
      targetAudience: typeof body.targetAudience === "string" ? body.targetAudience.trim() : quiz.targetAudience,
      collegeRestrictions: typeof body.collegeRestrictions === "string" ? body.collegeRestrictions.trim() : quiz.collegeRestrictions,
      yearRestrictions: typeof body.yearRestrictions === "string" ? body.yearRestrictions.trim() : quiz.yearRestrictions,
      registrationOpensAt: typeof body.registrationOpensAt === "string" ? body.registrationOpensAt.trim() : quiz.registrationOpensAt,
      registrationClosesAt: typeof body.registrationClosesAt === "string" ? body.registrationClosesAt.trim() : quiz.registrationClosesAt,
      registrationOpen: typeof body.registrationOpen === "boolean" ? body.registrationOpen : quiz.registrationOpen,
      quizStartsAt: typeof body.quizStartsAt === "string" ? body.quizStartsAt.trim() : quiz.quizStartsAt,
      durationMinutes: nextDurationMinutes,
      participantCapacity: body.participantCapacity !== void 0 && Number(body.participantCapacity) > 0 ? Math.floor(Number(body.participantCapacity)) : quiz.participantCapacity,
      contactName: typeof body.contactName === "string" ? body.contactName.trim() : quiz.contactName,
      contactEmail: typeof body.contactEmail === "string" ? body.contactEmail.trim() : quiz.contactEmail,
      contactPhone: typeof body.contactPhone === "string" ? body.contactPhone.trim() : quiz.contactPhone,
      instructions: typeof body.instructions === "string" ? body.instructions.trim() : quiz.instructions,
      termsAndConditions: typeof body.termsAndConditions === "string" ? body.termsAndConditions.trim() : quiz.termsAndConditions,
      flyer: nextFlyer,
      status: nextStatus,
      config: {
        ...quiz.config,
        totalDurationSeconds: body.durationMinutes !== void 0 ? Math.max(60, Math.round(nextDurationMinutes * 60)) : quiz.config.totalDurationSeconds
      },
      updatedAt: Date.now()
    };
    await repo.saveQuiz(updated);
    if (prevStatus !== updated.status) {
      await logAudit({
        req,
        action: "QUIZ_STATUS_CHANGED",
        targetType: "QUIZ",
        targetId: updated.id,
        summary: `Changed status of "${updated.title}" from ${prevStatus} to ${updated.status}`
      });
    } else {
      await logAudit({
        req,
        action: "QUIZ_UPDATED",
        targetType: "QUIZ",
        targetId: updated.id,
        summary: `Updated event details for "${updated.title}"`
      });
    }
    if (flyerAction === "UPDATED") {
      await logAudit({
        req,
        action: "FLYER_UPDATED",
        targetType: "QUIZ",
        targetId: updated.id,
        summary: `Replaced flyer on "${updated.title}" (${nextFlyer?.sourceType})`
      });
    } else if (flyerAction === "REMOVED") {
      await logAudit({
        req,
        action: "FLYER_REMOVED",
        targetType: "QUIZ",
        targetId: updated.id,
        summary: `Removed flyer from "${updated.title}"`
      });
    }
    res.json(updated);
  });
  router.put(
    "/admin/quizzes/:quizId/assign-quiz-masters",
    requireAuth,
    requireRole("ADMIN"),
    async (req, res) => {
      const quiz = await repo.getQuizById(req.params.quizId);
      if (!quiz) {
        res.status(404).json({ error: "Quiz event not found." });
        return;
      }
      const ids = Array.isArray(req.body?.assignedQuizMasterIds) ? Array.from(
        new Set(
          req.body.assignedQuizMasterIds.filter((v) => typeof v === "string")
        )
      ) : [];
      const validIds = [];
      for (const id of ids) {
        const u = await repo.getUserById(id);
        if (u && u.role === "QUIZ_MASTER" && u.isActive) {
          validIds.push(u.id);
        }
      }
      const updated = {
        ...quiz,
        assignedQuizMasterIds: validIds,
        updatedAt: Date.now()
      };
      await repo.saveQuiz(updated);
      await logAudit({
        req,
        action: "QUIZ_MASTER_ASSIGNMENT_CHANGED",
        targetType: "QUIZ",
        targetId: quiz.id,
        summary: `Updated Quiz Master assignments for "${quiz.title}" (${validIds.length} assigned)`
      });
      res.json(updated);
    }
  );
  router.delete("/admin/quizzes/:quizId", requireAuth, requireRole("ADMIN"), async (req, res) => {
    const quiz = await repo.getQuizById(req.params.quizId);
    if (!quiz) {
      res.status(404).json({ error: "Quiz event not found." });
      return;
    }
    await repo.deleteQuiz(quiz.id);
    await logAudit({
      req,
      action: "QUIZ_DELETED",
      targetType: "QUIZ",
      targetId: quiz.id,
      summary: `Deleted quiz event "${quiz.title}"`
    });
    res.json({ deleted: true, id: quiz.id });
  });
  router.get("/admin/registrations", requireAuth, requireRole("ADMIN"), async (req, res) => {
    const quizId = typeof req.query.quizId === "string" ? req.query.quizId.trim() : "";
    const search = typeof req.query.search === "string" ? req.query.search.trim().toLowerCase() : "";
    const rawLimit = Number(req.query.limit);
    const limit = Number.isFinite(rawLimit) && rawLimit > 0 ? Math.min(200, Math.floor(rawLimit)) : 50;
    const cursor = typeof req.query.cursor === "string" && req.query.cursor.trim() ? req.query.cursor.trim() : null;
    const singleQuizPromise = quizId ? repo.getQuizById(quizId) : Promise.resolve(null);
    const quizzesPromise = quizId ? Promise.resolve([]) : repo.listQuizzes();
    if (!search) {
      const [page, singleQuiz2, quizzes2] = await Promise.all([
        repo.listRegistrationsPage({ quizId: quizId || void 0, limit, cursor }),
        singleQuizPromise,
        quizzesPromise
      ]);
      const quizTitleById2 = new Map(
        singleQuiz2 ? [[singleQuiz2.id, singleQuiz2.title]] : quizzes2.map((q) => [q.id, q.title])
      );
      const responseBody2 = {
        items: page.items.map((r) => ({
          ...r,
          quizTitle: quizTitleById2.get(r.quizId) ?? "Unknown Quiz"
        })),
        nextCursor: page.nextCursor,
        hasMore: page.hasMore
      };
      res.json(responseBody2);
      return;
    }
    const [regs, singleQuiz, quizzes] = await Promise.all([
      quizId ? repo.listRegistrationsByQuiz(quizId) : repo.listAllRegistrations(),
      singleQuizPromise,
      quizzesPromise
    ]);
    const quizTitleById = new Map(
      singleQuiz ? [[singleQuiz.id, singleQuiz.title]] : quizzes.map((q) => [q.id, q.title])
    );
    const filtered = regs.filter(
      (r) => r.fullName.toLowerCase().includes(search) || r.participantId.toLowerCase().includes(search) || r.email.toLowerCase().includes(search) || r.college.toLowerCase().includes(search) || r.state.toLowerCase().includes(search)
    ).slice(0, limit).map((r) => ({
      ...r,
      quizTitle: quizTitleById.get(r.quizId) ?? "Unknown Quiz"
    }));
    const responseBody = {
      items: filtered,
      nextCursor: null,
      hasMore: false
    };
    res.json(responseBody);
  });
  router.get("/admin/registrations/export.csv", requireAuth, requireRole("ADMIN"), async (req, res) => {
    const quizId = typeof req.query.quizId === "string" ? req.query.quizId.trim() : "";
    const [regs, quizzes] = await Promise.all([
      quizId ? repo.listRegistrationsByQuiz(quizId) : repo.listAllRegistrations(),
      repo.listQuizzes()
    ]);
    const quizTitleById = new Map(quizzes.map((q) => [q.id, q.title]));
    const csv = generateCsv(
      [
        "Participant ID",
        "Full Name",
        "Email",
        "Mobile Number",
        "College",
        "Batch Year",
        "State",
        "Student ID",
        "Quiz Title",
        "Status",
        "Registered At (ISO)"
      ],
      regs.map((r) => [
        r.participantId,
        r.fullName,
        r.email,
        r.mobileNumber,
        r.college,
        r.batchYear,
        r.state,
        r.studentId ?? "",
        quizTitleById.get(r.quizId) ?? r.quizId,
        r.status,
        new Date(r.registeredAt).toISOString()
      ])
    );
    res.setHeader("Content-Type", "text/csv; charset=utf-8");
    res.setHeader("Content-Disposition", 'attachment; filename="imamsn-2026-registrations.csv"');
    res.send(csv);
  });
  router.get("/admin/integrity", requireAuth, requireRole("ADMIN"), async (req, res) => {
    const quizId = typeof req.query.quizId === "string" ? req.query.quizId.trim() : "";
    const quizzes = quizId ? [await repo.getQuizById(quizId)].filter((q) => Boolean(q)) : (await repo.listQuizzes()).filter(
      (q) => q.status === "LIVE" || q.status === "PAUSED" || q.status === "COMPLETED" || q.status === "ARCHIVED"
    );
    const allSummaries = (await Promise.all(quizzes.map((q) => buildIntegritySummariesForQuiz(q)))).flat();
    allSummaries.sort((a, b) => b.riskScore - a.riskScore || (b.lastEventAt ?? 0) - (a.lastEventAt ?? 0));
    res.json(allSummaries);
  });
  router.get("/admin/integrity/session/:sessionId", requireAuth, requireRole("ADMIN", "QUIZ_MASTER"), async (req, res) => {
    const session = await repo.getSessionById(req.params.sessionId);
    if (!session) {
      res.status(404).json({ error: "Examination session not found." });
      return;
    }
    const quiz = await assertQuizMasterOrAdminAccess(req, res, session.quizId);
    if (!quiz) return;
    const events = await repo.listIntegrityEventsBySession(session.id);
    const summary = evaluateIntegritySummary({
      sessionId: session.id,
      quizId: quiz.id,
      quizTitle: quiz.title,
      participantId: session.participantId,
      participantName: session.participantName,
      college: session.college,
      events,
      policy: quiz.config.integrityPolicy
    });
    res.json({ session, summary, events });
  });
  router.get("/admin/reports", requireAuth, requireRole("ADMIN"), async (_req, res) => {
    const reports = await repo.listQuizReports();
    res.json(reports);
  });
  router.post(
    "/admin/reports/:quizId/decision",
    requireAuth,
    requireRole("ADMIN"),
    async (req, res) => {
      const quiz = await repo.getQuizById(req.params.quizId);
      const report = await repo.getQuizReport(req.params.quizId);
      if (!quiz || !report) {
        res.status(404).json({ error: "Prepared examination report not found." });
        return;
      }
      const decision = req.body?.decision;
      const notes = typeof req.body?.notes === "string" ? req.body.notes.trim() : "";
      if (decision !== "APPROVE" && decision !== "REJECT") {
        res.status(400).json({ error: "Decision must be APPROVE or REJECT." });
        return;
      }
      const now = Date.now();
      const nextApprovalStatus = decision === "APPROVE" ? "APPROVED_PUBLISHED" : "REJECTED";
      const updatedReport = {
        ...report,
        approvalStatus: nextApprovalStatus,
        reviewedBy: req.user.id,
        reviewedByName: req.user.fullName,
        reviewedAt: now,
        reviewNotes: notes || void 0
      };
      const updatedQuiz = {
        ...quiz,
        resultApprovalStatus: nextApprovalStatus,
        resultRejectionReason: decision === "REJECT" ? notes : void 0,
        updatedAt: now
      };
      await repo.saveQuizReportAndQuiz(updatedReport, updatedQuiz);
      await logAudit({
        req,
        action: decision === "APPROVE" ? "RESULTS_APPROVED_PUBLISHED" : "RESULTS_REJECTED",
        targetType: "REPORT",
        targetId: quiz.id,
        summary: decision === "APPROVE" ? `Approved and published final results for "${quiz.title}"` : `Rejected prepared results for "${quiz.title}"${notes ? `: ${notes}` : ""}`
      });
      res.json({ report: updatedReport, quiz: updatedQuiz });
    }
  );
  router.get("/admin/audit-logs", requireAuth, requireRole("ADMIN"), async (req, res) => {
    const rawLimit = Number(req.query.limit);
    const limit = Number.isFinite(rawLimit) && rawLimit > 0 ? Math.min(200, Math.floor(rawLimit)) : 50;
    const cursor = typeof req.query.cursor === "string" && req.query.cursor.trim() ? req.query.cursor.trim() : null;
    const page = await repo.listAuditLogsPage({ limit, cursor });
    res.json(page);
  });
  router.get("/qm/quizzes", requireAuth, requireRole("QUIZ_MASTER", "ADMIN"), async (req, res) => {
    const visible = req.user.role === "ADMIN" ? await repo.listQuizzes() : await repo.listQuizzesByQuizMaster(req.user.id);
    const enriched = await Promise.all(
      visible.map(async (quiz) => {
        const [questions, registrationCount, activeSessionCount, submittedCount, autoSubmittedCount] = await Promise.all([
          combineQuestionsWithKeys(quiz.id),
          typeof quiz.registeredCount === "number" ? Promise.resolve(quiz.registeredCount) : repo.countRegistrationsByQuiz(quiz.id),
          repo.countSessionsByQuizAndStatus(quiz.id, "IN_PROGRESS"),
          repo.countSessionsByQuizAndStatus(quiz.id, "SUBMITTED"),
          repo.countSessionsByQuizAndStatus(quiz.id, "AUTO_SUBMITTED")
        ]);
        return {
          ...quiz,
          questionCount: questions.length,
          registrationCount,
          activeSessionCount,
          submittedSessionCount: submittedCount + autoSubmittedCount,
          readiness: evaluateExamReadiness(quiz, questions)
        };
      })
    );
    res.json(enriched);
  });
  router.get("/qm/quizzes/:quizId", requireAuth, requireRole("QUIZ_MASTER", "ADMIN"), async (req, res) => {
    const quiz = await assertQuizMasterOrAdminAccess(req, res, req.params.quizId);
    if (!quiz) return;
    const [questions, regs, sessions, integritySummaries, report] = await Promise.all([
      combineQuestionsWithKeys(quiz.id),
      repo.listRegistrationsByQuiz(quiz.id),
      repo.listSessionsByQuiz(quiz.id),
      buildIntegritySummariesForQuiz(quiz),
      repo.getQuizReport(quiz.id)
    ]);
    res.json({
      quiz,
      questions,
      readiness: evaluateExamReadiness(quiz, questions),
      registrations: regs,
      sessions,
      integritySummaries,
      report
    });
  });
  router.put(
    "/qm/quizzes/:quizId/config",
    requireAuth,
    requireRole("QUIZ_MASTER", "ADMIN"),
    async (req, res) => {
      const quiz = await assertQuizMasterOrAdminAccess(req, res, req.params.quizId);
      if (!quiz) return;
      const body = req.body ?? {};
      const incomingConfig = body.config ?? {};
      const incomingScoring = incomingConfig.scoring ?? {};
      const incomingIntegrity = incomingConfig.integrityPolicy ?? {};
      const totalDurationSeconds = Number(incomingConfig.totalDurationSeconds) >= 60 ? Math.floor(Number(incomingConfig.totalDurationSeconds)) : quiz.config.totalDurationSeconds;
      const updatedConfig = {
        ...quiz.config,
        mode: incomingConfig.mode === "SYNCHRONIZED" || incomingConfig.mode === "INDIVIDUAL" ? incomingConfig.mode : quiz.config.mode,
        totalDurationSeconds,
        defaultQuestionTimerSeconds: Number(incomingConfig.defaultQuestionTimerSeconds) >= 10 ? Math.floor(Number(incomingConfig.defaultQuestionTimerSeconds)) : quiz.config.defaultQuestionTimerSeconds,
        randomizeQuestions: typeof incomingConfig.randomizeQuestions === "boolean" ? incomingConfig.randomizeQuestions : quiz.config.randomizeQuestions,
        randomizeOptions: typeof incomingConfig.randomizeOptions === "boolean" ? incomingConfig.randomizeOptions : quiz.config.randomizeOptions,
        allowRevisiting: typeof incomingConfig.allowRevisiting === "boolean" ? incomingConfig.allowRevisiting : quiz.config.allowRevisiting,
        autoSubmitOnDeadline: typeof incomingConfig.autoSubmitOnDeadline === "boolean" ? incomingConfig.autoSubmitOnDeadline : quiz.config.autoSubmitOnDeadline,
        answerDisclosurePolicy: incomingConfig.answerDisclosurePolicy === "NEVER" || incomingConfig.answerDisclosurePolicy === "AFTER_RESULT_APPROVAL" || incomingConfig.answerDisclosurePolicy === "IMMEDIATE_AFTER_SUBMISSION" ? incomingConfig.answerDisclosurePolicy : quiz.config.answerDisclosurePolicy,
        showScoreAfterApproval: typeof incomingConfig.showScoreAfterApproval === "boolean" ? incomingConfig.showScoreAfterApproval : quiz.config.showScoreAfterApproval,
        showLiveLeaderboard: typeof incomingConfig.showLiveLeaderboard === "boolean" ? incomingConfig.showLiveLeaderboard : quiz.config.showLiveLeaderboard,
        leaderboardEnabled: typeof incomingConfig.leaderboardEnabled === "boolean" ? incomingConfig.leaderboardEnabled : quiz.config.leaderboardEnabled,
        tieBreakers: Array.isArray(incomingConfig.tieBreakers) ? incomingConfig.tieBreakers : quiz.config.tieBreakers,
        scoring: {
          ...quiz.config.scoring,
          defaultCorrectMarks: Number(incomingScoring.defaultCorrectMarks) > 0 ? Number(incomingScoring.defaultCorrectMarks) : quiz.config.scoring.defaultCorrectMarks,
          defaultIncorrectMarks: typeof incomingScoring.defaultIncorrectMarks === "number" ? incomingScoring.defaultIncorrectMarks : quiz.config.scoring.defaultIncorrectMarks,
          negativeMarkingEnabled: typeof incomingScoring.negativeMarkingEnabled === "boolean" ? incomingScoring.negativeMarkingEnabled : quiz.config.scoring.negativeMarkingEnabled,
          negativeMarkValue: Number(incomingScoring.negativeMarkValue) >= 0 ? Number(incomingScoring.negativeMarkValue) : quiz.config.scoring.negativeMarkValue,
          timeBonusEnabled: typeof incomingScoring.timeBonusEnabled === "boolean" ? incomingScoring.timeBonusEnabled : quiz.config.scoring.timeBonusEnabled,
          timeBonusFormula: "LINEAR_DECAY",
          minScoreLimit: incomingScoring.minScoreLimit === null || incomingScoring.minScoreLimit === "" ? null : Number.isFinite(Number(incomingScoring.minScoreLimit)) ? Number(incomingScoring.minScoreLimit) : quiz.config.scoring.minScoreLimit,
          maxScoreLimit: incomingScoring.maxScoreLimit === null || incomingScoring.maxScoreLimit === "" ? null : Number.isFinite(Number(incomingScoring.maxScoreLimit)) ? Number(incomingScoring.maxScoreLimit) : quiz.config.scoring.maxScoreLimit
        },
        integrityPolicy: {
          ...quiz.config.integrityPolicy,
          requireFullscreen: typeof incomingIntegrity.requireFullscreen === "boolean" ? incomingIntegrity.requireFullscreen : quiz.config.integrityPolicy.requireFullscreen,
          warningThreshold: Number(incomingIntegrity.warningThreshold) > 0 ? Number(incomingIntegrity.warningThreshold) : quiz.config.integrityPolicy.warningThreshold,
          suspiciousThreshold: Number(incomingIntegrity.suspiciousThreshold) > 0 ? Number(incomingIntegrity.suspiciousThreshold) : quiz.config.integrityPolicy.suspiciousThreshold,
          criticalThreshold: Number(incomingIntegrity.criticalThreshold) > 0 ? Number(incomingIntegrity.criticalThreshold) : quiz.config.integrityPolicy.criticalThreshold,
          restrictCopyPaste: typeof incomingIntegrity.restrictCopyPaste === "boolean" ? incomingIntegrity.restrictCopyPaste : quiz.config.integrityPolicy.restrictCopyPaste,
          enableDynamicWatermark: typeof incomingIntegrity.enableDynamicWatermark === "boolean" ? incomingIntegrity.enableDynamicWatermark : quiz.config.integrityPolicy.enableDynamicWatermark
        }
      };
      const updated = {
        ...quiz,
        title: typeof body.title === "string" && body.title.trim().length >= 3 ? body.title.trim() : quiz.title,
        instructions: typeof body.instructions === "string" ? body.instructions.trim() : quiz.instructions,
        durationMinutes: Math.max(1, Math.round(totalDurationSeconds / 60)),
        status: quiz.status === "DRAFT" ? "PREPARATION" : quiz.status,
        config: updatedConfig,
        updatedAt: Date.now()
      };
      await repo.saveQuiz(updated);
      await logAudit({
        req,
        action: "EXAM_CONFIG_UPDATED",
        targetType: "QUIZ",
        targetId: updated.id,
        summary: `Updated examination configuration for "${updated.title}" (${updated.config.mode} mode)`
      });
      const questions = await combineQuestionsWithKeys(updated.id);
      res.json({ quiz: updated, readiness: evaluateExamReadiness(updated, questions) });
    }
  );
  router.post(
    "/qm/quizzes/:quizId/questions",
    requireAuth,
    requireRole("QUIZ_MASTER", "ADMIN"),
    async (req, res) => {
      const quiz = await assertQuizMasterOrAdminAccess(req, res, req.params.quizId);
      if (!quiz) return;
      const { stem, options, correctOptionIndex, explanation, imageUrl, marks, timerSeconds, category } = req.body ?? {};
      if (typeof stem !== "string" || stem.trim().length < 3) {
        res.status(400).json({ error: "Question text must be at least 3 characters." });
        return;
      }
      if (!Array.isArray(options) || options.length < 2) {
        res.status(400).json({ error: "Provide at least 2 answer options." });
        return;
      }
      const cleanOptions = options.map((o) => typeof o === "string" ? o.trim() : "");
      if (cleanOptions.some((o) => !o)) {
        res.status(400).json({ error: "All answer options must have text." });
        return;
      }
      const correctIdx = Number(correctOptionIndex);
      if (!Number.isInteger(correctIdx) || correctIdx < 0 || correctIdx >= cleanOptions.length) {
        res.status(400).json({ error: "Select a valid correct answer option." });
        return;
      }
      let safeImageUrl;
      if (typeof imageUrl === "string" && imageUrl.trim()) {
        const parsed = parseAndValidateFlyerUrl(imageUrl);
        if (!parsed.isValid) {
          res.status(400).json({ error: `Question image URL error: ${parsed.error}` });
          return;
        }
        safeImageUrl = parsed.displayUrl;
      }
      const existingCount = await repo.countQuestionsByQuiz(quiz.id);
      const now = Date.now();
      const questionId = genId2("q");
      const question = {
        id: questionId,
        quizId: quiz.id,
        orderIndex: existingCount,
        stem: stem.trim(),
        options: cleanOptions,
        imageUrl: safeImageUrl,
        marks: Number(marks) > 0 ? Number(marks) : quiz.config.scoring.defaultCorrectMarks,
        timerSeconds: Number(timerSeconds) >= 10 ? Math.floor(Number(timerSeconds)) : quiz.config.defaultQuestionTimerSeconds,
        category: typeof category === "string" ? category.trim() : quiz.category,
        createdBy: req.user.id,
        createdAt: now,
        updatedAt: now
      };
      const answerKey = {
        id: questionId,
        quizId: quiz.id,
        questionId,
        correctOptionIndex: correctIdx,
        explanation: typeof explanation === "string" ? explanation.trim() : "",
        updatedBy: req.user.id,
        updatedAt: now
      };
      await repo.saveQuestionWithKey(question, answerKey, {
        quizId: quiz.id,
        status: quiz.status === "DRAFT" ? "PREPARATION" : void 0,
        questionCount: existingCount + 1
      });
      res.status(201).json({
        ...question,
        correctOptionIndex: answerKey.correctOptionIndex,
        explanation: answerKey.explanation
      });
    }
  );
  router.put(
    "/qm/quizzes/:quizId/questions/:questionId",
    requireAuth,
    requireRole("QUIZ_MASTER", "ADMIN"),
    async (req, res) => {
      const quiz = await assertQuizMasterOrAdminAccess(req, res, req.params.quizId);
      if (!quiz) return;
      const existingQ = await repo.getQuestionById(req.params.questionId);
      if (!existingQ || existingQ.quizId !== quiz.id) {
        res.status(404).json({ error: "Question not found." });
        return;
      }
      const { stem, options, correctOptionIndex, explanation, imageUrl, marks, timerSeconds, category } = req.body ?? {};
      const cleanOptions = Array.isArray(options) ? options.map((o) => typeof o === "string" ? o.trim() : "") : existingQ.options;
      if (cleanOptions.length < 2 || cleanOptions.some((o) => !o)) {
        res.status(400).json({ error: "Provide at least 2 non-empty answer options." });
        return;
      }
      const existingKey = await repo.getAnswerKeyByQuestionId(existingQ.id);
      const correctIdx = correctOptionIndex !== void 0 ? Number(correctOptionIndex) : existingKey?.correctOptionIndex ?? 0;
      if (!Number.isInteger(correctIdx) || correctIdx < 0 || correctIdx >= cleanOptions.length) {
        res.status(400).json({ error: "Invalid correct answer option index." });
        return;
      }
      let safeImageUrl = existingQ.imageUrl;
      if (typeof imageUrl === "string") {
        if (!imageUrl.trim()) {
          safeImageUrl = void 0;
        } else {
          const parsed = parseAndValidateFlyerUrl(imageUrl);
          if (!parsed.isValid) {
            res.status(400).json({ error: `Question image URL error: ${parsed.error}` });
            return;
          }
          safeImageUrl = parsed.displayUrl;
        }
      }
      const now = Date.now();
      const updatedQ = {
        ...existingQ,
        stem: typeof stem === "string" && stem.trim().length >= 3 ? stem.trim() : existingQ.stem,
        options: cleanOptions,
        imageUrl: safeImageUrl,
        marks: Number(marks) > 0 ? Number(marks) : existingQ.marks,
        timerSeconds: Number(timerSeconds) >= 10 ? Math.floor(Number(timerSeconds)) : existingQ.timerSeconds,
        category: typeof category === "string" ? category.trim() : existingQ.category,
        updatedAt: now
      };
      const updatedKey = {
        id: existingQ.id,
        quizId: quiz.id,
        questionId: existingQ.id,
        correctOptionIndex: correctIdx,
        explanation: typeof explanation === "string" ? explanation.trim() : existingKey?.explanation ?? "",
        updatedBy: req.user.id,
        updatedAt: now
      };
      await repo.saveQuestionWithKey(updatedQ, updatedKey);
      res.json({
        ...updatedQ,
        correctOptionIndex: updatedKey.correctOptionIndex,
        explanation: updatedKey.explanation
      });
    }
  );
  router.post(
    "/qm/quizzes/:quizId/questions/:questionId/duplicate",
    requireAuth,
    requireRole("QUIZ_MASTER", "ADMIN"),
    async (req, res) => {
      const quiz = await assertQuizMasterOrAdminAccess(req, res, req.params.quizId);
      if (!quiz) return;
      const srcQ = await repo.getQuestionById(req.params.questionId);
      const srcKey = await repo.getAnswerKeyByQuestionId(req.params.questionId);
      if (!srcQ || srcQ.quizId !== quiz.id || !srcKey) {
        res.status(404).json({ error: "Question not found." });
        return;
      }
      const existingCount = await repo.countQuestionsByQuiz(quiz.id);
      const now = Date.now();
      const newId = genId2("q");
      const dupQ = {
        ...srcQ,
        id: newId,
        stem: `${srcQ.stem} (Copy)`,
        orderIndex: existingCount,
        createdBy: req.user.id,
        createdAt: now,
        updatedAt: now
      };
      const dupKey = {
        ...srcKey,
        id: newId,
        questionId: newId,
        updatedBy: req.user.id,
        updatedAt: now
      };
      await repo.saveQuestionWithKey(dupQ, dupKey, {
        quizId: quiz.id,
        questionCount: existingCount + 1
      });
      res.status(201).json({
        ...dupQ,
        correctOptionIndex: dupKey.correctOptionIndex,
        explanation: dupKey.explanation
      });
    }
  );
  router.delete(
    "/qm/quizzes/:quizId/questions/:questionId",
    requireAuth,
    requireRole("QUIZ_MASTER", "ADMIN"),
    async (req, res) => {
      const quiz = await assertQuizMasterOrAdminAccess(req, res, req.params.quizId);
      if (!quiz) return;
      const existingQ = await repo.getQuestionById(req.params.questionId);
      if (!existingQ || existingQ.quizId !== quiz.id) {
        res.status(404).json({ error: "Question not found." });
        return;
      }
      await repo.deleteQuestionAndReindex(quiz.id, existingQ.id);
      res.json({ deleted: true, id: existingQ.id });
    }
  );
  router.post(
    "/qm/quizzes/:quizId/questions/reorder",
    requireAuth,
    requireRole("QUIZ_MASTER", "ADMIN"),
    async (req, res) => {
      const quiz = await assertQuizMasterOrAdminAccess(req, res, req.params.quizId);
      if (!quiz) return;
      const questionIds = Array.isArray(req.body?.questionIds) ? req.body.questionIds : [];
      const existing = await repo.listQuestionsByQuiz(quiz.id);
      const byId = new Map(existing.map((q) => [q.id, q]));
      const now = Date.now();
      const reordered = [];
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
        await repo.saveQuestionsBatch(reordered);
      }
      res.json(await combineQuestionsWithKeys(quiz.id));
    }
  );
  router.post(
    "/qm/quizzes/:quizId/control",
    requireAuth,
    requireRole("QUIZ_MASTER", "ADMIN"),
    async (req, res) => {
      const quiz = await assertQuizMasterOrAdminAccess(req, res, req.params.quizId);
      if (!quiz) return;
      const action = req.body?.action;
      const now = Date.now();
      const questions = await combineQuestionsWithKeys(quiz.id);
      if (action === "MARK_READY") {
        const readiness = evaluateExamReadiness(quiz, questions);
        if (!readiness.isLaunchable) {
          res.status(400).json({
            error: "Examination cannot be marked Ready until all mandatory readiness checks pass.",
            readiness
          });
          return;
        }
        const updated = { ...quiz, status: "READY", updatedAt: now };
        await repo.saveQuiz(updated);
        await logAudit({
          req,
          action: "QUIZ_STATUS_CHANGED",
          targetType: "QUIZ",
          targetId: quiz.id,
          summary: `Marked examination "${quiz.title}" as READY`
        });
        res.json({ quiz: updated, readiness });
        return;
      }
      if (action === "START") {
        const readiness = evaluateExamReadiness(quiz, questions);
        if (!readiness.isLaunchable) {
          res.status(400).json({
            error: "Cannot start examination: mandatory readiness checklist requirements are incomplete.",
            readiness
          });
          return;
        }
        const updated = {
          ...quiz,
          status: "LIVE",
          startedAt: quiz.startedAt ?? now,
          pausedAt: null,
          config: {
            ...quiz.config,
            synchronizedCurrentQuestionIndex: 0,
            synchronizedQuestionStartedAt: quiz.config.mode === "SYNCHRONIZED" ? now : null
          },
          updatedAt: now
        };
        await repo.saveQuiz(updated);
        if (liveHub && updated.config.mode === "SYNCHRONIZED") {
          const liveState = await liveHub.getOrInitLiveState(updated);
          await repo.saveLiveSession({
            ...liveState,
            status: "LIVE",
            stage: liveState.currentQuestionId ? liveState.stage : "WAITING_ROOM",
            updatedAt: now
          });
          await liveHub.broadcastQuizUpdate(updated.id, "EXAM_STARTED");
        }
        await logAudit({
          req,
          action: "EXAM_STARTED",
          targetType: "QUIZ",
          targetId: quiz.id,
          summary: `Started examination "${quiz.title}" (${quiz.config.mode} mode)`
        });
        res.json({ quiz: updated, readiness });
        return;
      }
      if (action === "PAUSE") {
        if (quiz.status !== "LIVE") {
          res.status(400).json({ error: "Only a live examination can be paused." });
          return;
        }
        const updated = { ...quiz, status: "PAUSED", pausedAt: now, updatedAt: now };
        await repo.saveQuiz(updated);
        if (liveHub && updated.config.mode === "SYNCHRONIZED") {
          const liveState = await liveHub.getOrInitLiveState(updated);
          await repo.saveLiveSession({
            ...liveState,
            status: "PAUSED",
            timerStatus: liveState.timerStatus === "RUNNING" ? "PAUSED" : liveState.timerStatus,
            timerPausedRemainingMs: liveState.timerStatus === "RUNNING" && liveState.questionDeadlineAt ? Math.max(0, liveState.questionDeadlineAt - now) : liveState.timerPausedRemainingMs,
            questionDeadlineAt: null,
            updatedAt: now
          });
          liveHub.clearDeadlineTimer(updated.id);
          await liveHub.broadcastQuizUpdate(updated.id, "EXAM_PAUSED");
        }
        await logAudit({
          req,
          action: "EXAM_PAUSED",
          targetType: "QUIZ",
          targetId: quiz.id,
          summary: `Paused examination "${quiz.title}"`
        });
        res.json({ quiz: updated });
        return;
      }
      if (action === "RESUME") {
        if (quiz.status !== "PAUSED") {
          res.status(400).json({ error: "Only a paused examination can be resumed." });
          return;
        }
        const pauseDuration = quiz.pausedAt ? Math.max(0, now - quiz.pausedAt) : 0;
        const sessions = await repo.listSessionsByQuiz(quiz.id);
        const sessionsToExtend = sessions.filter((s) => s.status === "IN_PROGRESS").map((s) => ({ ...s, deadlineAt: s.deadlineAt + pauseDuration }));
        if (sessionsToExtend.length > 0) {
          await repo.saveSessionsBatch(sessionsToExtend);
        }
        const updated = { ...quiz, status: "LIVE", pausedAt: null, updatedAt: now };
        await repo.saveQuiz(updated);
        if (liveHub && updated.config.mode === "SYNCHRONIZED") {
          const liveState = await liveHub.getOrInitLiveState(updated);
          const shouldResumeTimer = liveState.stage === "QUESTION_LIVE" && !liveState.responsesLocked && liveState.timerPausedRemainingMs !== null;
          const nextState = {
            ...liveState,
            status: "LIVE",
            timerStatus: shouldResumeTimer ? "RUNNING" : liveState.timerStatus,
            questionDeadlineAt: shouldResumeTimer ? now + Math.max(1e3, liveState.timerPausedRemainingMs ?? 5e3) : liveState.questionDeadlineAt,
            timerPausedRemainingMs: shouldResumeTimer ? null : liveState.timerPausedRemainingMs,
            timerTotalPausedMs: liveState.timerTotalPausedMs + pauseDuration,
            updatedAt: now
          };
          await repo.saveLiveSession(nextState);
          liveHub.scheduleDeadlineLock(updated.id, nextState);
          await liveHub.broadcastQuizUpdate(updated.id, "EXAM_RESUMED");
        }
        await logAudit({
          req,
          action: "EXAM_RESUMED",
          targetType: "QUIZ",
          targetId: quiz.id,
          summary: `Resumed examination "${quiz.title}"`
        });
        res.json({ quiz: updated });
        return;
      }
      if (action === "SYNC_NEXT_QUESTION") {
        if (quiz.status !== "LIVE" || quiz.config.mode !== "SYNCHRONIZED") {
          res.status(400).json({ error: "Synchronized question advance is only available for live synchronized exams." });
          return;
        }
        const nextIdx = Math.min(
          Math.max(0, questions.length - 1),
          quiz.config.synchronizedCurrentQuestionIndex + 1
        );
        const updated = {
          ...quiz,
          config: {
            ...quiz.config,
            synchronizedCurrentQuestionIndex: nextIdx,
            synchronizedQuestionStartedAt: now
          },
          updatedAt: now
        };
        await repo.saveQuiz(updated);
        res.json({ quiz: updated });
        return;
      }
      if (action === "END") {
        const sessions = await repo.listSessionsByQuiz(quiz.id);
        const sessionsToSubmit = sessions.filter((s) => s.status === "IN_PROGRESS").map((s) => ({
          ...s,
          status: "AUTO_SUBMITTED",
          autoSubmitted: true,
          submittedAt: now,
          lastActiveAt: now
        }));
        if (sessionsToSubmit.length > 0) {
          await repo.saveSessionsBatch(sessionsToSubmit);
        }
        const updated = {
          ...quiz,
          status: "COMPLETED",
          endedAt: now,
          pausedAt: null,
          updatedAt: now
        };
        await repo.saveQuiz(updated);
        if (liveHub && updated.config.mode === "SYNCHRONIZED") {
          const liveState = await liveHub.getOrInitLiveState(updated);
          liveHub.clearDeadlineTimer(updated.id);
          await repo.saveLiveSession({
            ...liveState,
            status: "ENDED",
            stage: "SESSION_ENDED",
            timerStatus: "LOCKED",
            responsesLocked: true,
            questionDeadlineAt: null,
            timerPausedRemainingMs: null,
            updatedAt: now
          });
          await liveHub.broadcastQuizUpdate(updated.id, "SESSION_ENDED");
        }
        await logAudit({
          req,
          action: "EXAM_ENDED",
          targetType: "QUIZ",
          targetId: quiz.id,
          summary: `Ended examination "${quiz.title}" and auto-submitted open sessions`
        });
        res.json({ quiz: updated });
        return;
      }
      res.status(400).json({ error: "Unsupported examination control action." });
    }
  );
  router.post(
    "/qm/quizzes/:quizId/prepare-results",
    requireAuth,
    requireRole("QUIZ_MASTER", "ADMIN"),
    async (req, res) => {
      const quiz = await assertQuizMasterOrAdminAccess(req, res, req.params.quizId);
      if (!quiz) return;
      const [
        questions,
        answerKeys,
        registrations,
        rawSessions,
        rawResponses,
        liveResponses,
        integritySummaries
      ] = await Promise.all([
        repo.listQuestionsByQuiz(quiz.id),
        repo.listAnswerKeysByQuiz(quiz.id),
        repo.listRegistrationsByQuiz(quiz.id),
        repo.listSessionsByQuiz(quiz.id),
        repo.listResponsesByQuiz(quiz.id),
        repo.listLiveResponsesByQuiz(quiz.id),
        buildIntegritySummariesForQuiz(quiz)
      ]);
      const now = Date.now();
      const activeRegistrations = registrations.filter((r) => r.status === "REGISTERED");
      const totalRegistered = activeRegistrations.length;
      const regByUserId = new Map(activeRegistrations.map((r) => [r.userId, r]));
      const sessions = [...rawSessions];
      const sessionByUserId = new Map(sessions.map((s) => [s.userId, s]));
      const synthesizedSessions = [];
      for (const lr of liveResponses) {
        if (!sessionByUserId.has(lr.userId)) {
          const reg = regByUserId.get(lr.userId);
          const synthetic = {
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
            status: "AUTO_SUBMITTED",
            deviceInfo: {
              viewportWidth: 0,
              viewportHeight: 0,
              isTabletSuspected: false,
              fullscreenSupported: false
            }
          };
          sessions.push(synthetic);
          sessionByUserId.set(lr.userId, synthetic);
          synthesizedSessions.push(synthetic);
        }
      }
      const closedOpenSessions = [];
      if (quiz.status === "COMPLETED" || quiz.endedAt !== null) {
        for (let i = 0; i < sessions.length; i += 1) {
          if (sessions[i].status === "IN_PROGRESS") {
            const closed = {
              ...sessions[i],
              status: "AUTO_SUBMITTED",
              autoSubmitted: true,
              submittedAt: quiz.endedAt ?? now,
              lastActiveAt: now
            };
            sessions[i] = closed;
            closedOpenSessions.push(closed);
          }
        }
      }
      if (synthesizedSessions.length > 0 || closedOpenSessions.length > 0) {
        await repo.saveSessionsBatch([...synthesizedSessions, ...closedOpenSessions]);
      }
      const responseBySessionAndQ = /* @__PURE__ */ new Map();
      for (const r of rawResponses) {
        const key = `${r.sessionId}_${r.questionId}`;
        const existing = responseBySessionAndQ.get(key);
        if (!existing || r.updatedAt >= existing.updatedAt) {
          responseBySessionAndQ.set(key, r);
        }
      }
      const liveResponseByUserAndQ = /* @__PURE__ */ new Map();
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
            idempotencyKey: lr.idempotencyKey,
            updatedAt: lr.submittedAt
          });
        }
      }
      const mergedResponses = Array.from(responseBySessionAndQ.values());
      const userIdsWithResponses = new Set(mergedResponses.map((r) => r.userId));
      const sessionsToEvaluate = sessions.filter(
        (s) => s.status !== "IN_PROGRESS" || userIdsWithResponses.has(s.userId)
      );
      const riskBySessionId = new Map(integritySummaries.map((s) => [s.sessionId, s.riskLevel]));
      const evaluations = [];
      const gradedResponsesToSave = [];
      const questionMarksById = new Map(
        questions.map((q) => [
          q.id,
          q.marks > 0 ? q.marks : quiz.config.scoring.defaultCorrectMarks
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
          defaultQuestionTimerSeconds: quiz.config.defaultQuestionTimerSeconds
        });
        if (quiz.config.mode === "SYNCHRONIZED" && quiz.config.scoring.timeBonusEnabled && liveResponses.length > 0) {
          let adjustedRawTotal = 0;
          for (const gr of ev.gradedResponses) {
            const lr = liveResponseByUserAndQ.get(`${session.userId}_${gr.questionId}`);
            const qMax = questionMarksById.get(gr.questionId) ?? quiz.config.scoring.defaultCorrectMarks;
            if (lr && gr.isCorrect && lr.isCorrect && lr.maxMarks === qMax) {
              gr.awardedMarks = lr.awardedMarks;
            }
            adjustedRawTotal += gr.awardedMarks;
          }
          let clamped = Math.round(adjustedRawTotal * 100) / 100;
          if (quiz.config.scoring.minScoreLimit !== null && quiz.config.scoring.minScoreLimit !== void 0) {
            clamped = Math.max(quiz.config.scoring.minScoreLimit, clamped);
          }
          if (quiz.config.scoring.maxScoreLimit !== null && quiz.config.scoring.maxScoreLimit !== void 0) {
            clamped = Math.min(quiz.config.scoring.maxScoreLimit, clamped);
          }
          ev.totalScore = Math.round(clamped * 100) / 100;
        }
        gradedResponsesToSave.push(...ev.gradedResponses);
        evaluations.push({
          ...ev,
          integrityRiskLevel: riskBySessionId.get(session.id) ?? "NORMAL"
        });
      }
      if (gradedResponsesToSave.length > 0) {
        await repo.saveResponsesBatch(gradedResponsesToSave);
      }
      const leaderboard = buildRankedLeaderboard(evaluations, quiz.config.tieBreakers);
      const scores = leaderboard.map((e) => e.totalScore);
      const avg = scores.length > 0 ? Math.round(scores.reduce((sum, s) => sum + s, 0) / scores.length * 100) / 100 : 0;
      const report = {
        id: quiz.id,
        quizId: quiz.id,
        quizTitle: quiz.title,
        preparedBy: req.user.id,
        preparedByName: req.user.fullName,
        preparedAt: now,
        totalRegistered,
        totalStarted: sessions.length,
        totalSubmitted: sessionsToEvaluate.length,
        averageScore: avg,
        highestScore: scores.length > 0 ? Math.max(...scores) : 0,
        lowestScore: scores.length > 0 ? Math.min(...scores) : 0,
        flaggedSessionsCount: integritySummaries.filter((s) => s.flaggedForHumanReview).length,
        leaderboard,
        approvalStatus: "AWAITING_APPROVAL"
      };
      const updatedQuiz = {
        ...quiz,
        resultApprovalStatus: "AWAITING_APPROVAL",
        resultRejectionReason: void 0,
        updatedAt: now
      };
      await repo.saveQuizReportAndQuiz(report, updatedQuiz);
      await logAudit({
        req,
        action: "RESULTS_PREPARED",
        targetType: "REPORT",
        targetId: quiz.id,
        summary: `Prepared server-scored results for "${quiz.title}" (${sessionsToEvaluate.length} participants ranked) for Administrator approval`
      });
      res.json({ report, quiz: updatedQuiz });
    }
  );
  router.get(
    "/qm/quizzes/:quizId/results/export.csv",
    requireAuth,
    requireRole("QUIZ_MASTER", "ADMIN"),
    async (req, res) => {
      const quiz = await assertQuizMasterOrAdminAccess(req, res, req.params.quizId);
      if (!quiz) return;
      const [report, registrations, sessions, questions] = await Promise.all([
        repo.getQuizReport(quiz.id),
        repo.listRegistrationsByQuiz(quiz.id),
        repo.listSessionsByQuiz(quiz.id),
        repo.listQuestionsByQuiz(quiz.id)
      ]);
      if (!report) {
        res.status(400).json({
          error: "No generated results report found for this quiz yet. Generate results first."
        });
        return;
      }
      const activeRegistrations = registrations.filter((r) => r.status === "REGISTERED");
      const regByUserId = new Map(activeRegistrations.map((r) => [r.userId, r]));
      const regByParticipantId = new Map(activeRegistrations.map((r) => [r.participantId, r]));
      const sessionById = new Map(sessions.map((s) => [s.id, s]));
      const totalQuestions = questions.length;
      const maxPossibleScore = report.leaderboard[0]?.maxPossibleScore ?? Math.round(
        questions.reduce(
          (sum, q) => sum + (q.marks > 0 ? q.marks : quiz.config.scoring.defaultCorrectMarks),
          0
        ) * 100
      ) / 100;
      const rankedUserIds = /* @__PURE__ */ new Set();
      const rankedParticipantIds = /* @__PURE__ */ new Set();
      const rankedRows = report.leaderboard.map((entry) => {
        const sess = sessionById.get(entry.sessionId);
        if (sess?.userId) rankedUserIds.add(sess.userId);
        rankedParticipantIds.add(entry.participantId);
        const reg = (sess?.userId ? regByUserId.get(sess.userId) : void 0) ?? regByParticipantId.get(entry.participantId);
        const statusLabel = sess?.status === "AUTO_SUBMITTED" ? "Auto-Submitted" : sess?.status === "IN_PROGRESS" ? "In Progress" : "Submitted";
        const pct = entry.maxPossibleScore > 0 ? Math.round(entry.totalScore / entry.maxPossibleScore * 1e4) / 100 : 0;
        return [
          entry.rank,
          entry.participantId,
          entry.participantName,
          reg?.email ?? "",
          reg?.mobileNumber ?? "",
          entry.college,
          entry.batchYear,
          reg?.state ?? "",
          reg?.studentId ?? "",
          statusLabel,
          entry.totalScore,
          entry.maxPossibleScore,
          pct,
          entry.correctCount,
          entry.incorrectCount,
          entry.unansweredCount,
          (entry.totalResponseTimeMs / 1e3).toFixed(2),
          entry.submittedAt ? new Date(entry.submittedAt).toISOString() : "",
          entry.integrityRiskLevel
        ];
      });
      const unattemptedRegs = activeRegistrations.filter((r) => !rankedUserIds.has(r.userId) && !rankedParticipantIds.has(r.participantId)).sort(
        (a, b) => a.fullName.localeCompare(b.fullName) || a.participantId.localeCompare(b.participantId)
      );
      const unattemptedRows = unattemptedRegs.map((r) => [
        "Not Attempted",
        r.participantId,
        r.fullName,
        r.email,
        r.mobileNumber,
        r.college,
        r.batchYear,
        r.state,
        r.studentId ?? "",
        "Not Attempted",
        0,
        maxPossibleScore,
        0,
        0,
        0,
        totalQuestions,
        "0.00",
        "",
        "N/A"
      ]);
      const csv = generateCsv(
        [
          "Rank",
          "Participant ID",
          "Full Name",
          "Email",
          "Mobile Number",
          "College",
          "Batch Year",
          "State",
          "Student ID",
          "Participation Status",
          "Score",
          "Max Possible Score",
          "Score (%)",
          "Correct",
          "Incorrect",
          "Unanswered",
          "Total Response Time (s)",
          "Submitted At (ISO)",
          "Integrity Risk"
        ],
        [...rankedRows, ...unattemptedRows]
      );
      const safeSlug = quiz.title.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 48) || quiz.id;
      res.setHeader("Content-Type", "text/csv; charset=utf-8");
      res.setHeader(
        "Content-Disposition",
        `attachment; filename="imamsn-2026-results-${safeSlug}.csv"`
      );
      res.send(csv);
    }
  );
  router.get("/qm/question-bank", requireAuth, requireRole("QUIZ_MASTER", "ADMIN"), async (req, res) => {
    const subject = typeof req.query.subject === "string" ? req.query.subject.trim() : "";
    const category = typeof req.query.category === "string" ? req.query.category.trim() : "";
    const search = typeof req.query.search === "string" ? req.query.search.trim().toLowerCase() : "";
    const rawLimit = Number(req.query.limit);
    const limit = Number.isFinite(rawLimit) && rawLimit > 0 ? Math.min(200, Math.floor(rawLimit)) : 25;
    const cursor = typeof req.query.cursor === "string" && req.query.cursor.trim() ? req.query.cursor.trim() : null;
    if (!search) {
      const page2 = await repo.listQuestionBankPage({
        ownerId: req.user.id,
        isAdmin: req.user.role === "ADMIN",
        subject: subject || void 0,
        category: category || void 0,
        limit,
        cursor
      });
      res.json(page2);
      return;
    }
    const page = await repo.listQuestionBankPage({
      ownerId: req.user.id,
      isAdmin: req.user.role === "ADMIN",
      subject: subject || void 0,
      category: category || void 0,
      limit: 200,
      cursor: null
    });
    const matched = page.items.filter(
      (item) => item.stem.toLowerCase().includes(search) || item.subject.toLowerCase().includes(search) || item.category.toLowerCase().includes(search)
    );
    res.json({
      items: matched.slice(0, limit),
      nextCursor: null,
      hasMore: false
    });
  });
  router.post("/qm/question-bank", requireAuth, requireRole("QUIZ_MASTER", "ADMIN"), async (req, res) => {
    const {
      subject,
      category,
      stem,
      options,
      correctOptionIndex,
      explanation,
      imageUrl,
      defaultMarks,
      defaultTimerSeconds,
      isSharedWithCouncil
    } = req.body ?? {};
    if (typeof stem !== "string" || stem.trim().length < 3) {
      res.status(400).json({ error: "Question stem is required." });
      return;
    }
    if (!Array.isArray(options) || options.length < 2) {
      res.status(400).json({ error: "Provide at least 2 options." });
      return;
    }
    const cleanOptions = options.map((o) => typeof o === "string" ? o.trim() : "");
    if (cleanOptions.some((o) => !o)) {
      res.status(400).json({ error: "All options must be non-empty." });
      return;
    }
    const correctIdx = Number(correctOptionIndex);
    if (!Number.isInteger(correctIdx) || correctIdx < 0 || correctIdx >= cleanOptions.length) {
      res.status(400).json({ error: "Invalid correct option index." });
      return;
    }
    let safeImageUrl;
    if (typeof imageUrl === "string" && imageUrl.trim()) {
      const parsed = parseAndValidateFlyerUrl(imageUrl);
      if (!parsed.isValid) {
        res.status(400).json({ error: parsed.error ?? "Invalid image URL." });
        return;
      }
      safeImageUrl = parsed.displayUrl;
    }
    const now = Date.now();
    const item = {
      id: genId2("qb"),
      subject: typeof subject === "string" && subject.trim() ? subject.trim() : "General Medicine",
      category: typeof category === "string" && category.trim() ? category.trim() : "Clinical",
      stem: stem.trim(),
      options: cleanOptions,
      correctOptionIndex: correctIdx,
      explanation: typeof explanation === "string" ? explanation.trim() : "",
      imageUrl: safeImageUrl,
      defaultMarks: Number(defaultMarks) > 0 ? Number(defaultMarks) : 4,
      defaultTimerSeconds: Number(defaultTimerSeconds) >= 10 ? Math.floor(Number(defaultTimerSeconds)) : 45,
      ownerId: req.user.id,
      ownerName: req.user.fullName,
      isSharedWithCouncil: Boolean(isSharedWithCouncil),
      createdAt: now,
      updatedAt: now
    };
    await repo.saveQuestionBankItem(item);
    res.status(201).json(item);
  });
  router.delete(
    "/qm/question-bank/:itemId",
    requireAuth,
    requireRole("QUIZ_MASTER", "ADMIN"),
    async (req, res) => {
      const item = await repo.getQuestionBankItem(req.params.itemId);
      if (!item) {
        res.status(404).json({ error: "Question bank item not found." });
        return;
      }
      if (req.user.role !== "ADMIN" && item.ownerId !== req.user.id) {
        res.status(403).json({ error: "Only the question owner or Administrator can delete this bank item." });
        return;
      }
      await repo.deleteQuestionBankItem(item.id);
      res.json({ deleted: true, id: item.id });
    }
  );
  router.post(
    "/qm/question-bank/import",
    requireAuth,
    requireRole("QUIZ_MASTER", "ADMIN"),
    async (req, res) => {
      const items = req.body?.items;
      if (!Array.isArray(items) || items.length === 0 || items.length > 200) {
        res.status(400).json({ error: "Provide a JSON array of 1 to 200 question items." });
        return;
      }
      const created = [];
      const now = Date.now();
      for (const raw of items) {
        if (!raw || typeof raw.stem !== "string" || raw.stem.trim().length < 3 || !Array.isArray(raw.options) || raw.options.length < 2) {
          continue;
        }
        const cleanOptions = raw.options.map((o) => typeof o === "string" ? o.trim() : "");
        if (cleanOptions.some((o) => !o)) continue;
        const idx = Number(raw.correctOptionIndex);
        if (!Number.isInteger(idx) || idx < 0 || idx >= cleanOptions.length) continue;
        const item = {
          id: genId2("qb"),
          subject: typeof raw.subject === "string" && raw.subject.trim() ? raw.subject.trim() : "General",
          category: typeof raw.category === "string" && raw.category.trim() ? raw.category.trim() : "Imported",
          stem: raw.stem.trim(),
          options: cleanOptions,
          correctOptionIndex: idx,
          explanation: typeof raw.explanation === "string" ? raw.explanation.trim() : "",
          defaultMarks: Number(raw.defaultMarks) > 0 ? Number(raw.defaultMarks) : 4,
          defaultTimerSeconds: Number(raw.defaultTimerSeconds) >= 10 ? Math.floor(Number(raw.defaultTimerSeconds)) : 45,
          ownerId: req.user.id,
          ownerName: req.user.fullName,
          isSharedWithCouncil: Boolean(raw.isSharedWithCouncil),
          createdAt: now,
          updatedAt: now
        };
        created.push(item);
      }
      if (created.length > 0) {
        await repo.saveQuestionBankItemsBatch(created);
      }
      res.status(201).json({ importedCount: created.length, items: created });
    }
  );
  router.post(
    "/qm/quizzes/:quizId/import-from-bank",
    requireAuth,
    requireRole("QUIZ_MASTER", "ADMIN"),
    async (req, res) => {
      const quiz = await assertQuizMasterOrAdminAccess(req, res, req.params.quizId);
      if (!quiz) return;
      const bankIds = Array.isArray(req.body?.bankItemIds) ? req.body.bankItemIds : [];
      if (bankIds.length === 0) {
        res.status(400).json({ error: "Select at least one question from the Question Bank." });
        return;
      }
      const [existingCount, bankItems] = await Promise.all([
        repo.countQuestionsByQuiz(quiz.id),
        Promise.all(bankIds.map((bid) => repo.getQuestionBankItem(bid)))
      ]);
      let nextOrder = existingCount;
      const now = Date.now();
      const newQuestions = [];
      const newKeys = [];
      for (const item of bankItems) {
        if (!item) continue;
        const canAccess = req.user.role === "ADMIN" || item.ownerId === req.user.id || item.isSharedWithCouncil;
        if (!canAccess) continue;
        const questionId = genId2("q");
        newQuestions.push({
          id: questionId,
          quizId: quiz.id,
          orderIndex: nextOrder,
          stem: item.stem,
          options: [...item.options],
          imageUrl: item.imageUrl,
          marks: item.defaultMarks,
          timerSeconds: item.defaultTimerSeconds,
          category: item.category,
          createdBy: req.user.id,
          createdAt: now,
          updatedAt: now
        });
        newKeys.push({
          id: questionId,
          quizId: quiz.id,
          questionId,
          correctOptionIndex: item.correctOptionIndex,
          explanation: item.explanation,
          updatedBy: req.user.id,
          updatedAt: now
        });
        nextOrder += 1;
      }
      if (newQuestions.length > 0) {
        await repo.saveQuestionsWithKeysBatch(newQuestions, newKeys, {
          quizId: quiz.id,
          questionCount: existingCount + newQuestions.length
        });
      }
      res.status(201).json({
        importedCount: newQuestions.length,
        questions: await combineQuestionsWithKeys(quiz.id)
      });
    }
  );
  const buildEnrichedParticipantQuizzes = async (req, maxQuizzes = 60) => {
    const [publishedPage, myRegs, mySessions] = await Promise.all([
      repo.listPublishedQuizzesPage({ limit: maxQuizzes }),
      req.user ? repo.listRegistrationsByUser(req.user.id) : Promise.resolve([]),
      req.user ? repo.listSessionsByUser(req.user.id) : Promise.resolve([])
    ]);
    const regCountEntries = await Promise.all(
      publishedPage.items.map(async (q) => {
        const count = typeof q.registeredCount === "number" ? q.registeredCount : await repo.countRegistrationsByQuiz(q.id);
        return [q.id, count];
      })
    );
    const regCountByQuiz = new Map(regCountEntries);
    const myRegByQuiz = new Map(myRegs.map((r) => [r.quizId, r]));
    const mySessionByQuiz = new Map(mySessions.map((s) => [s.quizId, s]));
    return publishedPage.items.map((q) => {
      const reg = myRegByQuiz.get(q.id);
      const session = mySessionByQuiz.get(q.id);
      return {
        ...q,
        registrationCount: regCountByQuiz.get(q.id) ?? 0,
        isRegistered: Boolean(reg && reg.status === "REGISTERED"),
        myRegistration: reg ?? null,
        mySessionStatus: session?.status ?? null,
        resultsPublished: q.resultApprovalStatus === "APPROVED_PUBLISHED"
      };
    });
  };
  router.get("/participant/quizzes", optionalAuth, async (req, res) => {
    const visible = await buildEnrichedParticipantQuizzes(req, 60);
    res.json(visible);
  });
  router.get("/participant/quizzes/feed", optionalAuth, async (req, res) => {
    const rawUpcomingLimit = Number(req.query.upcomingLimit);
    const rawPreviousLimit = Number(req.query.previousLimit);
    const seeAllUpcoming = req.query.seeAllUpcoming === "true";
    const seeAllPrevious = req.query.seeAllPrevious === "true";
    const upcomingLimit = seeAllUpcoming ? 100 : Number.isFinite(rawUpcomingLimit) && rawUpcomingLimit > 0 ? Math.floor(rawUpcomingLimit) : 6;
    const previousLimit = seeAllPrevious ? 100 : Number.isFinite(rawPreviousLimit) && rawPreviousLimit > 0 ? Math.floor(rawPreviousLimit) : 6;
    const maxFetch = seeAllUpcoming || seeAllPrevious ? 200 : 50;
    const enriched = await buildEnrichedParticipantQuizzes(req, maxFetch);
    const feed = buildParticipantQuizFeed(enriched, {
      upcomingLimit,
      previousLimit
    });
    res.json(feed);
  });
  router.post(
    "/participant/quizzes/:quizId/register",
    requireAuth,
    requireRole("PARTICIPANT"),
    async (req, res) => {
      const quiz = await repo.getQuizById(req.params.quizId);
      if (!quiz) {
        res.status(404).json({ error: "Quiz event not found." });
        return;
      }
      if (!["PUBLISHED", "READY", "LIVE"].includes(quiz.status) || !quiz.registrationOpen) {
        res.status(400).json({ error: "Registrations are currently closed for this quiz event." });
        return;
      }
      const existingReg = await repo.getRegistration(quiz.id, req.user.id);
      if (existingReg && existingReg.status === "REGISTERED") {
        res.status(409).json({ error: "You are already registered for this examination." });
        return;
      }
      const currentRegCount = typeof quiz.registeredCount === "number" ? quiz.registeredCount : await repo.countRegistrationsByQuiz(quiz.id);
      if (currentRegCount >= quiz.participantCapacity) {
        res.status(400).json({ error: "This examination has reached its maximum participant capacity." });
        return;
      }
      const profile = await repo.getParticipantById(req.user.id);
      if (!profile) {
        res.status(400).json({ error: "Participant profile not found." });
        return;
      }
      const reg = {
        id: `${quiz.id}_${req.user.id}`,
        quizId: quiz.id,
        userId: req.user.id,
        participantId: profile.participantId,
        fullName: profile.fullName,
        email: profile.email,
        mobileNumber: profile.mobileNumber,
        college: profile.college,
        batchYear: profile.batchYear,
        state: profile.state,
        studentId: profile.studentId,
        status: "REGISTERED",
        registeredAt: Date.now()
      };
      await repo.registerParticipantForQuiz(reg);
      res.status(201).json(reg);
    }
  );
  const buildParticipantQuestions = (questions, session) => {
    const qById = new Map(questions.map((q) => [q.id, q]));
    return session.questionOrder.map((qid) => qById.get(qid)).filter((q) => Boolean(q)).map((q) => {
      const permutation = session.optionMaps[q.id] ?? q.options.map((_, i) => i);
      const displayOptions = permutation.map((origIdx) => q.options[origIdx]);
      return {
        id: q.id,
        stem: q.stem,
        options: displayOptions,
        imageUrl: q.imageUrl,
        marks: q.marks,
        timerSeconds: q.timerSeconds,
        category: q.category
      };
    });
  };
  router.post(
    "/exam/:quizId/start",
    requireAuth,
    requireRole("PARTICIPANT"),
    async (req, res) => {
      const quiz = await repo.getQuizById(req.params.quizId);
      if (!quiz) {
        res.status(404).json({ error: "Examination not found." });
        return;
      }
      if (quiz.status !== "LIVE" && quiz.status !== "PAUSED") {
        res.status(400).json({
          error: `This examination is not currently live (status: ${quiz.status}).`
        });
        return;
      }
      const reg = await repo.getRegistration(quiz.id, req.user.id);
      if (!reg || reg.status !== "REGISTERED") {
        res.status(403).json({
          error: "You must register for this event before entering the examination."
        });
        return;
      }
      const questions = await repo.listQuestionsByQuiz(quiz.id);
      if (questions.length === 0) {
        res.status(400).json({ error: "This examination has no configured questions." });
        return;
      }
      const now = Date.now();
      let session = await repo.getSessionByQuizAndUser(quiz.id, req.user.id);
      if (session && session.status !== "IN_PROGRESS") {
        res.status(409).json({
          error: "Your examination has already been submitted. Duplicate attempts are not permitted.",
          session
        });
        return;
      }
      if (!session) {
        const baseIds = questions.map((q) => q.id);
        const questionOrder = quiz.config.mode === "INDIVIDUAL" && quiz.config.randomizeQuestions ? shuffleArray(baseIds) : baseIds;
        const optionMaps = {};
        for (const q of questions) {
          const indices = q.options.map((_, i) => i);
          optionMaps[q.id] = quiz.config.randomizeOptions ? shuffleArray(indices) : indices;
        }
        const firstQId = questionOrder[0];
        const viewportWidth = Number(req.body?.viewportWidth) || 0;
        const viewportHeight = Number(req.body?.viewportHeight) || 0;
        session = {
          id: genId2("sess"),
          quizId: quiz.id,
          userId: req.user.id,
          participantId: reg.participantId,
          participantName: reg.fullName,
          college: reg.college,
          batchYear: reg.batchYear,
          questionOrder,
          optionMaps,
          startedAt: now,
          deadlineAt: now + quiz.config.totalDurationSeconds * 1e3,
          lastActiveAt: now,
          currentQuestionIndex: 0,
          questionOpenedAt: firstQId ? { [firstQId]: now } : {},
          submittedAt: null,
          autoSubmitted: false,
          status: "IN_PROGRESS",
          deviceInfo: {
            viewportWidth,
            viewportHeight,
            isTabletSuspected: Boolean(req.body?.isTabletSuspected),
            fullscreenSupported: Boolean(req.body?.fullscreenSupported)
          }
        };
        await repo.saveSession(session);
      } else {
        session = { ...session, lastActiveAt: now };
        await repo.saveSession(session);
      }
      if (now >= session.deadlineAt && quiz.config.autoSubmitOnDeadline) {
        session = {
          ...session,
          status: "AUTO_SUBMITTED",
          autoSubmitted: true,
          submittedAt: session.deadlineAt,
          lastActiveAt: now
        };
        await repo.saveSession(session);
        res.status(409).json({
          error: "Examination time has expired and your responses have been auto-submitted.",
          session
        });
        return;
      }
      const existingResponses = await repo.listResponsesBySession(session.id);
      const savedDisplaySelections = {};
      for (const r of existingResponses) {
        if (r.selectedOriginalOptionIndex === null) continue;
        const perm = session.optionMaps[r.questionId];
        const displayIdx = perm ? perm.indexOf(r.selectedOriginalOptionIndex) : r.selectedOriginalOptionIndex;
        if (displayIdx >= 0) {
          savedDisplaySelections[r.questionId] = displayIdx;
        }
      }
      const events = await repo.listIntegrityEventsBySession(session.id);
      const integritySummary = evaluateIntegritySummary({
        sessionId: session.id,
        quizId: quiz.id,
        participantId: session.participantId,
        participantName: session.participantName,
        college: session.college,
        events,
        policy: quiz.config.integrityPolicy
      });
      res.json({
        serverNow: now,
        quiz: {
          id: quiz.id,
          title: quiz.title,
          status: quiz.status,
          instructions: quiz.instructions,
          config: quiz.config
        },
        session,
        questions: buildParticipantQuestions(questions, session),
        savedDisplaySelections,
        integrityRiskLevel: integritySummary.riskLevel
      });
    }
  );
  router.get(
    "/exam/:quizId/state",
    requireAuth,
    requireRole("PARTICIPANT"),
    async (req, res) => {
      const quiz = await repo.getQuizById(req.params.quizId);
      const session = await repo.getSessionByQuizAndUser(req.params.quizId, req.user.id);
      if (!quiz || !session) {
        res.status(404).json({ error: "Active examination session not found." });
        return;
      }
      const now = Date.now();
      let currentSession = session;
      if (currentSession.status === "IN_PROGRESS" && (quiz.status === "COMPLETED" || now >= currentSession.deadlineAt && quiz.config.autoSubmitOnDeadline)) {
        currentSession = {
          ...currentSession,
          status: "AUTO_SUBMITTED",
          autoSubmitted: true,
          submittedAt: Math.min(now, currentSession.deadlineAt),
          lastActiveAt: now
        };
        await repo.saveSession(currentSession);
      }
      res.json({
        serverNow: now,
        quizStatus: quiz.status,
        sessionStatus: currentSession.status,
        deadlineAt: currentSession.deadlineAt,
        synchronizedCurrentQuestionIndex: quiz.config.synchronizedCurrentQuestionIndex,
        synchronizedQuestionStartedAt: quiz.config.synchronizedQuestionStartedAt
      });
    }
  );
  router.post(
    "/exam/:quizId/open-question",
    requireAuth,
    requireRole("PARTICIPANT"),
    async (req, res) => {
      const session = await repo.getSessionByQuizAndUser(req.params.quizId, req.user.id);
      if (!session || session.status !== "IN_PROGRESS") {
        res.status(400).json({ error: "Examination session is not active." });
        return;
      }
      const questionId = typeof req.body?.questionId === "string" ? req.body.questionId : "";
      const qIndex = session.questionOrder.indexOf(questionId);
      if (qIndex === -1) {
        res.status(400).json({ error: "Question does not belong to this session." });
        return;
      }
      const now = Date.now();
      const openedAt = { ...session.questionOpenedAt };
      if (!openedAt[questionId]) {
        openedAt[questionId] = now;
      }
      const updated = {
        ...session,
        currentQuestionIndex: qIndex,
        questionOpenedAt: openedAt,
        lastActiveAt: now
      };
      await repo.saveSession(updated);
      res.json({
        serverNow: now,
        questionId,
        openedAt: openedAt[questionId]
      });
    }
  );
  router.post(
    "/exam/:quizId/respond",
    requireAuth,
    requireRole("PARTICIPANT"),
    async (req, res) => {
      const quiz = await repo.getQuizById(req.params.quizId);
      const session = await repo.getSessionByQuizAndUser(req.params.quizId, req.user.id);
      if (!quiz || !session) {
        res.status(404).json({ error: "Examination session not found." });
        return;
      }
      if (quiz.status !== "LIVE") {
        res.status(400).json({ error: `Examination is currently ${quiz.status.toLowerCase()}.` });
        return;
      }
      if (session.status !== "IN_PROGRESS") {
        res.status(409).json({ error: "Examination has already been submitted." });
        return;
      }
      const now = Date.now();
      if (now > session.deadlineAt + 2e3) {
        await repo.saveSession({
          ...session,
          status: "AUTO_SUBMITTED",
          autoSubmitted: true,
          submittedAt: session.deadlineAt,
          lastActiveAt: now
        });
        res.status(409).json({ error: "Examination deadline passed. Session auto-submitted." });
        return;
      }
      const { questionId, selectedDisplayOptionIndex, idempotencyKey } = req.body ?? {};
      if (typeof questionId !== "string" || !session.questionOrder.includes(questionId)) {
        res.status(400).json({ error: "Invalid question identifier." });
        return;
      }
      const question = await repo.getQuestionById(questionId);
      if (!question || question.quizId !== quiz.id) {
        res.status(404).json({ error: "Question not found." });
        return;
      }
      const displayIdx = Number(selectedDisplayOptionIndex);
      const permutation = session.optionMaps[questionId] ?? question.options.map((_, i) => i);
      if (!Number.isInteger(displayIdx) || displayIdx < 0 || displayIdx >= permutation.length) {
        res.status(400).json({ error: "Invalid option selection." });
        return;
      }
      const selectedOriginalOptionIndex = permutation[displayIdx];
      const deliveredAt = quiz.config.mode === "SYNCHRONIZED" && quiz.config.synchronizedQuestionStartedAt ? quiz.config.synchronizedQuestionStartedAt : session.questionOpenedAt[questionId] ?? session.startedAt;
      const responseTimeMs = Math.max(0, now - deliveredAt);
      const recordId = `${session.id}_${questionId}`;
      const record = {
        id: recordId,
        quizId: quiz.id,
        sessionId: session.id,
        userId: req.user.id,
        participantId: session.participantId,
        questionId,
        selectedOriginalOptionIndex,
        deliveredAt,
        answeredAt: now,
        responseTimeMs,
        idempotencyKey: typeof idempotencyKey === "string" ? idempotencyKey : void 0,
        updatedAt: now
      };
      await repo.saveResponse(record);
      await repo.saveSession({
        ...session,
        lastActiveAt: now,
        questionOpenedAt: {
          ...session.questionOpenedAt,
          [questionId]: deliveredAt
        }
      });
      res.json({
        saved: true,
        questionId,
        selectedDisplayOptionIndex: displayIdx,
        serverRecordedAt: now
      });
    }
  );
  router.post(
    "/exam/:quizId/submit",
    requireAuth,
    requireRole("PARTICIPANT"),
    async (req, res) => {
      const quiz = await repo.getQuizById(req.params.quizId);
      const session = await repo.getSessionByQuizAndUser(req.params.quizId, req.user.id);
      if (!quiz || !session) {
        res.status(404).json({ error: "Examination session not found." });
        return;
      }
      if (session.status !== "IN_PROGRESS") {
        const responses2 = await repo.listResponsesBySession(session.id);
        res.json({
          alreadySubmitted: true,
          session,
          answeredCount: responses2.length,
          totalQuestions: session.questionOrder.length
        });
        return;
      }
      const now = Date.now();
      const autoSubmitted = Boolean(req.body?.autoSubmitted) || now >= session.deadlineAt;
      const submittedSession = {
        ...session,
        status: autoSubmitted ? "AUTO_SUBMITTED" : "SUBMITTED",
        autoSubmitted,
        submittedAt: now,
        lastActiveAt: now
      };
      await repo.saveSession(submittedSession);
      const responses = await repo.listResponsesBySession(session.id);
      res.json({
        alreadySubmitted: false,
        session: submittedSession,
        answeredCount: responses.length,
        totalQuestions: session.questionOrder.length
      });
    }
  );
  router.post(
    "/integrity/events",
    requireAuth,
    requireRole("PARTICIPANT"),
    async (req, res) => {
      const { sessionId, quizId, eventType, questionId, interruptionDurationMs, clientTimestamp, metadata } = req.body ?? {};
      if (typeof sessionId !== "string" || typeof quizId !== "string") {
        res.status(400).json({ error: "sessionId and quizId are required." });
        return;
      }
      if (!VALID_INTEGRITY_TYPES.has(eventType)) {
        res.status(400).json({ error: "Unsupported integrity event type." });
        return;
      }
      const [session, quiz] = await Promise.all([
        repo.getSessionById(sessionId),
        repo.getQuizById(quizId)
      ]);
      if (!session || !quiz || session.userId !== req.user.id || session.quizId !== quiz.id) {
        res.status(403).json({ error: "Invalid session for integrity logging." });
        return;
      }
      if (session.status !== "IN_PROGRESS") {
        res.json({ logged: false, reason: "Session already completed." });
        return;
      }
      const now = Date.now();
      const existingEvents = await repo.listIntegrityEventsBySession(session.id);
      const debounced = shouldDebounceEvent(
        existingEvents,
        eventType,
        now,
        quiz.config.integrityPolicy.debounceWindowMs
      );
      if (!debounced) {
        const sanitizedMeta = {};
        if (metadata && typeof metadata === "object") {
          for (const [k, v] of Object.entries(metadata).slice(0, 12)) {
            if (typeof v === "string") {
              sanitizedMeta[k] = v.slice(0, 120);
            } else if (typeof v === "number" || typeof v === "boolean") {
              sanitizedMeta[k] = v;
            } else if (v === null) {
              sanitizedMeta[k] = null;
            }
          }
        }
        const eventRecord = {
          id: genId2("int"),
          participantId: session.participantId,
          userId: req.user.id,
          quizId: quiz.id,
          sessionId: session.id,
          eventType,
          timestamp: now,
          clientTimestamp: typeof clientTimestamp === "number" ? clientTimestamp : now,
          questionId: typeof questionId === "string" ? questionId : void 0,
          interruptionDurationMs: typeof interruptionDurationMs === "number" && interruptionDurationMs >= 0 ? Math.min(interruptionDurationMs, 36e5) : 0,
          severity: classifyEventSeverity(eventType),
          metadata: sanitizedMeta
        };
        await repo.saveIntegrityEvent(eventRecord);
        existingEvents.push(eventRecord);
      }
      const summary = evaluateIntegritySummary({
        sessionId: session.id,
        quizId: quiz.id,
        participantId: session.participantId,
        participantName: session.participantName,
        college: session.college,
        events: existingEvents,
        policy: quiz.config.integrityPolicy
      });
      res.json({
        logged: !debounced,
        debounced,
        riskLevel: summary.riskLevel,
        totalEvents: summary.totalEvents
      });
    }
  );
  router.get(
    "/participant/quizzes/:quizId/results",
    requireAuth,
    requireRole("PARTICIPANT"),
    async (req, res) => {
      const quiz = await repo.getQuizById(req.params.quizId);
      if (!quiz) {
        res.status(404).json({ error: "Quiz event not found." });
        return;
      }
      const report = await repo.getQuizReport(quiz.id);
      const session = await repo.getSessionByQuizAndUser(quiz.id, req.user.id);
      if (quiz.resultApprovalStatus !== "APPROVED_PUBLISHED" || !report || report.approvalStatus !== "APPROVED_PUBLISHED") {
        res.status(403).json({
          error: "Results have not been approved and published by the Administrator yet.",
          approvalStatus: quiz.resultApprovalStatus
        });
        return;
      }
      const myEntry = session ? report.leaderboard.find((e) => e.sessionId === session.id) ?? null : null;
      let answerReview = null;
      if (session && (quiz.config.answerDisclosurePolicy === "AFTER_RESULT_APPROVAL" || quiz.config.answerDisclosurePolicy === "IMMEDIATE_AFTER_SUBMISSION")) {
        const [questionsWithKeys, responses] = await Promise.all([
          combineQuestionsWithKeys(quiz.id),
          repo.listResponsesBySession(session.id)
        ]);
        const respByQ = new Map(responses.map((r) => [r.questionId, r]));
        answerReview = questionsWithKeys.map((q) => {
          const r = respByQ.get(q.id);
          return {
            questionId: q.id,
            stem: q.stem,
            options: q.options,
            selectedOptionIndex: r?.selectedOriginalOptionIndex ?? null,
            correctOptionIndex: q.correctOptionIndex,
            explanation: q.explanation,
            awardedMarks: r?.awardedMarks ?? 0,
            maxMarks: q.marks
          };
        });
      }
      res.json({
        quizTitle: quiz.title,
        publishedAt: report.reviewedAt ?? report.preparedAt,
        myResult: quiz.config.showScoreAfterApproval ? myEntry : null,
        leaderboard: quiz.config.leaderboardEnabled ? report.leaderboard.map(({ integrityRiskLevel: _r, ...publicRow }) => publicRow) : [],
        answerReview
      });
    }
  );
  return router;
}

// src/firebaseAdmin.ts
var import_app2 = require("firebase-admin/app");
var import_auth6 = require("firebase-admin/auth");
var import_firestore2 = require("firebase-admin/firestore");
var PROJECT_ID = process.env.FIREBASE_PROJECT_ID?.trim() || process.env.GCLOUD_PROJECT?.trim() || process.env.GOOGLE_CLOUD_PROJECT?.trim() || "ima-msn-national";
var DATABASE_ID = process.env.FIREBASE_DATABASE_ID?.trim() || "ai-studio-imamsnnationalco-8676cee7-b2d6-4360-a0ce-bbae1ccf5204";
function getFunctionsAdminApp() {
  const existing = (0, import_app2.getApps)()[0];
  if (existing) return existing;
  return (0, import_app2.initializeApp)({ projectId: PROJECT_ID });
}
function getFunctionsFirestore() {
  const app = getFunctionsAdminApp();
  return DATABASE_ID && DATABASE_ID !== "(default)" ? (0, import_firestore2.getFirestore)(app, DATABASE_ID) : (0, import_firestore2.getFirestore)(app);
}

// src/index.ts
var REGION = process.env.FUNCTIONS_REGION?.trim() || "asia-south1";
var cachedBackendPromise = null;
async function getInitializedBackend() {
  if (!cachedBackendPromise) {
    cachedBackendPromise = (async () => {
      getFunctionsFirestore();
      const repo = new FirestoreRepository(DATABASE_ID);
      await ensureInitialPlatformUsers(repo);
      const liveHub = new LiveQuizHub(repo);
      const app = (0, import_express2.default)();
      app.set("trust proxy", 1);
      app.use(import_express2.default.json({ limit: "2mb" }));
      app.use((_req, res, next) => {
        res.setHeader("X-Content-Type-Options", "nosniff");
        res.setHeader("Referrer-Policy", "strict-origin-when-cross-origin");
        next();
      });
      app.use(
        "/api",
        createApiRouter(repo, liveHub, {
          databaseId: DATABASE_ID,
          firestoreNotice: null
        })
      );
      app.use(
        "/",
        createApiRouter(repo, liveHub, {
          databaseId: DATABASE_ID,
          firestoreNotice: null
        })
      );
      return { app, repo, liveHub };
    })().catch((err) => {
      cachedBackendPromise = null;
      throw err;
    });
  }
  return cachedBackendPromise;
}
var api = (0, import_https.onRequest)(
  {
    region: REGION,
    timeoutSeconds: 60,
    memory: "512MiB",
    maxInstances: 40,
    invoker: "public"
  },
  async (req, res) => {
    const { app } = await getInitializedBackend();
    app(req, res);
  }
);
var lockLiveQuestionTask = (0, import_https.onRequest)(
  {
    region: REGION,
    timeoutSeconds: 30,
    memory: "256MiB",
    maxInstances: 20
  },
  async (req, res) => {
    if (req.method !== "POST") {
      res.status(405).json({ error: "Method not allowed." });
      return;
    }
    const body = req.body ?? {};
    if (!body.quizId || !body.questionId || typeof body.questionDeadlineAt !== "number") {
      res.status(400).json({ error: "Invalid Cloud Task payload." });
      return;
    }
    const { repo, liveHub } = await getInitializedBackend();
    await liveHub.withQuizLock(body.quizId, async () => {
      const liveState = await repo.getLiveSession(body.quizId);
      if (!liveState) return;
      if (liveState.status !== "LIVE" || liveState.stage !== "QUESTION_LIVE") return;
      if (liveState.currentQuestionId !== body.questionId) return;
      if (liveState.timerStatus !== "RUNNING" || liveState.responsesLocked) return;
      const now = Date.now();
      if (!liveState.questionDeadlineAt || now < liveState.questionDeadlineAt) {
        return;
      }
      await repo.saveLiveSession({
        ...liveState,
        stage: "RESPONSES_LOCKED",
        timerStatus: "EXPIRED",
        responsesLocked: true,
        updatedAt: now
      });
    });
    res.status(200).json({ ok: true });
  }
);
// Annotate the CommonJS export names for ESM import in node:
0 && (module.exports = {
  api,
  lockLiveQuestionTask
});
//# sourceMappingURL=index.js.map
