# Security Summary

**Reviewed Files**: 14 core backend, rules, frontend client, configuration, and workflow files
**Issues Resolved**: 4 fixed in code, 1 requires manual Google Cloud Console verification

### Issues Resolved
| Area | File | Line | What Was Happening | Impact | Status | How It Was Fixed |
| --- | --- | --- | --- | --- | --- | --- |
| Incomplete URL validation | `worker/src/firestore/restClient.ts` | 314 | Error classification relied on checking whether an API message contained `firestore.googleapis.com`, and outbound URL/path builders lacked strict parsing and redirect blocking. | High | Fixed | Replaced the domain substring check with structured Google API error metadata matching (`reason === 'SERVICE_DISABLED'` and exact `metadata.service`). Added `assertTrustedGoogleApiUrl` to enforce exact HTTPS origin matching, block credentials/ports/backslashes/encoded traversal, validate project/database/collection/document IDs, and reject HTTP redirects. |
| Incomplete URL check in tests | `worker/tests/security.test.ts` | 1356 | A negative log assertion checked for the domain fragment `gserviceaccount.com` instead of validating exact redacted output. | High | Fixed | Replaced the substring check with exact equality against the redacted JSON log entry and full sensitive token checks, and updated the mock fetch route check to parse `new URL(url).origin`. |
| Incomplete field-path escaping | `worker/src/firestore/codec.ts` | 113 | Backtick-quoted Firestore field paths escaped backticks without escaping backslashes first, allowing a trailing backslash to break quoting; codec object helpers also lacked dangerous-key guards. | High | Fixed | Updated `escapeFirestoreFieldSegment` to escape backslashes before backticks, reject control characters and empty segments, and guard all codec encode/decode helpers against `__proto__`, `constructor`, and `prototype` keys using `Object.defineProperty`. |
| Prototype-polluting helper | `worker/tests/mockStore.ts` | 42 | `setNestedValue` and patch/set merging wrote dynamic keys directly onto plain objects, allowing `__proto__`, `constructor`, or `prototype` paths to alter object prototypes. | Medium | Fixed | Added `assertSafeKey`, `Object.prototype.hasOwnProperty.call` checks, recursive `sanitizeClone`, and `Object.defineProperty` writes in `MockFirestoreStore`. |
| Defense-in-depth hardening | `worker/src/utils/helpers.ts`, `worker/src/handlers/integrityHandlers.ts`, `worker/src/auth/firebaseAuth.ts`, `worker/src/middleware/cors.ts`, `src/lib/workerClient.ts` | — | Additional key-handling, JWK redirect, CORS origin parsing, and frontend worker URL parsing boundaries could be tightened. | Medium | Fixed | Guarded `stripUndefined` and `sanitizeIntegrityMetadata` against dangerous object keys, blocked redirects when fetching Firebase signing keys, required exact valid origins in `parseAllowedOrigins`, and validated `VITE_WORKER_API_URL` uses HTTPS (or localhost HTTP). |
| Public Firebase browser API key | `firebase-applet-config.json` | 4 | GitHub secret scanning flagged the embedded Google API key. This is the public Firebase Web SDK configuration key required by browser clients. | Needs Verification | Needs Follow-Up | Kept the required client configuration intact (no private keys or service-account credentials are in the frontend bundle). Verify HTTP referrer and API restrictions in Google Cloud Console before rotating if unrestricted. |

### Safeguards Verified
| Area | File | How It's Protected |
| --- | --- | --- |
| Authentication & RBAC | `worker/src/auth/firebaseAuth.ts` | Verifies Firebase ID token RS256 signatures, issuer, audience, expiration, and active/banned status in Firestore; gates Super Admin solely on verified email. |
| Firestore Access Rules | `firestore.rules`, `firebase/firestore.rules` | Default-deny rules keep `quiz_session_secrets` completely locked, restrict `answer_keys` to Admin/assigned Quiz Masters, and prevent direct browser writes to authoritative quiz, session, response, appeal, report, and result collections. Both rule files are identical and pass `@firebase/eslint-plugin-security-rules`. |
| 3-Violation Kick & Appeals | `worker/src/handlers/integrityHandlers.ts`, `worker/src/handlers/examHandlers.ts`, `worker/src/handlers/liveHandlers.ts` | Counts distinct violations up to `MAX_VIOLATIONS_BEFORE_KICK = 3`, marks `kickedOut: true`, blocks exam/live submissions with HTTP 403, records retained violator names, supports appeals and reinstatement, and cleans up appeals when the quiz ends. |
| CORS & Redirects | `worker/src/middleware/cors.ts`, `worker/src/firestore/restClient.ts`, `worker/src/auth/firebaseAuth.ts` | Rejects wildcards, credentials, paths, and untrusted origins; outbound Google API calls enforce `redirect: 'error'` and reject 3xx responses. |
| Dependency Audit | `package.json`, `package-lock.json`, `bun.lock` | `npm audit` reported 0 vulnerabilities; `bun audit` reported 0 vulnerabilities across 321 packages. |
| Frontend Bundle | `dist/` | Verified no private keys, service-account emails, OAuth tokens, or Worker secrets are embedded in build output. |

---

## PoC Verification

