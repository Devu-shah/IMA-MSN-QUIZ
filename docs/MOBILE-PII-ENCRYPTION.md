# End-to-End Mobile Number Encryption & PII Protection

## 1. Security Architecture
All mobile number encryption, decryption, normalization, and blind-index lookups run exclusively inside the **Cloudflare Worker** using the standard **Web Crypto API**.

- **Algorithm**: `AES-256-GCM` with a fresh cryptographically random **96-bit (12-byte) IV** per write and 128-bit authentication tag verification on decryption.
- **Exact-Match Lookup & Uniqueness**: Separate 256-bit **`HMAC-SHA256`** key computes deterministic blind index digests stored in Firestore collection `phone_index/{hmacDigest}` (Worker-only).
- **Zero Frontend Crypto / Zero Keys in Browser**: No encryption keys are ever passed to Vite, React, Firebase Hosting, Firestore, GitHub repository files, or logs.
- **Fail-Closed**: Missing, malformed, non-256-bit, or reused (`AES == HMAC`) keys throw `503` errors. There is **no fallback to plaintext storage**.
- **Normalization**: Indian 10-digit numbers (`6–9` prefix, with optional `0`, `91`, or `+91`) normalize to E.164 (`+91XXXXXXXXXX`). Valid international `+<countryCode><number>` E.164 numbers are accepted. Placeholders (`0000000000`), short numbers, and alphanumeric values are rejected.

## 2. Firestore Data Model
### Authoritative collection: `participants/{userId}`
- `mobileEncrypted`: `{ ciphertext: string, iv: string, keyVersion: number, algorithm: 'AES-256-GCM' }`
- `mobileLookupHmac`: 64-character lowercase hex `HMAC-SHA256` digest
- `mobileLookupVersion`: integer HMAC key version (e.g. `1`)
- `mobileLast4`: last 4 digits strictly for masked UI/CSV display (`••••••3210`)
- Legacy `mobileNumber` is **never** written in new code and is removed after verified migration cleanup.

### Supporting collections
- `users/{userId}`: No longer stores `mobile`. Optional `adminStateScope` (Super Admin writable only) restricts state-level `ADMIN` PII access.
- `registrations/{quizId_userId}`: Copies `mobileEncrypted`, `mobileLookupHmac`, `mobileLookupVersion`, and `mobileLast4` from `participants` (never copies plaintext `mobileNumber`).
- `phone_index/{hmacDigest}`: Worker-only lookup/uniqueness document (`{ digest, userId, lookupVersion, createdAt, updatedAt }`). All direct browser reads and writes are denied by Firestore Rules.

## 3. Worker Secrets & Key Management
Generate two **independent** 256-bit random keys (never reuse Firebase credentials or passwords):

```bash
# Generate PHONE_ENCRYPTION_KEY_V1 (256-bit Base64)
openssl rand -base64 32

# Generate PHONE_LOOKUP_HMAC_KEY_V1 (256-bit Base64 — must differ from encryption key)
openssl rand -base64 32
```

Upload to Cloudflare Worker Secrets (never commit to git):

```bash
npx wrangler secret put PHONE_ENCRYPTION_KEY_V1 --config worker/wrangler.toml
npx wrangler secret put PHONE_LOOKUP_HMAC_KEY_V1 --config worker/wrangler.toml
npx wrangler secret put PHONE_ENCRYPTION_ACTIVE_VERSION --config worker/wrangler.toml   # set to: 1
npx wrangler secret put PHONE_LOOKUP_ACTIVE_VERSION --config worker/wrangler.toml       # set to: 1
```

You can also store these same names as GitHub Actions Secrets; `worker/scripts/sync-secrets.mjs` automatically syncs any `PHONE_ENCRYPTION_*` and `PHONE_LOOKUP_*` secrets present in the environment without breaking deploys when omitted.

### Key Rotation Procedure (e.g. V1 → V2)
1. Generate new independent 256-bit keys for `PHONE_ENCRYPTION_KEY_V2` and `PHONE_LOOKUP_HMAC_KEY_V2`.
2. Add them as Worker secrets **without deleting V1**.
3. Set `PHONE_ENCRYPTION_ACTIVE_VERSION=2` and `PHONE_LOOKUP_ACTIVE_VERSION=2`.
   - New writes encrypt with V2 and index with HMAC V2.
   - Older V1 records remain decryptable and searchable during transition.
4. Run the migration CLI with `--mode execute --re-encrypt` across `participants` and `registrations`.
5. Run `--mode verify` to confirm all records decrypt cleanly and point to V2 indexes.
6. Retain V1 offline in a secure secret vault until all historical backups referencing V1 are past retention.

## 4. Authenticated Worker API Endpoints
All routes require a valid Firebase Auth ID token (`Authorization: Bearer <token>`):

