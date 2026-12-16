# IMA MSN National Council 2026 — Firebase Setup, Architecture & Deployment Guide

## 1. Current Configuration Status (Firebase Pending)
By design, this application does **not** connect to any placeholder Firebase project and contains **zero demo data**.
Until you supply your real Firebase project credentials in environment secrets:
- `src/lib/firebase.ts` remains safely idle (`isConfigured: false`).
- The Express trusted backend persists real user-created data to `./data/runtime-store.json` (gitignored, starting completely empty) using the exact same repository contract (`PlatformRepository`) designed for Cloud Firestore.

## 2. Pending Configuration Required From You
Set the following environment variables in `.env` (or your hosting provider's Secrets Manager):

### Institutional Branding
- `VITE_MSN_LOGO_URL` — Public HTTPS URL of the official IMA MSN logo (rendered solely in the top navbar; also configurable directly in `src/config/branding.ts`).

### Firebase Web SDK (Client-Safe Public Config)
- `VITE_FIREBASE_API_KEY`
- `VITE_FIREBASE_AUTH_DOMAIN`
- `VITE_FIREBASE_PROJECT_ID`
- `VITE_FIREBASE_STORAGE_BUCKET`
- `VITE_FIREBASE_MESSAGING_SENDER_ID`
- `VITE_FIREBASE_APP_ID`
- `VITE_FIREBASE_MEASUREMENT_ID`

### Server-Side Secrets (NEVER prefix with `VITE_`)
- `SESSION_SECRET` — High-entropy random string (minimum 32 bytes hex) for signing session tokens.
- `ADMIN_BOOTSTRAP_PASSCODE` — Optional passcode for initial Administrator claim (if unset, `/admin` shows a one-time First-Run Administrator Setup form that locks once claimed).
- `FIREBASE_PROJECT_ID` — Your Firebase Project ID for server-side Admin SDK.
- `FIREBASE_SERVICE_ACCOUNT_JSON` — Service account JSON for trusted backend Firestore writes (scoring, answer key isolation, audit logs).

## 3. Step-by-Step Firebase Provisioning Checklist
1. Create a Firebase project in the Firebase Console (`console.firebase.google.com`).
2. Enable **Firebase Authentication** (Email/Password provider).
3. Create a **Cloud Firestore** database in production mode (select `asia-south1` Mumbai for lowest latency across India).
4. Register a Web App in Project Settings and copy the 7 `VITE_FIREBASE_*` keys into your environment secrets.
5. Deploy the provided security rules and indexes:
   ```bash
   firebase deploy --only firestore:rules,firestore:indexes
   ```
6. Generate a Service Account key (IAM & Admin -> Service Accounts) for trusted server-side operations and store it in `FIREBASE_SERVICE_ACCOUNT_JSON`.
7. Install `firebase-admin` on the backend host and enable the Firestore adapter in `server/db/repository.ts`.

## 4. Cost Optimization & Firebase Billing Disclosure
Because IMA MSN has no dedicated funding, the architecture minimizes Firestore reads/writes:
- **Zero per-second timer writes**: Timers are computed client-side from immutable server timestamps (`startedAt`, `deadlineAt`, `questionOpenedAt`).
- **Precomputed rankings**: Leaderboards are calculated once by the trusted backend during result preparation and stored inside `quiz_reports/{quizId}` (1 read per viewer instead of N reads across all responses).
- **Debounced integrity logs**: Duplicate focus/visibility events within the configured debounce window are dropped before writing.
- **External flyers only**: Event flyers use validated Google Drive or external HTTPS links rather than Firebase Storage bandwidth.
- **No LLM / Gemini API calls**: Zero generative AI calls are made during quiz operations.

### Important Notice on Firebase Spark vs. Blaze Plans
- **Spark (Free) Tier** includes generous daily quotas for Authentication, Firestore (50k reads / 20k writes / 20k deletes per day), and Firebase Hosting.
- **Blaze (Pay-as-you-go) Plan** is **required** if you deploy **Cloud Functions for Firebase** or **Cloud Run** for the trusted backend scoring server.
- **Budget Alerts Are NOT Hard Caps**: Google Cloud / Firebase billing budget alerts send email notifications when thresholds are reached; they do **not** automatically halt billing. Always monitor usage dashboards during national-level exams and pair alerts with Cloud Run `max-instances` limits.

## 5. Known Technical Limitations — Browser Examination Security
A normal web application running inside a mobile or desktop browser operates within browser security sandboxes:
- **What IS reliably supported**: Fullscreen API exit detection, `window.focus` / `window.blur` focus monitoring, Page Visibility API (`visibilitychange`), Page Lifecycle interruptions, own-document Picture-in-Picture events, copy/paste/context-menu interception, server-authoritative timing, answer-key isolation, and dynamic participant/quiz watermarking to discourage leaks.
- **What CANNOT be reliably prevented or detected by any browser website**:
  - Operating-system screenshots or hardware screen recording.
  - Android system overlays, chat heads, floating third-party apps, or split-screen apps from other packages that do not steal document focus.
  - Operating-system-level shortcuts or forced app switching.
- **Governance Policy**: All browser integrity signals are classified as structured evidence for human review by Administrators and Quiz Masters — never automatic proof of misconduct, and a single interruption never triggers automatic disqualification.
- **Tablets**: Tablets are not certified for examinations in this phase because split-screen and floating multitasking windows increase ambiguity in focus/visibility signals.
- **Future Native Android Roadmap**: A dedicated native Android client can explore `WindowManager.LayoutParams.FLAG_SECURE` (to block standard screenshots/recordings) and Android Lock Task / Kiosk mode — noting that strict kiosk mode requires **Managed Device / Device Owner (MDM)** provisioning and cannot be enforced solely by an ordinary Play Store/APK install.
