import assert from 'node:assert/strict';
import { webcrypto } from 'node:crypto';
import test from 'node:test';
import type { AuditLogRecord, UserRecord } from '../../shared/types';
import { bytesToBase64Url } from '../src/auth/firebaseAuth';
import { createWorkerFetchHandler } from '../src/router';
import {
  DECOY_ENDPOINTS,
  RECON_LIMITS,
  SYNTHETIC_CANARY_IDS,
  classifyUserAgent,
  resetReconGuardForTests,
} from '../src/security/reconGuard';
import type { WorkerEnv } from '../src/types';
import { MockFirestoreStore } from './mockStore';

const PROJECT_ID = 'ima-msn-national';
const DATABASE_ID = 'ai-studio-imamsnnationalco-8676cee7-b2d6-4360-a0ce-bbae1ccf5204';

function makeEnv(): WorkerEnv {
  return {
    FIREBASE_PROJECT_ID: PROJECT_ID,
    FIREBASE_DATABASE_ID: DATABASE_ID,
    ALLOWED_ORIGINS: 'https://ima-msn-national.web.app',
  };
}

async function createTestHarness() {
  resetReconGuardForTests();
  const store = new MockFirestoreStore();
  const keyPair = await webcrypto.subtle.generateKey(
    { name: 'RSASSA-PKCS1-v1_5', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' },
    true,
    ['sign', 'verify']
  );
  const nowRef = { ms: 1_766_600_000_000 };
  const handler = createWorkerFetchHandler({
    envOverride: makeEnv(),
    storeFactory: () => store,
    resolvePublicKey: async () => keyPair.publicKey as unknown as CryptoKey,
    nowFn: () => nowRef.ms,
  });

  async function mintToken(uid: string, email: string) {
    const nowSec = Math.floor(nowRef.ms / 1000);
    const enc = (obj: unknown) => bytesToBase64Url(new TextEncoder().encode(JSON.stringify(obj)));
    const body = `${enc({ alg: 'RS256', kid: 'test-kid' })}.${enc({
      iss: `https://securetoken.google.com/${PROJECT_ID}`,
      aud: PROJECT_ID,
      sub: uid,
      email,
      email_verified: true,
      iat: nowSec - 10,
      auth_time: nowSec - 10,
      exp: nowSec + 3600,
    })}`;
    const sig = await webcrypto.subtle.sign('RSASSA-PKCS1-v1_5', keyPair.privateKey, new TextEncoder().encode(body));
    return `${body}.${bytesToBase64Url(new Uint8Array(sig))}`;
  }

  async function seedUser(uid: string, role: UserRecord['role'], email: string) {
    await store.setDoc(`users/${uid}`, {
      id: uid,
      uid,
      email,
      fullName: uid,
      role,
      isActive: true,
      createdAt: nowRef.ms,
      updatedAt: nowRef.ms,
    });
  }

  return { store, handler, mintToken, seedUser, nowRef };
}

function captureWarns(fn: () => Promise<void>): Promise<string[]> {
  const logs: string[] = [];
  const orig = console.warn;
  console.warn = (...args: unknown[]) => {
    logs.push(args.map((a) => String(a)).join(' '));
  };
  return fn()
    .then(() => logs)
    .finally(() => {
      console.warn = orig;
    });
}

test('Decoy API endpoints return generic errors, never touch real data, and log sanitized events', async () => {
  const { store, handler } = await createTestHarness();
  const env = makeEnv();

  const rawIp = '203.0.113.42';
  const bearerCanary = 'Bearer SHOULD_NEVER_APPEAR_IN_LOGS_TOKEN_123';
  const logs = await captureWarns(async () => {
    // Admin decoy returns generic 401 identical to normal auth failure
    const r1 = await handler(
      new Request('https://api.example.com/api/admin/export-all?token=secret_query_val', {
        method: 'GET',
        headers: { 'CF-Connecting-IP': rawIp, Authorization: bearerCanary, 'User-Agent': 'curl/8.5.0' },
      }),
      env
    );
    assert.equal(r1.status, 401);
    const body1 = await r1.json() as { error: string };
    assert.equal(body1.error, 'Authentication required. Provide a valid Bearer ID token.');
    assert.ok(!JSON.stringify(body1).toLowerCase().includes('decoy'));
    assert.ok(!JSON.stringify(body1).toLowerCase().includes('honeypot'));

    // Internal/export decoy returns generic 404 and escalates correlation on 2nd hit
    const r2 = await handler(
      new Request('https://api.example.com/api/question-bank/export', {
        method: 'GET',
        headers: { 'CF-Connecting-IP': rawIp, 'User-Agent': 'curl/8.5.0' },
      }),
      env
    );
    assert.equal(r2.status, 404);
    const body2 = await r2.json() as { error: string };
    assert.equal(body2.error, 'Requested API route was not found.');
  });

  assert.ok(logs.length >= 2);
  const joined = logs.join('\n');
  assert.ok(joined.includes('DECOY_ENDPOINT_HIT'));
  assert.ok(joined.includes('RECON_CORRELATION_ALERT'));
  assert.ok(!joined.includes(rawIp), 'raw IP must never be logged');
  assert.ok(!joined.includes('SHOULD_NEVER_APPEAR_IN_LOGS_TOKEN_123'), 'tokens must never be logged');
  assert.ok(!joined.includes('secret_query_val'), 'query params must never be logged');

  const audits = await store.queryCollection<AuditLogRecord>('audit_logs', []);
  assert.ok(audits.some((a) => a.data.action === 'RECON_DECOY_HIT'));
  assert.ok(DECOY_ENDPOINTS.length >= 15);
});

test('Synthetic canary ID triggers high-severity audit and returns generic 404', async () => {
  const { store, handler, mintToken, seedUser } = await createTestHarness();
  await seedUser('p1', 'PARTICIPANT', 'p1@example.org');
  const token = await mintToken('p1', 'p1@example.org');
  const canaryId = Array.from(SYNTHETIC_CANARY_IDS)[0];

  const logs = await captureWarns(async () => {
    const res = await handler(
      new Request(`https://api.example.com/api/participant/quizzes/${canaryId}/results`, {
        method: 'GET',
        headers: { Authorization: `Bearer ${token}`, 'CF-Connecting-IP': '198.51.100.10' },
      }),
      makeEnv()
    );
    assert.equal(res.status, 404);
    const body = await res.json() as { error: string };
    assert.equal(body.error, 'Requested resource was not found.');
  });

  assert.ok(logs.some((l) => l.includes('CANARY_ACCESS_ATTEMPT')));
  assert.ok(!logs.join('\n').includes('198.51.100.10'));
  const audits = await store.queryCollection<AuditLogRecord>('audit_logs', []);
  assert.ok(audits.some((a) => a.data.action === 'RECON_CANARY_HIT'));
});