| Endpoint | Method | Access Control | Purpose |
|---|---|---|---|
| `/api/pii/mobile/encrypt` | `POST` | Self or state-scoped `ADMIN` | Validate, encrypt, atomically reserve `phone_index`, store on `participants/{uid}` |
| `/api/pii/mobile/update` | `POST` | Self or state-scoped `ADMIN` | Replace encrypted mobile number and atomically delete old `phone_index` entry |
| `/api/pii/mobile/:userId/masked` | `GET` | Self or state-scoped `ADMIN` | Return masked summary (`••••••1234`) |
| `/api/pii/mobile/reveal` | `POST` | Self or state-scoped `ADMIN` | Rate-limited explicit decrypt + `MOBILE_NUMBER_REVEALED` audit log |
| `/api/pii/mobile/lookup` | `POST` | State-scoped `ADMIN` only | Rate-limited exact HMAC lookup returning masked matches |
| `/api/pii/mobile/batch-decrypt` | `POST` | State-scoped `ADMIN` only | Max 100 IDs per call, per-record scope check, `MOBILE_NUMBER_EXPORTED` audit log |
| `/api/pii/mobile/migrate` | `POST` | **Super Admin only** | Resumable `inventory\|dry-run\|execute\|verify\|cleanup` |

`QUIZ_MASTER` accounts are denied access to all mobile PII endpoints (`403`) and only receive masked mobile numbers in CSV exports.

## 5. Audit Logging
Dedicated actions in `audit_logs`:
- `MOBILE_NUMBER_REVEALED`
- `MOBILE_NUMBER_CHANGED`
- `MOBILE_NUMBER_EXPORTED`
- `MOBILE_LOOKUP_EXECUTED`
- `MOBILE_ACCESS_DENIED`
- `MOBILE_MIGRATION_EXECUTED`
- `PII_KEY_VERSION_CHANGED`

Audit records **never** include plaintext mobile numbers, ciphertext, IVs, HMAC digests, or key material.

## 6. Staged Rollout & Zero-Data-Loss Migration
1. Back up Firestore using Google Cloud Firestore managed export **before** running any migration.
2. Deploy Worker with `PHONE_ENCRYPTION_KEY_V1` and `PHONE_LOOKUP_HMAC_KEY_V1` secrets configured.
3. Deploy hardened `firestore.rules` (both `/firestore.rules` and `/firebase/firestore.rules`) and updated frontend.
4. Run the resumable migration CLI with a Super Admin Firebase ID token:

```bash
export WORKER_BASE_URL="https://ima-msn-quiz-api.<account>.workers.dev"
export FIREBASE_ID_TOKEN="<super-admin-firebase-id-token>"

# 1. Inventory (read-only)
node scripts/migrate-mobile-pii.mjs --mode inventory --collection participants
node scripts/migrate-mobile-pii.mjs --mode inventory --collection users
node scripts/migrate-mobile-pii.mjs --mode inventory --collection registrations

# 2. Dry run (validates E.164 normalization & detects duplicate conflicts)
node scripts/migrate-mobile-pii.mjs --mode dry-run --collection participants

# 3. Execute encryption (preserves legacy plaintext until verified)
node scripts/migrate-mobile-pii.mjs --mode execute --collection participants --batch-size 25
node scripts/migrate-mobile-pii.mjs --mode execute --collection users --batch-size 25
node scripts/migrate-mobile-pii.mjs --mode execute --collection registrations --batch-size 25

# 4. Verify decrypt + last4 + phone_index integrity
node scripts/migrate-mobile-pii.mjs --mode verify --collection participants
node scripts/migrate-mobile-pii.mjs --mode verify --collection users
node scripts/migrate-mobile-pii.mjs --mode verify --collection registrations

# 5. Resolve any reported conflicts, then remove verified legacy plaintext
node scripts/migrate-mobile-pii.mjs --mode cleanup --collection participants --confirm-cleanup
node scripts/migrate-mobile-pii.mjs --mode cleanup --collection users --confirm-cleanup
node scripts/migrate-mobile-pii.mjs --mode cleanup --collection registrations --confirm-cleanup
```

The CLI stores only the non-sensitive pagination cursor in `.pii-migration-<collection>-<mode>.cursor.json` so interrupted runs can resume safely.

## 7. Operational Caveats, Rollback & Incident Response
- **Historical Data Exposure**: Application-level encryption protects Firestore documents going forward, but does **not** retroactively erase plaintext present in previously exported CSVs, historical Firestore backups, or pre-existing external logs.
- **Rollback Limitation**: Once `cleanup` deletes legacy plaintext fields, rolling back to older code that expects plaintext `mobileNumber` will display blank values until migrated data is restored from a pre-cleanup backup or decrypted via the Worker.
- **Key Loss**: Loss of `PHONE_ENCRYPTION_KEY_V1` renders V1 ciphertexts permanently unrecoverable. Maintain encrypted offline escrowed backups of every key version in an organizational password manager/KMS.
- **Incident Response (Suspected Key Compromise)**: Immediately generate V2 keys, switch active versions to `2`, re-encrypt all records with `--mode execute --re-encrypt`, revoke/audit affected admin sessions, inspect `MOBILE_NUMBER_REVEALED` / `MOBILE_NUMBER_EXPORTED` audit logs, and rotate compromised secrets.
