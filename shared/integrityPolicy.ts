// ============================================================================
// MANDATORY EXAMINATION INTEGRITY DISCLOSURE & ENROLLMENT CONSENT POLICY
// Shared across Frontend Consent Modal and Cloudflare Worker Backend Enforcement.
// Computes canonical SHA-256 policy content hashes via Web Crypto.
// ============================================================================

export const CURRENT_INTEGRITY_POLICY_VERSION = '2026-v1';

export const INTEGRITY_POLICY_TITLE = 'Examination Integrity & Fair-Play Notice';

export const CONSENT_CHECKBOX_LABEL =
  'I have read and understood the examination rules, integrity-monitoring notice and Terms & Conditions. I agree to comply with the examination requirements.';

export interface IntegrityNoticeBullet {
  id: string;
  heading: string;
  detail: string;
}

export const INTEGRITY_DISCLOSURE_BULLETS: IntegrityNoticeBullet[] = [
  {
    id: 'active-only',
    heading: 'Monitoring applies strictly during active examination sessions',
    detail:
      'Browser integrity signals are recorded only from the moment you enter a live examination room or start an active examination attempt until your session is submitted or closed.',
  },
  {
    id: 'monitored-events',
    heading: 'What browser activity signals may be recorded',
    detail:
      'Depending on the examination security mode, the platform may record browser tab switching, page visibility changes, window focus loss/restoration, fullscreen exits/entries, restricted clipboard actions (copy, cut, paste, context menu), network disconnections/reconnections, page reloads, and duplicate or conflicting session attempts.',
  },
  {
    id: 'timestamps-risk',
    heading: 'Authoritative timestamps and automated review scoring',
    detail:
      'All submitted signals receive authoritative server timestamps, bounded contextual metadata, and weighted risk-scoring summaries designed solely to assist Quiz Masters and National Council Administrators.',
  },
  {
    id: 'no-silent-biometrics',
    heading: 'No hidden hardware, camera, microphone, or external app access',
    detail:
      'This platform does not capture webcam video, record microphone audio, inspect other installed applications, run keystroke biometric profiling, or capture facial or emotion-recognition data.',
  },
  {
    id: 'technical-limitations',
    heading: 'Honest technical limitations of browser-based monitoring',
    detail:
      'Remote browser monitoring cannot prevent or reliably detect OS-level screenshots, external cameras or second devices, screen-recording tools outside the browser, or all possible forms of misconduct.',
  },
  {
    id: 'fair-human-review',
    heading: 'Signals are review evidence, never automatic proof of misconduct',
    detail:
      'Recorded browser interruptions, network drops, or accidental focus losses do not automatically disqualify you or invalidate your score. Flagged sessions undergo fair human review by the examination committee.',
  },
  {
    id: 'single-session',
    heading: 'One active session per participant at a time',
    detail:
      'Opening the same examination simultaneously in multiple tabs, windows, or devices generates a session conflict warning and raises a high-priority conflict signal on your attempt record.',
  },
  {
    id: 'timer-enforcement',
    heading: 'Server-controlled timers and automatic deadline submission',
    detail:
      'Question timers and examination deadlines are enforced strictly by the backend server. Refreshing the browser does not reset your examination timer; answers saved before expiration are preserved and auto-submitted when time ends.',
  },
  {
    id: 'no-unauthorized-assistance',
    heading: 'Independent completion without unauthorized assistance',
    detail:
      'You agree to complete the examination independently using only permitted resources defined by the organizing committee and without sharing questions, option orders, or answers during or after the exam window.',
  },
  {
    id: 'confidentiality',
    heading: 'Non-disclosure of examination questions and keys',
    detail:
      'Reproducing, redistributing, photographing, or publishing examination questions, clinical media, or official solutions without written authorization violates IMA MSN examination conduct rules.',
  },
  {
    id: 'data-access',
    heading: 'Who can view your consent and integrity logs',
    detail:
      'Your enrollment consent record and session integrity timeline are accessible only to you (your own consent status) and authorized Quiz Masters and National Council Administrators responsible for examination oversight.',
  },
  {
    id: 'privacy-retention',
    heading: 'Privacy and Data Retention Policy',
    detail:
      'Enrollment consent records, session metadata, and integrity audit logs are stored securely in Cloud Firestore for examination governance and dispute resolution. Specific log retention duration is configurable and must be finalized by National Council Administrators prior to public rollout.',
  },
  {
    id: 'voluntary-consent',
    heading: 'Mandatory acknowledgment required for enrollment',
    detail:
      'Providing explicit consent is required to register for an examination on this platform. You may decline and return to the dashboard at any time before confirming enrollment.',
  },
];

export const PRIVACY_AND_RETENTION_POLICY_SECTIONS: Array<{ title: string; body: string }> = [
  {
    title: 'Scope of Data Collected',
    body: 'When you enroll and participate, the portal records your verified participant identity, immutable timestamped enrollment consent, server-tracked attempt start and submission times, question responses, and active-session browser integrity signals (tab visibility, focus, fullscreen state, clipboard restrictions, network transitions, page reloads, and session conflicts).',
  },
  {
    title: 'Hardware & Privacy Boundaries',
    body: 'The platform never activates your camera or microphone, never collects biometric or facial-recognition signatures, and cannot read files or applications outside your examination browser tab.',
  },
  {
    title: 'Use & Fair Review Standard',
    body: 'Integrity logs exist exclusively to safeguard examination fairness for all medical student participants. Browser telemetry assists Administrator review and is never treated as standalone, conclusive proof of academic dishonesty.',
  },
  {
    title: 'Retention Configuration Notice',
    body: 'The exact archival and purge retention window for enrollment consents, session audit trails, and integrity logs is policy-configurable and must be finalized and published by IMA MSN National Council Administrators before public rollout.',
  },
];

export function buildCanonicalPolicyText(termsAndConditions?: string): string {
  const bullets = INTEGRITY_DISCLOSURE_BULLETS.map(
    (b, idx) => `${idx + 1}. ${b.heading}: ${b.detail}`
  ).join('\n');
  const trimmedTerms = (termsAndConditions ?? '').trim();
  return [
    `${INTEGRITY_POLICY_TITLE} (Version ${CURRENT_INTEGRITY_POLICY_VERSION})`,
    bullets,
    trimmedTerms ? `Examination Terms & Conditions:\n${trimmedTerms}` : '',
    `Confirmation: ${CONSENT_CHECKBOX_LABEL}`,
  ]
    .filter(Boolean)
    .join('\n\n');
}

export async function computePolicyContentHash(termsAndConditions?: string): Promise<string> {
  const canonical = buildCanonicalPolicyText(termsAndConditions);
  const bytes = new TextEncoder().encode(canonical);
  const subtle = globalThis.crypto?.subtle;
  if (subtle) {
    const digest = await subtle.digest('SHA-256', bytes);
    return Array.from(new Uint8Array(digest))
      .map((b) => b.toString(16).padStart(2, '0'))
      .join('');
  }
  // Deterministic fallback hash only if WebCrypto subtle is absent in an unusual runtime
  let h1 = 0x811c9dc5;
  for (let i = 0; i < bytes.length; i += 1) {
    h1 ^= bytes[i];
    h1 = Math.imul(h1, 0x01000193) >>> 0;
  }
  return `fnv1a-${h1.toString(16).padStart(8, '0')}`;
}
