import assert from 'node:assert/strict';
import { webcrypto } from 'node:crypto';
import test from 'node:test';
import type { AuditLogRecord, ContactMessageRecord, UserRecord } from '../../shared/types';
import { bytesToBase64Url } from '../src/auth/firebaseAuth';
import { resetContactRateLimitBuckets } from '../src/handlers/contactHandlers';
import { createWorkerFetchHandler } from '../src/router';
import type { WorkerEnv } from '../src/types';
import { MockFirestoreStore } from './mockStore';

const PROJECT_ID = 'ima-msn-national';
const ORIGIN = 'https://ima-msn-national.web.app';
const TEST_ENV: WorkerEnv = {
  FIREBASE_PROJECT_ID: PROJECT_ID,
  FIREBASE_DATABASE_ID: '(default)',
  ALLOWED_ORIGINS: ORIGIN,
};

async function createSigner() {
  const keyPair = await webcrypto.subtle.generateKey(
    {
      name: 'RSASSA-PKCS1-v1_5',
      modulusLength: 2048,
      publicExponent: new Uint8Array([1, 0, 1]),
      hash: 'SHA-256',
    },
    true,
    ['sign', 'verify']
  );

  const signToken = async (uid: string, email: string, nowSec: number) => {
    const header = bytesToBase64Url(
      new TextEncoder().encode(JSON.stringify({ alg: 'RS256', kid: 'test-kid' }))
    );
    const payload = bytesToBase64Url(
      new TextEncoder().encode(
        JSON.stringify({
          iss: `https://securetoken.google.com/${PROJECT_ID}`,
          aud: PROJECT_ID,
          sub: uid,
          email,
          email_verified: true,
          iat: nowSec - 10,
          auth_time: nowSec - 10,
          exp: nowSec + 3600,
        })
      )
    );
    const sig = await webcrypto.subtle.sign(
      'RSASSA-PKCS1-v1_5',
      keyPair.privateKey,
      new TextEncoder().encode(`${header}.${payload}`)
    );
    return `${header}.${payload}.${bytesToBase64Url(new Uint8Array(sig))}`;
  };

  return {
    resolvePublicKey: async (kid: string) =>
      kid === 'test-kid' ? (keyPair.publicKey as unknown as CryptoKey) : null,
    signToken,
  };
}

async function seedUsers(store: MockFirestoreStore, now: number) {
  const admin: UserRecord = {
    id: 'uid_admin',
    uid: 'uid_admin',
    email: 'admin@ima-msn.test',
    fullName: 'Council Admin',
    role: 'ADMIN',
    isActive: true,
    isBanned: false,
    accountStatus: 'ACTIVE',
    passwordHash: '',
    passwordSalt: '',
    createdAt: now,
    updatedAt: now,
  };
  const participant: UserRecord = {
    id: 'uid_part',
    uid: 'uid_part',
    email: 'student@ima-msn.test',
    fullName: 'Test Student',
    role: 'PARTICIPANT',
    participantId: 'IMAMSN-2026-100001',
    isActive: true,
    isBanned: false,
    accountStatus: 'ACTIVE',
    passwordHash: '',
    passwordSalt: '',
    createdAt: now,
    updatedAt: now,
  };
  await store.setDoc(`users/${admin.id}`, admin as unknown as Record<string, unknown>);
  await store.setDoc(`users/${participant.id}`, participant as unknown as Record<string, unknown>);
}

