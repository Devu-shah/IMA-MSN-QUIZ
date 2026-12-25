# Automated Security Auditing (Cloudflare Security Audit Skill + Gemini)

This repository includes an independent, automated static security auditing system built on:

1. **Cloudflare Security Audit Skill** (`https://github.com/cloudflare/security-audit-skill`), pinned to immutable commit SHA `ff8913ca900023b4b50b7d0db54fb9c321d7d29f` (2026-12-17).
2. **Google Gemini REST API** (`generateContent`) via a zero-dependency standalone Node.js adapter (`scripts/security-audit/gemini-reviewer.mjs`).
3. **GitHub Actions** as the scheduler and orchestrator (completely decoupled from `deploy-all.yml`).
4. **Private GitHub Report Repository** (`Devu-shah/IMA-MSN-SECURITY-REPORTS`) for all reports, baselines, SARIF files, and incomplete audit records.

---

## Architecture

- **Unit Review Workflow** (`.github/workflows/security-unit-review.yml`)
  - Uses Cloudflare's official `unit-review/plan-units.cjs` (`--skip-symlinks`) and `unit-review/merge-units.cjs`.
  - Feeds each unit packet to `scripts/security-audit/gemini-reviewer.mjs` with bounded concurrency (`UNIT_JOBS=2`) and per-unit timeouts (`UNIT_TIMEOUT=900s`).
  - Renders a comprehensive Markdown report via `scripts/security-audit/render-report.mjs`.
  - Archives all outputs exclusively inside `Devu-shah/IMA-MSN-SECURITY-REPORTS` via `scripts/security-audit/reports-store.mjs`.
- **Diff Review Workflow** (`.github/workflows/security-diff-review.yml`)
  - Triggers on pushes to `main` (and manual `workflow_dispatch`).
  - Never uses `pull_request_target` and never exposes secrets to forked pull requests.
  - Uses Cloudflare's official `diff-review/build-packet.cjs` (`--skip-symlinks`) and `diff-review/gate.cjs` (`--fail-on high`).
  - Suppresses `--github-annotations` so vulnerability details are never printed on the public repository.
- **Gemini Reviewer Adapter** (`scripts/security-audit/gemini-reviewer.mjs`)
  - Standalone Node.js ESM script using built-in `fetch` and `x-goog-api-key` header (no extra SDK dependency).
  - Exposes exactly three read-only local repository tools to Gemini:
    - `read_file(path)`
    - `list_files(directory)`
    - `search_text(query, directory)`
  - Strictly blocks directory traversal (`..`), absolute paths, symbolic links, binary files, `.env*`, `.dev.vars*`, private keys, and service-account/credential files.
  - Treats all source code, comments, READMEs, and packet contents as **untrusted data**.
  - Enforces strict file-size, context-budget, tool-call, API-timeout, retry, and wall-time limits.
  - Fails closed on missing keys, API errors, timeouts, safety refusals, truncation, malformed JSON, or schema mismatches.
- **Retention of Existing Security Layers**
  - Existing workflows (`deploy-all.yml`, `deploy-worker.yml`, `backend-health-check.yml`), ESLint Firestore rules checks, CodeQL, GitHub Secret Scanning, and dependency scanning remain untouched. The AI audit is an **additional** defensive layer and does not automatically modify code, rules, or deployments.

---

## Required GitHub Secrets and Variables

Configure these in **Settings → Secrets and variables → Actions** on `Devu-shah/IMA-MSN-QUIZ`:

### Secrets
| Name | Purpose |
| --- | --- |
| `GEMINI_API_KEY` | Official Google Gemini API key used by `gemini-reviewer.mjs` (sent via `x-goog-api-key` header only). |
| `SECURITY_REPORTS_TOKEN` | Fine-grained GitHub Personal Access Token (PAT) with **Contents: Read and write** and **Metadata: Read-only** scoped **only** to `Devu-shah/IMA-MSN-SECURITY-REPORTS`. |

### Variables
| Name | Default | Purpose |
| --- | --- | --- |
| `GEMINI_MODEL` | `gemini-4-hydrogen` | Gemini model ID passed to the `generateContent` endpoint. For maximum security-reasoning depth on a paid tier key, you can set `gemini-4-carbon`. Do not use deprecated models (`gemini-1.5-*`, `gemini-2.0-*`, `gemini-pro`). |
| `SECURITY_REPORTS_REPO` | `Devu-shah/IMA-MSN-SECURITY-REPORTS` | Destination private repository (`owner/repo`). Workflows fail closed if missing, unreachable, archived, or public. |

