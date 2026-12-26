// ============================================================================
// IMA MSN NATIONAL COUNCIL 2026 — SHARED DOMAIN TYPES & FIRESTORE DATA MODELS
// Mirrors all 11+ Firestore collections for strict end-to-end type safety.
// ============================================================================

import type { EncryptedMobilePayload, MaskedMobileSummary, PhoneIndexRecord } from './mobilePii';

export type { EncryptedMobilePayload, MaskedMobileSummary, PhoneIndexRecord };

export type UserRole = 'ADMIN' | 'QUIZ_MASTER' | 'PARTICIPANT';

export type QuizStatus =
  | 'DRAFT'
  | 'PREPARATION'
  | 'READY'
  | 'PUBLISHED'
  | 'LIVE'
  | 'PAUSED'
  | 'COMPLETED'
  | 'ARCHIVED';

export type ExaminationMode = 'INDIVIDUAL' | 'SYNCHRONIZED';

export type ExaminationSecurityMode = 'STANDARD' | 'ENHANCED' | 'STRICT';

export type AnswerDisclosurePolicy =
  | 'NEVER'
  | 'AFTER_RESULT_APPROVAL'
  | 'IMMEDIATE_AFTER_SUBMISSION';

export type ResultApprovalStatus =
  | 'NOT_PREPARED'
  | 'AWAITING_APPROVAL'
  | 'APPROVED_PUBLISHED'
  | 'REJECTED';

export type IntegrityEventType =
  | 'FULLSCREEN_EXIT'
  | 'FULLSCREEN_ENTER'
  | 'FOCUS_LOST'
  | 'FOCUS_RESTORED'
  | 'TAB_HIDDEN'
  | 'TAB_VISIBLE'
  | 'PICTURE_IN_PICTURE_CHANGE'
  | 'PAGE_INTERRUPTION'
  | 'COPY_ATTEMPT'
  | 'PASTE_ATTEMPT'
  | 'CUT_ATTEMPT'
  | 'CONTEXT_MENU_ATTEMPT'
  | 'NETWORK_OFFLINE'
  | 'NETWORK_RECONNECTED'
  | 'PAGE_RELOAD'
  | 'SESSION_RESTORED'
  | 'CONFLICTING_SESSION';

export type IntegritySeverity = 'INFO' | 'LOW' | 'MEDIUM' | 'HIGH';

export type IntegrityRiskLevel = 'NORMAL' | 'WARNING' | 'SUSPICIOUS' | 'CRITICAL';

export type IntegrityRiskCategory = 'LOW' | 'MODERATE' | 'HIGH';

export type IntegrityReviewStatus = 'PENDING_REVIEW' | 'CLEARED' | 'ESCALATED' | 'REVIEWED';

export type QuizAppealStatus = 'PENDING' | 'APPROVED' | 'REJECTED';

export interface RetainedViolatorRecord {
  userId: string;
  participantId: string;
  participantName: string;
  college: string;
  totalViolations: number;
  kickedAt: number;
  lastStatus: 'KICKED' | 'REINSTATED' | 'APPEAL_REJECTED';
}

// Collection: "quiz_appeals" (deterministic ID `${quizId}_${userId}`, deleted on quiz END)
export interface QuizAppealRecord {
  id: string;
  quizId: string;
  quizTitle: string;
  sessionId: string;
  userId: string;
  participantId: string;
  participantName: string;
  college: string;
  reason: string;
  violationCount: number;
  status: QuizAppealStatus;
  createdAt: number;
  updatedAt: number;
  resolvedBy?: string;
  resolvedByName?: string;
  resolutionNote?: string;
  resolvedAt?: number | null;
}

export type TieBreakerCriterion =
  | 'TOTAL_RESPONSE_TIME_ASC'
  | 'CORRECT_COUNT_DESC'
  | 'EARLIER_SUBMISSION_ASC'
  | 'FEWER_INCORRECT_ASC';