test('POST /api/contact validates input, silently drops honeypot spam, and rate-limits repeats', async () => {
  resetContactRateLimitBuckets();
  const store = new MockFirestoreStore();
  const signer = await createSigner();
  const now = 1_766_500_000_000;
  const handler = createWorkerFetchHandler({
    storeFactory: () => store,
    resolvePublicKey: signer.resolvePublicKey,
    nowFn: () => now,
  });

  // Invalid email rejected
  const badEmailRes = await handler(
    new Request('https://api.example/api/contact', {
      method: 'POST',
      headers: { Origin: ORIGIN, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'Asha Rao',
        email: 'not-an-email',
        category: 'TECHNICAL_ISSUE',
        subject: 'Help',
        message: 'Testing invalid email validation.',
      }),
    }),
    TEST_ENV
  );
  assert.equal(badEmailRes.status, 400);

  // Invalid category rejected
  const badCatRes = await handler(
    new Request('https://api.example/api/contact', {
      method: 'POST',
      headers: { Origin: ORIGIN, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'Asha Rao',
        email: 'asha@example.com',
        category: 'UNKNOWN_CAT',
        subject: 'Help',
        message: 'Testing invalid category validation.',
      }),
    }),
    TEST_ENV
  );
  assert.equal(badCatRes.status, 400);

  // Honeypot silently returns 200 without storing
  const botRes = await handler(
    new Request('https://api.example/api/contact', {
      method: 'POST',
      headers: { Origin: ORIGIN, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'Spam Bot',
        email: 'bot@example.com',
        category: 'GENERAL_INQUIRY',
        subject: 'Buy links',
        message: 'Automated spam payload message.',
        website: 'https://spam.example',
      }),
    }),
    TEST_ENV
  );
  assert.equal(botRes.status, 200);
  const storedAfterBot = await store.queryCollection<ContactMessageRecord>('contact_messages', []);
  assert.equal(storedAfterBot.length, 0);

  // Spoofed client userId is ignored for anonymous submission
  const anonRes = await handler(
    new Request('https://api.example/api/contact', {
      method: 'POST',
      headers: { Origin: ORIGIN, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'Asha Rao',
        email: 'asha@example.com',
        category: 'LOGIN_ACCOUNT',
        subject: 'Cannot sign in',
        message: 'I forgot my password for the quiz portal.',
        userId: 'uid_admin',
      }),
    }),
    TEST_ENV
  );
  assert.equal(anonRes.status, 200);
  const anonBody = (await anonRes.json()) as { id: string; received: boolean };
  assert.equal(anonBody.received, true);

  const saved = await store.getDoc<ContactMessageRecord>(`contact_messages/${anonBody.id}`);
  assert.ok(saved);
  assert.equal(saved.data.status, 'OPEN');
  assert.equal(saved.data.userId, undefined);

  // Rate limit triggers on 6th submission within window
  for (let i = 0; i < 4; i += 1) {
    const r = await handler(
      new Request('https://api.example/api/contact', {
        method: 'POST',
        headers: { Origin: ORIGIN, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: 'Asha Rao',
          email: 'asha@example.com',
          category: 'GENERAL_INQUIRY',
          subject: `Follow up ${i}`,
          message: 'Follow up question regarding registration details.',
        }),
      }),
      TEST_ENV
    );
    assert.equal(r.status, 200);
  }
  const limitedRes = await handler(
    new Request('https://api.example/api/contact', {
      method: 'POST',
      headers: { Origin: ORIGIN, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'Asha Rao',
        email: 'asha@example.com',
        category: 'GENERAL_INQUIRY',
        subject: 'Too many',
        message: 'Should be rejected by the rate limiter.',
      }),
    }),
    TEST_ENV
  );
  assert.equal(limitedRes.status, 429);
});