### 1. Strict Upstream URL, Traversal, and Redirect Validation
| Field | Value |
| --- | --- |
| Issue Type | Incomplete URL validation & redirect handling |
| Impact | High |
| Affected File | `worker/src/firestore/restClient.ts:44` |
| Test Scenario | Passed lookalike hosts (`firestore.googleapis.com.evil.example`), userinfo URLs (`user:pass@...`), non-HTTPS schemes, port overrides (`:8443`), raw backslashes (`users\admin`), encoded/double-encoded traversal (`%2e%2e`, `%252e%252e`), spoofed 403 messages containing `firestore.googleapis.com`, and a `302` redirect response. |

#### How It Was Fixed
Implemented `assertTrustedGoogleApiUrl` using exact origin equality and raw-URL backslash/traversal rejection before `new URL()` normalization, validated all project/database/collection/document segments, set `redirect: 'error'` with explicit 3xx rejection, and replaced domain substring matching in `classifyFirestoreRestError` with structured `details` inspection.

#### Step-by-Step Trace
| Step | What Happens in the Code | Outcome |
| --- | --- | --- |
| 1 | Malformed, backslash, traversal, or untrusted URL enters `assertTrustedGoogleApiUrl` | Rejected before fetch |
| 2 | Upstream `302` response arrives in `authedFetch` / `getGoogleAccessToken` | Blocked with `FIRESTORE_REDIRECT_BLOCKED` / `OAUTH_REDIRECT_BLOCKED` |
| 3 | 403 IAM error mentioning `firestore.googleapis.com` enters `classifyFirestoreRestError` | Correctly classified as `FIRESTORE_IAM_PERMISSION_DENIED` |

#### Conclusion
**Fix Verified** — Outbound Worker requests cannot be diverted off trusted HTTPS Google API origins via URL parsing tricks, traversal, or redirects.

---

### 2. Firestore Field-Path Escaping & Codec Safety
| Field | Value |
| --- | --- |
| Issue Type | Incomplete string escaping |
| Impact | High |
| Affected File | `worker/src/firestore/codec.ts:113` |
| Test Scenario | Encoded field name ``a\` `` (trailing backslash followed by backtick), control characters (`\n`, `\0`, `\r`), and JSON payloads containing `__proto__`, `constructor`, and `prototype`. |

#### How It Was Fixed
Escaped backslashes before backticks (``segment.replace(/\\/g, '\\\\').replace(/`/g, '\\`')``), rejected empty/control-character/forbidden-key segments, and switched codec map construction to `Object.defineProperty` with an explicit key blocklist.

#### Step-by-Step Trace
| Step | What Happens in the Code | Outcome |
| --- | --- | --- |
| 1 | ``a\` `` enters `escapeFirestoreFieldSegment` | Returns `` `a\\\` `` (both backslash and backtick escaped) |
| 2 | Control characters or forbidden keys enter `escapeFirestoreFieldSegment` | Throws error |
| 3 | Malicious JSON keys enter `encodeFirestoreFields` / `decodeFirestoreValue` | Skipped safely without mutating prototypes |

#### Conclusion
**Fix Verified** — Special characters and untrusted keys can no longer break Firestore field-path quoting or mutate object prototypes.

---

### 3. Prototype Pollution Protection in Test Store
| Field | Value |
| --- | --- |
| Issue Type | Prototype-polluting object merge/assignment |
| Impact | Medium |
| Affected File | `worker/tests/mockStore.ts:42` |
| Test Scenario | Called `patchDoc` with `__proto__.polluted`, `constructor.prototype.polluted`, `prototype.polluted`, and `profile.__proto__.polluted`, plus `setDoc` with JSON-parsed `__proto__` and nested `constructor.prototype` objects. |

#### How It Was Fixed
Added `assertSafeKey`, `Object.prototype.hasOwnProperty.call` checks, recursive `sanitizeClone`, and `Object.defineProperty` writes across `getNestedValue`, `setNestedValue`, and `applyOp`.

#### Step-by-Step Trace
| Step | What Happens in the Code | Outcome |
| --- | --- | --- |
| 1 | Dotted forbidden path enters `setNestedValue` | Throws HTTP 400 error |
| 2 | JSON payload with `__proto__` / `constructor` enters `sanitizeClone` | Dangerous keys stripped recursively |
| 3 | Post-test inspection of `{}`, unrelated object, and store instance | No polluted properties exist |

#### Conclusion
**Fix Verified** — Untrusted object keys cannot modify `Object.prototype`, unrelated objects, store instances, or nested objects.

---

### Verification Commands Executed
- `npm run lint` (`tsc --noEmit`) — passed
- `npm run lint:worker` (`tsc --noEmit -p worker/tsconfig.json`) — passed
- `npx eslint .` (`@firebase/eslint-plugin-security-rules`) — passed (0 errors, 0 warnings)
- `diff -u firestore.rules firebase/firestore.rules` — empty (byte-for-byte identical)
- `npm test` — **33/33 passed**
- `npm run test:worker` — **24/24 passed** (including 6 new security regression tests in `worker/tests/securityRemediation.test.ts`)
- `npm run build` — succeeded (`vite build` in 1.37s)
- `npm run build:worker` — succeeded (`worker/dist/index.js`, 223.0kb)
- `npm audit` / `bun audit` — **0 vulnerabilities**
- `grep` check on `dist/` — **0 private credentials found**
