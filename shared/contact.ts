import type { ContactIssueCategory, ContactMessageStatus } from './types';

export interface ContactCategoryMeta {
  value: ContactIssueCategory;
  label: string;
  description: string;
}

export const CONTACT_ISSUE_CATEGORIES: ContactCategoryMeta[] = [
  {
    value: 'TECHNICAL_ISSUE',
    label: 'Technical / Platform Issue',
    description: 'Page errors, loading problems, audio/display glitches, or connectivity bugs.',
  },
  {
    value: 'LOGIN_ACCOUNT',
    label: 'Login & Account Access',
    description: 'Sign-in issues, password resets, profile details, or account verification.',
  },
  {
    value: 'REGISTRATION_ELIGIBILITY',
    label: 'Registration & Eligibility',
    description: 'Enrolling in quizzes, college/state selection, capacity, or consent notice.',
  },
  {
    value: 'QUIZ_RULES_APPEAL',
    label: 'Rules, Violations & Appeal',
    description: 'Questions about fair-play warnings, fullscreen/tab rules, or reinstatement.',
  },
  {
    value: 'SCORING_RESULTS',
    label: 'Scoring & Results',
    description: 'Published scores, rankings, response timing, or certificate inquiries.',
  },
  {
    value: 'CONTENT_QUESTION',
    label: 'Question / Content Feedback',
    description: 'Report a typo, image issue, or ambiguity in a quiz question or explanation.',
  },
  {
    value: 'GENERAL_INQUIRY',
    label: 'General Inquiry',
    description: 'Event schedule, sponsorship, chapter coordination, or any other question.',
  },
];

export const CONTACT_CATEGORY_LABEL_MAP = new Map<ContactIssueCategory, string>(
  CONTACT_ISSUE_CATEGORIES.map((c) => [c.value, c.label])
);

export const VALID_CONTACT_CATEGORIES = new Set<ContactIssueCategory>(
  CONTACT_ISSUE_CATEGORIES.map((c) => c.value)
);

export const VALID_CONTACT_STATUSES = new Set<ContactMessageStatus>([
  'OPEN',
  'IN_REVIEW',
  'RESOLVED',
  'ARCHIVED',
]);

export function getContactCategoryLabel(category: ContactIssueCategory): string {
  return CONTACT_CATEGORY_LABEL_MAP.get(category) ?? 'General Inquiry';
}

export function isValidContactEmail(raw: string): boolean {
  const email = raw.trim();
  if (!email || email.length > 254) return false;
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);
}