---

## Private Report Repository Setup

1. Create a **Private** GitHub repository named **`Devu-shah/IMA-MSN-SECURITY-REPORTS`**.
   - Confirm Visibility is set to **Private** (never Public or Internal if external users have access).
   - Enable branch protection or rulesets preventing force-pushes and deletion on `main`.
2. Create a fine-grained PAT (`SECURITY_REPORTS_TOKEN`) owned by the repository maintainer:
   - **Resource owner**: `Devu-shah`
   - **Repository access**: *Only select repositories* → `IMA-MSN-SECURITY-REPORTS`
   - **Permissions**:
     - `Metadata`: Read-only
     - `Contents`: Read and write
   - Set an expiration policy and calendar reminder for rotation.
3. Add the PAT as the `SECURITY_REPORTS_TOKEN` secret on `Devu-shah/IMA-MSN-QUIZ`.

### Storage Layout Inside `Devu-shah/IMA-MSN-SECURITY-REPORTS`
```text
unit-review/
  latest/                # Updated ONLY when merge exits 0 (complete audit)
    baseline.json
    findings.json
    report.md            # Comprehensive 19-section report
    official-report.md   # Raw output from Cloudflare merge-units.cjs
    audit.sarif
    metadata.json
  history/<timestamp>-<sha>-<runId>/   # Complete historical snapshots
  incomplete/<timestamp>-<sha>-<runId>/ # Partial or failed runs (never overwrites latest/baseline.json)
  runs/<timestamp>-<sha>-<runId>.json   # Run execution metadata & status

diff-review/
  latest/                # report.md, findings.json, audit.sarif, metadata.json
  history/<timestamp>-<sha>-<runId>/
  incomplete/<timestamp>-<sha>-<runId>/
  runs/<timestamp>-<sha>-<runId>.json
```

---

## Audit Schedules

All GitHub Actions cron expressions are in **UTC**:

| Workflow | Schedule (UTC) | Equivalent IST | Mode |
| --- | --- | --- | --- |
| `security-unit-review.yml` | `30 18 * * *` | `00:00 IST` daily | Incremental (`--stale-only` against last valid baseline) |
| `security-unit-review.yml` | `30 21 * * 6` | `03:00 IST` Sunday | Full comprehensive audit (every eligible unit) |
| `security-unit-review.yml` | Push to `main` | On push | Incremental (`--stale-only`) |
| `security-diff-review.yml` | Push to `main` | On push | Diff review (`before..head`, `--fail-on high`) |

If no previous valid baseline exists in `Devu-shah/IMA-MSN-SECURITY-REPORTS`, the unit review automatically performs an initial **full** audit.

---

## Manual Audit Instructions

1. Open **Actions** in `Devu-shah/IMA-MSN-QUIZ`.
2. Select **Security Unit Review (Cloudflare Skill + Gemini)** → **Run workflow**:
   - Choose `incremental` to re-audit changed/stale units only.
   - Choose `full` to audit every eligible unit and build a fresh baseline.
3. For a specific commit range, select **Security Diff Review (Cloudflare Skill + Gemini)** → **Run workflow**:
   - Provide `base_ref` and `head_ref` commit SHAs or refs.

To run the local adapter tests:
```bash
npm run test:security-audit
```

---

## Interpreting Execution Status & Findings

### Workflow Statuses
- **`success_no_new_findings`**: All planned units (or diff) completed cleanly with zero reported findings.
- **`success_findings_detected`**: Audit completed cleanly and findings were saved to the private repository (diff review fails its gate if any finding meets or exceeds `high` severity).
- **`partial`**: One or more units failed or produced unusable output (Cloudflare merger exit `3`). **The previous valid `baseline.json` is preserved** and partial outputs are stored under `unit-review/incomplete/`.
- **`gemini_api_failure`**: Gemini requests failed across all units or during diff review.
- **`baseline_retrieval_failure`**: Could not fetch the previous baseline from the private repo (auth/network error, not initial missing-file 404).
- **`report_storage_failure`**: Private repo verification failed (missing, public, archived, or token lacking push access) or push failed.
- **`failed`**: Planner, merger, packet builder, or gate encountered a fatal error.

