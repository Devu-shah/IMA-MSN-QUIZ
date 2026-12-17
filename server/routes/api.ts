import crypto from 'crypto';
import { Router, type Response } from 'express';
import {
  DEFAULT_INTEGRITY_POLICY,
  classifyEventSeverity,
  evaluateIntegritySummary,
  shouldDebounceEvent,
} from '../../shared/integrity';
import { parseAndValidateFlyerUrl } from '../../shared/flyerUrl';
import { buildParticipantQuizFeed, type ParticipantQuizSummary } from '../../shared/quizFeeds';
import { evaluateExamReadiness } from '../../shared/readiness';
import { buildRankedLeaderboard, evaluateSessionScore } from '../../shared/scoring';
import { generateCsv } from '../../shared/csv';
import type {
  AdminOverviewStats,
  AdminUserDirectoryEntry,
  AdminUsersPageResponse,
  AnswerKeyRecord,
  AuditLogRecord,
  ExaminationConfig,
  FlyerMetadata,
  IntegrityEventRecord,
  IntegrityEventType,
  IntegritySummary,
  PaginatedResponse,
  ParticipantProfile,
  PlatformStatusResponse,
  QuestionBankItem,
  QuestionPublic,
  QuestionResponseRecord,
  QuestionWithKey,
  QuizEvent,
  QuizReportRecord,
  QuizSessionRecord,
  QuizStatus,
  RegistrationRecord,
  UserRecord,
  UserRole,
} from '../../shared/types';
import {
  createAuthMiddleware,
  hashPassword,
  signSessionToken,
  toPublicUser,
  verifyPassword,
  type AuthenticatedRequest,
} from '../auth';
import { verifyFirebaseIdToken } from '../db/firestoreRepository';
import { isFirebaseServerConfigured, type PlatformRepository } from '../db/repository';
import type { LiveQuizHub } from '../liveHub';
import { isSuperAdminEmail } from '../seedUsers';
import { mountLiveQuizRoutes } from './liveApi';

function genId(prefix: string): string {
  return `${prefix}_${crypto.randomBytes(6).toString('hex')}`;
}

function genParticipantCode(): string {
  const num = crypto.randomInt(100000, 999999);
  return `IMAMSN-2026-${num}`;
}

function shuffleArray<T>(items: T[]): T[] {
  const copy = [...items];
  for (let i = copy.length - 1; i > 0; i -= 1) {
    const j = crypto.randomInt(0, i + 1);
    const tmp = copy[i];
    copy[i] = copy[j];
    copy[j] = tmp;
  }
  return copy;
}

function createDefaultExamConfig(durationMinutes: number): ExaminationConfig {
  const totalSec = Math.max(60, Math.round(durationMinutes * 60));
  return {
    mode: 'SYNCHRONIZED',
    totalDurationSeconds: totalSec,
    defaultQuestionTimerSeconds: 45,
    randomizeQuestions: false,
    randomizeOptions: false,
    allowRevisiting: true,
    autoSubmitOnDeadline: true,
    answerDisclosurePolicy: 'AFTER_RESULT_APPROVAL',
    showScoreAfterApproval: true,
    showLiveLeaderboard: false,
    leaderboardEnabled: true,
    tieBreakers: ['TOTAL_RESPONSE_TIME_ASC', 'CORRECT_COUNT_DESC', 'EARLIER_SUBMISSION_ASC'],
    scoring: {
      defaultCorrectMarks: 4,
      defaultIncorrectMarks: 0,
      negativeMarkingEnabled: false,
      negativeMarkValue: 1,
      timeBonusEnabled: false,
      timeBonusFormula: 'LINEAR_DECAY',
      minScoreLimit: 0,
      maxScoreLimit: null,
    },
    integrityPolicy: { ...DEFAULT_INTEGRITY_POLICY },
    synchronizedCurrentQuestionIndex: 0,
    synchronizedQuestionStartedAt: null,
  };
}

const VALID_INTEGRITY_TYPES = new Set<IntegrityEventType>([
  'FULLSCREEN_EXIT',
  'FOCUS_LOST',
  'FOCUS_RESTORED',
  'TAB_HIDDEN',
  'TAB_VISIBLE',
  'PICTURE_IN_PICTURE_CHANGE',
  'PAGE_INTERRUPTION',
  'COPY_ATTEMPT',
  'PASTE_ATTEMPT',
  'CONTEXT_MENU_ATTEMPT',
]);

