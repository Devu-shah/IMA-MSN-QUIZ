/**
 * Integration & security validation suite for the vendored official
 * Cloudflare Security Audit Skill (cloudflare/security-audit-skill) pipeline.
 *
 * Tests run directly against vendor/cloudflare-security-audit-skill/skills/security-audit/
 * with ZERO custom Gemini reviewer dependency.
 */

import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

import { redactSecrets } from './redact.mjs';
import {
  DAILY_CRON_UTC,
  PINNED_SKILL_SHA,
  WEEKLY_CRON_UTC,
  computeFindingDiff,
  renderDiffAuditReport,
  renderUnitAuditReport,
  resolveAuditMode,
} from './render-report.mjs';
import {
  ReportsStoreError,
  buildRunSlug,
  fetchBaseline,
  validateRepoSlug,
  verifyPrivateRepo,
} from './reports-store.mjs';

const REPO_ROOT = process.cwd();
const VENDOR_ROOT = path.join(REPO_ROOT, 'vendor/cloudflare-security-audit-skill');
const SKILL_DIR = path.join(VENDOR_ROOT, 'skills/security-audit');

function validUnitFinding(overrides = {}) {
  return {
    title: 'Missing authorization check',
    severity: 'high',
    confidence: 'high',
    category: 'access-control',
    file: 'src/auth.js',
    line: 1,
    attacker: 'Unauthenticated remote user',
    path: 'Caller invokes handler without bearer verification.',
    missing_control: 'Server-side role verification is absent.',
    impact: 'Caller can read restricted participant records.',
    fix: 'Verify Firebase ID token and role before reading records.',
    ...overrides,
  };
}

function validDiffFinding(overrides = {}) {
  return {
    ...validUnitFinding(),
    change: 'introduced',
    ...overrides,
  };
}

function initGitRepo(repoDir) {
  execFileSync('git', ['init', '-b', 'main'], { cwd: repoDir });
  execFileSync('git', ['config', 'user.email', 'test@example.com'], { cwd: repoDir });
  execFileSync('git', ['config', 'user.name', 'Test'], { cwd: repoDir });
}

function commitAll(repoDir, message) {
  execFileSync('git', ['add', '.'], { cwd: repoDir });
  execFileSync('git', ['commit', '-m', message], { cwd: repoDir });
  return execFileSync('git', ['rev-parse', 'HEAD'], { cwd: repoDir, encoding: 'utf8' }).trim();
}

function runNodeAllowFailure(args) {
  try {
    const stdout = execFileSync('node', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
    return { status: 0, stdout };
  } catch (err) {
    return { status: typeof err.status === 'number' ? err.status : 1, stdout: err.stdout || '', stderr: err.stderr || '' };
  }
}

test('Vendored upstream skill matches pinned SHA, MIT licence, and SHA-256 manifest verbatim', () => {
  const manifestPath = path.join(VENDOR_ROOT, 'UPSTREAM.json');
  assert.ok(fs.existsSync(manifestPath), 'UPSTREAM.json must exist');
  const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));

  assert.equal(manifest.upstreamRepository, 'https://github.com/cloudflare/security-audit-skill');
  assert.equal(manifest.pinnedCommitSha, PINNED_SKILL_SHA);
  assert.equal(manifest.license, 'MIT');
  assert.deepEqual(manifest.localModifications, []);
  assert.ok(manifest.fileCount >= 85);

  const licenseBuf = fs.readFileSync(path.join(VENDOR_ROOT, 'LICENSE'));
  assert.equal(crypto.createHash('sha256').update(licenseBuf).digest('hex'), manifest.licenseSha256);
  assert.ok(licenseBuf.toString('utf8').includes('Cloudflare, Inc.'));

  for (const [rel, expectedSha256] of Object.entries(manifest.filesSha256)) {
    const full = path.join(VENDOR_ROOT, rel);
    assert.ok(fs.existsSync(full), `Missing vendored file: ${rel}`);
    const actualSha256 = crypto.createHash('sha256').update(fs.readFileSync(full)).digest('hex');
    assert.equal(actualSha256, expectedSha256, `Checksum mismatch for ${rel}`);
  }
});

