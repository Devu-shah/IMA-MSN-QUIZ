import React, { useCallback, useEffect, useState } from 'react';
import { motion } from 'motion/react';
import {
  CheckCircle2,
  Download,
  Edit3,
  Plus,
  RefreshCw,
  Search,
  ShieldAlert,
  Trash2,
  UserPlus,
  XCircle,
} from 'lucide-react';
import type {
  AdminOverviewStats,
  AdminUserDirectoryEntry,
  AdminUsersPageResponse,
  AuditLogRecord,
  IntegritySummary,
  PaginatedResponse,
  PublicUser,
  QuizEvent,
  QuizReportRecord,
  ReadinessResult,
  RegistrationRecord,
  UserDirectoryCounts,
  UserRole,
} from '../../shared/types';
import { useAuth } from '../context/AuthContext';
import { getRouteForRole, type AppRoute } from '../hooks/useRouter';
import { ApiError, apiRequest, downloadAuthenticatedCsv } from '../lib/api';
import { EventFormModal } from '../components/admin/EventFormModal';
import { IntegritySessionDrawer } from '../components/admin/IntegritySessionDrawer';
import { UserManagementSection } from '../components/admin/UserManagementSection';
import { EmptyState } from '../components/common/EmptyState';
import { FlyerImage } from '../components/common/FlyerImage';
import { DocsPage } from './DocsPage';

type AdminTab =
  | 'overview'
  | 'users'
  | 'events'
  | 'quiz-masters'
  | 'registrations'
  | 'oversight'
  | 'approvals'
  | 'audit'
  | 'docs';

interface EnrichedAdminQuiz extends QuizEvent {
  questionCount: number;
  registrationCount: number;
  activeSessionCount: number;
  submittedSessionCount: number;
  readiness: ReadinessResult;
}

interface EnrichedRegistration extends RegistrationRecord {
  quizTitle: string;
}

interface AdminDashboardProps {
  onNavigate?: (route: AppRoute) => void;
}

