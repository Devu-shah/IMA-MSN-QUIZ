#!/usr/bin/env node
/**
 * Renders comprehensive, human-readable Markdown security audit reports and
 * structured metadata JSON from Cloudflare security-audit-skill outputs.
 *
 * Also provides pure helpers for schedule/mode resolution and finding diffs
 * (newly discovered, previously known, resolved).
 */

import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { redactSecrets } from './redact.mjs';

export const PINNED_SKILL_SHA = 'ff8913ca900023b4b50b7d0db54fb9c321d7d29f';
export const DAILY_CRON_UTC = '30 18 * * *';
export const WEEKLY_CRON_UTC = '30 21 * * 6';

export function resolveAuditMode({ eventName = '', schedule = '', inputMode = 'incremental', hasBaseline = false } = {}) {
  if (!hasBaseline) {
    return { mode: 'full', reason: 'missing_baseline' };
  }
  if (eventName === 'schedule' && schedule === WEEKLY_CRON_UTC) {
    return { mode: 'full', reason: 'weekly_comprehensive_schedule' };
  }
  if (eventName === 'schedule' && schedule === DAILY_CRON_UTC) {
    return { mode: 'incremental', reason: 'daily_incremental_schedule' };
  }
  if (eventName === 'push') {
    return { mode: 'incremental', reason: 'push_to_main' };
  }
  if (eventName === 'workflow_dispatch') {
    return {
      mode: inputMode === 'full' ? 'full' : 'incremental',
      reason: 'manual_dispatch',
    };
  }
  return { mode: 'full', reason: 'default_full' };
}

function safeMd(value, maxLen = 1500) {
  const redacted = redactSecrets(String(value ?? ''), [
    process.env.SECURITY_AUDIT_AGENT_TOKEN || '',
    process.env.SECURITY_REPORTS_TOKEN || '',
  ]);
  return redacted
    .replace(/\r?\n/g, ' ')
    .replace(/`/g, "'")
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .slice(0, maxLen)
    .trim();
}

function findingKey(f) {
  if (f && typeof f.id === 'string' && f.id.trim()) return f.id.trim();
  const file = String(f?.file || '').trim().toLowerCase();
  const line = Number.isInteger(f?.line) ? f.line : 0;
  const cat = String(f?.category || '').trim().toLowerCase();
  const title = String(f?.title || '').trim().toLowerCase();
  return `${file}:${line}:${cat}:${title}`;
}

export function computeFindingDiff(currentFindings = [], previousFindings = []) {
  const prevByKey = new Map();
  for (const prev of Array.isArray(previousFindings) ? previousFindings : []) {
    prevByKey.set(findingKey(prev), prev);
  }
  const seenPrevKeys = new Set();
  const newlyDiscovered = [];
  const previouslyKnown = [];

  for (const cur of Array.isArray(currentFindings) ? currentFindings : []) {
    const k = findingKey(cur);
    if (prevByKey.has(k)) {
      seenPrevKeys.add(k);
      previouslyKnown.push(cur);
    } else {
      newlyDiscovered.push(cur);
    }
  }

  const resolved = [];
  for (const [k, prev] of prevByKey.entries()) {
    if (!seenPrevKeys.has(k)) {
      resolved.push(prev);
    }
  }

  return { newlyDiscovered, previouslyKnown, resolved };
}

function classifyVerificationBucket(f) {
  const verdict = f?.check?.verdict;
  if (verdict === 'confirmed') return 'confirmed';
  if (verdict === 'refuted' || verdict === 'not-security') return 'false_positive';
  if (verdict === 'primitive' || verdict === 'unclear' || f?.holds_if) return 'unverified';
  return 'potential';
}

function renderFindingBlock(f, index) {
  const bucket = classifyVerificationBucket(f);
  const bucketLabel =
    bucket === 'confirmed'
      ? 'Confirmed vulnerability'
      : bucket === 'false_positive'
        ? 'False positive / refuted'
        : bucket === 'unverified'
          ? 'Unverified / conditional finding'
          : 'Potential vulnerability (static review — not executed)';
  const lines = [
    `#### ${index}. ${safeMd(f.title, 200)}`,
    '',
    `- **ID**: \`${safeMd(f.id || 'N/A', 64)}\``,
    `- **Classification**: ${bucketLabel}`,
    `- **Severity**: \`${safeMd(f.severity || 'unknown', 20)}\``,
    `- **Confidence Level**: \`${safeMd(f.confidence || 'unknown', 20)}\``,
    ...(f.change ? [`- **Change Type**: \`${safeMd(f.change, 24)}\``] : []),
    `- **Category**: \`${safeMd(f.category || 'uncategorised', 80)}\`${f.cwe ? ` (${safeMd(f.cwe, 24)})` : ''}`,
    `- **Evidence & Affected Location**: \`${safeMd(f.file || 'unknown', 300)}:${Number.isInteger(f.line) ? f.line : '?'}\``,
    ...(f.attacker ? [`- **Attacker / Precondition**: ${safeMd(f.attacker, 600)}`] : []),
    ...(f.path ? [`- **Attack Scenario / Path**: ${safeMd(f.path, 900)}`] : []),
    ...(f.missing_control ? [`- **Missing or Weak Control**: ${safeMd(f.missing_control, 700)}`] : []),
    `- **Impact**: ${safeMd(f.impact || 'Not specified', 900)}`,
    ...(f.fix ? [`- **Recommended Remediation**: ${safeMd(f.fix, 900)}`] : []),
    ...(f.holds_if ? [`- **Condition / Unverified Fact**: ${safeMd(f.holds_if, 600)}`] : []),
    ...(f.check?.reason ? [`- **Second-Check Verdict**: \`${safeMd(f.check.verdict, 32)}\` — ${safeMd(f.check.reason, 500)}`] : []),
    '',
  ];
  return lines.join('\n');
}

