// ============================================================================
// PARTICIPANT DASHBOARD GUIDED TOUR SPECIFICATION & POSITIONING HELPERS
// Zero third-party dependencies — deterministic step ordering, missing-target
// skipping, and responsive desktop/mobile popover bounds calculation.
// ============================================================================

export const CURRENT_DASHBOARD_TOUR_VERSION = '2026-v2';

export interface DashboardTourStep {
  id:
    | 'profile'
    | 'welcome'
    | 'overview'
    | 'registrations'
    | 'upcoming'
    | 'eligibility'
    | 'instructions'
    | 'results';
  title: string;
  sectionLabel: string;
  description: string;
  selector: string;
}

export const DASHBOARD_TOUR_STEPS: DashboardTourStep[] = [
  {
    id: 'profile',
    title: 'Participant Profile & Verification',
    sectionLabel: '01 / Top Navigation',
    description:
      'Click your name in the top navigation bar anytime to update your medical college, batch year, state, contact number, and MSN ID for eligibility verification.',
    selector: '[data-tour="participant-profile"]',
  },
  {
    id: 'welcome',
    title: 'Welcome to IMA MSN Quiz Platform',
    sectionLabel: '02 / Getting Started',
    description:
      'Welcome to the official IMA MSN National Council 2026 Quiz Arena. This brief walkthrough moves top to bottom across every section of your dashboard.',
    selector: '[data-tour="welcome-banner"]',
  },
  {
    id: 'overview',
    title: 'Dashboard Overview & Live Counters',
    sectionLabel: '03 / Overview Metrics',
    description:
      'Track your institutional Participant ID alongside live counts for your active registrations, upcoming scheduled quizzes, and completed examinations at a glance.',
    selector: '[data-tour="dashboard-overview"]',
  },
  {
    id: 'registrations',
    title: 'My Registrations & Quick Entry',
    sectionLabel: '04 / Your Active Seats',
    description:
      'View every examination you have registered for in one place and jump straight into live waiting rooms or active exams when sessions open.',
    selector: '[data-tour="my-registrations"]',
  },
  {
    id: 'upcoming',
    title: 'Upcoming Examinations',
    sectionLabel: '05 / Quiz Schedule',
    description:
      'Browse scheduled national, state, and intercollege quizzes, inspect seat capacity and registration deadlines, and open full event details from any card.',
    selector: '[data-tour="upcoming-exams"]',
  },
  {
    id: 'eligibility',
    title: 'Eligibility & Seat Verification',
    sectionLabel: '06 / Eligibility & Enrollment',
    description:
      'Verify live seat counts and competition eligibility rules here before confirming your seat with the mandatory integrity acknowledgment.',
    selector: '[data-tour="open-eligibility"]',
  },
  {
    id: 'instructions',
    title: 'Examination Instructions & Fair-Play Rules',
    sectionLabel: '07 / Integrity & Rules',
    description:
      'Review how server-authoritative timers, single-session protection, fullscreen guidelines, and fair human review work before entering an exam.',
    selector: '[data-tour="exam-instructions"]',
  },
  {
    id: 'results',
    title: 'Results & Previous Quizzes',
    sectionLabel: '08 / Official Archives',
    description:
      'Access completed examinations, approved rankings, and answer explanations here — or open the full archive anytime via Previous Quizzes in the menu.',
    selector: '[data-tour="results-leaderboard"]',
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
