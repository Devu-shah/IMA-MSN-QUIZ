# Zero-Cost Cloudflare Worker Deployment Guide

**IMA MSN National Council 2026 — Quiz & Examination Platform**

This architecture moves all authoritative exam, live quiz, registration, scoring, report preparation, and Admin approval operations onto a **Cloudflare Worker (Free Plan)** while retaining **Firebase Hosting**, **Firebase Authentication**, and **Cloud Firestore** (`onSnapshot` real-time updates) at **$0 cost** — with zero Firebase Blaze billing, Cloud Functions, Cloud Run, Cloudflare D1, KV, or Durable Objects.

---

## 1. Architecture Overview

| Layer | Service / Plan | Responsibility |
| --- | --- | --- |
| **Frontend & Static Assets** | Firebase Hosting (Spark Free) | Serves the React + Vite SPA (`dist/`). |
| **User Identity** | Firebase Authentication (Free) | Issues short-lived RS256 ID Tokens sent via `Authorization: Bearer <token>`. |
| **Realtime Read Sync** | Cloud Firestore (`onSnapshot`) | Streams `live_sessions`, `live_leaderboards`, `live_responses`, and catalog state to clients. |
| **Authoritative Backend** | Cloudflare Worker (Free Plan, 100k req/day) | Verifies Firebase RS256 JWTs, enforces RBAC/deadlines/capacities, holds `optionMaps` & grades answers against `answer_keys`, and writes to Firestore over REST v1 using a Service Account OAuth2 token. |

---

## 2. Prerequisites (Zero Cost)

1. A free **Cloudflare** account (`workers.dev` subdomain enabled; no paid Workers plan needed).
2. Owner/Editor access to the Firebase / Google Cloud project **`ima-msn-national`** (`ai-studio-imamsnnationalco-8676cee7-b2d6-4360-a0ce-bbae1ccf5204`).
3. Node.js 20+ and the project dependencies installed (`npm install`).

---

## 3. Create the Least-Privilege Firestore Service Account

1. Open **Google Cloud Console -> IAM & Admin -> Service Accounts** for project **`ima-msn-national`**.
2. Click **Create Service Account**:
   - Name: `ima-msn-quiz-worker`
   - Grant ONLY the role **`Cloud Datastore User`** (`roles/datastore.user`) so the Worker can read/write Cloud Firestore documents while maintaining least privilege.
3. Open the newly created Service Account -> **Keys** tab -> **Add Key -> Create new key -> JSON** and download the `.json` file locally (never commit this file to Git).
4. Extract two fields from the downloaded JSON:
   - `client_email` (for `FIREBASE_SERVICE_ACCOUNT_EMAIL`)
   - `private_key` (for `FIREBASE_PRIVATE_KEY`)

> **Organization Policy Note**: In standard user-owned Firebase Spark projects, creating a Service Account JSON key is free and enabled by default. If your project is managed by an enterprise Google Workspace / GCP Organization with `iam.disableServiceAccountKeyCreation` enforced, a GCP Org Admin must either allow Service Account key creation for this project or use a personal/standard project where key creation is permitted.

---

## 4. Configure and Deploy the Cloudflare Worker

Authenticate Wrangler with your Cloudflare account from the `worker/` directory:

```bash
cd worker
npx wrangler login
```

Set the required encrypted secrets (these are stored safely in Cloudflare, never in `wrangler.toml` or Git):

```bash
npx wrangler secret put FIREBASE_SERVICE_ACCOUNT_EMAIL
# Paste client_email from your Service Account JSON

npx wrangler secret put FIREBASE_PRIVATE_KEY
# Paste the full PEM private_key including -----BEGIN PRIVATE KEY----- and -----END PRIVATE KEY-----
```

Verify `worker/wrangler.toml` `[vars]` before deploying:

- `FIREBASE_PROJECT_ID = "ima-msn-national"`
- `FIREBASE_DATABASE_ID = "ai-studio-imamsnnationalco-8676cee7-b2d6-4360-a0ce-bbae1ccf5204"`
- `ALLOWED_ORIGINS` includes your exact Firebase Hosting origins (plus custom domains if applicable):
  `"https://ima-msn-national.web.app,https://ima-msn-national.firebaseapp.com,http://localhost:3000,http://127.0.0.1:3000"`

Bundle-check and deploy the Worker:

```bash
# From repo root
npm run lint:worker
npm run build:worker

# From worker/
cd worker
npx wrangler deploy
```

Note the deployed Worker URL printed by Wrangler, e.g.:
`https://ima-msn-quiz-api.<your-subdomain>.workers.dev`

Verify health check:

```bash
curl https://ima-msn-quiz-api.<your-subdomain>.workers.dev/health
```

Expected JSON: `{"ok":true,"service":"ima-msn-quiz-worker",...}`

---

## 5. Build Frontend & Deploy Firebase Hosting + Hardened Rules

1. Configure `VITE_WORKER_API_URL` in your production build environment (or root `.env.production.local`, never committed):

   ```bash
   VITE_WORKER_API_URL=https://ima-msn-quiz-api.<your-subdomain>.workers.dev
   ```

2. Build the React frontend:

   ```bash
   npm run lint
   npm run build
   ```

3. Deploy **only** Firebase Hosting and Firestore Security Rules (no Spark-incompatible Cloud Functions):

   ```bash
   npx firebase deploy --only hosting,firestore:rules
   ```

---

## 6. Local Development & Verification Workflow

1. Copy `worker/.dev.vars.example` to `worker/.dev.vars` (gitignored) and populate `FIREBASE_SERVICE_ACCOUNT_EMAIL` and `FIREBASE_PRIVATE_KEY`.
2. Start local Wrangler dev server on port `8787`:

   ```bash
   cd worker && npx wrangler dev --port 8787
   ```

3. Set `VITE_WORKER_API_URL=http://127.0.0.1:8787` in root `.env.local` and run `npm run dev` on port `3000`.
4. Run full local verification checks before any deployment:

   ```bash
   npm run test
   npm run test:worker
   npm run lint
   npm run lint:worker
   npx eslint .
   npm run build
   npm run build:worker
   ```
