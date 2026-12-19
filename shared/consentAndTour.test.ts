import test from 'node:test';
import assert from 'node:assert/strict';
import {
  CONSENT_CHECKBOX_LABEL,
  CURRENT_INTEGRITY_POLICY_VERSION,
  INTEGRITY_DISCLOSURE_BULLETS,
  PRIVACY_AND_RETENTION_POLICY_SECTIONS,
  buildCanonicalPolicyText,
  computePolicyContentHash,
} from './integrityPolicy';
import {
  CURRENT_DASHBOARD_TOUR_VERSION,
  DASHBOARD_TOUR_STEPS,
  computePopoverPosition,
  resolveNextAvailableStepIndex,
} from './tour';

test('Integrity disclosure policy includes all 13 transparent notices and privacy sections', () => {
  assert.equal(CURRENT_INTEGRITY_POLICY_VERSION, '2026-v1');
  assert.equal(INTEGRITY_DISCLOSURE_BULLETS.length, 13);
  assert.ok(CONSENT_CHECKBOX_LABEL.includes('integrity-monitoring notice'));
  assert.ok(PRIVACY_AND_RETENTION_POLICY_SECTIONS.length >= 4);

  const combined = buildCanonicalPolicyText('Custom exam terms apply.');
  assert.ok(combined.includes('Custom exam terms apply.'));
  assert.ok(combined.includes('configurable and must be finalized'));
});

test('computePolicyContentHash produces deterministic SHA-256 hashes sensitive to terms changes', async () => {
  const hashA1 = await computePolicyContentHash('Standard terms');
  const hashA2 = await computePolicyContentHash('Standard terms');
  const hashB = await computePolicyContentHash('Updated terms v2');

  assert.equal(hashA1, hashA2);
  assert.notEqual(hashA1, hashB);
  assert.equal(hashA1.length, 64);
});

test('Participant dashboard guided tour covers 8 sections top-to-bottom and skips missing targets safely', () => {
  assert.equal(CURRENT_DASHBOARD_TOUR_VERSION, '2026-v2');
  assert.equal(DASHBOARD_TOUR_STEPS.length, 8);
  assert.deepEqual(
    DASHBOARD_TOUR_STEPS.map((s) => s.id),
    [
      'profile',
      'welcome',
      'overview',
      'registrations',
      'upcoming',
      'eligibility',
      'instructions',
      'results',
    ]
  );

  // Skip step index 4 ('upcoming') and step index 5 ('eligibility') when DOM targets are absent
  const nextVisible = resolveNextAvailableStepIndex(
    DASHBOARD_TOUR_STEPS,
    4,
    1,
    (sel) => sel !== '[data-tour="upcoming-exams"]' && sel !== '[data-tour="open-eligibility"]'
  );
  assert.equal(nextVisible, 6);

  const prevVisible = resolveNextAvailableStepIndex(
    DASHBOARD_TOUR_STEPS,
    5,
    -1,
    (sel) => sel !== '[data-tour="open-eligibility"]'
  );
  assert.equal(prevVisible, 4);

  const noneLeft = resolveNextAvailableStepIndex(DASHBOARD_TOUR_STEPS, 0, 1, () => false);
  assert.equal(noneLeft, null);
});

test('computePopoverPosition keeps tour card clamped cleanly on desktop and mobile viewports', () => {
  const desktop = computePopoverPosition({
    targetRect: { top: 60, bottom: 180, left: 900, width: 320, height: 120 },
    viewportWidth: 1280,
    viewportHeight: 800,
    popoverWidth: 380,
    popoverHeight: 240,
  });
  assert.equal(desktop.placement, 'bottom');
  assert.ok(desktop.left >= 16);
  assert.ok(desktop.left + desktop.width <= 1280 - 16);
  assert.ok(desktop.top >= 180);

  const nearBottom = computePopoverPosition({
    targetRect: { top: 620, bottom: 760, left: 200, width: 400, height: 140 },
    viewportWidth: 1280,
    viewportHeight: 800,
    popoverWidth: 380,
    popoverHeight: 240,
  });
  assert.equal(nearBottom.placement, 'top');
  assert.ok(nearBottom.top < 620);

  const mobile = computePopoverPosition({
    targetRect: { top: 100, bottom: 200, left: 20, width: 335, height: 100 },
    viewportWidth: 375,
    viewportHeight: 667,
  });
  assert.ok(mobile.left >= 16);
  assert.ok(mobile.width <= 375 - 32);
  assert.ok(mobile.top >= 16);
});