function renderSeveritySection(title, findings, emptyText) {
  const lines = [title, ''];
  if (!findings.length) {
    lines.push(emptyText, '');
    return lines.join('\n');
  }
  findings.forEach((f, idx) => {
    lines.push(renderFindingBlock(f, idx + 1));
  });
  return lines.join('\n');
}

function renderShortFindingList(findings, emptyText) {
  if (!findings.length) return `${emptyText}\n`;
  return (
    findings
      .map(
        (f) =>
          `- **${safeMd(f.severity || 'unknown', 20).toUpperCase()}** — ${safeMd(f.title, 180)} (\`${safeMd(f.file || 'unknown', 240)}:${Number.isInteger(f.line) ? f.line : '?'}\`, id: \`${safeMd(f.id || 'N/A', 64)}\`)`
      )
      .join('\n') + '\n'
  );
}

export function renderUnitAuditReport({
  meta,
  result,
  previousFindings = [],
}) {
  const findings = Array.isArray(result?.findings) ? result.findings : [];
  const units = Array.isArray(result?.units) ? result.units : [];
  const failedUnits = units.filter((u) => u.status === 'failed' || u.status === 'missing');
  const reviewedUnits = units.filter((u) => u.status === 'reviewed' || u.status === 'ok');
  const carriedUnits = units.filter((u) => u.status === 'current' || u.status === 'carried');
  const leads = Array.isArray(result?.leads) ? result.leads : [];
  const openItems = Array.isArray(result?.open) ? result.open : [];
  const incomplete = failedUnits.length > 0 || meta.executionStatus === 'partial' || meta.executionStatus === 'failed';

  const activeFindings = findings.filter((f) => classifyVerificationBucket(f) !== 'false_positive');
  const falsePositives = findings.filter((f) => classifyVerificationBucket(f) === 'false_positive');

  const bySev = (sev) => activeFindings.filter((f) => String(f.severity).toLowerCase() === sev);
  const critical = bySev('critical');
  const high = bySev('high');
  const medium = bySev('medium');
  const low = bySev('low');
  const informational = [...leads, ...openItems];

  const diff = computeFindingDiff(activeFindings, previousFindings);
  const totalFiles = result?.summary?.files ?? (Array.isArray(meta.filesCount) ? 0 : meta.filesCount ?? 'See baseline.json');
  const coveragePct =
    units.length > 0
      ? `${Math.round(((units.length - failedUnits.length) / units.length) * 100)}% (${units.length - failedUnits.length}/${units.length} units)`
      : meta.planExitCode === 10
        ? '100% (all units current against previous baseline)'
        : 'Unknown';

  const lines = [
    `# IMA MSN Security Unit Audit Report${incomplete ? ' (INCOMPLETE)' : ''}`,
    '',
    ...(incomplete
      ? [
          '> **WARNING: This audit is INCOMPLETE or FAILED.** It must NOT be interpreted as a clean security bill of health. The previous valid baseline has been preserved.',
          '',
        ]
      : []),
    '## 1. Audit Metadata',
    '',
    `- **Repository**: \`${safeMd(meta.repository, 160)}\``,
    `- **Audit Type**: Unit Review (\`cloudflare/security-audit-skill\`, pinned \`${PINNED_SKILL_SHA}\`)`,
    `- **Audit Mode**: \`${safeMd(meta.mode, 32)}\` (${safeMd(meta.modeReason, 80)})`,
    `- **Trigger**: \`${safeMd(meta.eventName, 40)}\``,
    `- **Model**: \`${safeMd(meta.model, 80)}\``,
    `- **Started (UTC)**: \`${safeMd(meta.startedAt, 64)}\``,
    `- **Completed (UTC)**: \`${safeMd(meta.completedAt, 64)}\``,
    `- **Workflow Run ID**: \`${safeMd(meta.runId || 'local', 64)}\``,
    `- **Previous Baseline Used**: ${meta.baselineUsed ? 'Yes' : 'No (initial full audit)'}`,
    `- **Baseline Updated**: ${meta.baselineUpdated ? 'Yes' : 'No (preserved previous valid baseline)'}`,
    '',
    '## 2. Commit SHA Audited',
    '',
    `- **Commit SHA**: \`${safeMd(meta.commitSha || 'unknown', 64)}\``,
    '',
    '## 3. Audit Coverage',
    '',
    `- **Unit Coverage**: ${coveragePct}`,
    `- **Coverage Status**: ${incomplete ? 'Incomplete audit coverage — failed or skipped units require re-review.' : 'All planned units processed.'}`,
    '',
    '## 4. Total Files and Units Reviewed',
    '',
    `- **Total Eligible Files**: \`${safeMd(String(totalFiles), 32)}\``,
    `- **Total Units Planned**: \`${units.length}\``,
    `- **Units Newly Reviewed**: \`${reviewedUnits.length}\``,
    `- **Units Carried Forward (Unchanged)**: \`${carriedUnits.length}\``,
    `- **Units Failed / Not Reviewed**: \`${failedUnits.length}\``,
    '',
    '## 5. Units Not Reviewed',
    '',
    ...(failedUnits.length === 0
      ? ['None — every planned unit produced a valid schema-checked review output.', '']
      : [
          ...failedUnits.map(
            (u) =>
              `- \`${safeMd(u.id, 80)}\` — Reason: ${safeMd(u.error || u.reason || 'no usable output', 300)}`
          ),
          '',
        ]),
    '## 6–9. Findings by Severity',
    '',
    `- **Confirmed Vulnerabilities**: ${activeFindings.filter((f) => classifyVerificationBucket(f) === 'confirmed').length}`,
    `- **Potential Vulnerabilities (static AI review)**: ${activeFindings.filter((f) => classifyVerificationBucket(f) === 'potential').length}`,
    `- **Unverified / Conditional Findings**: ${activeFindings.filter((f) => classifyVerificationBucket(f) === 'unverified').length}`,
    `- **False Positives / Refuted**: ${falsePositives.length}`,
    '',
    renderSeveritySection('### 6. Critical Findings', critical, 'No critical findings reported in reviewed units.'),
    renderSeveritySection('### 7. High-Severity Findings', high, 'No high-severity findings reported in reviewed units.'),
    renderSeveritySection('### 8. Medium-Severity Findings', medium, 'No medium-severity findings reported in reviewed units.'),
    renderSeveritySection('### 9. Low-Severity Findings', low, 'No low-severity findings reported in reviewed units.'),
    '### 10. Informational Findings (Cross-Unit Leads & Open Unverified Items)',
    '',
    ...(informational.length === 0
      ? ['No cross-unit leads or open conditional items recorded.', '']
      : [
          ...leads.map(
            (l) => `- **Lead**: \`${safeMd(l.file, 260)}:${l.line || '?'}\` — ${safeMd(l.question, 500)}`
          ),
          ...openItems.map(
            (o) =>
              `- **Unverified Open Item**: \`${safeMd(o.file, 260)}:${o.line || '?'}\` — Claim: ${safeMd(o.claim, 400)} | Decides: ${safeMd(o.decides, 300)} | Inspect: ${safeMd(o.look, 200)}`
          ),
          '',
        ]),
    '## 11. Newly Discovered Vulnerabilities',
    '',
    renderShortFindingList(diff.newlyDiscovered, 'No newly discovered vulnerabilities compared to previous baseline.'),
    '',
    '## 12. Previously Known Vulnerabilities',
    '',
    renderShortFindingList(diff.previouslyKnown, 'No previously known vulnerabilities carried forward.'),
    '',
    '## 13. Resolved Vulnerabilities',
    '',
    incomplete
      ? '> Note: Because this audit is incomplete, absence of a prior finding must NOT be treated as confirmed remediation until all failed units pass review.\n'
      : renderShortFindingList(diff.resolved, 'No previously baselined vulnerabilities were resolved in this run.'),
    '',
    ...(falsePositives.length
      ? [
          '### False Positives / Refuted Entries',
          '',
          renderShortFindingList(falsePositives, 'None.'),
          '',
        ]
      : []),
    '## 14–17. Evidence, Attack Scenarios, Remediation & Confidence Details',
    '',
    'Detailed evidence locations, attacker preconditions, attack scenarios, impacts, recommended remediations, and confidence levels are recorded inline inside Sections 6–9 above and in `findings.json` / `audit.sarif`.',
    '',
    '## 18. Audit Execution Status',
    '',
    `- **Status**: \`${safeMd(meta.executionStatus, 64)}\``,
    `- **Planner Exit Code**: \`${meta.planExitCode ?? 'N/A'}\``,
    `- **Merger Exit Code**: \`${meta.mergeExitCode ?? 'N/A'}\``,
    `- **Reviewer Failures**: \`${meta.reviewerFailures ?? 0}\``,
    '',
    '## 19. Limitations and Areas Requiring Manual Verification',
    '',
    '- This automated **unit review** performs static, read-only inspection only via the vendored official Cloudflare Security Audit Skill.',
    '- It does **NOT** execute repository code, run dynamic exploit tests, or perform Cloudflare\'s full six-phase sandbox reproduction audit.',
    '- Findings without an independent runtime proof are **potential** or **unverified** vulnerabilities and require human verification before remediation.',
    '- Secret-bearing files (`.env*`, private keys, service-account JSON files, `.dev.vars`) and symbolic links are intentionally excluded from agent context.',
    '- If no external coding-agent runner is configured in CI (`SECURITY_AUDIT_AGENT_CMD`), the workflow produces planner metadata and marks the audit **INCOMPLETE** rather than passing.',
    '- CodeQL, GitHub Secret Scanning, dependency scanning, linting, unit tests, and manual review of Firebase security rules and Cloudflare Worker authorization remain mandatory companion layers.',
    '- No automated fixes or deployments are performed by this workflow.',
    '',
  ];

  return {
    markdown: lines.join('\n'),
    diffSummary: {
      totalActive: activeFindings.length,
      critical: critical.length,
      high: high.length,
      medium: medium.length,
      low: low.length,
      informational: informational.length,
      falsePositives: falsePositives.length,
      newlyDiscovered: diff.newlyDiscovered.length,
      previouslyKnown: diff.previouslyKnown.length,
      resolved: incomplete ? 0 : diff.resolved.length,
    },
  };
}

