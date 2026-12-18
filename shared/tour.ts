// ============================================================================
// PARTICIPANT DASHBOARD GUIDED TOUR SPECIFICATION & POSITIONING HELPERS
// Zero third-party dependencies — deterministic step ordering, missing-target
// skipping, and responsive desktop/mobile popover bounds calculation.
// ============================================================================

export const CURRENT_DASHBOARD_TOUR_VERSION = '2026-v1';

export interface DashboardTourStep {
  id:
    | 'welcome'
    | 'overview'
    | 'upcoming'
    | 'eligibility'
    | 'registrations'
    | 'instructions'
    | 'results'
    | 'profile';
  title: string;
  sectionLabel: string;
  description: string;
  selector: string;
}

export const DASHBOARD_TOUR_STEPS: DashboardTourStep[] = [
  {
    id: 'welcome',
    title: 'Welcome to IMA MSN Quiz Platform',
    sectionLabel: '01 / Getting Started',
    description:
      'Welcome to the official IMA MSN National Council 2026 Quiz Arena. This brief walkthrough highlights where to check eligibility, enroll with integrity consent, review exam rules, and track approved results.',
    selector: '[data-tour="welcome-banner"]',
  },
  {
    id: 'overview',
    title: 'Dashboard Overview & Live Counters',
    sectionLabel: '02 / Overview Metrics',
    description:
      'Track your institutional Participant ID alongside live counts for upcoming scheduled quizzes, your active registrations, and completed examinations at a glance.',
    selector: '[data-tour="dashboard-overview"]',
  },
  {
    id: 'upcoming',
    title: 'Upcoming Examinations',
    sectionLabel: '03 / Quiz Schedule',
    description:
      'Browse scheduled national, state, and intercollege quizzes, inspect seat capacity and registration deadlines, and open full event details from any card.',
    selector: '[data-tour="upcoming-exams"]',
  },
  {
    id: 'eligibility',
    title: 'Open Examinations & Eligibility',
    sectionLabel: '04 / Eligibility & Enrollment',
    description:
      'Verify competition scope, medical college and batch-year eligibility rules, and registration status before confirming your seat with the mandatory integrity acknowledgment.',
    selector: '[data-tour="open-eligibility"]',
  },
  {
    id: 'registrations',
    title: 'My Registrations & Exam Entry',
    sectionLabel: '05 / Your Active Seats',
    description:
      'View every examination you have registered for in one place, confirm consent verification status, and jump straight into live waiting rooms or active exams when sessions open.',
    selector: '[data-tour="my-registrations"]',
  },
  {
    id: 'instructions',
    title: 'Examination Instructions & Fair-Play Rules',
    sectionLabel: '06 / Integrity & Rules',
    description:
      'Review how server-authoritative timers, single-session protection, fullscreen/focus guidelines, and fair human review work before entering an exam.',
    selector: '[data-tour="exam-instructions"]',
  },
  {
    id: 'results',
    title: 'Results & Approved Leaderboard',
    sectionLabel: '07 / Official Archives',
    description:
      'Access completed examinations here. Official rankings, answer keys, and clinical explanations appear as soon as the Administrator approves and publishes results.',
    selector: '[data-tour="results-leaderboard"]',
  },
  {
    id: 'profile',
    title: 'Participant Profile & Verification',
    sectionLabel: '08 / Student Profile',
    description:
      'Keep your medical college, batch year, state, and contact number accurate here so Quiz Masters and Administrators can verify your eligibility for national and state competitions.',
    selector: '[data-tour="participant-profile"]',
  },
];

export function resolveNextAvailableStepIndex(
  steps: DashboardTourStep[],
  fromIndex: number,
  direction: 1 | -1,
  isTargetPresent: (selector: string) => boolean
): number | null {
  let idx = fromIndex;
  while (idx >= 0 && idx < steps.length) {
    if (isTargetPresent(steps[idx].selector)) {
      return idx;
    }
    idx += direction;
  }
  return null;
}

export interface PopoverCoordinates {
  top: number;
  left: number;
  width: number;
  placement: 'bottom' | 'top' | 'center';
}

export function computePopoverPosition(params: {
  targetRect: { top: number; bottom: number; left: number; width: number; height: number } | null;
  viewportWidth: number;
  viewportHeight: number;
  popoverWidth?: number;
  popoverHeight?: number;
}): PopoverCoordinates {
  const {
    targetRect,
    viewportWidth,
    viewportHeight,
    popoverWidth = 380,
    popoverHeight = 250,
  } = params;

  const horizontalMargin = 16;
  const clampedWidth = Math.min(popoverWidth, Math.max(260, viewportWidth - horizontalMargin * 2));

  // On narrow mobile screens or when targetRect is missing, anchor comfortably in lower viewport
  if (!targetRect || viewportWidth < 640) {
    const left = Math.max(horizontalMargin, Math.round((viewportWidth - clampedWidth) / 2));
    const top = Math.max(16, viewportHeight - popoverHeight - 20);
    return {
      top,
      left,
      width: clampedWidth,
      placement: targetRect ? 'bottom' : 'center',
    };
  }

  const gap = 14;
  const spaceBelow = viewportHeight - targetRect.bottom - gap;
  const spaceAbove = targetRect.top - gap;

  let placement: 'bottom' | 'top' | 'center' = 'bottom';
  let top = targetRect.bottom + gap;

  if (spaceBelow < popoverHeight && spaceAbove >= popoverHeight) {
    placement = 'top';
    top = targetRect.top - popoverHeight - gap;
  } else if (spaceBelow < popoverHeight && spaceAbove < popoverHeight) {
    placement = 'center';
    top = Math.max(16, Math.min(viewportHeight - popoverHeight - 16, viewportHeight / 2 - popoverHeight / 2));
  }

  const idealLeft = targetRect.left + targetRect.width / 2 - clampedWidth / 2;
  const left = Math.max(
    horizontalMargin,
    Math.min(viewportWidth - clampedWidth - horizontalMargin, Math.round(idealLeft))
  );

  return {
    top: Math.round(Math.max(16, Math.min(viewportHeight - popoverHeight - 16, top))),
    left,
    width: clampedWidth,
    placement,
  };
}
