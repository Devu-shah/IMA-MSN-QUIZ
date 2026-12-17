import React from 'react';
import { CheckCircle2, Clock, ShieldAlert, Database } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { getFirebaseClientStatus } from '../lib/firebase';
import { BRANDING_CONFIG } from '../config/branding';

const SECRET_FIELDS = [
  {
    name: 'VITE_MSN_LOGO_URL',
    scope: 'Client (Public HTTPS)',
    required: 'Optional (uses neutral placeholder until set)',
    purpose: 'Official IMA MSN logo displayed exclusively in the sticky top navigation bar.',
  },
  {
    name: 'VITE_FIREBASE_API_KEY',
    scope: 'Client Web SDK',
    required: 'Required for Firebase',
    purpose: 'Firebase Web App API key from Project Settings.',
  },
  {
    name: 'VITE_FIREBASE_AUTH_DOMAIN',
    scope: 'Client Web SDK',
    required: 'Required for Firebase',
    purpose: 'Firebase Authentication domain (<project-id>.firebaseapp.com).',
  },
  {
    name: 'VITE_FIREBASE_PROJECT_ID',
    scope: 'Client Web SDK',
    required: 'Required for Firebase',
    purpose: 'Cloud Firestore & Firebase Project ID.',
  },
  {
    name: 'VITE_FIREBASE_STORAGE_BUCKET',
    scope: 'Client Web SDK',
    required: 'Optional (Flyers stay external)',
    purpose: 'Firebase Storage bucket (kept unused for flyers to minimize costs).',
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
    required: 'Required for Firebase',
    purpose: 'Registered Firebase Web Application ID.',
  },
  {
    name: 'VITE_FIREBASE_MEASUREMENT_ID',
    scope: 'Client Web SDK',
    required: 'Optional',
    purpose: 'Google Analytics Measurement ID (if enabled).',
  },
  {
    name: 'FIREBASE_PROJECT_ID',
    scope: 'Server-Only Secret',
    required: 'Required for Backend Firestore',
    purpose: 'Server-side Firebase Admin project identifier.',
  },
  {
    name: 'FIREBASE_DATABASE_ID',
    scope: 'Server-Only Secret',
    required: 'Optional (defaults to "(default)")',
    purpose: 'Defaults to "(default)" Cloud Firestore database. Set only if targeting a non-default database ID.',
  },
  {
    name: 'FIREBASE_SERVICE_ACCOUNT_JSON',
    scope: 'Server-Only Secret',
    required: 'Required (or split email + key)',
    purpose: 'Full Firebase Admin Service Account JSON for trusted backend scoring & audit writes.',
  },
  {
    name: 'FIREBASE_CLIENT_EMAIL / FIREBASE_PRIVATE_KEY',
    scope: 'Server-Only Secret',
    required: 'Alternative to JSON',
    purpose: 'Split service account credentials if your secrets manager prefers separate fields.',
  },
  {
    name: 'SESSION_SECRET',
    scope: 'Server-Only Secret',
    required: 'Required in Production',
    purpose: 'Minimum 32-byte random secret for HMAC-SHA256 bearer session token signing.',
  },
  {
    name: 'ADMIN_BOOTSTRAP_PASSCODE',
    scope: 'Server-Only Secret',
    required: 'Recommended in Production',
    purpose: 'Optional server passcode gating the one-time initial Administrator account claim.',
  },
];

