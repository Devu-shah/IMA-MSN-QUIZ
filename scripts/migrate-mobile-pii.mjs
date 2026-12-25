#!/usr/bin/env node
// ============================================================================
// RESUMABLE MOBILE PII MIGRATION CLI (ZERO EXTERNAL DEPENDENCIES)
// Calls POST /api/pii/mobile/migrate using a Super Admin Firebase ID token.
// Stores only the non-sensitive pagination cursor in a local state file.
// NEVER prints or stores mobile numbers, ciphertext, HMAC digests, or keys.
//
// Required env vars:
//   WORKER_BASE_URL       e.g. https://ima-msn-quiz-api.<account>.workers.dev
//   FIREBASE_ID_TOKEN     Super Admin Firebase Auth ID token
//
// Usage:
//   node scripts/migrate-mobile-pii.mjs --mode inventory --collection participants
//   node scripts/migrate-mobile-pii.mjs --mode dry-run --collection participants
//   node scripts/migrate-mobile-pii.mjs --mode execute --collection participants --batch-size 25
//   node scripts/migrate-mobile-pii.mjs --mode verify --collection participants
//   node scripts/migrate-mobile-pii.mjs --mode cleanup --collection participants --confirm-cleanup
// ============================================================================

import fs from 'node:fs';
import path from 'node:path';

const VALID_MODES = new Set(['inventory', 'dry-run', 'execute', 'verify', 'cleanup']);
const VALID_COLLECTIONS = new Set(['participants', 'users', 'registrations']);

function parseArgs(argv) {
  const opts = {
    mode: '',
    collection: 'participants',
    batchSize: 25,
    stateFile: '',
    reEncryptOlderVersion: false,
    confirmCleanup: false,
    resetCursor: false,
  };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--mode' && argv[i + 1]) {
      opts.mode = argv[++i];
    } else if (arg === '--collection' && argv[i + 1]) {
      opts.collection = argv[++i];
    } else if (arg === '--batch-size' && argv[i + 1]) {
      opts.batchSize = Math.max(1, Math.min(50, Number(argv[++i]) || 25));
    } else if (arg === '--state-file' && argv[i + 1]) {
      opts.stateFile = argv[++i];
    } else if (arg === '--re-encrypt') {
      opts.reEncryptOlderVersion = true;
    } else if (arg === '--confirm-cleanup') {
      opts.confirmCleanup = true;
    } else if (arg === '--reset-cursor') {
      opts.resetCursor = true;
    }
  }
  return opts;
}

async function run() {
  const opts = parseArgs(process.argv.slice(2));
  const baseUrl = (process.env.WORKER_BASE_URL || '').trim().replace(/\/+$/, '');
  const idToken = (process.env.FIREBASE_ID_TOKEN || '').trim();

  if (!VALID_MODES.has(opts.mode)) {
    console.error('Error: --mode must be one of inventory | dry-run | execute | verify | cleanup');
    process.exit(1);
  }
  if (!VALID_COLLECTIONS.has(opts.collection)) {
    console.error('Error: --collection must be one of participants | users | registrations');
    process.exit(1);
  }
  if (opts.mode === 'cleanup' && !opts.confirmCleanup) {
    console.error('Error: cleanup removes legacy plaintext fields. Re-run with --confirm-cleanup after verifying.');
    process.exit(1);
  }
  if (!baseUrl || !/^https?:\/\//.test(baseUrl)) {
    console.error('Error: WORKER_BASE_URL env var is required.');
    process.exit(1);
  }
  if (!idToken) {
    console.error('Error: FIREBASE_ID_TOKEN env var (Super Admin token) is required.');
    process.exit(1);
  }

  const statePath = opts.stateFile
    ? path.resolve(opts.stateFile)
    : path.resolve(`.pii-migration-${opts.collection}-${opts.mode}.cursor.json`);

  let cursor = null;
  if (!opts.resetCursor && fs.existsSync(statePath)) {
    try {
      const saved = JSON.parse(fs.readFileSync(statePath, 'utf8'));
      cursor = typeof saved.nextCursor === 'string' ? saved.nextCursor : null;
      if (cursor) console.log(`Resuming from saved cursor in ${path.basename(statePath)}`);
    } catch {
      cursor = null;
    }
  }

  const totals = {
    processedCount: 0,
    hasPlaintext: 0,
    hasEncrypted: 0,
    hasIndex: 0,
    migrated: 0,
    reEncrypted: 0,
    verified: 0,
    cleaned: 0,
    alreadyClean: 0,
    missingOrInvalid: 0,
    conflicts: 0,
    errors: 0,
  };
  const allConflicts = [];
  const allErrors = [];

  let page = 0;
  let hasMore = true;
  while (hasMore) {
    page += 1;
    const res = await fetch(`${baseUrl}/api/pii/mobile/migrate`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${idToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        mode: opts.mode,
        collection: opts.collection,
        cursor,
        batchSize: opts.batchSize,
        reEncryptOlderVersion: opts.reEncryptOlderVersion,
      }),
    });

    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      console.error(`Migration request failed (HTTP ${res.status}): ${data.error || 'Unknown error'}`);
      process.exit(1);
    }

    totals.processedCount += data.processedCount || 0;
    for (const key of Object.keys(data.stats || {})) {
      if (key in totals) {
        totals[key] += data.stats[key] || 0;
      }
    }
    if (Array.isArray(data.conflicts)) allConflicts.push(...data.conflicts);
    if (Array.isArray(data.errors)) allErrors.push(...data.errors);

    cursor = data.nextCursor || null;
    hasMore = Boolean(data.hasMore && cursor);

    fs.writeFileSync(statePath, JSON.stringify({ nextCursor: cursor, updatedAt: new Date().toISOString() }, null, 2));
    console.log(
      `[page ${page}] processed=${data.processedCount} migrated=${data.stats?.migrated ?? 0} verified=${data.stats?.verified ?? 0} cleaned=${data.stats?.cleaned ?? 0} conflicts=${data.stats?.conflicts ?? 0} errors=${data.stats?.errors ?? 0} hasMore=${hasMore}`
    );
  }

  if (fs.existsSync(statePath)) {
    fs.unlinkSync(statePath);
  }

  console.log('\n=== Migration Summary ===');
  console.log(JSON.stringify({ mode: opts.mode, collection: opts.collection, totals }, null, 2));
  if (allConflicts.length > 0) {
    console.log('\nConflicts (docId + code only, no PII):');
    console.log(JSON.stringify(allConflicts, null, 2));
  }
  if (allErrors.length > 0) {
    console.log('\nErrors (docId + code only, no PII):');
    console.log(JSON.stringify(allErrors, null, 2));
    process.exitCode = 2;
  }
}

run().catch((err) => {
  console.error('Migration failed:', err instanceof Error ? err.message : String(err));
  process.exit(1);
});
