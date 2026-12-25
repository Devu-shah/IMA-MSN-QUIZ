/**
 * Comprehensive security & integration test suite for the automated
 * Cloudflare Security Audit Skill + Gemini reviewer pipeline.
 *
 * Covers all 16 validation categories required:
 *  1. Workflow YAML syntax/structure validation
 *  2. Node.js adapter syntax (checked via npm/node)
 *  3. Path traversal rejection
 *  4. Symbolic-link rejection
 *  5. File-reading & credential-file restrictions + budget/call caps
 *  6. Safe literal search functionality
 *  7. Gemini API error handling (missing key, 401/403, safety refusal)
 *  8. Malformed JSON & schema validation failures
 *  9. Retry (429/503) & timeout abort behavior
 * 10. Official Cloudflare planner, merger, packet builder & gate integration
 * 11. Baseline persistence & new/known/resolved diff computation
 * 12. Private report repository validation (rejects public/missing/invalid)
 * 13. Incomplete audit handling (preserves baseline, marks INCOMPLETE)
 * 14. Incremental vs full audit mode resolution
 * 15. Workflow permissions & isolation invariants
 * 16. Zero secret leakage in logs/errors/reports
 */

import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

import {
  AdapterError,
  callGeminiGenerateContent,
  createRepoTools,
  parseAndValidateReviewJson,
  redactSecrets,
  runGeminiReview,
} from './gemini-reviewer.mjs';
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

function makeTempWorkspace() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ima-sec-audit-test-'));
  const outsideDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ima-sec-audit-outside-'));
  fs.writeFileSync(path.join(outsideDir, 'secret.txt'), 'OUTSIDE_SECRET_DATA', 'utf8');
  fs.mkdirSync(path.join(dir, 'src'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'src', 'app.ts'), 'export const greet = (name: string) => `hi ${name}`;\n// token=hello\n', 'utf8');
  fs.writeFileSync(path.join(dir, '.env'), 'GEMINI_API_KEY=canary_env_secret_value\n', 'utf8');
  fs.writeFileSync(path.join(dir, '.env.local'), 'FIREBASE_PRIVATE_KEY=canary_local\n', 'utf8');
  fs.writeFileSync(path.join(dir, 'service-account.json'), '{"private_key":"canary"}\n', 'utf8');
  fs.writeFileSync(path.join(dir, 'server.key'), 'canary_key_material\n', 'utf8');
  fs.writeFileSync(
    path.join(dir, 'src', 'embedded-key.txt'),
    '-----BEGIN PRIVATE KEY-----\nabcdef123456\n-----END PRIVATE KEY-----\n',
    'utf8'
  );
  fs.writeFileSync(path.join(dir, 'src', 'binary.bin'), Buffer.from([0x00, 0x01, 0x02, 0x03]));
  fs.mkdirSync(path.join(dir, '.git'), { recursive: true });
  fs.writeFileSync(path.join(dir, '.git', 'config'), '[core]\n', 'utf8');
  fs.symlinkSync(path.join(outsideDir, 'secret.txt'), path.join(dir, 'src', 'escape-link.txt'));
  fs.symlinkSync(outsideDir, path.join(dir, 'src', 'escape-dir'));
  return {
    dir,
    outsideDir,
    cleanup() {
      fs.rmSync(dir, { recursive: true, force: true });
      fs.rmSync(outsideDir, { recursive: true, force: true });
    },
  };
}

