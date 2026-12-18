// ============================================================================
// FIREBASE WEB SDK CONFIGURATION & STRUCTURED ERROR HANDLING
// Loads provisioned firebase-applet-config.json (with optional VITE_FIREBASE_*
// overrides) and explicitly passes firestoreDatabaseId to getFirestore().
// Spark-only architecture: zero Cloud Functions, zero Admin SDK.
// ============================================================================

import { deleteApp, getApps, initializeApp, type FirebaseApp } from 'firebase/app';
import { getAuth, type Auth } from 'firebase/auth';
import { doc, getDocFromServer, getFirestore, type Firestore } from 'firebase/firestore';
import appletConfig from '../../firebase-applet-config.json';

export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

export interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId?: string | null;
    email?: string | null;
    emailVerified?: boolean | null;
    isAnonymous?: boolean | null;
    tenantId?: string | null;
    providerInfo?: {
      providerId?: string | null;
      email?: string | null;
    }[];
  };
}

export interface FirebaseClientConfigStatus {
  isConfigured: boolean;
  missingKeys: string[];
  projectId: string | null;
  databaseId: string;
}

const isPlaceholder = (val: string | undefined): boolean => {
  const v = (val ?? '').trim();
  return !v || v.startsWith('remixed-') || v === 'DEFAULT_GHP_PROJECT';
};

const pickConfigValue = (envVal: string | undefined, jsonVal: string | undefined): string => {
  const e = (envVal ?? '').trim();
  if (e && !isPlaceholder(e)) return e;
  const j = (jsonVal ?? '').trim();
  if (j && !isPlaceholder(j)) return j;
  return '';
};

export const RAW_FIREBASE_CONFIG = {
  apiKey: pickConfigValue(import.meta.env.VITE_FIREBASE_API_KEY, appletConfig.apiKey),
  authDomain: pickConfigValue(import.meta.env.VITE_FIREBASE_AUTH_DOMAIN, appletConfig.authDomain),
  projectId: pickConfigValue(import.meta.env.VITE_FIREBASE_PROJECT_ID, appletConfig.projectId),
  storageBucket: pickConfigValue(import.meta.env.VITE_FIREBASE_STORAGE_BUCKET, appletConfig.storageBucket),
  messagingSenderId: pickConfigValue(
    import.meta.env.VITE_FIREBASE_MESSAGING_SENDER_ID,
    appletConfig.messagingSenderId
  ),
  appId: pickConfigValue(import.meta.env.VITE_FIREBASE_APP_ID, appletConfig.appId),
  measurementId: pickConfigValue(import.meta.env.VITE_FIREBASE_MEASUREMENT_ID, appletConfig.measurementId),
};

const RAW_DB_ID = pickConfigValue(
  import.meta.env.VITE_FIREBASE_DATABASE_ID,
  appletConfig.firestoreDatabaseId
);

export const FIREBASE_DATABASE_ID = !RAW_DB_ID ? '(default)' : RAW_DB_ID;

const REQUIRED_ENV_MAP: Array<[keyof typeof RAW_FIREBASE_CONFIG, string]> = [
  ['apiKey', 'apiKey'],
  ['authDomain', 'authDomain'],
  ['projectId', 'projectId'],
  ['appId', 'appId'],
];

export function getFirebaseClientStatus(): FirebaseClientConfigStatus {
  const missingKeys = REQUIRED_ENV_MAP.filter(([k]) => !RAW_FIREBASE_CONFIG[k]).map(
    ([, label]) => label
  );
  return {
    isConfigured: missingKeys.length === 0,
    missingKeys,
    projectId: RAW_FIREBASE_CONFIG.projectId || null,
    databaseId: FIREBASE_DATABASE_ID,
  };
}

let cachedApp: FirebaseApp | null = null;
let cachedAuth: Auth | null = null;
let cachedDb: Firestore | null = null;
let connectionTested = false;

export async function testConnection(targetDb: Firestore | null = cachedDb): Promise<void> {
  if (!targetDb) return;
  try {
    await getDocFromServer(doc(targetDb, 'test', 'connection'));
  } catch (error) {
    if (error instanceof Error && error.message.includes('the client is offline')) {
      console.error('Please check your Firebase configuration.');
    }
  }
}

/**
 * Returns initialized Firebase Web SDK handles targeting the provisioned
 * Cloud Firestore database (`firestoreDatabaseId` from firebase-applet-config.json).
 */
export function getPendingFirebaseHandles(): {
  app: FirebaseApp | null;
  auth: Auth | null;
  db: Firestore | null;
  status: FirebaseClientConfigStatus;
} {
  const status = getFirebaseClientStatus();
  if (!status.isConfigured) {
    return { app: null, auth: null, db: null, status };
  }

  if (!cachedApp) {
    cachedApp =
      getApps().find((a) => a.name === '[DEFAULT]') ?? initializeApp(RAW_FIREBASE_CONFIG);
    cachedAuth = getAuth(cachedApp);
    cachedDb =
      FIREBASE_DATABASE_ID === '(default)'
        ? getFirestore(cachedApp)
        : getFirestore(cachedApp, FIREBASE_DATABASE_ID);

    if (!connectionTested) {
      connectionTested = true;
      void testConnection(cachedDb);
    }
  }

  return { app: cachedApp, auth: cachedAuth, db: cachedDb, status };
}

/**
 * Creates a temporary named secondary FirebaseApp for provisioning new user accounts
 * (e.g. Quiz Masters or Participants) from the Admin Dashboard without signing out the
 * currently logged-in Administrator.
 */
export async function withSecondaryAuthApp<T>(fn: (secondaryAuth: Auth) => Promise<T>): Promise<T> {
  const status = getFirebaseClientStatus();
  if (!status.isConfigured) {
    throw new Error('Firebase Web SDK is not configured.');
  }
  const appName = `admin-provisioner-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
  const secondaryApp = initializeApp(RAW_FIREBASE_CONFIG, appName);
  const secondaryAuth = getAuth(secondaryApp);
  try {
    return await fn(secondaryAuth);
  } finally {
    await deleteApp(secondaryApp).catch(() => {});
  }
}

export function handleFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string | null
): never {
  const { auth } = getPendingFirebaseHandles();
  const currentUser = auth?.currentUser;
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: currentUser?.uid ?? null,
      email: currentUser?.email ?? null,
      emailVerified: currentUser?.emailVerified ?? null,
      isAnonymous: currentUser?.isAnonymous ?? null,
      tenantId: currentUser?.tenantId ?? null,
      providerInfo:
        currentUser?.providerData?.map((provider) => ({
          providerId: provider.providerId,
          email: provider.email,
        })) ?? [],
    },
    operationType,
    path,
  };
  console.error('Firestore Error: ', JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}

// Run initial connection validation on module load when configured
if (typeof window !== 'undefined') {
  getPendingFirebaseHandles();
}
