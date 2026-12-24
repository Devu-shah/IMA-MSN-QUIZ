import assert from 'node:assert/strict';
import test from 'node:test';
import {
  decodeFirestoreFields,
  decodeFirestoreValue,
  encodeFirestoreFields,
  encodeFirestoreValue,
  escapeFirestoreFieldSegment,
  flattenFieldPaths,
} from '../src/firestore/codec';
import {
  assertTrustedGoogleApiUrl,
  assertWorkerFirebaseTargetConfig,
  buildFirestoreEndpoints,
  classifyFirestoreRestError,
  createFirestoreRestStore,
  getGoogleAccessToken,
  resetFirestoreRestClientCachesForTests,
} from '../src/firestore/restClient';
import { sanitizeIntegrityMetadata } from '../src/handlers/integrityHandlers';
import { parseAllowedOrigins } from '../src/middleware/cors';
import type { WorkerEnv } from '../src/types';
import { stripUndefined } from '../src/utils/helpers';
import { MockFirestoreStore } from './mockStore';
import { webcrypto } from 'node:crypto';

const FIRESTORE_ORIGIN = 'https://firestore.googleapis.com';

const TEST_ENV: WorkerEnv = {
  FIREBASE_PROJECT_ID: 'ima-msn-national',
  FIREBASE_DATABASE_ID: 'ai-studio-imamsnnationalco-8676cee7-b2d6-4360-a0ce-bbae1ccf5204',
  FIREBASE_SERVICE_ACCOUNT_EMAIL: 'worker-test@ima-msn-national.iam.gserviceaccount.com',
  FIREBASE_PRIVATE_KEY: '',
  ALLOWED_ORIGINS: 'https://ima-msn-national.web.app',
};

test('URL validation accepts trusted Firestore endpoints and rejects bypass attempts', () => {
  const valid = buildFirestoreEndpoints(
    'ima-msn-national',
    'ai-studio-imamsnnationalco-8676cee7-b2d6-4360-a0ce-bbae1ccf5204'
  );
  assert.equal(new URL(valid.baseUrl).origin, FIRESTORE_ORIGIN);
  assert.equal(
    buildFirestoreEndpoints('ima-msn-national', '(default)').baseUrl,
    `${FIRESTORE_ORIGIN}/v1/projects/ima-msn-national/databases/(default)/documents`
  );

  const validUrl = assertTrustedGoogleApiUrl(
    `${valid.baseUrl}/users/abc_123`,
    FIRESTORE_ORIGIN,
    `/v1/${valid.docRootName}`
  );
  assert.equal(validUrl.origin, FIRESTORE_ORIGIN);

  const rejectedUrls = [
    '',
    'not-a-url',
    // Unexpected protocol
    `${valid.baseUrl.replace('https:', 'http:')}/users/abc`,
    'javascript:alert(1)',
    'file:///etc/passwd',
    // Lookalike domains and subdomain/suffix confusion
    'https://firestore.googleapis.com.evil.example/v1/projects/ima-msn-national/databases/(default)/documents',
    'https://evil-firestore.googleapis.com/v1/projects/ima-msn-national/databases/(default)/documents',
    'https://firestore.googleapis.com@evil.example/v1/projects/ima-msn-national/databases/(default)/documents',
    // Embedded credentials
    'https://user:pass@firestore.googleapis.com/v1/projects/ima-msn-national/databases/(default)/documents',
    // Unexpected port
    'https://firestore.googleapis.com:8443/v1/projects/ima-msn-national/databases/(default)/documents',
    // Path traversal, backslashes, encoded and double-encoded traversal
    `${valid.baseUrl}/../../other/doc`,
    `${valid.baseUrl}/%2e%2e/other/doc`,
    `${valid.baseUrl}/%252e%252e/other/doc`,
    `${valid.baseUrl}/users%2fadmin`,
    `${valid.baseUrl}/users%5cadmin`,
    `${valid.baseUrl}/users\\admin`,
    // Double slash / wrong prefix
    `${FIRESTORE_ORIGIN}/v1//projects/ima-msn-national/databases/(default)/documents`,
    `${FIRESTORE_ORIGIN}/v1/projects/other-project/databases/(default)/documents`,
  ];

  for (const bad of rejectedUrls) {
    assert.throws(
      () => assertTrustedGoogleApiUrl(bad, FIRESTORE_ORIGIN, `/v1/${valid.docRootName}`),
      `Expected rejection for URL: ${bad}`
    );
  }

  // Target config rejects query/fragment/traversal characters
  for (const badProject of ['ima?x=1', 'ima#frag', 'ima/../other', 'ima%2fother', 'ima/sub']) {
    assert.throws(() =>
      assertWorkerFirebaseTargetConfig({ ...TEST_ENV, FIREBASE_PROJECT_ID: badProject })
    );
  }
  for (const badDb of ['db?x=1', 'db#frag', 'db/../other', 'db%2fother', 'db/sub']) {
    assert.throws(() =>
      assertWorkerFirebaseTargetConfig({ ...TEST_ENV, FIREBASE_DATABASE_ID: badDb })
    );
  }
});