test('Official unit planner, baseline generation, incomplete merge (exit 3), and incremental --stale-only flow', () => {
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'ima-cf-unit-'));
  try {
    const repo = path.join(work, 'repo');
    fs.mkdirSync(path.join(repo, 'src'), { recursive: true });
    fs.writeFileSync(path.join(repo, 'src', 'auth.js'), 'export function check(x) { return x === "ok"; }\n', 'utf8');
    fs.writeFileSync(path.join(repo, 'src', 'util.js'), 'export function add(a, b) { return a + b; }\n', 'utf8');
    initGitRepo(repo);
    commitAll(repo, 'init');

    // 1) Initial full plan
    const planDir = path.join(work, 'plan1');
    const p1 = runNodeAllowFailure([
      path.join(SKILL_DIR, 'unit-review/plan-units.cjs'),
      '--repo', repo, '--out', planDir, '--skip-symlinks',
    ]);
    assert.equal(p1.status, 0);
    const plan = JSON.parse(fs.readFileSync(path.join(planDir, 'plan.json'), 'utf8'));
    assert.ok(plan.units.length >= 1);

    // 2) Incomplete merge (missing unit replies) MUST exit 3
    const resultsDir = path.join(work, 'results1');
    fs.mkdirSync(resultsDir, { recursive: true });
    const reportDir = path.join(work, 'report1');
    const incompleteMerge = runNodeAllowFailure([
      path.join(SKILL_DIR, 'unit-review/merge-units.cjs'),
      '--plan', path.join(planDir, 'plan.json'),
      '--results', resultsDir,
      '--out', reportDir,
      '--repo', repo,
      '--sarif', path.join(reportDir, 'audit.sarif'),
    ]);
    assert.equal(incompleteMerge.status, 3);

    // 3) Complete merge with valid findings writes baseline.json and audit.sarif
    for (const unit of plan.units) {
      const payload = {
        findings: unit.files.includes('src/auth.js') ? [validUnitFinding()] : [],
        leads: [],
        open: [],
        notes: 'reviewed',
      };
      fs.writeFileSync(path.join(resultsDir, `${unit.id}.json`), JSON.stringify(payload), 'utf8');
    }
    const okMerge = runNodeAllowFailure([
      path.join(SKILL_DIR, 'unit-review/merge-units.cjs'),
      '--plan', path.join(planDir, 'plan.json'),
      '--results', resultsDir,
      '--out', reportDir,
      '--repo', repo,
      '--sarif', path.join(reportDir, 'audit.sarif'),
    ]);
    assert.equal(okMerge.status, 0);
    const baselinePath = path.join(reportDir, 'baseline.json');
    assert.ok(fs.existsSync(baselinePath));
    assert.ok(fs.existsSync(path.join(reportDir, 'audit.sarif')));

    // 4) Incremental --stale-only with no code changes MUST exit 10 (all units current)
    const planNoChange = path.join(work, 'plan-noop');
    const noopRes = runNodeAllowFailure([
      path.join(SKILL_DIR, 'unit-review/plan-units.cjs'),
      '--repo', repo, '--out', planNoChange, '--baseline', baselinePath, '--stale-only', '--skip-symlinks',
    ]);
    assert.equal(noopRes.status, 10);

    // 5) Modifying a file marks that unit stale while carrying baseline forward
    fs.writeFileSync(path.join(repo, 'src', 'auth.js'), 'export function check(x) { return Boolean(x); }\n', 'utf8');
    commitAll(repo, 'modify auth');
    const planStale = path.join(work, 'plan-stale');
    const staleRes = runNodeAllowFailure([
      path.join(SKILL_DIR, 'unit-review/plan-units.cjs'),
      '--repo', repo, '--out', planStale, '--baseline', baselinePath, '--stale-only', '--skip-symlinks',
    ]);
    assert.equal(staleRes.status, 0);
    const stalePlan = JSON.parse(fs.readFileSync(path.join(planStale, 'plan.json'), 'utf8'));
    assert.ok(stalePlan.units.some((u) => u.files.includes('src/auth.js')));
  } finally {
    fs.rmSync(work, { recursive: true, force: true });
  }
});

