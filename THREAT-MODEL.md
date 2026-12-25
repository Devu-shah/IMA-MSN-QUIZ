# Threat model: IMA-MSN-QUIZ
<!-- threat-model-format: 1 -->

> **STATUS: DRAFT** — Generated from repository source on 2026-12-25. Not owner-approved.
> Statements marked `(assumed)` and items in **Open questions for owner** require owner confirmation before treating this file as authoritative.

## System

IMA-MSN-QUIZ is an internet-exposed national medical student quiz platform built with React + Vite on Firebase Hosting, Firebase Authentication, Cloud Firestore (named database `ai-studio-imamsnnationalco-8676cee7-b2d6-4360-a0ce-bbae1ccf5204`), and a zero-dependency Cloudflare Worker API (`ima-msn-quiz-api`, Free Plan, no KV/D1/DO). Operated by IMA MSN National Council 2026 maintainers `(assumed)`. Non-shipping paths: `vendor/`, `scripts/security-audit/`, `worker/tests/`, `shared/*.test.ts`, `docs/`, `.github/`.

## Principals

- P1 Unauthenticated visitor: Internet user without Firebase Auth token. Controls: HTTP requests, paths, headers, Origin, contact form body, decoy/probe requests. Trusted for: reading public `/api/team`, `/health`, submitting `/api/contact`.
- P2 Participant (`PARTICIPANT`): Signed-in student. Controls: own profile edits (non-PII fields), quiz registration consent, exam/live answer payloads, integrity event telemetry, appeals, own mobile PII encrypt/update/masked/reveal. Trusted for: own records only.
- P3 Quiz Master (`QUIZ_MASTER`): Appointed host assigned per quiz via `assignedQuizMasterIds`. Controls: questions, answer keys, question bank items, live host actions, result preparation, appeal resolution, masked CSV exports for assigned quizzes. Trusted for: assigned quizzes only; denied mobile PII reveal/lookup/export.
- P4 State-scoped Admin (`ADMIN` with `adminStateScope` set): Controls: admin dashboard actions and mobile PII reveal/lookup/batch-decrypt restricted to matching participant state. Note: non-PII admin scope isolation is `(assumed)` — see owner questions.
- P5 Global / National Admin (`ADMIN` with `adminStateScope` unset): Controls: quiz lifecycle, user management, team directory, contact review, report approval/publication, full-mobile CSV export (audit-logged). Trusted for: operational administration, except PII migration and `adminStateScope` edits.
- P6 Super Admin (`email_verified == true` and `email == 'devanshshah768@gmail.com'`): Controls: all P5 operations plus `/api/pii/mobile/migrate` and `adminStateScope` changes in `firestore.rules`. No separate `CONTENT_EDITOR` role exists in code `(owner check required)`.
- P7 Automated CI / Deployment pipeline: GitHub Actions workflows with `CLOUDFLARE_API_TOKEN`, `FIREBASE_SERVICE_ACCOUNT`, `WORKER_HEALTH_CHECK_SECRET`, and `SECURITY_REPORTS_TOKEN`. Trusted for: build, deploy, secret sync, and private security report storage.

## Assets

- A1 Student PII & mobile numbers: AES-256-GCM ciphertext, HMAC-SHA256 lookup digests, `phone_index`, contact messages, registration records. Loss: privacy breach, harassment, regulatory harm.
- A2 Cryptographic & service credentials: `FIREBASE_PRIVATE_KEY`, `PHONE_ENCRYPTION_KEY_V*`, `PHONE_LOOKUP_HMAC_KEY_V*`, `WORKER_HEALTH_CHECK_SECRET`, `SECURITY_REPORTS_TOKEN`. Loss: full DB compromise, bulk decryption, report leak.
- A3 Exam integrity & answer secrecy: `answer_keys`, `quiz_session_secrets`, server-side scores, timers, live quiz state, option permutations. Loss: cheating, unfair national rankings.
- A4 Admin & role authority: `users/{uid}.role`, `adminStateScope`, `assignedQuizMasterIds`, Super Admin identity, published results. Loss: privilege escalation, tampering.
- A5 Private security reports & baselines: `Devu-shah/IMA-MSN-SECURITY-REPORTS` findings, baselines, SARIF. Loss: disclosure of unpatched defects.

