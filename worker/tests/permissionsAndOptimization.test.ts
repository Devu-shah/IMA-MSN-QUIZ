import assert from 'node:assert/strict';
import { webcrypto } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import test from 'node:test';
import type { ContactMessageRecord, TeamMemberRecord, UserRecord } from '../../shared/types';
import { bytesToBase64Url } from '../src/auth/firebaseAuth';
import {
  getGoogleAccessToken,
  resetFirestoreRestClientCachesForTests,
} from '../src/firestore/restClient';
import { handleListContactMessages } from '../src/handlers/contactHandlers';
import {
  handleListPublicTeamMembers,
  handleReorderTeamMembers,
  handleSaveTeamMember,
  invalidateTeamCache,
} from '../src/handlers/teamHandlers';
import { createWorkerFetchHandler } from '../src/router';
import type { AuthenticatedActor, FirestoreStore, WorkerEnv } from '../src/types';
import { MockFirestoreStore } from './mockStore';

const PROJECT_ID = 'ima-msn-national';
const DATABASE_ID = 'ai-studio-imamsnnationalco-8676cee7-b2d6-4360-a0ce-bbae1ccf5204';
const BASE_ENV: WorkerEnv = {
  FIREBASE_PROJECT_ID: PROJECT_ID,
  FIREBASE_DATABASE_ID: DATABASE_ID,
  ALLOWED_ORIGINS: 'https://ima-msn-national.web.app',
};

async function createRsaPair() {
  return webcrypto.subtle.generateKey(
    {
      name: 'RSASSA-PKCS1-v1_5',
      modulusLength: 2048,
      publicExponent: new Uint8Array([1, 0, 1]),
      hash: 'SHA-256',
    },
    true,
    ['sign', 'verify']
  );
}

async function exportPkcs8Pem(privateKey: CryptoKey): Promise<string> {
  const der = await webcrypto.subtle.exportKey('pkcs8', privateKey);
  const b64 = Buffer.from(der).toString('base64');
  const lines = b64.match(/.{1,64}/g) ?? [];
  return `-----BEGIN PRIVATE KEY-----\n${lines.join('\n')}\n-----END PRIVATE KEY-----`;
}

async function mintToken(privateKey: CryptoKey, uid: string, email: string, nowSec: number) {
  const enc = new TextEncoder();
  const h = bytesToBase64Url(enc.encode(JSON.stringify({ alg: 'RS256', typ: 'JWT', kid: 'k1' })));
  const p = bytesToBase64Url(
    enc.encode(
      JSON.stringify({
        iss: `https://securetoken.google.com/${PROJECT_ID}`,
        aud: PROJECT_ID,
        sub: uid,
        email,
        email_verified: true,
        auth_time: nowSec - 10,
        iat: nowSec - 10,
        exp: nowSec + 3600,
      })
    )
  );
  const sig = await webcrypto.subtle.sign('RSASSA-PKCS1-v1_5', privateKey, enc.encode(`${h}.${p}`));
  return `${h}.${p}.${bytesToBase64Url(new Uint8Array(sig))}`;
}

function makeActor(overrides: Partial<AuthenticatedActor> = {}): AuthenticatedActor {
  const baseUser = {
    id: 'admin_1',
    uid: 'admin_1',
    email: 'admin@imamsn.org',
    fullName: 'Global Admin',
    role: 'ADMIN' as const,
    accountStatus: 'ACTIVE' as const,
    authProviders: ['google.com'],
    createdAt: 1,
    updatedAt: 1,
    isActive: true,
    isBanned: false,
    isSuperAdmin: false,
  };
  return {
    uid: baseUser.uid,
    email: baseUser.email,
    emailVerified: true,
    role: 'ADMIN',
    isSuperAdmin: false,
    user: baseUser,
    ...overrides,
  };
}

test('firestore.rules and firebase/firestore.rules remain identical and hardened', () => {
  const rootRules = readFileSync(resolve(process.cwd(), 'firestore.rules'), 'utf8');
  const firebaseRules = readFileSync(resolve(process.cwd(), 'firebase/firestore.rules'), 'utf8');

  assert.equal(rootRules, firebaseRules, 'firestore.rules and firebase/firestore.rules must stay synced');
  assert.match(rootRules, /request\.auth\.token\.email\.lower\(\)\s*==\s*'devanshshah768@gmail\.com'/);
  assert.match(rootRules, /!\('accountStatus' in userDoc\(\)\.data\)\s*\|\|\s*!\(userDoc\(\)\.data\.accountStatus in \['BANNED', 'INACTIVE'\]\)/);
  assert.match(rootRules, /'manualOrder'/);
  assert.match(rootRules, /match \/users\/\{userId\}[\s\S]*?allow delete: if false;/);
  assert.match(rootRules, /match \/quiz_appeals\/\{appealId\}[\s\S]*?allow create, update, delete: if false;/);
  assert.match(rootRules, /match \/enrollment_consents\/\{consentId\}[\s\S]*?allow create, update, delete: if false;/);
});

