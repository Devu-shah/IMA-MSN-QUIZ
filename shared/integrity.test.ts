import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_INTEGRITY_POLICY,
  evaluateIntegritySummary,
  shouldDebounceEvent,
} from './integrity';
import type { IntegrityEventRecord } from './types';

function makeEvent(
  eventType: IntegrityEventRecord['eventType'],
  timestamp: number,
  interruptionDurationMs = 0
): IntegrityEventRecord {
  return {
    id: `ev_${timestamp}_${eventType}`,
    participantId: 'IMAMSN-2026-001',
    userId: 'u1',
    quizId: 'q1',
    sessionId: 's1',
    eventType,
    timestamp,
    clientTimestamp: timestamp,
    interruptionDurationMs,
    severity: 'MEDIUM',
    metadata: {},
  };
}

test('shouldDebounceEvent suppresses rapid duplicate interruptive events but never restoration events', () => {
  const recent = [{ eventType: 'FOCUS_LOST' as const, timestamp: 10_000 }];
  assert.equal(shouldDebounceEvent(recent, 'FOCUS_LOST', 10_500, 1500), true);
  assert.equal(shouldDebounceEvent(recent, 'FOCUS_LOST', 12_000, 1500), false);
  assert.equal(shouldDebounceEvent(recent, 'FOCUS_RESTORED', 10_100, 1500), false);
});

test('single correlated interruption never exceeds WARNING (never auto-disqualifies)', () => {
  // One app-switch triggers FULLSCREEN_EXIT + FOCUS_LOST + TAB_HIDDEN within 500ms
  const events = [
    makeEvent('FULLSCREEN_EXIT', 1000),
    makeEvent('FOCUS_LOST', 1100),
    makeEvent('TAB_HIDDEN', 1200),
    makeEvent('TAB_VISIBLE', 4000, 2800),
  ];

  const summary = evaluateIntegritySummary({
    sessionId: 's1',
    quizId: 'q1',
    participantId: 'IMAMSN-2026-001',
    participantName: 'Student A',
    college: 'GMC',
    events,
    policy: DEFAULT_INTEGRITY_POLICY,
  });

  assert.equal(summary.correlatedIncidents, 1);
  assert.equal(summary.riskLevel, 'WARNING');
  assert.equal(summary.flaggedForHumanReview, false);
});

test('repeated distinct interruptions escalate to SUSPICIOUS and CRITICAL for human review', () => {
  const events = [
    makeEvent('FULLSCREEN_EXIT', 10_000),
    makeEvent('TAB_HIDDEN', 25_000),
    makeEvent('FULLSCREEN_EXIT', 45_000),
    makeEvent('TAB_HIDDEN', 65_000),
    makeEvent('COPY_ATTEMPT', 80_000),
  ];

  const summary = evaluateIntegritySummary({
    sessionId: 's1',
    quizId: 'q1',
    participantId: 'IMAMSN-2026-001',
    participantName: 'Student B',
    college: 'GMC',
    events,
    policy: DEFAULT_INTEGRITY_POLICY,
  });

  assert.equal(summary.riskLevel, 'CRITICAL');
  assert.equal(summary.flaggedForHumanReview, true);
});