// Collection: "users"
export interface UserRecord {
  id: string;
  uid?: string; // Firebase Authentication UID once linked/authenticated
  email: string;
  fullName: string;
  name?: string; // Alias synced for Firestore inspection clarity
  role: UserRole;
  passwordHash: string;
  passwordSalt: string;
  organization?: string;
  designation?: string;
  college?: string;
  batchYear?: string;
  mobile?: string;
  participantId?: string;
  accountStatus?: 'ACTIVE' | 'BANNED' | 'INACTIVE';
  authProviders?: string[];
  createdAt: number;
  updatedAt: number;
  lastLoginAt?: number | null;
  isActive: boolean;
  isBanned?: boolean;
  banReason?: string;
  bannedAt?: number | null;
  bannedBy?: string | null;
  authDisabledByBan?: boolean;
  isSuperAdmin?: boolean;
  adminStateScope?: string; // Optional state restriction for non-super ADMIN mobile PII access
  dashboardTourCompletedAt?: number | null;
  dashboardTourVersion?: string;
}

export type PublicUser = Omit<UserRecord, 'passwordHash' | 'passwordSalt'>;

export interface AdminUserDirectoryEntry extends PublicUser {
  participantProfile: ParticipantProfile | null;
  registrationCount: number;
  sessionCount: number;
}

export interface UserDirectoryCounts {
  total: number;
  admins: number;
  quizMasters: number;
  participants: number;
  banned: number;
}

export interface PaginatedResponse<T> {
  items: T[];
  nextCursor: string | null;
  hasMore: boolean;
  totalCount?: number;
}

export interface AdminUsersPageResponse extends PaginatedResponse<AdminUserDirectoryEntry> {
  counts: UserDirectoryCounts;
}

// Collection: "participants"
export interface ParticipantProfile {
  id: string; // Same as userId
  uid?: string; // Firebase Auth UID if linked
  participantId: string; // Unique institutional ID e.g. IMAMSN-2026-XXXXXX
  fullName: string;
  email: string;
  mobileNumber?: string; // Legacy plaintext field — read-only compatibility; never written in new code
  mobileEncrypted?: EncryptedMobilePayload;
  mobileLookupHmac?: string;
  mobileLookupVersion?: number;
  mobileLast4?: string;
  college: string;
  batchYear: string;
  state: string;
  studentId?: string;
  phoneVerified: boolean; // Future extension hook (no paid OTP by default)
  registrationCount?: number; // Authoritative Worker-maintained count of active registrations
  sessionCount?: number; // Authoritative Worker-maintained count of exam/live sessions
  createdAt: number;
  updatedAt: number;
}

// Dynamic Flyer Metadata stored inside "quizzes"
export interface PhotoCrop {
  x: number;
  y: number;
  zoom: number;
}

export interface FlyerMetadata {
  originalUrl: string;
  displayUrl: string;
  fallbackUrl?: string;
  sourceType: 'GOOGLE_DRIVE' | 'EXTERNAL_HTTPS' | 'NONE';
  driveFileId?: string;
  crop?: PhotoCrop;
  updatedAt: number;
  updatedBy: string;
}

// Scoring configuration inside "quizzes"
export interface ScoringConfig {
  defaultCorrectMarks: number;
  defaultIncorrectMarks: number;
  negativeMarkingEnabled: boolean;
  negativeMarkValue: number; // Positive magnitude deducted when wrong
  timeBonusEnabled: boolean;
  timeBonusFormula: 'LINEAR_DECAY'; // Score = MaxMarks * (1 - ResponseTime / MaxTime)
  minScoreLimit: number | null;
  maxScoreLimit: number | null;
}

// Integrity violation policy inside "quizzes"
export interface IntegrityPolicyConfig {
  securityMode?: ExaminationSecurityMode;
  requireFullscreen: boolean;
  warningThreshold: number; // Weighted violation score -> WARNING
  suspiciousThreshold: number; // Weighted violation score -> SUSPICIOUS
  criticalThreshold: number; // Weighted violation score -> CRITICAL (human review)
  moderateThreshold?: number; // Weighted score -> MODERATE riskCategory
  highThreshold?: number; // Weighted score -> HIGH riskCategory
  debounceWindowMs: number;
  correlationWindowMs: number;
  restrictCopyPaste: boolean;
  enableDynamicWatermark: boolean;
  requireAdminReviewOnHighRisk?: boolean;
  maxEventsPerMinute?: number;
  eventWeights?: Partial<Record<IntegrityEventType, number>>;
}