export function renderDiffAuditReport({ meta, gateResult = {}, gateMarkdown = '' }) {
  const findings = Array.isArray(gateResult?.findings) ? gateResult.findings : [];
  const hidden = Array.isArray(gateResult?.hidden) ? gateResult.hidden : [];
  const known = Array.isArray(gateResult?.known) ? gateResult.known : [];
  const notReviewed = Array.isArray(gateResult?.not_reviewed) ? gateResult.not_reviewed : [];
  const incomplete = meta.executionStatus === 'partial' || meta.executionStatus === 'failed' || meta.gateExitCode === 2 || meta.gateExitCode === 4;

  const bySev = (sev) => findings.filter((f) => String(f.severity).toLowerCase() === sev);
  const critical = bySev('critical');
  const high = bySev('high');
  const medium = bySev('medium');
  const low = bySev('low');

  const lines = [
    `# IMA MSN Security Diff Review Report${incomplete ? ' (INCOMPLETE)' : ''}`,
    '',
    ...(incomplete
      ? [
          '> **WARNING: This diff review is INCOMPLETE or FAILED.** Do NOT treat this change as cleared.',
          '',
        ]
      : []),
    '## 1. Audit Metadata',
    '',
    `- **Repository**: \`${safeMd(meta.repository, 160)}\``,
    `- **Audit Type**: Diff Review (\`cloudflare/security-audit-skill\`, pinned \`${PINNED_SKILL_SHA}\`)`,
    `- **Blocking Threshold**: \`${safeMd(meta.failOn || 'high', 24)}\``,
    `- **Model**: \`${safeMd(meta.model, 80)}\``,
    `- **Started (UTC)**: \`${safeMd(meta.startedAt, 64)}\``,
    `- **Completed (UTC)**: \`${safeMd(meta.completedAt, 64)}\``,
    `- **Workflow Run ID**: \`${safeMd(meta.runId || 'local', 64)}\``,
    `- **Previous Baseline Used**: ${meta.baselineUsed ? 'Yes' : 'No'}`,
    '',
    '## 2. Commit SHA Audited',
    '',
    `- **Base SHA**: \`${safeMd(meta.baseSha || 'unknown', 64)}\``,
    `- **Head SHA**: \`${safeMd(meta.headSha || 'unknown', 64)}\``,
    '',
    '## 3. Audit Coverage & Execution Status',
    '',
    `- **Execution Status**: \`${safeMd(meta.executionStatus, 64)}\``,
    `- **Packet Exit Code**: \`${meta.packetExitCode ?? 'N/A'}\``,
    `- **Gate Exit Code**: \`${meta.gateExitCode ?? 'N/A'}\``,
    `- **Not Reviewed Entries**: ${notReviewed.length}`,
    '',
    ...(notReviewed.length
      ? ['### 5. Items Not Reviewed', '', ...notReviewed.map((x) => `- ${safeMd(x, 400)}`), '']
      : []),
    '## 6–10. Findings by Severity',
    '',
    renderSeveritySection('### 6. Critical Findings', critical, 'No critical findings introduced by this diff.'),
    renderSeveritySection('### 7. High-Severity Findings', high, 'No high-severity findings introduced by this diff.'),
    renderSeveritySection('### 8. Medium-Severity Findings', medium, 'No medium-severity findings introduced by this diff.'),
    renderSeveritySection('### 9. Low-Severity Findings', low, 'No low-severity findings introduced by this diff.'),
    '### 10. Informational / Hidden Low-Confidence Findings',
    '',
    hidden.length
      ? renderShortFindingList(hidden, 'None.')
      : 'No low-confidence hidden findings recorded.',
    '',
    '## 12. Previously Known Baseline Findings Matched',
    '',
    known.length
      ? known.map((id) => `- \`${safeMd(id, 80)}\``).join('\n')
      : 'No pre-existing baseline findings were matched in this diff.',
    '',
    '## 18. Official Cloudflare Gate Output',
    '',
    gateMarkdown ? redactSecrets(gateMarkdown, [process.env.SECURITY_AUDIT_AGENT_TOKEN || '', process.env.SECURITY_REPORTS_TOKEN || '']) : '_No gate markdown generated._',
    '',
    '## 19. Limitations and Areas Requiring Manual Verification',
    '',
    '- Diff review performs static, read-only AI inspection of a single commit range and does NOT execute code or perform the six-phase sandbox reproduction audit.',
    '- All findings must be reviewed by a human maintainer before changing production code, Firebase rules, or Cloudflare Worker deployments.',
    '- Blocking annotations are intentionally suppressed on the public repository; full details reside solely in this private repository.',
    '',
  ];

  return {
    markdown: lines.join('\n'),
    diffSummary: {
      totalActive: findings.length,
      critical: critical.length,
      high: high.length,
      medium: medium.length,
      low: low.length,
      informational: hidden.length,
      known: known.length,
      notReviewed: notReviewed.length,
    },
  };
}

