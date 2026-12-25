import assert from 'node:assert/strict';
import { webcrypto } from 'node:crypto';
import test from 'node:test';
import {
  PHONE_INDEX_COLLECTION,
  formatMaskedMobile,
  hasStoredMobile,
  isEncryptedMobilePayload,
  normalizeMobileToE164,
} from '../../shared/mobilePii';
import type {
  AuditLogRecord,
  ParticipantProfile,
  QuizEvent,
  RegistrationRecord,
  UserRecord,
} from '../../shared/types';
import { computePolicyContentHash, CURRENT_INTEGRITY_POLICY_VERSION } from '../../shared/integrityPolicy';
import { SUPER_ADMIN_EMAIL, bytesToBase64Url } from '../src/auth/firebaseAuth';
import {
  clearPiiCryptoKeyCache,
  computeMobileLookupHmac,
  decryptMobileNumber,
  encryptMobileNumber,
} from '../src/crypto/mobileCrypto';
import { resetPiiRateLimitBuckets } from '../src/handlers/piiHandlers';
import { createWorkerFetchHandler } from '../src/router';
import type { WorkerEnv } from '../src/types';
import { MockFirestoreStore } from './mockStore';

const PROJECT_ID = 'ima-msn-national';
const DATABASE_ID = 'ai-studio-imamsnnationalco-8676cee7-b2d6-4360-a0ce-bbae1ccf5204';

function genRandomKeyBase64(bytesLen = 32): string {
  const bytes = new Uint8Array(bytesLen);
  webcrypto.getRandomValues(bytes);
  return Buffer.from(bytes).toString('base64');
}

function makeEnv(overrides?: Partial<WorkerEnv>): WorkerEnv {
  return {
    FIREBASE_PROJECT_ID: PROJECT_ID,
    FIREBASE_DATABASE_ID: DATABASE_ID,
    ALLOWED_ORIGINS: 'https://ima-msn-national.web.app',
    PHONE_ENCRYPTION_KEY_V1: genRandomKeyBase64(32),
    PHONE_LOOKUP_HMAC_KEY_V1: genRandomKeyBase64(32),
    PHONE_ENCRYPTION_ACTIVE_VERSION: '1',
    PHONE_LOOKUP_ACTIVE_VERSION: '1',
    ...overrides,
  };
}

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

async function seedUser(
  store: MockFirestoreStore,
  id: string,
  role: UserRecord['role'],
  email: string,
  extra?: Partial<UserRecord>
) {
  await store.setDoc(`users/${id}`, {
    id,
    uid: id,
    email,
    fullName: `Test ${role} ${id}`,
    role,
    passwordHash: '',
    passwordSalt: '',
    isActive: true,
    isBanned: false,
    isSuperAdmin: false,
    createdAt: 1000,
    updatedAt: 1000,
    ...extra,
  });
}

async function seedParticipant(
  store: MockFirestoreStore,
  id: string,
  state: string,
  extra?: Partial<ParticipantProfile>
) {
  await store.setDoc(`participants/${id}`, {
    id,
    uid: id,
    participantId: `IMAMSN-2026-${id.toUpperCase()}`,
    fullName: `Participant ${id}`,
    email: `${id}@example.org`,
    college: 'AIIMS Delhi',
    batchYear: '2023',
    state,
    phoneVerified: false,
    createdAt: 1000,
    updatedAt: 1000,
    ...extra,
  });
}