test('Endpoint enumeration alerts at threshold and soft-throttles burst scanners while sparing normal users', async () => {
  const { store, handler } = await createTestHarness();
  const env = makeEnv();

  // Normal user hitting 1 typo route produces NO alert and NO audit write
  const normalLogs = await captureWarns(async () => {
    const r = await handler(
      new Request('https://api.example.com/api/typo-route', {
        headers: { 'CF-Connecting-IP': '192.0.2.1' },
      }),
      env
    );
    assert.equal(r.status, 404);
  });
  assert.equal(normalLogs.length, 0);

  // Scanner probing many distinct undocumented endpoints triggers alert then soft 429
  const scannerIp = '192.0.2.99';
  let saw429 = false;
  const scannerLogs = await captureWarns(async () => {
    for (let i = 0; i < RECON_LIMITS.softThrottleThreshold + 2; i += 1) {
      const r = await handler(
        new Request(`https://api.example.com/api/probe-path-${i}`, {
          headers: { 'CF-Connecting-IP': scannerIp, 'User-Agent': 'gobuster/3.6' },
        }),
        env
      );
      if (r.status === 429) {
        saw429 = true;
        assert.equal(r.headers.get('Retry-After'), String(RECON_LIMITS.retryAfterSeconds));
      } else {
        assert.equal(r.status, 404);
      }
    }
  });
  assert.ok(scannerLogs.some((l) => l.includes('ENDPOINT_ENUMERATION_DETECTED')));
  assert.ok(saw429, 'sustained burst probing should be soft-throttled with 429');
  assert.equal(classifyUserAgent('gobuster/3.6'), 'bot');

  const audits = await store.queryCollection<AuditLogRecord>('audit_logs', []);
  // Bounded cooldown: at most 1 enumeration audit log per client per 10-min window
  const enumAudits = audits.filter((a) => a.data.action === 'RECON_ENUMERATION_ALERT');
  assert.equal(enumAudits.length, 1);
});

test('High-cardinality resource scraping alerts without auto-banning the user', async () => {
  const { store, handler, mintToken, seedUser } = await createTestHarness();
  await seedUser('u_scrape', 'PARTICIPANT', 's@example.org');
  const token = await mintToken('u_scrape', 's@example.org');

  const logs = await captureWarns(async () => {
    for (let i = 0; i < RECON_LIMITS.scrapingDistinctResourceThreshold; i += 1) {
      await handler(
        new Request(`https://api.example.com/api/participant/quizzes/quiz_${i}/results`, {
          headers: { Authorization: `Bearer ${token}`, 'CF-Connecting-IP': '198.51.100.77' },
        }),
        makeEnv()
      );
    }
  });

  assert.ok(logs.some((l) => l.includes('SCRAPING_PATTERN_DETECTED')));
  // Verify user was NOT automatically banned
  const userDoc = (await store.getDoc<UserRecord>('users/u_scrape'))?.data;
  assert.equal(userDoc?.isActive, true);
  assert.equal(userDoc?.isBanned, undefined);
});
