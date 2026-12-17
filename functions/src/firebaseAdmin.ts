import { getApps, initializeApp, type App } from 'firebase-admin/app';
import { getAuth, type Auth } from 'firebase-admin/auth';
import { getFirestore, type Firestore } from 'firebase-admin/firestore';

export const PROJECT_ID =
  process.env.FIREBASE_PROJECT_ID?.trim() ||
  process.env.GCLOUD_PROJECT?.trim() ||
  process.env.GOOGLE_CLOUD_PROJECT?.trim() ||
  'ima-msn-national';
export const DATABASE_ID =
  process.env.FIREBASE_DATABASE_ID?.trim() ||
  'ai-studio-imamsnnationalco-8676cee7-b2d6-4360-a0ce-bbae1ccf5204';

export function getFunctionsAdminApp(): App {
  const existing = getApps()[0];
  if (existing) return existing;
  return initializeApp({ projectId: PROJECT_ID });
}

export function getFunctionsAuth(): Auth {
  return getAuth(getFunctionsAdminApp());
}

export function getFunctionsFirestore(): Firestore {
  const app = getFunctionsAdminApp();
  return DATABASE_ID && DATABASE_ID !== '(default)'
    ? getFirestore(app, DATABASE_ID)
    : getFirestore(app);
}