async function setupHarness(envOverrides?: Partial<WorkerEnv>) {
  clearPiiCryptoKeyCache();
  resetPiiRateLimitBuckets();
  const env = makeEnv(envOverrides);
  const store = new MockFirestoreStore();
  const rsa = await createRsaPair();
  const now = 1_760_000_000_000;
  const nowSec = Math.floor(now / 1000);

  const handler = createWorkerFetchHandler({
    envOverride: env,
    storeFactory: () => store,
    resolvePublicKey: async () => rsa.publicKey,
    nowFn: () => now,
  });

  async function callApi(
    method: 'GET' | 'POST',
    path: string,
    body: Record<string, unknown> | undefined,
    actor?: { uid: string; email: string }
  ) {
    const headers: Record<string, string> = {
      Origin: 'https://ima-msn-national.web.app',
    };
    if (actor) {
      headers.Authorization = `Bearer ${await mintToken(rsa.privateKey, actor.uid, actor.email, nowSec)}`;
    }
    if (method === 'POST') {
      headers['Content-Type'] = 'application/json';
    }
    const req = new Request(`https://ima-msn-quiz-api.example.workers.dev${path}`, {
      method,
      headers,
      ...(method === 'POST' ? { body: JSON.stringify(body ?? {}) } : {}),
    });
    const res = await handler(req, env);
    const json = (await res.json()) as Record<string, unknown>;
    return { status: res.status, json };
  }

  return { env, store, rsa, now, nowSec, callApi };
}

test('normalizeMobileToE164 normalizes valid Indian & international numbers and rejects invalid/placeholder inputs', () => {
  assert.equal(normalizeMobileToE164('9876543210'), '+919876543210');
  assert.equal(normalizeMobileToE164('09876543210'), '+919876543210');
  assert.equal(normalizeMobileToE164('919876543210'), '+919876543210');
  assert.equal(normalizeMobileToE164('+91 98765-43210'), '+919876543210');
  assert.equal(normalizeMobileToE164('+1 (415) 555-2671'), '+14155552671');

  for (const invalid of ['', '0000000000', '12345', '5555555555', '98765abcde', '+0123456789', '9876543210999999']) {
    assert.throws(() => normalizeMobileToE164(invalid));
  }
});

test('AES-256-GCM encryption uses fresh random IVs, detects tampering/wrong key/invalid IV, and enforces key versioning', async () => {
  clearPiiCryptoKeyCache();
  const keyV1 = genRandomKeyBase64(32);
  const keyV2 = genRandomKeyBase64(32);
  const hmacV1 = genRandomKeyBase64(32);
  const envV1 = makeEnv({
    PHONE_ENCRYPTION_KEY_V1: keyV1,
    PHONE_LOOKUP_HMAC_KEY_V1: hmacV1,
    PHONE_ENCRYPTION_ACTIVE_VERSION: '1',
  });

  const encA = await encryptMobileNumber('9876543210', envV1);
  const encB = await encryptMobileNumber('9876543210', envV1);
  assert.equal(encA.e164, '+919876543210');
  assert.notEqual(encA.encrypted.iv, encB.encrypted.iv);
  assert.notEqual(encA.encrypted.ciphertext, encB.encrypted.ciphertext);
  assert.equal(await decryptMobileNumber(encA.encrypted, envV1), '+919876543210');
  assert.equal(await decryptMobileNumber(encB.encrypted, envV1), '+919876543210');

  // Tamper ciphertext
  const ctBytes = Buffer.from(encA.encrypted.ciphertext, 'base64');
  ctBytes[0] ^= 0xff;
  await assert.rejects(
    () => decryptMobileNumber({ ...encA.encrypted, ciphertext: ctBytes.toString('base64') }, envV1),
    (err: unknown) => (err as { code?: string }).code === 'PII_DECRYPT_FAILED'
  );

  // Invalid IV length
  await assert.rejects(
    () => decryptMobileNumber({ ...encA.encrypted, iv: Buffer.alloc(16, 1).toString('base64') }, envV1),
    (err: unknown) => (err as { code?: string }).code === 'PII_INVALID_IV'
  );

  // Wrong key fails authentication
  const wrongEnv = makeEnv({ PHONE_ENCRYPTION_KEY_V1: genRandomKeyBase64(32), PHONE_LOOKUP_HMAC_KEY_V1: hmacV1 });
  await assert.rejects(() => decryptMobileNumber(encA.encrypted, wrongEnv));

  // Key rotation: decrypt V1 while V2 is active; new encryptions use V2
  const envV2 = makeEnv({
    PHONE_ENCRYPTION_KEY_V1: keyV1,
    PHONE_ENCRYPTION_KEY_V2: keyV2,
    PHONE_LOOKUP_HMAC_KEY_V1: hmacV1,
    PHONE_ENCRYPTION_ACTIVE_VERSION: '2',
  });
  assert.equal(await decryptMobileNumber(encA.encrypted, envV2), '+919876543210');
  const encV2 = await encryptMobileNumber('9876543210', envV2);
  assert.equal(encV2.encrypted.keyVersion, 2);
  assert.equal(await decryptMobileNumber(encV2.encrypted, envV2), '+919876543210');

  // Key reuse between AES and HMAC is rejected
  const reusedKey = genRandomKeyBase64(32);
  const reusedEnv = makeEnv({
    PHONE_ENCRYPTION_KEY_V1: reusedKey,
    PHONE_LOOKUP_HMAC_KEY_V1: reusedKey,
  });
  await assert.rejects(
    () => encryptMobileNumber('9876543210', reusedEnv),
    (err: unknown) => (err as { code?: string }).code === 'PII_KEY_REUSE_FORBIDDEN'
  );

  // Missing key fails closed
  const missingEnv = makeEnv({ PHONE_ENCRYPTION_KEY_V1: '' });
  await assert.rejects(
    () => encryptMobileNumber('9876543210', missingEnv),
    (err: unknown) => (err as { code?: string }).code === 'PII_KEY_MISSING'
  );

  // HMAC is deterministic across formatting variants and distinct for different numbers
  const h1 = await computeMobileLookupHmac('9876543210', envV1);
  const h2 = await computeMobileLookupHmac('+91 98765-43210', envV1);
  const h3 = await computeMobileLookupHmac('9876543211', envV1);
  assert.equal(h1.digest, h2.digest);
  assert.notEqual(h1.digest, h3.digest);
});

