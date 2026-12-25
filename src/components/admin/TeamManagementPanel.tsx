import React, { useCallback, useEffect, useState } from 'react';
import { Edit3, Plus, Trash2, Users, X } from 'lucide-react';
import { parseAndValidateFlyerUrl } from '../../../shared/flyerUrl';
import {
  DEVELOPER_DESIGNATION_PRESETS,
  IMA_DESIGNATION_PRESETS,
  IMA_MSN_DESIGNATION_PRESETS,
  TEAM_COMMITTEE_LEVELS,
  getTeamCommitteeMeta,
  getTeamHierarchyTier,
  sortTeamMembersByHierarchy,
} from '../../../shared/teamHierarchy';
import type { PublicUser, TeamGroup, TeamMemberRecord } from '../../../shared/types';
import { ApiError } from '../../lib/api';
import { deleteTeamMember, listTeamMembers, saveTeamMember } from '../../services/teamService';
import { EmptyState } from '../common/EmptyState';

interface TeamManagementPanelProps {
  actor: PublicUser;
  onFeedback: (type: 'success' | 'error', text: string) => void;
}

interface MemberFormState {
  id?: string;
  createdAt?: number;
  name: string;
  designation: string;
  group: TeamGroup;
  photoUrl: string;
  state: string;
  college: string;
  bio: string;
  orderIndex: number;
}

function emptyForm(group: TeamGroup, nextOrder: number): MemberFormState {
  return {
    name: '',
    designation: '',
    group,
    photoUrl: '',
    state: '',
    college: '',
    bio: '',
    orderIndex: Math.max(1, nextOrder),
  };
}

function getNextOrderForGroup(items: TeamMemberRecord[], group: TeamGroup): number {
  const groupMembers = items.filter((m) => m.group === group);
  const maxOrder = groupMembers.reduce((max, m) => Math.max(max, m.orderIndex ?? 0), 0);
  return Math.max(groupMembers.length, maxOrder) + 1;
}

function previewPhotoUrl(raw: string): { url: string | null; error: string | null } {
  const trimmed = raw.trim();
  if (!trimmed) return { url: null, error: null };
  const parsed = parseAndValidateFlyerUrl(trimmed);
  if (!parsed.isValid) {
    return { url: null, error: parsed.error || 'Enter a valid HTTPS or Google Drive URL.' };
  }
  return { url: parsed.displayUrl || null, error: null };
}