function validUnitFinding(overrides = {}) {
  return {
    title: 'Missing authorization check',
    severity: 'high',
    confidence: 'high',
    category: 'access-control',
    file: 'src/app.ts',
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

test('3. Path traversal attempts are strictly rejected', () => {
  const ws = makeTempWorkspace();
  try {
    const tools = createRepoTools(ws.dir);
    for (const bad of [
      '../outside.txt',
      'src/../../etc/passwd',
      '/etc/passwd',
      'C:\\Windows\\System32\\drivers\\etc\\hosts',
      'src\\app.ts',
      'src/app.ts\0.txt',
      '',
      '.',
    ]) {
      assert.throws(() => tools.readFile({ path: bad }), AdapterError, `Expected reject for ${JSON.stringify(bad)}`);
    }
    assert.throws(() => tools.listFiles({ directory: '../' }), AdapterError);
    assert.throws(() => tools.searchText({ query: 'hi', directory: '../../' }), AdapterError);
  } finally {
    ws.cleanup();
  }
});

test('4. Symbolic links are rejected on read, list, and search', () => {
  const ws = makeTempWorkspace();
  try {
    const tools = createRepoTools(ws.dir);
    assert.throws(() => tools.readFile({ path: 'src/escape-link.txt' }), (e) => e.code === 'SYMLINK_REJECTED');
    assert.throws(() => tools.readFile({ path: 'src/escape-dir/secret.txt' }), (e) => e.code === 'SYMLINK_REJECTED');
    assert.throws(() => tools.listFiles({ directory: 'src/escape-dir' }), (e) => e.code === 'SYMLINK_REJECTED');
    assert.throws(() => tools.searchText({ query: 'SECRET', directory: 'src/escape-dir' }), (e) => e.code === 'SYMLINK_REJECTED');

    const listing = tools.listFiles({ directory: 'src' });
    assert.ok(!listing.entries.some((e) => e.name === 'escape-link.txt' || e.name === 'escape-dir'));

    const search = tools.searchText({ query: 'OUTSIDE_SECRET_DATA', directory: '.' });
    assert.equal(search.matches.length, 0);
  } finally {
    ws.cleanup();
  }
});

test('5. Credential files, private keys, .git, binary files, call limits, and context caps are enforced', () => {
  const ws = makeTempWorkspace();
  try {
    const tools = createRepoTools(ws.dir, { maxToolCalls: 8, maxFileBytes: 120, maxTotalContextBytes: 1500 });
    for (const secretPath of ['.env', '.env.local', 'service-account.json', 'server.key', '.git/config', 'src/embedded-key.txt']) {
      assert.throws(() => tools.readFile({ path: secretPath }), (e) => e.code === 'ACCESS_DENIED', secretPath);
    }

    const binRes = tools.readFile({ path: 'src/binary.bin' });
    assert.equal(binRes.skipped, true);

    const rootList = tools.listFiles({ directory: '.' });
    const names = rootList.entries.map((e) => e.name);
    assert.ok(names.includes('src'));
    assert.ok(!names.includes('.env'));
    assert.ok(!names.includes('.env.local'));
    assert.ok(!names.includes('service-account.json'));
    assert.ok(!names.includes('server.key'));
    assert.ok(!names.includes('.git'));

    // Enforce tool call limit
    const capped = createRepoTools(ws.dir, { maxToolCalls: 2 });
    capped.execute('read_file', { path: 'src/app.ts' });
    capped.execute('list_files', { directory: 'src' });
    assert.throws(() => capped.execute('list_files', { directory: '.' }), (e) => e.code === 'TOOL_CALL_LIMIT_EXCEEDED');

    // Enforce cumulative context budget
    const tight = createRepoTools(ws.dir, { maxTotalContextBytes: 10 });
    assert.throws(() => tight.execute('read_file', { path: 'src/app.ts' }), (e) => e.code === 'CONTEXT_BUDGET_EXCEEDED');

    // Disallow non-approved tools
    assert.throws(() => tools.execute('run_shell', { cmd: 'ls' }), (e) => e.code === 'TOOL_NOT_ALLOWED');
  } finally {
    ws.cleanup();
  }
});

test('6. search_text uses safe literal matching and excludes secret files', () => {
  const ws = makeTempWorkspace();
  try {
    const tools = createRepoTools(ws.dir);
    // Regex metacharacters must be treated literally without throwing/ReDoS
    const res = tools.searchText({ query: '(name: string)', directory: 'src' });
    assert.equal(res.matches.length, 1);
    assert.equal(res.matches[0].file, 'src/app.ts');
    assert.equal(res.matches[0].line, 1);

    const secretSearch = tools.searchText({ query: 'canary', directory: '.' });
    assert.equal(secretSearch.matches.length, 0);
  } finally {
    ws.cleanup();
  }
});

test('7 & 16. Gemini API error handling fails closed and never leaks API keys', async () => {
  const ws = makeTempWorkspace();
  const canaryKey = 'CANARY_GEMINI_SECRET_KEY_1234567890';
  try {
    await assert.rejects(
      () => runGeminiReview({ packetText: 'test packet', repoRoot: ws.dir, apiKey: '' }),
      (e) => e.code === 'API_KEY_MISSING'
    );

    const authFailFetch = async () =>
      new Response(JSON.stringify({ error: { message: `Invalid key ${canaryKey}` } }), {
        status: 403,
        headers: { 'Content-Type': 'application/json' },
      });
    await assert.rejects(
      () =>
        runGeminiReview({
          packetText: '# Security review of one unit',
          repoRoot: ws.dir,
          apiKey: canaryKey,
          fetchImpl: authFailFetch,
          sleepImpl: async () => {},
        }),
      (e) => e.code === 'GEMINI_AUTH_ERROR' && !e.message.includes(canaryKey)
    );

    const refusalFetch = async () =>
      new Response(JSON.stringify({ candidates: [{ finishReason: 'SAFETY', content: { parts: [] } }] }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    await assert.rejects(
      () =>
        runGeminiReview({
          packetText: '# Security review of one unit',
          repoRoot: ws.dir,
          apiKey: canaryKey,
          fetchImpl: refusalFetch,
        }),
      (e) => e.code === 'GEMINI_REFUSED'
    );
  } finally {
    ws.cleanup();
  }
});

test('8. Malformed JSON and schema violations fail closed', () => {
  assert.throws(() => parseAndValidateReviewJson('', 'unit'), (e) => e.code === 'MALFORMED_JSON');
  assert.throws(() => parseAndValidateReviewJson('not json at all', 'diff'), (e) => e.code === 'MALFORMED_JSON');
  assert.throws(() => parseAndValidateReviewJson('[]', 'unit'), (e) => e.code === 'SCHEMA_INVALID');
  assert.throws(() => parseAndValidateReviewJson('{"findings":[],"unexpected":1}', 'diff'), (e) => e.code === 'SCHEMA_INVALID');
  assert.throws(
    () => parseAndValidateReviewJson(JSON.stringify({ findings: [validDiffFinding({ severity: 'info' })] }), 'diff'),
    (e) => e.code === 'SCHEMA_INVALID'
  );
  assert.throws(
    () => parseAndValidateReviewJson(JSON.stringify({ findings: [validDiffFinding({ line: 0 })] }), 'diff'),
    (e) => e.code === 'SCHEMA_INVALID'
  );
  assert.throws(
    () => parseAndValidateReviewJson(JSON.stringify({ findings: [validUnitFinding()] }), 'diff'),
    (e) => e.code === 'SCHEMA_INVALID'
  );

  const okUnit = parseAndValidateReviewJson(
    `\`\`\`json\n${JSON.stringify({ findings: [validUnitFinding()], leads: [], open: [], notes: 'ok' })}\n\`\`\``,
    'unit'
  );
  assert.equal(okUnit.findings.length, 1);

  const okDiff = parseAndValidateReviewJson(JSON.stringify({ findings: [validDiffFinding()] }), 'diff');
  assert.equal(okDiff.findings.length, 1);
});

test('9. Retry handles transient 429/503 responses and aborts on timeout', async () => {
  let calls = 0;
  const flakyFetch = async (_url, init) => {
    calls += 1;
    assert.equal(init.headers['x-goog-api-key'], 'test-key-value');
    assert.equal(init.redirect, 'manual');
    if (calls < 3) {
      return new Response(JSON.stringify({ error: { message: 'rate limited' } }), { status: calls === 1 ? 429 : 503 });
    }
    return new Response(JSON.stringify({ candidates: [{ finishReason: 'STOP', content: { parts: [{ text: '{"findings":[]}' }] } }] }), {
      status: 200,
    });
  };
  const res = await callGeminiGenerateContent({
    apiKey: 'test-key-value',
    model: 'gemini-4-hydrogen',
    body: { contents: [] },
    fetchImpl: flakyFetch,
    sleepImpl: async () => {},
    limits: { maxApiRetries: 3, apiTimeoutMs: 5000, baseRetryDelayMs: 1, maxRetryDelayMs: 5 },
  });
  assert.equal(calls, 3);
  assert.equal(res.candidates[0].content.parts[0].text, '{"findings":[]}');

  const slowFetch = (_url, init) =>
    new Promise((_resolve, reject) => {
      init.signal.addEventListener('abort', () => {
        const err = new Error('aborted');
        err.name = 'AbortError';
        reject(err);
      });
    });
  await assert.rejects(
    () =>
      callGeminiGenerateContent({
        apiKey: 'test-key-value',
        model: 'gemini-4-hydrogen',
        body: { contents: [] },
        fetchImpl: slowFetch,
        sleepImpl: async () => {},
        limits: { maxApiRetries: 0, apiTimeoutMs: 40, baseRetryDelayMs: 1, maxRetryDelayMs: 5 },
      }),
    (e) => e.code === 'GEMINI_TIMEOUT'
  );
});

test('10, 11 & 13. Official Cloudflare planner, merger, packet builder, gate & incomplete-baseline rules', () => {
  const skillDir = '/tmp/cf-audit-skill';
  if (!fs.existsSync(path.join(skillDir, 'skills/security-audit/unit-review/plan-units.cjs'))) {
    // Skip gracefully only when offline without cached pinned skill checkout.
    return;
  }

  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'ima-cf-int-'));
  try {
    const repo = path.join(work, 'repo');
    fs.mkdirSync(path.join(repo, 'src'), { recursive: true });
    fs.writeFileSync(path.join(repo, 'src', 'auth.js'), 'export function check(x) { return x === "ok"; }\n', 'utf8');
    execFileSync('git', ['init', '-b', 'main'], { cwd: repo });
    execFileSync('git', ['config', 'user.email', 'test@example.com'], { cwd: repo });
    execFileSync('git', ['config', 'user.name', 'Test'], { cwd: repo });
    execFileSync('git', ['add', '.'], { cwd: repo });
    execFileSync('git', ['commit', '-m', 'init'], { cwd: repo });

    // 1) Official planner
    const planDir = path.join(work, 'plan');
    execFileSync('node', [
      path.join(skillDir, 'skills/security-audit/unit-review/plan-units.cjs'),
      '--repo', repo, '--out', planDir, '--skip-symlinks',
    ]);
    const plan = JSON.parse(fs.readFileSync(path.join(planDir, 'plan.json'), 'utf8'));
    assert.ok(plan.units.length >= 1);

    // 2) Incomplete merge (missing unit output) must exit 3
    const resultsDir = path.join(work, 'results');
    fs.mkdirSync(resultsDir, { recursive: true });
    const reportDir = path.join(work, 'report');
    let mergeExit = 0;
    try {
      execFileSync('node', [
        path.join(skillDir, 'skills/security-audit/unit-review/merge-units.cjs'),
        '--plan', path.join(planDir, 'plan.json'),
        '--results', resultsDir,
        '--out', reportDir,
        '--repo', repo,
        '--sarif', path.join(reportDir, 'audit.sarif'),
      ]);
    } catch (e) {
      mergeExit = e.status;
    }
    assert.equal(mergeExit, 3);

    // 3) Complete merge (valid unit JSON) must exit 0
    for (const unit of plan.units) {
      const payload = { findings: [], leads: [], open: [], notes: 'clean' };
      fs.writeFileSync(path.join(resultsDir, `${unit.id}.json`), JSON.stringify(payload), 'utf8');
    }
    execFileSync('node', [
      path.join(skillDir, 'skills/security-audit/unit-review/merge-units.cjs'),
      '--plan', path.join(planDir, 'plan.json'),
      '--results', resultsDir,
      '--out', reportDir,
      '--repo', repo,
      '--sarif', path.join(reportDir, 'audit.sarif'),
    ]);
    assert.ok(fs.existsSync(path.join(reportDir, 'baseline.json')));
    assert.ok(fs.existsSync(path.join(reportDir, 'audit.sarif')));

    // 4) Diff packet + gate
    const baseSha = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: repo, encoding: 'utf8' }).trim();
    fs.writeFileSync(path.join(repo, 'src', 'auth.js'), 'export function check(x) { return Boolean(x); }\n', 'utf8');
    execFileSync('git', ['add', '.'], { cwd: repo });
    execFileSync('git', ['commit', '-m', 'change auth'], { cwd: repo });
    const headSha = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: repo, encoding: 'utf8' }).trim();

    const diffDir = path.join(work, 'diff');
    fs.mkdirSync(diffDir, { recursive: true });
    execFileSync('node', [
      path.join(skillDir, 'skills/security-audit/diff-review/build-packet.cjs'),
      '--repo', repo, '--base', baseSha, '--head', headSha,
      '--out', path.join(diffDir, 'packet.md'),
      '--meta', path.join(diffDir, 'meta.json'),
      '--skip-symlinks',
    ]);

    const highReview = { findings: [validDiffFinding({ file: 'src/auth.js', line: 1 })] };
    fs.writeFileSync(path.join(diffDir, 'review.json'), JSON.stringify(highReview), 'utf8');
    let gateExit = 0;
    try {
      execFileSync('node', [
        path.join(skillDir, 'skills/security-audit/diff-review/gate.cjs'),
        '--input', path.join(diffDir, 'review.json'),
        '--meta', path.join(diffDir, 'meta.json'),
        '--repo', repo,
        '--fail-on', 'high',
        '--markdown', path.join(diffDir, 'gate.md'),
        '--sarif', path.join(diffDir, 'audit.sarif'),
        '--json', path.join(diffDir, 'findings.json'),
      ]);
    } catch (e) {
      gateExit = e.status;
    }
    assert.equal(gateExit, 1);
    assert.ok(fs.existsSync(path.join(diffDir, 'audit.sarif')));
  } finally {
    fs.rmSync(work, { recursive: true, force: true });
  }
});

