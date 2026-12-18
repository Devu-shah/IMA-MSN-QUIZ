# Security Summary

## Audit Overview & Target Architecture
The **IMA MSN National Council 2026 Quiz Portal** has been migrated from browser-authoritative Firestore writes to a **zero-cost hybrid architecture** pairing **Firebase Hosting**, **Firebase Authentication**, and **Cloud Firestore (`onSnapshot` real-time listeners)** with a **Cloudflare Worker (Free Plan)** authoritative backend (`worker/`) that communicates with Cloud Firestore over Google REST API v1 using an RS256 Service Account OAuth2 credential (`roles/datastore.user`). Zero paid services (no Blaze plan, Cloud Functions, Cloud Run, Cloud Tasks, Cloudflare D1, KV, or Durable Objects) were introduced.

---

## Vulnerabilities Addressed & Authoritative Mitigations

| Attack Surface / Finding | Previous Browser-Only Risk | Server-Side & Rules Mitigation Implemented |
| --- | --- | --- |
| **Authentication & Privilege Escalation** | Trusted client mutations relied purely on client queries/SDK state for multi-step workflows. | Every Worker `/api/*` route enforces `Authorization: Bearer <Firebase ID Token>` verified via Web Crypto (`RS256`) against Google JWKs (`securetoken@system.gserviceaccount.com`), checks active/banned status in `users/{uid}`, and gates Super Admin elevation strictly on `emailVerified === true && email === 'devanshshah768@gmail.com'`. |
| **CORS & Origin Spoofing** | N/A (direct Firestore calls only). | Strict origin allowlist via `ALLOWED_ORIGINS` (`worker/src/middleware/cors.ts`); disallowed origins fail closed with `403`, never returning `Access-Control-Allow-Origin: *`. Preflight `OPTIONS` checks enforce the same allowlist. |
| **Exam Randomization & Option Mapping Leakage** | `quiz_sessions.optionMaps` was stored on the participant-readable session document, revealing answer permutations to the browser. | Worker generates `optionMaps` server-side using `crypto.getRandomValues` and isolates them in `quiz_session_secrets/{sessionId}` (`allow read, write: if false;` in `firestore.rules`). Public `quiz_sessions` and HTTP payloads return `optionMaps: {}`. |
| **Exam Timing, Idempotency & Duplicate Attempts** | Client timestamps could influence open/answer/submit flow before final submission. | Worker `/api/exam/:quizId/start`, `/open-question`, `/answer`, and `/submit` run inside Firestore `readWrite` transactions against server `Date.now()`, enforce registration & `deadlineAt` (+2s grace) auto-submission, map display option indices server-side, and block post-submission replays (`409`). |
| **Live Quiz Submission Window, Grading & Leaderboards** | Host browser polled `live_responses` to grade answers and compute `live_leaderboards`; participants could directly read `answer_keys` post-reveal. | Worker `/api/live/:quizId/answer` atomically validates `questionDeadlineAt` (auto-locking expired questions), rejects wrong-question / duplicate / waiting-room submissions (`409`), grades synchronously against `answer_keys`, and updates `live_leaderboards` transactionally. `REVEAL_ANSWER` writes `revealedAnswerData` on `live_sessions` so participants never query `answer_keys/*`. |
| **Authoritative Collection Tampering** | Participants/QMs held direct `create`/`update` paths on registrations, sessions, responses, live state, reports, and results. | `firestore.rules` and `firebase/firestore.rules` set `allow create, update: if false;` on `registrations`, `quiz_sessions`, `responses`, `quiz_reports`, `live_sessions`, `live_responses`, `live_leaderboards`, and `quiz_results`; set `allow read, write: if false;` on `quiz_session_secrets`; restrict `answer_keys` reads to Admin & Assigned QM only; remove participant `registeredCount` updates on `quizzes`; lock QM updates on `quizzes` to configuration/draft prep; and bind `audit_logs.actorRole` to the caller's database role. |
| **Registration Capacity, Approval Gate & Result Disclosure** | Capacity race conditions and client-side result disclosure filtering. | `/api/participant/quizzes/:quizId/register` uses optimistic concurrency (`updateTime` preconditions) to enforce `participantCapacity`. `/api/qm/quizzes/:quizId/prepare-results` and `/api/admin/reports/:quizId/decide` isolate Admin approval (`APPROVED_PUBLISHED`). `/api/participant/quizzes/:quizId/results` blocks pre-approval access (`403`), enforces `answerDisclosurePolicy` (`NEVER` vs post-approval), `showScoreAfterApproval`, and `leaderboardEnabled`, and strips `integrityRiskLevel` from participant leaderboards. |

