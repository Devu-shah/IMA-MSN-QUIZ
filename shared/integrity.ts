// ============================================================================
// QUIZ INTEGRITY MONITOR — EVENT CLASSIFICATION, DEBOUNCING & RISK ENGINE
// Treats browser signals as structured evidence for human review, never
// auto-disqualifying a participant on a single interruption.
// ============================================================================

import type {
  IntegrityEventRecord,
  IntegrityEventType,
  IntegrityPolicyConfig,
  IntegrityRiskLevel,
  IntegritySeverity,
  IntegritySummary,
} from './types';

export const DEFAULT_INTEGRITY_POLICY: IntegrityPolicyConfig = {
  requireFullscreen: true,
  warningThreshold: 2,
  suspiciousThreshold: 6,
  criticalThreshold: 11,
  debounceWindowMs: 1500,
  correlationWindowMs: 2500,
  restrictCopyPaste: true,
  enableDynamicWatermark: true,
};

const EVENT_WEIGHTS: Record<IntegrityEventType, number> = {
  FULLSCREEN_EXIT: 2.5,
  TAB_HIDDEN: 2.5,
  FOCUS_LOST: 1.5,
  PICTURE_IN_PICTURE_CHANGE: 2.0,
  PAGE_INTERRUPTION: 2.0,
  COPY_ATTEMPT: 2.0,
  PASTE_ATTEMPT: 2.0,
  CONTEXT_MENU_ATTEMPT: 1.0,
  FOCUS_RESTORED: 0,
  TAB_VISIBLE: 0,
};

const INTERRUPTIVE_TYPES = new Set<IntegrityEventType>([
  'FULLSCREEN_EXIT',
  'TAB_HIDDEN',
  'FOCUS_LOST',
  'PICTURE_IN_PICTURE_CHANGE',
  'PAGE_INTERRUPTION',
  'COPY_ATTEMPT',
  'PASTE_ATTEMPT',
  'CONTEXT_MENU_ATTEMPT',
]);

export function classifyEventSeverity(eventType: IntegrityEventType): IntegritySeverity {
  switch (eventType) {
    case 'FULLSCREEN_EXIT':
    case 'TAB_HIDDEN':
    case 'PICTURE_IN_PICTURE_CHANGE':
      return 'HIGH';
    case 'FOCUS_LOST':
    case 'PAGE_INTERRUPTION':
    case 'COPY_ATTEMPT':
    case 'PASTE_ATTEMPT':
      return 'MEDIUM';
    case 'CONTEXT_MENU_ATTEMPT':
      return 'LOW';
    case 'FOCUS_RESTORED':
    case 'TAB_VISIBLE':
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
  // Never debounce restoration signals because they close interruption timers
  if (candidateType === 'FOCUS_RESTORED' || candidateType === 'TAB_VISIBLE') {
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

/**
 * Evaluates a session's integrity event timeline and produces an auditable risk summary.
 * - Correlates bursts of distinct signals within correlationWindowMs (e.g., FULLSCREEN_EXIT + TAB_HIDDEN + FOCUS_LOST
 *   happening together from one app switch) so a single OS interruption does not triple-penalize the student.
 * - Escalates gradually: Normal -> Warning -> Suspicious -> Critical (flagged for human review).
 * - Guarantees a single interruption never exceeds WARNING risk.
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
  } = params;

  const sorted = [...events].sort((a, b) => a.timestamp - b.timestamp);
  const violationCounts: Partial<Record<IntegrityEventType, number>> = {};

  let totalInterruptionDurationMs = 0;
  let lastEventType: IntegrityEventType | null = null;
  let lastEventAt: number | null = null;

  // Group interruptive events into correlated incidents within correlationWindowMs
  const incidents: IntegrityEventRecord[][] = [];

  for (const ev of sorted) {
    lastEventType = ev.eventType;
    lastEventAt = ev.timestamp;

    if (ev.interruptionDurationMs > 0) {
      totalInterruptionDurationMs += ev.interruptionDurationMs;
    }

    if (INTERRUPTIVE_TYPES.has(ev.eventType)) {
      violationCounts[ev.eventType] = (violationCounts[ev.eventType] ?? 0) + 1;

      const currentIncident = incidents[incidents.length - 1];
      if (
        currentIncident &&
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
    // Each incident contributes the highest single weight in the burst, plus a small correlation bonus
    // if multiple distinct browser signals fired together.
    let maxWeight = 0;
    const uniqueTypes = new Set<IntegrityEventType>();
    for (const ev of incident) {
      uniqueTypes.add(ev.eventType);
      const w = EVENT_WEIGHTS[ev.eventType] ?? 1;
      if (w > maxWeight) maxWeight = w;
    }

    if (uniqueTypes.size > 1) {
      correlatedIncidents += 1;
      riskScore += maxWeight + 0.5;
    } else {
      riskScore += maxWeight;
    }
  }

  // Add modest weight for prolonged cumulative interruption duration (> 30s)
  if (totalInterruptionDurationMs >= 30_000 && incidents.length > 1) {
    riskScore += Math.min(4, Math.floor(totalInterruptionDurationMs / 30_000));
  }

  riskScore = Math.round(riskScore * 10) / 10;

  // Policy guarantee: a single isolated incident can never jump straight to SUSPICIOUS or CRITICAL
  let riskLevel: IntegrityRiskLevel = 'NORMAL';
  if (incidents.length === 0) {
    riskLevel = 'NORMAL';
  } else if (incidents.length === 1) {
    riskLevel = riskScore >= policy.warningThreshold ? 'WARNING' : 'NORMAL';
  } else if (riskScore >= policy.criticalThreshold) {
    riskLevel = 'CRITICAL';
  } else if (riskScore >= policy.suspiciousThreshold) {
    riskLevel = 'SUSPICIOUS';
  } else if (riskScore >= policy.warningThreshold) {
    riskLevel = 'WARNING';
  }

  const totalInterruptiveEvents = Object.values(violationCounts).reduce((sum, n) => sum + (n ?? 0), 0);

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
    riskScore,
    riskLevel,
    flaggedForHumanReview: riskLevel === 'SUSPICIOUS' || riskLevel === 'CRITICAL',
    lastEventType,
    lastEventAt,
  };
}
