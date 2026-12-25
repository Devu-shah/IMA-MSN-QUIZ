#!/usr/bin/env node
/**
 * Private GitHub report repository verifier, baseline fetcher, and atomic writer.
 *
 * Security guarantees:
 * - Verifies destination repository exists AND has private === true BEFORE
 *   reading or writing any security report or baseline.
 * - Fails closed if destination is missing, public, archived, or unreachable.
 * - Passes authentication strictly via HTTP Authorization headers or env-scoped
 *   git config (never in URLs, CLI arguments, .git/config, or logs).
 * - Never overwrites unit-review/latest/baseline.json on partial or failed runs.
 * - Uses non-force git pushes to prevent silent concurrent baseline corruption.
 */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import { redactSecrets } from './redact.mjs';

const GITHUB_API_BASE = 'https://api.github.com';
const REPO_SLUG_RE = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;
const SAFE_RUN_SLUG_RE = /^[A-Za-z0-9._-]+$/;

export class ReportsStoreError extends Error {
  constructor(message, code = 'REPORTS_STORE_ERROR', exitCode = 1) {
    super(message);
    this.name = 'ReportsStoreError';
    this.code = code;
    this.exitCode = exitCode;
  }
}

export function validateRepoSlug(repo) {
  if (typeof repo !== 'string' || !REPO_SLUG_RE.test(repo.trim())) {
    throw new ReportsStoreError(
      'SECURITY_REPORTS_REPO must be in "owner/repo" format with safe characters.',
      'INVALID_REPO_SLUG',
      2
    );
  }
  const clean = repo.trim();
  const [owner, name] = clean.split('/');
  if (owner === '.' || owner === '..' || name === '.' || name === '..') {
    throw new ReportsStoreError('Invalid repository slug.', 'INVALID_REPO_SLUG', 2);
  }
  return clean;
}

