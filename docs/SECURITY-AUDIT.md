# Security Auditing & Anti-Reverse-Engineering Architecture

IMA-MSN-QUIZ uses the **official vendored Cloudflare Security Audit Skill**
directly — without maintaining a custom Gemini reviewer fork.

- **Upstream Repository**: `https://github.com/cloudflare/security-audit-skill`
- **Pinned Commit SHA**: `ff8913ca900023b4b50b7d0db54fb9c321d7d29f`
- **Vendored Location**: `vendor/cloudflare-security-audit-skill/` (complete unmodified `skills/security-audit/` directory, all 85 files, MIT `LICENSE`, SHA-256 manifest in `UPSTREAM.json`)
- **Threat Model (Draft)**: `THREAT-MODEL.md` (requires owner review/approval before treating as authoritative)
- **Private Report Store**: `Devu-shah/IMA-MSN-SECURITY-REPORTS`

The custom `scripts/security-audit/gemini-reviewer.mjs` adapter has been **retired and deleted**.

---

## Execution Modes (Important Distinction)

### Mode A — Local / Interactive Coding-Agent Execution (Full Upstream Skill)

The complete upstream workflow (full unit review, second check, cross-unit pass, `advise.cjs` additional passes, incremental baseline updates, diff review, final reports, and SARIF) requires a **coding-agent harness with read-only sub-agent support** (see `vendor/cloudflare-security-audit-skill/skills/security-audit/DELEGATION.md`).

Supported harnesses in upstream `delegate/run-agents.cjs`: `opencode`, `claude`, `codex`, `agy`, `copilot`, or a custom read-only `command` wrapper. Note that the **Google AI Studio Build environment cannot execute upstream's isolated multi-sub-agent harness**, so full multi-agent audits must be run locally or in a supported agent environment.

#### Complete Unit Audit (with baseline generation)
```bash
SKILL_DIR="vendor/cloudflare-security-audit-skill/skills/security-audit"
OUT="/tmp/ima-security-audit"

# 1. Plan all eligible units (respects THREAT-MODEL.md; skips vendor/ automatically)
node "$SKILL_DIR/unit-review/plan-units.cjs" --repo . --out "$OUT/plan" --skip-symlinks

# 2. Self-test harness isolation, then run read-only unit reviewers
node "$SKILL_DIR/delegate/run-agents.cjs" --harness <HARNESS> --self-test --yes \
  --replies "$OUT/results" --repo . --model "<MODEL>"
node "$SKILL_DIR/delegate/run-agents.cjs" --harness <HARNESS> --packets "$OUT/plan/packets" \
  --replies "$OUT/results" --repo . --marker "=== REVIEW DATA ===" --model "<MODEL>" --parallel 4

# 3. Optional ranked second unit pass (high-stakes changes)
node "$SKILL_DIR/advise.cjs" --repo . --second-pass "$OUT/report/findings.json" --plan "$OUT/plan/plan.json"

# 4. Merge unit replies, generate baseline.json, findings.json, report.md, audit.sarif
node "$SKILL_DIR/unit-review/merge-units.cjs" \
  --plan "$OUT/plan/plan.json" --results "$OUT/results" \
  --out "$OUT/report" --repo . --sarif "$OUT/report/audit.sarif"

# 5. Follow upstream UNIT-REVIEW.md for Second Check & Cross-Unit pass, then:
node "$SKILL_DIR/unit-review/final-report.cjs" --out "$OUT" --repo .
```

#### Incremental Unit Audit (against last valid baseline)
```bash
node "$SKILL_DIR/unit-review/plan-units.cjs" \
  --repo . --out "$OUT/plan" --baseline "$BASELINE_JSON" --stale-only --skip-symlinks
# Exit 10 means all units are current; still run merge-units.cjs with --baseline to roll forward.
node "$SKILL_DIR/unit-review/merge-units.cjs" \
  --plan "$OUT/plan/plan.json" --results "$OUT/results" \
  --baseline "$BASELINE_JSON" --out "$OUT/report" --repo . --sarif "$OUT/report/audit.sarif"
```

#### Pull Request / Commit-Range Diff Review
```bash
node "$SKILL_DIR/diff-review/build-packet.cjs" \
  --repo . --base "$BASE_SHA" --head "$HEAD_SHA" \
  --baseline "$BASELINE_JSON" \
  --out "$OUT/packet.md" --meta "$OUT/meta.json" --max-diff-bytes 160000 --skip-symlinks
# Feed $OUT/packet.md to a read-only agent; save raw JSON reply to $OUT/review-output.txt
node "$SKILL_DIR/diff-review/gate.cjs" \
  --input "$OUT/review-output.txt" --meta "$OUT/meta.json" --repo . \
  --fail-on high --markdown "$OUT/gate.md" --sarif "$OUT/audit.sarif" --json "$OUT/findings.json"
```

### Mode B — Automated GitHub Actions Execution (CI)

