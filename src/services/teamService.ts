// ============================================================================
// IMA & IMA MSN TEAM DIRECTORY SERVICE (CLOUD FIRESTORE)
// Publicly readable directory with 5-minute TTL caching + in-flight deduplication
// so repeated visits do not waste Firestore reads. Admin-only writes validate
// photo URLs and append audit log entries.
// ============================================================================

import {
  collection,
  doc,
  getDocs,
  limit,
  orderBy,
  query,
  writeBatch,
} from 'firebase/firestore';
import { parseAndValidateFlyerUrl } from '../../shared/flyerUrl';
import type { PublicUser, TeamGroup, TeamMemberRecord } from '../../shared/types';
import { ApiError } from '../lib/api';
import { handleFirestoreError, OperationType } from '../lib/firebase';
import { cachedFetch, invalidateCache } from '../lib/requestCache';
import {
  buildAuditLogEntry,
  genId,
  getDbOrThrow,
  stripUndefined,
  withIndexFallback,
} from './firestoreCore';

export const TEAM_CACHE_KEY = 'public:team_members';
const TEAM_CACHE_TTL_MS = 5 * 60 * 1000; // 5 minutes

export interface SaveTeamMemberInput {
  id?: string;
  name: string;
  designation: string;
  group: TeamGroup;
  photoUrl?: string;
  state?: string;
  college?: string;
  bio?: string;
  orderIndex?: number;
}

function sortTeamMembers(items: TeamMemberRecord[]): TeamMemberRecord[] {
  return [...items].sort((a, b) => {
    if (a.group !== b.group) {
      return a.group === 'IMA' ? -1 : 1;
    }
    const orderDiff = (a.orderIndex ?? 0) - (b.orderIndex ?? 0);
    if (orderDiff !== 0) return orderDiff;
    return a.name.localeCompare(b.name);
  });
}

export async function listTeamMembers(options?: {
  forceRefresh?: boolean;
}): Promise<TeamMemberRecord[]> {
  return cachedFetch(
    TEAM_CACHE_KEY,
    TEAM_CACHE_TTL_MS,
    async () => {
      const db = getDbOrThrow();
      try {
        const docs = await withIndexFallback(
          async () => {
            const snap = await getDocs(
              query(
                collection(db, 'team_members'),
                orderBy('group', 'asc'),
                orderBy('orderIndex', 'asc'),
                limit(200)
              )
            );
            return snap.docs.map((d) => d.data() as TeamMemberRecord);
          },
          async () => {
            const snap = await getDocs(query(collection(db, 'team_members'), limit(200)));
            return snap.docs.map((d) => d.data() as TeamMemberRecord);
          }
        );
        return sortTeamMembers(docs);
      } catch (err) {
        handleFirestoreError(err, OperationType.LIST, 'team_members');
      }
    },
    { forceRefresh: options?.forceRefresh }
  );
}

export async function saveTeamMember(
  input: SaveTeamMemberInput,
  actor: PublicUser,
  existingCreatedAt?: number
): Promise<TeamMemberRecord> {
  if (actor.role !== 'ADMIN') {
    throw new ApiError('Administrator privileges are required to edit team members.', 403);
  }

  const name = input.name.trim();
  const designation = input.designation.trim();
  const state = (input.state ?? '').trim();
  const college = (input.college ?? '').trim();
  const bio = (input.bio ?? '').trim();
  const rawPhoto = (input.photoUrl ?? '').trim();

  if (name.length < 2 || name.length > 120) {
    throw new ApiError('Member name must be between 2 and 120 characters.', 400);
  }
  if (designation.length < 2 || designation.length > 120) {
    throw new ApiError('Designation must be between 2 and 120 characters.', 400);
  }
  if (input.group !== 'IMA' && input.group !== 'IMA_MSN') {
    throw new ApiError('Team group must be either IMA or IMA MSN.', 400);
  }

  let resolvedPhotoUrl: string | undefined;
  let resolvedFallbackUrl: string | undefined;
  if (rawPhoto) {
    const validated = parseAndValidateFlyerUrl(rawPhoto);
    if (!validated.isValid || !validated.displayUrl) {
      throw new ApiError(
        validated.error || 'Please provide a valid HTTPS or Google Drive photo URL.',
        400
      );
    }
    resolvedPhotoUrl = validated.displayUrl;
    if (validated.fallbackUrl && validated.fallbackUrl !== validated.displayUrl) {
      resolvedFallbackUrl = validated.fallbackUrl;
    }
  }

  const now = Date.now();
  const id = input.id?.trim() || genId('team');
  const orderIndex =
    typeof input.orderIndex === 'number' && Number.isFinite(input.orderIndex)
      ? Math.max(0, Math.min(10000, Math.round(input.orderIndex)))
      : 0;

  const record: TeamMemberRecord = {
    id,
    name,
    designation,
    group: input.group,
    ...(resolvedPhotoUrl ? { photoUrl: resolvedPhotoUrl } : {}),
    ...(resolvedFallbackUrl ? { fallbackPhotoUrl: resolvedFallbackUrl } : {}),
    ...(state ? { state: state.slice(0, 80) } : {}),
    ...(college ? { college: college.slice(0, 160) } : {}),
    ...(bio ? { bio: bio.slice(0, 400) } : {}),
    orderIndex,
    updatedBy: actor.fullName,
    updatedAt: now,
    createdAt: existingCreatedAt ?? now,
  };

  const db = getDbOrThrow();
  const memberRef = doc(db, 'team_members', id);
  const audit = buildAuditLogEntry(db, {
    actorId: actor.id,
    actorName: actor.fullName,
    actorRole: actor.role,
    action: 'TEAM_MEMBER_SAVED',
    targetType: 'TEAM',
    targetId: id,
    summary: `${input.id ? 'Updated' : 'Added'} ${input.group === 'IMA' ? 'IMA' : 'IMA MSN'} team member "${name}" (${designation}).`,
    metadata: { group: input.group, orderIndex },
    timestamp: now,
  });

  try {
    const batch = writeBatch(db);
    batch.set(memberRef, stripUndefined(record));
    batch.set(audit.ref, audit.data);
    await batch.commit();
    invalidateCache(TEAM_CACHE_KEY);
    return record;
  } catch (err) {
    handleFirestoreError(err, input.id ? OperationType.UPDATE : OperationType.CREATE, memberRef.path);
  }
}

export async function deleteTeamMember(member: TeamMemberRecord, actor: PublicUser): Promise<void> {
  if (actor.role !== 'ADMIN') {
    throw new ApiError('Administrator privileges are required to remove team members.', 403);
  }
  const db = getDbOrThrow();
  const memberRef = doc(db, 'team_members', member.id);
  const audit = buildAuditLogEntry(db, {
    actorId: actor.id,
    actorName: actor.fullName,
    actorRole: actor.role,
    action: 'TEAM_MEMBER_DELETED',
    targetType: 'TEAM',
    targetId: member.id,
    summary: `Removed ${member.group === 'IMA' ? 'IMA' : 'IMA MSN'} team member "${member.name}".`,
    metadata: { group: member.group },
  });

  try {
    const batch = writeBatch(db);
    batch.delete(memberRef);
    batch.set(audit.ref, audit.data);
    await batch.commit();
    invalidateCache(TEAM_CACHE_KEY);
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, memberRef.path);
  }
}