## Wanted

- W1 Authentication bypass, privilege escalation, or spoofed `isSuperAdmin`/role claims across Worker APIs or Firestore rules. Where: S1, S2, S4, S7. Why: breaks administrative authority `(assumed)`.
- W2 Cross-user, cross-state, or cross-quiz access to mobile PII, `phone_index`, decrypted exports, or contact messages. Where: S2, S3, S4, S8. Why: exposes protected student PII `(assumed)`.
- W3 Plaintext mobile fallback, key reuse, weak IV/key handling, key-rotation failure, or leaked keys/PII in frontend, logs, or CSV exports. Where: S3, S7, S8, S9. Why: defeats application-level encryption `(assumed)`.
- W4 Exam cheating, answer-key leak, client-side score/timer/role tampering, replay, or bypassed integrity/session locks. Where: S2, S5, S7. Why: invalidates competition fairness `(assumed)`.
- W5 Bulk question-bank extraction, API enumeration, canary/decoy bypass, scraping, or unauthorized replication of protected logic. Where: S6, S7, S8. Why: protects quiz IP and detects reconnaissance `(assumed)`.
- W6 Deployment/CI supply-chain tampering, leaked secrets, public upload of security reports, or fail-open audit gates. Where: S9. Why: protects credentials and unpatched findings `(assumed)`.

## Not wanted

*(Empty in this draft — owner must confirm which closed findings become `Not wanted` entries.)*

## Validation

- V1 Every finding must name the principal (P1–P7), concrete entry point/request or Firestore path, control bypassed with file and symbol, affected resource, and observable impact.
- V2 Static unit and diff reviews do not execute code; findings relying on unconfirmed deployment facts must be marked conditional.
- V3 Local verification commands (for maintainers / sandboxed runs): `npm test`, `npm run test:worker`, `npm run test:security-audit`, `npm run test:security-skill`, `npx eslint .`, `npm run lint`, `npm run lint:worker`, `npm run build`, `npm run build:worker`.

## Surfaces

### S1 Worker Auth, CORS & Health
- paths: `worker/src/index.ts`, `worker/src/router.ts`, `worker/src/auth/firebaseAuth.ts`, `worker/src/middleware/cors.ts`, `worker/src/firestore/restClient.ts`, `worker/src/utils/*.ts`, `worker/src/types.ts`
- reached by: P1, P2, P3, P4, P5, P6
- input: `Authorization` Bearer JWT, `Origin`, `X-Health-Check-Secret`, JSON bodies (256 KB cap), URL path params.
- invariants:
  - I1 Firebase ID tokens verify RS256 signature, issuer, audience, `exp`/`iat`/`auth_time`, and resolve active/non-banned role from `users/{uid}`. Enforced: `worker/src/auth/firebaseAuth.ts` `verifyFirebaseIdToken`, `authenticateRequest`.
  - I2 `isSuperAdmin` requires `decoded.emailVerified === true` and exact match to `SUPER_ADMIN_EMAIL`, never Firestore flag alone. Enforced: `worker/src/auth/firebaseAuth.ts` `authenticateRequest`.
  - I3 Wildcard `*` CORS origins are rejected; only allowlisted HTTPS or localhost origins pass. Enforced: `worker/src/middleware/cors.ts` `parseAllowedOrigins`, `assertAllowedOrigin`.
  - I4 `/api/health/ready` checks `X-Health-Check-Secret` with constant-time compare. Enforced: `worker/src/router.ts` `timingSafeEqual`.
  - I5 Service-account OAuth2 enforces trusted Google API URLs and `redirect: 'manual'`. Enforced: `worker/src/firestore/restClient.ts` `assertTrustedGoogleApiUrl`, `getGoogleAccessToken`.
- sinks: Firestore REST service-account writes/queries, OAuth2 token exchange, error responses.