test('classifyFirestoreRestError requires structured service info or explicit disabled phrasing', () => {
  const origErr = console.error;
  console.error = () => {};
  try {
    // Spoofed/incidental mention of domain name alone must NOT trigger API_DISABLED
    const incidental = classifyFirestoreRestError(
      403,
      JSON.stringify({
        error: {
          status: 'PERMISSION_DENIED',
          message: 'Caller denied access to firestore.googleapis.com resource due to IAM policy.',
        },
      }),
      'getDoc'
    );
    assert.equal(incidental.code, 'FIRESTORE_IAM_PERMISSION_DENIED');

    // Structured SERVICE_DISABLED metadata for Firestore MUST trigger API_DISABLED
    const structured = classifyFirestoreRestError(
      403,
      JSON.stringify({
        error: {
          status: 'PERMISSION_DENIED',
          message: 'Access blocked.',
          details: [
            {
              reason: 'SERVICE_DISABLED',
              metadata: { service: 'firestore.googleapis.com' },
            },
          ],
        },
      }),
      'getDoc'
    );
    assert.equal(structured.code, 'FIRESTORE_API_DISABLED');
  } finally {
    console.error = origErr;
  }
});

test('Firestore REST client blocks document path traversal, invalid collection IDs, and redirects', async () => {
  resetFirestoreRestClientCachesForTests();
  const keys = await webcrypto.subtle.generateKey(
    {
      name: 'RSASSA-PKCS1-v1_5',
      modulusLength: 2048,
      publicExponent: new Uint8Array([1, 0, 1]),
      hash: 'SHA-256',
    },
    true,
    ['sign', 'verify']
  );
  const pkcs8 = Buffer.from(await webcrypto.subtle.exportKey('pkcs8', keys.privateKey)).toString('base64');
  const pem = `-----BEGIN PRIVATE KEY-----\n${pkcs8}\n-----END PRIVATE KEY-----`;
  const env: WorkerEnv = { ...TEST_ENV, FIREBASE_PRIVATE_KEY: pem };

  const redirectFetch: typeof fetch = async (input, init) => {
    assert.equal(init?.redirect, 'manual');
    const url = typeof input === 'string' ? input : input.url;
    if (new URL(url).origin === 'https://oauth2.googleapis.com') {
      assert.equal(typeof init?.body, 'string');
      return new Response(JSON.stringify({ access_token: 'ya29.test', expires_in: 3600 }), {
        status: 200,
      });
    }
    return new Response(null, { status: 302, headers: { Location: 'https://evil.example/steal' } });
  };

  const store = createFirestoreRestStore(env, redirectFetch);
  await assert.rejects(() => store.getDoc('users/../secrets/doc'));
  await assert.rejects(() => store.getDoc('users/a?query=1'));
  await assert.rejects(() => store.getDoc('users/a#frag'));
  await assert.rejects(() => store.getDoc('users'));
  await assert.rejects(() => store.queryCollection('../users', []));
  await assert.rejects(() => store.queryCollection('users/sub', []));

  const origErr = console.error;
  console.error = () => {};
  try {
    await assert.rejects(
      () => store.getDoc('users/valid_user'),
      (err: unknown) => (err as { code?: string }).code === 'FIRESTORE_REDIRECT_BLOCKED'
    );
  } finally {
    console.error = origErr;
    resetFirestoreRestClientCachesForTests();
  }
});