export function TeamManagementPanel({ actor, onFeedback }: TeamManagementPanelProps) {
  const [members, setMembers] = useState<TeamMemberRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [groupFilter, setGroupFilter] = useState<'ALL' | TeamGroup>('ALL');
  const [form, setForm] = useState<MemberFormState | null>(null);
  const [previewFailed, setPreviewFailed] = useState(false);

  const load = useCallback(
    async (forceRefresh = false) => {
      setLoading(true);
      try {
        const list = await listTeamMembers({ forceRefresh });
        setMembers(list);
      } catch (err) {
        onFeedback(
          'error',
          err instanceof Error ? err.message : 'Failed to load team directory.'
        );
      } finally {
        setLoading(false);
      }
    },
    [onFeedback]
  );

  useEffect(() => {
    void load(false);
  }, [load]);

  const photoPreview = form ? previewPhotoUrl(form.photoUrl) : { url: null, error: null };

  useEffect(() => {
    setPreviewFailed(false);
  }, [photoPreview.url]);

  useEffect(() => {
    if (!form) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !saving) {
        setForm(null);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [form, saving]);

  const openAdd = (group: TeamGroup) => {
    setForm(emptyForm(group, getNextOrderForGroup(members, group)));
  };

  const openEdit = (member: TeamMemberRecord) => {
    setForm({
      id: member.id,
      createdAt: member.createdAt,
      name: member.name,
      designation: member.designation,
      group: member.group,
      photoUrl: member.photoUrl ?? '',
      state: member.state ?? '',
      college: member.college ?? '',
      bio: member.bio ?? '',
      orderIndex: member.orderIndex > 0 ? member.orderIndex : 1,
    });
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!form) return;
    if (photoPreview.error) {
      onFeedback('error', photoPreview.error);
      return;
    }
    setSaving(true);
    try {
      await saveTeamMember(
        {
          id: form.id,
          name: form.name,
          designation: form.designation,
          group: form.group,
          photoUrl: form.photoUrl || undefined,
          state: form.state || undefined,
          college: form.college || undefined,
          bio: form.bio || undefined,
          orderIndex: form.orderIndex,
        },
        actor,
        form.createdAt
      );
      onFeedback('success', form.id ? 'Team member updated.' : 'Team member added.');
      setForm(null);
      await load(true);
    } catch (err) {
      onFeedback(
        'error',
        err instanceof ApiError || err instanceof Error ? err.message : 'Failed to save member.'
      );
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async (member: TeamMemberRecord) => {
    try {
      await deleteTeamMember(member, actor);
      onFeedback('success', `Removed "${member.name}" from the team directory.`);
      await load(true);
    } catch (err) {
      onFeedback(
        'error',
        err instanceof Error ? err.message : 'Failed to remove team member.'
      );
    }
  };

  const filtered = sortTeamMembersByHierarchy(
    members.filter((m) => (groupFilter === 'ALL' ? true : m.group === groupFilter))
  );
  const committeePositionById = new Map<string, number>();
  const committeeRunningCount: Partial<Record<TeamGroup, number>> = {};
  for (const m of filtered) {
    const nextPos = (committeeRunningCount[m.group] ?? 0) + 1;
    committeeRunningCount[m.group] = nextPos;
    committeePositionById.set(m.id, nextPos);
  }
  const designationPresets =
    form?.group === 'DEVELOPER'
      ? DEVELOPER_DESIGNATION_PRESETS
      : form?.group === 'IMA'
        ? IMA_DESIGNATION_PRESETS
        : IMA_MSN_DESIGNATION_PRESETS;
  const formTier = form ? getTeamHierarchyTier(form.designation, form.group) : null;
  const inputClass =
    'mt-1 w-full min-h-[42px] rounded-sm border border-[#111B20]/20 bg-[#F4F5EF] px-3 text-sm text-[#111B20] placeholder:text-[#5A6870] focus:border-[#0F766E] focus:outline-none dark:border-[#75838A]/35 dark:bg-[#111B20] dark:text-[#E8E8DE] dark:placeholder:text-[#93A0A6] dark:focus:border-[#66D6CB]';

  return (
    <section className="space-y-5">
      <div className="flex flex-col gap-3 rounded-sm border border-[#111B20]/15 bg-white p-5 sm:flex-row sm:items-center sm:justify-between dark:border-[#75838A]/30 dark:bg-[#172329]">
        <div className="space-y-1">
          <h2 className="type-sub-title text-[#111B20] dark:text-[#E8E8DE]">
            IMA &amp; IMA MSN Team Directory
          </h2>
          <p className="text-xs text-[#5A6870] dark:text-[#93A0A6]">
            Stored securely via the server-side directory so anyone can view the Team page without
            logging in. Displayed in decreasing order: Developer → IMA HQs → IMA MSN Standing
            Committee → IMA MSN National Council, with office bearers auto-ordered by official
            hierarchy inside each level.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => openAdd('DEVELOPER')}
            className="inline-flex min-h-[40px] items-center gap-1.5 rounded-sm border border-[#111B20]/25 bg-[#111B20] px-3 text-xs font-semibold text-[#B9D96B] hover:bg-[#172329] dark:border-[#B9D96B]/50 dark:bg-[#B9D96B]/15 dark:text-[#B9D96B]"
          >
            <Plus className="h-3.5 w-3.5" aria-hidden="true" />
            Add Developer
          </button>
          <button
            type="button"
            onClick={() => openAdd('IMA')}
            className="inline-flex min-h-[40px] items-center gap-1.5 rounded-sm border border-[#0F766E]/40 bg-[#0F766E]/10 px-3 text-xs font-semibold text-[#0F766E] hover:bg-[#0F766E]/20 dark:border-[#66D6CB]/40 dark:bg-[#66D6CB]/10 dark:text-[#66D6CB]"
          >
            <Plus className="h-3.5 w-3.5" aria-hidden="true" />
            Add IMA HQs
          </button>
          <button
            type="button"
            onClick={() => openAdd('IMA_MSN_STANDING')}
            className="inline-flex min-h-[40px] items-center gap-1.5 rounded-sm border border-[#3F6212]/40 bg-[#B9D96B]/25 px-3 text-xs font-semibold text-[#111B20] hover:bg-[#B9D96B]/45 dark:border-[#B9D96B]/40 dark:bg-[#B9D96B]/15 dark:text-[#E8E8DE]"
          >
            <Plus className="h-3.5 w-3.5" aria-hidden="true" />
            Add Standing Committee
          </button>
          <button
            type="button"
            onClick={() => openAdd('IMA_MSN')}
            className="inline-flex min-h-[40px] items-center gap-1.5 rounded-sm bg-[#B9D96B] px-3 text-xs font-bold text-[#111B20] hover:bg-[#66D6CB] transition-colors"
          >
            <Plus className="h-3.5 w-3.5" aria-hidden="true" />
            Add National Council
          </button>
        </div>
      </div>

      {/* Add / Edit Modal Card */}
      {form && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-[#111B20]/70 p-4 overflow-y-auto backdrop-blur-sm dark:bg-[#0C1317]/80"
          role="dialog"
          aria-modal="true"
          aria-labelledby="team-member-modal-title"
          onClick={(e) => {
            if (e.target === e.currentTarget && !saving) setForm(null);
          }}
        >
          <div className="my-6 flex max-h-[90vh] w-full max-w-3xl flex-col overflow-hidden rounded-sm border border-[#111B20]/20 bg-white shadow-2xl dark:border-[#75838A]/40 dark:bg-[#172329]">
            <div className="flex items-center justify-between border-b border-[#111B20]/15 bg-[#EAECE4] px-6 py-4 dark:border-[#75838A]/30 dark:bg-[#0C1317]">
              <h3
                id="team-member-modal-title"
                className="type-card-title text-[#111B20] dark:text-[#E8E8DE]"
              >
                {form.id ? 'Edit Team Member' : 'Add Team Member'}
              </h3>
              <button
                type="button"
                onClick={() => setForm(null)}
                disabled={saving}
                aria-label="Close member form"
                className="inline-flex min-h-[36px] min-w-[36px] items-center justify-center rounded-sm text-[#5A6870] hover:bg-white hover:text-[#111B20] disabled:opacity-50 dark:text-[#93A0A6] dark:hover:bg-[#172329] dark:hover:text-[#E8E8DE]"
              >
                <X className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>

            <form
              onSubmit={handleSave}
              className="flex flex-1 flex-col overflow-hidden"
            >
              <div className="flex-1 overflow-y-auto px-6 py-5 space-y-5">
                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
                  <label className="block text-xs font-semibold text-[#111B20] dark:text-[#E8E8DE]">
                    Full Name *
                    <input
                      type="text"
                      required
                      minLength={2}
                      maxLength={120}
                      value={form.name}
                      onChange={(e) => setForm({ ...form, name: e.target.value })}
                      placeholder="Dr. Full Name"
                      className={inputClass}
                    />
                  </label>

                  <label className="block text-xs font-semibold text-[#111B20] dark:text-[#E8E8DE]">
                    Post / Designation *
                    <input
                      type="text"
                      required
                      minLength={2}
                      maxLength={120}
                      list="team-designation-presets"
                      value={form.designation}
                      onChange={(e) => setForm({ ...form, designation: e.target.value })}
                      placeholder="e.g., National President"
                      className={inputClass}
                    />
                    <datalist id="team-designation-presets">
                      {designationPresets.map((preset) => (
                        <option key={preset} value={preset} />
                      ))}
                    </datalist>
                    {formTier && form.designation.trim() && (
                      <span className="mt-1 block text-[11px] font-normal text-[#0F766E] dark:text-[#66D6CB]">
                        Hierarchy placement: {formTier.label}
                      </span>
                    )}
                  </label>

                  <label className="block text-xs font-semibold text-[#111B20] dark:text-[#E8E8DE]">
                    Committee Level *
                    <select
                      value={form.group}
                      onChange={(e) => {
                        const nextGroup = e.target.value as TeamGroup;
                        setForm({
                          ...form,
                          group: nextGroup,
                          orderIndex: form.id
                            ? form.orderIndex
                            : getNextOrderForGroup(members, nextGroup),
                        });
                      }}
                      className={inputClass}
                    >
                      {TEAM_COMMITTEE_LEVELS.map((level) => (
                        <option key={level.group} value={level.group}>
                          {level.rank}. {level.title}
                        </option>
                      ))}
                    </select>
                  </label>

                  <label className="block text-xs font-semibold text-[#111B20] dark:text-[#E8E8DE]">
                    State / Branch (optional)
                    <input
                      type="text"
                      maxLength={80}
                      value={form.state}
                      onChange={(e) => setForm({ ...form, state: e.target.value })}
                      placeholder="e.g., Gujarat"
                      className={inputClass}
                    />
                  </label>

                  <label className="block text-xs font-semibold text-[#111B20] dark:text-[#E8E8DE]">
                    Institution / College (optional)
                    <input
                      type="text"
                      maxLength={160}
                      value={form.college}
                      onChange={(e) => setForm({ ...form, college: e.target.value })}
                      placeholder="Medical College / Hospital"
                      className={inputClass}
                    />
                  </label>

                  <label className="block text-xs font-semibold text-[#111B20] dark:text-[#E8E8DE]">
                    Order in Committee (starts from 1)
                    <input
                      type="number"
                      min={1}
                      max={10000}
                      value={form.orderIndex}
                      onChange={(e) =>
                        setForm({
                          ...form,
                          orderIndex: Math.max(1, Math.min(10000, Number(e.target.value) || 1)),
                        })
                      }
                      className={inputClass}
                    />
                  </label>
                </div>

                <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
                  <div className="space-y-3 lg:col-span-9">
                    <label className="block text-xs font-semibold text-[#111B20] dark:text-[#E8E8DE]">
                      Photo URL (optional — HTTPS or public Google Drive sharing link)
                      <input
                        type="url"
                        value={form.photoUrl}
                        onChange={(e) => setForm({ ...form, photoUrl: e.target.value })}
                        placeholder="https://drive.google.com/file/d/.../view or https://..."
                        className={inputClass}
                      />
                    </label>
                    {photoPreview.error && (
                      <p className="text-xs font-medium text-rose-600 dark:text-rose-400">
                        {photoPreview.error}
                      </p>
                    )}

                    <label className="block text-xs font-semibold text-[#111B20] dark:text-[#E8E8DE]">
                      Short Bio (optional)
                      <textarea
                        rows={2}
                        maxLength={400}
                        value={form.bio}
                        onChange={(e) => setForm({ ...form, bio: e.target.value })}
                        placeholder="Brief 1-2 line introduction..."
                        className={`${inputClass} py-2.5 min-h-[72px] resize-y`}
                      />
                    </label>
                  </div>

                  <div className="lg:col-span-3 flex flex-col items-start lg:items-center justify-center rounded-sm border border-[#111B20]/15 bg-[#EAECE4] p-3 dark:border-[#75838A]/30 dark:bg-[#0C1317]">
                    <p className="mb-2 text-[11px] font-semibold uppercase tracking-wide text-[#5A6870] dark:text-[#93A0A6]">
                      Photo Preview
                    </p>
                    {photoPreview.url && !previewFailed ? (
                      <img
                        src={photoPreview.url}
                        alt="Preview"
                        draggable={false}
                        referrerPolicy="no-referrer"
                        onError={() => setPreviewFailed(true)}
                        className="h-28 w-28 rounded-sm object-cover object-top border border-[#111B20]/15"
                      />
                    ) : (
                      <div className="flex h-28 w-28 items-center justify-center rounded-sm border border-dashed border-[#111B20]/25 bg-white/70 text-[11px] font-medium text-[#5A6870] text-center px-2 dark:border-[#75838A]/40 dark:bg-[#172329] dark:text-[#93A0A6]">
                        {previewFailed ? 'Image could not load' : 'Initials fallback'}
                      </div>
                    )}
                  </div>
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-end gap-3 border-t border-[#111B20]/15 bg-[#F4F5EF] px-6 py-3.5 dark:border-[#75838A]/30 dark:bg-[#0C1317]">
                <button
                  type="button"
                  onClick={() => setForm(null)}
                  disabled={saving}
                  className="inline-flex min-h-[42px] items-center justify-center rounded-sm border border-[#111B20]/20 bg-white px-4 text-sm font-semibold text-[#111B20] hover:border-[#0F766E] disabled:opacity-60 dark:border-[#75838A]/40 dark:bg-[#172329] dark:text-[#E8E8DE]"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="inline-flex min-h-[42px] items-center justify-center rounded-sm bg-[#B9D96B] px-5 text-sm font-bold text-[#111B20] hover:bg-[#66D6CB] disabled:opacity-60 transition-colors"
                >
                  {saving ? 'Saving...' : form.id ? 'Save Changes' : 'Add Member'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Filter tabs */}
      <div className="flex flex-wrap items-center gap-2">
        {(
          [
            { id: 'ALL', label: `All (${members.length})` },
            ...TEAM_COMMITTEE_LEVELS.map((level) => ({
              id: level.group,
              label: `${level.title} (${members.filter((m) => m.group === level.group).length})`,
            })),
          ] as const
        ).map((item) => (
          <button
            key={item.id}
            type="button"
            onClick={() => setGroupFilter(item.id)}
            className={`min-h-[36px] rounded-sm border px-3.5 text-xs font-semibold transition-colors ${
              groupFilter === item.id
                ? 'border-[#0F766E] bg-[#0F766E] text-white dark:border-[#66D6CB] dark:bg-[#66D6CB] dark:text-[#111B20]'
                : 'border-[#111B20]/15 bg-white text-[#3E4D54] hover:border-[#0F766E]/50 dark:border-[#75838A]/30 dark:bg-[#172329] dark:text-[#A6B1B6]'
            }`}
          >
            {item.label}
          </button>
        ))}
      </div>

      {/* Member Grid */}
      {loading && members.length === 0 ? (
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-3">
          {Array.from({ length: 3 }).map((_, idx) => (
            <div
              key={idx}
              className="h-32 rounded-sm border border-[#111B20]/10 bg-white skeleton-shimmer dark:border-[#75838A]/20 dark:bg-[#172329]"
            />
          ))}
        </div>
      ) : filtered.length === 0 ? (
        <EmptyState
          title="No team members added yet"
          description="Add IMA and IMA MSN leadership members with their names, designations, and photos to populate the public Team page."
          actionLabel="Add First Member"
          onAction={() => openAdd('IMA_MSN')}
        />
      ) : (
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-3">
          {filtered.map((member) => (
            <div
              key={member.id}
              className="flex flex-col justify-between gap-4 rounded-sm border border-[#111B20]/15 bg-white p-4 dark:border-[#75838A]/30 dark:bg-[#172329]"
            >
              <div className="flex items-start gap-3.5">
                {member.photoUrl ? (
                  <img
                    src={member.photoUrl}
                    alt={member.name}
                    draggable={false}
                    referrerPolicy="no-referrer"
                    className="h-14 w-14 shrink-0 rounded-sm border border-[#111B20]/15 object-cover object-top"
                  />
                ) : (
                  <div className="flex h-14 w-14 shrink-0 items-center justify-center rounded-sm bg-[#EAECE4] text-[#0F766E] dark:bg-[#0C1317] dark:text-[#66D6CB]">
                    <Users className="h-5 w-5" aria-hidden="true" />
                  </div>
                )}
                <div className="min-w-0 flex-1 space-y-0.5">
                  <div className="flex items-center gap-2">
                    <span className="truncate font-display text-base font-semibold text-[#111B20] dark:text-[#E8E8DE]">
                      {member.name}
                    </span>
                    <span className="shrink-0 font-mono text-[11px] font-semibold text-[#5A6870] dark:text-[#93A0A6]">
                      #{committeePositionById.get(member.id) ?? 1}
                    </span>
                  </div>
                  <p className="text-xs font-semibold text-[#0F766E] dark:text-[#66D6CB]">
                    {member.designation}
                  </p>
                  <p className="text-[11px] text-[#5A6870] dark:text-[#93A0A6]">
                    {getTeamCommitteeMeta(member.group).shortLabel} ·{' '}
                    {getTeamHierarchyTier(member.designation, member.group).label}
                    {member.state ? ` · ${member.state}` : ''}
                  </p>
                </div>
              </div>

              <div className="flex items-center justify-end gap-2 border-t border-[#111B20]/10 pt-3 dark:border-[#75838A]/20">
                <button
                  type="button"
                  onClick={() => openEdit(member)}
                  className="inline-flex min-h-[34px] items-center gap-1.5 rounded-sm border border-[#111B20]/20 px-3 text-xs font-semibold text-[#111B20] hover:border-[#0F766E] dark:border-[#75838A]/40 dark:text-[#E8E8DE]"
                >
                  <Edit3 className="h-3.5 w-3.5" aria-hidden="true" />
                  Edit
                </button>
                <button
                  type="button"
                  onClick={() => void handleDelete(member)}
                  className="inline-flex min-h-[34px] items-center gap-1.5 rounded-sm border border-rose-500/35 px-3 text-xs font-semibold text-rose-700 hover:bg-rose-50 dark:text-rose-300 dark:hover:bg-rose-950/35"
                >
                  <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                  Delete
                </button>
              </div>
            </div>
          ))}
        </div>
      )}
    </section>
  );
}