export function AdminDashboard({ onNavigate }: AdminDashboardProps) {
  const { user, logout, refreshStatus } = useAuth();
  const [activeTab, setActiveTab] = useState<AdminTab>('overview');
  const [loading, setLoading] = useState(false);
  const [banner, setBanner] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  const [stats, setStats] = useState<AdminOverviewStats | null>(null);
  const [directoryUsers, setDirectoryUsers] = useState<AdminUserDirectoryEntry[]>([]);
  const [userCounts, setUserCounts] = useState<UserDirectoryCounts | null>(null);
  const [usersNextCursor, setUsersNextCursor] = useState<string | null>(null);
  const [usersHasMore, setUsersHasMore] = useState(false);
  const [usersRoleFilter, setUsersRoleFilter] = useState<'ALL' | UserRole>('ALL');
  const [usersStatusFilter, setUsersStatusFilter] = useState<'ALL' | 'ACTIVE' | 'BANNED'>('ALL');
  const [usersLoading, setUsersLoading] = useState(false);
  const [usersLoadingMore, setUsersLoadingMore] = useState(false);
  const [usersLoaded, setUsersLoaded] = useState(false);

  const [quizzes, setQuizzes] = useState<EnrichedAdminQuiz[]>([]);
  const [quizMasters, setQuizMasters] = useState<PublicUser[]>([]);

  const [registrations, setRegistrations] = useState<EnrichedRegistration[]>([]);
  const [regsNextCursor, setRegsNextCursor] = useState<string | null>(null);
  const [regsHasMore, setRegsHasMore] = useState(false);
  const [regsLoadingMore, setRegsLoadingMore] = useState(false);
  const [regsLoaded, setRegsLoaded] = useState(false);

  const [integritySummaries, setIntegritySummaries] = useState<IntegritySummary[]>([]);
  const [integrityLoaded, setIntegrityLoaded] = useState(false);

  const [reports, setReports] = useState<QuizReportRecord[]>([]);
  const [reportsLoaded, setReportsLoaded] = useState(false);

  const [auditLogs, setAuditLogs] = useState<AuditLogRecord[]>([]);
  const [auditNextCursor, setAuditNextCursor] = useState<string | null>(null);
  const [auditHasMore, setAuditHasMore] = useState(false);
  const [auditLoadingMore, setAuditLoadingMore] = useState(false);
  const [auditLoaded, setAuditLoaded] = useState(false);

  // Filters & modals
  const [eventModalOpen, setEventModalOpen] = useState(false);
  const [editingQuiz, setEditingQuiz] = useState<QuizEvent | null>(null);
  const [regSearch, setRegSearch] = useState('');
  const [regQuizFilter, setRegQuizFilter] = useState('');
  const [integrityQuizFilter, setIntegrityQuizFilter] = useState('');
  const [reviewSessionId, setReviewSessionId] = useState<string | null>(null);
  const [rejectNotesByQuiz, setRejectNotesByQuiz] = useState<Record<string, string>>({});

  // Create Quiz Master form
  const [qmName, setQmName] = useState('');
  const [qmEmail, setQmEmail] = useState('');
  const [qmPassword, setQmPassword] = useState('');
  const [qmOrg, setQmOrg] = useState('');
  const [qmDesignation, setQmDesignation] = useState('Quiz Master');
  const [creatingQm, setCreatingQm] = useState(false);

  const loadCoreData = useCallback(async () => {
    if (!user || user.role !== 'ADMIN') return;
    setLoading(true);
    try {
      const [ov, qz, qms] = await Promise.all([
        apiRequest<AdminOverviewStats>('/api/admin/overview'),
        apiRequest<EnrichedAdminQuiz[]>('/api/admin/quizzes'),
        apiRequest<PublicUser[]>('/api/admin/quiz-masters'),
      ]);
      setStats(ov);
      setQuizzes(qz);
      setQuizMasters(qms);
    } catch (err) {
      setBanner({
        type: 'error',
        text: err instanceof ApiError ? err.message : 'Failed to load administrator data.',
      });
    } finally {
      setLoading(false);
    }
  }, [user]);

  const loadUsersPage = useCallback(
    async (opts?: {
      reset?: boolean;
      role?: 'ALL' | UserRole;
      status?: 'ALL' | 'ACTIVE' | 'BANNED';
      cursorOverride?: string | null;
    }) => {
      if (!user || user.role !== 'ADMIN') return;
      const reset = opts?.reset ?? true;
      const role = opts?.role ?? usersRoleFilter;
      const status = opts?.status ?? usersStatusFilter;
      const cursor = reset ? null : (opts?.cursorOverride ?? usersNextCursor);
      if (!reset && !cursor) return;

      if (reset) setUsersLoading(true);
      else setUsersLoadingMore(true);

      try {
        const params = new URLSearchParams();
        params.set('limit', '25');
        if (role !== 'ALL') params.set('role', role);
        if (status !== 'ALL') params.set('status', status);
        if (cursor) params.set('cursor', cursor);

        const data = await apiRequest<AdminUsersPageResponse>(`/api/admin/users?${params.toString()}`);
        setUserCounts(data.counts);
        setUsersNextCursor(data.nextCursor);
        setUsersHasMore(data.hasMore);
        setUsersLoaded(true);
        setDirectoryUsers((prev) => {
          if (reset) return data.items;
          const seen = new Set(prev.map((u) => u.id));
          return [...prev, ...data.items.filter((u) => !seen.has(u.id))];
        });
      } catch (err) {
        setBanner({
          type: 'error',
          text: err instanceof ApiError ? err.message : 'Failed to load user directory.',
        });
      } finally {
        setUsersLoading(false);
        setUsersLoadingMore(false);
      }
    },
    [user, usersRoleFilter, usersStatusFilter, usersNextCursor]
  );

  const loadRegistrationsPage = useCallback(
    async (opts?: {
      reset?: boolean;
      quizId?: string;
      search?: string;
      cursorOverride?: string | null;
    }) => {
      if (!user || user.role !== 'ADMIN') return;
      const reset = opts?.reset ?? true;
      const quizId = opts?.quizId ?? regQuizFilter;
      const search = opts?.search ?? regSearch;
      const cursor = reset ? null : (opts?.cursorOverride ?? regsNextCursor);
      if (!reset && !cursor) return;

      if (reset) setLoading(true);
      else setRegsLoadingMore(true);

      try {
        const params = new URLSearchParams();
        params.set('limit', '50');
        if (quizId) params.set('quizId', quizId);
        if (search.trim()) params.set('search', search.trim());
        if (cursor) params.set('cursor', cursor);

        const data = await apiRequest<PaginatedResponse<EnrichedRegistration>>(
          `/api/admin/registrations?${params.toString()}`
        );
        setRegsNextCursor(data.nextCursor);
        setRegsHasMore(data.hasMore);
        setRegsLoaded(true);
        setRegistrations((prev) => {
          if (reset) return data.items;
          const seen = new Set(prev.map((r) => r.id));
          return [...prev, ...data.items.filter((r) => !seen.has(r.id))];
        });
      } catch (err) {
        setBanner({
          type: 'error',
          text: err instanceof ApiError ? err.message : 'Failed to load registrations.',
        });
      } finally {
        setLoading(false);
        setRegsLoadingMore(false);
      }
    },
    [user, regQuizFilter, regSearch, regsNextCursor]
  );

  const loadIntegrity = useCallback(async () => {
    if (!user || user.role !== 'ADMIN') return;
    setLoading(true);
    try {
      const integ = await apiRequest<IntegritySummary[]>('/api/admin/integrity');
      setIntegritySummaries(integ);
      setIntegrityLoaded(true);
    } catch (err) {
      setBanner({
        type: 'error',
        text: err instanceof ApiError ? err.message : 'Failed to load integrity reports.',
      });
    } finally {
      setLoading(false);
    }
  }, [user]);

  const loadReports = useCallback(async () => {
    if (!user || user.role !== 'ADMIN') return;
    setLoading(true);
    try {
      const reps = await apiRequest<QuizReportRecord[]>('/api/admin/reports');
      setReports(reps);
      setReportsLoaded(true);
    } catch (err) {
      setBanner({
        type: 'error',
        text: err instanceof ApiError ? err.message : 'Failed to load quiz reports.',
      });
    } finally {
      setLoading(false);
    }
  }, [user]);

  const loadAuditLogsPage = useCallback(
    async (opts?: { reset?: boolean; cursorOverride?: string | null }) => {
      if (!user || user.role !== 'ADMIN') return;
      const reset = opts?.reset ?? true;
      const cursor = reset ? null : (opts?.cursorOverride ?? auditNextCursor);
      if (!reset && !cursor) return;

      if (reset) setLoading(true);
      else setAuditLoadingMore(true);

      try {
        const params = new URLSearchParams();
        params.set('limit', '50');
        if (cursor) params.set('cursor', cursor);
        const data = await apiRequest<PaginatedResponse<AuditLogRecord>>(
          `/api/admin/audit-logs?${params.toString()}`
        );
        setAuditNextCursor(data.nextCursor);
        setAuditHasMore(data.hasMore);
        setAuditLoaded(true);
        setAuditLogs((prev) => {
          if (reset) return data.items;
          const seen = new Set(prev.map((a) => a.id));
          return [...prev, ...data.items.filter((a) => !seen.has(a.id))];
        });
      } catch (err) {
        setBanner({
          type: 'error',
          text: err instanceof ApiError ? err.message : 'Failed to load audit logs.',
        });
      } finally {
        setLoading(false);
        setAuditLoadingMore(false);
      }
    },
    [user, auditNextCursor]
  );

  const loadAllData = useCallback(async () => {
    await loadCoreData();
    if (activeTab === 'users') {
      await loadUsersPage({ reset: true });
    } else if (activeTab === 'registrations') {
      await loadRegistrationsPage({ reset: true });
    } else if (activeTab === 'oversight') {
      await loadIntegrity();
    } else if (activeTab === 'approvals') {
      await loadReports();
    } else if (activeTab === 'audit') {
      await loadAuditLogsPage({ reset: true });
    }
    if (activeTab !== 'users') setUsersLoaded(false);
    if (activeTab !== 'registrations') setRegsLoaded(false);
    if (activeTab !== 'oversight') setIntegrityLoaded(false);
    if (activeTab !== 'approvals') setReportsLoaded(false);
    if (activeTab !== 'audit') setAuditLoaded(false);
  }, [
    activeTab,
    loadCoreData,
    loadUsersPage,
    loadRegistrationsPage,
    loadIntegrity,
    loadReports,
    loadAuditLogsPage,
  ]);

  useEffect(() => {
    void loadCoreData();
  }, [loadCoreData]);

  useEffect(() => {
    if (!user || user.role !== 'ADMIN') return;
    if (activeTab === 'users' && !usersLoaded) {
      void loadUsersPage({ reset: true });
    } else if (activeTab === 'registrations' && !regsLoaded) {
      void loadRegistrationsPage({ reset: true });
    } else if (activeTab === 'oversight' && !integrityLoaded) {
      void loadIntegrity();
    } else if (activeTab === 'approvals' && !reportsLoaded) {
      void loadReports();
    } else if (activeTab === 'audit' && !auditLoaded) {
      void loadAuditLogsPage({ reset: true });
    }
  }, [
    user,
    activeTab,
    usersLoaded,
    regsLoaded,
    integrityLoaded,
    reportsLoaded,
    auditLoaded,
    loadUsersPage,
    loadRegistrationsPage,
    loadIntegrity,
    loadReports,
    loadAuditLogsPage,
  ]);

  useEffect(() => {
    if (activeTab !== 'registrations' || !regsLoaded) return;
    const timer = window.setTimeout(() => {
      void loadRegistrationsPage({ reset: true, quizId: regQuizFilter, search: regSearch });
    }, 220);
    return () => window.clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [regQuizFilter, regSearch]);

  if (!user) {
    return null;
  }

  if (user.role !== 'ADMIN') {
    return (
      <main className="mx-auto max-w-xl flex-1 px-4 py-12">
        <div className="rounded-xl border border-red-200 bg-white p-6 space-y-4">
          <h1 className="font-display text-xl font-bold text-slate-900">
            Administrator Access Required
          </h1>
          <p className="text-sm text-slate-600">
            You are currently signed in as <strong>{user.fullName}</strong> (
            {user.role.replace('_', ' ')}). Continue to your authorized workspace or sign out.
          </p>
          <div className="flex flex-wrap gap-3">
            {onNavigate && (
              <button
                type="button"
                onClick={() => onNavigate(getRouteForRole(user.role))}
                className="min-h-[44px] rounded-lg bg-teal-900 px-4 text-sm font-semibold text-white hover:bg-teal-800"
              >
                Go to My Dashboard
              </button>
            )}
            <button
              type="button"
              onClick={() => {
                logout();
                onNavigate?.('/login');
              }}
              className="min-h-[44px] rounded-lg border border-slate-300 bg-white px-4 text-sm font-semibold text-slate-700 hover:bg-slate-50"
            >
              Sign Out
            </button>
          </div>
        </div>
      </main>
    );
  }

  const handleSaveQuiz = async (payload: Record<string, unknown>, existingId?: string) => {
    if (existingId) {
      await apiRequest(`/api/admin/quizzes/${existingId}`, {
        method: 'PUT',
        body: payload,
      });
      // Also persist Quiz Master assignments explicitly if supplied
      if (Array.isArray(payload.assignedQuizMasterIds)) {
        await apiRequest(`/api/admin/quizzes/${existingId}/assign-quiz-masters`, {
          method: 'PUT',
          body: { assignedQuizMasterIds: payload.assignedQuizMasterIds },
        });
      }
      setBanner({ type: 'success', text: 'Quiz event updated successfully.' });
    } else {
      await apiRequest('/api/admin/quizzes', {
        method: 'POST',
        body: payload,
      });
      setBanner({ type: 'success', text: 'Quiz event created successfully.' });
    }
    await Promise.all([loadAllData(), refreshStatus()]);
  };

  const handleStatusChange = async (quiz: QuizEvent, status: QuizEvent['status'], registrationOpen?: boolean) => {
    try {
      await apiRequest(`/api/admin/quizzes/${quiz.id}`, {
        method: 'PUT',
        body: { status, registrationOpen: registrationOpen ?? quiz.registrationOpen },
      });
      setBanner({ type: 'success', text: `Updated "${quiz.title}" status to ${status}.` });
      await Promise.all([loadAllData(), refreshStatus()]);
    } catch (err) {
      setBanner({ type: 'error', text: err instanceof Error ? err.message : 'Status update failed.' });
    }
  };

  const handleDeleteQuiz = async (quiz: QuizEvent) => {
    try {
      await apiRequest(`/api/admin/quizzes/${quiz.id}`, { method: 'DELETE' });
      setBanner({ type: 'success', text: `Deleted event "${quiz.title}".` });
      await Promise.all([loadAllData(), refreshStatus()]);
    } catch (err) {
      setBanner({ type: 'error', text: err instanceof Error ? err.message : 'Delete failed.' });
    }
  };

  const handleCreateQuizMaster = async (e: React.FormEvent) => {
    e.preventDefault();
    setCreatingQm(true);
    setBanner(null);
    try {
      await apiRequest('/api/admin/quiz-masters', {
        method: 'POST',
        body: {
          fullName: qmName,
          email: qmEmail,
          password: qmPassword,
          organization: qmOrg,
          designation: qmDesignation,
        },
      });
      setQmName('');
      setQmEmail('');
      setQmPassword('');
      setQmOrg('');
      setBanner({ type: 'success', text: 'Quiz Master account created successfully.' });
      await loadAllData();
    } catch (err) {
      setBanner({
        type: 'error',
        text: err instanceof ApiError ? err.message : 'Failed to create Quiz Master.',
      });
    } finally {
      setCreatingQm(false);
    }
  };

  const handleToggleQmAssignment = async (quiz: QuizEvent, qmId: string) => {
    const nextIds = quiz.assignedQuizMasterIds.includes(qmId)
      ? quiz.assignedQuizMasterIds.filter((id) => id !== qmId)
      : [...quiz.assignedQuizMasterIds, qmId];

    try {
      await apiRequest(`/api/admin/quizzes/${quiz.id}/assign-quiz-masters`, {
        method: 'PUT',
        body: { assignedQuizMasterIds: nextIds },
      });
      setBanner({ type: 'success', text: `Updated Quiz Master assignments for "${quiz.title}".` });
      await loadAllData();
    } catch (err) {
      setBanner({
        type: 'error',
        text: err instanceof Error ? err.message : 'Failed to update assignment.',
      });
    }
  };

  const handleExportCsv = async () => {
    try {
      const url = regQuizFilter
        ? `/api/admin/registrations/export.csv?quizId=${encodeURIComponent(regQuizFilter)}`
        : '/api/admin/registrations/export.csv';
      await downloadAuthenticatedCsv(url, 'imamsn-2026-registrations.csv');
      setBanner({ type: 'success', text: 'Registrations exported to CSV.' });
    } catch (err) {
      setBanner({ type: 'error', text: err instanceof Error ? err.message : 'CSV export failed.' });
    }
  };

  const handleResultDecision = async (quizId: string, decision: 'APPROVE' | 'REJECT') => {
    try {
      await apiRequest(`/api/admin/reports/${quizId}/decision`, {
        method: 'POST',
        body: {
          decision,
          notes: rejectNotesByQuiz[quizId] ?? '',
        },
      });
      setBanner({
        type: 'success',
        text:
          decision === 'APPROVE'
            ? 'Results approved and published to participants.'
            : 'Results rejected and returned to Quiz Master for review.',
      });
      await loadAllData();
    } catch (err) {
      setBanner({ type: 'error', text: err instanceof Error ? err.message : 'Decision failed.' });
    }
  };

  const filteredRegistrations = registrations.filter((r) => {
    if (regQuizFilter && r.quizId !== regQuizFilter) return false;
    if (!regSearch.trim()) return true;
    const q = regSearch.toLowerCase();
    return (
      r.fullName.toLowerCase().includes(q) ||
      r.participantId.toLowerCase().includes(q) ||
      r.email.toLowerCase().includes(q) ||
      r.college.toLowerCase().includes(q) ||
      r.state.toLowerCase().includes(q)
    );
  });

  const filteredIntegrity = integritySummaries.filter((s) =>
    integrityQuizFilter ? s.quizId === integrityQuizFilter : true
  );

  const totalUserCount = stats?.totalUsers ?? userCounts?.total ?? directoryUsers.length;
  const tabs: Array<{ id: AdminTab; label: string }> = [
    { id: 'overview', label: 'Overview' },
    { id: 'users', label: `Users & Access (${totalUserCount})` },
    { id: 'events', label: 'Events & Flyers' },
    { id: 'quiz-masters', label: 'Quiz Masters' },
    { id: 'registrations', label: 'Registrations' },
    { id: 'oversight', label: 'Oversight & Security' },
    { id: 'approvals', label: 'Result Approval' },
    { id: 'audit', label: 'Audit Trail' },
    { id: 'docs', label: 'Documentation' },
  ];

  return (
    <main className="mx-auto w-full max-w-7xl flex-1 px-4 py-6 sm:px-6 lg:px-8 space-y-6">
      {/* Midnight Governance Header Banner */}
      <motion.section
        initial={{ opacity: 0, y: 10 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.28, ease: [0.16, 1, 0.3, 1] }}
        className="relative overflow-hidden rounded-3xl border border-slate-800 bg-[#06141f] p-6 text-white shadow-xl shadow-slate-900/10 sm:p-7"
      >
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0"
          style={{
            background:
              'radial-gradient(ellipse 65% 85% at 92% 15%, rgba(245, 158, 11, 0.2), transparent 65%), radial-gradient(ellipse 50% 80% at 8% 95%, rgba(20, 184, 166, 0.22), transparent 65%)',
          }}
        />
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-x-0 top-0 h-1 bg-gradient-to-r from-teal-400 via-sky-400 to-amber-400"
        />
        <div className="relative flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
          <div className="space-y-1">
            <p className="text-xs font-semibold text-amber-300">
              Administrator Console · {user.fullName}
            </p>
            <h1 className="font-display text-2xl font-bold tracking-tight text-white [text-wrap:balance] sm:text-3xl">
              National Council Examination Governance
            </h1>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            <button
              type="button"
              onClick={() => void loadAllData()}
              disabled={loading}
              className="inline-flex min-h-[42px] items-center gap-2 rounded-xl border border-white/20 bg-white/10 px-3.5 text-xs font-semibold text-white hover:bg-white/20 transition-colors whitespace-nowrap"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} aria-hidden="true" />
              Refresh
            </button>
            <button
              type="button"
              onClick={() => {
                setEditingQuiz(null);
                setEventModalOpen(true);
              }}
              className="inline-flex min-h-[42px] items-center gap-2 rounded-xl bg-gradient-to-r from-teal-400 to-cyan-400 px-4 text-xs font-bold text-slate-950 shadow-sm hover:from-teal-300 hover:to-cyan-300 transition-all whitespace-nowrap"
            >
              <Plus className="h-4 w-4" aria-hidden="true" />
              Create Quiz Event
            </button>
          </div>
        </div>
      </motion.section>

      {banner && (
        <div
          role={banner.type === 'error' ? 'alert' : 'status'}
          className={`flex items-center justify-between rounded-xl border px-4 py-3 text-xs font-medium ${
            banner.type === 'error'
              ? 'border-rose-200 bg-rose-50 text-rose-800'
              : 'border-emerald-200 bg-emerald-50 text-emerald-900'
          }`}
        >
          <span>{banner.text}</span>
          <button
            type="button"
            onClick={() => setBanner(null)}
            className="ml-4 underline hover:no-underline"
          >
            Dismiss
          </button>
        </div>
      )}

      {/* Segmented Navigation Bar with Animated Indicator */}
      <div className="flex items-center gap-1 overflow-x-auto rounded-2xl border border-slate-200 bg-white p-1.5 shadow-sm">
        {tabs.map((tab) => {
          const active = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              aria-pressed={active}
              onClick={() => setActiveTab(tab.id)}
              className={`relative min-h-[40px] whitespace-nowrap shrink-0 rounded-xl px-3.5 text-xs font-semibold transition-colors ${
                active ? 'text-white' : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              {active && (
                <motion.span
                  layoutId="adminTabIndicator"
                  transition={{ type: 'spring', stiffness: 450, damping: 35 }}
                  className="absolute inset-0 rounded-xl bg-gradient-to-r from-teal-600 to-cyan-600 shadow-sm"
                />
              )}
              <span className="relative z-10">{tab.label}</span>
            </button>
          );
        })}
      </div>

      {/* TAB: USERS & ACCESS DIRECTORY */}
      {activeTab === 'users' && (
        <UserManagementSection
          users={directoryUsers}
          counts={userCounts}
          hasMore={usersHasMore}
          loadingList={usersLoading}
          loadingMore={usersLoadingMore}
          roleFilter={usersRoleFilter}
          statusFilter={usersStatusFilter}
          onFilterChange={(nextRole, nextStatus) => {
            setUsersRoleFilter(nextRole);
            setUsersStatusFilter(nextStatus);
            void loadUsersPage({ reset: true, role: nextRole, status: nextStatus });
          }}
          onLoadMore={async () => {
            await loadUsersPage({ reset: false });
          }}
          currentUserId={user.id}
          onChanged={async () => {
            await Promise.all([loadAllData(), refreshStatus()]);
          }}
          onFeedback={(type, text) => setBanner({ type, text })}
        />
      )}

      {/* TAB: ADMIN DOCUMENTATION */}
      {activeTab === 'docs' && <DocsPage embedded />}

      {/* TAB 1: OVERVIEW */}
      {activeTab === 'overview' && (
        <section className="space-y-6">
          <div className="grid grid-cols-2 gap-4 sm:grid-cols-4 lg:grid-cols-7">
            {[
              { label: 'Total Quizzes', value: stats?.totalQuizzes ?? 0, border: 'border-indigo-200/80', text: 'text-indigo-700', bar: 'from-indigo-500 to-sky-500' },
              { label: 'Upcoming Quizzes', value: stats?.upcomingQuizzes ?? 0, border: 'border-sky-200/80', text: 'text-sky-700', bar: 'from-sky-500 to-cyan-500' },
              { label: 'Active Quizzes', value: stats?.activeQuizzes ?? 0, border: 'border-rose-200/80', text: 'text-rose-600', bar: 'from-rose-500 to-orange-500' },
              { label: 'Completed Quizzes', value: stats?.completedQuizzes ?? 0, border: 'border-emerald-200/80', text: 'text-emerald-700', bar: 'from-emerald-500 to-teal-500' },
              { label: 'Registered Participants', value: stats?.registeredParticipants ?? 0, border: 'border-teal-200/80', text: 'text-teal-700', bar: 'from-teal-500 to-cyan-500' },
              { label: 'Under Preparation', value: stats?.quizzesUnderPreparation ?? 0, border: 'border-cyan-200/80', text: 'text-cyan-700', bar: 'from-cyan-500 to-sky-500' },
              { label: 'Results Awaiting Approval', value: stats?.resultsAwaitingApproval ?? 0, border: 'border-amber-200/80', text: 'text-amber-700', bar: 'from-amber-500 to-orange-500' },
            ].map((metric) => (
              <div
                key={metric.label}
                className={`relative overflow-hidden rounded-2xl border ${metric.border} bg-white p-4 shadow-sm`}
              >
                <div aria-hidden="true" className={`absolute inset-x-0 top-0 h-0.5 bg-gradient-to-r ${metric.bar}`} />
                <p className="text-xs font-medium text-slate-500">{metric.label}</p>
                <p className={`mt-2 font-mono text-2xl font-bold tabular-nums ${metric.text}`}>
                  {metric.value}
                </p>
              </div>
            ))}
          </div>

          {quizzes.length === 0 ? (
            <EmptyState
              title="No quizzes created yet"
              description="Create your first IMA MSN National Council 2026 quiz event, attach an external flyer link, and assign a Quiz Master to begin."
              actionLabel="Create First Quiz Event"
              onAction={() => {
                setEditingQuiz(null);
                setEventModalOpen(true);
              }}
            />
          ) : (
            <div className="rounded-xl border border-slate-200 bg-white overflow-hidden">
              <div className="border-b border-slate-200 px-5 py-3.5">
                <h2 className="font-display text-sm font-semibold text-slate-900">
                  Recent Examination Events
                </h2>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="border-b border-slate-200 bg-slate-50 text-slate-600">
                    <tr>
                      <th className="px-4 py-3 font-semibold">Event Title</th>
                      <th className="px-4 py-3 font-semibold">Status</th>
                      <th className="px-4 py-3 font-semibold text-right">Questions</th>
                      <th className="px-4 py-3 font-semibold text-right">Registrations</th>
                      <th className="px-4 py-3 font-semibold text-right">Submissions</th>
                      <th className="px-4 py-3 font-semibold">Results</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {quizzes.map((q) => (
                      <tr key={q.id} className="hover:bg-slate-50/70">
                        <td className="px-4 py-3 font-medium text-slate-900">{q.title}</td>
                        <td className="px-4 py-3 text-slate-700">{q.status}</td>
                        <td className="px-4 py-3 text-right font-mono tabular-nums">
                          {q.questionCount}
                        </td>
                        <td className="px-4 py-3 text-right font-mono tabular-nums">
                          {q.registrationCount} / {q.participantCapacity}
                        </td>
                        <td className="px-4 py-3 text-right font-mono tabular-nums">
                          {q.submittedSessionCount}
                        </td>
                        <td className="px-4 py-3 text-slate-600">
                          {q.resultApprovalStatus.replace(/_/g, ' ')}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </section>
      )}

      {/* TAB 2: EVENTS & DYNAMIC FLYERS */}
      {activeTab === 'events' && (
        <section className="space-y-4">
          {quizzes.length === 0 ? (
            <EmptyState
              title="No quizzes created yet"
              description="Start by creating a draft or published quiz event with eligibility criteria, schedule, and an optional Google Drive or HTTPS flyer link."
              actionLabel="Create Quiz Event"
              onAction={() => {
                setEditingQuiz(null);
                setEventModalOpen(true);
              }}
            />
          ) : (
            <div className="grid grid-cols-1 gap-5 md:grid-cols-2">
              {quizzes.map((quiz) => (
                <article
                  key={quiz.id}
                  className="flex flex-col overflow-hidden rounded-xl border border-slate-200 bg-white"
                >
                  <FlyerImage
                    flyer={quiz.flyer}
                    title={quiz.title}
                    category={quiz.category}
                    className="aspect-[16/9]"
                  />
                  <div className="flex flex-1 flex-col justify-between p-5 space-y-4">
                    <div className="space-y-2">
                      <div className="text-xs text-slate-500">
                        <span>{quiz.status}</span>
                        <span aria-hidden="true"> · </span>
                        <span>{quiz.competitionScope.replace(/_/g, ' ')}</span>
                        <span aria-hidden="true"> · </span>
                        <span className="font-mono tabular-nums">{quiz.durationMinutes} min</span>
                      </div>
                      <h3 className="font-display text-base font-bold text-slate-900">
                        {quiz.title}
                      </h3>
                      {quiz.shortDescription && (
                        <p className="text-sm text-slate-600 line-clamp-2">
                          {quiz.shortDescription}
                        </p>
                      )}
                      <div className="grid grid-cols-3 gap-2 pt-2 text-xs text-slate-600 border-t border-slate-100">
                        <div>
                          <span className="text-slate-400 block">Questions</span>
                          <span className="font-mono font-semibold text-slate-900 tabular-nums">
                            {quiz.questionCount}
                          </span>
                        </div>
                        <div>
                          <span className="text-slate-400 block">Registered</span>
                          <span className="font-mono font-semibold text-slate-900 tabular-nums">
                            {quiz.registrationCount}/{quiz.participantCapacity}
                          </span>
                        </div>
                        <div>
                          <span className="text-slate-400 block">Quiz Masters</span>
                          <span className="font-mono font-semibold text-slate-900 tabular-nums">
                            {quiz.assignedQuizMasterIds.length}
                          </span>
                        </div>
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-2 pt-3 border-t border-slate-100">
                      <button
                        type="button"
                        onClick={() => {
                          setEditingQuiz(quiz);
                          setEventModalOpen(true);
                        }}
                        className="inline-flex min-h-[38px] items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 text-xs font-semibold text-slate-800 hover:bg-slate-50"
                      >
                        <Edit3 className="h-3.5 w-3.5" aria-hidden="true" />
                        Edit / Flyer
                      </button>

                      {quiz.status === 'DRAFT' || quiz.status === 'PREPARATION' || quiz.status === 'ARCHIVED' ? (
                        <button
                          type="button"
                          onClick={() => void handleStatusChange(quiz, 'PUBLISHED', true)}
                          className="min-h-[38px] rounded-lg bg-teal-900 px-3 text-xs font-semibold text-white hover:bg-teal-800"
                        >
                          Publish
                        </button>
                      ) : quiz.status === 'PUBLISHED' || quiz.status === 'READY' ? (
                        <button
                          type="button"
                          onClick={() => void handleStatusChange(quiz, 'DRAFT', false)}
                          className="min-h-[38px] rounded-lg border border-slate-300 bg-white px-3 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                        >
                          Unpublish
                        </button>
                      ) : null}

                      {quiz.status !== 'ARCHIVED' && (
                        <button
                          type="button"
                          onClick={() => void handleStatusChange(quiz, 'ARCHIVED', false)}
                          className="min-h-[38px] rounded-lg border border-slate-300 bg-white px-3 text-xs font-medium text-slate-600 hover:bg-slate-50"
                        >
                          Archive
                        </button>
                      )}

                      <button
                        type="button"
                        onClick={() => void handleDeleteQuiz(quiz)}
                        aria-label={`Delete ${quiz.title}`}
                        className="ml-auto inline-flex min-h-[38px] items-center gap-1 rounded-lg border border-red-200 bg-white px-3 text-xs font-medium text-red-700 hover:bg-red-50"
                      >
                        <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                        Delete
                      </button>
                    </div>
                  </div>
                </article>
              ))}
            </div>
          )}
        </section>
      )}

      {/* TAB 3: QUIZ MASTERS & EVENT ASSIGNMENTS */}
      {activeTab === 'quiz-masters' && (
        <section className="grid grid-cols-1 gap-6 lg:grid-cols-3">
          <div className="rounded-xl border border-slate-200 bg-white p-5">
            <div className="flex items-center gap-2 text-teal-900">
              <UserPlus className="h-4 w-4" aria-hidden="true" />
              <h2 className="font-display text-base font-semibold text-slate-900">
                Create Quiz Master Account
              </h2>
            </div>
            <p className="mt-1 text-xs text-slate-600">
              Quiz Masters can only access examinations explicitly assigned to them below.
            </p>
            <form onSubmit={handleCreateQuizMaster} className="mt-4 space-y-3">
              <div>
                <label htmlFor="qm-name" className="block text-xs font-semibold text-slate-700">
                  Full Name *
                </label>
                <input
                  id="qm-name"
                  type="text"
                  required
                  value={qmName}
                  onChange={(e) => setQmName(e.target.value)}
                  className="mt-1 w-full min-h-[42px] rounded-lg border border-slate-300 px-3 text-sm"
                />
              </div>
              <div>
                <label htmlFor="qm-email" className="block text-xs font-semibold text-slate-700">
                  Email Address *
                </label>
                <input
                  id="qm-email"
                  type="email"
                  required
                  value={qmEmail}
                  onChange={(e) => setQmEmail(e.target.value)}
                  className="mt-1 w-full min-h-[42px] rounded-lg border border-slate-300 px-3 text-sm"
                />
              </div>
              <div>
                <label htmlFor="qm-pass" className="block text-xs font-semibold text-slate-700">
                  Initial Password (min 8 chars) *
                </label>
                <input
                  id="qm-pass"
                  type="password"
                  required
                  minLength={8}
                  value={qmPassword}
                  onChange={(e) => setQmPassword(e.target.value)}
                  className="mt-1 w-full min-h-[42px] rounded-lg border border-slate-300 px-3 text-sm"
                />
              </div>
              <div>
                <label htmlFor="qm-org" className="block text-xs font-semibold text-slate-700">
                  Institution / Committee
                </label>
                <input
                  id="qm-org"
                  type="text"
                  value={qmOrg}
                  onChange={(e) => setQmOrg(e.target.value)}
                  className="mt-1 w-full min-h-[42px] rounded-lg border border-slate-300 px-3 text-sm"
                />
              </div>
              <div>
                <label htmlFor="qm-desig" className="block text-xs font-semibold text-slate-700">
                  Designation
                </label>
                <input
                  id="qm-desig"
                  type="text"
                  value={qmDesignation}
                  onChange={(e) => setQmDesignation(e.target.value)}
                  className="mt-1 w-full min-h-[42px] rounded-lg border border-slate-300 px-3 text-sm"
                />
              </div>
              <button
                type="submit"
                disabled={creatingQm}
                className="w-full min-h-[44px] rounded-lg bg-teal-900 px-4 text-sm font-semibold text-white hover:bg-teal-800 disabled:opacity-60"
              >
                {creatingQm ? 'Creating...' : 'Create Quiz Master'}
              </button>
            </form>
          </div>

          <div className="lg:col-span-2 space-y-5">
            <div className="rounded-xl border border-slate-200 bg-white overflow-hidden">
              <div className="border-b border-slate-200 px-5 py-3.5">
                <h2 className="font-display text-sm font-semibold text-slate-900">
                  Registered Quiz Masters ({quizMasters.length})
                </h2>
              </div>
              {quizMasters.length === 0 ? (
                <div className="p-6 text-sm text-slate-500">
                  No Quiz Masters have been added yet.
                </div>
              ) : (
                <div className="divide-y divide-slate-100">
                  {quizMasters.map((qm) => (
                    <div
                      key={qm.id}
                      className="flex flex-col gap-1 px-5 py-3.5 sm:flex-row sm:items-center sm:justify-between"
                    >
                      <div>
                        <p className="text-sm font-semibold text-slate-900">{qm.fullName}</p>
                        <p className="text-xs text-slate-500">
                          {qm.email}
                          {qm.organization ? ` · ${qm.organization}` : ''}
                        </p>
                      </div>
                      <span className="font-mono text-xs text-slate-500">
                        Assigned to{' '}
                        {quizzes.filter((q) => q.assignedQuizMasterIds.includes(qm.id)).length}{' '}
                        quiz(zes)
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* Event Assignment Matrix */}
            <div className="rounded-xl border border-slate-200 bg-white overflow-hidden">
              <div className="border-b border-slate-200 px-5 py-3.5">
                <h2 className="font-display text-sm font-semibold text-slate-900">
                  Event-to-Quiz Master Assignments
                </h2>
                <p className="text-xs text-slate-500">
                  Assign, reassign, or revoke Quiz Master access per examination event.
                </p>
              </div>
              {quizzes.length === 0 || quizMasters.length === 0 ? (
                <div className="p-6 text-sm text-slate-500">
                  Create at least one Quiz Event and one Quiz Master account to manage assignments.
                </div>
              ) : (
                <div className="divide-y divide-slate-100">
                  {quizzes.map((quiz) => (
                    <div key={quiz.id} className="p-5 space-y-2.5">
                      <p className="text-sm font-semibold text-slate-900">
                        {quiz.title}{' '}
                        <span className="text-xs font-normal text-slate-500">({quiz.status})</span>
                      </p>
                      <div className="flex flex-wrap gap-2">
                        {quizMasters.map((qm) => {
                          const assigned = quiz.assignedQuizMasterIds.includes(qm.id);
                          return (
                            <button
                              key={qm.id}
                              type="button"
                              onClick={() => void handleToggleQmAssignment(quiz, qm.id)}
                              className={`min-h-[36px] rounded-lg border px-3 text-xs font-medium transition-colors ${
                                assigned
                                  ? 'border-teal-800 bg-teal-50 text-teal-900 font-semibold'
                                  : 'border-slate-300 bg-white text-slate-600 hover:bg-slate-50'
                              }`}
                            >
                              {assigned ? 'Assigned: ' : 'Assign: '}
                              {qm.fullName}
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </section>
      )}

      {/* TAB 4: REGISTRATIONS & CSV EXPORT */}
      {activeTab === 'registrations' && (
        <section className="space-y-4">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex flex-1 flex-col gap-2 sm:flex-row sm:items-center">
              <div className="relative flex-1 max-w-sm">
                <Search
                  className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400"
                  aria-hidden="true"
                />
                <input
                  type="search"
                  aria-label="Search registrations"
                  value={regSearch}
                  onChange={(e) => setRegSearch(e.target.value)}
                  placeholder="Search name, ID, college, state..."
                  className="w-full min-h-[42px] rounded-lg border border-slate-300 bg-white pl-9 pr-3 text-sm"
                />
              </div>
              <select
                aria-label="Filter registrations by quiz"
                value={regQuizFilter}
                onChange={(e) => setRegQuizFilter(e.target.value)}
                className="min-h-[42px] rounded-lg border border-slate-300 bg-white px-3 text-sm"
              >
                <option value="">All Quiz Events</option>
                {quizzes.map((q) => (
                  <option key={q.id} value={q.id}>
                    {q.title}
                  </option>
                ))}
              </select>
            </div>

            <button
              type="button"
              onClick={() => void handleExportCsv()}
              disabled={filteredRegistrations.length === 0}
              className="inline-flex min-h-[42px] items-center justify-center gap-2 rounded-lg border border-slate-300 bg-white px-4 text-xs font-semibold text-slate-800 hover:bg-slate-50 disabled:opacity-50"
            >
              <Download className="h-4 w-4" aria-hidden="true" />
              Export CSV
            </button>
          </div>

          {filteredRegistrations.length === 0 ? (
            <EmptyState
              title="No participants registered"
              description="Participant registrations will appear here once medical students register for a published quiz event."
            />
          ) : (
            <div className="rounded-xl border border-slate-200 bg-white overflow-hidden">
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="border-b border-slate-200 bg-slate-50 text-slate-600">
                    <tr>
                      <th className="px-4 py-3 font-semibold">Participant ID</th>
                      <th className="px-4 py-3 font-semibold">Full Name</th>
                      <th className="px-4 py-3 font-semibold">College / Batch</th>
                      <th className="px-4 py-3 font-semibold">State</th>
                      <th className="px-4 py-3 font-semibold">Contact</th>
                      <th className="px-4 py-3 font-semibold">Quiz Event</th>
                      <th className="px-4 py-3 font-semibold">Registered</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {filteredRegistrations.map((reg) => (
                      <tr key={reg.id} className="hover:bg-slate-50/70">
                        <td className="px-4 py-3 font-mono font-semibold text-teal-900 whitespace-nowrap">
                          {reg.participantId}
                        </td>
                        <td className="px-4 py-3 font-medium text-slate-900">{reg.fullName}</td>
                        <td className="px-4 py-3 text-slate-700">
                          {reg.college} · {reg.batchYear}
                        </td>
                        <td className="px-4 py-3 text-slate-600">{reg.state}</td>
                        <td className="px-4 py-3 text-slate-600">
                          {reg.email} · {reg.mobileNumber}
                        </td>
                        <td className="px-4 py-3 text-slate-800">{reg.quizTitle}</td>
                        <td className="px-4 py-3 font-mono text-slate-500 whitespace-nowrap tabular-nums">
                          {new Date(reg.registeredAt).toLocaleDateString()}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              {regsHasMore && !regSearch.trim() && (
                <div className="flex items-center justify-between border-t border-slate-200 bg-slate-50 px-4 py-3">
                  <span className="text-xs text-slate-500">
                    Showing {filteredRegistrations.length} registration{filteredRegistrations.length === 1 ? '' : 's'}
                  </span>
                  <button
                    type="button"
                    disabled={regsLoadingMore}
                    onClick={() => void loadRegistrationsPage({ reset: false })}
                    className="min-h-[36px] rounded-lg border border-slate-300 bg-white px-4 text-xs font-semibold text-slate-700 hover:bg-slate-100 disabled:opacity-60"
                  >
                    {regsLoadingMore ? 'Loading more...' : 'Load More Registrations'}
                  </button>
                </div>
              )}
            </div>
          )}
        </section>
      )}

      {/* TAB 5: EXAMINATION OVERSIGHT & SECURITY DASHBOARD */}
      {activeTab === 'oversight' && (
        <section className="space-y-4">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <h2 className="font-display text-base font-semibold text-slate-900">
                Quiz Integrity Monitor — Security Review Dashboard
              </h2>
              <p className="text-xs text-slate-600">
                Treat recorded signals as evidence for human review, never automatic proof of
                misconduct.
              </p>
            </div>
            <select
              aria-label="Filter integrity reports by quiz"
              value={integrityQuizFilter}
              onChange={(e) => setIntegrityQuizFilter(e.target.value)}
              className="min-h-[42px] rounded-lg border border-slate-300 bg-white px-3 text-sm"
            >
              <option value="">All Examinations</option>
              {quizzes.map((q) => (
                <option key={q.id} value={q.id}>
                  {q.title}
                </option>
              ))}
            </select>
          </div>

          {filteredIntegrity.length === 0 ? (
            <EmptyState
              title="No active or completed examination sessions"
              description="Live participant activity and browser integrity summaries will appear here once participants begin an examination."
            />
          ) : (
            <div className="rounded-xl border border-slate-200 bg-white overflow-hidden">
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="border-b border-slate-200 bg-slate-50 text-slate-600">
                    <tr>
                      <th className="px-4 py-3 font-semibold">Participant</th>
                      <th className="px-4 py-3 font-semibold">Quiz</th>
                      <th className="px-4 py-3 font-semibold text-right">Violations</th>
                      <th className="px-4 py-3 font-semibold">Categories</th>
                      <th className="px-4 py-3 font-semibold">Last Recorded Event</th>
                      <th className="px-4 py-3 font-semibold text-right">Interruption</th>
                      <th className="px-4 py-3 font-semibold">Risk Category</th>
                      <th className="px-4 py-3 font-semibold text-right">Timeline</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {filteredIntegrity.map((row) => {
                      const categories = Object.entries(row.violationCounts)
                        .map(([k, v]) => `${k.replace(/_/g, ' ')} (${v})`)
                        .join(', ');
                      const riskColor =
                        row.riskLevel === 'CRITICAL'
                          ? 'text-red-700 font-bold'
                          : row.riskLevel === 'SUSPICIOUS'
                            ? 'text-amber-800 font-semibold'
                            : row.riskLevel === 'WARNING'
                              ? 'text-amber-700 font-medium'
                              : 'text-emerald-700 font-medium';
                      return (
                        <tr key={row.sessionId} className="hover:bg-slate-50/70">
                          <td className="px-4 py-3">
                            <p className="font-semibold text-slate-900">{row.participantName}</p>
                            <p className="font-mono text-[11px] text-slate-500">
                              {row.participantId}
                            </p>
                          </td>
                          <td className="px-4 py-3 text-slate-800">{row.quizTitle}</td>
                          <td className="px-4 py-3 text-right font-mono tabular-nums font-semibold">
                            {row.totalEvents}
                          </td>
                          <td className="px-4 py-3 text-slate-600 max-w-xs truncate">
                            {categories || 'None'}
                          </td>
                          <td className="px-4 py-3 font-mono text-[11px] text-slate-600">
                            {row.lastEventType
                              ? `${row.lastEventType} · ${new Date(row.lastEventAt ?? 0).toLocaleTimeString()}`
                              : 'None'}
                          </td>
                          <td className="px-4 py-3 text-right font-mono tabular-nums">
                            {(row.totalInterruptionDurationMs / 1000).toFixed(1)}s
                          </td>
                          <td className={`px-4 py-3 ${riskColor}`}>
                            {row.riskLevel}
                            {row.flaggedForHumanReview ? ' (Review)' : ''}
                          </td>
                          <td className="px-4 py-3 text-right">
                            <button
                              type="button"
                              onClick={() => setReviewSessionId(row.sessionId)}
                              className="min-h-[34px] rounded-md border border-slate-300 bg-white px-2.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                            >
                              Inspect
                            </button>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </section>
      )}

      {/* TAB 6: RESULT APPROVAL & PUBLICATION */}
      {activeTab === 'approvals' && (
        <section className="space-y-4">
          {reports.length === 0 ? (
            <EmptyState
              title="No examination reports available"
              description="Once a Quiz Master ends an examination and prepares server-scored results, the report will appear here for Administrator review and publication."
            />
          ) : (
            <div className="space-y-5">
              {reports.map((report) => (
                <article
                  key={report.id}
                  className="rounded-xl border border-slate-200 bg-white p-5 space-y-4"
                >
                  <div className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between border-b border-slate-100 pb-4">
                    <div>
                      <p className="text-xs text-slate-500">
                        Prepared by {report.preparedByName} ·{' '}
                        {new Date(report.preparedAt).toLocaleString()}
                      </p>
                      <h3 className="font-display text-lg font-bold text-slate-900">
                        {report.quizTitle}
                      </h3>
                    </div>
                    <div className="flex flex-wrap items-center gap-3">
                      <span className="text-xs font-semibold text-slate-800">
                        Status: {report.approvalStatus.replace(/_/g, ' ')}
                      </span>
                      <button
                        type="button"
                        onClick={() => {
                          const slug =
                            report.quizTitle
                              .toLowerCase()
                              .replace(/[^a-z0-9]+/g, '-')
                              .replace(/^-+|-+$/g, '')
                              .slice(0, 48) || report.quizId;
                          void downloadAuthenticatedCsv(
                            `/api/qm/quizzes/${report.quizId}/results/export.csv`,
                            `imamsn-2026-results-${slug}.csv`
                          )
                            .then(() => setBanner({ type: 'success', text: 'Rank-wise results CSV exported.' }))
                            .catch((err) =>
                              setBanner({
                                type: 'error',
                                text: err instanceof Error ? err.message : 'CSV export failed.',
                              })
                            );
                        }}
                        className="inline-flex min-h-[36px] items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 text-xs font-semibold text-slate-700 hover:bg-slate-50 transition-colors"
                      >
                        <Download className="h-3.5 w-3.5" aria-hidden="true" />
                        Export Rank-Wise CSV
                      </button>
                    </div>
                  </div>

                  <div className="grid grid-cols-2 gap-4 sm:grid-cols-5 text-xs">
                    <div>
                      <span className="text-slate-500 block">Registered</span>
                      <span className="font-mono text-base font-bold tabular-nums">
                        {report.totalRegistered}
                      </span>
                    </div>
                    <div>
                      <span className="text-slate-500 block">Submitted</span>
                      <span className="font-mono text-base font-bold tabular-nums">
                        {report.totalSubmitted}
                      </span>
                    </div>
                    <div>
                      <span className="text-slate-500 block">Average Score</span>
                      <span className="font-mono text-base font-bold tabular-nums">
                        {report.averageScore}
                      </span>
                    </div>
                    <div>
                      <span className="text-slate-500 block">Highest Score</span>
                      <span className="font-mono text-base font-bold tabular-nums">
                        {report.highestScore}
                      </span>
                    </div>
                    <div>
                      <span className="text-slate-500 block">Flagged Sessions</span>
                      <span className="font-mono text-base font-bold tabular-nums text-amber-800">
                        {report.flaggedSessionsCount}
                      </span>
                    </div>
                  </div>

                  {/* Precomputed Leaderboard Preview */}
                  {report.leaderboard.length > 0 && (
                    <div className="overflow-x-auto rounded-lg border border-slate-200">
                      <table className="w-full text-left text-xs">
                        <thead className="border-b border-slate-200 bg-slate-50 text-slate-600">
                          <tr>
                            <th className="px-3 py-2.5 font-semibold">Rank</th>
                            <th className="px-3 py-2.5 font-semibold">Participant</th>
                            <th className="px-3 py-2.5 font-semibold">College / Batch</th>
                            <th className="px-3 py-2.5 font-semibold text-right">Score</th>
                            <th className="px-3 py-2.5 font-semibold text-right">Response Time</th>
                            <th className="px-3 py-2.5 font-semibold">Integrity</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100">
                          {report.leaderboard.slice(0, 20).map((entry) => (
                            <tr key={entry.sessionId}>
                              <td className="px-3 py-2 font-mono font-bold tabular-nums">
                                #{entry.rank}
                              </td>
                              <td className="px-3 py-2 font-medium text-slate-900">
                                {entry.participantName}{' '}
                                <span className="font-mono text-[11px] text-slate-500">
                                  ({entry.participantId})
                                </span>
                              </td>
                              <td className="px-3 py-2 text-slate-600">
                                {entry.college} · {entry.batchYear}
                              </td>
                              <td className="px-3 py-2 text-right font-mono font-semibold tabular-nums">
                                {entry.totalScore} / {entry.maxPossibleScore}
                              </td>
                              <td className="px-3 py-2 text-right font-mono tabular-nums text-slate-600">
                                {(entry.totalResponseTimeMs / 1000).toFixed(1)}s
                              </td>
                              <td className="px-3 py-2 text-slate-700">
                                {entry.integrityRiskLevel}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}

                  {report.approvalStatus === 'AWAITING_APPROVAL' && (
                    <div className="flex flex-col gap-3 border-t border-slate-100 pt-4 sm:flex-row sm:items-center sm:justify-between">
                      <input
                        type="text"
                        aria-label={`Review notes for ${report.quizTitle}`}
                        placeholder="Optional approval or rejection notes..."
                        value={rejectNotesByQuiz[report.quizId] ?? ''}
                        onChange={(e) =>
                          setRejectNotesByQuiz((prev) => ({
                            ...prev,
                            [report.quizId]: e.target.value,
                          }))
                        }
                        className="flex-1 min-h-[42px] rounded-lg border border-slate-300 px-3 text-sm"
                      />
                      <div className="flex items-center gap-2.5">
                        <button
                          type="button"
                          onClick={() => void handleResultDecision(report.quizId, 'REJECT')}
                          className="inline-flex min-h-[42px] items-center gap-1.5 rounded-lg border border-red-300 bg-white px-4 text-xs font-semibold text-red-700 hover:bg-red-50"
                        >
                          <XCircle className="h-4 w-4" aria-hidden="true" />
                          Reject Results
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleResultDecision(report.quizId, 'APPROVE')}
                          className="inline-flex min-h-[42px] items-center gap-1.5 rounded-lg bg-teal-900 px-4 text-xs font-semibold text-white hover:bg-teal-800"
                        >
                          <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
                          Approve &amp; Publish Results
                        </button>
                      </div>
                    </div>
                  )}
                </article>
              ))}
            </div>
          )}
        </section>
      )}

      {/* TAB 7: AUDIT TRAIL */}
      {activeTab === 'audit' && (
        <section>
          {auditLogs.length === 0 ? (
            <EmptyState
              title="No administrative actions recorded yet"
              description="Every event modification, flyer replacement, Quiz Master assignment, exam control, and result approval is immutably logged here."
            />
          ) : (
            <div className="rounded-xl border border-slate-200 bg-white overflow-hidden">
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="border-b border-slate-200 bg-slate-50 text-slate-600">
                    <tr>
                      <th className="px-4 py-3 font-semibold">Timestamp</th>
                      <th className="px-4 py-3 font-semibold">Action</th>
                      <th className="px-4 py-3 font-semibold">Actor</th>
                      <th className="px-4 py-3 font-semibold">Summary</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {auditLogs.map((log) => (
                      <tr key={log.id} className="hover:bg-slate-50/70">
                        <td className="px-4 py-3 font-mono text-[11px] text-slate-500 whitespace-nowrap tabular-nums">
                          {new Date(log.timestamp).toLocaleString()}
                        </td>
                        <td className="px-4 py-3 font-mono font-semibold text-slate-800 whitespace-nowrap">
                          {log.action}
                        </td>
                        <td className="px-4 py-3 text-slate-700 whitespace-nowrap">
                          {log.actorName}{' '}
                          <span className="font-mono text-[11px] text-slate-400">
                            ({log.actorId})
                          </span>
                        </td>
                        <td className="px-4 py-3 text-slate-700">{log.summary}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              {auditHasMore && (
                <div className="flex items-center justify-between border-t border-slate-200 bg-slate-50 px-4 py-3">
                  <span className="text-xs text-slate-500">
                    Showing {auditLogs.length} audit event{auditLogs.length === 1 ? '' : 's'}
                  </span>
                  <button
                    type="button"
                    disabled={auditLoadingMore}
                    onClick={() => void loadAuditLogsPage({ reset: false })}
                    className="min-h-[36px] rounded-lg border border-slate-300 bg-white px-4 text-xs font-semibold text-slate-700 hover:bg-slate-100 disabled:opacity-60"
                  >
                    {auditLoadingMore ? 'Loading more...' : 'Load More Audit Events'}
                  </button>
                </div>
              )}
            </div>
          )}
        </section>
      )}

      {eventModalOpen && (
        <EventFormModal
          initialQuiz={editingQuiz}
          quizMasters={quizMasters}
          onClose={() => setEventModalOpen(false)}
          onSave={handleSaveQuiz}
        />
      )}

      {reviewSessionId && (
        <IntegritySessionDrawer
          sessionId={reviewSessionId}
          onClose={() => setReviewSessionId(null)}
        />
      )}
    </main>
  );
}