- Both `.github/workflows/security-unit-review.yml` and `.github/workflows/security-diff-review.yml` execute the **vendored** upstream scripts directly after verifying every file's SHA-256 against `UPSTREAM.json`.
- By default, **no model/agent runner is configured in CI**. When `SECURITY_AUDIT_AGENT_CMD` is unset:
  - Unit review still runs `plan-units.cjs`, writes an `INCOMPLETE` report with status `reviewer_unconfigured` to the private repository, **preserves the previous valid `unit-review/latest/baseline.json`**, and exits non-zero (fail-closed).
  - Diff review still runs `build-packet.cjs` and `gate.cjs` on an empty output (exit `2`, fail-closed), archives the incomplete record privately, and exits non-zero.
  - **An incomplete or unconfigured review is never reported as clean.**
- To enable automated CI reviewing later, configure a **verified read-only headless coding-agent CLI** (with no shell/write/network tools — see `DELEGATION.md`) via the `SECURITY_AUDIT_AGENT_CMD` variable and pass its provider credential via `SECURITY_AUDIT_AGENT_TOKEN`. Only pass trusted maintainer-defined commands in `SECURITY_AUDIT_AGENT_CMD`.
- No detailed vulnerability reports, SARIF files, packets, or annotations are ever uploaded to the public repository.

---

## GitHub Secrets & Variables

### Active Secrets
| Name | Purpose |
| --- | --- |
| `SECURITY_REPORTS_TOKEN` | Fine-grained PAT (`Metadata: read`, `Contents: write`) scoped **only** to `Devu-shah/IMA-MSN-SECURITY-REPORTS`. |
| `SECURITY_AUDIT_AGENT_TOKEN` *(optional)* | Credential for an external read-only coding-agent CLI when enabling automated CI reviews. Exposed only to the review step. |

### Active Variables
| Name | Default | Purpose |
| --- | --- | --- |
| `SECURITY_REPORTS_REPO` | `Devu-shah/IMA-MSN-SECURITY-REPORTS` | Private destination repository (`owner/repo`). Workflows fail closed if missing, public, archived, or unreachable. |
| `SECURITY_AUDIT_AGENT_CMD` *(optional)* | `""` | Trusted headless read-only coding-agent CLI reading packet on stdin and writing JSON reply on stdout. |
| `SECURITY_AUDIT_MODEL` *(optional)* | `external-agent-unconfigured` | Label recorded in report metadata / `--model`. |

### Obsolete Secrets & Variables (Safe to Remove)
- `GEMINI_API_KEY` *(secret)* — **no longer used** by security workflows after retiring `gemini-reviewer.mjs`.
- `GEMINI_MODEL` *(variable)* — **no longer used**; replaced by optional `SECURITY_AUDIT_MODEL`.

---

## Updating the Vendored Skill Safely

See `vendor/cloudflare-security-audit-skill/README.md` for the full explicit, SHA-pinned update procedure. Always review upstream diffs and run both `npm run test:security-skill` and `npm run test:security-audit` in a dedicated PR before merging.

---

## Anti-Reverse-Engineering Layer & Limitations

Implemented in `worker/src/security/reconGuard.ts`, wired into `worker/src/router.ts`, and complemented by `build.sourcemap: false` in `vite.config.ts`:

- **Decoy API endpoints**: Safe monitored routes (`/api/admin/export-all`, `/api/admin/keys`, `/api/question-bank/export`, `/api/answer-keys`, `/api/internal/secrets`, `/api/debug/env`, `/.env`, etc.) that never touch real data or privileged logic and return generic `401`/`404` responses matching ordinary router errors.
- **Synthetic server-side canary IDs**: Non-credential resource IDs (`quiz_canary_nc_0000`, `qbank_canary_0000`, `reg_canary_0000`, `user_canary_0000`). No fake secrets are ever placed in frontend code.
- **Enumeration & scraping detection**: Bounded per-isolate 10-minute sliding windows hash client IPs (`SHA-256` 12-hex prefix — raw IPs are never logged), detect repeated undocumented `404` probes (`≥ 8` distinct paths), correlated decoy/canary hits, and high-cardinality resource scraping (`≥ 20` distinct IDs). Soft `429` throttling triggers only above sustained reconnaissance thresholds (`≥ 25` suspicious events). Weak or isolated signals **never** auto-ban accounts.
- **Sanitized structured logging & audit correlation**: Emits `[security-recon]` JSON without raw IPs, tokens, passwords, mobile numbers, query strings, request bodies, or quiz answers. Cooldown-capped `audit_logs` writes protect Firestore quota (at most 1 write per client hash and event type per 10 minutes).
- **Documented limitations**:
  - Frontend minification, `sourcemap: false`, and copy/selection deterrents **do NOT prevent reverse engineering**. Anything delivered to a browser can ultimately be inspected.
  - Per-isolate Worker memory counters reset on isolate recycle and are not shared across global Cloudflare PoPs (paid Durable Objects/KV intentionally avoided to remain on the Free Plan). Layer Cloudflare Dashboard WAF rate-limiting rules for global IP throttling.
  - Real asset protection relies on server-side Firebase token verification, RBAC, Firestore security rules, server-authoritative grading/timers, AES-256-GCM/HMAC mobile PII encryption, and data minimization.
