# Vendored Cloudflare Security Audit Skill

This directory contains an unmodified, version-controlled copy of the official
Cloudflare Security Audit Skill:

- **Upstream Repository**: `https://github.com/cloudflare/security-audit-skill`
- **Pinned Commit SHA**: `ff8913ca900023b4b50b7d0db54fb9c321d7d29f`
- **Licence**: MIT (preserved in `LICENSE` alongside copyright notices)
- **Provenance & Checksums**: `UPSTREAM.json` (SHA-256 of every vendored file)
- **Local Modifications**: None — do not edit files inside `skills/security-audit/` directly.

## Layout

- `LICENSE` — Original upstream MIT licence (`Copyright (c) 2025-2026 Cloudflare, Inc.`).
- `UPSTREAM.json` — Machine-readable provenance, exact commit SHA, integration date, file count, and SHA-256 manifest.
- `skills/security-audit/` — Complete upstream skill directory (all 85 files: instructions, schemas, templates, framework defaults, attack-class definitions, scripts, delegation runners, dependency scanners, and tests).

## Why `vendor/`

The upstream planner (`unit-review/plan-units.cjs`) and diff packet builder
(`diff-review/build-packet.cjs`) automatically treat `vendor/` as vendored
third-party code and exclude it from target security scans. This lets the skill
live inside the repository at an immutable, reviewable version without being
audited as application code or requiring an external mutable branch fetch.

## Explicit Update Procedure

Never point CI workflows at a mutable branch (such as `main`). To upgrade:

1. Select a new reviewed full 40-character commit SHA from `https://github.com/cloudflare/security-audit-skill`.
2. In a temporary directory outside this repository:
   ```bash
   git clone --filter=blob:none --no-checkout https://github.com/cloudflare/security-audit-skill.git /tmp/cf-audit-update
   git -C /tmp/cf-audit-update checkout --detach <NEW_FULL_SHA>
   ```
3. Review the upstream diff carefully (especially scripts executed in CI, `prompt-parts.md`, `diff-review/`, `unit-review/`, and `delegate/`).
4. Replace `vendor/cloudflare-security-audit-skill/LICENSE` and `vendor/cloudflare-security-audit-skill/skills/security-audit/`, regenerate `UPSTREAM.json` with the new SHA, integration date, and SHA-256 checksums, and commit the change in a dedicated pull request.
5. Run all upstream and project validation checks before merging:
   ```bash
   npm run test:security-skill
   npm run test:security-audit
   ```
6. Delete the temporary directory `/tmp/cf-audit-update`.