export async function verifyPrivateRepo({
  repo,
  token,
  fetchImpl = globalThis.fetch,
  timeoutMs = 20_000,
}) {
  const cleanRepo = validateRepoSlug(repo);
  if (!token || typeof token !== 'string' || !token.trim()) {
    throw new ReportsStoreError(
      'Missing required secret SECURITY_REPORTS_TOKEN.',
      'TOKEN_MISSING',
      2
    );
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  let res;
  try {
    res = await fetchImpl(`${GITHUB_API_BASE}/repos/${cleanRepo}`, {
      method: 'GET',
      headers: {
        Authorization: `Bearer ${token}`,
        Accept: 'application/vnd.github+json',
        'X-GitHub-Api-Version': '2022-11-28',
        'User-Agent': 'ima-msn-security-audit',
      },
      signal: controller.signal,
      redirect: 'manual',
    });
  } catch (err) {
    const isAbort = err?.name === 'AbortError';
    throw new ReportsStoreError(
      isAbort ? 'Timed out verifying private reports repository.' : 'Network error verifying private reports repository.',
      isAbort ? 'VERIFY_TIMEOUT' : 'VERIFY_NETWORK_ERROR'
    );
  } finally {
    clearTimeout(timer);
  }

  if (res.status === 404) {
    throw new ReportsStoreError(
      `Private reports repository "${cleanRepo}" was not found or token lacks access.`,
      'REPO_NOT_FOUND'
    );
  }
  if (res.status === 401 || res.status === 403) {
    throw new ReportsStoreError(
      `Access denied (HTTP ${res.status}) while verifying reports repository "${cleanRepo}".`,
      'REPO_AUTH_FAILED'
    );
  }
  if (!res.ok) {
    throw new ReportsStoreError(
      `Failed to verify reports repository "${cleanRepo}" (HTTP ${res.status}).`,
      'REPO_VERIFY_FAILED'
    );
  }

  const data = await res.json().catch(() => {
    throw new ReportsStoreError('Invalid JSON received from GitHub repository metadata API.', 'BAD_RESPONSE');
  });

  if (data?.private !== true) {
    throw new ReportsStoreError(
      `REFUSED: Reports repository "${cleanRepo}" is NOT private. Security reports must never be stored in a public repository.`,
      'REPO_NOT_PRIVATE'
    );
  }
  if (data?.archived === true) {
    throw new ReportsStoreError(
      `Reports repository "${cleanRepo}" is archived and cannot accept new reports.`,
      'REPO_ARCHIVED'
    );
  }
  if (data?.permissions && data.permissions.push === false) {
    throw new ReportsStoreError(
      `SECURITY_REPORTS_TOKEN does not have write/push permission on "${cleanRepo}".`,
      'REPO_READ_ONLY'
    );
  }

  return {
    repo: cleanRepo,
    defaultBranch: typeof data.default_branch === 'string' && data.default_branch.trim()
      ? data.default_branch.trim()
      : 'main',
    isPrivate: true,
    empty: data?.size === 0,
  };
}

export async function fetchBaseline({
  repo,
  token,
  outPath,
  baselineRepoPath = 'unit-review/latest/baseline.json',
  fetchImpl = globalThis.fetch,
  timeoutMs = 30_000,
}) {
  const verified = await verifyPrivateRepo({ repo, token, fetchImpl, timeoutMs });
  const encodedPath = baselineRepoPath
    .split('/')
    .map((seg) => encodeURIComponent(seg))
    .join('/');

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  let res;
  try {
    res = await fetchImpl(
      `${GITHUB_API_BASE}/repos/${verified.repo}/contents/${encodedPath}?ref=${encodeURIComponent(verified.defaultBranch)}`,
      {
        method: 'GET',
        headers: {
          Authorization: `Bearer ${token}`,
          Accept: 'application/vnd.github+json',
          'X-GitHub-Api-Version': '2022-11-28',
          'User-Agent': 'ima-msn-security-audit',
        },
        signal: controller.signal,
        redirect: 'manual',
      }
    );
  } catch (err) {
    const isAbort = err?.name === 'AbortError';
    throw new ReportsStoreError(
      isAbort ? 'Timed out fetching baseline from private repository.' : 'Network error fetching baseline from private repository.',
      'BASELINE_RETRIEVAL_FAILURE'
    );
  } finally {
    clearTimeout(timer);
  }

  if (res.status === 404) {
    return { found: false, reason: 'not_found' };
  }
  if (!res.ok) {
    throw new ReportsStoreError(
      `Baseline retrieval failed with HTTP ${res.status}.`,
      'BASELINE_RETRIEVAL_FAILURE'
    );
  }

  const data = await res.json().catch(() => {
    throw new ReportsStoreError('Baseline metadata response was not valid JSON.', 'BASELINE_RETRIEVAL_FAILURE');
  });

  let rawText = '';
  if (typeof data?.content === 'string' && data.encoding === 'base64') {
    rawText = Buffer.from(data.content.replace(/\s+/g, ''), 'base64').toString('utf8');
  } else if (typeof data?.sha === 'string' && /^[0-9a-f]{40}$/i.test(data.sha)) {
    // Handle files larger than 1 MB via Git Blob API.
    const blobRes = await fetchImpl(`${GITHUB_API_BASE}/repos/${verified.repo}/git/blobs/${data.sha}`, {
      method: 'GET',
      headers: {
        Authorization: `Bearer ${token}`,
        Accept: 'application/vnd.github+json',
        'X-GitHub-Api-Version': '2022-11-28',
        'User-Agent': 'ima-msn-security-audit',
      },
      redirect: 'manual',
    });
    if (!blobRes.ok) {
      throw new ReportsStoreError(`Baseline blob retrieval failed with HTTP ${blobRes.status}.`, 'BASELINE_RETRIEVAL_FAILURE');
    }
    const blobData = await blobRes.json();
    rawText = Buffer.from(String(blobData.content || '').replace(/\s+/g, ''), 'base64').toString('utf8');
  } else {
    throw new ReportsStoreError('Baseline file payload format was unrecognized.', 'BASELINE_RETRIEVAL_FAILURE');
  }

  let parsed;
  try {
    parsed = JSON.parse(rawText);
  } catch {
    throw new ReportsStoreError('Stored baseline.json is corrupted / invalid JSON.', 'BASELINE_CORRUPTED');
  }
  if (!parsed || typeof parsed !== 'object' || !Array.isArray(parsed.findings)) {
    throw new ReportsStoreError('Stored baseline.json does not match expected schema.', 'BASELINE_CORRUPTED');
  }

  fs.mkdirSync(path.dirname(path.resolve(outPath)), { recursive: true });
  fs.writeFileSync(outPath, rawText, 'utf8');
  return { found: true, commit: parsed.commit || null, findingsCount: parsed.findings.length };
}

function buildGitAuthEnv(token) {
  const basic = Buffer.from(`x-access-token:${token}`, 'utf8').toString('base64');
  return {
    ...process.env,
    GIT_TERMINAL_PROMPT: '0',
    GIT_CONFIG_COUNT: '1',
    GIT_CONFIG_KEY_0: 'http.https://github.com/.extraheader',
    GIT_CONFIG_VALUE_0: `AUTHORIZATION: basic ${basic}`,
  };
}

function runGit(cwd, args, env) {
  try {
    return execFileSync('git', args, {
      cwd,
      env,
      stdio: ['ignore', 'pipe', 'pipe'],
      encoding: 'utf8',
    });
  } catch (err) {
    const safeErr = redactSecrets(err?.stderr || err?.message || 'git command failed', [
      process.env.SECURITY_REPORTS_TOKEN || '',
      process.env.SECURITY_AUDIT_AGENT_TOKEN || '',
    ]);
    throw new ReportsStoreError(`Git operation failed: ${safeErr.slice(0, 240)}`, 'GIT_STORE_FAILED');
  }
}

function copyIfExists(src, dest) {
  if (!src || !fs.existsSync(src)) return false;
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  fs.copyFileSync(src, dest);
  return true;
}

export function buildRunSlug({ timestamp, commitSha, runId }) {
  const ts = String(timestamp || new Date().toISOString()).replace(/[:.]/g, '-').replace(/Z$/, 'Z');
  const sha = String(commitSha || 'unknown').replace(/[^a-fA-F0-9]/g, '').slice(0, 12) || 'nosha';
  const id = String(runId || 'local').replace(/[^A-Za-z0-9_-]/g, '').slice(0, 24) || 'local';
  const slug = `${ts}-${sha}-${id}`;
  if (!SAFE_RUN_SLUG_RE.test(slug)) {
    throw new ReportsStoreError('Generated run slug contains unsafe characters.', 'INVALID_RUN_SLUG');
  }
  return slug;
}

export async function saveReportsToPrivateRepo({
  repo,
  token,
  kind, // 'unit-review' | 'diff-review'
  runSlug,
  updateLatest = false,
  updateBaseline = false,
  files = {}, // { 'report.md': '/path', 'findings.json': '/path', ... }
  metadataPath,
  commitMessage,
  fetchImpl = globalThis.fetch,
}) {
  if (kind !== 'unit-review' && kind !== 'diff-review') {
    throw new ReportsStoreError(`Invalid report kind: ${kind}`, 'INVALID_KIND', 2);
  }
  if (!SAFE_RUN_SLUG_RE.test(runSlug)) {
    throw new ReportsStoreError('Unsafe run slug.', 'INVALID_RUN_SLUG', 2);
  }

  const verified = await verifyPrivateRepo({ repo, token, fetchImpl });
  const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'ima-sec-reports-'));
  const gitEnv = buildGitAuthEnv(token);
  const remoteUrl = `https://github.com/${verified.repo}.git`;

  try {
    let cloned = false;
    try {
      runGit(tempRoot, ['clone', '--depth', '1', '--branch', verified.defaultBranch, remoteUrl, 'repo'], gitEnv);
      cloned = true;
    } catch {
      // Handle empty repository initialization cleanly.
      const repoDir = path.join(tempRoot, 'repo');
      fs.mkdirSync(repoDir, { recursive: true });
      runGit(repoDir, ['init', '-b', verified.defaultBranch], gitEnv);
      runGit(repoDir, ['remote', 'add', 'origin', remoteUrl], gitEnv);
    }

    const repoDir = path.join(tempRoot, 'repo');
    runGit(repoDir, ['config', 'user.name', 'ima-msn-security-audit[bot]'], gitEnv);
    runGit(repoDir, ['config', 'user.email', 'security-audit@users.noreply.github.com'], gitEnv);

    if (!cloned && !fs.existsSync(path.join(repoDir, 'README.md'))) {
      fs.writeFileSync(
        path.join(repoDir, 'README.md'),
        '# IMA MSN Security Reports (Private)\n\nAutomated security audit reports, baselines, and SARIF outputs stored exclusively in this private repository.\n',
        'utf8'
      );
    }

    const bucket = updateLatest ? 'history' : 'incomplete';
    const archiveDir = path.join(repoDir, kind, bucket, runSlug);
    const latestDir = path.join(repoDir, kind, 'latest');
    const runRecordPath = path.join(repoDir, kind, 'runs', `${runSlug}.json`);

    let copiedCount = 0;
    for (const [destName, srcPath] of Object.entries(files)) {
      if (!srcPath || !fs.existsSync(srcPath)) continue;
      if (!/^[A-Za-z0-9._-]+$/.test(destName)) {
        throw new ReportsStoreError(`Unsafe report file name: ${destName}`, 'INVALID_FILENAME', 2);
      }
      copyIfExists(srcPath, path.join(archiveDir, destName));
      copiedCount += 1;

      if (updateLatest) {
        if (destName === 'baseline.json' && !updateBaseline) {
          continue;
        }
        copyIfExists(srcPath, path.join(latestDir, destName));
      }
    }

    if (metadataPath && fs.existsSync(metadataPath)) {
      copyIfExists(metadataPath, runRecordPath);
      copyIfExists(metadataPath, path.join(archiveDir, 'metadata.json'));
      if (updateLatest) {
        copyIfExists(metadataPath, path.join(latestDir, 'metadata.json'));
      }
    }

    if (copiedCount === 0 && !metadataPath) {
      throw new ReportsStoreError('No report files were available to store.', 'NO_REPORT_FILES');
    }

    runGit(repoDir, ['add', '-A'], gitEnv);
    const status = runGit(repoDir, ['status', '--porcelain'], gitEnv).trim();
    if (!status) {
      return { committed: false, repo: verified.repo, archivePath: `${kind}/${bucket}/${runSlug}` };
    }

    runGit(repoDir, ['commit', '-m', commitMessage || `chore(security-audit): record ${kind} ${runSlug}`], gitEnv);

    // Bounded non-force push retry; refuse to overwrite concurrent baseline changes.
    for (let attempt = 0; attempt < 2; attempt += 1) {
      try {
        runGit(repoDir, ['push', 'origin', verified.defaultBranch], gitEnv);
        return {
          committed: true,
          repo: verified.repo,
          branch: verified.defaultBranch,
          archivePath: `${kind}/${bucket}/${runSlug}`,
          baselineUpdated: updateLatest && updateBaseline,
        };
      } catch (pushErr) {
        if (attempt === 1) throw pushErr;
        if (!cloned) throw pushErr;
        runGit(repoDir, ['pull', '--rebase', 'origin', verified.defaultBranch], gitEnv);
      }
    }
    throw new ReportsStoreError('Failed to push reports to private repository.', 'PUSH_FAILED');
  } finally {
    fs.rmSync(tempRoot, { recursive: true, force: true });
  }
}