const FIRESTORE_COLLECTIONS = [
  { name: 'users', access: 'Self read; Admin manage', purpose: 'Role-based identity records (ADMIN, QUIZ_MASTER, PARTICIPANT), Firebase uid, authProviders, accountStatus, and timestamps.' },
  { name: 'participants', access: 'Owner & Admin only', purpose: 'Protected participant personal details, college, batch, mobile, unique Participant ID.' },
  { name: 'quizzes', access: 'Published public read; Admin create/delete; Assigned QM config', purpose: 'Event catalog, dynamic flyer metadata, examination config, schedule.' },
  { name: 'questions', access: 'Admin, Assigned QM, Registered Participant (LIVE only)', purpose: 'Question stems, options, marks, timers — strictly zero answer keys.' },
  { name: 'answer_keys', access: 'Admin & Assigned QM only (NEVER Participants)', purpose: 'Isolated correct option indices and explanations for trusted backend scoring.' },
  { name: 'question_bank', access: 'Owner, Council-shared QMs, Admin', purpose: 'Reusable subject/category medical MCQ bank.' },
  { name: 'registrations', access: 'Deterministic ID quizId_userId prevents duplicates', purpose: 'Event registration roster with capacity tracking and CSV export.' },
  { name: 'quiz_sessions', access: 'Trusted backend writes only', purpose: 'Server-authoritative start/deadline timestamps, randomized question/option maps.' },
  { name: 'responses', access: 'Trusted backend writes only', purpose: 'Idempotent question responses, server response durations, server-graded marks.' },
  { name: 'integrity_events', access: 'Admin & Assigned QM read; backend append-only', purpose: 'Debounced, structured browser integrity logs for human review.' },
  { name: 'quiz_reports', access: 'Participants read ONLY when APPROVED_PUBLISHED', purpose: 'Precomputed final rankings, score statistics, and Admin approval audit.' },
  { name: 'live_sessions', access: 'Admin, Assigned QM, Registered Participant read; backend write only', purpose: 'Single-document real-time host control state (released question, deadline, pause, Display Leaderboard toggle).' },
  { name: 'live_responses', access: 'Owner, Admin, Assigned QM read; backend write only', purpose: 'Idempotent live question answers graded strictly server-side against isolated answer_keys.' },
  { name: 'live_leaderboards', access: 'Admin & QM read; Participants ONLY when host enables view', purpose: 'Backend-maintained dynamic live rankings updated atomically as validated answers arrive.' },
  { name: 'quiz_results', access: 'Owner read ONLY after Admin approval; backend write only', purpose: 'Finalized official per-participant scorecards generated when the host ends the live session.' },
  { name: 'audit_logs', access: 'Admin read; backend append-only', purpose: 'Immutable record of administrative, examination, and live-host lifecycle actions.' },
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
        <p className="font-mono text-[11px] font-semibold tracking-[0.14em] uppercase text-[#66D6CB]">
          Architecture, Firebase Setup &amp; Security Documentation
        </p>
        <h1 className="font-display text-3xl font-bold uppercase tracking-wide text-[#E8E8DE] sm:text-4xl">
          Firebase Configuration, Database Schema &amp; Security Boundaries
        </h1>
        <p className="text-sm text-[#A6B1B6] max-w-3xl leading-relaxed">
          Administrator reference specification for Firebase Authentication (Google &amp;
          Email/Password), the provisioned Cloud Firestore database (
          <code className="font-mono text-[#66D6CB]">{clientStatus.databaseId}</code>), Security
          Rules, cost optimization, and browser examination integrity boundaries.
        </p>
      </div>

      {/* Live Connection Readiness Summary */}
      <section className="grid grid-cols-1 gap-4 sm:grid-cols-3">
        <div className="rounded-sm border border-[#75838A]/30 bg-[#172329] p-5">
          <div className="flex items-center gap-2 font-mono text-[11px] font-medium uppercase tracking-wider text-[#75838A]">
            {clientStatus.isConfigured ? (
              <CheckCircle2 className="h-4 w-4 text-[#B9D96B]" aria-hidden="true" />
            ) : (
              <Clock className="h-4 w-4 text-amber-400" aria-hidden="true" />
            )}
            <span>Firebase Web SDK</span>
          </div>
          <p className="mt-2 font-display text-lg font-bold uppercase text-[#E8E8DE]">
            {clientStatus.isConfigured ? 'Configured' : 'Pending Credentials'}
          </p>
          <p className="mt-1 text-xs text-[#A6B1B6]">
            {clientStatus.isConfigured
              ? `Project: ${clientStatus.projectId} (${clientStatus.databaseId})`
              : `Missing ${clientStatus.missingKeys.length} required fields.`}
          </p>
        </div>

        <div className="rounded-sm border border-[#75838A]/30 bg-[#172329] p-5">
          <div className="flex items-center gap-2 font-mono text-[11px] font-medium uppercase tracking-wider text-[#75838A]">
            {platformStatus?.firebaseServerConfigured ? (
              <CheckCircle2 className="h-4 w-4 text-[#B9D96B]" aria-hidden="true" />
            ) : (
              <Clock className="h-4 w-4 text-amber-400" aria-hidden="true" />
            )}
            <span>Backend Firestore Admin</span>
          </div>
          <p className="mt-2 font-display text-lg font-bold uppercase text-[#E8E8DE]">
            {platformStatus?.firebaseServerConfigured ? 'Configured' : 'Pending Credentials'}
          </p>
          <p className="mt-1 text-xs text-[#A6B1B6]">
            Active mode:{' '}
            {platformStatus?.persistenceMode === 'FIRESTORE'
              ? `Cloud Firestore (${platformStatus.databaseId || '(default)'})`
              : 'Local server store (zero demo data)'}
          </p>
        </div>

        <div className="rounded-sm border border-[#75838A]/30 bg-[#172329] p-5">
          <div className="flex items-center gap-2 font-mono text-[11px] font-medium uppercase tracking-wider text-[#75838A]">
            {BRANDING_CONFIG.MSN_LOGO_URL ? (
              <CheckCircle2 className="h-4 w-4 text-[#B9D96B]" aria-hidden="true" />
            ) : (
              <Clock className="h-4 w-4 text-[#66D6CB]" aria-hidden="true" />
            )}
            <span>MSN Navbar Logo URL</span>
          </div>
          <p className="mt-2 font-display text-lg font-bold uppercase text-[#E8E8DE]">
            {BRANDING_CONFIG.MSN_LOGO_URL ? 'Custom URL Set' : 'Bundled Institutional Logo'}
          </p>
          <p className="mt-1 text-xs text-[#A6B1B6]">
            Configurable in one file: <code className="font-mono text-[#66D6CB]">src/config/branding.ts</code> or{' '}
            <code className="font-mono text-[#66D6CB]">VITE_MSN_LOGO_URL</code>.
          </p>
        </div>
      </section>

      {/* Remaining Firebase Console Setup Checklist */}
      <section className="rounded-sm border border-[#66D6CB]/35 bg-[#172329] p-6 space-y-4">
        <div>
          <h2 className="font-display text-xl font-bold uppercase tracking-wide text-[#E8E8DE]">
            Firebase Console Manual Checklist (One-Time Project Setup)
          </h2>
          <p className="mt-1 text-xs text-[#A6B1B6]">
            Verify these settings in Firebase Console whenever deploying or testing Google Sign-In
            and Firestore persistence:
          </p>
        </div>
        <ol className="list-decimal pl-5 space-y-2 text-sm text-[#A6B1B6]">
          <li>
            <strong className="text-[#E8E8DE]">Provisioned Cloud Firestore Database:</strong> Provisioned via{' '}
            <code className="font-mono text-xs text-[#66D6CB]">firebase-applet-config.json</code> targeting{' '}
            <code className="font-mono text-xs text-[#66D6CB]">{clientStatus.databaseId}</code> in project{' '}
            <code className="font-mono text-xs text-[#66D6CB]">{clientStatus.projectId ?? 'ima-msn-national'}</code>.
          </li>
          <li>
            <strong className="text-[#E8E8DE]">Authentication Sign-In Providers:</strong> Google Sign-In is configured
            automatically. In Firebase Console → Authentication → Sign-in method, verify{' '}
            <strong className="text-[#E8E8DE]">Email/Password</strong> is enabled if participants register with email/password.
          </li>
          <li>
            <strong className="text-[#E8E8DE]">Authorized Domains for Google Sign-In &amp; Password Reset:</strong> In
            Authentication → Settings → Authorized domains, verify all active hostnames and Firebase Hosting domains are listed.
          </li>
          <li>
            <strong className="text-[#E8E8DE]">Firestore Security Rules:</strong> Deployed from{' '}
            <code className="font-mono text-xs text-[#66D6CB]">firestore.rules</code> so only verified admins,
            assigned quiz masters, and registered participants obey role boundaries.
          </li>
          <li>
            <strong className="text-[#E8E8DE]">Account Linking &amp; Role Safety:</strong> New self-signups via Google or
            Email/Password are strictly assigned <code className="font-mono text-xs text-[#66D6CB]">PARTICIPANT</code>.
            Returning users signing in with a verified email across providers reuse their existing profile without duplicating records.
          </li>
        </ol>
      </section>

      {/* Secret Fields Table */}
      <section className="rounded-sm border border-[#75838A]/30 bg-[#172329] overflow-hidden">
        <div className="border-b border-[#75838A]/25 px-6 py-4">
          <h2 className="font-display text-xl font-bold uppercase tracking-wide text-[#E8E8DE]">
            Environment &amp; Secret Fields (.env.example)
          </h2>
          <p className="mt-1 text-xs text-[#A6B1B6]">
            Managed through environment secrets. Secret values are never committed to source code
            or exposed in frontend UI.
          </p>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-[#75838A]/25 bg-[#0C1317] font-mono text-[11px] uppercase tracking-wider text-[#75838A]">
              <tr>
                <th className="px-4 py-3 font-semibold">Variable Name</th>
                <th className="px-4 py-3 font-semibold">Scope</th>
                <th className="px-4 py-3 font-semibold">Requirement</th>
                <th className="px-4 py-3 font-semibold">Purpose</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#75838A]/20">
              {SECRET_FIELDS.map((field) => (
                <tr key={field.name} className="hover:bg-[#111B20]/60">
                  <td className="px-4 py-3 font-mono font-medium text-[#66D6CB] whitespace-nowrap">
                    {field.name}
                  </td>
                  <td className="px-4 py-3 text-[#A6B1B6] whitespace-nowrap">{field.scope}</td>
                  <td className="px-4 py-3 text-[#E8E8DE] whitespace-nowrap">{field.required}</td>
                  <td className="px-4 py-3 text-[#A6B1B6]">{field.purpose}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      {/* Firestore Collections Schema */}
      <section className="rounded-sm border border-[#75838A]/30 bg-[#172329] overflow-hidden">
        <div className="flex items-center gap-2.5 border-b border-[#75838A]/25 px-6 py-4">
          <Database className="h-4 w-4 text-[#66D6CB]" aria-hidden="true" />
          <div>
            <h2 className="font-display text-xl font-bold uppercase tracking-wide text-[#E8E8DE]">
              Cloud Firestore Schema &amp; Security Rules (firestore.rules)
            </h2>
            <p className="text-xs text-[#A6B1B6]">
              16 isolated collections with strict RBAC, host-gated live questions, and separated answer_keys.
            </p>
          </div>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-[#75838A]/25 bg-[#0C1317] font-mono text-[11px] uppercase tracking-wider text-[#75838A]">
              <tr>
                <th className="px-4 py-3 font-semibold">Collection</th>
                <th className="px-4 py-3 font-semibold">Access Control Rule</th>
                <th className="px-4 py-3 font-semibold">Purpose</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#75838A]/20">
              {FIRESTORE_COLLECTIONS.map((col) => (
                <tr key={col.name} className="hover:bg-[#111B20]/60">
                  <td className="px-4 py-3 font-mono font-semibold text-[#B9D96B] whitespace-nowrap">
                    {col.name}
                  </td>
                  <td className="px-4 py-3 text-[#E8E8DE]">{col.access}</td>
                  <td className="px-4 py-3 text-[#A6B1B6]">{col.purpose}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      {/* Cost Optimization & Spark vs Blaze Notice */}
      <section className="rounded-sm border border-[#75838A]/30 bg-[#172329] p-6 space-y-3">
        <h2 className="font-display text-xl font-bold uppercase tracking-wide text-[#E8E8DE]">
          Cost Optimization &amp; Firebase Functions Architecture
        </h2>
        <ul className="list-disc pl-5 space-y-2 text-sm text-[#A6B1B6]">
          <li>
            <strong className="text-[#E8E8DE]">Zero Per-Second Database Writes:</strong> Synchronized live countdown timers are
            driven by a single server-authoritative <code className="font-mono text-xs text-[#66D6CB]">questionDeadlineAt</code> timestamp in{' '}
            <code className="font-mono text-xs text-[#66D6CB]">live_sessions</code> — clients render smooth countdowns locally without polling.
          </li>
          <li>
            <strong className="text-[#E8E8DE]">Filtered, Paginated Queries &amp; Single-Document Live Sync:</strong> Participant
            quiz feeds query only published/completed quizzes with explicit page limits, and
            single-document <code className="font-mono text-xs text-[#66D6CB]">live_sessions</code> /{' '}
            <code className="font-mono text-xs text-[#66D6CB]">live_leaderboards</code> reads supplement real-time listeners without unnecessary collection scans.
          </li>
          <li>
            <strong className="text-[#E8E8DE]">External Event Flyers:</strong> Event flyers remain externally hosted (Google
            Drive or HTTPS URL) instead of consuming Firebase Storage bandwidth.
          </li>
          <li>
            <strong className="text-[#E8E8DE]">Firebase Hosting + Cloud Functions Gen 2:</strong> Frontend assets deploy from{' '}
            <code className="font-mono text-xs text-[#66D6CB]">dist/</code> to Firebase Hosting with{' '}
            <code className="font-mono text-xs text-[#66D6CB]">/api/**</code> rewritten to the Cloud Functions Gen 2{' '}
            <code className="font-mono text-xs text-[#66D6CB]">api</code> endpoint in <code className="font-mono text-xs text-[#66D6CB]">asia-south1</code>.
          </li>
        </ul>
      </section>

      {/* Known Browser Security Limitations */}
      <section className="rounded-sm border border-amber-400/35 bg-amber-950/20 p-6 space-y-3">
        <div className="flex items-center gap-2 text-amber-300">
          <ShieldAlert className="h-5 w-5" aria-hidden="true" />
          <h2 className="font-display text-xl font-bold uppercase tracking-wide">
            Known Technical Limitations — Browser-Based Examination Security
          </h2>
        </div>
        <div className="space-y-2 text-sm text-amber-100/90 leading-relaxed">
          <p>
            A standard web browser cannot inspect other applications or enforce OS-level lockdowns.
            Accordingly, this platform implements only technically valid browser signals (Fullscreen
            API, <code className="font-mono text-xs text-amber-300">window.focus/blur</code>, Page Visibility API, page lifecycle events,
            own-document Picture-in-Picture events, copy/paste/context-menu interception, and a
            dynamic participant watermark).
          </p>
          <p>
            <strong className="text-amber-200">Explicit Non-Claims:</strong> This web application does not claim to detect or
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