function readJsonIfExists(filePath, fallback = null) {
  if (!filePath || !fs.existsSync(filePath)) return fallback;
  return JSON.parse(fs.readFileSync(filePath, 'utf8'));
}

function parseCli(argv) {
  const opts = {};
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i];
    if (a.startsWith('--') && argv[i + 1] !== undefined) {
      opts[a.slice(2)] = argv[++i];
    }
  }
  return opts;
}

function main() {
  const opts = parseCli(process.argv.slice(2));
  const type = opts.type;
  if (type === 'unit') {
    const meta = readJsonIfExists(opts.meta, {});
    const result = readJsonIfExists(opts.findings, { findings: [], units: [] });
    const prevBaseline = readJsonIfExists(opts['prev-baseline'], null);
    const previousFindings = Array.isArray(prevBaseline?.findings) ? prevBaseline.findings : [];
    const { markdown, diffSummary } = renderUnitAuditReport({ meta, result, previousFindings });
    fs.mkdirSync(path.dirname(path.resolve(opts.out)), { recursive: true });
    fs.writeFileSync(opts.out, markdown, 'utf8');
    if (opts['meta-out']) {
      fs.writeFileSync(
        opts['meta-out'],
        JSON.stringify({ ...meta, summary: diffSummary, skillSha: PINNED_SKILL_SHA }, null, 2) + '\n',
        'utf8'
      );
    }
  } else if (type === 'diff') {
    const meta = readJsonIfExists(opts.meta, {});
    const gateResult = readJsonIfExists(opts.findings, { findings: [] });
    const gateMarkdown = opts['gate-markdown'] && fs.existsSync(opts['gate-markdown'])
      ? fs.readFileSync(opts['gate-markdown'], 'utf8')
      : '';
    const { markdown, diffSummary } = renderDiffAuditReport({ meta, gateResult, gateMarkdown });
    fs.mkdirSync(path.dirname(path.resolve(opts.out)), { recursive: true });
    fs.writeFileSync(opts.out, markdown, 'utf8');
    if (opts['meta-out']) {
      fs.writeFileSync(
        opts['meta-out'],
        JSON.stringify({ ...meta, summary: diffSummary, skillSha: PINNED_SKILL_SHA }, null, 2) + '\n',
        'utf8'
      );
    }
  } else {
    process.stderr.write('[render-report] Expected --type unit or --type diff\n');
    process.exit(2);
  }
}

const isEntrypoint = process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;
if (isEntrypoint) {
  main();
}
