// ============================================================================
// QUIZ INTEGRITY MONITOR — EVENT CLASSIFICATION, DEBOUNCING & RISK ENGINE
// Treats browser signals as structured evidence for human review, never
// auto-disqualifying a participant on a single interruption.
// Default weights/thresholds below are initial configurable values, not
// scientific proof of misconduct.
// ============================================================================

import { generateCsv } from './csv';
import type {
  ExaminationSecurityMode,
  IntegrityEventRecord,
  IntegrityEventType,
  IntegrityPolicyConfig,
  IntegrityRiskCategory,
  IntegrityRiskLevel,
  IntegritySeverity,
  IntegritySummary,
  QuizSessionRecord,
  RetainedViolatorRecord,
} from './types';

export const MAX_VIOLATIONS_BEFORE_KICK = 3;

// Complementary restoration signals paired with their originating action.
// These never increment violation count or create separate Firestore event docs.
export const COMPLEMENTARY_RESTORE_TYPES = new Set<IntegrityEventType>([
  'FOCUS_RESTORED',
  'TAB_VISIBLE',
  'FULLSCREEN_ENTER',
  'NETWORK_RECONNECTED',
  'SESSION_RESTORED',
]);

// Connectivity drops are informational and do NOT count as rule violations or trigger kicks.
export const NON_VIOLATION_SIGNAL_TYPES = new Set<IntegrityEventType>([
  'FOCUS_RESTORED',
  'TAB_VISIBLE',
  'FULLSCREEN_ENTER',
  'NETWORK_OFFLINE',
  'NETWORK_RECONNECTED',
  'SESSION_RESTORED',
]);

export const DEFAULT_EVENT_WEIGHTS: Record<IntegrityEventType, number> = {
  TAB_HIDDEN: 5,
  FULLSCREEN_EXIT: 5,
  COPY_ATTEMPT: 10,
  PASTE_ATTEMPT: 10,
  CUT_ATTEMPT: 10,
  CONFLICTING_SESSION: 20,
  FOCUS_LOST: 3,
  PAGE_INTERRUPTION: 4,
  PICTURE_IN_PICTURE_CHANGE: 5,
  CONTEXT_MENU_ATTEMPT: 2,
  PAGE_RELOAD: 2,
  FULLSCREEN_ENTER: 0,
  FOCUS_RESTORED: 0,
  TAB_VISIBLE: 0,
  NETWORK_OFFLINE: 0,
  NETWORK_RECONNECTED: 0,
  SESSION_RESTORED: 0,
};

export const DEFAULT_INTEGRITY_POLICY: IntegrityPolicyConfig = {
  securityMode: 'ENHANCED',
  requireFullscreen: true,
  warningThreshold: 4,
  suspiciousThreshold: 14,
  criticalThreshold: 25,
  moderateThreshold: 10,
  highThreshold: 20,
  debounceWindowMs: 1500,
  correlationWindowMs: 2500,
  restrictCopyPaste: true,
  enableDynamicWatermark: true,
  requireAdminReviewOnHighRisk: true,
  maxEventsPerMinute: 45,
  eventWeights: { ...DEFAULT_EVENT_WEIGHTS },
};

export const SECURITY_MODE_PRESETS: Record<
  ExaminationSecurityMode,
  {
    label: string;
    description: string;
    policyPatch: Partial<IntegrityPolicyConfig>;
    recommendedAllowRevisiting: boolean;
  }
> = {
  STANDARD: {
    label: 'Standard',
    description:
      'Authenticated access, single active session per candidate, server-enforced timer & randomized delivery, secure submission, and simultaneous-session conflict detection without browser restriction warnings.',
    policyPatch: {
      securityMode: 'STANDARD',
      requireFullscreen: false,
      restrictCopyPaste: false,
      enableDynamicWatermark: false,
      requireAdminReviewOnHighRisk: true,
    },
    recommendedAllowRevisiting: true,
  },
  ENHANCED: {
    label: 'Enhanced',
    description:
      'Includes Standard protections plus active browser monitoring (fullscreen, focus, visibility, clipboard, network/reload signals), integrity audit logging, and weighted human-review risk scoring.',
    policyPatch: {
      securityMode: 'ENHANCED',
      requireFullscreen: true,
      restrictCopyPaste: true,
      enableDynamicWatermark: true,
      requireAdminReviewOnHighRisk: true,
    },
    recommendedAllowRevisiting: true,
  },
  STRICT: {
    label: 'Strict',
    description:
      'Includes Enhanced monitoring plus dynamic candidate watermark, tightened navigation controls (question revisiting disabled by default), conflict lock warning, and mandatory administrator review flagging on High-risk sessions.',
    policyPatch: {
      securityMode: 'STRICT',
      requireFullscreen: true,
      restrictCopyPaste: true,
      enableDynamicWatermark: true,
      requireAdminReviewOnHighRisk: true,
      moderateThreshold: 8,
      highThreshold: 16,
      suspiciousThreshold: 12,
      criticalThreshold: 20,
    },
    recommendedAllowRevisiting: false,
  },
};