function parseCli(argv) {
  const command = argv[0];
  const opts = {};
  for (let i = 1; i < argv.length; i += 1) {
    const a = argv[i];
    if (a.startsWith('--') && argv[i + 1] !== undefined) {
      opts[a.slice(2)] = argv[++i];
    }
  }
  return { command, opts };
}

async function main() {
  const repo = process.env.SECURITY_REPORTS_REPO || '';
  const token = process.env.SECURITY_REPORTS_TOKEN || '';
  try {
    const { command, opts } = parseCli(process.argv.slice(2));
    if (command === 'verify') {
      const info = await verifyPrivateRepo({ repo, token });
      process.stdout.write(`${JSON.stringify({ ok: true, repo: info.repo, private: info.isPrivate, defaultBranch: info.defaultBranch })}\n`);
    } else if (command === 'fetch-baseline') {
      const res = await fetchBaseline({
        repo,
        token,
        outPath: opts.out,
      });
      process.stdout.write(`${JSON.stringify(res)}\n`);
    } else if (command === 'save-unit-review') {
      const files = {};
      for (const [key, destName] of [
        ['report', 'report.md'],
        ['official-report', 'official-report.md'],
        ['findings', 'findings.json'],
        ['baseline', 'baseline.json'],
        ['sarif', 'audit.sarif'],
      ]) {
        if (opts[key]) files[destName] = opts[key];
      }
      const slug = buildRunSlug({
        timestamp: opts.timestamp,
        commitSha: opts.commit,
        runId: opts['run-id'],
      });
      const updateLatest = opts.complete === 'true';
      const updateBaseline = opts['update-baseline'] === 'true';
      const saved = await saveReportsToPrivateRepo({
        repo,
        token,
        kind: 'unit-review',
        runSlug: slug,
        updateLatest,
        updateBaseline,
        files,
        metadataPath: opts.metadata,
        commitMessage: `security-audit(unit): ${updateLatest ? 'complete' : 'incomplete'} run ${slug}`,
      });
      process.stdout.write(`${JSON.stringify(saved)}\n`);
    } else if (command === 'save-diff-review') {
      const files = {};
      for (const [key, destName] of [
        ['report', 'report.md'],
        ['findings', 'findings.json'],
        ['sarif', 'audit.sarif'],
      ]) {
        if (opts[key]) files[destName] = opts[key];
      }
      const slug = buildRunSlug({
        timestamp: opts.timestamp,
        commitSha: opts.commit,
        runId: opts['run-id'],
      });
      const updateLatest = opts.complete === 'true';
      const saved = await saveReportsToPrivateRepo({
        repo,
        token,
        kind: 'diff-review',
        runSlug: slug,
        updateLatest,
        updateBaseline: false,
        files,
        metadataPath: opts.metadata,
        commitMessage: `security-audit(diff): ${updateLatest ? 'complete' : 'incomplete'} run ${slug}`,
      });
      process.stdout.write(`${JSON.stringify(saved)}\n`);
    } else {
      throw new ReportsStoreError(
        'Usage: reports-store.mjs <verify|fetch-baseline|save-unit-review|save-diff-review> [options]',
        'USAGE_ERROR',
        2
      );
    }
  } catch (err) {
    const code = err instanceof ReportsStoreError ? err.code : 'REPORTS_STORE_ERROR';
    const exitCode = err instanceof ReportsStoreError ? err.exitCode : 1;
    const msg = redactSecrets(err?.message || 'Private reports store operation failed.', [
      token,
      process.env.SECURITY_AUDIT_AGENT_TOKEN || '',
    ]);
    process.stderr.write(`[reports-store] ${code}: ${msg}\n`);
    process.exit(exitCode);
  }
}

const isEntrypoint = process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;
if (isEntrypoint) {
  main();
}