export function createApiRouter(
  repo: PlatformRepository,
  liveHub?: LiveQuizHub,
  runtimeInfo?: { databaseId: string; firestoreNotice: string | null }
): Router {
  const router = Router();
  const { optionalAuth, requireAuth, requireRole } = createAuthMiddleware(repo);
  if (liveHub) {
    mountLiveQuizRoutes(router, repo, liveHub);
  }
  const activeDatabaseId = runtimeInfo?.databaseId ?? repo.databaseId;
  const activeFirestoreNotice = runtimeInfo?.firestoreNotice ?? null;

  const logAudit = async (params: {
    req: AuthenticatedRequest;
    actorOverride?: { id: string; name: string; role: UserRecord['role'] };
    action: AuditLogRecord['action'];
    targetType: AuditLogRecord['targetType'];
    targetId: string;
    summary: string;
    metadata?: Record<string, string | number | boolean | null>;
  }) => {
    const actor = params.actorOverride ?? {
      id: params.req.user?.id ?? 'system',
      name: params.req.user?.fullName ?? 'System',
      role: params.req.user?.role ?? 'ADMIN',
    };
    await repo.appendAuditLog({
      id: genId('audit'),
      actorId: actor.id,
      actorName: actor.name,
      actorRole: actor.role,
      action: params.action,
      targetType: params.targetType,
      targetId: params.targetId,
      summary: params.summary,
      metadata: params.metadata,
      timestamp: Date.now(),
    });
  };

  const assertQuizMasterOrAdminAccess = async (
    req: AuthenticatedRequest,
    res: Response,
    quizId: string
  ): Promise<QuizEvent | null> => {
    const quiz = await repo.getQuizById(quizId);
    if (!quiz) {
      res.status(404).json({ error: 'Quiz event not found.' });
      return null;
    }
    if (req.user?.role === 'ADMIN') {
      return quiz;
    }
    if (
      req.user?.role === 'QUIZ_MASTER' &&
      quiz.assignedQuizMasterIds.includes(req.user.id)
    ) {
      return quiz;
    }
    res.status(403).json({
      error: 'You are not assigned as a Quiz Master for this examination.',
    });
    return null;
  };

  const combineQuestionsWithKeys = async (quizId: string): Promise<QuestionWithKey[]> => {
    const [questions, keys] = await Promise.all([
      repo.listQuestionsByQuiz(quizId),
      repo.listAnswerKeysByQuiz(quizId),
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
  };

  const buildIntegritySummariesForQuiz = async (quiz: QuizEvent): Promise<IntegritySummary[]> => {
    const [sessions, events] = await Promise.all([
      repo.listSessionsByQuiz(quiz.id),
      repo.listIntegrityEventsByQuiz(quiz.id),
    ]);
    const bySession = new Map<string, IntegrityEventRecord[]>();
    for (const ev of events) {
      const arr = bySession.get(ev.sessionId) ?? [];
      arr.push(ev);
      bySession.set(ev.sessionId, arr);
    }
    return sessions.map((session) =>
      evaluateIntegritySummary({
        sessionId: session.id,
        quizId: quiz.id,
        quizTitle: quiz.title,
        participantId: session.participantId,
        participantName: session.participantName,
        college: session.college,
        events: bySession.get(session.id) ?? [],
        policy: quiz.config.integrityPolicy,
      })
    );
  };

  // ==========================================================================
  // 1. PUBLIC PLATFORM STATUS & AUTHENTICATION
  // ==========================================================================

  router.get('/status', async (_req, res) => {
    try {
      const counts = await repo.getPlatformStatusCounts();

      const payload: PlatformStatusResponse = {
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
          registeredParticipants: counts.registeredParticipants,
        },
      };
      res.json(payload);
    } catch (err) {
      const rawMsg = err instanceof Error ? err.message : 'Database connection error';
      console.error('Error in GET /api/status:', rawMsg);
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
          registeredParticipants: 0,
        },
        error: rawMsg,
      });
    }
  });

  router.post('/auth/admin/bootstrap', async (req: AuthenticatedRequest, res) => {
    const statusCounts = await repo.getPlatformStatusCounts();
    if (statusCounts.hasAdmin) {
      res.status(409).json({
        error: 'An institutional Administrator account is already configured. Please sign in.',
      });
      return;
    }

    const { fullName, email, password, bootstrapPasscode, designation } = req.body ?? {};
    const envPasscode = (process.env.ADMIN_BOOTSTRAP_PASSCODE ?? '').trim();
    if (envPasscode) {
      const provided = typeof bootstrapPasscode === 'string' ? bootstrapPasscode.trim() : '';
      const a = Buffer.from(provided);
      const b = Buffer.from(envPasscode);
      if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
        res.status(403).json({ error: 'Invalid server-configured Administrator bootstrap passcode.' });
        return;
      }
    }

    if (typeof fullName !== 'string' || fullName.trim().length < 2) {
      res.status(400).json({ error: 'Enter the Administrator full name (minimum 2 characters).' });
      return;
    }
    if (typeof email !== 'string' || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) {
      res.status(400).json({ error: 'Enter a valid institutional email address.' });
      return;
    }
    if (typeof password !== 'string' || password.length < 8) {
      res.status(400).json({ error: 'Password must be at least 8 characters long.' });
      return;
    }

    const existingEmail = await repo.getUserByEmail(email);
    if (existingEmail) {
      res.status(409).json({ error: 'An account with this email already exists.' });
      return;
    }

    const { hash, salt } = hashPassword(password);
    const now = Date.now();
    const adminUser: UserRecord = {
      id: genId('usr'),
      email: email.trim().toLowerCase(),
      fullName: fullName.trim(),
      role: 'ADMIN',
      passwordHash: hash,
      passwordSalt: salt,
      organization: 'IMA MSN National Council 2026',
      designation: typeof designation === 'string' && designation.trim() ? designation.trim() : 'National Council Administrator',
      createdAt: now,
      updatedAt: now,
      isActive: true,
    };

    await repo.saveUser(adminUser);
    await logAudit({
      req,
      actorOverride: { id: adminUser.id, name: adminUser.fullName, role: 'ADMIN' },
      action: 'ADMIN_INITIALIZED',
      targetType: 'SYSTEM',
      targetId: adminUser.id,
      summary: `Initial institutional Administrator account claimed by ${adminUser.fullName} (${adminUser.email})`,
    });

    const token = signSessionToken(adminUser);
    res.status(201).json({
      token,
      user: toPublicUser(adminUser),
      participantProfile: null,
    });
  });

  router.post('/auth/login', async (req, res) => {
    try {
      const { email, password, expectedRole } = req.body ?? {};
      if (typeof email !== 'string' || typeof password !== 'string' || !email.trim() || !password) {
        res.status(400).json({ error: 'Email and password are required.' });
        return;
      }

      const user = await repo.getUserByEmail(email);
      if (!user) {
        res.status(401).json({ error: 'Invalid email or password.' });
        return;
      }

      const valid = verifyPassword(password, user.passwordSalt, user.passwordHash);
      if (!valid) {
        res.status(401).json({ error: 'Invalid email or password.' });
        return;
      }

      if (user.isBanned) {
        res.status(403).json({
          error: user.banReason
            ? `Your account has been banned from accessing this portal. Reason: ${user.banReason}`
            : 'Your account has been banned from accessing this portal by an Administrator.',
        });
        return;
      }

      if (!user.isActive) {
        res.status(403).json({
          error: 'Your account has been deactivated by an Administrator.',
        });
        return;
      }

      if (expectedRole && user.role !== expectedRole) {
        res.status(403).json({
          error: `This account has role ${user.role.replace('_', ' ')} and cannot sign into the ${String(expectedRole).replace('_', ' ')} portal.`,
        });
        return;
      }

      const now = Date.now();
      const updatedUser: UserRecord = {
        ...user,
        lastLoginAt: now,
        updatedAt: Math.max(user.updatedAt, now),
      };
      await repo.saveUser(updatedUser);

      const participantProfile =
        updatedUser.role === 'PARTICIPANT' ? await repo.getParticipantById(updatedUser.id) : null;
      const token = signSessionToken(updatedUser);

      res.json({
        token,
        user: toPublicUser(updatedUser),
        participantProfile,
      });
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Unable to complete sign-in.',
      });
    }
  });

  router.post('/auth/firebase', async (req, res) => {
    try {
      const { idToken, registrationProfile } = req.body ?? {};
      if (typeof idToken !== 'string' || !idToken.trim()) {
        res.status(400).json({ error: 'Firebase ID token is required.' });
        return;
      }

      const decoded = await verifyFirebaseIdToken(idToken.trim());
      const uid = decoded.uid;
      const rawEmail = typeof decoded.email === 'string' ? decoded.email.trim().toLowerCase() : '';
      const emailVerified = Boolean(decoded.email_verified);
      const signInProvider =
        typeof decoded.firebase?.sign_in_provider === 'string'
          ? decoded.firebase.sign_in_provider
          : 'firebase';

      if (!uid || !rawEmail) {
        res.status(400).json({
          error: 'Your Firebase Authentication account must include a valid email address.',
        });
        return;
      }

      const now = Date.now();
      let user = await repo.getUserByUid(uid);

      if (!user) {
        const byEmail = await repo.getUserByEmail(rawEmail);
        if (byEmail) {
          // Account linking guard: only link a new Firebase provider to an existing email
          // if the Firebase token proves email ownership (`email_verified === true`)
          // or if it matches the existing linked uid.
          if (!emailVerified && byEmail.uid && byEmail.uid !== uid) {
            res.status(403).json({
              error:
                'This email is already associated with another sign-in method. Please sign in with your verified email or link accounts.',
            });
            return;
          }
          if (!emailVerified && signInProvider === 'password') {
            // If an existing scrypt/Google account exists and user signed in via unverified password signup
            // under Firebase, require original login/linking instead of hijacking unverified email.
            res.status(409).json({
              error:
                'An account with this email already exists. Please sign in with your existing method or Continue with Google.',
            });
            return;
          }
          user = byEmail;
        }
      }

      const regInput =
        registrationProfile && typeof registrationProfile === 'object' ? registrationProfile : {};
      const submittedName =
        typeof regInput.fullName === 'string' && regInput.fullName.trim().length >= 2
          ? regInput.fullName.trim()
          : '';
      const tokenDisplayName =
        typeof decoded.name === 'string' && decoded.name.trim().length >= 2
          ? decoded.name.trim()
          : '';
      const fallbackName = rawEmail.split('@')[0] || 'Participant';

      if (user) {
        if (user.isBanned || user.accountStatus === 'BANNED') {
          res.status(403).json({
            error: user.banReason
              ? `Your account has been banned from accessing this portal. Reason: ${user.banReason}`
              : 'Your account has been banned from accessing this portal by an Administrator.',
          });
          return;
        }
        if (!user.isActive || user.accountStatus === 'INACTIVE') {
          res.status(403).json({
            error: 'Your account has been deactivated by an Administrator.',
          });
          return;
        }

        const providers = Array.from(
          new Set([...(user.authProviders ?? []), signInProvider])
        );

        user = {
          ...user,
          uid,
          fullName: user.fullName || submittedName || tokenDisplayName || fallbackName,
          authProviders: providers,
          lastLoginAt: now,
          updatedAt: now,
        };
        await repo.saveUser(user);
      } else {
        // Brand-new Firebase Auth user: strictly enforce PARTICIPANT role server-side
        const participantId = genParticipantCode();
        const resolvedName = submittedName || tokenDisplayName || fallbackName;
        const college =
          typeof regInput.college === 'string' ? regInput.college.trim() : '';
        const batchYear =
          typeof regInput.batchYear === 'string' ? regInput.batchYear.trim() : '';
        const mobileNumber =
          typeof regInput.mobileNumber === 'string' ? regInput.mobileNumber.trim() : '';
        const state =
          typeof regInput.state === 'string' ? regInput.state.trim() : '';
        const studentId =
          typeof regInput.studentId === 'string' && regInput.studentId.trim()
            ? regInput.studentId.trim()
            : undefined;

        const placeholderCred = hashPassword(crypto.randomBytes(24).toString('hex'));
        user = {
          id: uid,
          uid,
          email: rawEmail,
          fullName: resolvedName,
          name: resolvedName,
          role: 'PARTICIPANT',
          passwordHash: placeholderCred.hash,
          passwordSalt: placeholderCred.salt,
          organization: college || 'IMA Medical Students Network',
          college: college || undefined,
          batchYear: batchYear || undefined,
          mobile: mobileNumber || undefined,
          participantId,
          accountStatus: 'ACTIVE',
          authProviders: [signInProvider],
          createdAt: now,
          updatedAt: now,
          lastLoginAt: now,
          isActive: true,
          isBanned: false,
          bannedAt: null,
          bannedBy: null,
        };

        const profile: ParticipantProfile = {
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
          updatedAt: now,
        };

        await repo.saveUserAndParticipant(user, profile);
      }

      let participantProfile: ParticipantProfile | null = null;
      if (user.role === 'PARTICIPANT') {
        participantProfile = await repo.getParticipantById(user.id);
        if (!participantProfile) {
          const participantId = user.participantId || genParticipantCode();
          participantProfile = {
            id: user.id,
            uid,
            participantId,
            fullName: user.fullName,
            email: user.email,
            mobileNumber: user.mobile ?? '',
            college: user.college ?? user.organization ?? '',
            batchYear: user.batchYear ?? '',
            state: '',
            phoneVerified: false,
            createdAt: now,
            updatedAt: now,
          };
          if (!user.participantId) {
            user = { ...user, participantId };
            await repo.saveUserAndParticipant(user, participantProfile);
          } else {
            await repo.saveParticipant(participantProfile);
          }
        }
      }

      const needsProfileCompletion =
        user.role === 'PARTICIPANT' &&
        (!participantProfile?.college ||
          !participantProfile?.mobileNumber ||
          !participantProfile?.batchYear ||
          !participantProfile?.state);

      const token = signSessionToken(user);
      res.json({
        token,
        user: toPublicUser(user),
        participantProfile,
        needsProfileCompletion,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to verify Firebase credentials.';
      const statusCode =
        msg.toLowerCase().includes('token') || msg.toLowerCase().includes('argument') ? 401 : 500;
      res.status(statusCode).json({ error: msg });
    }
  });

  router.post('/auth/participant/register', async (req, res) => {
    const { fullName, email, password, mobileNumber, college, batchYear, state, studentId } =
      req.body ?? {};

    if (typeof fullName !== 'string' || fullName.trim().length < 2) {
      res.status(400).json({ error: 'Full name is required (minimum 2 characters).' });
      return;
    }
    if (typeof email !== 'string' || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) {
      res.status(400).json({ error: 'Enter a valid email address.' });
      return;
    }
    if (typeof password !== 'string' || password.length < 8) {
      res.status(400).json({ error: 'Password must be at least 8 characters.' });
      return;
    }
    if (typeof mobileNumber !== 'string' || !/^[0-9+\-\s]{10,15}$/.test(mobileNumber.trim())) {
      res.status(400).json({ error: 'Enter a valid 10-digit mobile number.' });
      return;
    }
    if (typeof college !== 'string' || college.trim().length < 2) {
      res.status(400).json({ error: 'Medical college name is required.' });
      return;
    }
    if (typeof batchYear !== 'string' || !batchYear.trim()) {
      res.status(400).json({ error: 'Batch year is required.' });
      return;
    }
    if (typeof state !== 'string' || !state.trim()) {
      res.status(400).json({ error: 'State / UT is required.' });
      return;
    }

    const existing = await repo.getUserByEmail(email);
    if (existing) {
      res.status(409).json({ error: 'An account with this email is already registered. Please sign in.' });
      return;
    }

    const now = Date.now();
    const userId = genId('part');
    const participantId = genParticipantCode();
    const { hash, salt } = hashPassword(password);

    const user: UserRecord = {
      id: userId,
      email: email.trim().toLowerCase(),
      fullName: fullName.trim(),
      name: fullName.trim(),
      role: 'PARTICIPANT',
      passwordHash: hash,
      passwordSalt: salt,
      organization: college.trim(),
      college: college.trim(),
      batchYear: batchYear.trim(),
      mobile: mobileNumber.trim(),
      participantId,
      accountStatus: 'ACTIVE',
      authProviders: ['password'],
      createdAt: now,
      updatedAt: now,
      lastLoginAt: now,
      isActive: true,
      isBanned: false,
      bannedAt: null,
      bannedBy: null,
    };

    const profile: ParticipantProfile = {
      id: userId,
      participantId,
      fullName: fullName.trim(),
      email: email.trim().toLowerCase(),
      mobileNumber: mobileNumber.trim(),
      college: college.trim(),
      batchYear: batchYear.trim(),
      state: state.trim(),
      studentId: typeof studentId === 'string' && studentId.trim() ? studentId.trim() : undefined,
      phoneVerified: false,
      createdAt: now,
      updatedAt: now,
    };

    await repo.saveUserAndParticipant(user, profile);

    const token = signSessionToken(user);
    res.status(201).json({
      token,
      user: toPublicUser(user),
      participantProfile: profile,
    });
  });

  router.get('/auth/me', requireAuth, async (req: AuthenticatedRequest, res) => {
    const participantProfile =
      req.user?.role === 'PARTICIPANT' ? await repo.getParticipantById(req.user.id) : null;
    res.json({ user: req.user, participantProfile });
  });

  router.put(
    '/participant/profile',
    requireAuth,
    requireRole('PARTICIPANT'),
    async (req: AuthenticatedRequest, res) => {
      const { fullName, mobileNumber, college, batchYear, state, studentId } = req.body ?? {};
      if (typeof fullName !== 'string' || fullName.trim().length < 2) {
        res.status(400).json({ error: 'Full name is required (minimum 2 characters).' });
        return;
      }
      if (typeof mobileNumber !== 'string' || !/^[0-9+\-\s]{10,15}$/.test(mobileNumber.trim())) {
        res.status(400).json({ error: 'Enter a valid 10-digit mobile number.' });
        return;
      }
      if (typeof college !== 'string' || college.trim().length < 2) {
        res.status(400).json({ error: 'Medical college name is required.' });
        return;
      }
      if (typeof batchYear !== 'string' || !batchYear.trim()) {
        res.status(400).json({ error: 'Batch year is required.' });
        return;
      }
      if (typeof state !== 'string' || !state.trim()) {
        res.status(400).json({ error: 'State / UT is required.' });
        return;
      }

      const existingUser = await repo.getUserById(req.user!.id);
      if (!existingUser) {
        res.status(404).json({ error: 'User account not found.' });
        return;
      }

      const existingProfile = await repo.getParticipantById(existingUser.id);
      const participantId =
        existingProfile?.participantId || existingUser.participantId || genParticipantCode();
      const now = Date.now();

      const updatedUser: UserRecord = {
        ...existingUser,
        fullName: fullName.trim(),
        name: fullName.trim(),
        organization: college.trim(),
        college: college.trim(),
        batchYear: batchYear.trim(),
        mobile: mobileNumber.trim(),
        participantId,
        updatedAt: now,
      };

      const updatedProfile: ParticipantProfile = {
        id: existingUser.id,
        uid: existingUser.uid,
        participantId,
        fullName: fullName.trim(),
        email: existingUser.email,
        mobileNumber: mobileNumber.trim(),
        college: college.trim(),
        batchYear: batchYear.trim(),
        state: state.trim(),
        studentId: typeof studentId === 'string' && studentId.trim() ? studentId.trim() : undefined,
        phoneVerified: existingProfile?.phoneVerified ?? false,
        createdAt: existingProfile?.createdAt ?? existingUser.createdAt,
        updatedAt: now,
      };

      await repo.saveUserAndParticipant(updatedUser, updatedProfile);

      res.json({
        user: toPublicUser(updatedUser),
        participantProfile: updatedProfile,
      });
    }
  );

  // ==========================================================================
  // 2. ADMINISTRATOR ROUTES (Strictly ADMIN Role)
  // ==========================================================================

  router.get('/admin/overview', requireAuth, requireRole('ADMIN'), async (_req, res) => {
    const stats = await repo.getAdminOverviewCounts();
    res.json(stats);
  });

  router.get('/admin/quiz-masters', requireAuth, requireRole('ADMIN'), async (_req, res) => {
    try {
      const qms = await repo.listUsers('QUIZ_MASTER');
      res.json(qms.map(toPublicUser));
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to list Quiz Masters.' });
    }
  });

  // --------------------------------------------------------------------------
  // Full Admin User Directory & Access Control (Paginated + Aggregate Counts)
  // --------------------------------------------------------------------------
  router.get('/admin/users', requireAuth, requireRole('ADMIN'), async (req, res) => {
    try {
      const rawRole = typeof req.query.role === 'string' ? req.query.role.trim() : '';
      const roleFilter: UserRole | undefined =
        rawRole === 'ADMIN' || rawRole === 'QUIZ_MASTER' || rawRole === 'PARTICIPANT'
          ? rawRole
          : undefined;
      const rawStatus = typeof req.query.status === 'string' ? req.query.status.trim() : '';
      const statusFilter =
        rawStatus === 'ACTIVE' || rawStatus === 'BANNED' ? rawStatus : undefined;
      const rawLimit = Number(req.query.limit);
      const limit = Number.isFinite(rawLimit) && rawLimit > 0 ? Math.min(100, Math.floor(rawLimit)) : 25;
      const cursor = typeof req.query.cursor === 'string' && req.query.cursor.trim() ? req.query.cursor.trim() : null;

      const [page, counts] = await Promise.all([
        repo.listUsersPage({
          role: roleFilter,
          status: statusFilter,
          limit,
          cursor,
        }),
        repo.getUserDirectoryCounts(),
      ]);

      const entries: AdminUserDirectoryEntry[] = await Promise.all(
        page.items.map(async (u) => {
          const [profile, registrationCount, sessionCount] = await Promise.all([
            u.role === 'PARTICIPANT' ? repo.getParticipantById(u.id) : Promise.resolve(null),
            repo.countRegistrationsByUser(u.id),
            repo.countSessionsByUser(u.id),
          ]);
          return {
            ...toPublicUser(u),
            isSuperAdmin: Boolean(u.isSuperAdmin || isSuperAdminEmail(u.email)),
            participantProfile: profile,
            registrationCount,
            sessionCount,
          };
        })
      );

      const responseBody: AdminUsersPageResponse = {
        items: entries,
        nextCursor: page.nextCursor,
        hasMore: page.hasMore,
        counts,
      };
      res.json(responseBody);
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to load user directory.' });
    }
  });

  router.post('/admin/users', requireAuth, requireRole('ADMIN'), async (req: AuthenticatedRequest, res) => {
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
        studentId,
      } = req.body ?? {};

      const validRoles: UserRole[] = ['ADMIN', 'QUIZ_MASTER', 'PARTICIPANT'];
      if (typeof role !== 'string' || !validRoles.includes(role as UserRole)) {
        res.status(400).json({ error: 'Select a valid role (ADMIN, QUIZ_MASTER, or PARTICIPANT).' });
        return;
      }
      if (typeof fullName !== 'string' || fullName.trim().length < 2) {
        res.status(400).json({ error: 'Full name is required (minimum 2 characters).' });
        return;
      }
      if (typeof email !== 'string' || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) {
        res.status(400).json({ error: 'Enter a valid email address.' });
        return;
      }
      if (typeof password !== 'string' || password.length < 6) {
        res.status(400).json({ error: 'Password must be at least 6 characters.' });
        return;
      }

      const normEmail = email.trim().toLowerCase();
      const existing = await repo.getUserByEmail(normEmail);
      if (existing) {
        res.status(409).json({ error: 'A user with this email already exists.' });
        return;
      }

      const now = Date.now();
      const { hash, salt } = hashPassword(password);
      const typedRole = role as UserRole;
      const prefix = typedRole === 'ADMIN' ? 'usr' : typedRole === 'QUIZ_MASTER' ? 'qm' : 'part';
      const userId = genId(prefix);
      const participantCode = typedRole === 'PARTICIPANT' ? genParticipantCode() : undefined;

      const user: UserRecord = {
        id: userId,
        email: normEmail,
        fullName: fullName.trim(),
        role: typedRole,
        passwordHash: hash,
        passwordSalt: salt,
        organization:
          typeof organization === 'string' && organization.trim()
            ? organization.trim()
            : typeof college === 'string' && college.trim()
              ? college.trim()
              : '',
        designation:
          typeof designation === 'string' && designation.trim()
            ? designation.trim()
            : typedRole === 'ADMIN'
              ? 'Administrator'
              : typedRole === 'QUIZ_MASTER'
                ? 'Quiz Master'
                : undefined,
        participantId: participantCode,
        createdAt: now,
        updatedAt: now,
        isActive: true,
        isBanned: false,
        bannedAt: null,
        bannedBy: null,
        isSuperAdmin: isSuperAdminEmail(normEmail),
      };

      let profile: ParticipantProfile | null = null;
      if (typedRole === 'PARTICIPANT' && participantCode) {
        profile = {
          id: userId,
          participantId: participantCode,
          fullName: user.fullName,
          email: normEmail,
          mobileNumber: typeof mobileNumber === 'string' && mobileNumber.trim() ? mobileNumber.trim() : '0000000000',
          college:
            typeof college === 'string' && college.trim()
              ? college.trim()
              : user.organization || 'IMA Medical Students Network',
          batchYear: typeof batchYear === 'string' && batchYear.trim() ? batchYear.trim() : '2024',
          state: typeof state === 'string' && state.trim() ? state.trim() : 'Not Specified',
          studentId: typeof studentId === 'string' && studentId.trim() ? studentId.trim() : undefined,
          phoneVerified: false,
          createdAt: now,
          updatedAt: now,
        };
        await repo.saveUserAndParticipant(user, profile);
      } else {
        await repo.saveUser(user);
      }

      await logAudit({
        req,
        action: 'USER_CREATED',
        targetType: 'USER',
        targetId: user.id,
        summary: `Created ${typedRole} account for ${user.fullName} (${user.email})`,
      });

      const entry: AdminUserDirectoryEntry = {
        ...toPublicUser(user),
        participantProfile: profile,
        registrationCount: 0,
        sessionCount: 0,
      };
      res.status(201).json(entry);
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to create user.' });
    }
  });

  router.put('/admin/users/:userId', requireAuth, requireRole('ADMIN'), async (req: AuthenticatedRequest, res) => {
    try {
      const target = await repo.getUserById(req.params.userId);
      if (!target) {
        res.status(404).json({ error: 'User not found.' });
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
        studentId,
      } = req.body ?? {};

      const validRoles: UserRole[] = ['ADMIN', 'QUIZ_MASTER', 'PARTICIPANT'];
      const nextRole: UserRole =
        typeof role === 'string' && validRoles.includes(role as UserRole)
          ? (role as UserRole)
          : target.role;

      if (targetIsSuperAdmin && nextRole !== 'ADMIN') {
        res.status(403).json({ error: 'Super Administrator role cannot be changed.' });
        return;
      }
      if (targetIsSuperAdmin && isActive === false) {
        res.status(403).json({ error: 'Super Administrator account cannot be deactivated.' });
        return;
      }

      let nextEmail = target.email;
      if (typeof email === 'string' && email.trim()) {
        const candidate = email.trim().toLowerCase();
        if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(candidate)) {
          res.status(400).json({ error: 'Enter a valid email address.' });
          return;
        }
        if (targetIsSuperAdmin && candidate !== target.email.toLowerCase()) {
          res.status(403).json({ error: 'Super Administrator email cannot be reassigned.' });
          return;
        }
        if (candidate !== target.email.toLowerCase()) {
          const conflict = await repo.getUserByEmail(candidate);
          if (conflict && conflict.id !== target.id) {
            res.status(409).json({ error: 'Another user already uses this email address.' });
            return;
          }
          nextEmail = candidate;
        }
      }

      let passwordHash = target.passwordHash;
      let passwordSalt = target.passwordSalt;
      if (typeof password === 'string' && password.length > 0) {
        if (password.length < 6) {
          res.status(400).json({ error: 'New password must be at least 6 characters.' });
          return;
        }
        const hashed = hashPassword(password);
        passwordHash = hashed.hash;
        passwordSalt = hashed.salt;
      }

      const now = Date.now();
      const nextParticipantId =
        nextRole === 'PARTICIPANT' ? target.participantId || genParticipantCode() : target.participantId;

      const updatedUser: UserRecord = {
        ...target,
        fullName:
          typeof fullName === 'string' && fullName.trim().length >= 2
            ? fullName.trim()
            : target.fullName,
        email: nextEmail,
        role: nextRole,
        passwordHash,
        passwordSalt,
        organization:
          typeof organization === 'string' ? organization.trim() : target.organization,
        designation:
          typeof designation === 'string' ? designation.trim() : target.designation,
        participantId: nextParticipantId,
        isActive: typeof isActive === 'boolean' ? isActive : target.isActive,
        updatedAt: now,
      };

      let profile = await repo.getParticipantById(target.id);
      if (nextRole === 'PARTICIPANT') {
        profile = {
          id: target.id,
          participantId: nextParticipantId || genParticipantCode(),
          fullName: updatedUser.fullName,
          email: updatedUser.email,
          mobileNumber:
            typeof mobileNumber === 'string' && mobileNumber.trim()
              ? mobileNumber.trim()
              : profile?.mobileNumber || '0000000000',
          college:
            typeof college === 'string' && college.trim()
              ? college.trim()
              : profile?.college || updatedUser.organization || 'IMA Medical Students Network',
          batchYear:
            typeof batchYear === 'string' && batchYear.trim()
              ? batchYear.trim()
              : profile?.batchYear || '2024',
          state:
            typeof state === 'string' && state.trim()
              ? state.trim()
              : profile?.state || 'Not Specified',
          studentId:
            typeof studentId === 'string'
              ? studentId.trim() || undefined
              : profile?.studentId,
          phoneVerified: profile?.phoneVerified ?? false,
          createdAt: profile?.createdAt ?? target.createdAt,
          updatedAt: now,
        };
        await repo.saveUserAndParticipant(updatedUser, profile);
      } else {
        await repo.saveUser(updatedUser);
      }

      if (!updatedUser.isActive) {
        liveHub?.disconnectUser(updatedUser.id, 'Your account was deactivated by an Administrator.');
      }

      await logAudit({
        req,
        action: 'USER_UPDATED',
        targetType: 'USER',
        targetId: updatedUser.id,
        summary: `Updated user ${updatedUser.fullName} (${updatedUser.email}, role: ${updatedUser.role})`,
      });

      const [registrationCount, sessionCount] = await Promise.all([
        repo.countRegistrationsByUser(updatedUser.id),
        repo.countSessionsByUser(updatedUser.id),
      ]);

      const entry: AdminUserDirectoryEntry = {
        ...toPublicUser(updatedUser),
        isSuperAdmin: Boolean(updatedUser.isSuperAdmin || isSuperAdminEmail(updatedUser.email)),
        participantProfile: profile,
        registrationCount,
        sessionCount,
      };
      res.json(entry);
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to update user.' });
    }
  });

  router.post(
    '/admin/users/:userId/ban',
    requireAuth,
    requireRole('ADMIN'),
    async (req: AuthenticatedRequest, res) => {
      try {
        const target = await repo.getUserById(req.params.userId);
        if (!target) {
          res.status(404).json({ error: 'User not found.' });
          return;
        }

        const { banned, reason } = req.body ?? {};
        const shouldBan = Boolean(banned);

        if (shouldBan && (target.isSuperAdmin || isSuperAdminEmail(target.email))) {
          res.status(403).json({ error: 'Super Administrator cannot be banned.' });
          return;
        }
        if (shouldBan && req.user?.id === target.id) {
          res.status(400).json({ error: 'You cannot ban your own active Administrator account.' });
          return;
        }

        const now = Date.now();
        const updated: UserRecord = {
          ...target,
          isBanned: shouldBan,
          banReason: shouldBan && typeof reason === 'string' && reason.trim() ? reason.trim() : undefined,
          bannedAt: shouldBan ? now : null,
          bannedBy: shouldBan ? req.user?.id ?? null : null,
          updatedAt: now,
        };

        await repo.saveUser(updated);

        if (shouldBan) {
          liveHub?.disconnectUser(
            updated.id,
            updated.banReason
              ? `Your account has been banned. Reason: ${updated.banReason}`
              : 'Your account has been banned by an Administrator.'
          );
        }

        await logAudit({
          req,
          action: shouldBan ? 'USER_BANNED' : 'USER_UNBANNED',
          targetType: 'USER',
          targetId: updated.id,
          summary: shouldBan
            ? `Banned user ${updated.fullName} (${updated.email})${updated.banReason ? ` — Reason: ${updated.banReason}` : ''}`
            : `Restored portal access (unbanned) for ${updated.fullName} (${updated.email})`,
        });

        res.json(toPublicUser(updated));
      } catch (err) {
        res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to update ban status.' });
      }
    }
  );

  router.delete(
    '/admin/users/:userId',
    requireAuth,
    requireRole('ADMIN'),
    async (req: AuthenticatedRequest, res) => {
      try {
        const target = await repo.getUserById(req.params.userId);
        if (!target) {
          res.status(404).json({ error: 'User not found.' });
          return;
        }

        if (target.isSuperAdmin || isSuperAdminEmail(target.email)) {
          res.status(403).json({ error: 'Super Administrator account cannot be deleted.' });
          return;
        }
        if (req.user?.id === target.id) {
          res.status(400).json({ error: 'You cannot delete your own active Administrator account.' });
          return;
        }

        liveHub?.disconnectUser(target.id, 'Your account has been deleted by an Administrator.');
        await repo.removeQuizMasterFromQuizzesAndDeleteUser(target.id);

        await logAudit({
          req,
          action: 'USER_DELETED',
          targetType: 'USER',
          targetId: target.id,
          summary: `Permanently deleted ${target.role} account ${target.fullName} (${target.email})`,
        });

        res.json({ deleted: true, userId: target.id });
      } catch (err) {
        res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to delete user.' });
      }
    }
  );

  router.post('/admin/quiz-masters', requireAuth, requireRole('ADMIN'), async (req: AuthenticatedRequest, res) => {
    const { fullName, email, password, organization, designation } = req.body ?? {};
    if (typeof fullName !== 'string' || fullName.trim().length < 2) {
      res.status(400).json({ error: 'Quiz Master full name is required.' });
      return;
    }
    if (typeof email !== 'string' || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) {
      res.status(400).json({ error: 'Valid email address is required.' });
      return;
    }
    if (typeof password !== 'string' || password.length < 8) {
      res.status(400).json({ error: 'Temporary password must be at least 8 characters.' });
      return;
    }

    const existing = await repo.getUserByEmail(email);
    if (existing) {
      res.status(409).json({ error: 'A user with this email already exists.' });
      return;
    }

    const now = Date.now();
    const { hash, salt } = hashPassword(password);
    const qm: UserRecord = {
      id: genId('qm'),
      email: email.trim().toLowerCase(),
      fullName: fullName.trim(),
      role: 'QUIZ_MASTER',
      passwordHash: hash,
      passwordSalt: salt,
      organization: typeof organization === 'string' ? organization.trim() : '',
      designation: typeof designation === 'string' ? designation.trim() : 'Quiz Master',
      createdAt: now,
      updatedAt: now,
      isActive: true,
    };

    await repo.saveUser(qm);
    await logAudit({
      req,
      action: 'QUIZ_MASTER_CREATED',
      targetType: 'USER',
      targetId: qm.id,
      summary: `Created Quiz Master account for ${qm.fullName} (${qm.email})`,
    });

    res.status(201).json(toPublicUser(qm));
  });

  router.get('/admin/quizzes', requireAuth, requireRole('ADMIN'), async (_req, res) => {
    const quizzes = await repo.listQuizzes();

    const enriched = await Promise.all(
      quizzes.map(async (quiz) => {
        const [questions, registrationCount, activeSessionCount, submittedCount, autoSubmittedCount] =
          await Promise.all([
            combineQuestionsWithKeys(quiz.id),
            typeof quiz.registeredCount === 'number'
              ? Promise.resolve(quiz.registeredCount)
              : repo.countRegistrationsByQuiz(quiz.id),
            repo.countSessionsByQuizAndStatus(quiz.id, 'IN_PROGRESS'),
            repo.countSessionsByQuizAndStatus(quiz.id, 'SUBMITTED'),
            repo.countSessionsByQuizAndStatus(quiz.id, 'AUTO_SUBMITTED'),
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

    res.json(enriched);
  });

  router.post('/admin/quizzes', requireAuth, requireRole('ADMIN'), async (req: AuthenticatedRequest, res) => {
    const body = req.body ?? {};
    const title = typeof body.title === 'string' ? body.title.trim() : '';
    if (title.length < 3) {
      res.status(400).json({ error: 'Event title must be at least 3 characters.' });
      return;
    }

    const durationMinutes = Number(body.durationMinutes) > 0 ? Number(body.durationMinutes) : 30;
    const participantCapacity =
      Number(body.participantCapacity) > 0 ? Math.floor(Number(body.participantCapacity)) : 500;

    let flyer: FlyerMetadata | null = null;
    if (typeof body.flyerUrl === 'string' && body.flyerUrl.trim()) {
      const parsed = parseAndValidateFlyerUrl(body.flyerUrl);
      if (!parsed.isValid) {
        res.status(400).json({ error: parsed.error ?? 'Invalid flyer URL.' });
        return;
      }
      if (parsed.sourceType !== 'NONE') {
        flyer = {
          originalUrl: parsed.originalUrl,
          displayUrl: parsed.displayUrl,
          fallbackUrl: parsed.fallbackUrl,
          sourceType: parsed.sourceType,
          driveFileId: parsed.driveFileId,
          updatedAt: Date.now(),
          updatedBy: req.user!.id,
        };
      }
    }

    const now = Date.now();
    const initialStatus: QuizStatus =
      body.status === 'PUBLISHED' || body.status === 'PREPARATION' || body.status === 'DRAFT'
        ? body.status
        : 'DRAFT';

    const assignedIds = Array.isArray(body.assignedQuizMasterIds)
      ? body.assignedQuizMasterIds.filter((id: unknown): id is string => typeof id === 'string')
      : [];

    const quiz: QuizEvent = {
      id: genId('quiz'),
      title,
      shortDescription: typeof body.shortDescription === 'string' ? body.shortDescription.trim() : '',
      detailedDescription: typeof body.detailedDescription === 'string' ? body.detailedDescription.trim() : '',
      organizingCommittee:
        typeof body.organizingCommittee === 'string' && body.organizingCommittee.trim()
          ? body.organizingCommittee.trim()
          : 'IMA MSN National Council 2026',
      category: typeof body.category === 'string' ? body.category.trim() : 'General Medical Quiz',
      competitionScope:
        body.competitionScope === 'STATE_LEVEL' || body.competitionScope === 'INTERCOLLEGE'
          ? body.competitionScope
          : 'NATIONAL_COUNCIL',
      eligibilityCriteria:
        typeof body.eligibilityCriteria === 'string' ? body.eligibilityCriteria.trim() : '',
      targetAudience: typeof body.targetAudience === 'string' ? body.targetAudience.trim() : '',
      collegeRestrictions:
        typeof body.collegeRestrictions === 'string' ? body.collegeRestrictions.trim() : '',
      yearRestrictions: typeof body.yearRestrictions === 'string' ? body.yearRestrictions.trim() : '',
      registrationOpensAt:
        typeof body.registrationOpensAt === 'string' ? body.registrationOpensAt.trim() : '',
      registrationClosesAt:
        typeof body.registrationClosesAt === 'string' ? body.registrationClosesAt.trim() : '',
      registrationOpen: Boolean(body.registrationOpen ?? initialStatus === 'PUBLISHED'),
      quizStartsAt: typeof body.quizStartsAt === 'string' ? body.quizStartsAt.trim() : '',
      durationMinutes,
      participantCapacity,
      contactName: typeof body.contactName === 'string' ? body.contactName.trim() : '',
      contactEmail: typeof body.contactEmail === 'string' ? body.contactEmail.trim() : '',
      contactPhone: typeof body.contactPhone === 'string' ? body.contactPhone.trim() : '',
      instructions:
        typeof body.instructions === 'string' && body.instructions.trim()
          ? body.instructions.trim()
          : 'Read every question carefully. Keep the examination window in fullscreen and do not switch tabs during the test.',
      termsAndConditions:
        typeof body.termsAndConditions === 'string' ? body.termsAndConditions.trim() : '',
      flyer,
      status: initialStatus,
      resultApprovalStatus: 'NOT_PREPARED',
      assignedQuizMasterIds: assignedIds,
      config: createDefaultExamConfig(durationMinutes),
      startedAt: null,
      pausedAt: null,
      endedAt: null,
      createdBy: req.user!.id,
      createdAt: now,
      updatedAt: now,
    };

    await repo.saveQuiz(quiz);
    await logAudit({
      req,
      action: 'QUIZ_CREATED',
      targetType: 'QUIZ',
      targetId: quiz.id,
      summary: `Created quiz event "${quiz.title}" (${quiz.status})`,
    });

    if (flyer) {
      await logAudit({
        req,
        action: 'FLYER_UPDATED',
        targetType: 'QUIZ',
        targetId: quiz.id,
        summary: `Attached ${flyer.sourceType} flyer to "${quiz.title}"`,
      });
    }

    res.status(201).json(quiz);
  });

  router.put('/admin/quizzes/:quizId', requireAuth, requireRole('ADMIN'), async (req: AuthenticatedRequest, res) => {
    const quiz = await repo.getQuizById(req.params.quizId);
    if (!quiz) {
      res.status(404).json({ error: 'Quiz event not found.' });
      return;
    }

    const body = req.body ?? {};
    const prevStatus = quiz.status;
    const prevFlyerUrl = quiz.flyer?.originalUrl ?? '';

    let nextFlyer: FlyerMetadata | null = quiz.flyer;
    let flyerAction: 'UPDATED' | 'REMOVED' | 'NONE' = 'NONE';

    if (body.removeFlyer === true) {
      if (quiz.flyer) flyerAction = 'REMOVED';
      nextFlyer = null;
    } else if (typeof body.flyerUrl === 'string') {
      const trimmed = body.flyerUrl.trim();
      if (!trimmed) {
        if (quiz.flyer) flyerAction = 'REMOVED';
        nextFlyer = null;
      } else if (trimmed !== prevFlyerUrl) {
        const parsed = parseAndValidateFlyerUrl(trimmed);
        if (!parsed.isValid) {
          res.status(400).json({ error: parsed.error ?? 'Invalid flyer URL.' });
          return;
        }
        nextFlyer = {
          originalUrl: parsed.originalUrl,
          displayUrl: parsed.displayUrl,
          fallbackUrl: parsed.fallbackUrl,
          sourceType: parsed.sourceType,
          driveFileId: parsed.driveFileId,
          updatedAt: Date.now(),
          updatedBy: req.user!.id,
        };
        flyerAction = 'UPDATED';
      }
    }

    const nextDurationMinutes =
      body.durationMinutes !== undefined && Number(body.durationMinutes) > 0
        ? Number(body.durationMinutes)
        : quiz.durationMinutes;

    const allowedStatuses: QuizStatus[] = [
      'DRAFT',
      'PREPARATION',
      'READY',
      'PUBLISHED',
      'LIVE',
      'PAUSED',
      'COMPLETED',
      'ARCHIVED',
    ];
    const nextStatus =
      typeof body.status === 'string' && allowedStatuses.includes(body.status as QuizStatus)
        ? (body.status as QuizStatus)
        : quiz.status;

    const updated: QuizEvent = {
      ...quiz,
      title: typeof body.title === 'string' && body.title.trim().length >= 3 ? body.title.trim() : quiz.title,
      shortDescription:
        typeof body.shortDescription === 'string' ? body.shortDescription.trim() : quiz.shortDescription,
      detailedDescription:
        typeof body.detailedDescription === 'string' ? body.detailedDescription.trim() : quiz.detailedDescription,
      organizingCommittee:
        typeof body.organizingCommittee === 'string' ? body.organizingCommittee.trim() : quiz.organizingCommittee,
      category: typeof body.category === 'string' ? body.category.trim() : quiz.category,
      competitionScope:
        body.competitionScope === 'STATE_LEVEL' ||
        body.competitionScope === 'INTERCOLLEGE' ||
        body.competitionScope === 'NATIONAL_COUNCIL'
          ? body.competitionScope
          : quiz.competitionScope,
      eligibilityCriteria:
        typeof body.eligibilityCriteria === 'string' ? body.eligibilityCriteria.trim() : quiz.eligibilityCriteria,
      targetAudience:
        typeof body.targetAudience === 'string' ? body.targetAudience.trim() : quiz.targetAudience,
      collegeRestrictions:
        typeof body.collegeRestrictions === 'string' ? body.collegeRestrictions.trim() : quiz.collegeRestrictions,
      yearRestrictions:
        typeof body.yearRestrictions === 'string' ? body.yearRestrictions.trim() : quiz.yearRestrictions,
      registrationOpensAt:
        typeof body.registrationOpensAt === 'string' ? body.registrationOpensAt.trim() : quiz.registrationOpensAt,
      registrationClosesAt:
        typeof body.registrationClosesAt === 'string' ? body.registrationClosesAt.trim() : quiz.registrationClosesAt,
      registrationOpen:
        typeof body.registrationOpen === 'boolean' ? body.registrationOpen : quiz.registrationOpen,
      quizStartsAt: typeof body.quizStartsAt === 'string' ? body.quizStartsAt.trim() : quiz.quizStartsAt,
      durationMinutes: nextDurationMinutes,
      participantCapacity:
        body.participantCapacity !== undefined && Number(body.participantCapacity) > 0
          ? Math.floor(Number(body.participantCapacity))
          : quiz.participantCapacity,
      contactName: typeof body.contactName === 'string' ? body.contactName.trim() : quiz.contactName,
      contactEmail: typeof body.contactEmail === 'string' ? body.contactEmail.trim() : quiz.contactEmail,
      contactPhone: typeof body.contactPhone === 'string' ? body.contactPhone.trim() : quiz.contactPhone,
      instructions: typeof body.instructions === 'string' ? body.instructions.trim() : quiz.instructions,
      termsAndConditions:
        typeof body.termsAndConditions === 'string' ? body.termsAndConditions.trim() : quiz.termsAndConditions,
      flyer: nextFlyer,
      status: nextStatus,
      config: {
        ...quiz.config,
        totalDurationSeconds:
          body.durationMinutes !== undefined
            ? Math.max(60, Math.round(nextDurationMinutes * 60))
            : quiz.config.totalDurationSeconds,
      },
      updatedAt: Date.now(),
    };

    await repo.saveQuiz(updated);

    if (prevStatus !== updated.status) {
      await logAudit({
        req,
        action: 'QUIZ_STATUS_CHANGED',
        targetType: 'QUIZ',
        targetId: updated.id,
        summary: `Changed status of "${updated.title}" from ${prevStatus} to ${updated.status}`,
      });
    } else {
      await logAudit({
        req,
        action: 'QUIZ_UPDATED',
        targetType: 'QUIZ',
        targetId: updated.id,
        summary: `Updated event details for "${updated.title}"`,
      });
    }

    if (flyerAction === 'UPDATED') {
      await logAudit({
        req,
        action: 'FLYER_UPDATED',
        targetType: 'QUIZ',
        targetId: updated.id,
        summary: `Replaced flyer on "${updated.title}" (${nextFlyer?.sourceType})`,
      });
    } else if (flyerAction === 'REMOVED') {
      await logAudit({
        req,
        action: 'FLYER_REMOVED',
        targetType: 'QUIZ',
        targetId: updated.id,
        summary: `Removed flyer from "${updated.title}"`,
      });
    }

    res.json(updated);
  });

  router.put(
    '/admin/quizzes/:quizId/assign-quiz-masters',
    requireAuth,
    requireRole('ADMIN'),
    async (req: AuthenticatedRequest, res) => {
      const quiz = await repo.getQuizById(req.params.quizId);
      if (!quiz) {
        res.status(404).json({ error: 'Quiz event not found.' });
        return;
      }

      const ids: string[] = Array.isArray(req.body?.assignedQuizMasterIds)
        ? Array.from(
            new Set(
              req.body.assignedQuizMasterIds.filter((v: unknown): v is string => typeof v === 'string')
            )
          )
        : [];

      // Verify all IDs belong to active Quiz Masters
      const validIds: string[] = [];
      for (const id of ids) {
        const u = await repo.getUserById(id);
        if (u && u.role === 'QUIZ_MASTER' && u.isActive) {
          validIds.push(u.id);
        }
      }

      const updated: QuizEvent = {
        ...quiz,
        assignedQuizMasterIds: validIds,
        updatedAt: Date.now(),
      };
      await repo.saveQuiz(updated);

      await logAudit({
        req,
        action: 'QUIZ_MASTER_ASSIGNMENT_CHANGED',
        targetType: 'QUIZ',
        targetId: quiz.id,
        summary: `Updated Quiz Master assignments for "${quiz.title}" (${validIds.length} assigned)`,
      });

      res.json(updated);
    }
  );

  router.delete('/admin/quizzes/:quizId', requireAuth, requireRole('ADMIN'), async (req: AuthenticatedRequest, res) => {
    const quiz = await repo.getQuizById(req.params.quizId);
    if (!quiz) {
      res.status(404).json({ error: 'Quiz event not found.' });
      return;
    }
    await repo.deleteQuiz(quiz.id);
    await logAudit({
      req,
      action: 'QUIZ_DELETED',
      targetType: 'QUIZ',
      targetId: quiz.id,
      summary: `Deleted quiz event "${quiz.title}"`,
    });
    res.json({ deleted: true, id: quiz.id });
  });

  router.get('/admin/registrations', requireAuth, requireRole('ADMIN'), async (req, res) => {
    const quizId = typeof req.query.quizId === 'string' ? req.query.quizId.trim() : '';
    const search = typeof req.query.search === 'string' ? req.query.search.trim().toLowerCase() : '';
    const rawLimit = Number(req.query.limit);
    const limit = Number.isFinite(rawLimit) && rawLimit > 0 ? Math.min(200, Math.floor(rawLimit)) : 50;
    const cursor = typeof req.query.cursor === 'string' && req.query.cursor.trim() ? req.query.cursor.trim() : null;

    const singleQuizPromise = quizId ? repo.getQuizById(quizId) : Promise.resolve(null);
    const quizzesPromise = quizId ? Promise.resolve([]) : repo.listQuizzes();

    if (!search) {
      const [page, singleQuiz, quizzes] = await Promise.all([
        repo.listRegistrationsPage({ quizId: quizId || undefined, limit, cursor }),
        singleQuizPromise,
        quizzesPromise,
      ]);
      const quizTitleById = new Map<string, string>(
        singleQuiz ? [[singleQuiz.id, singleQuiz.title]] : quizzes.map((q) => [q.id, q.title])
      );
      const responseBody: PaginatedResponse<RegistrationRecord & { quizTitle: string }> = {
        items: page.items.map((r) => ({
          ...r,
          quizTitle: quizTitleById.get(r.quizId) ?? 'Unknown Quiz',
        })),
        nextCursor: page.nextCursor,
        hasMore: page.hasMore,
      };
      res.json(responseBody);
      return;
    }

    const [regs, singleQuiz, quizzes] = await Promise.all([
      quizId ? repo.listRegistrationsByQuiz(quizId) : repo.listAllRegistrations(),
      singleQuizPromise,
      quizzesPromise,
    ]);
    const quizTitleById = new Map<string, string>(
      singleQuiz ? [[singleQuiz.id, singleQuiz.title]] : quizzes.map((q) => [q.id, q.title])
    );

    const filtered = regs
      .filter(
        (r) =>
          r.fullName.toLowerCase().includes(search) ||
          r.participantId.toLowerCase().includes(search) ||
          r.email.toLowerCase().includes(search) ||
          r.college.toLowerCase().includes(search) ||
          r.state.toLowerCase().includes(search)
      )
      .slice(0, limit)
      .map((r) => ({
        ...r,
        quizTitle: quizTitleById.get(r.quizId) ?? 'Unknown Quiz',
      }));

    const responseBody: PaginatedResponse<RegistrationRecord & { quizTitle: string }> = {
      items: filtered,
      nextCursor: null,
      hasMore: false,
    };
    res.json(responseBody);
  });

  router.get('/admin/registrations/export.csv', requireAuth, requireRole('ADMIN'), async (req, res) => {
    const quizId = typeof req.query.quizId === 'string' ? req.query.quizId.trim() : '';
    const [regs, quizzes] = await Promise.all([
      quizId ? repo.listRegistrationsByQuiz(quizId) : repo.listAllRegistrations(),
      repo.listQuizzes(),
    ]);
    const quizTitleById = new Map(quizzes.map((q) => [q.id, q.title]));

    const csv = generateCsv(
      [
        'Participant ID',
        'Full Name',
        'Email',
        'Mobile Number',
        'College',
        'Batch Year',
        'State',
        'Student ID',
        'Quiz Title',
        'Status',
        'Registered At (ISO)',
      ],
      regs.map((r) => [
        r.participantId,
        r.fullName,
        r.email,
        r.mobileNumber,
        r.college,
        r.batchYear,
        r.state,
        r.studentId ?? '',
        quizTitleById.get(r.quizId) ?? r.quizId,
        r.status,
        new Date(r.registeredAt).toISOString(),
      ])
    );

    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="imamsn-2026-registrations.csv"');
    res.send(csv);
  });

  router.get('/admin/integrity', requireAuth, requireRole('ADMIN'), async (req, res) => {
    const quizId = typeof req.query.quizId === 'string' ? req.query.quizId.trim() : '';
    const quizzes = quizId
      ? [await repo.getQuizById(quizId)].filter((q): q is QuizEvent => Boolean(q))
      : (await repo.listQuizzes()).filter(
          (q) => q.status === 'LIVE' || q.status === 'PAUSED' || q.status === 'COMPLETED' || q.status === 'ARCHIVED'
        );

    const allSummaries = (
      await Promise.all(quizzes.map((q) => buildIntegritySummariesForQuiz(q)))
    ).flat();

    allSummaries.sort((a, b) => b.riskScore - a.riskScore || (b.lastEventAt ?? 0) - (a.lastEventAt ?? 0));
    res.json(allSummaries);
  });

  router.get('/admin/integrity/session/:sessionId', requireAuth, requireRole('ADMIN', 'QUIZ_MASTER'), async (req: AuthenticatedRequest, res) => {
    const session = await repo.getSessionById(req.params.sessionId);
    if (!session) {
      res.status(404).json({ error: 'Examination session not found.' });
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
      policy: quiz.config.integrityPolicy,
    });
    res.json({ session, summary, events });
  });

  router.get('/admin/reports', requireAuth, requireRole('ADMIN'), async (_req, res) => {
    const reports = await repo.listQuizReports();
    res.json(reports);
  });

  router.post(
    '/admin/reports/:quizId/decision',
    requireAuth,
    requireRole('ADMIN'),
    async (req: AuthenticatedRequest, res) => {
      const quiz = await repo.getQuizById(req.params.quizId);
      const report = await repo.getQuizReport(req.params.quizId);
      if (!quiz || !report) {
        res.status(404).json({ error: 'Prepared examination report not found.' });
        return;
      }

      const decision = req.body?.decision;
      const notes = typeof req.body?.notes === 'string' ? req.body.notes.trim() : '';

      if (decision !== 'APPROVE' && decision !== 'REJECT') {
        res.status(400).json({ error: 'Decision must be APPROVE or REJECT.' });
        return;
      }

      const now = Date.now();
      const nextApprovalStatus =
        decision === 'APPROVE' ? 'APPROVED_PUBLISHED' : 'REJECTED';

      const updatedReport: QuizReportRecord = {
        ...report,
        approvalStatus: nextApprovalStatus,
        reviewedBy: req.user!.id,
        reviewedByName: req.user!.fullName,
        reviewedAt: now,
        reviewNotes: notes || undefined,
      };
      const updatedQuiz: QuizEvent = {
        ...quiz,
        resultApprovalStatus: nextApprovalStatus,
        resultRejectionReason: decision === 'REJECT' ? notes : undefined,
        updatedAt: now,
      };

      await repo.saveQuizReportAndQuiz(updatedReport, updatedQuiz);

      await logAudit({
        req,
        action: decision === 'APPROVE' ? 'RESULTS_APPROVED_PUBLISHED' : 'RESULTS_REJECTED',
        targetType: 'REPORT',
        targetId: quiz.id,
        summary:
          decision === 'APPROVE'
            ? `Approved and published final results for "${quiz.title}"`
            : `Rejected prepared results for "${quiz.title}"${notes ? `: ${notes}` : ''}`,
      });

      res.json({ report: updatedReport, quiz: updatedQuiz });
    }
  );

  router.get('/admin/audit-logs', requireAuth, requireRole('ADMIN'), async (req, res) => {
    const rawLimit = Number(req.query.limit);
    const limit = Number.isFinite(rawLimit) && rawLimit > 0 ? Math.min(200, Math.floor(rawLimit)) : 50;
    const cursor = typeof req.query.cursor === 'string' && req.query.cursor.trim() ? req.query.cursor.trim() : null;
    const page = await repo.listAuditLogsPage({ limit, cursor });
    res.json(page);
  });

  // ==========================================================================
  // 3. QUIZ MASTER ROUTES (Scoped strictly to assigned quizzes)
  // ==========================================================================

  router.get('/qm/quizzes', requireAuth, requireRole('QUIZ_MASTER', 'ADMIN'), async (req: AuthenticatedRequest, res) => {
    const visible =
      req.user!.role === 'ADMIN'
        ? await repo.listQuizzes()
        : await repo.listQuizzesByQuizMaster(req.user!.id);

    const enriched = await Promise.all(
      visible.map(async (quiz) => {
        const [questions, registrationCount, activeSessionCount, submittedCount, autoSubmittedCount] =
          await Promise.all([
            combineQuestionsWithKeys(quiz.id),
            typeof quiz.registeredCount === 'number'
              ? Promise.resolve(quiz.registeredCount)
              : repo.countRegistrationsByQuiz(quiz.id),
            repo.countSessionsByQuizAndStatus(quiz.id, 'IN_PROGRESS'),
            repo.countSessionsByQuizAndStatus(quiz.id, 'SUBMITTED'),
            repo.countSessionsByQuizAndStatus(quiz.id, 'AUTO_SUBMITTED'),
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

    res.json(enriched);
  });

  router.get('/qm/quizzes/:quizId', requireAuth, requireRole('QUIZ_MASTER', 'ADMIN'), async (req: AuthenticatedRequest, res) => {
    const quiz = await assertQuizMasterOrAdminAccess(req, res, req.params.quizId);
    if (!quiz) return;

    const [questions, regs, sessions, integritySummaries, report] = await Promise.all([
      combineQuestionsWithKeys(quiz.id),
      repo.listRegistrationsByQuiz(quiz.id),
      repo.listSessionsByQuiz(quiz.id),
      buildIntegritySummariesForQuiz(quiz),
      repo.getQuizReport(quiz.id),
    ]);

    res.json({
      quiz,
      questions,
      readiness: evaluateExamReadiness(quiz, questions),
      registrations: regs,
      sessions,
      integritySummaries,
      report,
    });
  });

  router.put(
    '/qm/quizzes/:quizId/config',
    requireAuth,
    requireRole('QUIZ_MASTER', 'ADMIN'),
    async (req: AuthenticatedRequest, res) => {
      const quiz = await assertQuizMasterOrAdminAccess(req, res, req.params.quizId);
      if (!quiz) return;

      const body = req.body ?? {};
      const incomingConfig = body.config ?? {};
      const incomingScoring = incomingConfig.scoring ?? {};
      const incomingIntegrity = incomingConfig.integrityPolicy ?? {};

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
            incomingScoring.minScoreLimit === null || incomingScoring.minScoreLimit === ''
              ? null
              : Number.isFinite(Number(incomingScoring.minScoreLimit))
                ? Number(incomingScoring.minScoreLimit)
                : quiz.config.scoring.minScoreLimit,
          maxScoreLimit:
            incomingScoring.maxScoreLimit === null || incomingScoring.maxScoreLimit === ''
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

      const updated: QuizEvent = {
        ...quiz,
        title: typeof body.title === 'string' && body.title.trim().length >= 3 ? body.title.trim() : quiz.title,
        instructions:
          typeof body.instructions === 'string' ? body.instructions.trim() : quiz.instructions,
        durationMinutes: Math.max(1, Math.round(totalDurationSeconds / 60)),
        status:
          quiz.status === 'DRAFT' ? 'PREPARATION' : quiz.status,
        config: updatedConfig,
        updatedAt: Date.now(),
      };

      await repo.saveQuiz(updated);
      await logAudit({
        req,
        action: 'EXAM_CONFIG_UPDATED',
        targetType: 'QUIZ',
        targetId: updated.id,
        summary: `Updated examination configuration for "${updated.title}" (${updated.config.mode} mode)`,
      });

      const questions = await combineQuestionsWithKeys(updated.id);
      res.json({ quiz: updated, readiness: evaluateExamReadiness(updated, questions) });
    }
  );

  router.post(
    '/qm/quizzes/:quizId/questions',
    requireAuth,
    requireRole('QUIZ_MASTER', 'ADMIN'),
    async (req: AuthenticatedRequest, res) => {
      const quiz = await assertQuizMasterOrAdminAccess(req, res, req.params.quizId);
      if (!quiz) return;

      const { stem, options, correctOptionIndex, explanation, imageUrl, marks, timerSeconds, category } =
        req.body ?? {};

      if (typeof stem !== 'string' || stem.trim().length < 3) {
        res.status(400).json({ error: 'Question text must be at least 3 characters.' });
        return;
      }
      if (!Array.isArray(options) || options.length < 2) {
        res.status(400).json({ error: 'Provide at least 2 answer options.' });
        return;
      }
      const cleanOptions = options.map((o: unknown) => (typeof o === 'string' ? o.trim() : ''));
      if (cleanOptions.some((o) => !o)) {
        res.status(400).json({ error: 'All answer options must have text.' });
        return;
      }

      const correctIdx = Number(correctOptionIndex);
      if (!Number.isInteger(correctIdx) || correctIdx < 0 || correctIdx >= cleanOptions.length) {
        res.status(400).json({ error: 'Select a valid correct answer option.' });
        return;
      }

      let safeImageUrl: string | undefined;
      if (typeof imageUrl === 'string' && imageUrl.trim()) {
        const parsed = parseAndValidateFlyerUrl(imageUrl);
        if (!parsed.isValid) {
          res.status(400).json({ error: `Question image URL error: ${parsed.error}` });
          return;
        }
        safeImageUrl = parsed.displayUrl;
      }

      const existingCount = await repo.countQuestionsByQuiz(quiz.id);
      const now = Date.now();
      const questionId = genId('q');

      const question: QuestionPublic = {
        id: questionId,
        quizId: quiz.id,
        orderIndex: existingCount,
        stem: stem.trim(),
        options: cleanOptions,
        imageUrl: safeImageUrl,
        marks: Number(marks) > 0 ? Number(marks) : quiz.config.scoring.defaultCorrectMarks,
        timerSeconds:
          Number(timerSeconds) >= 10 ? Math.floor(Number(timerSeconds)) : quiz.config.defaultQuestionTimerSeconds,
        category: typeof category === 'string' ? category.trim() : quiz.category,
        createdBy: req.user!.id,
        createdAt: now,
        updatedAt: now,
      };

      const answerKey: AnswerKeyRecord = {
        id: questionId,
        quizId: quiz.id,
        questionId,
        correctOptionIndex: correctIdx,
        explanation: typeof explanation === 'string' ? explanation.trim() : '',
        updatedBy: req.user!.id,
        updatedAt: now,
      };

      await repo.saveQuestionWithKey(question, answerKey, {
        quizId: quiz.id,
        status: quiz.status === 'DRAFT' ? 'PREPARATION' : undefined,
        questionCount: existingCount + 1,
      });

      res.status(201).json({
        ...question,
        correctOptionIndex: answerKey.correctOptionIndex,
        explanation: answerKey.explanation,
      });
    }
  );

  router.put(
    '/qm/quizzes/:quizId/questions/:questionId',
    requireAuth,
    requireRole('QUIZ_MASTER', 'ADMIN'),
    async (req: AuthenticatedRequest, res) => {
      const quiz = await assertQuizMasterOrAdminAccess(req, res, req.params.quizId);
      if (!quiz) return;

      const existingQ = await repo.getQuestionById(req.params.questionId);
      if (!existingQ || existingQ.quizId !== quiz.id) {
        res.status(404).json({ error: 'Question not found.' });
        return;
      }

      const { stem, options, correctOptionIndex, explanation, imageUrl, marks, timerSeconds, category } =
        req.body ?? {};
      const cleanOptions = Array.isArray(options)
        ? options.map((o: unknown) => (typeof o === 'string' ? o.trim() : ''))
        : existingQ.options;

      if (cleanOptions.length < 2 || cleanOptions.some((o) => !o)) {
        res.status(400).json({ error: 'Provide at least 2 non-empty answer options.' });
        return;
      }

      const existingKey = await repo.getAnswerKeyByQuestionId(existingQ.id);
      const correctIdx =
        correctOptionIndex !== undefined ? Number(correctOptionIndex) : existingKey?.correctOptionIndex ?? 0;
      if (!Number.isInteger(correctIdx) || correctIdx < 0 || correctIdx >= cleanOptions.length) {
        res.status(400).json({ error: 'Invalid correct answer option index.' });
        return;
      }

      let safeImageUrl: string | undefined = existingQ.imageUrl;
      if (typeof imageUrl === 'string') {
        if (!imageUrl.trim()) {
          safeImageUrl = undefined;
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
      const updatedQ: QuestionPublic = {
        ...existingQ,
        stem: typeof stem === 'string' && stem.trim().length >= 3 ? stem.trim() : existingQ.stem,
        options: cleanOptions,
        imageUrl: safeImageUrl,
        marks: Number(marks) > 0 ? Number(marks) : existingQ.marks,
        timerSeconds: Number(timerSeconds) >= 10 ? Math.floor(Number(timerSeconds)) : existingQ.timerSeconds,
        category: typeof category === 'string' ? category.trim() : existingQ.category,
        updatedAt: now,
      };
      const updatedKey: AnswerKeyRecord = {
        id: existingQ.id,
        quizId: quiz.id,
        questionId: existingQ.id,
        correctOptionIndex: correctIdx,
        explanation:
          typeof explanation === 'string' ? explanation.trim() : existingKey?.explanation ?? '',
        updatedBy: req.user!.id,
        updatedAt: now,
      };

      await repo.saveQuestionWithKey(updatedQ, updatedKey);

      res.json({
        ...updatedQ,
        correctOptionIndex: updatedKey.correctOptionIndex,
        explanation: updatedKey.explanation,
      });
    }
  );

  router.post(
    '/qm/quizzes/:quizId/questions/:questionId/duplicate',
    requireAuth,
    requireRole('QUIZ_MASTER', 'ADMIN'),
    async (req: AuthenticatedRequest, res) => {
      const quiz = await assertQuizMasterOrAdminAccess(req, res, req.params.quizId);
      if (!quiz) return;

      const srcQ = await repo.getQuestionById(req.params.questionId);
      const srcKey = await repo.getAnswerKeyByQuestionId(req.params.questionId);
      if (!srcQ || srcQ.quizId !== quiz.id || !srcKey) {
        res.status(404).json({ error: 'Question not found.' });
        return;
      }

      const existingCount = await repo.countQuestionsByQuiz(quiz.id);
      const now = Date.now();
      const newId = genId('q');

      const dupQ: QuestionPublic = {
        ...srcQ,
        id: newId,
        stem: `${srcQ.stem} (Copy)`,
        orderIndex: existingCount,
        createdBy: req.user!.id,
        createdAt: now,
        updatedAt: now,
      };
      const dupKey: AnswerKeyRecord = {
        ...srcKey,
        id: newId,
        questionId: newId,
        updatedBy: req.user!.id,
        updatedAt: now,
      };

      await repo.saveQuestionWithKey(dupQ, dupKey, {
        quizId: quiz.id,
        questionCount: existingCount + 1,
      });

      res.status(201).json({
        ...dupQ,
        correctOptionIndex: dupKey.correctOptionIndex,
        explanation: dupKey.explanation,
      });
    }
  );

  router.delete(
    '/qm/quizzes/:quizId/questions/:questionId',
    requireAuth,
    requireRole('QUIZ_MASTER', 'ADMIN'),
    async (req: AuthenticatedRequest, res) => {
      const quiz = await assertQuizMasterOrAdminAccess(req, res, req.params.quizId);
      if (!quiz) return;

      const existingQ = await repo.getQuestionById(req.params.questionId);
      if (!existingQ || existingQ.quizId !== quiz.id) {
        res.status(404).json({ error: 'Question not found.' });
        return;
      }

      await repo.deleteQuestionAndReindex(quiz.id, existingQ.id);

      res.json({ deleted: true, id: existingQ.id });
    }
  );

  router.post(
    '/qm/quizzes/:quizId/questions/reorder',
    requireAuth,
    requireRole('QUIZ_MASTER', 'ADMIN'),
    async (req: AuthenticatedRequest, res) => {
      const quiz = await assertQuizMasterOrAdminAccess(req, res, req.params.quizId);
      if (!quiz) return;

      const questionIds: string[] = Array.isArray(req.body?.questionIds) ? req.body.questionIds : [];
      const existing = await repo.listQuestionsByQuiz(quiz.id);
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
        await repo.saveQuestionsBatch(reordered);
      }

      res.json(await combineQuestionsWithKeys(quiz.id));
    }
  );

  router.post(
    '/qm/quizzes/:quizId/control',
    requireAuth,
    requireRole('QUIZ_MASTER', 'ADMIN'),
    async (req: AuthenticatedRequest, res) => {
      const quiz = await assertQuizMasterOrAdminAccess(req, res, req.params.quizId);
      if (!quiz) return;

      const action = req.body?.action;
      const now = Date.now();
      const questions = await combineQuestionsWithKeys(quiz.id);

      if (action === 'MARK_READY') {
        const readiness = evaluateExamReadiness(quiz, questions);
        if (!readiness.isLaunchable) {
          res.status(400).json({
            error: 'Examination cannot be marked Ready until all mandatory readiness checks pass.',
            readiness,
          });
          return;
        }
        const updated: QuizEvent = { ...quiz, status: 'READY', updatedAt: now };
        await repo.saveQuiz(updated);
        await logAudit({
          req,
          action: 'QUIZ_STATUS_CHANGED',
          targetType: 'QUIZ',
          targetId: quiz.id,
          summary: `Marked examination "${quiz.title}" as READY`,
        });
        res.json({ quiz: updated, readiness });
        return;
      }

      if (action === 'START') {
        const readiness = evaluateExamReadiness(quiz, questions);
        if (!readiness.isLaunchable) {
          res.status(400).json({
            error: 'Cannot start examination: mandatory readiness checklist requirements are incomplete.',
            readiness,
          });
          return;
        }
        const updated: QuizEvent = {
          ...quiz,
          status: 'LIVE',
          startedAt: quiz.startedAt ?? now,
          pausedAt: null,
          config: {
            ...quiz.config,
            synchronizedCurrentQuestionIndex: 0,
            synchronizedQuestionStartedAt: quiz.config.mode === 'SYNCHRONIZED' ? now : null,
          },
          updatedAt: now,
        };
        await repo.saveQuiz(updated);
        if (liveHub && updated.config.mode === 'SYNCHRONIZED') {
          const liveState = await liveHub.getOrInitLiveState(updated);
          await repo.saveLiveSession({
            ...liveState,
            status: 'LIVE',
            stage: liveState.currentQuestionId ? liveState.stage : 'WAITING_ROOM',
            updatedAt: now,
          });
          await liveHub.broadcastQuizUpdate(updated.id, 'EXAM_STARTED');
        }
        await logAudit({
          req,
          action: 'EXAM_STARTED',
          targetType: 'QUIZ',
          targetId: quiz.id,
          summary: `Started examination "${quiz.title}" (${quiz.config.mode} mode)`,
        });
        res.json({ quiz: updated, readiness });
        return;
      }

      if (action === 'PAUSE') {
        if (quiz.status !== 'LIVE') {
          res.status(400).json({ error: 'Only a live examination can be paused.' });
          return;
        }
        const updated: QuizEvent = { ...quiz, status: 'PAUSED', pausedAt: now, updatedAt: now };
        await repo.saveQuiz(updated);
        if (liveHub && updated.config.mode === 'SYNCHRONIZED') {
          const liveState = await liveHub.getOrInitLiveState(updated);
          await repo.saveLiveSession({
            ...liveState,
            status: 'PAUSED',
            timerStatus: liveState.timerStatus === 'RUNNING' ? 'PAUSED' : liveState.timerStatus,
            timerPausedRemainingMs:
              liveState.timerStatus === 'RUNNING' && liveState.questionDeadlineAt
                ? Math.max(0, liveState.questionDeadlineAt - now)
                : liveState.timerPausedRemainingMs,
            questionDeadlineAt: null,
            updatedAt: now,
          });
          liveHub.clearDeadlineTimer(updated.id);
          await liveHub.broadcastQuizUpdate(updated.id, 'EXAM_PAUSED');
        }
        await logAudit({
          req,
          action: 'EXAM_PAUSED',
          targetType: 'QUIZ',
          targetId: quiz.id,
          summary: `Paused examination "${quiz.title}"`,
        });
        res.json({ quiz: updated });
        return;
      }

      if (action === 'RESUME') {
        if (quiz.status !== 'PAUSED') {
          res.status(400).json({ error: 'Only a paused examination can be resumed.' });
          return;
        }
        const pauseDuration = quiz.pausedAt ? Math.max(0, now - quiz.pausedAt) : 0;
        // Extend active participant deadlines by the pause duration in a single WriteBatch
        const sessions = await repo.listSessionsByQuiz(quiz.id);
        const sessionsToExtend = sessions
          .filter((s) => s.status === 'IN_PROGRESS')
          .map((s) => ({ ...s, deadlineAt: s.deadlineAt + pauseDuration }));
        if (sessionsToExtend.length > 0) {
          await repo.saveSessionsBatch(sessionsToExtend);
        }
        const updated: QuizEvent = { ...quiz, status: 'LIVE', pausedAt: null, updatedAt: now };
        await repo.saveQuiz(updated);
        if (liveHub && updated.config.mode === 'SYNCHRONIZED') {
          const liveState = await liveHub.getOrInitLiveState(updated);
          const shouldResumeTimer =
            liveState.stage === 'QUESTION_LIVE' &&
            !liveState.responsesLocked &&
            liveState.timerPausedRemainingMs !== null;
          const nextState = {
            ...liveState,
            status: 'LIVE' as const,
            timerStatus: shouldResumeTimer ? ('RUNNING' as const) : liveState.timerStatus,
            questionDeadlineAt: shouldResumeTimer
              ? now + Math.max(1000, liveState.timerPausedRemainingMs ?? 5000)
              : liveState.questionDeadlineAt,
            timerPausedRemainingMs: shouldResumeTimer ? null : liveState.timerPausedRemainingMs,
            timerTotalPausedMs: liveState.timerTotalPausedMs + pauseDuration,
            updatedAt: now,
          };
          await repo.saveLiveSession(nextState);
          liveHub.scheduleDeadlineLock(updated.id, nextState);
          await liveHub.broadcastQuizUpdate(updated.id, 'EXAM_RESUMED');
        }
        await logAudit({
          req,
          action: 'EXAM_RESUMED',
          targetType: 'QUIZ',
          targetId: quiz.id,
          summary: `Resumed examination "${quiz.title}"`,
        });
        res.json({ quiz: updated });
        return;
      }

      if (action === 'SYNC_NEXT_QUESTION') {
        if (quiz.status !== 'LIVE' || quiz.config.mode !== 'SYNCHRONIZED') {
          res.status(400).json({ error: 'Synchronized question advance is only available for live synchronized exams.' });
          return;
        }
        const nextIdx = Math.min(
          Math.max(0, questions.length - 1),
          quiz.config.synchronizedCurrentQuestionIndex + 1
        );
        const updated: QuizEvent = {
          ...quiz,
          config: {
            ...quiz.config,
            synchronizedCurrentQuestionIndex: nextIdx,
            synchronizedQuestionStartedAt: now,
          },
          updatedAt: now,
        };
        await repo.saveQuiz(updated);
        res.json({ quiz: updated });
        return;
      }

      if (action === 'END') {
        const sessions = await repo.listSessionsByQuiz(quiz.id);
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
          await repo.saveSessionsBatch(sessionsToSubmit);
        }
        const updated: QuizEvent = {
          ...quiz,
          status: 'COMPLETED',
          endedAt: now,
          pausedAt: null,
          updatedAt: now,
        };
        await repo.saveQuiz(updated);
        if (liveHub && updated.config.mode === 'SYNCHRONIZED') {
          const liveState = await liveHub.getOrInitLiveState(updated);
          liveHub.clearDeadlineTimer(updated.id);
          await repo.saveLiveSession({
            ...liveState,
            status: 'ENDED',
            stage: 'SESSION_ENDED',
            timerStatus: 'LOCKED',
            responsesLocked: true,
            questionDeadlineAt: null,
            timerPausedRemainingMs: null,
            updatedAt: now,
          });
          await liveHub.broadcastQuizUpdate(updated.id, 'SESSION_ENDED');
        }
        await logAudit({
          req,
          action: 'EXAM_ENDED',
          targetType: 'QUIZ',
          targetId: quiz.id,
          summary: `Ended examination "${quiz.title}" and auto-submitted open sessions`,
        });
        res.json({ quiz: updated });
        return;
      }

      res.status(400).json({ error: 'Unsupported examination control action.' });
    }
  );

  router.post(
    '/qm/quizzes/:quizId/prepare-results',
    requireAuth,
    requireRole('QUIZ_MASTER', 'ADMIN'),
    async (req: AuthenticatedRequest, res) => {
      const quiz = await assertQuizMasterOrAdminAccess(req, res, req.params.quizId);
      if (!quiz) return;

      const [
        questions,
        answerKeys,
        registrations,
        rawSessions,
        rawResponses,
        liveResponses,
        integritySummaries,
      ] = await Promise.all([
        repo.listQuestionsByQuiz(quiz.id),
        repo.listAnswerKeysByQuiz(quiz.id),
        repo.listRegistrationsByQuiz(quiz.id),
        repo.listSessionsByQuiz(quiz.id),
        repo.listResponsesByQuiz(quiz.id),
        repo.listLiveResponsesByQuiz(quiz.id),
        buildIntegritySummariesForQuiz(quiz),
      ]);

      const now = Date.now();
      const activeRegistrations = registrations.filter((r) => r.status === 'REGISTERED');
      const totalRegistered = activeRegistrations.length;
      const regByUserId = new Map(activeRegistrations.map((r) => [r.userId, r]));

      // Ensure any user who submitted live responses has a session record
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

      // If the quiz is completed/ended, auto-close any lingering IN_PROGRESS sessions so nobody is dropped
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
        await repo.saveSessionsBatch([...synthesizedSessions, ...closedOpenSessions]);
      }

      // Reconcile standard `responses` with `live_responses` so live answers are never missed
      const responseBySessionAndQ = new Map<string, QuestionResponseRecord>();
      for (const r of rawResponses) {
        const key = `${r.sessionId}_${r.questionId}`;
        const existing = responseBySessionAndQ.get(key);
        if (!existing || r.updatedAt >= existing.updatedAt) {
          responseBySessionAndQ.set(key, r);
        }
      }
      const liveResponseByUserAndQ = new Map<string, (typeof liveResponses)[number]>();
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
            updatedAt: lr.submittedAt,
          });
        }
      }
      const mergedResponses = Array.from(responseBySessionAndQ.values());

      // Evaluate all submitted/auto-submitted sessions, plus any active session that already has responses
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

        // For SYNCHRONIZED quizzes with time bonus, preserve exact marks graded against the live host-set timer
        if (
          quiz.config.mode === 'SYNCHRONIZED' &&
          quiz.config.scoring.timeBonusEnabled &&
          liveResponses.length > 0
        ) {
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
          if (quiz.config.scoring.minScoreLimit !== null && quiz.config.scoring.minScoreLimit !== undefined) {
            clamped = Math.max(quiz.config.scoring.minScoreLimit, clamped);
          }
          if (quiz.config.scoring.maxScoreLimit !== null && quiz.config.scoring.maxScoreLimit !== undefined) {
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
        await repo.saveResponsesBatch(gradedResponsesToSave);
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
        preparedBy: req.user!.id,
        preparedByName: req.user!.fullName,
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
        resultRejectionReason: undefined,
        updatedAt: now,
      };

      await repo.saveQuizReportAndQuiz(report, updatedQuiz);

      await logAudit({
        req,
        action: 'RESULTS_PREPARED',
        targetType: 'REPORT',
        targetId: quiz.id,
        summary: `Prepared server-scored results for "${quiz.title}" (${sessionsToEvaluate.length} participants ranked) for Administrator approval`,
      });

      res.json({ report, quiz: updatedQuiz });
    }
  );

  router.get(
    '/qm/quizzes/:quizId/results/export.csv',
    requireAuth,
    requireRole('QUIZ_MASTER', 'ADMIN'),
    async (req: AuthenticatedRequest, res) => {
      const quiz = await assertQuizMasterOrAdminAccess(req, res, req.params.quizId);
      if (!quiz) return;

      const [report, registrations, sessions, questions] = await Promise.all([
        repo.getQuizReport(quiz.id),
        repo.listRegistrationsByQuiz(quiz.id),
        repo.listSessionsByQuiz(quiz.id),
        repo.listQuestionsByQuiz(quiz.id),
      ]);

      if (!report) {
        res.status(400).json({
          error: 'No generated results report found for this quiz yet. Generate results first.',
        });
        return;
      }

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
            a.fullName.localeCompare(b.fullName) ||
            a.participantId.localeCompare(b.participantId)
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

      const safeSlug = quiz.title
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-+|-+$/g, '')
        .slice(0, 48) || quiz.id;

      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader(
        'Content-Disposition',
        `attachment; filename="imamsn-2026-results-${safeSlug}.csv"`
      );
      res.send(csv);
    }
  );

  // --- Question Bank ---

  router.get('/qm/question-bank', requireAuth, requireRole('QUIZ_MASTER', 'ADMIN'), async (req: AuthenticatedRequest, res) => {
    const subject = typeof req.query.subject === 'string' ? req.query.subject.trim() : '';
    const category = typeof req.query.category === 'string' ? req.query.category.trim() : '';
    const search = typeof req.query.search === 'string' ? req.query.search.trim().toLowerCase() : '';
    const rawLimit = Number(req.query.limit);
    const limit = Number.isFinite(rawLimit) && rawLimit > 0 ? Math.min(200, Math.floor(rawLimit)) : 25;
    const cursor = typeof req.query.cursor === 'string' && req.query.cursor.trim() ? req.query.cursor.trim() : null;

    if (!search) {
      const page = await repo.listQuestionBankPage({
        ownerId: req.user!.id,
        isAdmin: req.user!.role === 'ADMIN',
        subject: subject || undefined,
        category: category || undefined,
        limit,
        cursor,
      });
      res.json(page);
      return;
    }

    const page = await repo.listQuestionBankPage({
      ownerId: req.user!.id,
      isAdmin: req.user!.role === 'ADMIN',
      subject: subject || undefined,
      category: category || undefined,
      limit: 200,
      cursor: null,
    });
    const matched = page.items.filter(
      (item) =>
        item.stem.toLowerCase().includes(search) ||
        item.subject.toLowerCase().includes(search) ||
        item.category.toLowerCase().includes(search)
    );
    res.json({
      items: matched.slice(0, limit),
      nextCursor: null,
      hasMore: false,
    });
  });

  router.post('/qm/question-bank', requireAuth, requireRole('QUIZ_MASTER', 'ADMIN'), async (req: AuthenticatedRequest, res) => {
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
      isSharedWithCouncil,
    } = req.body ?? {};

    if (typeof stem !== 'string' || stem.trim().length < 3) {
      res.status(400).json({ error: 'Question stem is required.' });
      return;
    }
    if (!Array.isArray(options) || options.length < 2) {
      res.status(400).json({ error: 'Provide at least 2 options.' });
      return;
    }
    const cleanOptions = options.map((o: unknown) => (typeof o === 'string' ? o.trim() : ''));
    if (cleanOptions.some((o) => !o)) {
      res.status(400).json({ error: 'All options must be non-empty.' });
      return;
    }
    const correctIdx = Number(correctOptionIndex);
    if (!Number.isInteger(correctIdx) || correctIdx < 0 || correctIdx >= cleanOptions.length) {
      res.status(400).json({ error: 'Invalid correct option index.' });
      return;
    }

    let safeImageUrl: string | undefined;
    if (typeof imageUrl === 'string' && imageUrl.trim()) {
      const parsed = parseAndValidateFlyerUrl(imageUrl);
      if (!parsed.isValid) {
        res.status(400).json({ error: parsed.error ?? 'Invalid image URL.' });
        return;
      }
      safeImageUrl = parsed.displayUrl;
    }

    const now = Date.now();
    const item: QuestionBankItem = {
      id: genId('qb'),
      subject: typeof subject === 'string' && subject.trim() ? subject.trim() : 'General Medicine',
      category: typeof category === 'string' && category.trim() ? category.trim() : 'Clinical',
      stem: stem.trim(),
      options: cleanOptions,
      correctOptionIndex: correctIdx,
      explanation: typeof explanation === 'string' ? explanation.trim() : '',
      imageUrl: safeImageUrl,
      defaultMarks: Number(defaultMarks) > 0 ? Number(defaultMarks) : 4,
      defaultTimerSeconds: Number(defaultTimerSeconds) >= 10 ? Math.floor(Number(defaultTimerSeconds)) : 45,
      ownerId: req.user!.id,
      ownerName: req.user!.fullName,
      isSharedWithCouncil: Boolean(isSharedWithCouncil),
      createdAt: now,
      updatedAt: now,
    };

    await repo.saveQuestionBankItem(item);
    res.status(201).json(item);
  });

  router.delete(
    '/qm/question-bank/:itemId',
    requireAuth,
    requireRole('QUIZ_MASTER', 'ADMIN'),
    async (req: AuthenticatedRequest, res) => {
      const item = await repo.getQuestionBankItem(req.params.itemId);
      if (!item) {
        res.status(404).json({ error: 'Question bank item not found.' });
        return;
      }
      if (req.user!.role !== 'ADMIN' && item.ownerId !== req.user!.id) {
        res.status(403).json({ error: 'Only the question owner or Administrator can delete this bank item.' });
        return;
      }
      await repo.deleteQuestionBankItem(item.id);
      res.json({ deleted: true, id: item.id });
    }
  );

  router.post(
    '/qm/question-bank/import',
    requireAuth,
    requireRole('QUIZ_MASTER', 'ADMIN'),
    async (req: AuthenticatedRequest, res) => {
      const items = req.body?.items;
      if (!Array.isArray(items) || items.length === 0 || items.length > 200) {
        res.status(400).json({ error: 'Provide a JSON array of 1 to 200 question items.' });
        return;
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
        const cleanOptions = raw.options.map((o: unknown) => (typeof o === 'string' ? o.trim() : ''));
        if (cleanOptions.some((o: string) => !o)) continue;
        const idx = Number(raw.correctOptionIndex);
        if (!Number.isInteger(idx) || idx < 0 || idx >= cleanOptions.length) continue;

        const item: QuestionBankItem = {
          id: genId('qb'),
          subject: typeof raw.subject === 'string' && raw.subject.trim() ? raw.subject.trim() : 'General',
          category: typeof raw.category === 'string' && raw.category.trim() ? raw.category.trim() : 'Imported',
          stem: raw.stem.trim(),
          options: cleanOptions,
          correctOptionIndex: idx,
          explanation: typeof raw.explanation === 'string' ? raw.explanation.trim() : '',
          defaultMarks: Number(raw.defaultMarks) > 0 ? Number(raw.defaultMarks) : 4,
          defaultTimerSeconds: Number(raw.defaultTimerSeconds) >= 10 ? Math.floor(Number(raw.defaultTimerSeconds)) : 45,
          ownerId: req.user!.id,
          ownerName: req.user!.fullName,
          isSharedWithCouncil: Boolean(raw.isSharedWithCouncil),
          createdAt: now,
          updatedAt: now,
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
    '/qm/quizzes/:quizId/import-from-bank',
    requireAuth,
    requireRole('QUIZ_MASTER', 'ADMIN'),
    async (req: AuthenticatedRequest, res) => {
      const quiz = await assertQuizMasterOrAdminAccess(req, res, req.params.quizId);
      if (!quiz) return;

      const bankIds: string[] = Array.isArray(req.body?.bankItemIds) ? req.body.bankItemIds : [];
      if (bankIds.length === 0) {
        res.status(400).json({ error: 'Select at least one question from the Question Bank.' });
        return;
      }

      const [existingCount, bankItems] = await Promise.all([
        repo.countQuestionsByQuiz(quiz.id),
        Promise.all(bankIds.map((bid) => repo.getQuestionBankItem(bid))),
      ]);
      let nextOrder = existingCount;
      const now = Date.now();
      const newQuestions: QuestionPublic[] = [];
      const newKeys: AnswerKeyRecord[] = [];

      for (const item of bankItems) {
        if (!item) continue;
        const canAccess =
          req.user!.role === 'ADMIN' || item.ownerId === req.user!.id || item.isSharedWithCouncil;
        if (!canAccess) continue;

        const questionId = genId('q');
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
          createdBy: req.user!.id,
          createdAt: now,
          updatedAt: now,
        });
        newKeys.push({
          id: questionId,
          quizId: quiz.id,
          questionId,
          correctOptionIndex: item.correctOptionIndex,
          explanation: item.explanation,
          updatedBy: req.user!.id,
          updatedAt: now,
        });
        nextOrder += 1;
      }

      if (newQuestions.length > 0) {
        await repo.saveQuestionsWithKeysBatch(newQuestions, newKeys, {
          quizId: quiz.id,
          questionCount: existingCount + newQuestions.length,
        });
      }

      res.status(201).json({
        importedCount: newQuestions.length,
        questions: await combineQuestionsWithKeys(quiz.id),
      });
    }
  );

  // ==========================================================================
  // 4. PARTICIPANT DISCOVERY, REGISTRATION & EXAMINATION ENGINE
  // ==========================================================================

  const buildEnrichedParticipantQuizzes = async (
    req: AuthenticatedRequest,
    maxQuizzes = 60
  ): Promise<ParticipantQuizSummary[]> => {
    const [publishedPage, myRegs, mySessions] = await Promise.all([
      repo.listPublishedQuizzesPage({ limit: maxQuizzes }),
      req.user ? repo.listRegistrationsByUser(req.user.id) : Promise.resolve([]),
      req.user ? repo.listSessionsByUser(req.user.id) : Promise.resolve([]),
    ]);

    const regCountEntries = await Promise.all(
      publishedPage.items.map(async (q) => {
        const count =
          typeof q.registeredCount === 'number'
            ? q.registeredCount
            : await repo.countRegistrationsByQuiz(q.id);
        return [q.id, count] as const;
      })
    );
    const regCountByQuiz = new Map<string, number>(regCountEntries);
    const myRegByQuiz = new Map(myRegs.map((r) => [r.quizId, r]));
    const mySessionByQuiz = new Map(mySessions.map((s) => [s.quizId, s]));

    return publishedPage.items.map((q) => {
      const reg = myRegByQuiz.get(q.id);
      const session = mySessionByQuiz.get(q.id);
      return {
        ...q,
        registrationCount: regCountByQuiz.get(q.id) ?? 0,
        isRegistered: Boolean(reg && reg.status === 'REGISTERED'),
        myRegistration: reg ?? null,
        mySessionStatus: session?.status ?? null,
        resultsPublished: q.resultApprovalStatus === 'APPROVED_PUBLISHED',
      };
    });
  };

  router.get('/participant/quizzes', optionalAuth, async (req: AuthenticatedRequest, res) => {
    const visible = await buildEnrichedParticipantQuizzes(req, 60);
    res.json(visible);
  });

  router.get('/participant/quizzes/feed', optionalAuth, async (req: AuthenticatedRequest, res) => {
    const rawUpcomingLimit = Number(req.query.upcomingLimit);
    const rawPreviousLimit = Number(req.query.previousLimit);
    const seeAllUpcoming = req.query.seeAllUpcoming === 'true';
    const seeAllPrevious = req.query.seeAllPrevious === 'true';

    const upcomingLimit = seeAllUpcoming
      ? 100
      : Number.isFinite(rawUpcomingLimit) && rawUpcomingLimit > 0
        ? Math.floor(rawUpcomingLimit)
        : 6;
    const previousLimit = seeAllPrevious
      ? 100
      : Number.isFinite(rawPreviousLimit) && rawPreviousLimit > 0
        ? Math.floor(rawPreviousLimit)
        : 6;

    const maxFetch = seeAllUpcoming || seeAllPrevious ? 200 : 50;
    const enriched = await buildEnrichedParticipantQuizzes(req, maxFetch);
    const feed = buildParticipantQuizFeed(enriched, {
      upcomingLimit,
      previousLimit,
    });
    res.json(feed);
  });

  router.post(
    '/participant/quizzes/:quizId/register',
    requireAuth,
    requireRole('PARTICIPANT'),
    async (req: AuthenticatedRequest, res) => {
      const quiz = await repo.getQuizById(req.params.quizId);
      if (!quiz) {
        res.status(404).json({ error: 'Quiz event not found.' });
        return;
      }

      if (!['PUBLISHED', 'READY', 'LIVE'].includes(quiz.status) || !quiz.registrationOpen) {
        res.status(400).json({ error: 'Registrations are currently closed for this quiz event.' });
        return;
      }

      const existingReg = await repo.getRegistration(quiz.id, req.user!.id);
      if (existingReg && existingReg.status === 'REGISTERED') {
        res.status(409).json({ error: 'You are already registered for this examination.' });
        return;
      }

      const currentRegCount =
        typeof quiz.registeredCount === 'number'
          ? quiz.registeredCount
          : await repo.countRegistrationsByQuiz(quiz.id);
      if (currentRegCount >= quiz.participantCapacity) {
        res.status(400).json({ error: 'This examination has reached its maximum participant capacity.' });
        return;
      }

      const profile = await repo.getParticipantById(req.user!.id);
      if (!profile) {
        res.status(400).json({ error: 'Participant profile not found.' });
        return;
      }

      const reg: RegistrationRecord = {
        id: `${quiz.id}_${req.user!.id}`,
        quizId: quiz.id,
        userId: req.user!.id,
        participantId: profile.participantId,
        fullName: profile.fullName,
        email: profile.email,
        mobileNumber: profile.mobileNumber,
        college: profile.college,
        batchYear: profile.batchYear,
        state: profile.state,
        studentId: profile.studentId,
        status: 'REGISTERED',
        registeredAt: Date.now(),
      };

      await repo.registerParticipantForQuiz(reg);
      res.status(201).json(reg);
    }
  );

  // Helper to format sanitized participant questions using session optionMaps (ZERO answer keys)
  const buildParticipantQuestions = (
    questions: QuestionPublic[],
    session: QuizSessionRecord
  ) => {
    const qById = new Map(questions.map((q) => [q.id, q]));
    return session.questionOrder
      .map((qid) => qById.get(qid))
      .filter((q): q is QuestionPublic => Boolean(q))
      .map((q) => {
        const permutation = session.optionMaps[q.id] ?? q.options.map((_, i) => i);
        const displayOptions = permutation.map((origIdx) => q.options[origIdx]);
        return {
          id: q.id,
          stem: q.stem,
          options: displayOptions,
          imageUrl: q.imageUrl,
          marks: q.marks,
          timerSeconds: q.timerSeconds,
          category: q.category,
        };
      });
  };

  router.post(
    '/exam/:quizId/start',
    requireAuth,
    requireRole('PARTICIPANT'),
    async (req: AuthenticatedRequest, res) => {
      const quiz = await repo.getQuizById(req.params.quizId);
      if (!quiz) {
        res.status(404).json({ error: 'Examination not found.' });
        return;
      }
      if (quiz.status !== 'LIVE' && quiz.status !== 'PAUSED') {
        res.status(400).json({
          error: `This examination is not currently live (status: ${quiz.status}).`,
        });
        return;
      }

      const reg = await repo.getRegistration(quiz.id, req.user!.id);
      if (!reg || reg.status !== 'REGISTERED') {
        res.status(403).json({
          error: 'You must register for this event before entering the examination.',
        });
        return;
      }

      const questions = await repo.listQuestionsByQuiz(quiz.id);
      if (questions.length === 0) {
        res.status(400).json({ error: 'This examination has no configured questions.' });
        return;
      }

      const now = Date.now();
      let session = await repo.getSessionByQuizAndUser(quiz.id, req.user!.id);

      if (session && session.status !== 'IN_PROGRESS') {
        res.status(409).json({
          error: 'Your examination has already been submitted. Duplicate attempts are not permitted.',
          session,
        });
        return;
      }

      if (!session) {
        const baseIds = questions.map((q) => q.id);
        const questionOrder =
          quiz.config.mode === 'INDIVIDUAL' && quiz.config.randomizeQuestions
            ? shuffleArray(baseIds)
            : baseIds;

        const optionMaps: Record<string, number[]> = {};
        for (const q of questions) {
          const indices = q.options.map((_, i) => i);
          optionMaps[q.id] = quiz.config.randomizeOptions ? shuffleArray(indices) : indices;
        }

        const firstQId = questionOrder[0];
        const viewportWidth = Number(req.body?.viewportWidth) || 0;
        const viewportHeight = Number(req.body?.viewportHeight) || 0;

        session = {
          id: genId('sess'),
          quizId: quiz.id,
          userId: req.user!.id,
          participantId: reg.participantId,
          participantName: reg.fullName,
          college: reg.college,
          batchYear: reg.batchYear,
          questionOrder,
          optionMaps,
          startedAt: now,
          deadlineAt: now + quiz.config.totalDurationSeconds * 1000,
          lastActiveAt: now,
          currentQuestionIndex: 0,
          questionOpenedAt: firstQId ? { [firstQId]: now } : {},
          submittedAt: null,
          autoSubmitted: false,
          status: 'IN_PROGRESS',
          deviceInfo: {
            viewportWidth,
            viewportHeight,
            isTabletSuspected: Boolean(req.body?.isTabletSuspected),
            fullscreenSupported: Boolean(req.body?.fullscreenSupported),
          },
        };
        await repo.saveSession(session);
      } else {
        session = { ...session, lastActiveAt: now };
        await repo.saveSession(session);
      }

      // Auto-submit if deadline already elapsed on reconnect
      if (now >= session.deadlineAt && quiz.config.autoSubmitOnDeadline) {
        session = {
          ...session,
          status: 'AUTO_SUBMITTED',
          autoSubmitted: true,
          submittedAt: session.deadlineAt,
          lastActiveAt: now,
        };
        await repo.saveSession(session);
        res.status(409).json({
          error: 'Examination time has expired and your responses have been auto-submitted.',
          session,
        });
        return;
      }

      const existingResponses = await repo.listResponsesBySession(session.id);
      // Map saved original option indices back to displayed indices for UI restoration
      const savedDisplaySelections: Record<string, number> = {};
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
        policy: quiz.config.integrityPolicy,
      });

      res.json({
        serverNow: now,
        quiz: {
          id: quiz.id,
          title: quiz.title,
          status: quiz.status,
          instructions: quiz.instructions,
          config: quiz.config,
        },
        session,
        questions: buildParticipantQuestions(questions, session),
        savedDisplaySelections,
        integrityRiskLevel: integritySummary.riskLevel,
      });
    }
  );

  router.get(
    '/exam/:quizId/state',
    requireAuth,
    requireRole('PARTICIPANT'),
    async (req: AuthenticatedRequest, res) => {
      const quiz = await repo.getQuizById(req.params.quizId);
      const session = await repo.getSessionByQuizAndUser(req.params.quizId, req.user!.id);
      if (!quiz || !session) {
        res.status(404).json({ error: 'Active examination session not found.' });
        return;
      }

      const now = Date.now();
      let currentSession = session;
      if (
        currentSession.status === 'IN_PROGRESS' &&
        (quiz.status === 'COMPLETED' || (now >= currentSession.deadlineAt && quiz.config.autoSubmitOnDeadline))
      ) {
        currentSession = {
          ...currentSession,
          status: 'AUTO_SUBMITTED',
          autoSubmitted: true,
          submittedAt: Math.min(now, currentSession.deadlineAt),
          lastActiveAt: now,
        };
        await repo.saveSession(currentSession);
      }

      res.json({
        serverNow: now,
        quizStatus: quiz.status,
        sessionStatus: currentSession.status,
        deadlineAt: currentSession.deadlineAt,
        synchronizedCurrentQuestionIndex: quiz.config.synchronizedCurrentQuestionIndex,
        synchronizedQuestionStartedAt: quiz.config.synchronizedQuestionStartedAt,
      });
    }
  );

  router.post(
    '/exam/:quizId/open-question',
    requireAuth,
    requireRole('PARTICIPANT'),
    async (req: AuthenticatedRequest, res) => {
      const session = await repo.getSessionByQuizAndUser(req.params.quizId, req.user!.id);
      if (!session || session.status !== 'IN_PROGRESS') {
        res.status(400).json({ error: 'Examination session is not active.' });
        return;
      }

      const questionId = typeof req.body?.questionId === 'string' ? req.body.questionId : '';
      const qIndex = session.questionOrder.indexOf(questionId);
      if (qIndex === -1) {
        res.status(400).json({ error: 'Question does not belong to this session.' });
        return;
      }

      const now = Date.now();
      const openedAt = { ...session.questionOpenedAt };
      if (!openedAt[questionId]) {
        openedAt[questionId] = now;
      }

      const updated: QuizSessionRecord = {
        ...session,
        currentQuestionIndex: qIndex,
        questionOpenedAt: openedAt,
        lastActiveAt: now,
      };
      await repo.saveSession(updated);

      res.json({
        serverNow: now,
        questionId,
        openedAt: openedAt[questionId],
      });
    }
  );

  router.post(
    '/exam/:quizId/respond',
    requireAuth,
    requireRole('PARTICIPANT'),
    async (req: AuthenticatedRequest, res) => {
      const quiz = await repo.getQuizById(req.params.quizId);
      const session = await repo.getSessionByQuizAndUser(req.params.quizId, req.user!.id);
      if (!quiz || !session) {
        res.status(404).json({ error: 'Examination session not found.' });
        return;
      }
      if (quiz.status !== 'LIVE') {
        res.status(400).json({ error: `Examination is currently ${quiz.status.toLowerCase()}.` });
        return;
      }
      if (session.status !== 'IN_PROGRESS') {
        res.status(409).json({ error: 'Examination has already been submitted.' });
        return;
      }

      const now = Date.now();
      // Grace buffer of 2 seconds for network transit on auto-submit boundary
      if (now > session.deadlineAt + 2000) {
        await repo.saveSession({
          ...session,
          status: 'AUTO_SUBMITTED',
          autoSubmitted: true,
          submittedAt: session.deadlineAt,
          lastActiveAt: now,
        });
        res.status(409).json({ error: 'Examination deadline passed. Session auto-submitted.' });
        return;
      }

      const { questionId, selectedDisplayOptionIndex, idempotencyKey } = req.body ?? {};
      if (typeof questionId !== 'string' || !session.questionOrder.includes(questionId)) {
        res.status(400).json({ error: 'Invalid question identifier.' });
        return;
      }

      const question = await repo.getQuestionById(questionId);
      if (!question || question.quizId !== quiz.id) {
        res.status(404).json({ error: 'Question not found.' });
        return;
      }

      const displayIdx = Number(selectedDisplayOptionIndex);
      const permutation = session.optionMaps[questionId] ?? question.options.map((_, i) => i);
      if (!Number.isInteger(displayIdx) || displayIdx < 0 || displayIdx >= permutation.length) {
        res.status(400).json({ error: 'Invalid option selection.' });
        return;
      }

      const selectedOriginalOptionIndex = permutation[displayIdx];
      const deliveredAt =
        quiz.config.mode === 'SYNCHRONIZED' && quiz.config.synchronizedQuestionStartedAt
          ? quiz.config.synchronizedQuestionStartedAt
          : session.questionOpenedAt[questionId] ?? session.startedAt;

      const responseTimeMs = Math.max(0, now - deliveredAt);
      const recordId = `${session.id}_${questionId}`;

      const record: QuestionResponseRecord = {
        id: recordId,
        quizId: quiz.id,
        sessionId: session.id,
        userId: req.user!.id,
        participantId: session.participantId,
        questionId,
        selectedOriginalOptionIndex,
        deliveredAt,
        answeredAt: now,
        responseTimeMs,
        idempotencyKey: typeof idempotencyKey === 'string' ? idempotencyKey : undefined,
        updatedAt: now,
      };

      await repo.saveResponse(record);
      await repo.saveSession({
        ...session,
        lastActiveAt: now,
        questionOpenedAt: {
          ...session.questionOpenedAt,
          [questionId]: deliveredAt,
        },
      });

      // NEVER return correctness or answer key during an active examination
      res.json({
        saved: true,
        questionId,
        selectedDisplayOptionIndex: displayIdx,
        serverRecordedAt: now,
      });
    }
  );

  router.post(
    '/exam/:quizId/submit',
    requireAuth,
    requireRole('PARTICIPANT'),
    async (req: AuthenticatedRequest, res) => {
      const quiz = await repo.getQuizById(req.params.quizId);
      const session = await repo.getSessionByQuizAndUser(req.params.quizId, req.user!.id);
      if (!quiz || !session) {
        res.status(404).json({ error: 'Examination session not found.' });
        return;
      }

      // Idempotent submission: if already submitted, return confirmation cleanly
      if (session.status !== 'IN_PROGRESS') {
        const responses = await repo.listResponsesBySession(session.id);
        res.json({
          alreadySubmitted: true,
          session,
          answeredCount: responses.length,
          totalQuestions: session.questionOrder.length,
        });
        return;
      }

      const now = Date.now();
      const autoSubmitted = Boolean(req.body?.autoSubmitted) || now >= session.deadlineAt;
      const submittedSession: QuizSessionRecord = {
        ...session,
        status: autoSubmitted ? 'AUTO_SUBMITTED' : 'SUBMITTED',
        autoSubmitted,
        submittedAt: now,
        lastActiveAt: now,
      };
      await repo.saveSession(submittedSession);

      const responses = await repo.listResponsesBySession(session.id);
      res.json({
        alreadySubmitted: false,
        session: submittedSession,
        answeredCount: responses.length,
        totalQuestions: session.questionOrder.length,
      });
    }
  );

  router.post(
    '/integrity/events',
    requireAuth,
    requireRole('PARTICIPANT'),
    async (req: AuthenticatedRequest, res) => {
      const { sessionId, quizId, eventType, questionId, interruptionDurationMs, clientTimestamp, metadata } =
        req.body ?? {};

      if (typeof sessionId !== 'string' || typeof quizId !== 'string') {
        res.status(400).json({ error: 'sessionId and quizId are required.' });
        return;
      }
      if (!VALID_INTEGRITY_TYPES.has(eventType)) {
        res.status(400).json({ error: 'Unsupported integrity event type.' });
        return;
      }

      const [session, quiz] = await Promise.all([
        repo.getSessionById(sessionId),
        repo.getQuizById(quizId),
      ]);
      if (!session || !quiz || session.userId !== req.user!.id || session.quizId !== quiz.id) {
        res.status(403).json({ error: 'Invalid session for integrity logging.' });
        return;
      }
      if (session.status !== 'IN_PROGRESS') {
        res.json({ logged: false, reason: 'Session already completed.' });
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
        const sanitizedMeta: Record<string, string | number | boolean | null> = {};
        if (metadata && typeof metadata === 'object') {
          for (const [k, v] of Object.entries(metadata).slice(0, 12)) {
            if (typeof v === 'string') {
              sanitizedMeta[k] = v.slice(0, 120);
            } else if (typeof v === 'number' || typeof v === 'boolean') {
              sanitizedMeta[k] = v;
            } else if (v === null) {
              sanitizedMeta[k] = null;
            }
          }
        }

        const eventRecord: IntegrityEventRecord = {
          id: genId('int'),
          participantId: session.participantId,
          userId: req.user!.id,
          quizId: quiz.id,
          sessionId: session.id,
          eventType,
          timestamp: now,
          clientTimestamp: typeof clientTimestamp === 'number' ? clientTimestamp : now,
          questionId: typeof questionId === 'string' ? questionId : undefined,
          interruptionDurationMs:
            typeof interruptionDurationMs === 'number' && interruptionDurationMs >= 0
              ? Math.min(interruptionDurationMs, 3_600_000)
              : 0,
          severity: classifyEventSeverity(eventType),
          metadata: sanitizedMeta,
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
        policy: quiz.config.integrityPolicy,
      });

      res.json({
        logged: !debounced,
        debounced,
        riskLevel: summary.riskLevel,
        totalEvents: summary.totalEvents,
      });
    }
  );

  router.get(
    '/participant/quizzes/:quizId/results',
    requireAuth,
    requireRole('PARTICIPANT'),
    async (req: AuthenticatedRequest, res) => {
      const quiz = await repo.getQuizById(req.params.quizId);
      if (!quiz) {
        res.status(404).json({ error: 'Quiz event not found.' });
        return;
      }

      const report = await repo.getQuizReport(quiz.id);
      const session = await repo.getSessionByQuizAndUser(quiz.id, req.user!.id);

      if (quiz.resultApprovalStatus !== 'APPROVED_PUBLISHED' || !report || report.approvalStatus !== 'APPROVED_PUBLISHED') {
        res.status(403).json({
          error: 'Results have not been approved and published by the Administrator yet.',
          approvalStatus: quiz.resultApprovalStatus,
        });
        return;
      }

      const myEntry = session
        ? report.leaderboard.find((e) => e.sessionId === session.id) ?? null
        : null;

      // Include answer review ONLY if answerDisclosurePolicy allows it after approval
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
        const [questionsWithKeys, responses] = await Promise.all([
          combineQuestionsWithKeys(quiz.id),
          repo.listResponsesBySession(session.id),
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
            maxMarks: q.marks,
          };
        });
      }

      res.json({
        quizTitle: quiz.title,
        publishedAt: report.reviewedAt ?? report.preparedAt,
        myResult: quiz.config.showScoreAfterApproval ? myEntry : null,
        leaderboard: quiz.config.leaderboardEnabled
          ? report.leaderboard.map(({ integrityRiskLevel: _r, ...publicRow }) => publicRow)
          : [],
        answerReview,
      });
    }
  );

  return router;
}