test('Firestore codec escapes backslashes before backticks and preserves all types safely', () => {
  // Identifier escaping regression tests (Alert #18)
  assert.equal(escapeFirestoreFieldSegment('simple_field1'), 'simple_field1');
  assert.equal(escapeFirestoreFieldSegment('with space'), '`with space`');
  assert.equal(escapeFirestoreFieldSegment('a`b'), '`a\\`b`');
  assert.equal(escapeFirestoreFieldSegment('a\\b'), '`a\\\\b`');
  // Critical bypass case: trailing backslash + backtick must escape BOTH
  assert.equal(escapeFirestoreFieldSegment('a\\`'), '`a\\\\\\``');
  assert.equal(escapeFirestoreFieldSegment('a\\\\`b'), '`a\\\\\\\\\\`b`');
  assert.equal(escapeFirestoreFieldSegment('emoji_🩺'), '`emoji_🩺`');
  assert.equal(escapeFirestoreFieldSegment('quote"and\'here'), '`quote"and\'here`');

  // Control characters, empty, and prototype-polluting keys are rejected
  assert.throws(() => escapeFirestoreFieldSegment(''));
  assert.throws(() => escapeFirestoreFieldSegment('bad\nkey'));
  assert.throws(() => escapeFirestoreFieldSegment('bad\0key'));
  assert.throws(() => escapeFirestoreFieldSegment('bad\rkey'));
  assert.throws(() => escapeFirestoreFieldSegment('__proto__'));
  assert.throws(() => escapeFirestoreFieldSegment('constructor'));
  assert.throws(() => escapeFirestoreFieldSegment('prototype'));

  const paths = flattenFieldPaths({
    plain: 1,
    'weird\\`name': 'x',
    'nested.key': 'y',
    omitted: undefined,
  });
  assert.deepEqual(paths, ['plain', '`weird\\\\\\`name`', '`nested.key`']);

  // Round-trip value preservation across all Firestore types
  const sampleDate = new Date('2026-12-23T12:34:56.000Z');
  const complexDoc: Record<string, unknown> = {
    str: 'Line 1\n"quoted" \\ `backtick` \u00e9 🩺',
    intVal: 42,
    floatVal: 3.14159,
    boolVal: true,
    nullVal: null,
    dateVal: sampleDate,
    arrVal: [1, 'two', { nested: 'value' }, null],
    mapVal: { a: 1, b: [true, false] },
  };
  const encoded = encodeFirestoreFields(complexDoc);
  assert.deepEqual(encoded.dateVal, { timestampValue: '2026-12-23T12:34:56.000Z' });
  const decoded = decodeFirestoreFields<Record<string, unknown>>(encoded);
  assert.equal(decoded.str, complexDoc.str);
  assert.equal(decoded.intVal, 42);
  assert.equal(decoded.floatVal, 3.14159);
  assert.equal(decoded.boolVal, true);
  assert.equal(decoded.nullVal, null);
  assert.equal(decoded.dateVal, sampleDate.getTime());
  assert.deepEqual(decoded.arrVal, complexDoc.arrVal);
  assert.deepEqual(decoded.mapVal, complexDoc.mapVal);

  // Prototype-polluting keys parsed from untrusted JSON never pollute Object.prototype
  const malicious = JSON.parse(
    '{"safe":"ok","__proto__":{"polluted":true},"constructor":{"prototype":{"polluted2":true}}}'
  ) as Record<string, unknown>;
  const encMal = encodeFirestoreFields(malicious);
  assert.equal(Object.hasOwn(encMal, '__proto__'), false);
  assert.equal(Object.hasOwn(encMal, 'constructor'), false);
  assert.equal(({} as Record<string, unknown>).polluted, undefined);
  assert.equal(({} as Record<string, unknown>).polluted2, undefined);

  const decMal = decodeFirestoreValue({
    mapValue: {
      fields: JSON.parse(
        '{"ok":{"stringValue":"yes"},"__proto__":{"mapValue":{"fields":{"bad":{"booleanValue":true}}}},"prototype":{"stringValue":"no"}}'
      ),
    },
  }) as Record<string, unknown>;
  assert.equal(decMal.ok, 'yes');
  assert.equal(Object.hasOwn(decMal, '__proto__'), false);
  assert.equal(Object.hasOwn(decMal, 'prototype'), false);
  assert.equal(({} as Record<string, unknown>).bad, undefined);
  assert.deepEqual(encodeFirestoreValue(Number.NaN), { nullValue: null });
});

