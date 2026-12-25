import React, { useMemo, useState } from 'react';
import {
  Ban,
  CheckCircle2,
  Edit3,
  Eye,
  EyeOff,
  Search,
  Shield,
  Trash2,
  UserPlus,
  X,
} from 'lucide-react';
import { formatMaskedMobile } from '../../../shared/mobilePii';
import type {
  AdminUserDirectoryEntry,
  UserDirectoryCounts,
  UserRole,
} from '../../../shared/types';
import { useAuth } from '../../context/AuthContext';
import { ApiError } from '../../lib/api';
import { mapFirebaseAuthError, sendFirebasePasswordReset } from '../../lib/firebaseAuth';
import {
  banOrUnbanAdminUser,
  createAdminUser,
  deleteAdminUser,
  updateAdminUser,
} from '../../services/adminService';
import {
  lookupByExactMobile,
  revealMobile,
  type ExactMobileLookupMatch,
} from '../../services/piiService';

interface UserManagementSectionProps {
  users: AdminUserDirectoryEntry[];
  counts: UserDirectoryCounts | null;
  hasMore: boolean;
  loadingList?: boolean;
  loadingMore?: boolean;
  roleFilter: 'ALL' | UserRole;
  statusFilter: 'ALL' | 'ACTIVE' | 'BANNED';
  onFilterChange: (role: 'ALL' | UserRole, status: 'ALL' | 'ACTIVE' | 'BANNED') => void;
  onLoadMore: () => Promise<void>;
  currentUserId: string;
  onChanged: () => Promise<void>;
  onFeedback: (type: 'success' | 'error', text: string) => void;
}

interface UserFormState {
  fullName: string;
  email: string;
  password: string;
  role: UserRole;
  organization: string;
  designation: string;
  isActive: boolean;
  mobileNumber: string;
  college: string;
  batchYear: string;
  state: string;
  studentId: string;
}

const EMPTY_FORM: UserFormState = {
  fullName: '',
  email: '',
  password: '',
  role: 'PARTICIPANT',
  organization: '',
  designation: '',
  isActive: true,
  mobileNumber: '',
  college: '',
  batchYear: '2024',
  state: '',
  studentId: '',
};