test('client services preserve Firestore rule compliance and avoid redundant reads', () => {
  const integritySrc = readFileSync(resolve(process.cwd(), 'src/services/integrityService.ts'), 'utf8');
  assert.match(integritySrc, /where\('quizId', '==', quizId\)/);
  assert.match(integritySrc, /listIntegrityEventsBySession\(session\.id,\s*500,\s*session\.quizId\)/);

  const adminSrc = readFileSync(resolve(process.cwd(), 'src/services/adminService.ts'), 'utf8');
  assert.match(adminSrc, /batch\.update\(doc\(db, 'participants', target\.id\)/);

  const authSrc = readFileSync(resolve(process.cwd(), 'src/services/authService.ts'), 'utf8');
  assert.match(authSrc, /publishedCount:\s*count\(\)/);
  assert.match(authSrc, /totalRegistered:\s*sum\('registeredCount'\)/);
});

test('getGoogleAccessToken deduplicates concurrent OAuth2 token exchanges', async () => {
  resetFirestoreRestClientCachesForTests();
  const pair = await createRsaPair();
  const pem = await exportPkcs8Pem(pair.privateKey);
  const env: WorkerEnv = {
    ...BASE_ENV,
    FIREBASE_SERVICE_ACCOUNT_EMAIL: 'worker-sa@ima-msn-national.iam.gserviceaccount.com',
    FIREBASE_PRIVATE_KEY: pem,
  };

  let fetchCalls = 0;
  const fakeFetch: typeof fetch = async () => {
    fetchCalls += 1;
    await new Promise((r) => setTimeout(r, 25));
    return new Response(JSON.stringify({ access_token: 'tok_dedup_1', expires_in: 3600 }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });
  };

  const tokens = await Promise.all([
    getGoogleAccessToken(env, fakeFetch),
    getGoogleAccessToken(env, fakeFetch),
    getGoogleAccessToken(env, fakeFetch),
    getGoogleAccessToken(env, fakeFetch),
    getGoogleAccessToken(env, fakeFetch),
  ]);

  assert.equal(fetchCalls, 1);
  assert.deepEqual(tokens, ['tok_dedup_1', 'tok_dedup_1', 'tok_dedup_1', 'tok_dedup_1', 'tok_dedup_1']);
  resetFirestoreRestClientCachesForTests();
});

test('team handlers cache public reads, scope save queries by group, and patch only changed members on reorder', async () => {
  invalidateTeamCache();
  const baseStore = new MockFirestoreStore();
  const queries: Array<{ collectionId: string; filters: unknown[] }> = [];
  const batchWrites: Array<Array<{ type: string; path: string }>> = [];

  const wrappedStore: FirestoreStore = {
    getDoc: (p) => baseStore.getDoc(p),
    setDoc: (p, d, pre) => baseStore.setDoc(p, d, pre),
    patchDoc: (p, d, pre) => baseStore.patchDoc(p, d, pre),
    deleteDoc: (p, pre) => baseStore.deleteDoc(p, pre),
    async queryCollection(collectionId, filters, options) {
      queries.push({ collectionId, filters });
      return baseStore.queryCollection(collectionId, filters, options);
    },
    async batchWrite(ops) {
      batchWrites.push(ops.map((o) => ({ type: o.type, path: o.path })));
      return baseStore.batchWrite(ops);
    },
    runTransaction: (fn) => baseStore.runTransaction(fn),
  };

  const m1: TeamMemberRecord = {
    id: 'team_1',
    name: 'Dr. One',
    designation: 'President',
    group: 'IMA',
    orderIndex: 1,
    manualOrder: true,
    updatedBy: 'Admin',
    createdAt: 1,
    updatedAt: 1,
  };
  const m2: TeamMemberRecord = {
    id: 'team_2',
    name: 'Dr. Two',
    designation: 'Secretary',
    group: 'IMA',
    orderIndex: 2,
    manualOrder: true,
    updatedBy: 'Admin',
    createdAt: 1,
    updatedAt: 1,
  };
  const m3: TeamMemberRecord = {
    id: 'team_3',
    name: 'Dr. Three',
    designation: 'Treasurer',
    group: 'IMA',
    orderIndex: 3,
    manualOrder: true,
    updatedBy: 'Admin',
    createdAt: 1,
    updatedAt: 1,
  };
  await baseStore.setDoc('team_members/team_1', m1 as unknown as Record<string, unknown>);
  await baseStore.setDoc('team_members/team_2', m2 as unknown as Record<string, unknown>);
  await baseStore.setDoc('team_members/team_3', m3 as unknown as Record<string, unknown>);

  // First read hits Firestore; second read returns from cache
  await handleListPublicTeamMembers({ store: wrappedStore, cacheKey: 'test:db' });
  await handleListPublicTeamMembers({ store: wrappedStore, cacheKey: 'test:db' });
  assert.equal(queries.length, 1);

  // Adding a new member queries only the target group and invalidates cache
  const actor = makeActor();
  await handleSaveTeamMember({
    store: wrappedStore,
    actor,
    body: { name: 'Dr. Four', designation: 'Joint Sec', group: 'IMA' },
    now: 20,
  });
  const saveQuery = queries[queries.length - 1];
  assert.equal(saveQuery.collectionId, 'team_members');
  assert.deepEqual(saveQuery.filters, [{ field: 'group', op: 'EQUAL', value: 'IMA' }]);

  // Reordering only team_2 and team_1 keeps team_3/team_4 untouched and uses patch ops
  await handleReorderTeamMembers({
    store: wrappedStore,
    actor,
    body: { group: 'IMA', orderedIds: ['team_2', 'team_1', 'team_3'] },
    now: 30,
  });
  const lastBatch = batchWrites[batchWrites.length - 1];
  const memberOps = lastBatch.filter((op) => op.path.startsWith('team_members/'));
  assert.ok(memberOps.every((op) => op.type === 'patch'), 'reorder should use patch ops');
  assert.ok(!memberOps.some((op) => op.path === 'team_members/team_3'), 'unchanged member_3 should not be rewritten');
  assert.equal(memberOps.length, 2);

  // After mutation, list query executes fresh once
  const before = queries.length;
  await handleListPublicTeamMembers({ store: wrappedStore, cacheKey: 'test:db' });
  assert.equal(queries.length, before + 1);
  invalidateTeamCache();
});

test('contact list preserves filters on missing-index fallback and passes afterOrderValue cursor', async () => {
  const baseStore = new MockFirestoreStore();
  const capturedOptions: Array<{ filters: unknown[]; afterOrderValue?: unknown; afterDocId?: string }> = [];

  await baseStore.setDoc('contact_messages/inq_1', {
    id: 'inq_1',
    name: 'Alice',
    email: 'alice@example.com',
    category: 'TECHNICAL_ISSUE',
    subject: 'Bug 1',
    message: 'Detailed bug description one',
    status: 'OPEN',
    createdAt: 1000,
    updatedAt: 1000,
  } satisfies ContactMessageRecord as unknown as Record<string, unknown>);
  await baseStore.setDoc('contact_messages/inq_2', {
    id: 'inq_2',
    name: 'Bob',
    email: 'bob@example.com',
    category: 'GENERAL_INQUIRY',
    subject: 'Hi 2',
    message: 'General inquiry message two',
    status: 'RESOLVED',
    createdAt: 2000,
    updatedAt: 2000,
  } satisfies ContactMessageRecord as unknown as Record<string, unknown>);

  const spyStore: FirestoreStore = {
    getDoc: (p) => baseStore.getDoc(p),
    setDoc: (p, d, pre) => baseStore.setDoc(p, d, pre),
    patchDoc: (p, d, pre) => baseStore.patchDoc(p, d, pre),
    deleteDoc: (p, pre) => baseStore.deleteDoc(p, pre),
    async queryCollection(collectionId, filters, options) {
      capturedOptions.push({
        filters,
        afterOrderValue: options?.afterOrderValue,
        afterDocId: options?.afterDocId,
      });
      if (options?.orderByField) {
        throw new Error('FAILED_PRECONDITION: query requires an index');
      }
      return baseStore.queryCollection(collectionId, filters, options);
    },
    batchWrite: (ops) => baseStore.batchWrite(ops),
    runTransaction: (fn) => baseStore.runTransaction(fn),
  };

  const res = await handleListContactMessages({
    store: spyStore,
    actor: makeActor(),
    url: new URL('https://worker.test/api/admin/contact?status=OPEN&cursor=inq_2&limit=10'),
  });

  assert.equal(res.items.length, 1);
  assert.equal(res.items[0].id, 'inq_1');
  assert.equal(capturedOptions[0].afterDocId, 'inq_2');
  assert.equal(capturedOptions[0].afterOrderValue, 2000);
  assert.deepEqual(capturedOptions[1].filters, [{ field: 'status', op: 'EQUAL', value: 'OPEN' }]);
});

test('Worker RBAC allows Global/Super Admin and blocks State-scoped Admin, Quiz Master, and Participant on global admin routes', async () => {
  const pair = await createRsaPair();
  const nowSec = Math.floor(Date.now() / 1000);
  const store = new MockFirestoreStore();

  const users: UserRecord[] = [
    {
      id: 'super_1',
      uid: 'super_1',
      email: 'devanshshah768@gmail.com',
      fullName: 'Super Admin',
      role: 'ADMIN',
      passwordHash: '',
      passwordSalt: '',
      accountStatus: 'ACTIVE',
      authProviders: ['google.com'],
      createdAt: 1,
      updatedAt: 1,
      isActive: true,
      isBanned: false,
      isSuperAdmin: true,
    },
    {
      id: 'global_1',
      uid: 'global_1',
      email: 'global@imamsn.org',
      fullName: 'Global Admin',
      role: 'ADMIN',
      passwordHash: '',
      passwordSalt: '',
      accountStatus: 'ACTIVE',
      authProviders: ['google.com'],
      createdAt: 1,
      updatedAt: 1,
      isActive: true,
      isBanned: false,
      isSuperAdmin: false,
    },
    {
      id: 'state_1',
      uid: 'state_1',
      email: 'state@imamsn.org',
      fullName: 'State Admin',
      role: 'ADMIN',
      adminStateScope: 'Maharashtra',
      passwordHash: '',
      passwordSalt: '',
      accountStatus: 'ACTIVE',
      authProviders: ['google.com'],
      createdAt: 1,
      updatedAt: 1,
      isActive: true,
      isBanned: false,
      isSuperAdmin: false,
    },
    {
      id: 'qm_1',
      uid: 'qm_1',
      email: 'qm@imamsn.org',
      fullName: 'Quiz Master',
      role: 'QUIZ_MASTER',
      passwordHash: '',
      passwordSalt: '',
      accountStatus: 'ACTIVE',
      authProviders: ['google.com'],
      createdAt: 1,
      updatedAt: 1,
      isActive: true,
      isBanned: false,
      isSuperAdmin: false,
    },
    {
      id: 'part_1',
      uid: 'part_1',
      email: 'part@imamsn.org',
      fullName: 'Participant',
      role: 'PARTICIPANT',
      passwordHash: '',
      passwordSalt: '',
      accountStatus: 'ACTIVE',
      authProviders: ['google.com'],
      createdAt: 1,
      updatedAt: 1,
      isActive: true,
      isBanned: false,
      isSuperAdmin: false,
    },
  ];
  for (const u of users) {
    await store.setDoc(`users/${u.id}`, u as unknown as Record<string, unknown>);
  }

  const handler = createWorkerFetchHandler({
    envOverride: BASE_ENV,
    storeFactory: () => store,
    resolvePublicKey: async () => pair.publicKey,
    nowFn: () => nowSec * 1000,
  });

  const checkContactList = async (u: UserRecord) => {
    const token = await mintToken(pair.privateKey, u.id, u.email, nowSec);
    const res = await handler(
      new Request('https://api.test/api/admin/contact?limit=10', {
        method: 'GET',
        headers: {
          Authorization: `Bearer ${token}`,
          Origin: 'https://ima-msn-national.web.app',
        },
      }),
      BASE_ENV
    );
    return res.status;
  };

  assert.equal(await checkContactList(users[0]), 200); // Super Admin
  assert.equal(await checkContactList(users[1]), 200); // Global Admin
  assert.equal(await checkContactList(users[2]), 403); // State-scoped Admin
  assert.equal(await checkContactList(users[3]), 403); // Quiz Master
  assert.equal(await checkContactList(users[4]), 403); // Participant
});
