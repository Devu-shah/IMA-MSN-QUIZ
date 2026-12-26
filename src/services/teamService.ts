// ============================================================================
// IMA & IMA MSN TEAM DIRECTORY SERVICE (SERVER-SIDE CLOUDFLARE WORKER API)
// Reads from public GET /api/team (no login required, 5-minute TTL cache +
// in-flight deduplication) so unauthenticated visitors never hit Firestore
// client permission errors. Writes go strictly through authenticated Admin
// Worker routes with server-side validation, hierarchy sorting, and audit logs.
// ============================================================================

import { parseAndValidateFlyerUrl } from '../../shared/flyerUrl';
import { normalizePhotoCrop } from '../../shared/photoCrop';
import { sortTeamMembersByHierarchy } from '../../shared/teamHierarchy';
import type { PhotoCrop, PublicUser, TeamGroup, TeamMemberRecord } from '../../shared/types';
import { ApiError } from '../lib/api';
import { cachedFetch, invalidateCache } from '../lib/requestCache';
import { workerPost, workerPublicGet } from '../lib/workerClient';

export const TEAM_CACHE_KEY = 'public:team_members';
const TEAM_CACHE_TTL_MS = 5 * 60 * 1000; // 5 minutes

export interface SaveTeamMemberInput {
  id?: string;
  name: string;
  designation: string;
  group: TeamGroup;
  photoUrl?: string;
  photoCrop?: PhotoCrop;
  state?: string;
  college?: string;
  bio?: string;
}

export async function listTeamMembers(options?: {
  forceRefresh?: boolean;
}): Promise<TeamMemberRecord[]> {
  return cachedFetch(
    TEAM_CACHE_KEY,
    TEAM_CACHE_TTL_MS,
    async () => {
      const res = await workerPublicGet<{ members: TeamMemberRecord[] }>('/api/team');
      return sortTeamMembersByHierarchy(Array.isArray(res?.members) ? res.members : []);
    },
    { forceRefresh: options?.forceRefresh }
  );
}

export async function saveTeamMember(
  input: SaveTeamMemberInput,
  actor: PublicUser,
  _existingCreatedAt?: number
): Promise<TeamMemberRecord> {
  if (actor.role !== 'ADMIN') {
    throw new ApiError('Administrator privileges are required to edit team members.', 403);
  }

  const name = input.name.trim();
  const designation = input.designation.trim();
  const rawPhoto = (input.photoUrl ?? '').trim();

  if (name.length < 2 || name.length > 120) {
    throw new ApiError('Member name must be between 2 and 120 characters.', 400);
  }
  if (designation.length < 2 || designation.length > 120) {
    throw new ApiError('Designation / post must be between 2 and 120 characters.', 400);
  }
  if (
    input.group !== 'DEVELOPER' &&
    input.group !== 'IMA' &&
    input.group !== 'IMA_MSN_STANDING' &&
    input.group !== 'IMA_MSN'
  ) {
    throw new ApiError(
      'Select a valid committee level (Developer, IMA HQs, IMA MSN Standing Committee, or IMA MSN National Council).',
      400
    );
  }
  if (rawPhoto) {
    const validated = parseAndValidateFlyerUrl(rawPhoto);
    if (!validated.isValid || !validated.displayUrl) {
      throw new ApiError(
        validated.error || 'Please provide a valid HTTPS or Google Drive photo URL.',
        400
      );
    }
  }

  const normalizedCrop = rawPhoto ? normalizePhotoCrop(input.photoCrop) : undefined;

  const res = await workerPost<{ member: TeamMemberRecord }>('/api/admin/team', {
    ...(input.id?.trim() ? { id: input.id.trim() } : {}),
    name,
    designation,
    group: input.group,
    ...(rawPhoto ? { photoUrl: rawPhoto } : {}),
    ...(normalizedCrop ? { photoCrop: normalizedCrop } : {}),
    ...(input.state?.trim() ? { state: input.state.trim() } : {}),
    ...(input.college?.trim() ? { college: input.college.trim() } : {}),
    ...(input.bio?.trim() ? { bio: input.bio.trim() } : {}),
  });

  invalidateCache(TEAM_CACHE_KEY);
  return res.member;
}

export async function reorderTeamMembers(
  group: TeamGroup,
  orderedIds: string[],
  actor: PublicUser
): Promise<TeamMemberRecord[]> {
  if (actor.role !== 'ADMIN') {
    throw new ApiError('Administrator privileges are required to reorder team members.', 403);
  }
  const res = await workerPost<{ members: TeamMemberRecord[] }>('/api/admin/team/reorder', {
    group,
    orderedIds,
  });
  invalidateCache(TEAM_CACHE_KEY);
  return sortTeamMembersByHierarchy(Array.isArray(res?.members) ? res.members : []);
}

export async function deleteTeamMember(member: TeamMemberRecord, actor: PublicUser): Promise<void> {
  if (actor.role !== 'ADMIN') {
    throw new ApiError('Administrator privileges are required to remove team members.', 403);
  }

  await workerPost(`/api/admin/team/${encodeURIComponent(member.id)}/delete`, {});
  invalidateCache(TEAM_CACHE_KEY);
}