### S2 Firestore Rules & Data Model
- paths: `firestore.rules`, `firebase/firestore.rules`, `firebase-blueprint.json`, `firebase/firestore.indexes.json`
- reached by: P1, P2, P3, P4, P5, P6
- input: Direct Firebase Web SDK document reads/writes/queries.
- invariants:
  - I6 Default deny `/{document=**}`; `quiz_session_secrets` and `phone_index` deny all client reads/writes. Enforced: `firestore.rules` `match /{document=**}`, `match /quiz_session_secrets/{sessionId}`, `match /phone_index/{digest}`.
  - I7 `answer_keys` unreadable by participants; writable only by Admin or assigned Quiz Master. Enforced: `firestore.rules` `isAssignedQuizMaster`.
  - I8 Browser writes to `mobile`, `mobileNumber`, `mobileEncrypted`, `mobileLookupHmac`, `mobileLookupVersion`, `mobileLast4` are blocked; `adminStateScope` changes require `isSuperAdmin()`. Enforced: `firestore.rules` `match /users/{userId}`, `match /participants/{userId}`.
  - I9 `registrations`, `quiz_sessions`, `responses`, `integrity_events`, `quiz_appeals`, `quiz_reports`, `live_*`, `quiz_results`, `contact_messages` deny client creates/updates. Enforced: `firestore.rules`.
- sinks: Direct Firestore document exposure or tampering.

### S3 Mobile PII Crypto Gateway & Key Rotation
- paths: `worker/src/crypto/mobileCrypto.ts`, `worker/src/handlers/piiHandlers.ts`, `shared/mobilePii.ts`, `scripts/migrate-mobile-pii.mjs`
- reached by: P2 (self), P4 (state-scoped), P5 (global), P6 (migration)
- input: Mobile number strings, `targetType`/`targetId`, batch IDs (max 100), migration mode/cursor.
- invariants:
  - I10 AES-256-GCM uses fresh 96-bit CSPRNG IV per write; 256-bit keys validated; encryption/HMAC key reuse rejected; fails closed with zero plaintext fallback. Enforced: `worker/src/crypto/mobileCrypto.ts` `encryptMobileNumber`, `computeMobileLookupHmac`.
  - I11 Active key version encrypts; older versions remain decryptable for rotation. Enforced: `worker/src/crypto/mobileCrypto.ts` `getActiveEncryptionKeyVersion`, `decryptMobileNumber`.
  - I12 `QUIZ_MASTER` denied reveal/lookup/batch-decrypt; `ADMIN` constrained by `adminStateScope` when set; migration requires `actor.isSuperAdmin === true`. Enforced: `worker/src/handlers/piiHandlers.ts` `isWithinAdminStateScope`, `assertAdminCanAccessState`, `handleMigrateMobilePii`.
  - I13 Per-isolate rate limits cap reveal/lookup/batch-decrypt; duplicate `phone_index` returns generic `409`; audit logs omit plaintext, ciphertext, digests, keys. Enforced: `worker/src/handlers/piiHandlers.ts`.
- sinks: Decrypted PII responses, `phone_index` writes, `audit_logs`.

### S4 Admin, Team & Contact Operations
- paths: `worker/src/handlers/teamHandlers.ts`, `worker/src/handlers/contactHandlers.ts`, `worker/src/handlers/resultsAndCatalogHandlers.ts`, `shared/contact.ts`, `shared/teamHierarchy.ts`
- reached by: P1 (`/api/team`, `/api/contact`), P2 (`/api/participant/*`), P3 (`/api/qm/*`), P5 (`/api/admin/*`)
- input: Team member payloads, photo URLs, contact messages, quiz lifecycle commands, registration consent.
- invariants:
  - I14 Public `/api/team` exposes curated directory only; save/delete require Admin role. Enforced: `worker/src/handlers/teamHandlers.ts` `handleSaveTeamMember`, `handleDeleteTeamMember`.
  - I15 Contact submission validates input and applies bounded per-isolate rate limiting; review/delete require Admin. Enforced: `worker/src/handlers/contactHandlers.ts` `handleSubmitContactMessage`, `handleReviewContactMessage`.
  - I16 Quiz registration never copies plaintext `mobileNumber` to `registrations`. Enforced: `worker/src/handlers/resultsAndCatalogHandlers.ts` `handleRegisterForQuiz`.
- sinks: Firestore team/contact/quiz/report writes, public directory JSON.

