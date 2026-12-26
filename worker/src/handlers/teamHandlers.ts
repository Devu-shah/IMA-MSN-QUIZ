// ============================================================================
// IMA & IMA MSN TEAM DIRECTORY HANDLERS (CLOUDFLARE WORKER)
// Publicly readable endpoint (`GET /api/team`) returns only sanitized public
// leadership fields ordered by official IMA hierarchy so unauthenticated
// visitors never hit client-side Firestore permission errors.
// Admin-only create/update/delete endpoints validate photo URLs and log audits.
// ============================================================================

import { parseAndValidateFlyerUrl } from '../../../shared/flyerUrl';
import { normalizePhotoCrop } from '../../../shared/photoCrop';
import {
  getTeamCommitteeMeta,
  normalizeTeamGroup,
  sortTeamMembersByHierarchy,
} from '../../../shared/teamHierarchy';
import type { TeamGroup, TeamMemberRecord } from '../../../shared/types';
import type { AuthenticatedActor, FirestoreStore } from '../types';
import { WorkerHttpError } from '../utils/errors';
import {
  assertGlobalAdmin,
  assertValidDocId,
  buildAuditLogOp,
  genId,
  stripUndefined,
} from '../utils/helpers';

function sanitizeText(raw: unknown, maxLen: number): string {
  if (typeof raw !== 'string') return '';
  return raw.replace(/\r\n/g, '\n').trim().slice(0, maxLen);
}

function projectPublicTeamMember(raw: TeamMemberRecord): TeamMemberRecord | null {
  if (!raw || typeof raw.id !== 'string' || typeof raw.name !== 'string') {
    return null;
  }
  const group: TeamGroup = normalizeTeamGroup(raw.group) ?? 'IMA_MSN';
  const photoCrop = normalizePhotoCrop(raw.photoCrop);
  return {
    id: raw.id,
    name: raw.name,
    designation: typeof raw.designation === 'string' ? raw.designation : '',
    group,
    ...(typeof raw.photoUrl === 'string' && raw.photoUrl.trim() ? { photoUrl: raw.photoUrl } : {}),
    ...(typeof raw.fallbackPhotoUrl === 'string' && raw.fallbackPhotoUrl.trim()
      ? { fallbackPhotoUrl: raw.fallbackPhotoUrl }
      : {}),
    ...(photoCrop ? { photoCrop } : {}),
    ...(typeof raw.state === 'string' && raw.state.trim() ? { state: raw.state } : {}),
    ...(typeof raw.college === 'string' && raw.college.trim() ? { college: raw.college } : {}),
    ...(typeof raw.bio === 'string' && raw.bio.trim() ? { bio: raw.bio } : {}),
    orderIndex: typeof raw.orderIndex === 'number' && Number.isFinite(raw.orderIndex) ? raw.orderIndex : 0,
    ...(raw.manualOrder === true ? { manualOrder: true } : {}),
    updatedAt: typeof raw.updatedAt === 'number' ? raw.updatedAt : 0,
    createdAt: typeof raw.createdAt === 'number' ? raw.createdAt : 0,
  };
}

const PUBLIC_TEAM_CACHE_TTL_MS = 120_000;
const teamListCache = new Map<string, { members: TeamMemberRecord[]; expiresAtMs: number }>();

export function invalidateTeamCache(cacheKey?: string): void {
  if (cacheKey) {
    teamListCache.delete(cacheKey);
    return;
  }
  teamListCache.clear();
}

export async function handleListPublicTeamMembers(params: {
  store: FirestoreStore;
  cacheKey?: string;
}): Promise<{ members: TeamMemberRecord[] }> {
  const now = Date.now();
  if (params.cacheKey) {
    const cached = teamListCache.get(params.cacheKey);
    if (cached && cached.expiresAtMs > now) {
      return { members: cached.members };
    }
  }

  const snaps = await params.store.queryCollection<TeamMemberRecord>('team_members', [], {
    limit: 200,
  });
  const projected = snaps
    .map((s) => projectPublicTeamMember(s.data))
    .filter((m): m is TeamMemberRecord => m !== null);

  const sorted = sortTeamMembersByHierarchy(projected);
  if (params.cacheKey) {
    teamListCache.set(params.cacheKey, {
      members: sorted,
      expiresAtMs: now + PUBLIC_TEAM_CACHE_TTL_MS,
    });
  }
  return { members: sorted };
}

