import React, { useMemo, useState } from 'react';
import {
  Ban,
  CheckCircle2,
  Edit3,
  Eye,
  Search,
  Shield,
  Trash2,
  UserPlus,
  X,
} from 'lucide-react';
import type {
  AdminUserDirectoryEntry,
  UserDirectoryCounts,
  UserRole,
} from '../../../shared/types';
import { ApiError, apiRequest } from '../../lib/api';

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
  const [search, setSearch] = useState('');

  // Create / Edit / Inspect modal state
  const [modalMode, setModalMode] = useState<'create' | 'edit' | 'view' | null>(null);
  const [selectedUser, setSelectedUser] = useState<AdminUserDirectoryEntry | null>(null);
  const [form, setForm] = useState<UserFormState>(EMPTY_FORM);
  const [saving, setSaving] = useState(false);
  const [modalError, setModalError] = useState<string | null>(null);

  // Ban modal state
  const [banTarget, setBanTarget] = useState<AdminUserDirectoryEntry | null>(null);
  const [banReason, setBanReason] = useState('');
  const [banBusy, setBanBusy] = useState(false);

  // Delete confirmation modal state
  const [deleteTarget, setDeleteTarget] = useState<AdminUserDirectoryEntry | null>(null);
  const [deleteBusy, setDeleteBusy] = useState(false);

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
        (u.participantProfile?.mobileNumber ?? '').toLowerCase().includes(q) ||
        (u.participantProfile?.state ?? '').toLowerCase().includes(q)
      );
    });
  }, [users, search, roleFilter, statusFilter]);

  const openCreateModal = () => {
    setSelectedUser(null);
    setForm(EMPTY_FORM);
    setModalError(null);
    setModalMode('create');
  };

  const openInspectOrEdit = (entry: AdminUserDirectoryEntry, mode: 'view' | 'edit') => {
    setSelectedUser(entry);
    setForm({
      fullName: entry.fullName,
      email: entry.email,
      password: '',
      role: entry.role,
      organization: entry.organization ?? '',
      designation: entry.designation ?? '',
      isActive: entry.isActive,
      mobileNumber: entry.participantProfile?.mobileNumber ?? '',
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
    setSaving(true);
    setModalError(null);
    try {
      if (modalMode === 'create') {
        await apiRequest('/api/admin/users', {
          method: 'POST',
          body: {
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
        });
        onFeedback('success', `Created ${form.role.replace('_', ' ')} account for ${form.fullName}.`);
      } else if (modalMode === 'edit' && selectedUser) {
        await apiRequest(`/api/admin/users/${selectedUser.id}`, {
          method: 'PUT',
          body: {
            fullName: form.fullName,
            email: form.email,
            password: form.password || undefined,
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
        });
        onFeedback('success', `Updated account details for ${form.fullName}.`);
      }
      setModalMode(null);
      setSelectedUser(null);
      await onChanged();
    } catch (err) {
      setModalError(err instanceof ApiError ? err.message : 'Unable to save user changes.');
    } finally {
      setSaving(false);
    }
  };

  const handleToggleBan = async (target: AdminUserDirectoryEntry, shouldBan: boolean, reason?: string) => {
    setBanBusy(true);
    try {
      await apiRequest(`/api/admin/users/${target.id}/ban`, {
        method: 'POST',
        body: { banned: shouldBan, reason },
      });
      onFeedback(
        'success',
        shouldBan
          ? `Banned ${target.fullName} (${target.email}) from accessing the portal.`
          : `Unbanned ${target.fullName} (${target.email}). Portal access restored.`
      );
      setBanTarget(null);
      setBanReason('');
      await onChanged();
    } catch (err) {
      onFeedback('error', err instanceof ApiError ? err.message : 'Failed to update ban status.');
    } finally {
      setBanBusy(false);
    }
  };

  const handleDeleteUser = async () => {
    if (!deleteTarget) return;
    setDeleteBusy(true);
    try {
      await apiRequest(`/api/admin/users/${deleteTarget.id}`, { method: 'DELETE' });
      onFeedback('success', `Permanently deleted account ${deleteTarget.fullName} (${deleteTarget.email}).`);
      setDeleteTarget(null);
      await onChanged();
    } catch (err) {
      onFeedback('error', err instanceof ApiError ? err.message : 'Failed to delete user account.');
    } finally {
      setDeleteBusy(false);
    }
  };

  const isProtected = (entry: AdminUserDirectoryEntry) =>
    Boolean(entry.isSuperAdmin || entry.id === currentUserId);

  return (
    <section className="space-y-5">
      {/* Directory Metrics Strip */}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-5">
        {[
          { label: 'Total Accounts', value: counts.total },
          { label: 'Administrators', value: counts.admins },
          { label: 'Quiz Masters', value: counts.quizMasters },
          { label: 'Participants', value: counts.participants },
          { label: 'Banned Accounts', value: counts.banned },
        ].map((item) => (
          <div key={item.label} className="rounded-xl border border-slate-200 bg-white p-4">
            <p className="text-xs text-slate-500">{item.label}</p>
            <p className="mt-1.5 font-mono text-2xl font-bold tabular-nums text-slate-900">
              {item.value}
            </p>
          </div>
        ))}
      </div>

      {/* Controls Bar */}
      <div className="flex flex-col gap-3 rounded-xl border border-slate-200 bg-white p-4 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex flex-1 flex-col gap-2.5 sm:flex-row sm:items-center">
          <div className="relative flex-1 max-w-md">
            <Search
              className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400"
              aria-hidden="true"
            />
            <input
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search by name, email, ID, college, mobile..."
              className="w-full min-h-[40px] rounded-lg border border-slate-300 pl-9 pr-3 text-xs text-slate-900 focus:border-teal-800 focus:outline-none"
            />
          </div>

          <select
            aria-label="Filter by role"
            value={roleFilter}
            onChange={(e) => onFilterChange(e.target.value as 'ALL' | UserRole, statusFilter)}
            className="min-h-[40px] rounded-lg border border-slate-300 bg-white px-3 text-xs font-medium text-slate-700"
          >
            <option value="ALL">All Roles</option>
            <option value="ADMIN">Administrators</option>
            <option value="QUIZ_MASTER">Quiz Masters</option>
            <option value="PARTICIPANT">Participants</option>
          </select>

          <select
            aria-label="Filter by status"
            value={statusFilter}
            onChange={(e) => onFilterChange(roleFilter, e.target.value as 'ALL' | 'ACTIVE' | 'BANNED')}
            className="min-h-[40px] rounded-lg border border-slate-300 bg-white px-3 text-xs font-medium text-slate-700"
          >
            <option value="ALL">All Statuses</option>
            <option value="ACTIVE">Active Only</option>
            <option value="BANNED">Banned Only</option>
          </select>
        </div>

        <button
          type="button"
          onClick={openCreateModal}
          className="inline-flex min-h-[40px] shrink-0 items-center justify-center gap-2 rounded-lg bg-teal-900 px-4 text-xs font-semibold text-white hover:bg-teal-800 transition-colors"
        >
          <UserPlus className="h-4 w-4" aria-hidden="true" />
          Add User Account
        </button>
      </div>

      {/* Directory Table */}
      <div className="overflow-hidden rounded-xl border border-slate-200 bg-white">
        <div className="overflow-x-auto">
          <table className="min-w-full divide-y divide-slate-200 text-left text-xs">
            <thead className="bg-slate-50 text-[11px] font-semibold uppercase tracking-wide text-slate-500">
              <tr>
                <th className="px-4 py-3">User &amp; ID</th>
                <th className="px-4 py-3">Role</th>
                <th className="px-4 py-3">Institution / Details</th>
                <th className="px-4 py-3">Activity</th>
                <th className="px-4 py-3">Portal Access</th>
                <th className="px-4 py-3 text-right">Controls</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {filteredUsers.map((entry) => {
                const locked = isProtected(entry);
                return (
                  <tr key={entry.id} className={entry.isBanned ? 'bg-red-50/40' : 'hover:bg-slate-50/60'}>
                    <td className="px-4 py-3.5 align-top">
                      <div className="flex items-center gap-1.5">
                        <span className="font-semibold text-slate-900">{entry.fullName}</span>
                        {entry.isSuperAdmin && (
                          <span className="inline-flex items-center gap-1 rounded bg-teal-900 px-1.5 py-0.5 text-[10px] font-semibold text-white">
                            <Shield className="h-2.5 w-2.5" aria-hidden="true" />
                            Super Admin
                          </span>
                        )}
                      </div>
                      <p className="mt-0.5 text-slate-600">{entry.email}</p>
                      <p className="mt-0.5 font-mono text-[11px] text-slate-400">
                        ID: {entry.id}
                        {entry.participantId ? ` · ${entry.participantId}` : ''}
                      </p>
                    </td>

                    <td className="px-4 py-3.5 align-top whitespace-nowrap">
                      <span
                        className={`inline-block rounded px-2 py-0.5 text-[11px] font-semibold ${
                          entry.role === 'ADMIN'
                            ? 'bg-slate-900 text-white'
                            : entry.role === 'QUIZ_MASTER'
                              ? 'bg-teal-50 text-teal-900 border border-teal-200'
                              : 'bg-slate-100 text-slate-700 border border-slate-200'
                        }`}
                      >
                        {entry.role.replace('_', ' ')}
                      </span>
                    </td>

                    <td className="px-4 py-3.5 align-top text-slate-600 max-w-xs">
                      {entry.participantProfile ? (
                        <div className="space-y-0.5">
                          <p className="font-medium text-slate-800">{entry.participantProfile.college}</p>
                          <p className="text-[11px] text-slate-500">
                            Batch {entry.participantProfile.batchYear} · {entry.participantProfile.state}
                          </p>
                          <p className="font-mono text-[11px] text-slate-500">
                            Mobile: {entry.participantProfile.mobileNumber}
                            {entry.participantProfile.studentId
                              ? ` · SID: ${entry.participantProfile.studentId}`
                              : ''}
                          </p>
                        </div>
                      ) : (
                        <div className="space-y-0.5">
                          <p className="font-medium text-slate-800">
                            {entry.organization || 'IMA MSN National Council 2026'}
                          </p>
                          {entry.designation && (
                            <p className="text-[11px] text-slate-500">{entry.designation}</p>
                          )}
                        </div>
                      )}
                    </td>

                    <td className="px-4 py-3.5 align-top whitespace-nowrap text-slate-600">
                      <p>{entry.registrationCount} registrations</p>
                      <p className="text-[11px] text-slate-500">{entry.sessionCount} sessions</p>
                    </td>

                    <td className="px-4 py-3.5 align-top">
                      {entry.isBanned ? (
                        <div className="space-y-1">
                          <span className="inline-flex items-center gap-1 rounded bg-red-100 px-2 py-0.5 text-[11px] font-semibold text-red-800">
                            BANNED
                          </span>
                          {entry.banReason && (
                            <p className="text-[11px] text-red-700 max-w-[180px] leading-snug">
                              {entry.banReason}
                            </p>
                          )}
                        </div>
                      ) : !entry.isActive ? (
                        <span className="inline-flex items-center rounded bg-amber-100 px-2 py-0.5 text-[11px] font-semibold text-amber-900">
                          INACTIVE
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1 text-emerald-700 font-semibold">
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
                          className="inline-flex min-h-[34px] items-center gap-1 rounded-md border border-slate-200 bg-white px-2.5 text-[11px] font-semibold text-slate-700 hover:bg-slate-50"
                        >
                          <Eye className="h-3.5 w-3.5" aria-hidden="true" />
                          View
                        </button>
                        <button
                          type="button"
                          onClick={() => openInspectOrEdit(entry, 'edit')}
                          title="Edit user account"
                          className="inline-flex min-h-[34px] items-center gap-1 rounded-md border border-slate-200 bg-white px-2.5 text-[11px] font-semibold text-slate-700 hover:bg-slate-50"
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
                              className="inline-flex min-h-[34px] items-center gap-1 rounded-md border border-emerald-300 bg-emerald-50 px-2.5 text-[11px] font-semibold text-emerald-800 hover:bg-emerald-100"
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
                              className="inline-flex min-h-[34px] items-center gap-1 rounded-md border border-amber-300 bg-amber-50 px-2.5 text-[11px] font-semibold text-amber-900 hover:bg-amber-100"
                            >
                              <Ban className="h-3.5 w-3.5" aria-hidden="true" />
                              Ban
                            </button>
                          ))}
                        {!locked && (
                          <button
                            type="button"
                            onClick={() => setDeleteTarget(entry)}
                            className="inline-flex min-h-[34px] items-center gap-1 rounded-md border border-red-200 bg-white px-2.5 text-[11px] font-semibold text-red-700 hover:bg-red-50"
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
                  <td colSpan={6} className="px-4 py-10 text-center text-slate-500">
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
          <div className="flex flex-col gap-2 border-t border-slate-200 bg-slate-50 px-4 py-3 sm:flex-row sm:items-center sm:justify-between">
            <p className="text-xs text-slate-500">
              Showing {users.length} loaded account{users.length === 1 ? '' : 's'}
              {search.trim() ? ' — load more to extend local search' : ''}.
            </p>
            <button
              type="button"
              disabled={loadingMore}
              onClick={() => void onLoadMore()}
              className="min-h-[36px] rounded-lg border border-slate-300 bg-white px-4 text-xs font-semibold text-slate-700 hover:bg-slate-100 disabled:opacity-60"
            >
              {loadingMore ? 'Loading more...' : 'Load More Accounts'}
            </button>
          </div>
        )}
      </div>

      {/* VIEW / CREATE / EDIT USER MODAL */}
      {modalMode && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4 overflow-y-auto"
          role="dialog"
          aria-modal="true"
        >
          <div className="w-full max-w-xl rounded-xl border border-slate-200 bg-white shadow-xl my-8">
            <div className="flex items-center justify-between border-b border-slate-200 px-5 py-4">
              <div>
                <h2 className="font-display text-base font-bold text-slate-900">
                  {modalMode === 'create'
                    ? 'Add New User Account'
                    : modalMode === 'edit'
                      ? `Edit User · ${selectedUser?.fullName}`
                      : `User Record · ${selectedUser?.fullName}`}
                </h2>
                {selectedUser && (
                  <p className="mt-0.5 font-mono text-[11px] text-slate-500">
                    Account ID: {selectedUser.id}
                    {selectedUser.participantId ? ` · Participant ID: ${selectedUser.participantId}` : ''}
                  </p>
                )}
              </div>
              <button
                type="button"
                onClick={() => setModalMode(null)}
                aria-label="Close modal"
                className="inline-flex h-9 w-9 items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100"
              >
                <X className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>

            {modalMode === 'view' && selectedUser ? (
              <div className="p-5 space-y-4 text-xs">
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <div className="rounded-lg border border-slate-200 bg-slate-50 p-3">
                    <p className="text-[11px] text-slate-500">Full Name</p>
                    <p className="mt-0.5 font-semibold text-slate-900">{selectedUser.fullName}</p>
                  </div>
                  <div className="rounded-lg border border-slate-200 bg-slate-50 p-3">
                    <p className="text-[11px] text-slate-500">Email Address</p>
                    <p className="mt-0.5 font-semibold text-slate-900">{selectedUser.email}</p>
                  </div>
                  <div className="rounded-lg border border-slate-200 bg-slate-50 p-3">
                    <p className="text-[11px] text-slate-500">Role</p>
                    <p className="mt-0.5 font-semibold text-slate-900">
                      {selectedUser.role.replace('_', ' ')}
                      {selectedUser.isSuperAdmin ? ' (Super Admin)' : ''}
                    </p>
                  </div>
                  <div className="rounded-lg border border-slate-200 bg-slate-50 p-3">
                    <p className="text-[11px] text-slate-500">Portal Access Status</p>
                    <p className="mt-0.5 font-semibold text-slate-900">
                      {selectedUser.isBanned
                        ? `BANNED${selectedUser.banReason ? ` — ${selectedUser.banReason}` : ''}`
                        : selectedUser.isActive
                          ? 'Active'
                          : 'Inactive'}
                    </p>
                  </div>
                  <div className="rounded-lg border border-slate-200 bg-slate-50 p-3">
                    <p className="text-[11px] text-slate-500">Organization / Institution</p>
                    <p className="mt-0.5 font-semibold text-slate-900">
                      {selectedUser.organization || '—'}
                    </p>
                  </div>
                  <div className="rounded-lg border border-slate-200 bg-slate-50 p-3">
                    <p className="text-[11px] text-slate-500">Designation</p>
                    <p className="mt-0.5 font-semibold text-slate-900">
                      {selectedUser.designation || '—'}
                    </p>
                  </div>
                </div>

                {selectedUser.participantProfile && (
                  <div className="rounded-lg border border-teal-200 bg-teal-50/40 p-4 space-y-2">
                    <p className="font-semibold text-teal-900">Participant Profile Details</p>
                    <div className="grid grid-cols-2 gap-2 text-slate-700">
                      <p>
                        <span className="text-slate-500">Participant ID:</span>{' '}
                        <span className="font-mono font-semibold">
                          {selectedUser.participantProfile.participantId}
                        </span>
                      </p>
                      <p>
                        <span className="text-slate-500">Mobile:</span>{' '}
                        <span className="font-mono">{selectedUser.participantProfile.mobileNumber}</span>
                      </p>
                      <p className="col-span-2">
                        <span className="text-slate-500">Medical College:</span>{' '}
                        {selectedUser.participantProfile.college}
                      </p>
                      <p>
                        <span className="text-slate-500">Batch Year:</span>{' '}
                        {selectedUser.participantProfile.batchYear}
                      </p>
                      <p>
                        <span className="text-slate-500">State / UT:</span>{' '}
                        {selectedUser.participantProfile.state}
                      </p>
                      <p>
                        <span className="text-slate-500">Student ID:</span>{' '}
                        {selectedUser.participantProfile.studentId || '—'}
                      </p>
                      <p>
                        <span className="text-slate-500">Activity:</span>{' '}
                        {selectedUser.registrationCount} registrations · {selectedUser.sessionCount} sessions
                      </p>
                    </div>
                  </div>
                )}

                <div className="flex justify-end gap-2 pt-2 border-t border-slate-100">
                  <button
                    type="button"
                    onClick={() => openInspectOrEdit(selectedUser, 'edit')}
                    className="min-h-[40px] rounded-lg bg-teal-900 px-4 text-xs font-semibold text-white hover:bg-teal-800"
                  >
                    Edit Details
                  </button>
                  <button
                    type="button"
                    onClick={() => setModalMode(null)}
                    className="min-h-[40px] rounded-lg border border-slate-300 bg-white px-4 text-xs font-semibold text-slate-700 hover:bg-slate-50"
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
                    className="rounded-lg border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs font-medium text-red-800"
                  >
                    {modalError}
                  </div>
                )}

                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <div>
                    <label htmlFor="adm-u-name" className="block text-xs font-semibold text-slate-700">
                      Full Name *
                    </label>
                    <input
                      id="adm-u-name"
                      type="text"
                      required
                      value={form.fullName}
                      onChange={(e) => setForm({ ...form, fullName: e.target.value })}
                      className="mt-1 w-full min-h-[40px] rounded-lg border border-slate-300 px-3 text-sm"
                    />
                  </div>
                  <div>
                    <label htmlFor="adm-u-email" className="block text-xs font-semibold text-slate-700">
                      Email Address *
                    </label>
                    <input
                      id="adm-u-email"
                      type="email"
                      required
                      disabled={Boolean(selectedUser?.isSuperAdmin)}
                      value={form.email}
                      onChange={(e) => setForm({ ...form, email: e.target.value })}
                      className="mt-1 w-full min-h-[40px] rounded-lg border border-slate-300 px-3 text-sm disabled:bg-slate-100"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <div>
                    <label htmlFor="adm-u-role" className="block text-xs font-semibold text-slate-700">
                      Assigned Role *
                    </label>
                    <select
                      id="adm-u-role"
                      disabled={Boolean(selectedUser?.isSuperAdmin)}
                      value={form.role}
                      onChange={(e) => setForm({ ...form, role: e.target.value as UserRole })}
                      className="mt-1 w-full min-h-[40px] rounded-lg border border-slate-300 bg-white px-3 text-sm disabled:bg-slate-100"
                    >
                      <option value="ADMIN">Administrator</option>
                      <option value="QUIZ_MASTER">Quiz Master</option>
                      <option value="PARTICIPANT">Participant</option>
                    </select>
                  </div>
                  <div>
                    <label htmlFor="adm-u-pass" className="block text-xs font-semibold text-slate-700">
                      {modalMode === 'create' ? 'Password (min 6 chars) *' : 'Reset Password (leave blank to keep)'}
                    </label>
                    <input
                      id="adm-u-pass"
                      type="password"
                      required={modalMode === 'create'}
                      minLength={modalMode === 'create' ? 6 : undefined}
                      value={form.password}
                      onChange={(e) => setForm({ ...form, password: e.target.value })}
                      placeholder={modalMode === 'edit' ? 'Unchanged' : 'Enter password'}
                      className="mt-1 w-full min-h-[40px] rounded-lg border border-slate-300 px-3 text-sm"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <div>
                    <label htmlFor="adm-u-org" className="block text-xs font-semibold text-slate-700">
                      Organization / Medical College
                    </label>
                    <input
                      id="adm-u-org"
                      type="text"
                      value={form.organization}
                      onChange={(e) => setForm({ ...form, organization: e.target.value })}
                      className="mt-1 w-full min-h-[40px] rounded-lg border border-slate-300 px-3 text-sm"
                    />
                  </div>
                  <div>
                    <label htmlFor="adm-u-desig" className="block text-xs font-semibold text-slate-700">
                      Designation
                    </label>
                    <input
                      id="adm-u-desig"
                      type="text"
                      value={form.designation}
                      onChange={(e) => setForm({ ...form, designation: e.target.value })}
                      className="mt-1 w-full min-h-[40px] rounded-lg border border-slate-300 px-3 text-sm"
                    />
                  </div>
                </div>

                {form.role === 'PARTICIPANT' && (
                  <div className="rounded-lg border border-slate-200 bg-slate-50 p-3.5 space-y-3">
                    <p className="text-xs font-semibold text-slate-800">Participant Academic Details</p>
                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                      <div>
                        <label htmlFor="adm-u-mobile" className="block text-xs font-medium text-slate-700">
                          Mobile Number
                        </label>
                        <input
                          id="adm-u-mobile"
                          type="tel"
                          value={form.mobileNumber}
                          onChange={(e) => setForm({ ...form, mobileNumber: e.target.value })}
                          className="mt-1 w-full min-h-[38px] rounded-lg border border-slate-300 bg-white px-3 text-sm"
                        />
                      </div>
                      <div>
                        <label htmlFor="adm-u-college" className="block text-xs font-medium text-slate-700">
                          Medical College
                        </label>
                        <input
                          id="adm-u-college"
                          type="text"
                          value={form.college}
                          onChange={(e) => setForm({ ...form, college: e.target.value })}
                          className="mt-1 w-full min-h-[38px] rounded-lg border border-slate-300 bg-white px-3 text-sm"
                        />
                      </div>
                      <div>
                        <label htmlFor="adm-u-batch" className="block text-xs font-medium text-slate-700">
                          Batch Year
                        </label>
                        <input
                          id="adm-u-batch"
                          type="text"
                          value={form.batchYear}
                          onChange={(e) => setForm({ ...form, batchYear: e.target.value })}
                          className="mt-1 w-full min-h-[38px] rounded-lg border border-slate-300 bg-white px-3 text-sm"
                        />
                      </div>
                      <div>
                        <label htmlFor="adm-u-state" className="block text-xs font-medium text-slate-700">
                          State / UT
                        </label>
                        <input
                          id="adm-u-state"
                          type="text"
                          value={form.state}
                          onChange={(e) => setForm({ ...form, state: e.target.value })}
                          className="mt-1 w-full min-h-[38px] rounded-lg border border-slate-300 bg-white px-3 text-sm"
                        />
                      </div>
                      <div className="sm:col-span-2">
                        <label htmlFor="adm-u-sid" className="block text-xs font-medium text-slate-700">
                          Student ID
                        </label>
                        <input
                          id="adm-u-sid"
                          type="text"
                          value={form.studentId}
                          onChange={(e) => setForm({ ...form, studentId: e.target.value })}
                          className="mt-1 w-full min-h-[38px] rounded-lg border border-slate-300 bg-white px-3 text-sm"
                        />
                      </div>
                    </div>
                  </div>
                )}

                <div className="flex justify-end gap-2 pt-2 border-t border-slate-100">
                  <button
                    type="button"
                    onClick={() => setModalMode(null)}
                    className="min-h-[40px] rounded-lg border border-slate-300 bg-white px-4 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={saving}
                    className="min-h-[40px] rounded-lg bg-teal-900 px-5 text-xs font-semibold text-white hover:bg-teal-800 disabled:opacity-60"
                  >
                    {saving ? 'Saving...' : modalMode === 'create' ? 'Create Account' : 'Save Changes'}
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
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4"
          role="dialog"
          aria-modal="true"
        >
          <div className="w-full max-w-md rounded-xl border border-slate-200 bg-white p-5 shadow-xl space-y-4">
            <h2 className="font-display text-base font-bold text-slate-900">
              Ban User from Portal
            </h2>
            <p className="text-xs leading-relaxed text-slate-600">
              Banning <strong>{banTarget.fullName}</strong> ({banTarget.email}) immediately blocks
              login access and terminates any active API or live quiz session.
            </p>
            <div>
              <label htmlFor="ban-reason-input" className="block text-xs font-semibold text-slate-700">
                Ban Reason (optional)
              </label>
              <input
                id="ban-reason-input"
                type="text"
                value={banReason}
                onChange={(e) => setBanReason(e.target.value)}
                placeholder="e.g., Examination code violation"
                className="mt-1 w-full min-h-[40px] rounded-lg border border-slate-300 px-3 text-sm"
              />
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setBanTarget(null)}
                className="min-h-[40px] rounded-lg border border-slate-300 bg-white px-4 text-xs font-semibold text-slate-700 hover:bg-slate-50"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={banBusy}
                onClick={() => void handleToggleBan(banTarget, true, banReason)}
                className="min-h-[40px] rounded-lg bg-red-700 px-4 text-xs font-semibold text-white hover:bg-red-800 disabled:opacity-60"
              >
                {banBusy ? 'Banning...' : 'Confirm Ban'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* DELETE USER CONFIRMATION MODAL */}
      {deleteTarget && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4"
          role="dialog"
          aria-modal="true"
        >
          <div className="w-full max-w-md rounded-xl border border-slate-200 bg-white p-5 shadow-xl space-y-4">
            <h2 className="font-display text-base font-bold text-slate-900">
              Permanently Delete User
            </h2>
            <p className="text-xs leading-relaxed text-slate-600">
              Delete <strong>{deleteTarget.fullName}</strong> ({deleteTarget.email}) and their
              associated participant profile, registrations, and session records? This action cannot
              be undone.
            </p>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setDeleteTarget(null)}
                className="min-h-[40px] rounded-lg border border-slate-300 bg-white px-4 text-xs font-semibold text-slate-700 hover:bg-slate-50"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={deleteBusy}
                onClick={() => void handleDeleteUser()}
                className="min-h-[40px] rounded-lg bg-red-700 px-4 text-xs font-semibold text-white hover:bg-red-800 disabled:opacity-60"
              >
                {deleteBusy ? 'Deleting...' : 'Delete Permanently'}
              </button>
            </div>
          </div>
        </div>
      )}
    </section>
  );
}