### S5 Exam, Live Quiz, Integrity & Malpractice
- paths: `worker/src/handlers/examHandlers.ts`, `worker/src/handlers/liveHandlers.ts`, `worker/src/handlers/integrityHandlers.ts`, `shared/integrity*.ts`, `shared/scoring.ts`, `shared/liveEngine.ts`, `shared/readiness.ts`, `shared/types.ts`
- reached by: P2 (participants), P3 (assigned host), P5 (reviewers)
- input: Question open/answer/submit requests, live answers, integrity telemetry, appeals.
- invariants:
  - I17 Answer grading, deadlines, option-map secrecy, and live quiz transitions run server-side; client timers/scores are untrusted. Enforced: `worker/src/handlers/examHandlers.ts` `handleStartExam`, `handleSubmitExamAnswer`, `handleSubmitExamSession`; `worker/src/handlers/liveHandlers.ts` `handleSubmitLiveAnswer`.
  - I18 Integrity metadata is sanitized and rate-limited on `quiz_sessions`; appeals/reviews enforce role checks. Enforced: `worker/src/handlers/integrityHandlers.ts` `sanitizeIntegrityMetadata`, `handleLogIntegrityEvent`, `handleAdminReviewIntegritySession`.
  - I19 Result publication requires Admin approval (`APPROVED_PUBLISHED`). Enforced: `worker/src/handlers/resultsAndCatalogHandlers.ts` `handleDecideQuizReport`.
- sinks: Session locks, score/leaderboard computation, malpractice flags, result publication.

### S6 Anti-Reverse-Engineering, Decoys & Recon Detection
- paths: `worker/src/security/reconGuard.ts`, `worker/src/router.ts`
- reached by: P1, P2, P3, P4, P5, P6
- input: Undocumented paths, decoy routes, synthetic canary resource IDs, repeated resource lookups, `CF-Connecting-IP`, `User-Agent`.
- invariants:
  - I20 Decoy endpoints never access privileged handlers or real data and return generic `401`/`404` responses matching ordinary router errors. Enforced: `worker/src/security/reconGuard.ts` `DECOY_ENDPOINTS`, `matchDecoyEndpoint`.
  - I21 Synthetic canary IDs live strictly server-side with no real credentials or data; hits return generic `404`. Enforced: `worker/src/security/reconGuard.ts` `SYNTHETIC_CANARY_IDS`, `isSyntheticCanaryId`.
  - I22 Recon logs hash IPs (12-hex SHA-256 prefix) and omit tokens/PII/query strings/bodies; audit writes are cooldown-capped; weak signals never auto-ban accounts. Enforced: `worker/src/security/reconGuard.ts` `hashClientKey`, `emitStructuredReconLog`, `maybeWriteBoundedAuditLog`.
- sinks: Worker structured logs, cooldown-capped `audit_logs` writes, soft `429` throttling.

### S7 Frontend SPA, Bundle & Client State
- paths: `src/**/*.ts`, `src/**/*.tsx`, `vite.config.ts`, `index.html`, `public/**`
- reached by: P1, P2, P3, P4, P5, P6
- input: User form input, Firebase SDK responses, Worker JSON, URL query/hash, localStorage caches.
- invariants:
  - I23 Production Vite build disables source maps (`build.sourcemap: false`); frontend contains no encryption keys, service-account credentials, or server secrets. Enforced: `vite.config.ts`.
  - I24 Mobile numbers display masked by default; explicit reveal/lookup calls Worker PII endpoints. Enforced: `src/services/piiService.ts` `revealMobile`, `lookupByExactMobile`.
  - I25 Copy/selection deterrents and obfuscation are treated strictly as minor deterrents, never security boundaries; all trust decisions stay server-side.
- sinks: Browser DOM, `localStorage`, clipboard/exports.

### S8 Exports & Leaderboards
- paths: `src/services/adminService.ts`, `src/services/quizCatalogService.ts`, `src/services/piiService.ts`, `shared/csv.ts`
- reached by: P2 (published leaderboard), P3 (masked CSV), P4/P5/P6 (CSV export)
- input: `quizId`, `includeFullMobile` option, pagination cursors.
- invariants:
  - I26 Registration and quiz-result CSV exports mask mobile numbers by default; `includeFullMobile: true` is denied to `QUIZ_MASTER` and routes through audit-logged Worker `batchDecryptMobilesPaginated`. Enforced: `src/services/adminService.ts` `exportAdminRegistrationsCsv`; `src/services/quizCatalogService.ts` `exportQuizResultsCsv`.
