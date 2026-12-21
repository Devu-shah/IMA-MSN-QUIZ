import test from 'node:test';
import assert from 'node:assert/strict';
import { escapeCsvCell, generateCsv } from './csv';
import {
  COMPLEMENTARY_RESTORE_TYPES,
  DEFAULT_INTEGRITY_POLICY,
  MAX_VIOLATIONS_BEFORE_KICK,
  deriveRiskCategory,
  evaluateIntegritySummary,
  formatIntegrityReportCsv,
  getIntegrityPolicyForSecurityMode,
  isCountedViolationType,
  shouldDebounceEvent,
  upsertRetainedViolator,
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
  assert.equal(shouldDebounceEvent(recent, 'FULLSCREEN_ENTER', 10_100, 1500), false);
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
  assert.equal(summary.riskCategory, 'LOW');
  assert.equal(summary.flaggedForHumanReview, false);
});

test('repeated distinct interruptions escalate to CRITICAL / HIGH riskCategory for human review', () => {
  const events = [
    makeEvent('FULLSCREEN_EXIT', 10_000),
    makeEvent('TAB_HIDDEN', 25_000),
    makeEvent('FULLSCREEN_EXIT', 45_000),
    makeEvent('CUT_ATTEMPT', 65_000),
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
  assert.equal(summary.riskCategory, 'HIGH');
  assert.equal(summary.flaggedForHumanReview, true);
});

test('getIntegrityPolicyForSecurityMode configures STANDARD, ENHANCED, and STRICT presets cleanly', () => {
  const standard = getIntegrityPolicyForSecurityMode('STANDARD');
  const enhanced = getIntegrityPolicyForSecurityMode('ENHANCED');
  const strict = getIntegrityPolicyForSecurityMode('STRICT');

  assert.equal(standard.securityMode, 'STANDARD');
  assert.equal(standard.requireFullscreen, false);
  assert.equal(standard.restrictCopyPaste, false);

  assert.equal(enhanced.securityMode, 'ENHANCED');
  assert.equal(enhanced.requireFullscreen, true);
  assert.equal(enhanced.restrictCopyPaste, true);

  assert.equal(strict.securityMode, 'STRICT');
  assert.ok((strict.highThreshold ?? 99) < (enhanced.highThreshold ?? 99));
  assert.equal(strict.requireAdminReviewOnHighRisk, true);
});

test('CONFLICTING_SESSION raises score, conflictCount, and triggers HIGH / PENDING_REVIEW', () => {
  const events = [makeEvent('CONFLICTING_SESSION', 50_000)];
  const summary = evaluateIntegritySummary({
    sessionId: 's1',
    quizId: 'q1',
    participantId: 'IMAMSN-2026-001',
    participantName: 'Student C',
    college: 'GMC',
    events,
    policy: getIntegrityPolicyForSecurityMode('ENHANCED'),
    session: {
      status: 'IN_PROGRESS',
      startedAt: 1000,
      submittedAt: null,
      conflictCount: 1,
    },
  });

  assert.equal(summary.conflictCount, 1);
  assert.ok(summary.riskScore >= 5);
  assert.equal(summary.flaggedForHumanReview, true);
  assert.equal(summary.reviewStatus, 'PENDING_REVIEW');
  assert.equal(deriveRiskCategory(2, 'NORMAL', DEFAULT_INTEGRITY_POLICY), 'LOW');
  assert.equal(deriveRiskCategory(12, 'SUSPICIOUS', DEFAULT_INTEGRITY_POLICY), 'MODERATE');
  assert.equal(deriveRiskCategory(22, 'CRITICAL', DEFAULT_INTEGRITY_POLICY), 'HIGH');
});

test('CSV export neutralizes Excel/Sheets formula injection prefixes', () => {
  assert.equal(escapeCsvCell('=CMD("calc")'), `"'=CMD(""calc"")"`);
  assert.equal(escapeCsvCell('+1+1'), "'+1+1");
  assert.equal(escapeCsvCell('-10'), "'-10");
  assert.equal(escapeCsvCell('@SUM(A1:A2)'), "'@SUM(A1:A2)");

  const csv = generateCsv(['Participant', 'Notes'], [['MSN-1001', '=HYPERLINK("http://evil")']]);
  assert.ok(csv.includes(`"'=HYPERLINK(""http://evil"")"`));

  const summary = evaluateIntegritySummary({
    sessionId: 'sess_csv_1',
    quizId: 'quiz_csv_1',
    quizTitle: 'Finals Round',
    participantId: 'IMAMSN-2026-042',
    participantName: '=MaliciousName',
    college: 'AIIMS',
    events: [makeEvent('CONFLICTING_SESSION', 1000)],
    session: {
      status: 'AUTO_SUBMITTED',
      startedAt: 1000,
      submittedAt: 5000,
      conflictCount: 1,
      integrityReviewStatus: 'CLEARED',
      reviewedByName: 'National Admin',
      reviewNotes: 'Approved reconnection',
    },
  });
  const reportCsv = formatIntegrityReportCsv([summary]);
  assert.ok(reportCsv.includes('Participant ID,Participant Name,Medical College'));
  assert.ok(reportCsv.includes('IMAMSN-2026-042'));
  assert.ok(reportCsv.includes("'=MaliciousName"));
  assert.ok(reportCsv.includes('AUTO_SUBMITTED'));
  assert.ok(reportCsv.includes('CLEARED'));
  assert.ok(reportCsv.includes('CONFLICTING_SESSION:1'));
});

test('complementary restore events and network drops do not count as violations', () => {
  assert.equal(MAX_VIOLATIONS_BEFORE_KICK, 3);
  assert.equal(COMPLEMENTARY_RESTORE_TYPES.has('FOCUS_RESTORED'), true);
  assert.equal(COMPLEMENTARY_RESTORE_TYPES.has('TAB_VISIBLE'), true);
  assert.equal(COMPLEMENTARY_RESTORE_TYPES.has('FULLSCREEN_ENTER'), true);
  assert.equal(COMPLEMENTARY_RESTORE_TYPES.has('NETWORK_RECONNECTED'), true);

  assert.equal(isCountedViolationType('FOCUS_LOST'), true);
  assert.equal(isCountedViolationType('TAB_HIDDEN'), true);
  assert.equal(isCountedViolationType('FULLSCREEN_EXIT'), true);
  assert.equal(isCountedViolationType('PICTURE_IN_PICTURE_CHANGE'), true);
  assert.equal(isCountedViolationType('FOCUS_RESTORED'), false);
  assert.equal(isCountedViolationType('TAB_VISIBLE'), false);
  assert.equal(isCountedViolationType('FULLSCREEN_ENTER'), false);
  assert.equal(isCountedViolationType('NETWORK_OFFLINE'), false);
  assert.equal(isCountedViolationType('NETWORK_RECONNECTED'), false);
});

test('upsertRetainedViolator deduplicates by userId and preserves highest violation count', () => {
  const initial = upsertRetainedViolator(undefined, {
    userId: 'u1',
    participantId: 'P1',
    participantName: 'Dr. Alice',
    college: 'GMC',
    totalViolations: 3,
    kickedAt: 1000,
    lastStatus: 'KICKED',
  });
  assert.equal(initial.length, 1);

  const updated = upsertRetainedViolator(initial, {
    userId: 'u1',
    participantId: 'P1',
    participantName: 'Dr. Alice',
    college: 'GMC',
    totalViolations: 2,
    kickedAt: 2000,
    lastStatus: 'REINSTATED',
  });
  assert.equal(updated.length, 1);
  assert.equal(updated[0].totalViolations, 3);
  assert.equal(updated[0].lastStatus, 'REINSTATED');
});
