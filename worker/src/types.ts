// ============================================================================
// WORKER ENVIRONMENT, AUTHENTICATED CONTEXT & STORE INTERFACES
// ============================================================================

import type { PublicUser, UserRole } from '../../shared/types';

export interface WorkerEnv {
  FIREBASE_PROJECT_ID: string;
  FIREBASE_DATABASE_ID: string;
  FIREBASE_SERVICE_ACCOUNT_EMAIL?: string;
  FIREBASE_PRIVATE_KEY?: string;
  ALLOWED_ORIGINS?: string;
  WORKER_HEALTH_CHECK_SECRET?: string;
  PHONE_ENCRYPTION_KEY_V1?: string;
  PHONE_ENCRYPTION_KEY_V2?: string;
  PHONE_ENCRYPTION_ACTIVE_VERSION?: string;
  PHONE_LOOKUP_HMAC_KEY_V1?: string;
  PHONE_LOOKUP_HMAC_KEY_V2?: string;
  PHONE_LOOKUP_ACTIVE_VERSION?: string;
  ALLOW_LOCAL_FORWARDED_IP?: string;
}

export interface DecodedFirebaseToken {
  uid: string;
  email: string;
  emailVerified: boolean;
  name: string;
  authTime: number;
  issuedAt: number;
  expiresAt: number;
  signInProvider: string;
}

export interface AuthenticatedActor {
  uid: string;
  email: string;
  emailVerified: boolean;
  role: UserRole;
  isSuperAdmin: boolean;
  user: PublicUser;
}

export interface DocSnapshot<T = Record<string, unknown>> {
  id: string;
  path: string;
  data: T;
  updateTime?: string;
}

export type QueryOp = 'EQUAL' | 'IN' | 'ARRAY_CONTAINS';

export interface QueryFilter {
  field: string;
  op: QueryOp;
  value: unknown;
}

export interface WritePrecondition {
  exists?: boolean;
  updateTime?: string;
}

export type TransactionWriteOp =
  | {
      type: 'set';
      path: string;
      data: Record<string, unknown>;
      precondition?: WritePrecondition;
    }
  | {
      type: 'patch';
      path: string;
      data: Record<string, unknown>;
      precondition?: WritePrecondition;
    }
  | {
      type: 'delete';
      path: string;
      precondition?: WritePrecondition;
    };

export interface TransactionContext {
  getDoc<T = Record<string, unknown>>(path: string): Promise<DocSnapshot<T> | null>;
  set(path: string, data: Record<string, unknown>, precondition?: WritePrecondition): void;
  patch(path: string, data: Record<string, unknown>, precondition?: WritePrecondition): void;
  delete(path: string, precondition?: WritePrecondition): void;
}

export interface FirestoreStore {
  getDoc<T = Record<string, unknown>>(path: string): Promise<DocSnapshot<T> | null>;
  setDoc(
    path: string,
    data: Record<string, unknown>,
    precondition?: WritePrecondition
  ): Promise<void>;
  patchDoc(
    path: string,
    data: Record<string, unknown>,
    precondition?: WritePrecondition
  ): Promise<void>;
  deleteDoc(path: string, precondition?: WritePrecondition): Promise<void>;
  queryCollection<T = Record<string, unknown>>(
    collectionId: string,
    filters: QueryFilter[],
    options?: {
      orderByField?: string;
      direction?: 'ASCENDING' | 'DESCENDING';
      limit?: number;
      afterDocId?: string;
      afterOrderValue?: unknown;
    }
  ): Promise<Array<DocSnapshot<T>>>;
  batchWrite(ops: TransactionWriteOp[]): Promise<void>;
  runTransaction<R>(fn: (tx: TransactionContext) => Promise<R>): Promise<R>;
}