// Examination configuration inside "quizzes"
export interface ExaminationConfig {
  mode: ExaminationMode;
  securityMode?: ExaminationSecurityMode;
  totalDurationSeconds: number;
  defaultQuestionTimerSeconds: number;
  randomizeQuestions: boolean;
  randomizeOptions: boolean;
  allowRevisiting: boolean;
  allowMultipleAttempts?: boolean;
  autoSubmitOnDeadline: boolean;
  answerDisclosurePolicy: AnswerDisclosurePolicy;
  showScoreAfterApproval: boolean;
  showLiveLeaderboard: boolean;
  leaderboardEnabled: boolean;
  tieBreakers: TieBreakerCriterion[];
  scoring: ScoringConfig;
  integrityPolicy: IntegrityPolicyConfig;
  // Synchronized live mode server state
  synchronizedCurrentQuestionIndex: number;
  synchronizedQuestionStartedAt: number | null;
}

// Collection: "quizzes"
export interface QuizEvent {
  id: string;
  title: string;
  shortDescription: string;
  detailedDescription: string;
  organizingCommittee: string;
  category: string;
  competitionScope: 'NATIONAL_COUNCIL' | 'STATE_LEVEL' | 'INTERCOLLEGE';
  eligibilityCriteria: string;
  targetAudience: string;
  collegeRestrictions: string;
  yearRestrictions: string;
  registrationOpensAt: string; // ISO datetime string
  registrationClosesAt: string; // ISO datetime string
  registrationOpen: boolean;
  quizStartsAt: string; // ISO datetime string
  durationMinutes: number;
  participantCapacity: number;
  contactName: string;
  contactEmail: string;
  contactPhone: string;
  instructions: string;
  termsAndConditions: string;
  flyer: FlyerMetadata | null;
  status: QuizStatus;
  resultApprovalStatus: ResultApprovalStatus;
  resultRejectionReason?: string;
  assignedQuizMasterIds: string[];
  registeredCount?: number;
  questionCount?: number;
  activeSessionCount?: number; // Authoritative Worker-maintained IN_PROGRESS sessions
  submittedSessionCount?: number; // Authoritative Worker-maintained SUBMITTED/AUTO_SUBMITTED sessions
  retainedViolators?: RetainedViolatorRecord[]; // Violator names retained even after appeals are deleted post-quiz
  config: ExaminationConfig;
  startedAt: number | null;
  pausedAt: number | null;
  endedAt: number | null;
  createdBy: string;
  createdAt: number;
  updatedAt: number;
}

// Collection: "questions" (Participant-readable ONLY when session is active — NEVER contains answer key)
export interface QuestionPublic {
  id: string;
  quizId: string;
  orderIndex: number;
  stem: string;
  options: string[];
  imageUrl?: string;
  marks: number;
  timerSeconds: number;
  category?: string;
  createdBy: string;
  createdAt: number;
  updatedAt: number;
}

// Collection: "answer_keys" (STRICTLY RESTRICTED — Never readable by participants during exam)
export interface AnswerKeyRecord {
  id: string; // matches questionId
  quizId: string;
  questionId: string;
  correctOptionIndex: number;
  explanation: string;
  updatedBy: string;
  updatedAt: number;
}

// Combined view exclusively for Admin & Assigned Quiz Masters
export interface QuestionWithKey extends QuestionPublic {
  correctOptionIndex: number;
  explanation: string;
}

// Collection: "question_bank"
export interface QuestionBankItem {
  id: string;
  subject: string;
  category: string;
  stem: string;
  options: string[];
  correctOptionIndex: number;
  explanation: string;
  imageUrl?: string;
  defaultMarks: number;
  defaultTimerSeconds: number;
  ownerId: string;
  ownerName: string;
  isSharedWithCouncil: boolean;
  createdAt: number;
  updatedAt: number;
}

// Collection: "registrations"
export interface RegistrationRecord {
  id: string;
  quizId: string;
  userId: string;
  participantId: string;
  fullName: string;
  email: string;
  mobileNumber?: string; // Legacy plaintext field — read-only compatibility; never written in new code
  mobileEncrypted?: EncryptedMobilePayload;
  mobileLookupHmac?: string;
  mobileLookupVersion?: number;
  mobileLast4?: string;
  college: string;
  batchYear: string;
  state: string;
  studentId?: string;
  status: 'REGISTERED' | 'CANCELLED';
  registeredAt: number;
  consentId?: string;
  consentPolicyVersion?: string;
  consentPolicyHash?: string;
  consentAcceptedAt?: number;
}

