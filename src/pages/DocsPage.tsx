import React from 'react';
import { CheckCircle2, Clock, ShieldAlert, Database } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { getFirebaseClientStatus } from '../lib/firebase';
import { BRANDING_CONFIG } from '../config/branding';

const ENV_FIELDS = [
  {
    name: 'VITE_MSN_LOGO_URL',
    scope: 'Client (Public HTTPS)',
    required: 'Optional (uses bundled emblem until set)',
    purpose: 'Official IMA MSN logo displayed exclusively in the sticky top navigation bar.',
  },
  {
    name: 'VITE_FIREBASE_API_KEY',
    scope: 'Client Web SDK',
    required: 'Required (or firebase-applet-config.json)',
    purpose: 'Firebase Web App API key from Project Settings.',
  },
  {
    name: 'VITE_FIREBASE_AUTH_DOMAIN',
    scope: 'Client Web SDK',
    required: 'Required (or firebase-applet-config.json)',
    purpose: 'Firebase Authentication domain (<project-id>.firebaseapp.com).',
  },
  {
    name: 'VITE_FIREBASE_PROJECT_ID',
    scope: 'Client Web SDK',
    required: 'Required (or firebase-applet-config.json)',
    purpose: 'Cloud Firestore & Firebase Project ID.',
  },
  {
    name: 'VITE_FIREBASE_STORAGE_BUCKET',
    scope: 'Client Web SDK',
    required: 'Optional (Flyers stay external)',
    purpose: 'Firebase Storage bucket (kept unused for flyers to stay within free Spark quotas).',
  },
  {
    name: 'VITE_FIREBASE_MESSAGING_SENDER_ID',
    scope: 'Client Web SDK',
    required: 'Recommended',
    purpose: 'Firebase Cloud Messaging sender ID.',
  },
  {
    name: 'VITE_FIREBASE_APP_ID',
    scope: 'Client Web SDK',
    required: 'Required (or firebase-applet-config.json)',
    purpose: 'Registered Firebase Web Application ID.',
  },
  {
    name: 'VITE_FIREBASE_MEASUREMENT_ID',
    scope: 'Client Web SDK',
    required: 'Optional',
    purpose: 'Google Analytics Measurement ID (if enabled).',
  },
  {
    name: 'VITE_FIREBASE_DATABASE_ID',
    scope: 'Client Web SDK',
    required: 'Optional (defaults to applet config)',
    purpose: 'Target Cloud Firestore database ID for Firebase Spark client SDK.',
  },
];