test('Encrypt/update enforces uniqueness (409 generic), cleans up old phone_index, removes legacy plaintext, and logs safe audits', async () => {
  const { env, store, callApi } = await setupHarness();
  await seedUser(store, 'p1', 'PARTICIPANT', 'p1@example.org', { mobile: '9123456780' });
  await seedParticipant(store, 'p1', 'Delhi', { mobileNumber: '9123456780' });
  await seedUser(store, 'p2', 'PARTICIPANT', 'p2@example.org');
  await seedParticipant(store, 'p2', 'Maharashtra');

  // Encrypt p1 mobile
  const r1 = await callApi('POST', '/api/pii/mobile/encrypt', { mobileNumber: '9876543210' }, { uid: 'p1', email: 'p1@example.org' });
  assert.equal(r1.status, 200);
  assert.equal(r1.json.mobileLast4, '3210');
  assert.equal(r1.json.maskedMobile, '••••••3210');

  const p1Doc = (await store.getDoc<ParticipantProfile>('participants/p1'))?.data;
  const u1Doc = (await store.getDoc<UserRecord>('users/p1'))?.data;
  assert.ok(isEncryptedMobilePayload(p1Doc?.mobileEncrypted));
  assert.equal(p1Doc?.mobileNumber, undefined);
  assert.equal(u1Doc?.mobile, undefined);
  assert.equal(hasStoredMobile(p1Doc), true);
  assert.equal(formatMaskedMobile(p1Doc), '••••••3210');

  const oldDigest = p1Doc!.mobileLookupHmac!;
  const idxDoc = await store.getDoc(`${PHONE_INDEX_COLLECTION}/${oldDigest}`);
  assert.equal(idxDoc?.data.userId, 'p1');

  // Duplicate attempt by p2 returns generic 409 without leaking p1 identity
  const dup = await callApi('POST', '/api/pii/mobile/encrypt', { mobileNumber: '+91 98765 43210' }, { uid: 'p2', email: 'p2@example.org' });
  assert.equal(dup.status, 409);
  assert.equal(dup.json.code, 'MOBILE_ALREADY_IN_USE');
  assert.ok(!JSON.stringify(dup.json).includes('p1'));

  // Updating p1 number deletes old phone_index entry & frees old number
  const upd = await callApi('POST', '/api/pii/mobile/update', { mobileNumber: '9876543299' }, { uid: 'p1', email: 'p1@example.org' });
  assert.equal(upd.status, 200);
  assert.equal(await store.getDoc(`${PHONE_INDEX_COLLECTION}/${oldDigest}`), null);

  // p2 can now claim the released number
  const claim = await callApi('POST', '/api/pii/mobile/encrypt', { mobileNumber: '9876543210' }, { uid: 'p2', email: 'p2@example.org' });
  assert.equal(claim.status, 200);

  // Audit logs contain NO plaintext, NO ciphertext, NO digest, NO key
  const audits = await store.queryCollection<AuditLogRecord>('audit_logs', []);
  assert.ok(audits.length >= 3);
  const serializedAudits = JSON.stringify(audits);
  assert.ok(!serializedAudits.includes('9876543210'));
  assert.ok(!serializedAudits.includes('9876543299'));
  assert.ok(!serializedAudits.includes(oldDigest));
  assert.ok(!serializedAudits.includes(p1Doc!.mobileEncrypted!.ciphertext));
  assert.ok(!serializedAudits.includes(env.PHONE_ENCRYPTION_KEY_V1!));
});