test('MockFirestoreStore blocks prototype pollution across nested patches, sets, and unrelated objects', async () => {
  const store = new MockFirestoreStore();
  store.seedDoc('users/u1', { profile: { name: 'Alice' } });
  const unrelated: Record<string, unknown> = { untouched: true };

  // Dotted prototype pollution attempts must throw
  await assert.rejects(() => store.patchDoc('users/u1', { '__proto__.polluted': 'yes' }));
  await assert.rejects(() => store.patchDoc('users/u1', { 'constructor.prototype.polluted': 'yes' }));
  await assert.rejects(() => store.patchDoc('users/u1', { 'prototype.polluted': 'yes' }));
  await assert.rejects(() => store.patchDoc('users/u1', { 'profile.__proto__.polluted': 'yes' }));

  // JSON-parsed __proto__ keys are stripped without affecting Object.prototype or store
  const maliciousPayload = JSON.parse(
    '{"safe":"value","__proto__":{"injected":true},"nested":{"constructor":{"prototype":{"injected2":true}},"ok":1}}'
  ) as Record<string, unknown>;
  await store.setDoc('users/u2', maliciousPayload);
  const fetched = await store.getDoc<Record<string, unknown>>('users/u2');
  assert.equal(fetched?.data.safe, 'value');
  assert.equal(Object.hasOwn(fetched?.data ?? {}, '__proto__'), false);
  assert.equal(Object.hasOwn((fetched?.data.nested ?? {}) as object, 'constructor'), false);

  assert.equal(({} as Record<string, unknown>).polluted, undefined);
  assert.equal(({} as Record<string, unknown>).injected, undefined);
  assert.equal(({} as Record<string, unknown>).injected2, undefined);
  assert.equal(unrelated.polluted, undefined);
  assert.equal((store as unknown as Record<string, unknown>).polluted, undefined);
});

test('stripUndefined, sanitizeIntegrityMetadata, and parseAllowedOrigins enforce safe boundaries', () => {
  const malicious = JSON.parse(
    '{"ok":1,"drop":null,"__proto__":{"bad":true},"constructor":{"bad":true}}'
  ) as Record<string, unknown>;
  const cleaned = stripUndefined(malicious);
  assert.equal(cleaned.ok, 1);
  assert.equal(Object.hasOwn(cleaned, '__proto__'), false);
  assert.equal(Object.hasOwn(cleaned, 'constructor'), false);

  const meta = sanitizeIntegrityMetadata(
    JSON.parse('{"source":"ui","__proto__":{"x":1},"prototype":"y","constructor":"z"}')
  );
  assert.deepEqual(meta, { source: 'ui' });
  assert.equal(({} as Record<string, unknown>).x, undefined);

  const origins = parseAllowedOrigins({
    ...TEST_ENV,
    ALLOWED_ORIGINS:
      '*, https://ima-msn-national.web.app, https://user:pass@evil.example, https://evil.example/path, http://evil.example, http://localhost:3000, not-a-url',
  });
  assert.deepEqual([...origins], ['https://ima-msn-national.web.app', 'http://localhost:3000']);
});