// Collection: "enrollment_consents" (Immutable per enrollment)
export interface EnrollmentConsentRecord {
  id: string; // `${quizId}_${userId}`
  quizId: string;
  userId: string;
  participantId: string;
  policyVersion: string;
  policyContentHash: string;
  accepted: boolean;
  acceptedAt: number; // Server timestamp
  declarationText: string;
}

// Collection: "quiz_sessions"
export interface QuizSessionRecord {
  id: string;
  quizId: string;
  userId: string;
  participantId: string;
  participantName: string;
  college: string;
  batchYear: string;
  attemptId?: string;
  activeTabId?: string;
  lastHeartbeatAt?: number;
  conflictCount?: number;
  questionOrder: string[]; // Deterministic server-generated order of question IDs
  optionMaps: Record<string, number[]>; // questionId -> permutation of original option indices
  startedAt: number; // Server timestamp
  deadlineAt: number; // Server timestamp
  lastActiveAt: number;
  currentQuestionIndex: number;
  questionOpenedAt: Record<string, number>; // Server timestamp when each question was first delivered/opened
  submittedAt: number | null;
  autoSubmitted: boolean;
  status: 'IN_PROGRESS' | 'SUBMITTED' | 'AUTO_SUBMITTED';
  integrityScore?: number;
  integrityRiskLevel?: IntegrityRiskLevel;
  integrityRiskCategory?: IntegrityRiskCategory;
  integrityReviewStatus?: IntegrityReviewStatus;
  violationCount?: number;
  totalViolationsCount?: number;
  kickedOut?: boolean;
  kickedAt?: number | null;
  kickedReason?: string;
  violatorRetained?: boolean;
  lastViolationAt?: number | null;
  lastIntegrityEventMap?: Record<string, number>;
  recentEventWindowStart?: number;
  recentEventWindowCount?: number;
  reviewedBy?: string;
  reviewedByName?: string;
  reviewedAt?: number | null;
  reviewNotes?: string;
  deviceInfo: {
    viewportWidth: number;
    viewportHeight: number;
    isTabletSuspected: boolean;
    fullscreenSupported: boolean;
  };
}

// Collection: "responses"
export interface QuestionResponseRecord {
  id: string; // deterministic `${sessionId}_${questionId}` for idempotency
  quizId: string;
  sessionId: string;
  userId: string;
  participantId: string;
  questionId: string;
  selectedOriginalOptionIndex: number | null; // Mapped back to original option index server-side
  deliveredAt: number; // Server timestamp
  answeredAt: number; // Server timestamp
  responseTimeMs: number; // Server-computed: max(0, answeredAt - deliveredAt)
  // Populated by trusted server scoring engine
  isCorrect?: boolean;
  awardedMarks?: number;
  idempotencyKey?: string;
  updatedAt: number;
}

// Collection: "integrity_events"
export interface IntegrityEventRecord {
  id: string;
  participantId: string;
  userId: string;
  quizId: string;
  sessionId: string;
  eventType: IntegrityEventType;
  timestamp: number; // Server-recorded timestamp
  clientTimestamp: number;
  questionId?: string;
  interruptionDurationMs: number;
  severity: IntegritySeverity;
  correlatedGroupId?: string;
  metadata: Record<string, string | number | boolean | null>;
}

export interface IntegritySummary {
  sessionId: string;
  quizId: string;
  quizTitle?: string;
  participantId: string;
  participantName: string;
  college: string;
  totalEvents: number;
  violationCounts: Partial<Record<IntegrityEventType, number>>;
  totalInterruptionDurationMs: number;
  correlatedIncidents: number;
  conflictCount?: number;
  riskScore: number;
  riskLevel: IntegrityRiskLevel;
  riskCategory: IntegrityRiskCategory;
  flaggedForHumanReview: boolean;
  reviewStatus?: IntegrityReviewStatus;
  reviewedByName?: string;
  reviewedAt?: number | null;
  reviewNotes?: string;
  startedAt?: number;
  submittedAt?: number | null;
  sessionStatus?: QuizSessionRecord['status'];
  lastEventType: IntegrityEventType | null;
  lastEventAt: number | null;
}

export interface LeaderboardEntry {
  rank: number;
  sessionId: string;
  participantId: string;
  participantName: string;
  college: string;
  batchYear: string;
  totalScore: number;
  maxPossibleScore: number;
  correctCount: number;
  incorrectCount: number;
  unansweredCount: number;
  totalResponseTimeMs: number;
  submittedAt: number;
  integrityRiskLevel: IntegrityRiskLevel;
}