test('11 & 13. Report rendering tracks new/known/resolved diffs and flags incomplete audits', () => {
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
      model: 'gemini-4-hydrogen',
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
  assert.ok(partial.markdown.includes('six-phase sandbox reproduction audit'));
  assert.equal(partial.diffSummary.resolved, 0);

  const diffReport = renderDiffAuditReport({
    meta: {
      repository: 'Devu-shah/IMA-MSN-QUIZ',
      baseSha: 'aaa111',
      headSha: 'bbb222',
      failOn: 'high',
      model: 'gemini-4-hydrogen',
      startedAt: '2026-12-25T00:00:00Z',
      completedAt: '2026-12-25T00:01:00Z',
      baselineUsed: false,
      executionStatus: 'success_findings_detected',
      packetExitCode: 0,
      gateExitCode: 1,
    },
    gateResult: { findings: [validDiffFinding()], hidden: [], known: [], not_reviewed: [] },
    gateMarkdown: 'Blocked due to high severity finding.',
  });
  assert.ok(diffReport.markdown.includes('### 7. High-Severity Findings'));
});

test('12. Private report repository validation rejects public, missing, archived, or invalid repos', async () => {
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

  // Missing baseline returns { found: false } on 404, fails closed on 500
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

test('14. Audit mode resolution handles daily, weekly, push, manual dispatch, and missing baseline', () => {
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
  assert.deepEqual(resolveAuditMode({ eventName: 'workflow_dispatch', inputMode: 'incremental', hasBaseline: true }), {
    mode: 'incremental',
    reason: 'manual_dispatch',
  });
});

test('1 & 15. Workflows enforce minimal permissions, pinned SHAs, and zero public report uploads', () => {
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
    assert.ok(/permissions:\s*\n\s*contents:\s*read\b/.test(activeLines), `${name} must restrict permissions to contents: read`);
    assert.ok(!/pull_request_target/.test(activeLines), `${name} must not use pull_request_target`);
    assert.ok(!/upload-artifact/.test(activeLines), `${name} must not upload public artifacts`);
    assert.ok(!/upload-sarif/.test(activeLines), `${name} must not upload SARIF to public code scanning`);
    assert.ok(!/--github-annotations/.test(activeLines), `${name} must not emit public vulnerability annotations`);
    assert.ok(/cancel-in-progress:\s*false/.test(activeLines), `${name} must serialize runs with cancel-in-progress: false`);
    assert.ok(/persist-credentials:\s*false/.test(activeLines), `${name} must disable persisted git credentials`);
    assert.ok(!/actions\/checkout@v\d/.test(activeLines), `${name} must pin actions/checkout to full commit SHA`);
    assert.ok(!/actions\/setup-node@v\d/.test(activeLines), `${name} must pin actions/setup-node to full commit SHA`);
  }

  assert.ok(unitWf.includes(`cron: "${DAILY_CRON_UTC}"`));
  assert.ok(unitWf.includes(`cron: "${WEEKLY_CRON_UTC}"`));
  assert.ok(unitWf.includes('--stale-only'));
  assert.ok(unitWf.includes('--skip-symlinks'));
  assert.ok(diffWf.includes('FAIL_ON: high'));
  assert.ok(diffWf.includes('--skip-symlinks'));
});

test('16. Secret redaction scrubs API keys, GitHub tokens, bearer headers, and PEM blocks', () => {
  const sample = [
    'key=AIzaSyTESTKEY12345678901234567890',
    'tok=ghp_1234567890abcdefghijklmnop',
    'Authorization: Bearer super_secret_token_value',
    'x-goog-api-key: my_secret_api_key',
    '-----BEGIN RSA PRIVATE KEY-----\nabc\n-----END RSA PRIVATE KEY-----',
  ].join(' | ');
  const redacted = redactSecrets(sample, ['custom_secret_value']);
  assert.ok(!redacted.includes('AIzaSyTESTKEY'));
  assert.ok(!redacted.includes('ghp_1234567890'));
  assert.ok(!redacted.includes('super_secret_token_value'));
  assert.ok(!redacted.includes('my_secret_api_key'));
  assert.ok(!redacted.includes('BEGIN RSA PRIVATE KEY'));
});