export function getIntegrityPolicyForSecurityMode(
  mode: ExaminationSecurityMode,
  overrides?: Partial<IntegrityPolicyConfig>
): IntegrityPolicyConfig {
  const preset = SECURITY_MODE_PRESETS[mode] ?? SECURITY_MODE_PRESETS.ENHANCED;
  return {
    ...DEFAULT_INTEGRITY_POLICY,
    ...preset.policyPatch,
    ...overrides,
    securityMode: mode,
    eventWeights: {
      ...DEFAULT_EVENT_WEIGHTS,
      ...(preset.policyPatch.eventWeights ?? {}),
      ...(overrides?.eventWeights ?? {}),
    },
  };
}

export const INTERRUPTIVE_INTEGRITY_TYPES = new Set<IntegrityEventType>([
  'FULLSCREEN_EXIT',
  'TAB_HIDDEN',
  'FOCUS_LOST',
  'PICTURE_IN_PICTURE_CHANGE',
  'PAGE_INTERRUPTION',
  'COPY_ATTEMPT',
  'PASTE_ATTEMPT',
  'CUT_ATTEMPT',
  'CONTEXT_MENU_ATTEMPT',
  'PAGE_RELOAD',
  'CONFLICTING_SESSION',
]);

export function isCountedViolationType(eventType: IntegrityEventType): boolean {
  return (
    INTERRUPTIVE_INTEGRITY_TYPES.has(eventType) &&
    !NON_VIOLATION_SIGNAL_TYPES.has(eventType)
  );
}

export function upsertRetainedViolator(
  existing: RetainedViolatorRecord[] | undefined,
  entry: RetainedViolatorRecord
): RetainedViolatorRecord[] {
  const list = Array.isArray(existing) ? [...existing] : [];
  const idx = list.findIndex((item) => item.userId === entry.userId);
  if (idx >= 0) {
    list[idx] = {
      ...list[idx],
      ...entry,
      totalViolations: Math.max(list[idx].totalViolations, entry.totalViolations),
      kickedAt: entry.kickedAt || list[idx].kickedAt,
    };
  } else {
    list.push(entry);
  }
  return list.slice(-500);
}

const NON_DEBOUNCED_TYPES = new Set<IntegrityEventType>([
  'FOCUS_RESTORED',
  'TAB_VISIBLE',
  'FULLSCREEN_ENTER',
  'NETWORK_RECONNECTED',
  'SESSION_RESTORED',
  'CONFLICTING_SESSION',
]);

export function classifyEventSeverity(eventType: IntegrityEventType): IntegritySeverity {
  switch (eventType) {
    case 'CONFLICTING_SESSION':
    case 'COPY_ATTEMPT':
    case 'PASTE_ATTEMPT':
    case 'CUT_ATTEMPT':
    case 'FULLSCREEN_EXIT':
    case 'TAB_HIDDEN':
    case 'PICTURE_IN_PICTURE_CHANGE':
      return 'HIGH';
    case 'FOCUS_LOST':
    case 'PAGE_INTERRUPTION':
      return 'MEDIUM';
    case 'CONTEXT_MENU_ATTEMPT':
    case 'PAGE_RELOAD':
      return 'LOW';
    case 'FULLSCREEN_ENTER':
    case 'FOCUS_RESTORED':
    case 'TAB_VISIBLE':
    case 'NETWORK_OFFLINE':
    case 'NETWORK_RECONNECTED':
    case 'SESSION_RESTORED':
    default:
      return 'INFO';
  }
}

/**
 * Determines whether a newly observed event should be debounced as a duplicate
 * of a recent identical event within debounceWindowMs.
 */