export function UserManagementSection({
  users,
  counts: serverCounts,
  hasMore,
  loadingList = false,
  loadingMore = false,
  roleFilter,
  statusFilter,
  onFilterChange,
  onLoadMore,
  currentUserId,
  onChanged,
  onFeedback,
}: UserManagementSectionProps) {
  const { user: currentUser } = useAuth();
  const [search, setSearch] = useState('');

  const [modalMode, setModalMode] = useState<'create' | 'edit' | 'view' | null>(null);
  const [selectedUser, setSelectedUser] = useState<AdminUserDirectoryEntry | null>(null);
  const [form, setForm] = useState<UserFormState>(EMPTY_FORM);
  const [saving, setSaving] = useState(false);
  const [sendingReset, setSendingReset] = useState(false);
  const [modalError, setModalError] = useState<string | null>(null);

  const [banTarget, setBanTarget] = useState<AdminUserDirectoryEntry | null>(null);
  const [banReason, setBanReason] = useState('');
  const [banBusy, setBanBusy] = useState(false);

  const [deleteTarget, setDeleteTarget] = useState<AdminUserDirectoryEntry | null>(null);
  const [deleteBusy, setDeleteBusy] = useState(false);

  const [exactMobileQuery, setExactMobileQuery] = useState('');
  const [lookupBusy, setLookupBusy] = useState(false);
  const [lookupMatches, setLookupMatches] = useState<ExactMobileLookupMatch[] | null>(null);
  const [lookupError, setLookupError] = useState<string | null>(null);

  const [revealedMobile, setRevealedMobile] = useState<string | null>(null);
  const [revealingMobile, setRevealingMobile] = useState(false);

  const counts = useMemo(() => {
    if (serverCounts) return serverCounts;
    return {
      total: users.length,
      admins: users.filter((u) => u.role === 'ADMIN').length,
      quizMasters: users.filter((u) => u.role === 'QUIZ_MASTER').length,
      participants: users.filter((u) => u.role === 'PARTICIPANT').length,
      banned: users.filter((u) => u.isBanned).length,
    };
  }, [serverCounts, users]);

  const filteredUsers = useMemo(() => {
    const q = search.trim().toLowerCase();
    return users.filter((u) => {
      if (roleFilter !== 'ALL' && u.role !== roleFilter) return false;
      if (statusFilter === 'BANNED' && !u.isBanned) return false;
      if (statusFilter === 'ACTIVE' && (u.isBanned || !u.isActive)) return false;
      if (!q) return true;
      return (
        u.fullName.toLowerCase().includes(q) ||
        u.email.toLowerCase().includes(q) ||
        u.id.toLowerCase().includes(q) ||
        (u.participantId ?? '').toLowerCase().includes(q) ||
        (u.organization ?? '').toLowerCase().includes(q) ||
        (u.participantProfile?.college ?? '').toLowerCase().includes(q) ||
        (u.participantProfile?.state ?? '').toLowerCase().includes(q)
      );
    });
  }, [users, search, roleFilter, statusFilter]);

  const handleExactMobileLookup = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned = exactMobileQuery.trim();
    if (!cleaned) return;
    setLookupBusy(true);
    setLookupError(null);
    setLookupMatches(null);
    try {
      const res = await lookupByExactMobile(cleaned);
      setLookupMatches(res.matches);
    } catch (err) {
      setLookupError(
        err instanceof ApiError || err instanceof Error ? err.message : 'Mobile lookup failed.'
      );
    } finally {
      setLookupBusy(false);
    }
  };

  const handleRevealSelectedMobile = async () => {
    if (!selectedUser) return;
    if (revealedMobile) {
      setRevealedMobile(null);
      return;
    }
    setRevealingMobile(true);
    setModalError(null);
    try {
      const res = await revealMobile({
        targetType: 'participant',
        targetId: selectedUser.id,
        reason: 'admin_user_inspect',
      });
      setRevealedMobile(res.mobileNumber);
    } catch (err) {
      setModalError(
        err instanceof ApiError || err instanceof Error ? err.message : 'Unable to reveal mobile number.'
      );
    } finally {
      setRevealingMobile(false);
    }
  };

  const openCreateModal = () => {
    setSelectedUser(null);
    setRevealedMobile(null);
    setForm(EMPTY_FORM);
    setModalError(null);
    setModalMode('create');
  };

  const openInspectOrEdit = (entry: AdminUserDirectoryEntry, mode: 'view' | 'edit') => {
    setSelectedUser(entry);
    setRevealedMobile(null);
    setForm({
      fullName: entry.fullName,
      email: entry.email,
      password: '',
      role: entry.role,
      organization: entry.organization ?? '',
      designation: entry.designation ?? '',
      isActive: entry.isActive,
      mobileNumber: '',
      college: entry.participantProfile?.college ?? entry.organization ?? '',
      batchYear: entry.participantProfile?.batchYear ?? '2024',
      state: entry.participantProfile?.state ?? '',
      studentId: entry.participantProfile?.studentId ?? '',
    });
    setModalError(null);
    setModalMode(mode);
  };

  const handleSaveUser = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!currentUser) return;
    setSaving(true);
    setModalError(null);
    try {
      if (modalMode === 'create') {
        await createAdminUser(
          {
            fullName: form.fullName,
            email: form.email,
            password: form.password,
            role: form.role,
            organization: form.organization,
            designation: form.designation,
            mobileNumber: form.mobileNumber,
            college: form.college,
            batchYear: form.batchYear,
            state: form.state,
            studentId: form.studentId,
          },
          currentUser
        );
        onFeedback('success', `Created ${form.role.replace('_', ' ')} account for ${form.fullName}.`);
      } else if (modalMode === 'edit' && selectedUser) {
        await updateAdminUser(
          selectedUser.id,
          {
            fullName: form.fullName,
            email: form.email,
            role: form.role,
            organization: form.organization,
            designation: form.designation,
            isActive: form.isActive,
            mobileNumber: form.mobileNumber,
            college: form.college,
            batchYear: form.batchYear,
            state: form.state,
            studentId: form.studentId,
          },
          currentUser
        );
        onFeedback('success', `Updated account details for ${form.fullName}.`);
      }
      setModalMode(null);
      setSelectedUser(null);
      await onChanged();
    } catch (err) {
      setModalError(
        err instanceof ApiError || err instanceof Error ? err.message : 'Unable to save user changes.'
      );
    } finally {
      setSaving(false);
    }
  };

  const handleSendPasswordReset = async (email: string) => {
    setSendingReset(true);
    setModalError(null);
    try {
      await sendFirebasePasswordReset(email);
      onFeedback('success', `Password reset link sent to ${email}.`);
    } catch (err) {
      setModalError(mapFirebaseAuthError(err).message);
    } finally {
      setSendingReset(false);
    }
  };

  const handleToggleBan = async (
    target: AdminUserDirectoryEntry,
    shouldBan: boolean,
    reason?: string
  ) => {
    if (!currentUser) return;
    setBanBusy(true);
    try {
      const res = await banOrUnbanAdminUser(target.id, shouldBan, reason, currentUser);
      const authNote =
        res.authSyncStatus === 'preserved_disabled'
          ? ' Firebase Auth remained disabled because it was disabled independently.'
          : res.authSyncStatus === 'not_found'
            ? ' No linked Firebase Auth record was found.'
            : res.authSyncStatus === 'disabled'
              ? ' Firebase Auth sign-in disabled.'
              : res.authSyncStatus === 'enabled'
                ? ' Firebase Auth sign-in re-enabled.'
                : '';
      onFeedback(
        'success',
        shouldBan
          ? `Banned ${target.fullName} (${target.email}) from accessing the portal.${authNote}`
          : `Unbanned ${target.fullName} (${target.email}). Portal access restored.${authNote}`
      );
      setBanTarget(null);
      setBanReason('');
      await onChanged();
    } catch (err) {
      onFeedback(
        'error',
        err instanceof ApiError || err instanceof Error ? err.message : 'Failed to update ban status.'
      );
    } finally {
      setBanBusy(false);
    }
  };

  const handleDeleteUser = async () => {
    if (!deleteTarget || !currentUser) return;
    setDeleteBusy(true);
    try {
      const res = await deleteAdminUser(deleteTarget.id, currentUser);
      const authNote = res.authAlreadyMissing
        ? ' (Auth credentials were already absent).'
        : ' and removed Firebase Auth credentials.';
      onFeedback(
        'success',
        `Permanently deleted account ${deleteTarget.fullName} (${deleteTarget.email})${authNote}`
      );
      setDeleteTarget(null);
      await onChanged();
    } catch (err) {
      onFeedback(
        'error',
        err instanceof ApiError || err instanceof Error ? err.message : 'Failed to delete user account.'
      );
    } finally {
      setDeleteBusy(false);
    }
  };

  const isProtected = (entry: AdminUserDirectoryEntry) =>
    Boolean(entry.isSuperAdmin || entry.id === currentUserId);

  const labelClass =
    'block text-xs font-semibold text-[#3E4D54] dark:text-[#A6B1B6]';
  const inputClass =
    'mt-1 w-full min-h-[40px] rounded-sm border border-[#111B20]/20 bg-[#F4F5EF] px-3 text-sm text-[#111B20] placeholder:text-[#5A6870] focus:border-[#0F766E] focus:outline-none disabled:opacity-50 dark:border-[#75838A]/35 dark:bg-[#111B20] dark:text-[#E8E8DE] dark:placeholder:text-[#93A0A6] dark:focus:border-[#66D6CB]';

  return (
    <section className="space-y-5">
      {/* Directory Metrics Strip */}
      <div className="grid grid-cols-2 gap-px rounded-sm border border-[#111B20]/15 bg-[#111B20]/12 sm:grid-cols-5 dark:border-[#75838A]/30 dark:bg-[#75838A]/25">
        {[
          { label: 'Total accounts', value: counts.total, text: 'text-[#111B20] dark:text-[#E8E8DE]' },
          { label: 'Administrators', value: counts.admins, text: 'text-[#3F6212] dark:text-[#B9D96B]' },
          { label: 'Quiz masters', value: counts.quizMasters, text: 'text-[#0F766E] dark:text-[#66D6CB]' },
          { label: 'Participants', value: counts.participants, text: 'text-[#111B20] dark:text-[#E8E8DE]' },
          { label: 'Banned accounts', value: counts.banned, text: 'text-rose-600 dark:text-rose-400' },
        ].map((item) => (
          <div key={item.label} className="bg-white p-4 dark:bg-[#172329]">
            <p className="text-xs font-medium text-[#5A6870] dark:text-[#93A0A6]">
              {item.label}
            </p>
            <p className={`mt-1.5 type-stat text-2xl sm:text-[1.75rem] ${item.text}`}>
              {item.value}
            </p>
          </div>
        ))}
      </div>

      {/* Controls Bar */}
      <div className="flex flex-col gap-3 rounded-sm border border-[#111B20]/15 bg-white p-4 sm:flex-row sm:items-center sm:justify-between dark:border-[#75838A]/30 dark:bg-[#172329]">
        <div className="flex flex-1 flex-col gap-2.5 sm:flex-row sm:items-center">
          <div className="relative flex-1 max-w-md">
            <Search
              className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[#5A6870] dark:text-[#93A0A6]"
              aria-hidden="true"
            />
            <input
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search by name, email, ID, college, state..."
              className="w-full min-h-[40px] rounded-sm border border-[#111B20]/20 bg-[#F4F5EF] pl-9 pr-3 text-sm text-[#111B20] placeholder:text-[#5A6870] focus:border-[#0F766E] focus:outline-none dark:border-[#75838A]/35 dark:bg-[#111B20] dark:text-[#E8E8DE] dark:placeholder:text-[#93A0A6] dark:focus:border-[#66D6CB]"
            />
          </div>

          <select
            aria-label="Filter by role"
            value={roleFilter}
            onChange={(e) => onFilterChange(e.target.value as 'ALL' | UserRole, statusFilter)}
            className="min-h-[40px] rounded-sm border border-[#111B20]/20 bg-[#F4F5EF] px-3 text-sm font-medium text-[#111B20] focus:border-[#0F766E] focus:outline-none dark:border-[#75838A]/35 dark:bg-[#111B20] dark:text-[#E8E8DE] dark:focus:border-[#66D6CB]"
          >
            <option value="ALL">All Roles</option>
            <option value="ADMIN">Administrators</option>
            <option value="QUIZ_MASTER">Quiz Masters</option>
            <option value="PARTICIPANT">Participants</option>
          </select>

          <select
            aria-label="Filter by status"
            value={statusFilter}
            onChange={(e) =>
              onFilterChange(roleFilter, e.target.value as 'ALL' | 'ACTIVE' | 'BANNED')
            }
            className="min-h-[40px] rounded-sm border border-[#111B20]/20 bg-[#F4F5EF] px-3 text-sm font-medium text-[#111B20] focus:border-[#0F766E] focus:outline-none dark:border-[#75838A]/35 dark:bg-[#111B20] dark:text-[#E8E8DE] dark:focus:border-[#66D6CB]"
          >
            <option value="ALL">All Statuses</option>
            <option value="ACTIVE">Active Only</option>
            <option value="BANNED">Banned Only</option>
          </select>
        </div>

        <button
          type="button"
          onClick={openCreateModal}
          className="inline-flex min-h-[40px] shrink-0 items-center justify-center gap-2 rounded-sm bg-[#B9D96B] px-4 text-sm font-semibold text-[#111B20] hover:bg-[#66D6CB] transition-colors"
        >
          <UserPlus className="h-4 w-4" aria-hidden="true" />
          Add user account
        </button>
      </div>

      {/* Exact Encrypted Mobile Lookup Bar (Server-side HMAC-SHA256) */}
      <form
        onSubmit={(e) => void handleExactMobileLookup(e)}
        className="flex flex-col gap-2.5 rounded-sm border border-[#0F766E]/25 bg-[#F4F5EF] p-3.5 sm:flex-row sm:items-center dark:border-[#66D6CB]/30 dark:bg-[#111B20]"
      >
        <div className="flex-1">
          <label htmlFor="exact-mobile-lookup" className="block text-xs font-semibold text-[#0F766E] dark:text-[#66D6CB]">
            Exact Mobile Number Lookup (encrypted HMAC index — audit logged)
          </label>
          <input
            id="exact-mobile-lookup"
            type="tel"
            value={exactMobileQuery}
            onChange={(e) => setExactMobileQuery(e.target.value)}
            placeholder="Enter full 10-digit or E.164 mobile number"
            className="mt-1 w-full min-h-[38px] rounded-sm border border-[#111B20]/20 bg-white px-3 text-sm text-[#111B20] placeholder:text-[#5A6870] focus:border-[#0F766E] focus:outline-none dark:border-[#75838A]/35 dark:bg-[#172329] dark:text-[#E8E8DE] dark:placeholder:text-[#93A0A6] dark:focus:border-[#66D6CB]"
          />
        </div>
        <div className="flex items-end gap-2 sm:pt-4">
          <button
            type="submit"
            disabled={lookupBusy || !exactMobileQuery.trim()}
            className="min-h-[38px] rounded-sm bg-[#0F766E] px-4 text-xs font-semibold text-white hover:opacity-90 disabled:opacity-50 dark:bg-[#66D6CB] dark:text-[#111B20]"
          >
            {lookupBusy ? 'Searching...' : 'Lookup exact match'}
          </button>
          {lookupMatches !== null && (
            <button
              type="button"
              onClick={() => {
                setLookupMatches(null);
                setLookupError(null);
                setExactMobileQuery('');
              }}
              className="min-h-[38px] rounded-sm border border-[#111B20]/20 px-3 text-xs font-semibold text-[#3E4D54] dark:border-[#75838A]/40 dark:text-[#A6B1B6]"
            >
              Clear
            </button>
          )}
        </div>
      </form>
      {lookupError && (
        <p role="alert" className="text-xs font-medium text-rose-700 dark:text-rose-300">
          {lookupError}
        </p>
      )}
      {lookupMatches !== null && (
        <div className="rounded-sm border border-[#0F766E]/30 bg-white p-3.5 text-xs dark:border-[#66D6CB]/35 dark:bg-[#172329]">
          <p className="font-semibold text-[#111B20] dark:text-[#E8E8DE]">
            Exact mobile lookup results: {lookupMatches.length} match{lookupMatches.length === 1 ? '' : 'es'}
          </p>
          {lookupMatches.length > 0 && (
            <ul className="mt-2 divide-y divide-[#111B20]/10 dark:divide-[#75838A]/20">
              {lookupMatches.map((m) => (
                <li key={m.userId} className="flex flex-wrap items-center justify-between gap-2 py-2">
                  <div>
                    <span className="font-semibold text-[#111B20] dark:text-[#E8E8DE]">{m.fullName}</span>{' '}
                    <span className="text-[#5A6870] dark:text-[#93A0A6]">({m.email})</span>
                    <p className="font-mono text-[11px] text-[#5A6870] dark:text-[#93A0A6]">
                      {m.participantId} · {m.college} · {m.state} · {m.maskedMobile}
                    </p>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}

      {/* Directory Table */}
      <div className="overflow-hidden rounded-sm border border-[#111B20]/15 bg-white dark:border-[#75838A]/30 dark:bg-[#172329]">
        <div className="overflow-x-auto">
          <table className="min-w-full divide-y divide-[#111B20]/12 dark:divide-[#75838A]/25 text-left text-xs">
            <thead className="bg-[#EAECE4] text-xs font-semibold text-[#5A6870] dark:bg-[#0C1317] dark:text-[#93A0A6]">
              <tr>
                <th className="px-4 py-3">User &amp; ID</th>
                <th className="px-4 py-3">Role</th>
                <th className="px-4 py-3">Institution / details</th>
                <th className="px-4 py-3">Activity</th>
                <th className="px-4 py-3">Portal access</th>
                <th className="px-4 py-3 text-right">Controls</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#111B20]/10 dark:divide-[#75838A]/20">
              {filteredUsers.map((entry) => {
                const locked = isProtected(entry);
                return (
                  <tr
                    key={entry.id}
                    className={
                      entry.isBanned
                        ? 'bg-rose-50 dark:bg-rose-950/20'
                        : 'hover:bg-[#F4F5EF] dark:hover:bg-[#111B20]/60'
                    }
                  >
                    <td className="px-4 py-3.5 align-top">
                      <div className="flex items-center gap-2">
                        <span className="font-semibold text-[#111B20] dark:text-[#E8E8DE]">
                          {entry.fullName}
                        </span>
                        {entry.isSuperAdmin && (
                          <span className="inline-flex items-center gap-1 rounded-sm border border-[#3F6212]/40 bg-[#B9D96B]/25 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-[#3F6212] dark:border-[#B9D96B]/40 dark:bg-[#B9D96B]/15 dark:text-[#B9D96B]">
                            <Shield className="h-2.5 w-2.5" aria-hidden="true" />
                            Super Admin
                          </span>
                        )}
                      </div>
                      <p className="mt-0.5 text-[#3E4D54] dark:text-[#A6B1B6]">{entry.email}</p>
                      <p className="mt-0.5 font-mono text-[11px] text-[#5A6870] dark:text-[#93A0A6]">
                        ID: {entry.id}
                        {entry.participantId ? ` · ${entry.participantId}` : ''}
                      </p>
                    </td>

                    <td className="px-4 py-3.5 align-top whitespace-nowrap">
                      <span
                        className={`inline-block rounded-sm border px-2 py-0.5 text-[11px] font-semibold ${
                          entry.role === 'ADMIN'
                            ? 'border-[#3F6212]/35 bg-[#B9D96B]/25 text-[#3F6212] dark:border-[#B9D96B]/40 dark:bg-[#B9D96B]/12 dark:text-[#B9D96B]'
                            : entry.role === 'QUIZ_MASTER'
                              ? 'border-[#0F766E]/35 bg-[#0F766E]/10 text-[#0F766E] dark:border-[#66D6CB]/40 dark:bg-[#66D6CB]/12 dark:text-[#66D6CB]'
                              : 'border-[#111B20]/20 bg-[#F4F5EF] text-[#111B20] dark:border-[#75838A]/35 dark:bg-[#111B20] dark:text-[#E8E8DE]'
                        }`}
                      >
                        {entry.role.replace('_', ' ')}
                      </span>
                    </td>

                    <td className="px-4 py-3.5 align-top text-[#3E4D54] dark:text-[#A6B1B6] max-w-xs">
                      {entry.participantProfile ? (
                        <div className="space-y-0.5">
                          <p className="font-medium text-[#111B20] dark:text-[#E8E8DE]">
                            {entry.participantProfile.college}
                          </p>
                          <p className="text-[11px] text-[#5A6870] dark:text-[#93A0A6]">
                            Batch {entry.participantProfile.batchYear} ·{' '}
                            {entry.participantProfile.state}
                          </p>
                          <p className="font-mono text-[11px] text-[#5A6870] dark:text-[#93A0A6]">
                            Mobile: {formatMaskedMobile(entry.participantProfile)}
                            {entry.participantProfile.studentId
                              ? ` · MSN ID: ${entry.participantProfile.studentId}`
                              : ''}
                          </p>
                        </div>
                      ) : (
                        <div className="space-y-0.5">
                          <p className="font-medium text-[#111B20] dark:text-[#E8E8DE]">
                            {entry.organization || 'IMA MSN National Council 2026'}
                          </p>
                          {entry.designation && (
                            <p className="text-[11px] text-[#5A6870] dark:text-[#93A0A6]">
                              {entry.designation}
                            </p>
                          )}
                        </div>
                      )}
                    </td>

                    <td className="px-4 py-3.5 align-top whitespace-nowrap font-mono text-[#3E4D54] dark:text-[#A6B1B6] tabular-nums">
                      <p>{entry.registrationCount} registrations</p>
                      <p className="text-[11px] text-[#5A6870] dark:text-[#93A0A6]">
                        {entry.sessionCount} sessions
                      </p>
                    </td>

                    <td className="px-4 py-3.5 align-top">
                      {entry.isBanned ? (
                        <div className="space-y-1">
                          <span className="inline-flex items-center gap-1 rounded-sm border border-rose-500/40 bg-rose-100 px-2 py-0.5 font-mono text-[11px] font-semibold text-rose-800 dark:bg-rose-950/35 dark:text-rose-300">
                            BANNED
                          </span>
                          {entry.banReason && (
                            <p className="text-[11px] text-rose-700 dark:text-rose-300 max-w-[180px] leading-snug">
                              {entry.banReason}
                            </p>
                          )}
                        </div>
                      ) : !entry.isActive ? (
                        <span className="inline-flex items-center rounded-sm border border-amber-500/40 bg-amber-50 px-2 py-0.5 font-mono text-[11px] font-semibold text-amber-800 dark:border-amber-400/40 dark:bg-amber-950/30 dark:text-amber-300">
                          INACTIVE
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1 text-[#3F6212] dark:text-[#B9D96B] font-semibold">
                          <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                          Active
                        </span>
                      )}
                    </td>

                    <td className="px-4 py-3.5 align-top">
                      <div className="flex items-center justify-end gap-1.5">
                        <button
                          type="button"
                          onClick={() => openInspectOrEdit(entry, 'view')}
                          title="View full user details"
                          className="inline-flex min-h-[34px] items-center gap-1 rounded-sm border border-[#111B20]/20 bg-[#F4F5EF] px-2.5 text-[11px] font-semibold text-[#111B20] hover:border-[#0F766E] transition-colors dark:border-[#75838A]/35 dark:bg-[#111B20] dark:text-[#E8E8DE] dark:hover:border-[#66D6CB]"
                        >
                          <Eye className="h-3.5 w-3.5" aria-hidden="true" />
                          View
                        </button>
                        <button
                          type="button"
                          onClick={() => openInspectOrEdit(entry, 'edit')}
                          title="Edit user account"
                          className="inline-flex min-h-[34px] items-center gap-1 rounded-sm border border-[#111B20]/20 bg-[#F4F5EF] px-2.5 text-[11px] font-semibold text-[#111B20] hover:border-[#0F766E] transition-colors dark:border-[#75838A]/35 dark:bg-[#111B20] dark:text-[#E8E8DE] dark:hover:border-[#66D6CB]"
                        >
                          <Edit3 className="h-3.5 w-3.5" aria-hidden="true" />
                          Edit
                        </button>
                        {!locked &&
                          (entry.isBanned ? (
                            <button
                              type="button"
                              onClick={() => void handleToggleBan(entry, false)}
                              disabled={banBusy}
                              className="inline-flex min-h-[34px] items-center gap-1 rounded-sm border border-[#3F6212]/40 bg-[#F4F5EF] px-2.5 text-[11px] font-semibold text-[#3F6212] hover:bg-[#B9D96B]/20 dark:border-[#B9D96B]/40 dark:bg-[#111B20] dark:text-[#B9D96B] dark:hover:bg-[#B9D96B]/10"
                            >
                              <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                              Unban
                            </button>
                          ) : (
                            <button
                              type="button"
                              onClick={() => {
                                setBanTarget(entry);
                                setBanReason('');
                              }}
                              className="inline-flex min-h-[34px] items-center gap-1 rounded-sm border border-amber-500/40 bg-amber-50 px-2.5 text-[11px] font-semibold text-amber-800 hover:bg-amber-100 dark:border-amber-400/40 dark:bg-[#111B20] dark:text-amber-300 dark:hover:bg-amber-950/30"
                            >
                              <Ban className="h-3.5 w-3.5" aria-hidden="true" />
                              Ban
                            </button>
                          ))}
                        {!locked && (
                          <button
                            type="button"
                            onClick={() => setDeleteTarget(entry)}
                            className="inline-flex min-h-[34px] items-center gap-1 rounded-sm border border-rose-500/35 bg-rose-50 px-2.5 text-[11px] font-semibold text-rose-700 hover:bg-rose-100 dark:bg-[#111B20] dark:text-rose-400 dark:hover:bg-rose-950/35"
                          >
                            <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                            Delete
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                );
              })}

              {filteredUsers.length === 0 && (
                <tr>
                  <td colSpan={6} className="px-4 py-10 text-center text-[#5A6870] dark:text-[#93A0A6]">
                    {loadingList
                      ? 'Loading user accounts...'
                      : 'No user accounts match your current search or filter criteria.'}
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>

        {(hasMore || loadingMore) && (
          <div className="flex flex-col gap-2 border-t border-[#111B20]/12 bg-[#EAECE4] px-4 py-3 sm:flex-row sm:items-center sm:justify-between dark:border-[#75838A]/25 dark:bg-[#0C1317]">
            <p className="text-xs text-[#5A6870] dark:text-[#93A0A6]">
              Showing {users.length} loaded account{users.length === 1 ? '' : 's'}
              {search.trim() ? ' — load more to extend local search' : ''}.
            </p>
            <button
              type="button"
              disabled={loadingMore}
              onClick={() => void onLoadMore()}
              className="min-h-[36px] rounded-sm border border-[#111B20]/20 bg-white px-4 text-xs font-semibold text-[#111B20] hover:border-[#0F766E] disabled:opacity-60 transition-colors dark:border-[#75838A]/40 dark:bg-[#172329] dark:text-[#E8E8DE] dark:hover:border-[#66D6CB]"
            >
              {loadingMore ? 'Loading more...' : 'Load more accounts'}
            </button>
          </div>
        )}
      </div>

      {/* VIEW / CREATE / EDIT USER MODAL */}
      {modalMode && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-[#111B20]/60 dark:bg-[#0C1317]/80 p-4 overflow-y-auto backdrop-blur-sm"
          role="dialog"
          aria-modal="true"
        >
          <div className="w-full max-w-xl rounded-sm border border-[#111B20]/20 bg-white shadow-2xl my-8 dark:border-[#75838A]/40 dark:bg-[#172329]">
            <div className="flex items-center justify-between border-b border-[#111B20]/15 bg-[#EAECE4] px-5 py-4 dark:border-[#75838A]/30 dark:bg-[#0C1317]">
              <div>
                <h2 className="type-card-title text-[#111B20] dark:text-[#E8E8DE]">
                  {modalMode === 'create'
                    ? 'Add new user account'
                    : modalMode === 'edit'
                      ? `Edit user · ${selectedUser?.fullName}`
                      : `User record · ${selectedUser?.fullName}`}
                </h2>
                {selectedUser && (
                  <p className="mt-0.5 font-mono text-[11px] text-[#5A6870] dark:text-[#93A0A6]">
                    Account ID: {selectedUser.id}
                    {selectedUser.participantId ? ` · Participant ID: ${selectedUser.participantId}` : ''}
                  </p>
                )}
              </div>
              <button
                type="button"
                onClick={() => setModalMode(null)}
                aria-label="Close modal"
                className="inline-flex h-9 w-9 items-center justify-center rounded-sm text-[#5A6870] hover:bg-white hover:text-[#111B20] dark:text-[#93A0A6] dark:hover:bg-[#172329] dark:hover:text-[#E8E8DE]"
              >
                <X className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>

            {modalMode === 'view' && selectedUser ? (
              <div className="p-5 space-y-4 text-xs">
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <div className="rounded-sm border border-[#111B20]/12 bg-[#F4F5EF] p-3 dark:border-[#75838A]/25 dark:bg-[#111B20]">
                    <p className="text-[11px] font-semibold text-[#5A6870] dark:text-[#93A0A6]">Full name</p>
                    <p className="mt-0.5 font-semibold text-[#111B20] dark:text-[#E8E8DE]">{selectedUser.fullName}</p>
                  </div>
                  <div className="rounded-sm border border-[#111B20]/12 bg-[#F4F5EF] p-3 dark:border-[#75838A]/25 dark:bg-[#111B20]">
                    <p className="text-[11px] font-semibold text-[#5A6870] dark:text-[#93A0A6]">Email address</p>
                    <p className="mt-0.5 font-semibold text-[#111B20] dark:text-[#E8E8DE]">{selectedUser.email}</p>
                  </div>
                  <div className="rounded-sm border border-[#111B20]/12 bg-[#F4F5EF] p-3 dark:border-[#75838A]/25 dark:bg-[#111B20]">
                    <p className="text-[11px] font-semibold text-[#5A6870] dark:text-[#93A0A6]">Role</p>
                    <p className="mt-0.5 font-semibold text-[#0F766E] dark:text-[#66D6CB]">
                      {selectedUser.role.replace('_', ' ')}
                      {selectedUser.isSuperAdmin ? ' (Super Admin)' : ''}
                    </p>
                  </div>
                  <div className="rounded-sm border border-[#111B20]/12 bg-[#F4F5EF] p-3 dark:border-[#75838A]/25 dark:bg-[#111B20]">
                    <p className="text-[11px] font-semibold text-[#5A6870] dark:text-[#93A0A6]">Portal access status</p>
                    <p className="mt-0.5 font-semibold text-[#111B20] dark:text-[#E8E8DE]">
                      {selectedUser.isBanned
                        ? `Banned${selectedUser.banReason ? ` — ${selectedUser.banReason}` : ''}`
                        : selectedUser.isActive
                          ? 'Active'
                          : 'Inactive'}
                    </p>
                  </div>
                  <div className="rounded-sm border border-[#111B20]/12 bg-[#F4F5EF] p-3 dark:border-[#75838A]/25 dark:bg-[#111B20]">
                    <p className="text-[11px] font-semibold text-[#5A6870] dark:text-[#93A0A6]">Organization / institution</p>
                    <p className="mt-0.5 font-semibold text-[#111B20] dark:text-[#E8E8DE]">
                      {selectedUser.organization || '—'}
                    </p>
                  </div>
                  <div className="rounded-sm border border-[#111B20]/12 bg-[#F4F5EF] p-3 dark:border-[#75838A]/25 dark:bg-[#111B20]">
                    <p className="text-[11px] font-semibold text-[#5A6870] dark:text-[#93A0A6]">Designation</p>
                    <p className="mt-0.5 font-semibold text-[#111B20] dark:text-[#E8E8DE]">
                      {selectedUser.designation || '—'}
                    </p>
                  </div>
                </div>

                {selectedUser.participantProfile && (
                  <div className="rounded-sm border border-[#0F766E]/30 bg-[#F4F5EF] p-4 space-y-2 dark:border-[#66D6CB]/35 dark:bg-[#111B20]">
                    <p className="type-eyebrow text-[#0F766E] dark:text-[#66D6CB]">
                      Participant profile details
                    </p>
                    <div className="grid grid-cols-2 gap-2 text-[#3E4D54] dark:text-[#A6B1B6]">
                      <p>
                        <span className="text-[#5A6870] dark:text-[#93A0A6]">Participant ID:</span>{' '}
                        <span className="font-mono font-semibold text-[#111B20] dark:text-[#E8E8DE]">
                          {selectedUser.participantProfile.participantId}
                        </span>
                      </p>
                      <p className="flex flex-wrap items-center gap-2">
                        <span className="text-[#5A6870] dark:text-[#93A0A6]">Mobile:</span>
                        <span className="font-mono text-[#111B20] dark:text-[#E8E8DE]">
                          {revealedMobile ?? formatMaskedMobile(selectedUser.participantProfile)}
                        </span>
                        <button
                          type="button"
                          disabled={revealingMobile}
                          onClick={() => void handleRevealSelectedMobile()}
                          className="inline-flex items-center gap-1 rounded-sm border border-[#0F766E]/40 px-2 py-0.5 text-[11px] font-semibold text-[#0F766E] hover:bg-[#0F766E]/10 dark:border-[#66D6CB]/45 dark:text-[#66D6CB]"
                        >
                          {revealedMobile ? (
                            <>
                              <EyeOff className="h-3 w-3" aria-hidden="true" />
                              <span>Hide</span>
                            </>
                          ) : (
                            <>
                              <Eye className="h-3 w-3" aria-hidden="true" />
                              <span>{revealingMobile ? 'Revealing...' : 'Reveal'}</span>
                            </>
                          )}
                        </button>
                      </p>
                      <p className="col-span-2">
                        <span className="text-[#5A6870] dark:text-[#93A0A6]">Medical college:</span>{' '}
                        <span className="text-[#111B20] dark:text-[#E8E8DE]">
                          {selectedUser.participantProfile.college}
                        </span>
                      </p>
                      <p>
                        <span className="text-[#5A6870] dark:text-[#93A0A6]">Batch year:</span>{' '}
                        <span className="text-[#111B20] dark:text-[#E8E8DE]">
                          {selectedUser.participantProfile.batchYear}
                        </span>
                      </p>
                      <p>
                        <span className="text-[#5A6870] dark:text-[#93A0A6]">State / UT:</span>{' '}
                        <span className="text-[#111B20] dark:text-[#E8E8DE]">
                          {selectedUser.participantProfile.state}
                        </span>
                      </p>
                      <p>
                        <span className="text-[#5A6870] dark:text-[#93A0A6]">MSN ID:</span>{' '}
                        <span className="font-mono text-[#111B20] dark:text-[#E8E8DE]">
                          {selectedUser.participantProfile.studentId || '—'}
                        </span>
                      </p>
                      <p>
                        <span className="text-[#5A6870] dark:text-[#93A0A6]">Activity:</span>{' '}
                        <span className="text-[#111B20] dark:text-[#E8E8DE]">
                          {selectedUser.registrationCount} registrations · {selectedUser.sessionCount}{' '}
                          sessions
                        </span>
                      </p>
                    </div>
                  </div>
                )}

                <div className="flex justify-end gap-2 pt-2 border-t border-[#111B20]/12 dark:border-[#75838A]/25">
                  <button
                    type="button"
                    onClick={() => openInspectOrEdit(selectedUser, 'edit')}
                    className="min-h-[40px] rounded-sm bg-[#B9D96B] px-4 text-sm font-semibold text-[#111B20] hover:bg-[#66D6CB] transition-colors"
                  >
                    Edit details
                  </button>
                  <button
                    type="button"
                    onClick={() => setModalMode(null)}
                    className="min-h-[40px] rounded-sm border border-[#111B20]/20 bg-[#F4F5EF] px-4 text-sm font-semibold text-[#111B20] hover:border-[#0F766E] dark:border-[#75838A]/40 dark:bg-[#111B20] dark:text-[#E8E8DE] dark:hover:border-[#66D6CB]"
                  >
                    Close
                  </button>
                </div>
              </div>
            ) : (
              <form onSubmit={handleSaveUser} className="p-5 space-y-4">
                {modalError && (
                  <div
                    role="alert"
                    className="rounded-sm border border-rose-500/40 bg-rose-50 px-3.5 py-2.5 text-xs font-medium text-rose-800 dark:bg-rose-950/35 dark:text-rose-200"
                  >
                    {modalError}
                  </div>
                )}

                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <div>
                    <label htmlFor="adm-u-name" className={labelClass}>
                      Full Name *
                    </label>
                    <input
                      id="adm-u-name"
                      type="text"
                      required
                      value={form.fullName}
                      onChange={(e) => setForm({ ...form, fullName: e.target.value })}
                      className={inputClass}
                    />
                  </div>
                  <div>
                    <label htmlFor="adm-u-email" className={labelClass}>
                      Email Address *
                    </label>
                    <input
                      id="adm-u-email"
                      type="email"
                      required
                      disabled={Boolean(selectedUser?.isSuperAdmin)}
                      value={form.email}
                      onChange={(e) => setForm({ ...form, email: e.target.value })}
                      className={inputClass}
                    />
                  </div>
                </div>

                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <div>
                    <label htmlFor="adm-u-role" className={labelClass}>
                      Assigned Role *
                    </label>
                    <select
                      id="adm-u-role"
                      disabled={Boolean(selectedUser?.isSuperAdmin)}
                      value={form.role}
                      onChange={(e) => setForm({ ...form, role: e.target.value as UserRole })}
                      className={inputClass}
                    >
                      <option value="ADMIN">Administrator</option>
                      <option value="QUIZ_MASTER">Quiz Master</option>
                      <option value="PARTICIPANT">Participant</option>
                    </select>
                  </div>
                  <div>
                    {modalMode === 'create' ? (
                      <>
                        <label htmlFor="adm-u-pass" className={labelClass}>
                          Password (min 6 chars) *
                        </label>
                        <input
                          id="adm-u-pass"
                          type="password"
                          required
                          minLength={6}
                          value={form.password}
                          onChange={(e) => setForm({ ...form, password: e.target.value })}
                          placeholder="Enter initial password"
                          className={inputClass}
                        />
                      </>
                    ) : (
                      <>
                        <span className={labelClass}>Password Reset</span>
                        <button
                          type="button"
                          disabled={sendingReset || !selectedUser?.email}
                          onClick={() => selectedUser && void handleSendPasswordReset(selectedUser.email)}
                          className="mt-1 w-full min-h-[40px] rounded-sm border border-[#0F766E]/45 bg-[#F4F5EF] px-3 text-sm font-semibold text-[#0F766E] hover:bg-[#0F766E]/10 disabled:opacity-60 transition-colors dark:border-[#66D6CB]/50 dark:bg-[#111B20] dark:text-[#66D6CB] dark:hover:bg-[#66D6CB]/10"
                        >
                          {sendingReset ? 'Sending link...' : 'Send reset email'}
                        </button>
                      </>
                    )}
                  </div>
                </div>

                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <div>
                    <label htmlFor="adm-u-org" className={labelClass}>
                      Organization / Medical College
                    </label>
                    <input
                      id="adm-u-org"
                      type="text"
                      value={form.organization}
                      onChange={(e) => setForm({ ...form, organization: e.target.value })}
                      className={inputClass}
                    />
                  </div>
                  <div>
                    <label htmlFor="adm-u-desig" className={labelClass}>
                      Designation
                    </label>
                    <input
                      id="adm-u-desig"
                      type="text"
                      value={form.designation}
                      onChange={(e) => setForm({ ...form, designation: e.target.value })}
                      className={inputClass}
                    />
                  </div>
                </div>

                {form.role === 'PARTICIPANT' && (
                  <div className="rounded-sm border border-[#111B20]/15 bg-[#EAECE4] p-3.5 space-y-3 dark:border-[#75838A]/30 dark:bg-[#111B20]">
                    <p className="type-eyebrow text-[#0F766E] dark:text-[#66D6CB]">
                      Participant academic details
                    </p>
                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                      <div>
                        <label htmlFor="adm-u-mobile" className={labelClass}>
                          {modalMode === 'edit' ? 'Replace Mobile Number (optional)' : 'Mobile Number'}
                        </label>
                        <input
                          id="adm-u-mobile"
                          type="tel"
                          value={form.mobileNumber}
                          onChange={(e) => setForm({ ...form, mobileNumber: e.target.value })}
                          placeholder={
                            modalMode === 'edit'
                              ? 'Leave blank to keep existing encrypted number'
                              : '10-digit or E.164 mobile number'
                          }
                          className="mt-1 w-full min-h-[38px] rounded-sm border border-[#111B20]/20 bg-white px-3 text-sm text-[#111B20] focus:border-[#0F766E] focus:outline-none dark:border-[#75838A]/35 dark:bg-[#172329] dark:text-[#E8E8DE] dark:focus:border-[#66D6CB]"
                        />
                      </div>
                      <div>
                        <label htmlFor="adm-u-college" className={labelClass}>
                          Medical College
                        </label>
                        <input
                          id="adm-u-college"
                          type="text"
                          value={form.college}
                          onChange={(e) => setForm({ ...form, college: e.target.value })}
                          className="mt-1 w-full min-h-[38px] rounded-sm border border-[#111B20]/20 bg-white px-3 text-sm text-[#111B20] focus:border-[#0F766E] focus:outline-none dark:border-[#75838A]/35 dark:bg-[#172329] dark:text-[#E8E8DE] dark:focus:border-[#66D6CB]"
                        />
                      </div>
                      <div>
                        <label htmlFor="adm-u-batch" className={labelClass}>
                          Batch Year
                        </label>
                        <input
                          id="adm-u-batch"
                          type="text"
                          value={form.batchYear}
                          onChange={(e) => setForm({ ...form, batchYear: e.target.value })}
                          className="mt-1 w-full min-h-[38px] rounded-sm border border-[#111B20]/20 bg-white px-3 text-sm text-[#111B20] focus:border-[#0F766E] focus:outline-none dark:border-[#75838A]/35 dark:bg-[#172329] dark:text-[#E8E8DE] dark:focus:border-[#66D6CB]"
                        />
                      </div>
                      <div>
                        <label htmlFor="adm-u-state" className={labelClass}>
                          State / UT
                        </label>
                        <input
                          id="adm-u-state"
                          type="text"
                          value={form.state}
                          onChange={(e) => setForm({ ...form, state: e.target.value })}
                          className="mt-1 w-full min-h-[38px] rounded-sm border border-[#111B20]/20 bg-white px-3 text-sm text-[#111B20] focus:border-[#0F766E] focus:outline-none dark:border-[#75838A]/35 dark:bg-[#172329] dark:text-[#E8E8DE] dark:focus:border-[#66D6CB]"
                        />
                      </div>
                      <div className="sm:col-span-2">
                        <label htmlFor="adm-u-sid" className={labelClass}>
                          MSN ID
                        </label>
                        <input
                          id="adm-u-sid"
                          type="text"
                          value={form.studentId}
                          onChange={(e) => setForm({ ...form, studentId: e.target.value })}
                          className="mt-1 w-full min-h-[38px] rounded-sm border border-[#111B20]/20 bg-white px-3 text-sm text-[#111B20] focus:border-[#0F766E] focus:outline-none dark:border-[#75838A]/35 dark:bg-[#172329] dark:text-[#E8E8DE] dark:focus:border-[#66D6CB]"
                        />
                      </div>
                    </div>
                  </div>
                )}

                <div className="flex justify-end gap-2 pt-2 border-t border-[#111B20]/12 dark:border-[#75838A]/25">
                  <button
                    type="button"
                    onClick={() => setModalMode(null)}
                    className="min-h-[40px] rounded-sm border border-[#111B20]/20 bg-[#F4F5EF] px-4 text-sm font-semibold text-[#111B20] hover:border-[#0F766E] dark:border-[#75838A]/40 dark:bg-[#111B20] dark:text-[#E8E8DE] dark:hover:border-[#66D6CB]"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={saving}
                    className="min-h-[40px] rounded-sm bg-[#B9D96B] px-5 text-sm font-semibold text-[#111B20] hover:bg-[#66D6CB] disabled:opacity-60 transition-colors"
                  >
                    {saving
                      ? 'Saving...'
                      : modalMode === 'create'
                        ? 'Create account'
                        : 'Save changes'}
                  </button>
                </div>
              </form>
            )}
          </div>
        </div>
      )}

      {/* BAN USER MODAL */}
      {banTarget && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-[#111B20]/60 dark:bg-[#0C1317]/80 p-4 backdrop-blur-sm"
          role="dialog"
          aria-modal="true"
        >
          <div className="w-full max-w-md rounded-sm border border-[#111B20]/20 bg-white p-5 shadow-2xl space-y-4 dark:border-[#75838A]/40 dark:bg-[#172329]">
            <h2 className="type-card-title text-[#111B20] dark:text-[#E8E8DE]">
              Ban user from portal
            </h2>
            <p className="text-sm leading-relaxed text-[#3E4D54] dark:text-[#A6B1B6]">
              Banning <strong className="text-[#111B20] dark:text-[#E8E8DE]">{banTarget.fullName}</strong> (
              {banTarget.email}) immediately blocks login access and terminates any active API or
              live quiz session.
            </p>
            <div>
              <label htmlFor="ban-reason-input" className={labelClass}>
                Ban reason (optional)
              </label>
              <input
                id="ban-reason-input"
                type="text"
                value={banReason}
                onChange={(e) => setBanReason(e.target.value)}
                placeholder="e.g., Examination code violation"
                className={inputClass}
              />
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setBanTarget(null)}
                className="min-h-[40px] rounded-sm border border-[#111B20]/20 bg-[#F4F5EF] px-4 text-sm font-semibold text-[#111B20] dark:border-[#75838A]/40 dark:bg-[#111B20] dark:text-[#E8E8DE]"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={banBusy}
                onClick={() => void handleToggleBan(banTarget, true, banReason)}
                className="min-h-[40px] rounded-sm bg-rose-600 px-4 text-sm font-semibold text-white hover:bg-rose-500 disabled:opacity-60"
              >
                {banBusy ? 'Banning...' : 'Confirm ban'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* DELETE USER CONFIRMATION MODAL */}
      {deleteTarget && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-[#111B20]/60 dark:bg-[#0C1317]/80 p-4 backdrop-blur-sm"
          role="dialog"
          aria-modal="true"
        >
          <div className="w-full max-w-md rounded-sm border border-[#111B20]/20 bg-white p-5 shadow-2xl space-y-4 dark:border-[#75838A]/40 dark:bg-[#172329]">
            <h2 className="type-card-title text-[#111B20] dark:text-[#E8E8DE]">
              Permanently delete user
            </h2>
            <p className="text-sm leading-relaxed text-[#3E4D54] dark:text-[#A6B1B6]">
              Delete <strong className="text-[#111B20] dark:text-[#E8E8DE]">{deleteTarget.fullName}</strong> (
              {deleteTarget.email}) and their associated participant profile, registrations, and
              session records? This action cannot be undone.
            </p>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setDeleteTarget(null)}
                className="min-h-[40px] rounded-sm border border-[#111B20]/20 bg-[#F4F5EF] px-4 text-sm font-semibold text-[#111B20] dark:border-[#75838A]/40 dark:bg-[#111B20] dark:text-[#E8E8DE]"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={deleteBusy}
                onClick={() => void handleDeleteUser()}
                className="min-h-[40px] rounded-sm bg-rose-600 px-4 text-sm font-semibold text-white hover:bg-rose-500 disabled:opacity-60"
              >
                {deleteBusy ? 'Deleting...' : 'Delete permanently'}
              </button>
            </div>
          </div>
        </div>
      )}
    </section>
  );
}