// Collection: "quiz_reports"
export interface QuizReportRecord {
  id: string; // matches quizId
  quizId: string;
  quizTitle: string;
  preparedBy: string;
  preparedByName: string;
  preparedAt: number;
  totalRegistered: number;
  totalStarted: number;
  totalSubmitted: number;
  averageScore: number;
  highestScore: number;
  lowestScore: number;
  flaggedSessionsCount: number;
  retainedViolators?: RetainedViolatorRecord[];
  leaderboard: LeaderboardEntry[];
  approvalStatus: ResultApprovalStatus;
  reviewedBy?: string;
  reviewedByName?: string;
  reviewedAt?: number;
  reviewNotes?: string;
}

// Collection: "audit_logs"
export interface AuditLogRecord {
  id: string;
  actorId: string;
  actorName: string;
  actorRole: UserRole | 'SYSTEM' | 'ANONYMOUS';
  action:
    | 'ADMIN_INITIALIZED'
    | 'QUIZ_CREATED'
    | 'QUIZ_UPDATED'
    | 'QUIZ_DELETED'
    | 'QUIZ_STATUS_CHANGED'
    | 'FLYER_UPDATED'
    | 'FLYER_REMOVED'
    | 'QUIZ_MASTER_CREATED'
    | 'QUIZ_MASTER_ASSIGNMENT_CHANGED'
    | 'EXAM_CONFIG_UPDATED'
    | 'EXAM_STARTED'
    | 'EXAM_PAUSED'
    | 'EXAM_RESUMED'
    | 'EXAM_ENDED'
    | 'LIVE_QUESTION_RELEASED'
    | 'LIVE_RESPONSES_LOCKED'
    | 'LIVE_ANSWER_REVEALED'
    | 'LIVE_LEADERBOARD_TOGGLED'
    | 'LIVE_QUESTION_SKIPPED'
    | 'LIVE_QUESTION_TIMER_UPDATED'
    | 'RESULTS_PREPARED'
    | 'RESULTS_APPROVED_PUBLISHED'
    | 'RESULTS_REJECTED'
    | 'USER_CREATED'
    | 'USER_UPDATED'
    | 'USER_BANNED'
    | 'USER_UNBANNED'
    | 'USER_DELETED'
    | 'INTEGRITY_EVENT_FLAGGED'
    | 'INTEGRITY_REVIEW_CLEARED'
    | 'INTEGRITY_REVIEW_ESCALATED'
    | 'INTEGRITY_REVIEW_NOTED'
    | 'SESSION_CONFLICT_DETECTED'
    | 'PARTICIPANT_KICKED'
    | 'APPEAL_SUBMITTED'
    | 'APPEAL_APPROVED'
    | 'APPEAL_REJECTED'
    | 'APPEALS_CLEANED_UP'
    | 'TEAM_MEMBER_SAVED'
    | 'TEAM_MEMBER_DELETED'
    | 'TEAM_MEMBERS_REORDERED'
    | 'CONTACT_MESSAGE_REVIEWED'
    | 'CONTACT_MESSAGE_DELETED'
    | 'MOBILE_NUMBER_REVEALED'
    | 'MOBILE_NUMBER_CHANGED'
    | 'MOBILE_NUMBER_EXPORTED'
    | 'MOBILE_LOOKUP_EXECUTED'
    | 'MOBILE_ACCESS_DENIED'
    | 'MOBILE_MIGRATION_EXECUTED'
    | 'PII_KEY_VERSION_CHANGED'
    | 'RECON_DECOY_HIT'
    | 'RECON_CANARY_HIT'
    | 'RECON_ENUMERATION_ALERT';
  targetType: 'QUIZ' | 'USER' | 'REPORT' | 'SESSION' | 'SYSTEM' | 'TEAM' | 'CONTACT';
  targetId: string;
  summary: string;
  metadata?: Record<string, string | number | boolean | null>;
  timestamp: number;
}

// ============================================================================
// HOST-CONTROLLED LIVE QUIZ & DYNAMIC LEADERBOARD COLLECTIONS
// ============================================================================

export type LiveSessionStatus = 'WAITING' | 'LIVE' | 'PAUSED' | 'ENDED';