- sinks: Downloaded CSV files, browser memory.

### S9 CI/CD, Hosting & Security Audit Pipelines
- paths: `.github/workflows/*.yml`, `worker/scripts/sync-secrets.mjs`, `worker/wrangler.toml`, `firebase.json`, `scripts/security-audit/*.mjs`, `package.json`
- reached by: P7
- input: Git pushes to `main`, scheduled crons, `workflow_dispatch` inputs, repository secrets.
- invariants:
  - I27 Security workflows use `permissions: contents: read`, full-SHA-pinned actions, `persist-credentials: false`, vendored immutable skill (`vendor/cloudflare-security-audit-skill`), zero `pull_request_target`, zero public artifact/SARIF/annotation uploads, and fail closed when unconfigured/incomplete. Enforced: `.github/workflows/security-unit-review.yml`, `.github/workflows/security-diff-review.yml`.
  - I28 Private reports store verifies `private === true` before read/write and preserves `unit-review/latest/baseline.json` on incomplete runs. Enforced: `scripts/security-audit/reports-store.mjs` `verifyPrivateRepo`, `saveReportsToPrivateRepo`.
  - I29 `sync-secrets.mjs` masks values in GitHub Actions logs and never prints credential material. Enforced: `worker/scripts/sync-secrets.mjs` `maskInActions`.
- sinks: Production Cloudflare Worker/Firebase Hosting deploys, private report repository pushes, Actions logs.

## Global invariants

- G1 Fail closed: missing PII keys, invalid tokens, missing security reviewer output, or non-private report repos abort rather than degrading to plaintext or passing. Enforced: `worker/src/crypto/mobileCrypto.ts`, `worker/src/auth/firebaseAuth.ts`, `scripts/security-audit/reports-store.mjs`, `.github/workflows/security-diff-review.yml`.
- G2 Zero secrets/PII in logs, error payloads, or public repository artifacts. Enforced: `worker/src/security/reconGuard.ts`, `worker/src/handlers/piiHandlers.ts`, `scripts/security-audit/redact.mjs`.
- G3 Assume all frontend code/assets can be inspected; authoritative authorization, grading, timers, and crypto execute strictly server-side. Enforced: `worker/src/router.ts`, `firestore.rules`.

## Open questions for owner (to finalize this draft)

1. Confirm whether `CONTENT_EDITOR` or distinct `NATIONAL_ADMIN` vs `STATE_ADMIN` roles will be added (currently code has `PARTICIPANT`, `QUIZ_MASTER`, `ADMIN` with optional `adminStateScope`, and email-pinned Super Admin).
2. Confirm whether `ADMIN` with `adminStateScope` must also be isolated for non-PII resources (quizzes, registrations, contact messages, reports, analytics) and cross-college data — currently `adminStateScope` scopes mobile PII endpoints only.
3. Confirm whether the in-memory per-isolate rate limits on Cloudflare Free Plan are acceptable or if cross-isolate limits (e.g., WAF rate-limiting rules) are configured in the Cloudflare dashboard.
4. Confirm exact production CORS origins, WAF/DDoS settings, GitHub branch-protection rules, and who holds access to `Devu-shah/IMA-MSN-SECURITY-REPORTS`.
5. Confirm which recurring audit finding types should be listed under **Not wanted**.
6. Confirm the intended key-rotation cadence for `PHONE_ENCRYPTION_KEY_V*`, `PHONE_LOOKUP_HMAC_KEY_V*`, and `WORKER_HEALTH_CHECK_SECRET`.
7. Confirm whether any client-side direct Firestore reads on `question_bank` or `questions` need stricter bulk-pagination caps to deter scraping by compromised `QUIZ_MASTER` accounts.
8. Confirm whether `deploy-all.yml`, `deploy-worker.yml`, and `backend-health-check.yml` should later pin actions to full commit SHAs (left untouched here to avoid altering deployment workflows).