export function shouldDebounceEvent(
  recentEvents: Pick<IntegrityEventRecord, 'eventType' | 'timestamp'>[],
  candidateType: IntegrityEventType,
  candidateTimestamp: number,
  debounceWindowMs: number
): boolean {
  if (NON_DEBOUNCED_TYPES.has(candidateType)) {
    return false;
  }

  for (let i = recentEvents.length - 1; i >= 0; i -= 1) {
    const prev = recentEvents[i];
    const delta = candidateTimestamp - prev.timestamp;
    if (delta > debounceWindowMs) {
      break;
    }
    if (prev.eventType === candidateType && delta >= 0) {
      return true;
    }
  }
  return false;
}

export function deriveRiskCategory(
  riskScore: number,
  riskLevel: IntegrityRiskLevel,
  policy: IntegrityPolicyConfig
): IntegrityRiskCategory {
  const highThreshold = policy.highThreshold ?? 20;
  const moderateThreshold = policy.moderateThreshold ?? 10;

  if (riskLevel === 'CRITICAL' || riskScore >= highThreshold) {
    return 'HIGH';
  }
  if (riskLevel === 'SUSPICIOUS' || riskScore >= moderateThreshold) {
    return 'MODERATE';
  }
  return 'LOW';
}

/**
 * Evaluates a session's integrity event timeline and produces an auditable risk summary.
 * - Correlates bursts of distinct signals within correlationWindowMs so one OS interruption
 *   does not over-penalize a candidate.
 * - Escalates gradually across LOW -> MODERATE -> HIGH (and NORMAL -> WARNING -> SUSPICIOUS -> CRITICAL).
 * - Guarantees a single non-conflict interruption never exceeds WARNING risk or auto-disqualifies.
 */