---

## Remaining Operational Considerations
- **Service Account Key Provisioning**: Deploying the Worker requires configuring `FIREBASE_SERVICE_ACCOUNT_EMAIL` and `FIREBASE_PRIVATE_KEY` (`roles/datastore.user`) via `npx wrangler secret put` (`docs/CLOUDFLARE_WORKER_DEPLOYMENT.md`). Standard owner-controlled Firebase Spark projects support free Service Account JSON keys by default; managed GCP organizations with `iam.disableServiceAccountKeyCreation` require an Org Policy exception.
- **No Unapproved Production Deployment**: Rules and Worker bundles were verified locally only; production hosting, rules, and Worker deployment remain under operator control.

---

## PoC Verification

All domain unit suites, security integration tests, static rules checks, TypeScript checks, and production bundles were executed cleanly after all final edits:

1. **Shared Domain Logic Tests (`npm run test` -> `tsx --test shared/*.test.ts`)**:
   - **23/23 passed** covering CSV formula injection neutralization, flyer URL validation, integrity debouncing/escalation, live submission window & scoring formulas, feed partitioning, readiness gates, and tie-breaking leaderboard ranking.
2. **Cloudflare Worker Security & Integration Suite (`npm run test:worker` -> `tsx --test worker/tests/*.test.ts`)**:
   - Executed against `createWorkerFetchHandler` with ephemeral RSA-2048 keys (`webcrypto`) and a transactional in-memory `MockFirestoreStore` enforcing `exists`/`updateTime` preconditions:
   - **Suite 1 — Authentication & JWT Verification Security**: Verified `401` on missing, expired, signature-tampered, `alg: none`, and wrong-audience JWTs; `403` on uninitialized/banned accounts; and strict prevention of Super Admin escalation when `email_verified: false`.
   - **Suite 2 — Strict RBAC & Privilege Escalation Prevention**: Verified `403` when participants call host/QM actions, when unassigned QMs target another host's quiz, and when an assigned QM attempts Admin report approval.
   - **Suite 3 — Strict CORS Allowlist & Health Endpoint**: Verified `403` on untrusted origins (including preflight `OPTIONS`), `204`/`200` on allowlisted origins with exact origin echo (never `*`), and `zeroCostWorker: true` on `/health`.
   - **Suite 4 — Authoritative Exam Flow & Option-Map Secrecy**: Verified unregistered block (`403`), `optionMaps: {}` in both HTTP output and `quiz_sessions`, secret storage in `quiz_session_secrets`, accurate display-to-original option index translation, out-of-bounds rejection (`400`), idempotency keys, deadline expiry auto-submit (`409` -> `AUTO_SUBMITTED`), and post-submit replay block (`409`).
   - **Suite 5 — Live Quiz Engine, Concurrent Grading & Answer Reveal**: Verified `WAITING_ROOM` rejection (`409`), wrong-question rejection (`409`), concurrent multi-participant grading & ranked `live_leaderboards` sync, duplicate answer rejection vs idempotent replay, `REVEAL_ANSWER` -> `revealedAnswerData` population, `TOGGLE_EXPLANATION`, `NEXT_QUESTION` reveal clearing, `REVISIT_QUESTION` policy block (`403`), and deadline expiry auto-lock (`EXPIRED`).
   - **Suite 6 — Capacity, Admin Approval Gate & Disclosure Policies**: Verified `participantCapacity` transactional enforcement, pre-approval block (`403`), Admin `APPROVE` transition, `integrityRiskLevel` stripping from participant leaderboard, and strict `NEVER` / `showScoreAfterApproval: false` / `leaderboardEnabled: false` enforcement.
3. **Type Checking (`npm run lint` & `npm run lint:worker`)**:
   - `tsc --noEmit` and `tsc --noEmit -p worker/tsconfig.json` exited **0**.
4. **Firestore Security Rules Static Analysis & Parity (`npx eslint .` & `diff -u firestore.rules firebase/firestore.rules`)**:
   - `@firebase/eslint-plugin-security-rules` passed with **0 errors and 0 warnings** (note: local JVM-backed Firestore emulator execution could not be run because Java is not installed in this container).
   - `diff -u firestore.rules firebase/firestore.rules` returned an empty diff (byte-for-byte identical).
5. **Production Bundles (`npm run build` & `npm run build:worker`)**:
   - `vite build` succeeded in **1.20s**.
   - `esbuild worker/src/index.ts --bundle --format=esm --target=es2022 --outfile=worker/dist/index.js` emitted **146.3kb** in **14ms** with zero runtime dependencies.
