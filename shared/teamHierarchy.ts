// ============================================================================
// OFFICIAL IMA & IMA MSN LEADERSHIP HIERARCHY
// Orders office bearers according to the Indian Medical Association structure:
// President -> Immediate Past President -> President-Elect -> Vice President
// -> Hony. Secretary General / Secretary -> Hony. Finance Secretary / Treasurer
// -> Joint Secretary -> Joint Finance Secretary -> Assistant Secretary
// -> National Convener / Chair -> Co-Convener / Zonal / State -> Members.
// ============================================================================

import type { TeamGroup, TeamMemberRecord } from './types';

export interface TeamCommitteeLevel {
  group: TeamGroup;
  rank: number;
  title: string;
  shortLabel: string;
  eyebrow: string;
  description: string;
}

/**
 * Four official team levels in decreasing order:
 * 1. Developer (`DEVELOPER`)
 * 2. IMA HQs (`IMA`)
 * 3. IMA MSN Standing Committee (`IMA_MSN_STANDING`)
 * 4. IMA MSN National Council (`IMA_MSN`)
 */
export const TEAM_COMMITTEE_LEVELS: readonly TeamCommitteeLevel[] = [
  {
    group: 'DEVELOPER',
    rank: 1,
    title: 'Developer',
    shortLabel: 'Developer',
    eyebrow: 'Platform Engineering',
    description: 'Developer behind the architecture, security, and operation of this platform.',
  },
  {
    group: 'IMA',
    rank: 2,
    title: 'IMA HQs',
    shortLabel: 'IMA HQs',
    eyebrow: 'Apex Parent Body',
    description: 'Indian Medical Association Headquarters leadership.',
  },
  {
    group: 'IMA_MSN_STANDING',
    rank: 3,
    title: 'IMA MSN Standing Committee',
    shortLabel: 'Standing Committee',
    eyebrow: 'Supervisory Committee',
    description: 'Standing Committee guiding IMA Medical Students Network.',
  },
  {
    group: 'IMA_MSN',
    rank: 4,
    title: 'IMA MSN National Council',
    shortLabel: 'National Council',
    eyebrow: 'National Student Wing',
    description: 'National Council office bearers and coordinators of IMA MSN.',
  },
] as const;

export function normalizeTeamGroup(raw: unknown): TeamGroup | null {
  if (raw === 'DEVELOPER' || raw === 'IMA' || raw === 'IMA_MSN_STANDING' || raw === 'IMA_MSN') {
    return raw;
  }
  return null;
}

export function getTeamCommitteeMeta(group: TeamGroup): TeamCommitteeLevel {
  return (
    TEAM_COMMITTEE_LEVELS.find((l) => l.group === group) ??
    TEAM_COMMITTEE_LEVELS[TEAM_COMMITTEE_LEVELS.length - 1]
  );
}

export function getTeamCommitteeRank(group: TeamGroup): number {
  return getTeamCommitteeMeta(group).rank;
}

export interface HierarchyTierDefinition {
  rank: number;
  label: string;
  sectionTitle: string;
}

export const TEAM_HIERARCHY_TIERS: readonly HierarchyTierDefinition[] = [
  { rank: 10, label: 'President', sectionTitle: 'PRESIDENT & EXECUTIVE LEADERSHIP' },
  { rank: 20, label: 'Immediate Past President', sectionTitle: 'PRESIDENT & EXECUTIVE LEADERSHIP' },
  { rank: 30, label: 'President-Elect', sectionTitle: 'PRESIDENT & EXECUTIVE LEADERSHIP' },
  { rank: 40, label: 'Vice President', sectionTitle: 'PRESIDENT & EXECUTIVE LEADERSHIP' },
  { rank: 50, label: 'Secretary General / Secretary', sectionTitle: 'SECRETARIAT & FINANCE' },
  { rank: 60, label: 'Finance Secretary / Treasurer', sectionTitle: 'SECRETARIAT & FINANCE' },
  { rank: 70, label: 'Joint Secretary', sectionTitle: 'SECRETARIAT & FINANCE' },
  { rank: 80, label: 'Joint Finance Secretary', sectionTitle: 'SECRETARIAT & FINANCE' },
  { rank: 90, label: 'Assistant Secretary', sectionTitle: 'SECRETARIAT & FINANCE' },
  { rank: 100, label: 'Convener / Chairperson', sectionTitle: 'CONVENERS & COORDINATORS' },
  { rank: 110, label: 'Co-Convener / Vice Chairperson', sectionTitle: 'CONVENERS & COORDINATORS' },
  { rank: 120, label: 'Zonal / State Coordinator', sectionTitle: 'CONVENERS & COORDINATORS' },
  { rank: 130, label: 'Committee / Standing Head', sectionTitle: 'CONVENERS & COORDINATORS' },
  { rank: 140, label: 'Mentor / Advisor', sectionTitle: 'ADVISORS & EXECUTIVE MEMBERS' },
  { rank: 150, label: 'Executive / Core Member', sectionTitle: 'ADVISORS & EXECUTIVE MEMBERS' },
] as const;

export const DEVELOPER_DESIGNATION_PRESETS: readonly string[] = [
  'Lead Platform Developer',
  'Full-Stack Developer',
  'Developer & Platform Architect',
  'Security & Backend Engineer',
  'UI/UX Engineer',
];