test('RBAC & state scope: PARTICIPANT self-only, QUIZ_MASTER denied, state-scoped ADMIN isolated, SUPER ADMIN migration', async () => {
  const { store, callApi } = await setupHarness();
  await seedUser(store, 'p1', 'PARTICIPANT', 'p1@example.org');
  await seedParticipant(store, 'p1', 'Delhi');
  await seedUser(store, 'p2', 'PARTICIPANT', 'p2@example.org');
  await seedParticipant(store, 'p2', 'Maharashtra');
  await seedUser(store, 'qm1', 'QUIZ_MASTER', 'qm1@example.org');
  await seedUser(store, 'adm_dl', 'ADMIN', 'dl@example.org', { adminStateScope: 'Delhi' });
  await seedUser(store, 'adm_spoof', 'ADMIN', 'spoof@example.org', { isSuperAdmin: true });
  await seedUser(store, 'super', 'ADMIN', SUPER_ADMIN_EMAIL, { isSuperAdmin: true });

  await callApi('POST', '/api/pii/mobile/encrypt', { mobileNumber: '9876500001' }, { uid: 'p1', email: 'p1@example.org' });
  await callApi('POST', '/api/pii/mobile/encrypt', { mobileNumber: '9876500002' }, { uid: 'p2', email: 'p2@example.org' });

  // Participant self reveal OK; cross-user reveal 403
  const selfRev = await callApi('POST', '/api/pii/mobile/reveal', { targetType: 'participant', targetId: 'p1' }, { uid: 'p1', email: 'p1@example.org' });
  assert.equal(selfRev.status, 200);
  assert.equal(selfRev.json.mobileNumber, '+919876500001');

  const crossRev = await callApi('POST', '/api/pii/mobile/reveal', { targetType: 'participant', targetId: 'p2' }, { uid: 'p1', email: 'p1@example.org' });
  assert.equal(crossRev.status, 403);

  // Quiz Master denied on reveal, masked other, lookup, and batch decrypt
  assert.equal((await callApi('POST', '/api/pii/mobile/reveal', { targetType: 'participant', targetId: 'p1' }, { uid: 'qm1', email: 'qm1@example.org' })).status, 403);
  assert.equal((await callApi('GET', '/api/pii/mobile/p1/masked', undefined, { uid: 'qm1', email: 'qm1@example.org' })).status, 403);
  assert.equal((await callApi('POST', '/api/pii/mobile/lookup', { mobileNumber: '9876500001' }, { uid: 'qm1', email: 'qm1@example.org' })).status, 403);
  assert.equal((await callApi('POST', '/api/pii/mobile/batch-decrypt', { scope: 'users', ids: ['p1'] }, { uid: 'qm1', email: 'qm1@example.org' })).status, 403);

  // State-scoped ADMIN can reveal/lookup Delhi (p1) but NOT Maharashtra (p2)
  assert.equal((await callApi('POST', '/api/pii/mobile/reveal', { targetType: 'participant', targetId: 'p1' }, { uid: 'adm_dl', email: 'dl@example.org' })).status, 200);
  assert.equal((await callApi('POST', '/api/pii/mobile/reveal', { targetType: 'participant', targetId: 'p2' }, { uid: 'adm_dl', email: 'dl@example.org' })).status, 403);

  const dlLookupHit = await callApi('POST', '/api/pii/mobile/lookup', { mobileNumber: '9876500001' }, { uid: 'adm_dl', email: 'dl@example.org' });
  assert.equal(dlLookupHit.status, 200);
  assert.equal(dlLookupHit.json.matchCount, 1);

  const dlLookupMiss = await callApi('POST', '/api/pii/mobile/lookup', { mobileNumber: '9876500002' }, { uid: 'adm_dl', email: 'dl@example.org' });
  assert.equal(dlLookupMiss.status, 200);
  assert.equal(dlLookupMiss.json.matchCount, 0);

  // Batch decrypt enforces per-record state scope
  const batchRes = await callApi('POST', '/api/pii/mobile/batch-decrypt', { scope: 'users', ids: ['p1', 'p2'] }, { uid: 'adm_dl', email: 'dl@example.org' });
  assert.equal(batchRes.status, 200);
  assert.equal(batchRes.json.exportedCount, 1);
  assert.equal(batchRes.json.deniedCount, 1);

  // Batch decrypt caps at 100 IDs
  const tooManyIds = Array.from({ length: 101 }, (_, i) => `id_${i}`);
  const capRes = await callApi('POST', '/api/pii/mobile/batch-decrypt', { scope: 'users', ids: tooManyIds }, { uid: 'super', email: SUPER_ADMIN_EMAIL });
  assert.equal(capRes.status, 400);

  // Invalid targetType rejected (no arbitrary collection read)
  const badTarget = await callApi('POST', '/api/pii/mobile/reveal', { targetType: 'users', targetId: 'p1' }, { uid: 'super', email: SUPER_ADMIN_EMAIL });
  assert.equal(badTarget.status, 400);

  // Non-super admin and spoofed Firestore isSuperAdmin flag cannot run migration
  assert.equal((await callApi('POST', '/api/pii/mobile/migrate', { mode: 'inventory', collection: 'participants' }, { uid: 'adm_dl', email: 'dl@example.org' })).status, 403);
  assert.equal((await callApi('POST', '/api/pii/mobile/migrate', { mode: 'inventory', collection: 'participants' }, { uid: 'adm_spoof', email: 'spoof@example.org' })).status, 403);
});