export async function handleSaveTeamMember(params: {
  store: FirestoreStore;
  actor: AuthenticatedActor;
  body: Record<string, unknown>;
  now: number;
}): Promise<{ member: TeamMemberRecord }> {
  const { store, actor, body, now } = params;
  assertGlobalAdmin(actor);

  const rawId = typeof body.id === 'string' ? body.id.trim() : '';
  const isUpdate = rawId.length > 0;
  if (isUpdate) {
    assertValidDocId(rawId, 'Team Member ID');
  }

  const name = sanitizeText(body.name, 120);
  const designation = sanitizeText(body.designation, 120);
  const groupRaw = typeof body.group === 'string' ? body.group.trim() : '';
  const state = sanitizeText(body.state, 80);
  const college = sanitizeText(body.college, 160);
  const bio = sanitizeText(body.bio, 400);
  const rawPhoto = sanitizeText(body.photoUrl, 1000);

  if (name.length < 2) {
    throw new WorkerHttpError('Member name must be between 2 and 120 characters.', 400);
  }
  if (designation.length < 2) {
    throw new WorkerHttpError('Designation / post must be between 2 and 120 characters.', 400);
  }
  const parsedGroup = normalizeTeamGroup(groupRaw);
  if (!parsedGroup) {
    throw new WorkerHttpError(
      'Committee level must be Developer (DEVELOPER), IMA HQs (IMA), IMA MSN Standing Committee (IMA_MSN_STANDING), or IMA MSN National Council (IMA_MSN).',
      400
    );
  }
  const group: TeamGroup = parsedGroup;

  let resolvedPhotoUrl: string | undefined;
  let resolvedFallbackUrl: string | undefined;
  if (rawPhoto) {
    const validated = parseAndValidateFlyerUrl(rawPhoto);
    if (!validated.isValid || !validated.displayUrl) {
      throw new WorkerHttpError(
        validated.error || 'Please provide a valid HTTPS or Google Drive photo URL.',
        400
      );
    }
    resolvedPhotoUrl = validated.displayUrl;
    if (validated.fallbackUrl && validated.fallbackUrl !== validated.displayUrl) {
      resolvedFallbackUrl = validated.fallbackUrl;
    }
  }

  let resolvedPhotoCrop = undefined;
  if (resolvedPhotoUrl && body.photoCrop !== undefined && body.photoCrop !== null) {
    resolvedPhotoCrop = normalizePhotoCrop(body.photoCrop);
    if (!resolvedPhotoCrop) {
      throw new WorkerHttpError('Invalid photo crop values. Expected x/y in 0..100 and zoom in 1..3.', 400);
    }
  }

  const id = isUpdate ? rawId : genId('team');
  let existingCreatedAt = now;
  let existingRecord: TeamMemberRecord | null = null;
  if (isUpdate) {
    const existingSnap = await store.getDoc<TeamMemberRecord>(`team_members/${id}`);
    if (existingSnap) {
      existingRecord = existingSnap.data;
      if (typeof existingSnap.data.createdAt === 'number') {
        existingCreatedAt = existingSnap.data.createdAt;
      }
    }
  }

  let orderIndex: number;
  let manualOrder: boolean | undefined;

  if (existingRecord && existingRecord.group === group) {
    // Preserve server-managed order when editing details within the same committee.
    orderIndex =
      typeof existingRecord.orderIndex === 'number' && Number.isFinite(existingRecord.orderIndex)
        ? existingRecord.orderIndex
        : 1;
    manualOrder = existingRecord.manualOrder === true ? true : undefined;
  } else {
    // Dynamically allocate next 1-based position at the end of the target committee.
    const groupSnaps = await store.queryCollection<TeamMemberRecord>(
      'team_members',
      [{ field: 'group', op: 'EQUAL', value: group }],
      { limit: 200 }
    );
    const groupMembers = groupSnaps
      .map((s) => s.data)
      .filter((m) => m && m.id !== id && (normalizeTeamGroup(m.group) ?? 'IMA_MSN') === group);
    const maxOrder = groupMembers.reduce(
      (max, m) => Math.max(max, typeof m.orderIndex === 'number' ? m.orderIndex : 0),
      0
    );
    const hasManualOrder = groupMembers.some((m) => m.manualOrder === true);
    orderIndex = Math.max(groupMembers.length, maxOrder) + 1;
    manualOrder = hasManualOrder ? true : undefined;
  }

  const actorName = actor.user.fullName?.trim() || 'Administrator';
  const record: TeamMemberRecord = {
    id,
    name,
    designation,
    group,
    ...(resolvedPhotoUrl ? { photoUrl: resolvedPhotoUrl } : {}),
    ...(resolvedFallbackUrl ? { fallbackPhotoUrl: resolvedFallbackUrl } : {}),
    ...(resolvedPhotoCrop ? { photoCrop: resolvedPhotoCrop } : {}),
    ...(state ? { state } : {}),
    ...(college ? { college } : {}),
    ...(bio ? { bio } : {}),
    orderIndex,
    ...(manualOrder ? { manualOrder: true } : {}),
    updatedBy: actorName,
    updatedAt: now,
    createdAt: existingCreatedAt,
  };

  const auditOp = buildAuditLogOp({
    actorId: actor.uid,
    actorName,
    actorRole: actor.role,
    action: 'TEAM_MEMBER_SAVED',
    targetType: 'TEAM',
    targetId: id,
    summary: `${isUpdate ? 'Updated' : 'Added'} ${getTeamCommitteeMeta(group).title} member "${name}" (${designation}).`,
    metadata: { group, orderIndex },
    now,
  });

  await store.batchWrite([
    {
      type: 'set',
      path: `team_members/${id}`,
      data: stripUndefined(record) as unknown as Record<string, unknown>,
    },
    auditOp,
  ]);
  invalidateTeamCache();

  return { member: record };
}

