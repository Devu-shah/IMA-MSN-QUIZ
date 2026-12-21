// ============================================================================
// SAFE FIRESTORE COUNTER RECONCILIATION / BACKFILL SCRIPT
// Dry-run by default. Pass --apply to patch missing or drifted counters on
// `quizzes` (registeredCount, activeSessionCount, submittedSessionCount) and
// `participants` (registrationCount, sessionCount).
//
// Usage:
//   npx tsx scripts/reconcile-counters.ts            # dry-run report only
//   npx tsx scripts/reconcile-counters.ts --apply    # write reconciled values
//
// Required env vars (same service account vars used by the Cloudflare Worker):
//   FIREBASE_PROJECT_ID
//   FIREBASE_DATABASE_ID (optional, defaults to "(default)")
//   FIREBASE_SERVICE_ACCOUNT_EMAIL
//   FIREBASE_PRIVATE_KEY
// ============================================================================

import { createFirestoreRestStore } from '../worker/src/firestore/restClient';
import { computeReconciledQuizCounters } from '../worker/src/utils/counters';
import type { ParticipantProfile, QuizEvent, QuizSessionRecord, RegistrationRecord } from '../shared/types';

async function main() {
  const apply = process.argv.includes('--apply');
  const projectId = process.env.FIREBASE_PROJECT_ID?.trim() ?? '';
  const databaseId = process.env.FIREBASE_DATABASE_ID?.trim() || '(default)';
  const clientEmail = process.env.FIREBASE_SERVICE_ACCOUNT_EMAIL?.trim() ?? '';
  const privateKey = process.env.FIREBASE_PRIVATE_KEY?.trim() ?? '';

  if (!projectId || !clientEmail || !privateKey) {
    console.error(
      'Missing required env vars: FIREBASE_PROJECT_ID, FIREBASE_SERVICE_ACCOUNT_EMAIL, FIREBASE_PRIVATE_KEY'
    );
    process.exit(1);
  }

  const store = createFirestoreRestStore({
    FIREBASE_PROJECT_ID: projectId,
    FIREBASE_DATABASE_ID: databaseId,
    ALLOWED_ORIGINS: '',
    FIREBASE_SERVICE_ACCOUNT_EMAIL: clientEmail,
    FIREBASE_PRIVATE_KEY: privateKey,
  });

  const [quizDocs, participantDocs] = await Promise.all([
    store.queryCollection<QuizEvent>('quizzes', [], { limit: 1000 }),
    store.queryCollection<ParticipantProfile>('participants', [], { limit: 5000 }),
  ]);

  let quizChanges = 0;
  let participantChanges = 0;

  for (const qDoc of quizDocs) {
    const [regDocs, sessDocs] = await Promise.all([
      store.queryCollection<RegistrationRecord>('registrations', [
        { field: 'quizId', op: 'EQUAL', value: qDoc.id },
      ]),
      store.queryCollection<QuizSessionRecord>('quiz_sessions', [
        { field: 'quizId', op: 'EQUAL', value: qDoc.id },
      ]),
    ]);

    const expected = computeReconciledQuizCounters(
      regDocs.map((d) => d.data),
      sessDocs.map((d) => d.data)
    );
    const current = qDoc.data;
    const drifted =
      current.registeredCount !== expected.registeredCount ||
      current.activeSessionCount !== expected.activeSessionCount ||
      current.submittedSessionCount !== expected.submittedSessionCount;

    if (drifted) {
      quizChanges += 1;
      console.log(
        `[quiz ${qDoc.id}] reg: ${current.registeredCount ?? 'unset'} -> ${expected.registeredCount}, active: ${current.activeSessionCount ?? 'unset'} -> ${expected.activeSessionCount}, submitted: ${current.submittedSessionCount ?? 'unset'} -> ${expected.submittedSessionCount}`
      );
      if (apply) {
        await store.patchDoc(`quizzes/${qDoc.id}`, {
          ...expected,
          updatedAt: Date.now(),
        });
      }
    }
  }

  for (const pDoc of participantDocs) {
    const uid = pDoc.data.uid || pDoc.id;
    const [regDocs, sessDocs] = await Promise.all([
      store.queryCollection<RegistrationRecord>('registrations', [
        { field: 'userId', op: 'EQUAL', value: uid },
      ]),
      store.queryCollection<QuizSessionRecord>('quiz_sessions', [
        { field: 'userId', op: 'EQUAL', value: uid },
      ]),
    ]);

    const expectedRegCount = regDocs.filter((d) => d.data.status === 'REGISTERED').length;
    const expectedSessCount = sessDocs.length;
    const drifted =
      pDoc.data.registrationCount !== expectedRegCount ||
      pDoc.data.sessionCount !== expectedSessCount;

    if (drifted) {
      participantChanges += 1;
      console.log(
        `[participant ${pDoc.id}] reg: ${pDoc.data.registrationCount ?? 'unset'} -> ${expectedRegCount}, sess: ${pDoc.data.sessionCount ?? 'unset'} -> ${expectedSessCount}`
      );
      if (apply) {
        await store.patchDoc(`participants/${pDoc.id}`, {
          registrationCount: expectedRegCount,
          sessionCount: expectedSessCount,
          updatedAt: Date.now(),
        });
      }
    }
  }

  console.log(
    apply
      ? `Reconciliation complete. Updated ${quizChanges} quiz(zes) and ${participantChanges} participant(s).`
      : `Dry run complete. Found ${quizChanges} quiz(zes) and ${participantChanges} participant(s) needing updates. Re-run with --apply to write changes.`
  );
}

main().catch((err) => {
  console.error('Reconciliation failed:', err instanceof Error ? err.message : String(err));
  process.exit(1);
});