export const IMA_DESIGNATION_PRESETS: readonly string[] = [
  'National President',
  'Immediate Past National President',
  'National President-Elect',
  'National Vice President',
  'Hony. Secretary General',
  'Hony. Finance Secretary',
  'Hony. Joint Secretary',
  'Hony. Joint Finance Secretary',
  'Hony. Assistant Secretary',
  'National Convener',
  'Chairman',
  'Vice Chairman',
  'Mentor / Patron',
  'Central Working Committee Member',
];

export const IMA_MSN_DESIGNATION_PRESETS: readonly string[] = [
  'National President',
  'Immediate Past National President',
  'National President-Elect',
  'National Vice President',
  'National Secretary',
  'National Finance Secretary',
  'National Joint Secretary',
  'National Joint Finance Secretary',
  'National Assistant Secretary',
  'National Convener',
  'National Co-Convener',
  'Zonal Convener',
  'State Convener',
  'National Coordinator',
  'Academic Committee Head',
  'Core Team Member',
];

export function getTeamHierarchyRank(designation: string, group?: TeamGroup): number {
  const norm = designation.trim().toLowerCase().replace(/\s+/g, ' ');
  if (group === 'DEVELOPER') {
    if (/\b(lead|chief|architect|founder|creator|principal)\b/.test(norm)) return 10;
    if (/\b(full[\s-]*stack|developer|engineer)\b/.test(norm)) return 20;
    return 100;
  }
  if (!norm) return 150;

  // Match most-specific titles BEFORE generic substrings like "president" or "secretary"
  if (/\b(immediate\s+past|past)\b.*\b(president|chair|convener)\b/.test(norm)) return 20;
  if (/\b(president[\s-]*elect|chair[\s-]*elect|convener[\s-]*elect)\b/.test(norm)) return 30;
  if (/\b(vice[\s-]*president|vp)\b/.test(norm)) return 40;
  if (/\bpresident\b/.test(norm)) return 10;

  if (/\bjoint\b.*\b(finance|treasurer)\b/.test(norm)) return 80;
  if (/\bassistant\b.*\b(finance|treasurer)\b/.test(norm)) return 90;
  if (/\b(finance\s*secretary|treasurer|hon(?:y|orary)?\.?\s*finance)\b/.test(norm)) return 60;

  if (/\b(joint\s*secretary|jt\.?\s*secretary|jt\.?\s*sec)\b/.test(norm)) return 70;
  if (/\b(assistant\s*secretary|asst\.?\s*secretary|asst\.?\s*sec)\b/.test(norm)) return 90;
  if (/\b(secretary\s*general|general\s*secretary|sec\.?\s*gen|national\s*secretary|secretary)\b/.test(norm)) {
    return 50;
  }

  if (/\b(co[\s-]*convener|vice[\s-]*chair|co[\s-]*chair)\b/.test(norm)) return 110;
  if (/\b(national\s*convener|chief\s*convener|convener|chairman|chairperson)\b/.test(norm)) return 100;
  if (/\b(zonal|regional|state|branch)\b.*\b(convener|coordinator|president|secretary|head)\b/.test(norm)) {
    return 120;
  }
  if (/\b(coordinator|committee\s*head|head|lead|quiz\s*master|editor|dean)\b/.test(norm)) return 130;
  if (/\b(patron|mentor|advisor|adviser|faculty)\b/.test(norm)) return 140;

  return 150;
}

export function getTeamHierarchyTier(designation: string, group?: TeamGroup): HierarchyTierDefinition {
  if (group === 'DEVELOPER') {
    return { rank: 1, label: 'Developer', sectionTitle: 'PLATFORM DEVELOPMENT' };
  }
  const rank = getTeamHierarchyRank(designation, group);
  return (
    TEAM_HIERARCHY_TIERS.find((t) => t.rank === rank) ??
    TEAM_HIERARCHY_TIERS[TEAM_HIERARCHY_TIERS.length - 1]
  );
}

export function sortTeamMembersByHierarchy(items: TeamMemberRecord[]): TeamMemberRecord[] {
  return [...items].sort((a, b) => {
    if (a.group !== b.group) {
      return getTeamCommitteeRank(a.group) - getTeamCommitteeRank(b.group);
    }
    const aManual = a.manualOrder === true;
    const bManual = b.manualOrder === true;
    if (aManual && bManual) {
      const orderDiff = (a.orderIndex ?? 0) - (b.orderIndex ?? 0);
      if (orderDiff !== 0) return orderDiff;
      return a.name.localeCompare(b.name);
    }
    if (aManual !== bManual) {
      return aManual ? -1 : 1;
    }

    const rankDiff =
      getTeamHierarchyRank(a.designation, a.group) - getTeamHierarchyRank(b.designation, b.group);
    if (rankDiff !== 0) return rankDiff;

    const orderDiff = (a.orderIndex ?? 0) - (b.orderIndex ?? 0);
    if (orderDiff !== 0) return orderDiff;

    return a.name.localeCompare(b.name);
  });
}

export interface TeamSectionGroup {
  title: string;
  members: TeamMemberRecord[];
}

export function groupTeamMembersBySection(items: TeamMemberRecord[]): TeamSectionGroup[] {
  const ordered = sortTeamMembersByHierarchy(items);
  const buckets = new Map<string, TeamMemberRecord[]>();

  for (const member of ordered) {
    const tier = getTeamHierarchyTier(member.designation, member.group);
    const list = buckets.get(tier.sectionTitle) ?? [];
    list.push(member);
    buckets.set(tier.sectionTitle, list);
  }

  return Array.from(buckets.entries()).map(([title, members]) => ({ title, members }));
}