export type LiveSessionStage =
  | 'WAITING_ROOM'
  | 'QUESTION_LIVE'
  | 'RESPONSES_LOCKED'
  | 'ANSWER_REVEALED'
  | 'SESSION_ENDED';

export type LiveTimerStatus = 'IDLE' | 'RUNNING' | 'PAUSED' | 'EXPIRED' | 'LOCKED';

// Collection: "live_sessions" (doc ID = quizId)
export interface LiveQuizSessionState {
  quizId: string;
  status: LiveSessionStatus;
  stage: LiveSessionStage;
  currentQuestionIndex: number; // -1 before Question 1 is released
  currentQuestionId: string | null;
  releasedQuestionIds: string[];
  skippedQuestionIds: string[];
  questionTimeLimitSeconds: number;
  questionReleasedAt: number | null; // Server timestamp
  questionDeadlineAt: number | null; // Server-authoritative deadline
  timerStatus: LiveTimerStatus;
  timerPausedRemainingMs: number | null;
  timerTotalPausedMs: number;
  responsesLocked: boolean;
  answerRevealed: boolean;
  explanationVisible: boolean;
  displayLeaderboard: boolean; // Prominent host "Display Leaderboard" toggle
  participantCanViewLeaderboard: boolean; // Host control for participant visibility
  leaderboardVisibleLimit: number; // Configurable display rows (5, 10, 25, 50, 0 = all)
  leaderboardVersion: number; // Increments strictly when validated scores change
  submittedCount?: number; // Denormalized count for the active question
  // Strictly populated by trusted server ONLY when answerRevealed is true; cleared on next question release
  revealedAnswerData?: {
    questionId: string;
    correctOptionIndex: number;
    explanation: string | null;
    distribution: LiveDistributionSummary;
  } | null;
  updatedAt: number;
}

// Collection: "live_responses" (doc ID = `${quizId}_${questionId}_${userId}`)
// Permanent auditable scoring record per participant per question.
export interface LiveResponseRecord {
  id: string;
  quizId: string;
  questionId: string;
  sessionId: string;
  userId: string;
  participantId: string;
  participantName: string;
  college: string;
  batchYear: string;
  selectedOptionIndex: number;
  releasedAt: number;
  submittedAt: number; // Server timestamp
  responseTimeMs: number; // Server-computed effective response time (excludes paused time)
  isCorrect: boolean;
  awardedMarks: number;
  maxMarks: number;
  idempotencyKey?: string;
}

// Collection: "live_leaderboards" (doc ID = `${quizId}_${userId}`)
// Cumulative backend-maintained ranking entry for active live sessions.
export interface LiveLeaderboardEntry {
  id: string;
  quizId: string;
  userId: string;
  participantId: string;
  participantName: string;
  college: string;
  batchYear: string;
  totalScore: number;
  maxPossibleScore: number;
  correctCount: number;
  incorrectCount: number;
  answeredCount: number;
  totalResponseTimeMs: number;
  rank: number;
  lastSubmittedAt: number;
  integrityRiskLevel?: IntegrityRiskLevel;
  updatedAt: number;
}

export interface LiveDistributionSummary {
  questionId: string;
  totalSubmitted: number;
  optionCounts: number[];
  optionPercentages: number[];
}

export interface LiveSanitizedQuestion {
  id: string;
  orderIndex: number;
  stem: string;
  options: string[];
  imageUrl?: string;
  marks: number;
  timerSeconds: number;
  category?: string;
}

export interface LiveHostSnapshot {
  serverNow: number;
  quiz: QuizEvent;
  liveState: LiveQuizSessionState;
  questions: QuestionWithKey[];
  connectedParticipantCount: number;
  registeredParticipantCount: number;
  currentDistribution: LiveDistributionSummary | null;
  leaderboard: LiveLeaderboardEntry[];
  integritySummaries: IntegritySummary[];
}