export async function handleDeleteTeamMember(params: {
  store: FirestoreStore;
  actor: AuthenticatedActor;
  memberId: string;
  now: number;
}): Promise<{ deleted: true; id: string }> {
  const { store, actor, memberId, now } = params;
  assertGlobalAdmin(actor);
  assertValidDocId(memberId, 'Team Member ID');

  const existingSnap = await store.getDoc<TeamMemberRecord>(`team_members/${memberId}`);
  if (!existingSnap) {
    throw new WorkerHttpError('Team member not found.', 404);
  }

  const actorName = actor.user.fullName?.trim() || 'Administrator';
  const auditOp = buildAuditLogOp({
    actorId: actor.uid,
    actorName,
    actorRole: actor.role,
    action: 'TEAM_MEMBER_DELETED',
    targetType: 'TEAM',
    targetId: memberId,
    summary: `Removed ${getTeamCommitteeMeta(normalizeTeamGroup(existingSnap.data.group) ?? 'IMA_MSN').title} member "${existingSnap.data.name}".`,
    metadata: { group: existingSnap.data.group },
    now,
  });

  await store.batchWrite([
    {
      type: 'delete',
      path: `team_members/${memberId}`,
    },
    auditOp,
  ]);
  invalidateTeamCache();

  return { deleted: true, id: memberId };
}

