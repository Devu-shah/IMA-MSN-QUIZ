# IMA MSN National Council 2026 — Firebase Hosting & Cloud Functions Deployment Guide

## 1. Architecture Summary
This repository supports both:
- **AI Studio Preview & Local Full-Stack Dev (`npm run dev`)**: Express + Vite middleware + Live WebSocket Hub on port `3000`.
- **Firebase Production Deployment (`firebase.json` + `.firebaserc`)**:
  - **Firebase Hosting** serves the built React + Vite frontend from `dist/` with SPA fallback (`** -> /index.html`).
  - **Cloud Functions for Firebase (2nd Gen, `asia-south1`)** exposes `api` (bound to `/api/**` Hosting rewrites) and `lockLiveQuestionTask` (Cloud Tasks deadline-locking target).
  - **Cloud Firestore (`ai-studio-imamsnnationalco-8676cee7-b2d6-4360-a0ce-bbae1ccf5204`)** stores all 16 collections with hardened security rules (`firebase/firestore.rules`) and composite indexes (`firebase/firestore.indexes.json`).
  - **Firebase Authentication** handles Email/Password and Google Sign-In.

## 2. Public Directory & Build Output
- Vite outputs the production static bundle to **`dist/`** (configured as `"public": "dist"` in `firebase.json`).
- Always run `npm run build` before `firebase deploy --only hosting` so `dist/` contains the latest compiled bundle and static image assets.

## 3. Cloud Functions Setup (`functions/`)
1. Install Cloud Functions dependencies inside `functions/`:
   ```bash
   cd functions && npm install
   ```
2. Configure environment variables in `functions/.env` (copy from `functions/.env.example`):
   - `FIREBASE_PROJECT_ID=ima-msn-national`
   - `FIREBASE_DATABASE_ID=ai-studio-imamsnnationalco-8676cee7-b2d6-4360-a0ce-bbae1ccf5204`
   - `FUNCTIONS_REGION=asia-south1`
   - `SESSION_SECRET=<32+ byte random hex string>`
   - `ADMIN_BOOTSTRAP_PASSCODE=<optional initial admin claim passcode>`
3. Optional Cloud Tasks deadline queue (`live-quiz-locks` in `asia-south1`):
   - Create queue: `gcloud tasks queues create live-quiz-locks --location=asia-south1`
   - Set `CLOUD_TASKS_LOCK_URL`, `CLOUD_TASKS_QUEUE`, and `CLOUD_TASKS_INVOKER_EMAIL` in `functions/.env`.

## 4. Deploy Commands
```bash
# 1. Build frontend public directory (`dist/`)
npm run build

# 2. Deploy Firestore rules & indexes, Cloud Functions, and Firebase Hosting
firebase deploy --only firestore:rules,firestore:indexes,functions,hosting
```

### Rollback
- Hosting: Roll back directly in Firebase Console → Hosting → Release history.
- Functions / Rules: Redeploy the previous git commit (`git checkout <commit>` -> `npm run build && firebase deploy`).

## 5. Browser Integrity & Security Boundaries
- Answer keys (`answer_keys`) are strictly isolated from participant payloads and graded server-side.
- Live timers compute remaining seconds from immutable server timestamps (`questionDeadlineAt`) — zero per-second Firestore writes.
- All browser integrity signals are recorded as structured evidence for human review by Quiz Masters and Administrators.
