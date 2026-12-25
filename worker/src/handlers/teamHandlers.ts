// ============================================================================
// IMA & IMA MSN TEAM DIRECTORY HANDLERS (CLOUDFLARE WORKER)
// Publicly readable endpoint (`GET /api/team`) returns only sanitized public
// leadership fields ordered by official IMA hierarchy so unauthenticated
// visitors never hit client-side Firestore permission errors.
// Admin-only create/update/delete endpoints validate photo URLs and log audits.
// ============================================================================

import { parseAndValidateFlyerUrl } from '../../../shared/flyerUrl';
import {
  getTeamCommitteeMeta,
  normalizeTeamGroup,
  sortTeamMembersByHierarchy,
} from '../../../shared/teamHierarchy';
import type { TeamGroup, TeamMemberRecord } from '../../../shared/types';
import type { AuthenticatedActor, FirestoreStore } from '../types';
import { WorkerHttpError } from '../utils/errors';
import {
  assertAdminRole,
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
  return {
    id: raw.id,
    name: raw.name,
    designation: typeof raw.designation === 'string' ? raw.designation : '',
    group,
    ...(typeof raw.photoUrl === 'string' && raw.photoUrl.trim() ? { photoUrl: raw.photoUrl } : {}),
    ...(typeof raw.fallbackPhotoUrl === 'string' && raw.fallbackPhotoUrl.trim()
      ? { fallbackPhotoUrl: raw.fallbackPhotoUrl }
      : {}),
    ...(typeof raw.state === 'string' && raw.state.trim() ? { state: raw.state } : {}),
    ...(typeof raw.college === 'string' && raw.college.trim() ? { college: raw.college } : {}),
    ...(typeof raw.bio === 'string' && raw.bio.trim() ? { bio: raw.bio } : {}),
    orderIndex: typeof raw.orderIndex === 'number' && Number.isFinite(raw.orderIndex) ? raw.orderIndex : 0,
    updatedBy: typeof raw.updatedBy === 'string' ? raw.updatedBy : 'Administrator',
    updatedAt: typeof raw.updatedAt === 'number' ? raw.updatedAt : 0,
    createdAt: typeof raw.createdAt === 'number' ? raw.createdAt : 0,
  };
}

export async function handleListPublicTeamMembers(params: {
  store: FirestoreStore;
}): Promise<{ members: TeamMemberRecord[] }> {
  const snaps = await params.store.queryCollection<TeamMemberRecord>('team_members', [], {
    limit: 200,
  });
  const projected = snaps
    .map((s) => projectPublicTeamMember(s.data))
    .filter((m): m is TeamMemberRecord => m !== null);

  return { members: sortTeamMembersByHierarchy(projected) };
}

export async function handleSaveTeamMember(params: {
  store: FirestoreStore;
  actor: AuthenticatedActor;
  body: Record<string, unknown>;
  now: number;
}): Promise<{ member: TeamMemberRecord }> {
  const { store, actor, body, now } = params;
  assertAdminRole(actor);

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
      'Committee level must be IMA HQs (IMA), IMA MSN Standing Committee (IMA_MSN_STANDING), or IMA MSN National Council (IMA_MSN).',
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

  const id = isUpdate ? rawId : genId('team');
  let existingCreatedAt = now;
  if (isUpdate) {
    const existingSnap = await store.getDoc<TeamMemberRecord>(`team_members/${id}`);
    if (existingSnap && typeof existingSnap.data.createdAt === 'number') {
      existingCreatedAt = existingSnap.data.createdAt;
    }
  }

  const orderIndex =
    typeof body.orderIndex === 'number' && Number.isFinite(body.orderIndex)
      ? Math.max(0, Math.min(10000, Math.round(body.orderIndex)))
      : 0;

  const actorName = actor.user.fullName || actor.email || 'Administrator';
  const record: TeamMemberRecord = {
    id,
    name,
    designation,
    group,
    ...(resolvedPhotoUrl ? { photoUrl: resolvedPhotoUrl } : {}),
    ...(resolvedFallbackUrl ? { fallbackPhotoUrl: resolvedFallbackUrl } : {}),
    ...(state ? { state } : {}),
    ...(college ? { college } : {}),
    ...(bio ? { bio } : {}),
    orderIndex,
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

  return { member: record };
}

export async function handleDeleteTeamMember(params: {
  store: FirestoreStore;
  actor: AuthenticatedActor;
  memberId: string;
  now: number;
}): Promise<{ deleted: true; id: string }> {
  const { store, actor, memberId, now } = params;
  assertAdminRole(actor);
  assertValidDocId(memberId, 'Team Member ID');

  const existingSnap = await store.getDoc<TeamMemberRecord>(`team_members/${memberId}`);
  if (!existingSnap) {
    throw new WorkerHttpError('Team member not found.', 404);
  }

  const actorName = actor.user.fullName || actor.email || 'Administrator';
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

  return { deleted: true, id: memberId };
}