test('Official diff packet & gate handle pass (0), blocking finding (1), malformed (2), empty/incomplete (2), and diff budget (4)', () => {
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'ima-cf-diff-'));
  try {
    const repo = path.join(work, 'repo');
    fs.mkdirSync(path.join(repo, 'src'), { recursive: true });
    fs.writeFileSync(path.join(repo, 'src', 'auth.js'), 'export function check(x) { return x === "ok"; }\n', 'utf8');
    initGitRepo(repo);
    const baseSha = commitAll(repo, 'init');

    fs.writeFileSync(path.join(repo, 'src', 'auth.js'), 'export function check(x) { return Boolean(x); }\n', 'utf8');
    const headSha = commitAll(repo, 'update auth');

    const diffDir = path.join(work, 'diff');
    fs.mkdirSync(diffDir, { recursive: true });
    const pkt = runNodeAllowFailure([
      path.join(SKILL_DIR, 'diff-review/build-packet.cjs'),
      '--repo', repo, '--base', baseSha, '--head', headSha,
      '--out', path.join(diffDir, 'packet.md'),
      '--meta', path.join(diffDir, 'meta.json'),
      '--skip-symlinks',
    ]);
    assert.equal(pkt.status, 0);

    const runGate = (inputPath, metaPath = path.join(diffDir, 'meta.json')) =>
      runNodeAllowFailure([
        path.join(SKILL_DIR, 'diff-review/gate.cjs'),
        '--input', inputPath,
        '--meta', metaPath,
        '--repo', repo,
        '--fail-on', 'high',
        '--markdown', path.join(diffDir, 'gate.md'),
        '--sarif', path.join(diffDir, 'audit.sarif'),
        '--json', path.join(diffDir, 'findings.json'),
      ]);

    // Pass (0)
    const passFile = path.join(diffDir, 'pass.json');
    fs.writeFileSync(passFile, JSON.stringify({ findings: [] }), 'utf8');
    assert.equal(runGate(passFile).status, 0);

    // Blocking high-severity finding (1)
    const blockFile = path.join(diffDir, 'block.json');
    fs.writeFileSync(blockFile, JSON.stringify({ findings: [validDiffFinding()] }), 'utf8');
    assert.equal(runGate(blockFile).status, 1);
    assert.ok(fs.existsSync(path.join(diffDir, 'audit.sarif')));

    // Malformed output fails closed (2)
    const badFile = path.join(diffDir, 'bad.txt');
    fs.writeFileSync(badFile, 'not valid json output', 'utf8');
    assert.equal(runGate(badFile).status, 2);

    // Empty / incomplete reviewer output fails closed (2)
    const emptyFile = path.join(diffDir, 'empty.txt');
    fs.writeFileSync(emptyFile, '', 'utf8');
    assert.equal(runGate(emptyFile).status, 2);

    // Truncated diff budget marks review incomplete (4)
    const bigLines = Array.from({ length: 120 }, (_, i) => `export const v${i} = ${i};`).join('\n') + '\n';
    fs.writeFileSync(path.join(repo, 'src', 'auth.js'), bigLines, 'utf8');
    const headBig = commitAll(repo, 'big diff');
    const smallMeta = path.join(diffDir, 'meta-small.json');
    runNodeAllowFailure([
      path.join(SKILL_DIR, 'diff-review/build-packet.cjs'),
      '--repo', repo, '--base', headSha, '--head', headBig,
      '--out', path.join(diffDir, 'packet-small.md'),
      '--meta', smallMeta,
      '--max-diff-bytes', '200',
      '--skip-symlinks',
    ]);
    assert.equal(runGate(passFile, smallMeta).status, 4);
  } finally {
    fs.rmSync(work, { recursive: true, force: true });
  }
});

test('Report rendering tracks new/known/resolved diffs and flags incomplete audits', () => {
  const fPrev = { ...validUnitFinding(), id: 'F-1111111111', title: 'Old flaw' };
  const fKeep = { ...validUnitFinding(), id: 'F-2222222222', title: 'Still open' };
  const fNew = { ...validUnitFinding(), id: 'F-3333333333', title: 'New flaw' };
  const diff = computeFindingDiff([fKeep, fNew], [fPrev, fKeep]);
  assert.equal(diff.newlyDiscovered.length, 1);
  assert.equal(diff.previouslyKnown.length, 1);
  assert.equal(diff.resolved.length, 1);

  const partial = renderUnitAuditReport({
    meta: {
      repository: 'Devu-shah/IMA-MSN-QUIZ',
      commitSha: 'abcdef123456',
      eventName: 'schedule',
      mode: 'incremental',
      modeReason: 'daily_incremental_schedule',
      model: 'external-agent-unconfigured',
      startedAt: '2026-12-25T00:00:00Z',
      completedAt: '2026-12-25T00:05:00Z',
      baselineUsed: true,
      baselineUpdated: false,
      executionStatus: 'partial',
      planExitCode: 0,
      mergeExitCode: 3,
      reviewerFailures: 1,
    },
    result: {
      findings: [fKeep],
      units: [
        { id: 'unit-001', status: 'reviewed' },
        { id: 'unit-002', status: 'failed', error: 'timeout' },
      ],
      leads: [],
      open: [],
    },
    previousFindings: [fPrev, fKeep],
  });
  assert.ok(partial.markdown.includes('(INCOMPLETE)'));
  assert.ok(partial.markdown.includes('preserved previous valid baseline'));
  assert.equal(partial.diffSummary.resolved, 0);

  const diffReport = renderDiffAuditReport({
    meta: {
      repository: 'Devu-shah/IMA-MSN-QUIZ',
      baseSha: 'aaa111',
      headSha: 'bbb222',
      failOn: 'high',
      model: 'external-agent-unconfigured',
      startedAt: '2026-12-25T00:00:00Z',
      completedAt: '2026-12-25T00:01:00Z',
      baselineUsed: false,
      executionStatus: 'reviewer_unconfigured',
      packetExitCode: 0,
      gateExitCode: 2,
    },
    gateResult: { findings: [], hidden: [], known: [], not_reviewed: [] },
    gateMarkdown: 'Review incomplete: empty reviewer reply.',
  });
  assert.ok(diffReport.markdown.includes('INCOMPLETE'));
});