export async function handleReorderTeamMembers(params: {
  store: FirestoreStore;
  actor: AuthenticatedActor;
  body: Record<string, unknown>;
  now: number;
}): Promise<{ members: TeamMemberRecord[] }> {
  const { store, actor, body, now } = params;
  assertGlobalAdmin(actor);

  const parsedGroup = normalizeTeamGroup(typeof body.group === 'string' ? body.group.trim() : '');
  if (!parsedGroup) {
    throw new WorkerHttpError(
      'Committee level must be Developer (DEVELOPER), IMA HQs (IMA), IMA MSN Standing Committee (IMA_MSN_STANDING), or IMA MSN National Council (IMA_MSN).',
      400
    );
  }

  if (!Array.isArray(body.orderedIds) || body.orderedIds.length === 0) {
    throw new WorkerHttpError('orderedIds must be a non-empty array of team member IDs.', 400);
  }
  if (body.orderedIds.length > 200) {
    throw new WorkerHttpError('Cannot reorder more than 200 members at once.', 400);
  }

  const requestedIds: string[] = [];
  const seenRequested = new Set<string>();
  for (const rawId of body.orderedIds) {
    if (typeof rawId !== 'string' || !rawId.trim()) {
      throw new WorkerHttpError('Each ID in orderedIds must be a valid string.', 400);
    }
    const cleanId = rawId.trim();
    assertValidDocId(cleanId, 'Team Member ID');
    if (seenRequested.has(cleanId)) {
      throw new WorkerHttpError('Duplicate member ID in orderedIds.', 400);
    }
    seenRequested.add(cleanId);
    requestedIds.push(cleanId);
  }

  const allSnaps = await store.queryCollection<TeamMemberRecord>('team_members', [], {
    limit: 200,
  });
  const allMembers = allSnaps
    .map((s) => s.data)
    .filter((m): m is TeamMemberRecord => Boolean(m && typeof m.id === 'string'));

  const groupMembers = sortTeamMembersByHierarchy(
    allMembers.filter((m) => (normalizeTeamGroup(m.group) ?? 'IMA_MSN') === parsedGroup)
  );
  const groupMemberById = new Map(groupMembers.map((m) => [m.id, m]));

  for (const reqId of requestedIds) {
    if (!groupMemberById.has(reqId)) {
      throw new WorkerHttpError(
        `Team member "${reqId}" does not belong to ${getTeamCommitteeMeta(parsedGroup).title}.`,
        400
      );
    }
  }

  // Build final 1..N sequence preserving any concurrent members missing from requestedIds.
  const finalOrdered: TeamMemberRecord[] = [];
  for (const reqId of requestedIds) {
    const m = groupMemberById.get(reqId);
    if (m) finalOrdered.push(m);
  }
  for (const m of groupMembers) {
    if (!seenRequested.has(m.id)) {
      finalOrdered.push(m);
    }
  }

  const actorName = actor.user.fullName?.trim() || 'Administrator';
  const ops: Parameters<FirestoreStore['batchWrite']>[0] = [];
  const updatedById = new Map<string, TeamMemberRecord>();

  for (let i = 0; i < finalOrdered.length; i += 1) {
    const existing = finalOrdered[i];
    const nextOrder = i + 1;
    if (existing.orderIndex === nextOrder && existing.manualOrder === true && existing.group === parsedGroup) {
      updatedById.set(existing.id, existing);
      continue;
    }
    const updated: TeamMemberRecord = {
      ...existing,
      group: parsedGroup,
      orderIndex: nextOrder,
      manualOrder: true,
      updatedBy: actorName,
      updatedAt: now,
    };
    updatedById.set(updated.id, updated);
    ops.push({
      type: 'patch',
      path: `team_members/${updated.id}`,
      data: {
        group: parsedGroup,
        orderIndex: nextOrder,
        manualOrder: true,
        updatedBy: actorName,
        updatedAt: now,
      },
    });
  }

  ops.push(
    buildAuditLogOp({
      actorId: actor.uid,
      actorName,
      actorRole: actor.role,
      action: 'TEAM_MEMBERS_REORDERED',
      targetType: 'TEAM',
      targetId: parsedGroup,
      summary: `Reordered ${finalOrdered.length} member(s) in ${getTeamCommitteeMeta(parsedGroup).title}.`,
      metadata: { group: parsedGroup, count: finalOrdered.length, changedCount: ops.length },
      now,
    })
  );

  await store.batchWrite(ops);
  invalidateTeamCache();

  const projected = allMembers
    .map((m) => updatedById.get(m.id) ?? m)
    .map((m) => projectPublicTeamMember(m))
    .filter((m): m is TeamMemberRecord => m !== null);

  return { members: sortTeamMembersByHierarchy(projected) };
}