export function evaluateIntegritySummary(params: {
  sessionId: string;
  quizId: string;
  quizTitle?: string;
  participantId: string;
  participantName: string;
  college: string;
  events: IntegrityEventRecord[];
  policy?: IntegrityPolicyConfig;
  session?: Partial<
    Pick<
      QuizSessionRecord,
      | 'startedAt'
      | 'submittedAt'
      | 'status'
      | 'conflictCount'
      | 'integrityReviewStatus'
      | 'reviewedByName'
      | 'reviewedAt'
      | 'reviewNotes'
    >
  >;
}): IntegritySummary {
  const {
    sessionId,
    quizId,
    quizTitle,
    participantId,
    participantName,
    college,
    events,
    policy = DEFAULT_INTEGRITY_POLICY,
    session,
  } = params;

  const weights: Record<IntegrityEventType, number> = {
    ...DEFAULT_EVENT_WEIGHTS,
    ...(policy.eventWeights ?? {}),
  };

  const sorted = [...events].sort((a, b) => a.timestamp - b.timestamp);
  const violationCounts: Partial<Record<IntegrityEventType, number>> = {};

  let totalInterruptionDurationMs = 0;
  let lastEventType: IntegrityEventType | null = null;
  let lastEventAt: number | null = null;

  const incidents: IntegrityEventRecord[][] = [];

  for (const ev of sorted) {
    lastEventType = ev.eventType;
    lastEventAt = ev.timestamp;

    if (ev.interruptionDurationMs > 0) {
      totalInterruptionDurationMs += ev.interruptionDurationMs;
    }

    if (INTERRUPTIVE_INTEGRITY_TYPES.has(ev.eventType)) {
      violationCounts[ev.eventType] = (violationCounts[ev.eventType] ?? 0) + 1;

      const currentIncident = incidents[incidents.length - 1];
      if (
        currentIncident &&
        ev.eventType !== 'CONFLICTING_SESSION' &&
        ev.timestamp - currentIncident[currentIncident.length - 1].timestamp <=
          policy.correlationWindowMs
      ) {
        currentIncident.push(ev);
      } else {
        incidents.push([ev]);
      }
    }
  }

  let riskScore = 0;
  let correlatedIncidents = 0;

  for (const incident of incidents) {
    let maxWeight = 0;
    const uniqueTypes = new Set<IntegrityEventType>();
    for (const ev of incident) {
      uniqueTypes.add(ev.eventType);
      const w = weights[ev.eventType] ?? 1;
      if (w > maxWeight) maxWeight = w;
    }

    if (uniqueTypes.size > 1) {
      correlatedIncidents += 1;
      riskScore += maxWeight + 2;
    } else {
      riskScore += maxWeight;
    }
  }

  // Repeated activity escalation inside a sliding 2-minute window (4+ interruptive incidents)
  if (incidents.length >= 4) {
    const firstRecent = incidents[incidents.length - 4][0].timestamp;
    const latest = incidents[incidents.length - 1][0].timestamp;
    if (latest - firstRecent <= 120_000) {
      riskScore += 5;
    }
  }

  // Modest duration weight for cumulative absences > 30s across multiple incidents
  if (totalInterruptionDurationMs >= 30_000 && incidents.length > 1) {
    riskScore += Math.min(8, Math.floor(totalInterruptionDurationMs / 30_000) * 2);
  }

  riskScore = Math.round(riskScore * 10) / 10;

  // Policy guarantee: a single isolated browser interruption never jumps to SUSPICIOUS or CRITICAL
  let riskLevel: IntegrityRiskLevel = 'NORMAL';
  if (incidents.length === 0) {
    riskLevel = 'NORMAL';
  } else if (incidents.length === 1 && !violationCounts.CONFLICTING_SESSION) {
    riskLevel = riskScore >= policy.warningThreshold ? 'WARNING' : 'NORMAL';
  } else if (riskScore >= policy.criticalThreshold) {
    riskLevel = 'CRITICAL';
  } else if (riskScore >= policy.suspiciousThreshold) {
    riskLevel = 'SUSPICIOUS';
  } else if (riskScore >= policy.warningThreshold) {
    riskLevel = 'WARNING';
  }

  const riskCategory = deriveRiskCategory(riskScore, riskLevel, policy);
  const totalInterruptiveEvents = Object.values(violationCounts).reduce(
    (sum, n) => sum + (n ?? 0),
    0
  );
  const conflictCount = session?.conflictCount ?? violationCounts.CONFLICTING_SESSION ?? 0;

  return {
    sessionId,
    quizId,
    quizTitle,
    participantId,
    participantName,
    college,
    totalEvents: totalInterruptiveEvents,
    violationCounts,
    totalInterruptionDurationMs,
    correlatedIncidents,
    conflictCount,
    riskScore,
    riskLevel,
    riskCategory,
    flaggedForHumanReview:
      riskLevel === 'SUSPICIOUS' ||
      riskLevel === 'CRITICAL' ||
      riskCategory === 'HIGH' ||
      conflictCount > 0,
    reviewStatus:
      session?.integrityReviewStatus ??
      (riskCategory === 'HIGH' || riskLevel === 'SUSPICIOUS' || riskLevel === 'CRITICAL'
        ? 'PENDING_REVIEW'
        : undefined),
    reviewedByName: session?.reviewedByName,
    reviewedAt: session?.reviewedAt,
    reviewNotes: session?.reviewNotes,
    startedAt: session?.startedAt,
    submittedAt: session?.submittedAt,
    sessionStatus: session?.status,
    lastEventType,
    lastEventAt,
  };
}

export function formatIntegrityReportCsv(summaries: IntegritySummary[]): string {
  const headers = [
    'Participant ID',
    'Participant Name',
    'Medical College',
    'Quiz Title',
    'Session Status',
    'Started At (ISO)',
    'Submitted At (ISO)',
    'Conflict Count',
    'Total Integrity Events',
    'Interruption Seconds',
    'Risk Category',
    'Risk Score',
    'Review Status',
    'Reviewed By',
    'Review Notes',
    'Event Breakdown',
  ];

  const rows = summaries.map((s) => {
    const breakdown = Object.entries(s.violationCounts)
      .filter(([, count]) => (count ?? 0) > 0)
      .map(([k, count]) => `${k}:${count ?? 0}`)
      .join(' | ');

    return [
      s.participantId,
      s.participantName,
      s.college,
      s.quizTitle ?? s.quizId,
      s.sessionStatus ?? '',
      s.startedAt ? new Date(s.startedAt).toISOString() : '',
      s.submittedAt ? new Date(s.submittedAt).toISOString() : '',
      s.conflictCount ?? 0,
      s.totalEvents,
      Math.round((s.totalInterruptionDurationMs / 1000) * 10) / 10,
      s.riskCategory,
      s.riskScore,
      s.reviewStatus ?? (s.flaggedForHumanReview ? 'PENDING_REVIEW' : 'NOT_FLAGGED'),
      s.reviewedByName ?? '',
      s.reviewNotes ?? '',
      breakdown,
    ];
  });

  return generateCsv(headers, rows);
}