test('Google OAuth2 uses Cloudflare-safe redirect:manual, retries transient errors, classifies timeouts/429/5xx, and never leaks secrets', async () => {
  resetFirestoreRestClientCachesForTests();
  const keys = await webcrypto.subtle.generateKey(
    {
      name: 'RSASSA-PKCS1-v1_5',
      modulusLength: 2048,
      publicExponent: new Uint8Array([1, 0, 1]),
      hash: 'SHA-256',
    },
    true,
    ['sign', 'verify']
  );
  const pkcs8 = Buffer.from(await webcrypto.subtle.exportKey('pkcs8', keys.privateKey)).toString('base64');
  const pem = `-----BEGIN PRIVATE KEY-----\n${pkcs8}\n-----END PRIVATE KEY-----`;
  const env: WorkerEnv = { ...TEST_ENV, FIREBASE_PRIVATE_KEY: pem };

  const logged: string[] = [];
  const origErr = console.error;
  console.error = (...args: unknown[]) => {
    logged.push(args.map((a) => String(a)).join(' '));
  };

  try {
    // 1) Transient 503 then network error then 200 -> recovers on attempt 3 and serializes body as string
    let attempts = 0;
    const recoveredToken = await getGoogleAccessToken(
      env,
      async (_input, init) => {
        attempts += 1;
        assert.equal(init?.redirect, 'manual');
        assert.equal(typeof init?.body, 'string');
        assert.ok(init?.signal instanceof AbortSignal);
        if (attempts === 1) {
          return new Response(JSON.stringify({ error: 'temporarily_unavailable' }), { status: 503 });
        }
        if (attempts === 2) {
          throw new TypeError('Sensitive upstream host https://oauth2.googleapis.com?secret=leaked');
        }
        return new Response(JSON.stringify({ access_token: 'ya29.recovered', expires_in: -10 }), {
          status: 200,
        });
      },
      true,
      { maxAttempts: 3, timeoutMs: 500, baseDelayMs: 0 }
    );
    assert.equal(recoveredToken, 'ya29.recovered');
    assert.equal(attempts, 3);

    // Cached token is reused even though expires_in was invalid (-10 fell back to 3600s)
    const reusedToken = await getGoogleAccessToken(
      env,
      async () => {
        throw new Error('Should not hit network while token is cached');
      },
      false,
      { maxAttempts: 1, timeoutMs: 500, baseDelayMs: 0 }
    );
    assert.equal(reusedToken, 'ya29.recovered');

    // 2) Redirect response (302) fails immediately with OAUTH_REDIRECT_BLOCKED without retrying
    resetFirestoreRestClientCachesForTests();
    let redirectAttempts = 0;
    await assert.rejects(
      () =>
        getGoogleAccessToken(
          env,
          async () => {
            redirectAttempts += 1;
            return new Response(null, { status: 302, headers: { Location: 'https://evil.example' } });
          },
          true,
          { maxAttempts: 3, timeoutMs: 500, baseDelayMs: 0 }
        ),
      (err: unknown) => (err as { code?: string; status?: number }).code === 'OAUTH_REDIRECT_BLOCKED'
    );
    assert.equal(redirectAttempts, 1);

    // 3) Non-retryable 400 invalid_grant fails immediately without retrying
    resetFirestoreRestClientCachesForTests();
    let invalidGrantAttempts = 0;
    await assert.rejects(
      () =>
        getGoogleAccessToken(
          env,
          async () => {
            invalidGrantAttempts += 1;
            return new Response(
              JSON.stringify({ error: 'invalid_grant', error_description: 'Invalid JWT Signature.' }),
              { status: 400 }
            );
          },
          true,
          { maxAttempts: 3, timeoutMs: 500, baseDelayMs: 0 }
        ),
      (err: unknown) => (err as { code?: string }).code === 'OAUTH_INVALID_JWT_SIGNATURE'
    );
    assert.equal(invalidGrantAttempts, 1);

    // 4) Exhausted 429 -> OAUTH_RATE_LIMITED
    resetFirestoreRestClientCachesForTests();
    await assert.rejects(
      () =>
        getGoogleAccessToken(
          env,
          async () => new Response(JSON.stringify({ error: 'rate_limit_exceeded' }), { status: 429 }),
          true,
          { maxAttempts: 2, timeoutMs: 500, baseDelayMs: 0 }
        ),
      (err: unknown) => (err as { code?: string }).code === 'OAUTH_RATE_LIMITED'
    );

    // 5) Exhausted 503 -> OAUTH_UPSTREAM_UNAVAILABLE
    resetFirestoreRestClientCachesForTests();
    await assert.rejects(
      () =>
        getGoogleAccessToken(
          env,
          async () => new Response('down', { status: 503 }),
          true,
          { maxAttempts: 2, timeoutMs: 500, baseDelayMs: 0 }
        ),
      (err: unknown) => (err as { code?: string }).code === 'OAUTH_UPSTREAM_UNAVAILABLE'
    );

    // 6) Timeout (AbortError) -> OAUTH_TIMEOUT
    resetFirestoreRestClientCachesForTests();
    await assert.rejects(
      () =>
        getGoogleAccessToken(
          env,
          async () => {
            const abortErr = new Error('aborted');
            abortErr.name = 'AbortError';
            throw abortErr;
          },
          true,
          { maxAttempts: 2, timeoutMs: 500, baseDelayMs: 0 }
        ),
      (err: unknown) => (err as { code?: string }).code === 'OAUTH_TIMEOUT'
    );

    // 7) Exhausted network failure -> OAUTH_NETWORK_ERROR
    resetFirestoreRestClientCachesForTests();
    await assert.rejects(
      () =>
        getGoogleAccessToken(
          env,
          async () => {
            throw new TypeError('connection reset secret=do-not-log');
          },
          true,
          { maxAttempts: 2, timeoutMs: 500, baseDelayMs: 0 }
        ),
      (err: unknown) => (err as { code?: string }).code === 'OAUTH_NETWORK_ERROR'
    );

    // 8) Firestore queryCollection retries transient 503 and succeeds
    resetFirestoreRestClientCachesForTests();
    let qAttempts = 0;
    const store = createFirestoreRestStore(
      env,
      async (input, init) => {
        assert.equal(init?.redirect, 'manual');
        const url = typeof input === 'string' ? input : input.url;
        if (new URL(url).origin === 'https://oauth2.googleapis.com') {
          return new Response(JSON.stringify({ access_token: 'ya29.fs-test', expires_in: 3600 }), {
            status: 200,
          });
        }
        qAttempts += 1;
        if (qAttempts === 1) {
          return new Response('unavailable', { status: 503 });
        }
        return new Response(JSON.stringify([{ readTime: '2026-12-24T00:00:00Z' }]), { status: 200 });
      },
      { maxAttempts: 3, timeoutMs: 500, baseDelayMs: 0 }
    );
    const rows = await store.queryCollection('users', [], { limit: 1 });
    assert.deepEqual(rows, []);
    assert.equal(qAttempts, 2);

    // Ensure logs NEVER leaked error messages, secrets, private keys, emails, or access tokens
    const allLogs = logged.join('\n');
    assert.equal(allLogs.includes('secret=leaked'), false);
    assert.equal(allLogs.includes('secret=do-not-log'), false);
    assert.equal(allLogs.includes('ya29.'), false);
    assert.equal(allLogs.includes('PRIVATE KEY'), false);
    assert.equal(allLogs.includes(TEST_ENV.FIREBASE_SERVICE_ACCOUNT_EMAIL!), false);
  } finally {
    console.error = origErr;
    resetFirestoreRestClientCachesForTests();
  }
});