const FIRESTORE_COLLECTIONS = [
  { name: 'users', access: 'Self read/update (safe fields); Admin manage', purpose: 'Role-based identity records (ADMIN, QUIZ_MASTER, PARTICIPANT), Firebase uid, authProviders, accountStatus, and timestamps.' },
  { name: 'participants', access: 'Owner & Admin only', purpose: 'Protected participant personal details, college, batch, mobile, unique Participant ID.' },
  { name: 'quizzes', access: 'Published public read; Admin create/delete; Assigned QM config & live state', purpose: 'Event catalog, dynamic flyer metadata, examination config, schedule, and registration counter.' },
  { name: 'questions', access: 'Admin, Assigned QM, Registered Participant (Active / Post-Approval)', purpose: 'Question stems, options, marks, timers — zero answer keys.' },
  { name: 'answer_keys', access: 'Admin & Assigned QM only; Participants ONLY post-reveal / post-approval', purpose: 'Isolated correct option indices and explanations enforced via Cloud Firestore Security Rules.' },
  { name: 'question_bank', access: 'Owner, Council-shared QMs, Admin', purpose: 'Reusable subject/category medical MCQ bank.' },
  { name: 'registrations', access: 'Deterministic ID quizId_userId prevents duplicates', purpose: 'Event registration roster with atomic capacity tracking and client-side CSV export.' },
  { name: 'quiz_sessions', access: 'Owner read/resumption; Worker manages timestamps, order & active-tab lock; Admin/Assigned QM inspect', purpose: 'Authoritative session start/deadline timestamps, single-session lock fields, and randomized question order.' },
  { name: 'quiz_session_secrets', access: 'Worker service-account only (0 client access)', purpose: 'Confidential per-session option permutation maps (optionMaps) isolated from participant browsers.' },
  { name: 'enrollment_consents', access: 'Owner & Admin read; Worker writes atomically with registrations', purpose: 'Verifiable cryptographic SHA-256 acceptance records linking each registration to versioned examination-integrity terms.' },
  { name: 'responses', access: 'Worker validates active session & deadline; Host/Admin grade', purpose: 'Idempotent question responses guarded against duplicate submissions and replay attacks.' },
  { name: 'integrity_events', access: 'Admin & Assigned QM read; Worker POST /api/integrity/events write-only', purpose: 'Server-timestamped, rate-limited, debounced browser integrity logs for human review.' },
  { name: 'quiz_reports', access: 'Admin & Assigned QM; Participants read ONLY when APPROVED_PUBLISHED', purpose: 'Precomputed final rankings, score statistics, and Admin approval audit.' },
  { name: 'live_sessions', access: 'Admin, Assigned QM read/write via Worker; Registered Participant onSnapshot read', purpose: 'Single-document real-time host control state (released question, deadline, pause, Display Leaderboard toggle).' },
  { name: 'live_responses', access: 'Worker grades strictly within active questionDeadlineAt', purpose: 'Idempotent live question answers locked by shared questionDeadlineAt and Worker verification.' },
  { name: 'live_leaderboards', access: 'Worker write; Participants ONLY when host enables view', purpose: 'Host-synchronized dynamic live rankings updated via onSnapshot() as validated answers are graded.' },
  { name: 'quiz_results', access: 'Owner read ONLY after Admin approval; Host prepare, Admin approve', purpose: 'Finalized official per-participant scorecards generated when the host ends the live session.' },
  { name: 'audit_logs', access: 'Admin read; Worker / Admin / QM append-only create', purpose: 'Immutable record of administrative, security review, examination, and live-host lifecycle actions.' },
];

interface DocsPageProps {
  embedded?: boolean;
}