test('Migration engine supports inventory, dry-run, execute, idempotency, conflict detection, verify, and safe cleanup', async () => {
  const { store, callApi } = await setupHarness();
  await seedUser(store, 'super', 'ADMIN', SUPER_ADMIN_EMAIL, { isSuperAdmin: true });
  await seedParticipant(store, 'a_ok', 'Delhi', { mobileNumber: '9876511111' });
  await seedParticipant(store, 'b_dup', 'Kerala', { mobileNumber: '9876511111' });
  await seedParticipant(store, 'c_bad', 'Assam', { mobileNumber: '0000000000' });

  const superActor = { uid: 'super', email: SUPER_ADMIN_EMAIL };

  // Cleanup before execute must refuse to delete unverified plaintext
  const prematureCleanup = await callApi('POST', '/api/pii/mobile/migrate', { mode: 'cleanup', collection: 'participants' }, superActor);
  assert.equal(prematureCleanup.status, 200);
  assert.equal((prematureCleanup.json.stats as { cleaned: number; errors: number }).cleaned, 0);
  assert.equal((prematureCleanup.json.stats as { cleaned: number; errors: number }).errors, 3);

  // Inventory counts accurately
  const inv = await callApi('POST', '/api/pii/mobile/migrate', { mode: 'inventory', collection: 'participants' }, superActor);
  assert.equal(inv.status, 200);
  assert.equal((inv.json.stats as { hasPlaintext: number }).hasPlaintext, 3);

  // Execute with pagination (batchSize = 1)
  let cursor: string | null = null;
  let totalMigrated = 0;
  let totalConflicts = 0;
  do {
    const step = await callApi(
      'POST',
      '/api/pii/mobile/migrate',
      { mode: 'execute', collection: 'participants', cursor, batchSize: 1 },
      superActor
    );
    assert.equal(step.status, 200);
    const s = step.json.stats as { migrated: number; conflicts: number };
    totalMigrated += s.migrated;
    totalConflicts += s.conflicts;
    cursor = (step.json.nextCursor as string | null) ?? null;
  } while (cursor);

  assert.equal(totalMigrated, 1); // a_ok
  assert.equal(totalConflicts, 1); // b_dup

  // Re-running execute is idempotent
  const rerun = await callApi('POST', '/api/pii/mobile/migrate', { mode: 'execute', collection: 'participants' }, superActor);
  assert.equal((rerun.json.stats as { migrated: number; alreadyClean: number }).migrated, 0);
  assert.equal((rerun.json.stats as { alreadyClean: number }).alreadyClean, 1);

  // Verify passes for a_ok
  const verify = await callApi('POST', '/api/pii/mobile/migrate', { mode: 'verify', collection: 'participants' }, superActor);
  assert.equal((verify.json.stats as { verified: number }).verified, 1);

  // Cleanup removes plaintext from verified a_ok ONLY
  const cleanup = await callApi('POST', '/api/pii/mobile/migrate', { mode: 'cleanup', collection: 'participants' }, superActor);
  assert.equal((cleanup.json.stats as { cleaned: number; errors: number }).cleaned, 1);
  assert.equal((cleanup.json.stats as { errors: number }).errors, 2);
  assert.equal((await store.getDoc<ParticipantProfile>('participants/a_ok'))?.data.mobileNumber, undefined);
  assert.equal((await store.getDoc<ParticipantProfile>('participants/b_dup'))?.data.mobileNumber, '9876511111');
});