export interface LiveParticipantSnapshot {
  serverNow: number;
  quiz: {
    id: string;
    title: string;
    shortDescription: string;
    organizingCommittee: string;
    category: string;
    quizStartsAt: string;
    durationMinutes: number;
    instructions: string;
    status: QuizStatus;
    resultApprovalStatus: ResultApprovalStatus;
    securityMode?: ExaminationSecurityMode;
    integrityPolicy: IntegrityPolicyConfig;
    scoring: ScoringConfig;
  };
  sessionId: string;
  participantId: string;
  totalQuestions: number;
  liveState: LiveQuizSessionState;
  connectedParticipantCount: number;
  submittedCountForCurrentQuestion: number;
  // Strictly ONLY the currently released question — NEVER future/unreleased questions!
  currentQuestion: LiveSanitizedQuestion | null;
  // Strictly ONLY populated after Quiz Master clicks Reveal Answer
  revealedAnswer: {
    questionId: string;
    correctOptionIndex: number;
    explanation: string | null;
    distribution: LiveDistributionSummary;
  } | null;
  myCurrentResponse: {
    questionId: string;
    selectedOptionIndex: number;
    submittedAt: number;
    responseTimeMs: number;
    // Correctness & awardedMarks revealed ONLY after answerRevealed is true
    isCorrect?: boolean;
    awardedMarks?: number;
  } | null;
  myAnsweredQuestionIds: string[];
  // Strictly ONLY populated when BOTH displayLeaderboard && participantCanViewLeaderboard are true
  leaderboard: LiveLeaderboardEntry[] | null;
  myLeaderboardEntry: LiveLeaderboardEntry | null;
  integrityRiskLevel: IntegrityRiskLevel;
  violationCount?: number;
  kickedOut?: boolean;
  kickedReason?: string;
  sessionConflictDetected?: boolean;
  sessionConflictNotice?: string;
}

export interface ReadinessCheckItem {
  key: string;
  label: string;
  passed: boolean;
  detail: string;
  mandatory: boolean;
}

export interface ReadinessResult {
  isLaunchable: boolean;
  passedMandatory: number;
  totalMandatory: number;
  checks: ReadinessCheckItem[];
}

export interface AdminOverviewStats {
  totalQuizzes: number;
  upcomingQuizzes: number;
  activeQuizzes: number;
  completedQuizzes: number;
  registeredParticipants: number;
  quizzesUnderPreparation: number;
  resultsAwaitingApproval: number;
  totalUsers?: number;
}

export interface PlatformStatusResponse {
  firebaseClientConfigured: boolean;
  firebaseServerConfigured: boolean;
  persistenceMode: 'FIRESTORE' | 'LOCAL_RUNTIME_PENDING_FIREBASE';
  databaseId: string;
  firestoreNotice?: string | null;
  adminInitialized: boolean;
  adminEnvPasscodeConfigured: boolean;
  publicStats: {
    publishedQuizzes: number;
    liveQuizzes: number;
    completedQuizzes: number;
    registeredParticipants: number;
  };
}

// ============================================================================
// PUBLIC TEAM DIRECTORY (IMA & IMA MSN LEADERSHIP)
// Collection: "team_members" — Publicly readable (no PII), Admin-only writes
// ============================================================================

export type TeamGroup = 'DEVELOPER' | 'IMA' | 'IMA_MSN_STANDING' | 'IMA_MSN';

export interface TeamMemberRecord {
  id: string;
  name: string;
  designation: string;
  group: TeamGroup;
  photoUrl?: string;
  fallbackPhotoUrl?: string;
  photoCrop?: PhotoCrop;
  state?: string;
  college?: string;
  bio?: string;
  orderIndex: number;
  manualOrder?: boolean;
  updatedBy?: string;
  updatedAt: number;
  createdAt: number;
}

// ============================================================================
// CONTACT US / SUPPORT INQUIRIES
// Collection: "contact_messages" — Worker-write-only, Admin-read-only
// ============================================================================

export type ContactIssueCategory =
  | 'TECHNICAL_ISSUE'
  | 'LOGIN_ACCOUNT'
  | 'REGISTRATION_ELIGIBILITY'
  | 'QUIZ_RULES_APPEAL'
  | 'SCORING_RESULTS'
  | 'CONTENT_QUESTION'
  | 'GENERAL_INQUIRY';

export type ContactMessageStatus = 'OPEN' | 'IN_REVIEW' | 'RESOLVED' | 'ARCHIVED';

export interface ContactMessageRecord {
  id: string;
  name: string;
  email: string;
  category: ContactIssueCategory;
  subject: string;
  message: string;
  quizTitle?: string;
  participantId?: string;
  userId?: string;
  status: ContactMessageStatus;
  adminNotes?: string;
  reviewedBy?: string;
  reviewedByName?: string;
  reviewedAt?: number;
  createdAt: number;
  updatedAt: number;
}
