#!/usr/bin/env node
// ============================================================================
// SECURE CLOUDFLARE WORKER SECRET SYNCHRONIZER (ZERO EXTERNAL DEPENDENCIES)
// Uploads required Worker secrets without logging credential values.
// Prefers explicit FIREBASE_SERVICE_ACCOUNT_EMAIL / FIREBASE_PRIVATE_KEY secrets
// and safely falls back to extracting client_email / private_key from
// FIREBASE_SERVICE_ACCOUNT JSON when dedicated secrets are omitted.
// ============================================================================

import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

function stripOuterQuotes(raw) {
  const trimmed = String(raw ?? '').trim();
  if (
    (trimmed.startsWith('"') && trimmed.endsWith('"')) ||
    (trimmed.startsWith("'") && trimmed.endsWith("'"))
  ) {
    return trimmed.slice(1, -1).trim();
  }
  return trimmed;
}

export function normalizePem(raw) {
  return stripOuterQuotes(raw)
    .replace(/\\r\\n/g, '\n')
    .replace(/\\n/g, '\n')
    .replace(/\r\n/g, '\n')
    .trim();
}

function maskInActions(value) {
  if (process.env.GITHUB_ACTIONS !== 'true' || !value) return;
  for (const line of String(value).split(/\r?\n/)) {
    const clean = line.trim();
    if (clean) {
      process.stdout.write(`::add-mask::${clean}\n`);
    }
  }
}

export function resolveWorkerSecretsFromEnv(env = process.env) {
  let serviceAccountEmail = stripOuterQuotes(env.FIREBASE_SERVICE_ACCOUNT_EMAIL ?? '');
  let privateKey = normalizePem(env.FIREBASE_PRIVATE_KEY ?? '');
  const healthCheckSecret = stripOuterQuotes(env.WORKER_HEALTH_CHECK_SECRET ?? '');

  let sourceMode = 'dedicated';

  if ((!serviceAccountEmail || !privateKey) && env.FIREBASE_SERVICE_ACCOUNT?.trim()) {
    let parsed;
    try {
      parsed = JSON.parse(env.FIREBASE_SERVICE_ACCOUNT);
    } catch {
      throw new Error(
        'FIREBASE_SERVICE_ACCOUNT is not valid JSON. Provide valid service-account JSON or set FIREBASE_SERVICE_ACCOUNT_EMAIL and FIREBASE_PRIVATE_KEY.'
      );
    }
    if (!serviceAccountEmail && typeof parsed.client_email === 'string') {
      serviceAccountEmail = parsed.client_email.trim();
      maskInActions(serviceAccountEmail);
      sourceMode = 'service-account-json';
    }
    if (!privateKey && typeof parsed.private_key === 'string') {
      privateKey = normalizePem(parsed.private_key);
      maskInActions(privateKey);
      sourceMode = 'service-account-json';
    }
  }

  if (!serviceAccountEmail) {
    throw new Error(
      'Missing service-account email: set GitHub secret FIREBASE_SERVICE_ACCOUNT_EMAIL (or FIREBASE_SERVICE_ACCOUNT JSON containing client_email).'
    );
  }
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(serviceAccountEmail)) {
    throw new Error(
      'Resolved FIREBASE_SERVICE_ACCOUNT_EMAIL does not look like a valid email address.'
    );
  }

  if (!privateKey) {
    throw new Error(
      'Missing private key: set GitHub secret FIREBASE_PRIVATE_KEY (or FIREBASE_SERVICE_ACCOUNT JSON containing private_key).'
    );
  }
  if (
    !privateKey.includes('-----BEGIN PRIVATE KEY-----') ||
    !privateKey.includes('-----END PRIVATE KEY-----')
  ) {
    throw new Error(
      'Resolved FIREBASE_PRIVATE_KEY must be a valid PKCS#8 PEM private key (-----BEGIN PRIVATE KEY-----).'
    );
  }

  if (!healthCheckSecret) {
    throw new Error('Missing GitHub secret WORKER_HEALTH_CHECK_SECRET.');
  }

  const secrets = {
    FIREBASE_SERVICE_ACCOUNT_EMAIL: serviceAccountEmail,
    FIREBASE_PRIVATE_KEY: privateKey,
    WORKER_HEALTH_CHECK_SECRET: healthCheckSecret,
  };

  // Optionally sync versioned PII encryption/HMAC secrets when supplied (never fail existing deploys if omitted)
  const optionalSecretKeys = [
    'PHONE_ENCRYPTION_ACTIVE_VERSION',
    'PHONE_LOOKUP_ACTIVE_VERSION',
  ];
  for (const key of Object.keys(env)) {
    if (
      /^PHONE_ENCRYPTION_KEY_V\d+$/.test(key) ||
      /^PHONE_LOOKUP_HMAC_KEY_V\d+$/.test(key) ||
      optionalSecretKeys.includes(key)
    ) {
      const value = stripOuterQuotes(env[key] ?? '');
      if (value) {
        maskInActions(value);
        secrets[key] = value;
      }
    }
  }

  return {
    sourceMode,
    secrets,
  };
}

function main() {
  if (!process.env.CLOUDFLARE_API_TOKEN?.trim()) {
    console.error('::error::Missing GitHub secret CLOUDFLARE_API_TOKEN.');
    process.exit(1);
  }
  if (!process.env.CLOUDFLARE_ACCOUNT_ID?.trim()) {
    console.error('::error::Missing GitHub secret CLOUDFLARE_ACCOUNT_ID.');
    process.exit(1);
  }

  let resolved;
  try {
    resolved = resolveWorkerSecretsFromEnv(process.env);
  } catch (err) {
    console.error(`::error::${err instanceof Error ? err.message : String(err)}`);
    process.exit(1);
  }

  console.log(
    resolved.sourceMode === 'dedicated'
      ? 'Syncing Cloudflare Worker secrets using dedicated GitHub secrets (FIREBASE_SERVICE_ACCOUNT_EMAIL, FIREBASE_PRIVATE_KEY, WORKER_HEALTH_CHECK_SECRET).'
      : 'Syncing Cloudflare Worker secrets using credentials extracted from FIREBASE_SERVICE_ACCOUNT JSON plus WORKER_HEALTH_CHECK_SECRET.'
  );

  const tmpDir = process.env.RUNNER_TEMP || os.tmpdir();
  const tempFile = path.join(tmpDir, `cf-worker-secrets-${process.pid}-${Date.now()}.json`);

  try {
    fs.writeFileSync(tempFile, JSON.stringify(resolved.secrets), { mode: 0o600 });
    execFileSync(
      'npx',
      ['--yes', 'wrangler@4', 'secret', 'bulk', tempFile, '--config', 'worker/wrangler.toml'],
      { stdio: 'inherit' }
    );
  } finally {
    try {
      if (fs.existsSync(tempFile)) {
        fs.unlinkSync(tempFile);
      }
    } catch {
      // Best-effort cleanup
    }
  }
}

const isDirectExecution =
  typeof process !== 'undefined' &&
  Array.isArray(process.argv) &&
  process.argv[1] &&
  path.resolve(process.argv[1]) === path.resolve(new URL(import.meta.url).pathname);

if (isDirectExecution) {
  main();
}