test('Private report repository validation rejects public, missing, archived, or invalid repos', async () => {
  assert.throws(() => validateRepoSlug('bad-slug'), ReportsStoreError);
  assert.throws(() => validateRepoSlug('../evil'), ReportsStoreError);
  assert.throws(() => validateRepoSlug('a/b/c'), ReportsStoreError);

  const publicFetch = async () =>
    new Response(JSON.stringify({ private: false, default_branch: 'main', archived: false }), { status: 200 });
  await assert.rejects(
    () => verifyPrivateRepo({ repo: 'Devu-shah/IMA-MSN-SECURITY-REPORTS', token: 'ghp_test', fetchImpl: publicFetch }),
    (e) => e.code === 'REPO_NOT_PRIVATE'
  );

  const missingFetch = async () => new Response('{}', { status: 404 });
  await assert.rejects(
    () => verifyPrivateRepo({ repo: 'Devu-shah/IMA-MSN-SECURITY-REPORTS', token: 'ghp_test', fetchImpl: missingFetch }),
    (e) => e.code === 'REPO_NOT_FOUND'
  );

  const privateFetch = async () =>
    new Response(
      JSON.stringify({ private: true, default_branch: 'main', archived: false, permissions: { push: true }, size: 10 }),
      { status: 200 }
    );
  const ok = await verifyPrivateRepo({
    repo: 'Devu-shah/IMA-MSN-SECURITY-REPORTS',
    token: 'ghp_test',
    fetchImpl: privateFetch,
  });
  assert.equal(ok.isPrivate, true);
  assert.equal(ok.defaultBranch, 'main');

  const tmpOut = path.join(os.tmpdir(), `baseline-test-${Date.now()}.json`);
  let seq = 0;
  const baseline404Fetch = async () => {
    seq += 1;
    if (seq === 1) return privateFetch();
    return new Response('{}', { status: 404 });
  };
  const missingRes = await fetchBaseline({
    repo: 'Devu-shah/IMA-MSN-SECURITY-REPORTS',
    token: 'ghp_test',
    outPath: tmpOut,
    fetchImpl: baseline404Fetch,
  });
  assert.equal(missingRes.found, false);

  seq = 0;
  const baseline500Fetch = async () => {
    seq += 1;
    if (seq === 1) return privateFetch();
    return new Response('{}', { status: 500 });
  };
  await assert.rejects(
    () =>
      fetchBaseline({
        repo: 'Devu-shah/IMA-MSN-SECURITY-REPORTS',
        token: 'ghp_test',
        outPath: tmpOut,
        fetchImpl: baseline500Fetch,
      }),
    (e) => e.code === 'BASELINE_RETRIEVAL_FAILURE'
  );

  assert.ok(/^[A-Za-z0-9._-]+$/.test(buildRunSlug({ timestamp: '2026-12-25T18:30:00Z', commitSha: 'abcdef123456', runId: '42' })));
});

test('Audit mode resolution handles daily, weekly, push, manual dispatch, and missing baseline', () => {
  assert.deepEqual(resolveAuditMode({ eventName: 'push', hasBaseline: false }), { mode: 'full', reason: 'missing_baseline' });
  assert.deepEqual(resolveAuditMode({ eventName: 'schedule', schedule: DAILY_CRON_UTC, hasBaseline: true }), {
    mode: 'incremental',
    reason: 'daily_incremental_schedule',
  });
  assert.deepEqual(resolveAuditMode({ eventName: 'schedule', schedule: WEEKLY_CRON_UTC, hasBaseline: true }), {
    mode: 'full',
    reason: 'weekly_comprehensive_schedule',
  });
  assert.deepEqual(resolveAuditMode({ eventName: 'push', hasBaseline: true }), {
    mode: 'incremental',
    reason: 'push_to_main',
  });
  assert.deepEqual(resolveAuditMode({ eventName: 'workflow_dispatch', inputMode: 'full', hasBaseline: true }), {
    mode: 'full',
    reason: 'manual_dispatch',
  });
});