test('Contact review and delete require ADMIN role and append audit logs', async () => {
  resetContactRateLimitBuckets();
  const store = new MockFirestoreStore();
  const signer = await createSigner();
  const now = 1_766_500_000_000;
  const nowSec = Math.floor(now / 1000);
  await seedUsers(store, now);

  const handler = createWorkerFetchHandler({
    storeFactory: () => store,
    resolvePublicKey: signer.resolvePublicKey,
    nowFn: () => now,
  });

  const adminToken = await signer.signToken('uid_admin', 'admin@ima-msn.test', nowSec);
  const participantToken = await signer.signToken('uid_part', 'student@ima-msn.test', nowSec);

  // Authenticated participant submission binds verified uid
  const submitRes = await handler(
    new Request('https://api.example/api/contact', {
      method: 'POST',
      headers: {
        Origin: ORIGIN,
        'Content-Type': 'application/json',
        Authorization: `Bearer ${participantToken}`,
      },
      body: JSON.stringify({
        name: 'Test Student',
        email: 'student@ima-msn.test',
        category: 'QUIZ_RULES_APPEAL',
        subject: 'Question on rule warning',
        message: 'Please clarify why my fullscreen exit counted as a violation.',
      }),
    }),
    TEST_ENV
  );
  assert.equal(submitRes.status, 200);
  const { id } = (await submitRes.json()) as { id: string };
  const docSnap = await store.getDoc<ContactMessageRecord>(`contact_messages/${id}`);
  assert.equal(docSnap?.data.userId, 'uid_part');

  // Participant cannot list, review, or delete
  const partList = await handler(
    new Request('https://api.example/api/admin/contact?limit=10', {
      method: 'GET',
      headers: {
        Origin: ORIGIN,
        Authorization: `Bearer ${participantToken}`,
      },
    }),
    TEST_ENV
  );
  assert.equal(partList.status, 403);

  const partReview = await handler(
    new Request(`https://api.example/api/admin/contact/${id}/review`, {
      method: 'POST',
      headers: {
        Origin: ORIGIN,
        'Content-Type': 'application/json',
        Authorization: `Bearer ${participantToken}`,
      },
      body: JSON.stringify({ status: 'RESOLVED', adminNotes: 'hack' }),
    }),
    TEST_ENV
  );
  assert.equal(partReview.status, 403);

  const partDelete = await handler(
    new Request(`https://api.example/api/admin/contact/${id}/delete`, {
      method: 'POST',
      headers: {
        Origin: ORIGIN,
        Authorization: `Bearer ${participantToken}`,
      },
    }),
    TEST_ENV
  );
  assert.equal(partDelete.status, 403);

  // Admin can list and filter inquiries
  const adminListRes = await handler(
    new Request('https://api.example/api/admin/contact?status=OPEN&category=QUIZ_RULES_APPEAL&limit=10', {
      method: 'GET',
      headers: {
        Origin: ORIGIN,
        Authorization: `Bearer ${adminToken}`,
      },
    }),
    TEST_ENV
  );
  assert.equal(adminListRes.status, 200);
  const adminListBody = (await adminListRes.json()) as {
    items: ContactMessageRecord[];
    nextCursor: string | null;
    hasMore: boolean;
  };
  assert.equal(adminListBody.items.length, 1);
  assert.equal(adminListBody.items[0].id, id);
  assert.equal(adminListBody.hasMore, false);

  // Admin can review
  const adminReview = await handler(
    new Request(`https://api.example/api/admin/contact/${id}/review`, {
      method: 'POST',
      headers: {
        Origin: ORIGIN,
        'Content-Type': 'application/json',
        Authorization: `Bearer ${adminToken}`,
      },
      body: JSON.stringify({ status: 'RESOLVED', adminNotes: 'Answered via email.' }),
    }),
    TEST_ENV
  );
  assert.equal(adminReview.status, 200);
  const reviewedDoc = await store.getDoc<ContactMessageRecord>(`contact_messages/${id}`);
  assert.equal(reviewedDoc?.data.status, 'RESOLVED');
  assert.equal(reviewedDoc?.data.adminNotes, 'Answered via email.');
  assert.equal(reviewedDoc?.data.reviewedBy, 'uid_admin');

  // Admin can delete
  const adminDelete = await handler(
    new Request(`https://api.example/api/admin/contact/${id}/delete`, {
      method: 'POST',
      headers: {
        Origin: ORIGIN,
        Authorization: `Bearer ${adminToken}`,
      },
    }),
    TEST_ENV
  );
  assert.equal(adminDelete.status, 200);
  const afterDelete = await store.getDoc<ContactMessageRecord>(`contact_messages/${id}`);
  assert.equal(afterDelete, null);

  const audits = await store.queryCollection<AuditLogRecord>('audit_logs', []);
  const actions = audits.map((a) => a.data.action);
  assert.ok(actions.includes('CONTACT_MESSAGE_REVIEWED'));
  assert.ok(actions.includes('CONTACT_MESSAGE_DELETED'));
});