test('handleRegisterForQuiz copies encrypted mobile fields and NEVER copies plaintext mobileNumber', async () => {
  const { store, callApi } = await setupHarness();
  await seedUser(store, 'p1', 'PARTICIPANT', 'p1@example.org');
  await seedParticipant(store, 'p1', 'Gujarat');
  await callApi('POST', '/api/pii/mobile/encrypt', { mobileNumber: '9898989898' }, { uid: 'p1', email: 'p1@example.org' });

  const terms = 'Fair play rules.';
  const policyContentHash = await computePolicyContentHash(terms);
  const quiz: Partial<QuizEvent> = {
    id: 'q1',
    title: 'National Finals',
    status: 'PUBLISHED',
    registrationOpen: true,
    participantCapacity: 100,
    registeredCount: 0,
    termsAndConditions: terms,
    assignedQuizMasterIds: [],
    resultApprovalStatus: 'NOT_PREPARED',
  };
  await store.setDoc('quizzes/q1', quiz as Record<string, unknown>);

  const regRes = await callApi(
    'POST',
    '/api/participant/quizzes/q1/register',
    {
      consent: {
        accepted: true,
        policyVersion: CURRENT_INTEGRITY_POLICY_VERSION,
        policyContentHash,
      },
    },
    { uid: 'p1', email: 'p1@example.org' }
  );
  assert.equal(regRes.status, 200);
  const regDoc = (await store.getDoc<RegistrationRecord>('registrations/q1_p1'))?.data;
  assert.equal(regDoc?.mobileNumber, undefined);
  assert.ok(isEncryptedMobilePayload(regDoc?.mobileEncrypted));
  assert.equal(regDoc?.mobileLast4, '9898');
});

test('Rate limiting blocks excessive reveal attempts per actor', async () => {
  const { store, callApi } = await setupHarness();
  await seedUser(store, 'p1', 'PARTICIPANT', 'p1@example.org');
  await seedParticipant(store, 'p1', 'Delhi');
  await callApi('POST', '/api/pii/mobile/encrypt', { mobileNumber: '9876543210' }, { uid: 'p1', email: 'p1@example.org' });

  let got429 = false;
  for (let i = 0; i < 35; i += 1) {
    const r = await callApi('POST', '/api/pii/mobile/reveal', { targetType: 'participant', targetId: 'p1' }, { uid: 'p1', email: 'p1@example.org' });
    if (r.status === 429) {
      got429 = true;
      break;
    }
  }
  assert.equal(got429, true);
});