export function DocsPage({ embedded = false }: DocsPageProps) {
  const { platformStatus } = useAuth();
  const clientStatus = getFirebaseClientStatus();

  const Wrapper = embedded ? 'div' : 'main';
  const wrapperClass = embedded
    ? 'space-y-8'
    : 'mx-auto w-full max-w-5xl flex-1 px-4 py-8 sm:px-6 lg:px-8 space-y-8';

  return (
    <Wrapper className={wrapperClass}>
      <div className="space-y-2">
        <p className="font-mono text-[11px] font-semibold tracking-[0.14em] uppercase text-[#0F766E] dark:text-[#66D6CB]">
          Firebase Spark Architecture &amp; Security Documentation
        </p>
        <h1 className="font-display text-3xl font-bold uppercase tracking-wide text-[#111B20] dark:text-[#E8E8DE] sm:text-4xl">
          Firebase Configuration, Database Schema &amp; Security Rules
        </h1>
        <p className="text-sm text-[#3E4D54] dark:text-[#A6B1B6] max-w-3xl leading-relaxed">
          Administrator reference specification for the 100% free Firebase Spark deployment: Firebase
          Hosting (<code className="font-mono text-[#0F766E] dark:text-[#66D6CB]">dist/</code>), Firebase Authentication
          (Google &amp; Email/Password), Cloud Firestore (
          <code className="font-mono text-[#0F766E] dark:text-[#66D6CB]">{clientStatus.databaseId}</code>), real-time{' '}
          <code className="font-mono text-[#0F766E] dark:text-[#66D6CB]">onSnapshot()</code> synchronization, and
          Security Rules enforcement — with zero Cloud Functions, Cloud Run, or paid servers.
        </p>
      </div>

      {/* Live Connection Readiness Summary */}
      <section className="grid grid-cols-1 gap-4 sm:grid-cols-3">
        <div className="rounded-sm border border-[#111B20]/15 dark:border-[#75838A]/30 bg-white dark:bg-[#172329] p-5 shadow-sm">
          <div className="flex items-center gap-2 font-mono text-[11px] font-medium uppercase tracking-wider text-[#5A6870] dark:text-[#75838A]">
            {clientStatus.isConfigured ? (
              <CheckCircle2 className="h-4 w-4 text-[#3F6212] dark:text-[#B9D96B]" aria-hidden="true" />
            ) : (
              <Clock className="h-4 w-4 text-amber-600 dark:text-amber-400" aria-hidden="true" />
            )}
            <span>Firebase Web SDK</span>
          </div>
          <p className="mt-2 font-display text-lg font-bold uppercase text-[#111B20] dark:text-[#E8E8DE]">
            {clientStatus.isConfigured ? 'Configured' : 'Pending Credentials'}
          </p>
          <p className="mt-1 text-xs text-[#3E4D54] dark:text-[#A6B1B6]">
            {clientStatus.isConfigured
              ? `Project: ${clientStatus.projectId} (${clientStatus.databaseId})`
              : `Missing ${clientStatus.missingKeys.length} required fields.`}
          </p>
        </div>

        <div className="rounded-sm border border-[#111B20]/15 dark:border-[#75838A]/30 bg-white dark:bg-[#172329] p-5 shadow-sm">
          <div className="flex items-center gap-2 font-mono text-[11px] font-medium uppercase tracking-wider text-[#5A6870] dark:text-[#75838A]">
            {platformStatus?.firebaseServerConfigured ? (
              <CheckCircle2 className="h-4 w-4 text-[#3F6212] dark:text-[#B9D96B]" aria-hidden="true" />
            ) : (
              <Clock className="h-4 w-4 text-amber-600 dark:text-amber-400" aria-hidden="true" />
            )}
            <span>Cloud Firestore Persistence</span>
          </div>
          <p className="mt-2 font-display text-lg font-bold uppercase text-[#111B20] dark:text-[#E8E8DE]">
            {platformStatus?.firebaseServerConfigured ? 'Spark Plan Active' : 'Connecting'}
          </p>
          <p className="mt-1 text-xs text-[#3E4D54] dark:text-[#A6B1B6]">
            Active mode:{' '}
            {platformStatus?.persistenceMode === 'FIRESTORE'
              ? `Direct Spark SDK (${platformStatus.databaseId || '(default)'})`
              : 'Pending Firebase config'}
          </p>
        </div>

        <div className="rounded-sm border border-[#111B20]/15 dark:border-[#75838A]/30 bg-white dark:bg-[#172329] p-5 shadow-sm">
          <div className="flex items-center gap-2 font-mono text-[11px] font-medium uppercase tracking-wider text-[#5A6870] dark:text-[#75838A]">
            {BRANDING_CONFIG.MSN_LOGO_URL ? (
              <CheckCircle2 className="h-4 w-4 text-[#3F6212] dark:text-[#B9D96B]" aria-hidden="true" />
            ) : (
              <Clock className="h-4 w-4 text-[#0F766E] dark:text-[#66D6CB]" aria-hidden="true" />
            )}
            <span>MSN Navbar Logo URL</span>
          </div>
          <p className="mt-2 font-display text-lg font-bold uppercase text-[#111B20] dark:text-[#E8E8DE]">
            {BRANDING_CONFIG.MSN_LOGO_URL ? 'Custom URL Set' : 'Bundled Institutional Logo'}
          </p>
          <p className="mt-1 text-xs text-[#3E4D54] dark:text-[#A6B1B6]">
            Configurable in one file:{' '}
            <code className="font-mono text-[#0F766E] dark:text-[#66D6CB]">src/config/branding.ts</code> or{' '}
            <code className="font-mono text-[#0F766E] dark:text-[#66D6CB]">VITE_MSN_LOGO_URL</code>.
          </p>
        </div>
      </section>

      {/* Remaining Firebase Console Setup Checklist */}
      <section className="rounded-sm border border-[#0F766E]/30 dark:border-[#66D6CB]/35 bg-white dark:bg-[#172329] p-6 space-y-4 shadow-sm">
        <div>
          <h2 className="font-display text-xl font-bold uppercase tracking-wide text-[#111B20] dark:text-[#E8E8DE]">
            Firebase Spark Console Checklist (One-Time Project Setup)
          </h2>
          <p className="mt-1 text-xs text-[#3E4D54] dark:text-[#A6B1B6]">
            Verify these settings in Firebase Console whenever deploying or testing Google Sign-In,
            Email/Password Auth, and Firestore Security Rules on the free Spark tier:
          </p>
        </div>
        <ol className="list-decimal pl-5 space-y-2 text-sm text-[#3E4D54] dark:text-[#A6B1B6]">
          <li>
            <strong className="text-[#111B20] dark:text-[#E8E8DE]">Provisioned Cloud Firestore Database:</strong> Provisioned via{' '}
            <code className="font-mono text-xs text-[#0F766E] dark:text-[#66D6CB]">firebase-applet-config.json</code> targeting{' '}
            <code className="font-mono text-xs text-[#0F766E] dark:text-[#66D6CB]">{clientStatus.databaseId}</code> in project{' '}
            <code className="font-mono text-xs text-[#0F766E] dark:text-[#66D6CB]">{clientStatus.projectId ?? 'ima-msn-national'}</code>.
          </li>
          <li>
            <strong className="text-[#111B20] dark:text-[#E8E8DE]">Authentication Sign-In Providers:</strong> Verify{' '}
            <strong className="text-[#111B20] dark:text-[#E8E8DE]">Google</strong> and{' '}
            <strong className="text-[#111B20] dark:text-[#E8E8DE]">Email/Password</strong> are enabled in Firebase Console → Authentication → Sign-in method.
          </li>
          <li>
            <strong className="text-[#111B20] dark:text-[#E8E8DE]">Authorized Domains for Google Sign-In &amp; Password Reset:</strong> In
            Authentication → Settings → Authorized domains, verify all active hostnames and Firebase Hosting domains are listed.
          </li>
          <li>
            <strong className="text-[#111B20] dark:text-[#E8E8DE]">Firestore Security Rules &amp; Indexes:</strong> Deploy{' '}
            <code className="font-mono text-xs text-[#0F766E] dark:text-[#66D6CB]">firebase/firestore.rules</code> and{' '}
            <code className="font-mono text-xs text-[#0F766E] dark:text-[#66D6CB]">firebase/firestore.indexes.json</code> via{' '}
            <code className="font-mono text-xs text-[#0F766E] dark:text-[#66D6CB]">firebase deploy --only hosting,firestore</code>.
          </li>
          <li>
            <strong className="text-[#111B20] dark:text-[#E8E8DE]">Account Linking &amp; Role Safety:</strong> New self-signups via Google or
            Email/Password are strictly assigned <code className="font-mono text-xs text-[#0F766E] dark:text-[#66D6CB]">PARTICIPANT</code> by
            Firestore Security Rules. Only verified Super Admins and Admins can create or promote{' '}
            <code className="font-mono text-xs text-[#0F766E] dark:text-[#66D6CB]">ADMIN</code> or{' '}
            <code className="font-mono text-xs text-[#0F766E] dark:text-[#66D6CB]">QUIZ_MASTER</code> accounts.
          </li>
        </ol>
      </section>

      {/* Client Environment Fields Table */}
      <section className="rounded-sm border border-[#111B20]/15 dark:border-[#75838A]/30 bg-white dark:bg-[#172329] overflow-hidden shadow-sm">
        <div className="border-b border-[#111B20]/12 dark:border-[#75838A]/25 px-6 py-4">
          <h2 className="font-display text-xl font-bold uppercase tracking-wide text-[#111B20] dark:text-[#E8E8DE]">
            Client Environment Variables (.env.example)
          </h2>
          <p className="mt-1 text-xs text-[#3E4D54] dark:text-[#A6B1B6]">
            Zero private server secrets required. Public Firebase Web SDK configuration loads from{' '}
            <code className="font-mono text-[#0F766E] dark:text-[#66D6CB]">firebase-applet-config.json</code> or Vite build variables.
          </p>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-[#111B20]/12 dark:border-[#75838A]/25 bg-[#EAECE4] dark:bg-[#0C1317] font-mono text-[11px] uppercase tracking-wider text-[#5A6870] dark:text-[#75838A]">
              <tr>
                <th className="px-4 py-3 font-semibold">Variable Name</th>
                <th className="px-4 py-3 font-semibold">Scope</th>
                <th className="px-4 py-3 font-semibold">Requirement</th>
                <th className="px-4 py-3 font-semibold">Purpose</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#111B20]/10 dark:divide-[#75838A]/20">
              {ENV_FIELDS.map((field) => (
                <tr key={field.name} className="hover:bg-[#F4F5EF] dark:hover:bg-[#111B20]/60">
                  <td className="px-4 py-3 font-mono font-medium text-[#0F766E] dark:text-[#66D6CB] whitespace-nowrap">
                    {field.name}
                  </td>
                  <td className="px-4 py-3 text-[#3E4D54] dark:text-[#A6B1B6] whitespace-nowrap">
                    {field.scope}
                  </td>
                  <td className="px-4 py-3 text-[#111B20] dark:text-[#E8E8DE] whitespace-nowrap">
                    {field.required}
                  </td>
                  <td className="px-4 py-3 text-[#3E4D54] dark:text-[#A6B1B6]">{field.purpose}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      {/* Firestore Collections Schema */}
      <section className="rounded-sm border border-[#111B20]/15 dark:border-[#75838A]/30 bg-white dark:bg-[#172329] overflow-hidden shadow-sm">
        <div className="flex items-center gap-2.5 border-b border-[#111B20]/12 dark:border-[#75838A]/25 px-6 py-4">
          <Database className="h-4 w-4 text-[#0F766E] dark:text-[#66D6CB]" aria-hidden="true" />
          <div>
            <h2 className="font-display text-xl font-bold uppercase tracking-wide text-[#111B20] dark:text-[#E8E8DE]">
              Cloud Firestore Schema &amp; Security Rules (firestore.rules)
            </h2>
            <p className="text-xs text-[#3E4D54] dark:text-[#A6B1B6]">
              16 isolated collections with strict RBAC, rule-enforced question deadlines, and separated answer_keys.
            </p>
          </div>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-[#111B20]/12 dark:border-[#75838A]/25 bg-[#EAECE4] dark:bg-[#0C1317] font-mono text-[11px] uppercase tracking-wider text-[#5A6870] dark:text-[#75838A]">
              <tr>
                <th className="px-4 py-3 font-semibold">Collection</th>
                <th className="px-4 py-3 font-semibold">Access Control Rule</th>
                <th className="px-4 py-3 font-semibold">Purpose</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#111B20]/10 dark:divide-[#75838A]/20">
              {FIRESTORE_COLLECTIONS.map((col) => (
                <tr key={col.name} className="hover:bg-[#F4F5EF] dark:hover:bg-[#111B20]/60">
                  <td className="px-4 py-3 font-mono font-semibold text-[#3F6212] dark:text-[#B9D96B] whitespace-nowrap">
                    {col.name}
                  </td>
                  <td className="px-4 py-3 text-[#111B20] dark:text-[#E8E8DE]">{col.access}</td>
                  <td className="px-4 py-3 text-[#3E4D54] dark:text-[#A6B1B6]">{col.purpose}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      {/* Cost Optimization & Free Spark Plan Architecture */}
      <section className="rounded-sm border border-[#111B20]/15 dark:border-[#75838A]/30 bg-white dark:bg-[#172329] p-6 space-y-3 shadow-sm">
        <h2 className="font-display text-xl font-bold uppercase tracking-wide text-[#111B20] dark:text-[#E8E8DE]">
          100% Free Firebase Spark Plan Architecture
        </h2>
        <ul className="list-disc pl-5 space-y-2 text-sm text-[#3E4D54] dark:text-[#A6B1B6]">
          <li>
            <strong className="text-[#111B20] dark:text-[#E8E8DE]">Zero Per-Second Database Writes:</strong> Synchronized live countdown timers are
            driven by a single shared <code className="font-mono text-xs text-[#0F766E] dark:text-[#66D6CB]">questionDeadlineAt</code> timestamp in{' '}
            <code className="font-mono text-xs text-[#0F766E] dark:text-[#66D6CB]">live_sessions</code> — clients render smooth countdowns locally via{' '}
            <code className="font-mono text-xs text-[#0F766E] dark:text-[#66D6CB]">onSnapshot()</code> and Security Rules reject late submissions using{' '}
            <code className="font-mono text-xs text-[#0F766E] dark:text-[#66D6CB]">request.time</code>.
          </li>
          <li>
            <strong className="text-[#111B20] dark:text-[#E8E8DE]">Filtered, Paginated Queries &amp; Single-Document Live Sync:</strong> Participant
            quiz feeds query only published/completed quizzes with explicit page limits, while{' '}
            <code className="font-mono text-xs text-[#0F766E] dark:text-[#66D6CB]">live_sessions</code> and{' '}
            <code className="font-mono text-xs text-[#0F766E] dark:text-[#66D6CB]">live_leaderboards</code> avoid WebSocket servers or collection scans.
          </li>
          <li>
            <strong className="text-[#111B20] dark:text-[#E8E8DE]">External Event Flyers &amp; Client-Side CSV Exports:</strong> Event flyers stay
            externally hosted and CSV rosters/scorecards are generated directly in-browser without Storage or Cloud Functions charges.
          </li>
          <li>
            <strong className="text-[#111B20] dark:text-[#E8E8DE]">Static Hosting Only (No Blaze Required):</strong> Frontend assets deploy from{' '}
            <code className="font-mono text-xs text-[#0F766E] dark:text-[#66D6CB]">dist/</code> to Firebase Hosting with SPA rewrites to{' '}
            <code className="font-mono text-xs text-[#0F766E] dark:text-[#66D6CB]">/index.html</code> — zero Cloud Functions, Cloud Run, or Cloud Tasks.
          </li>
        </ul>
      </section>

      {/* Known Browser Security Limitations */}
      <section className="rounded-sm border border-amber-500/40 bg-amber-50 dark:border-amber-400/35 dark:bg-amber-950/20 p-6 space-y-3">
        <div className="flex items-center gap-2 text-amber-800 dark:text-amber-300">
          <ShieldAlert className="h-5 w-5" aria-hidden="true" />
          <h2 className="font-display text-xl font-bold uppercase tracking-wide">
            Security Modes, Retention &amp; Technical Limitations
          </h2>
        </div>
        <div className="space-y-2.5 text-sm text-amber-950/90 dark:text-amber-100/90 leading-relaxed">
          <p>
            Examinations support three configurable security presets managed per event:{' '}
            <strong className="text-amber-950 dark:text-amber-200">Standard Safe Mode</strong> (connectivity and
            session restoration only),{' '}
            <strong className="text-amber-950 dark:text-amber-200">Enhanced Integrity Mode</strong> (fullscreen, focus,
            visibility, clipboard/context-menu logging, dynamic watermark, and single-tab lock), and{' '}
            <strong className="text-amber-950 dark:text-amber-200">Strict Proctored Mode</strong> (tightened risk
            thresholds, forward-only navigation in individual exams, and mandatory Administrator
            review on High-Risk sessions). All browser telemetry routes through the Cloudflare
            Worker endpoint <code className="font-mono text-xs text-amber-800 dark:text-amber-300">POST /api/integrity/events</code>{' '}
            with server-stamped timestamps and confidential scoring weights hidden from candidates.
          </p>
          <p>
            <strong className="text-amber-950 dark:text-amber-200">Privacy &amp; Data Retention:</strong> Only
            event-time browser monitoring signals, session identifiers, and timestamps are stored —
            no continuous webcam video, audio, OS file inspection, or background desktop tracking is
            performed. Retention duration is configurable per committee policy and must be finalized
            by Administrators prior to public rollout.
          </p>
          <p>
            <strong className="text-amber-950 dark:text-amber-200">Explicit Non-Claims:</strong> This web application does not claim to detect or
            block OS screenshots, hardware screen recordings, Android floating chat heads,
            third-party app overlays, or OS shortcuts. All logged events are presented to
            Administrators and Quiz Masters as structured evidence for human review — never
            automatic proof of cheating.
          </p>
        </div>
      </section>
    </Wrapper>
  );
}