test('Security workflows use vendored skill, remove custom Gemini reviewer, enforce least privilege, and preserve deploy workflows', () => {
  assert.equal(fs.existsSync(path.join(REPO_ROOT, 'scripts/security-audit/gemini-reviewer.mjs')), false);

  const unitWf = fs.readFileSync(path.join(REPO_ROOT, '.github/workflows/security-unit-review.yml'), 'utf8');
  const diffWf = fs.readFileSync(path.join(REPO_ROOT, '.github/workflows/security-diff-review.yml'), 'utf8');

  for (const [name, wf] of [
    ['security-unit-review.yml', unitWf],
    ['security-diff-review.yml', diffWf],
  ]) {
    const activeLines = wf
      .split('\n')
      .filter((line) => !line.trimStart().startsWith('#'))
      .join('\n');
    assert.ok(activeLines.includes(`SKILL_REF: ${PINNED_SKILL_SHA}`), `${name} must pin immutable skill SHA`);
    assert.ok(activeLines.includes('SKILL_DIR: vendor/cloudflare-security-audit-skill/skills/security-audit'), `${name} must use vendored skill path`);
    assert.ok(!activeLines.includes('GEMINI_API_KEY'), `${name} must not require retired GEMINI_API_KEY`);
    assert.ok(!activeLines.includes('gemini-reviewer.mjs'), `${name} must not invoke retired gemini-reviewer.mjs`);
    assert.ok(/permissions:\s*\n\s*contents:\s*read\b/.test(activeLines), `${name} must restrict permissions to contents: read`);
    assert.ok(!/pull_request_target/.test(activeLines), `${name} must not use pull_request_target`);
    assert.ok(!/upload-artifact/.test(activeLines), `${name} must not upload public artifacts`);
    assert.ok(!/upload-sarif/.test(activeLines), `${name} must not upload SARIF to public code scanning`);
    assert.ok(!/--github-annotations/.test(activeLines), `${name} must not emit public vulnerability annotations`);
    assert.ok(/cancel-in-progress:\s*false/.test(activeLines), `${name} must serialize runs`);
    assert.ok(/persist-credentials:\s*false/.test(activeLines), `${name} must disable persisted git credentials`);
    assert.ok(!/actions\/checkout@v\d/.test(activeLines), `${name} must pin actions/checkout to full commit SHA`);
    assert.ok(!/actions\/setup-node@v\d/.test(activeLines), `${name} must pin actions/setup-node to full commit SHA`);
    assert.ok(activeLines.includes('reviewer_unconfigured'), `${name} must handle missing agent runner fail-closed`);
  }

  assert.ok(unitWf.includes(`cron: "${DAILY_CRON_UTC}"`));
  assert.ok(unitWf.includes(`cron: "${WEEKLY_CRON_UTC}"`));
  assert.ok(unitWf.includes('--stale-only'));
  assert.ok(unitWf.includes('--skip-symlinks'));
  assert.ok(diffWf.includes('FAIL_ON: high'));
  assert.ok(diffWf.includes('--skip-symlinks'));

  // Confirm existing deployment and health workflows remain present
  for (const wfName of ['deploy-all.yml', 'deploy-worker.yml', 'backend-health-check.yml']) {
    assert.ok(fs.existsSync(path.join(REPO_ROOT, '.github/workflows', wfName)));
  }
});

test('Secret redaction scrubs API keys, GitHub tokens, bearer headers, sk- keys, and PEM blocks', () => {
  const sample = [
    'key=AIzaSyTESTKEY12345678901234567890',
    'tok=ghp_1234567890abcdefghijklmnop',
    'sk=sk-1234567890abcdefghijklmnop',
    'Authorization: Bearer super_secret_token_value',
    'x-goog-api-key: my_secret_api_key',
    '-----BEGIN RSA PRIVATE KEY-----\nabc\n-----END RSA PRIVATE KEY-----',
    'custom_secret_value',
  ].join(' | ');
  const redacted = redactSecrets(sample, ['custom_secret_value']);
  assert.ok(!redacted.includes('AIzaSyTESTKEY'));
  assert.ok(!redacted.includes('ghp_1234567890'));
  assert.ok(!redacted.includes('sk-1234567890'));
  assert.ok(!redacted.includes('super_secret_token_value'));
  assert.ok(!redacted.includes('my_secret_api_key'));
  assert.ok(!redacted.includes('BEGIN RSA PRIVATE KEY'));
  assert.ok(!redacted.includes('custom_secret_value'));
});
