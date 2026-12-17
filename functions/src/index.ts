import 'dotenv/config';
import express from 'express';
import { onRequest } from 'firebase-functions/v2/https';
import { FirestoreRepository } from '../../server/db/firestoreRepository';
import { LiveQuizHub } from '../../server/liveHub';
import { createApiRouter } from '../../server/routes/api';
import { ensureInitialPlatformUsers } from '../../server/seedUsers';
import { DATABASE_ID, getFunctionsFirestore } from './firebaseAdmin';
import type { QuestionLockTaskPayload } from './cloudTasks';

const REGION = process.env.FUNCTIONS_REGION?.trim() || 'asia-south1';

interface InitializedBackend {
  app: express.Express;
  repo: FirestoreRepository;
  liveHub: LiveQuizHub;
}

let cachedBackendPromise: Promise<InitializedBackend> | null = null;

async function getInitializedBackend(): Promise<InitializedBackend> {
  if (!cachedBackendPromise) {
    cachedBackendPromise = (async () => {
      // Ensure Firestore client connects cleanly with the configured database ID
      getFunctionsFirestore();
      const repo = new FirestoreRepository(DATABASE_ID);
      await ensureInitialPlatformUsers(repo);

      const liveHub = new LiveQuizHub(repo);
      const app = express();
      app.set('trust proxy', 1);
      app.use(express.json({ limit: '2mb' }));

      app.use((_req, res, next) => {
        res.setHeader('X-Content-Type-Options', 'nosniff');
        res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
        next();
      });

      app.use(
        '/api',
        createApiRouter(repo, liveHub, {
          databaseId: DATABASE_ID,
          firestoreNotice: null,
        })
      );

      // Direct root mount fallback in case Hosting forwards stripped paths
      app.use(
        '/',
        createApiRouter(repo, liveHub, {
          databaseId: DATABASE_ID,
          firestoreNotice: null,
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

/**
 * Primary HTTPS API Cloud Function (2nd Gen) serving all /api/** routes
 * rewritten from Firebase Hosting.
 */
export const api = onRequest(
  {
    region: REGION,
    timeoutSeconds: 60,
    memory: '512MiB',
    maxInstances: 40,
    invoker: 'public',
  },
  async (req, res) => {
    const { app } = await getInitializedBackend();
    app(req, res);
  }
);

/**
 * Cloud Tasks target for scheduled question deadline locking.
 * Independently verifies questionId + questionDeadlineAt so stale tasks are idempotently ignored.
 */
export const lockLiveQuestionTask = onRequest(
  {
    region: REGION,
    timeoutSeconds: 30,
    memory: '256MiB',
    maxInstances: 20,
  },
  async (req, res) => {
    if (req.method !== 'POST') {
      res.status(405).json({ error: 'Method not allowed.' });
      return;
    }

    const body = (req.body ?? {}) as Partial<QuestionLockTaskPayload>;
    if (!body.quizId || !body.questionId || typeof body.questionDeadlineAt !== 'number') {
      res.status(400).json({ error: 'Invalid Cloud Task payload.' });
      return;
    }

    const { repo, liveHub } = await getInitializedBackend();

    await liveHub.withQuizLock(body.quizId, async () => {
      const liveState = await repo.getLiveSession(body.quizId!);
      if (!liveState) return;
      if (liveState.status !== 'LIVE' || liveState.stage !== 'QUESTION_LIVE') return;
      if (liveState.currentQuestionId !== body.questionId) return;
      if (liveState.timerStatus !== 'RUNNING' || liveState.responsesLocked) return;

      const now = Date.now();
      if (!liveState.questionDeadlineAt || now < liveState.questionDeadlineAt) {
        return;
      }

      await repo.saveLiveSession({
        ...liveState,
        stage: 'RESPONSES_LOCKED',
        timerStatus: 'EXPIRED',
        responsesLocked: true,
        updatedAt: now,
      });
    });

    res.status(200).json({ ok: true });
  }
);