### Finding Classifications
- **Confirmed vulnerability**: Independently verified (e.g. second-check verdict `confirmed` or manual reproduction).
- **Potential vulnerability**: Static AI-assisted finding grounded in code inspection but **not dynamically executed**.
- **Unverified / conditional finding**: Items in `open` or findings carrying a `holds_if` precondition outside inspected context.
- **False positive / refuted**: Entries marked `refuted` or `not-security` after review.
- **Incomplete audit coverage**: Units listed under **Units Not Reviewed** or partial diff packets (`gate.cjs` exit `4`). Never treat incomplete coverage as clean.

---

## Recovering From Failed or Incomplete Runs

1. Check the sanitized **Workflow Run Summary** in GitHub Actions to identify the failure class (`gemini_api_failure`, `partial`, `baseline_retrieval_failure`, `report_storage_failure`, or `failed`).
2. Confirm `Devu-shah/IMA-MSN-SECURITY-REPORTS` is still private and `SECURITY_REPORTS_TOKEN` has not expired.
3. Verify `GEMINI_API_KEY` quota/billing and that `GEMINI_MODEL` is a valid active model.
4. For `partial` runs, inspect `unit-review/incomplete/<runSlug>/report.md` in the private repository to see which units failed. Because the prior valid `unit-review/latest/baseline.json` was preserved, simply re-run the workflow manually (or wait for the next scheduled run) to re-audit the missed units.
5. Never delete or manually fake `baseline.json` to silence a failed run.

---

## Updating the Pinned Cloudflare Skill Version

1. Inspect the latest commit on `https://github.com/cloudflare/security-audit-skill` and review upstream changes (especially `plan-units.cjs`, `merge-units.cjs`, `build-packet.cjs`, `gate.cjs`, and schemas).
2. Resolve the full 40-character immutable commit SHA (never use `main` or floating tags).
3. Update `SKILL_REF` in both:
   - `.github/workflows/security-unit-review.yml`
   - `.github/workflows/security-diff-review.yml`
   And update `PINNED_SKILL_SHA` in `scripts/security-audit/render-report.mjs`.
4. Run `npm run test:security-audit` against a local checkout of that exact commit SHA before merging.

---

## Limitations of AI-Based Security Auditing

- **Static Review Only**: The unit-review and diff-review workflows perform static, read-only code inspection. They do **not** execute repository code, run exploits, or execute Cloudflare's full **six-phase sandbox reproduction audit**.
- **False Positives & Negatives**: Gemini can miss subtle logic bugs, cross-service misconfigurations, or race conditions, and can occasionally report non-exploitable issues. All findings require human triage.
- **Context & Exclusion Boundaries**: Secret-bearing files (`.env*`, private keys, service-account JSONs), binary files, oversized files, and symbolic links are excluded from AI context by design.
- **No Automatic Remediation**: This pipeline never commits fixes, alters Firestore rules, or deploys changes automatically.

---

## Current Repository Security Posture Review

A read-only review of the repository's existing security controls shows:

- **Strong existing safeguards**:
  - `deploy-all.yml`, `deploy-worker.yml`, and `backend-health-check.yml` all declare minimal `permissions: contents: read`.
  - Firestore rules (`firestore.rules` / `firebase/firestore.rules`) use default-deny (`allow read, write: if false`), strict RBAC, verified super-admin email checks, and server-side Worker authority for exams, live grading, and team edits.
  - Cloudflare Worker enforces Firebase ID token verification, strict CORS allowlisting, RS256 OAuth2 service-account authentication, and path/URL allowlisting.
  - Secret files (`.env*`, `worker/.dev.vars`) are excluded via `.gitignore`.
- **Recommended manual GitHub repository settings (outside repo files)**:
  - **Branch protection on `main`**: Require pull requests, status checks (`Validate and Build`), disallow force pushes, and disallow branch deletions.
  - **Action pinning**: Existing deploy workflows (`deploy-all.yml`, `deploy-worker.yml`) still reference floating tags (`@v4`, `@v0`); consider pinning those to immutable commit SHAs in a dedicated maintenance PR.
  - **CodeQL & Secret Scanning**: Confirm GitHub CodeQL, Secret Scanning with push protection, and Dependabot alerts remain enabled in **Settings → Code security and analysis**.
  - **Firebase API key restriction**: Keep HTTP referrer and API restrictions enabled in Google Cloud Console for the public Firebase browser key.
  - **Deployment isolation**: Do **not** make `deploy-all.yml` depend on `security-unit-review.yml` or `security-diff-review.yml`; production deploys remain independent.
