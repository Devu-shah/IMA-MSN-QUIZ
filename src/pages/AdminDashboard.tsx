import React, { useCallback, useEffect, useState } from 'react';
import { motion } from 'motion/react';
import {
  CheckCircle2,
  Download,
  Edit3,
  Plus,
  RefreshCw,
  Search,
  Trash2,
  UserPlus,
  XCircle,
} from 'lucide-react';
import { formatMaskedMobile } from '../../shared/mobilePii';
import type {
  AdminOverviewStats,
  AdminUserDirectoryEntry,
  AuditLogRecord,
  IntegrityReviewStatus,
  IntegrityRiskCategory,
  IntegritySummary,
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
import { ApiError } from '../lib/api';
import {
  assignQuizMasters,
  createAdminUser,
  createQuizEvent,
  decideAdminQuizReport,
  deleteQuizEvent,
  exportAdminRegistrationsCsv,
  getAdminOverviewStats,
  listAdminAuditLogsPage,
  listAdminQuizReportsPage,
  listAdminQuizzes,
  listAdminRegistrationsPage,
  listAdminUsersPage,
  listQuizMasters,
  updateQuizEvent,
} from '../services/adminService';
import {
  exportIntegrityReportCsv,
  listAdminIntegritySummariesPage,
} from '../services/integrityService';
import { exportQuizResultsCsv } from '../services/quizCatalogService';
import { AppealsManagementPanel } from '../components/admin/AppealsManagementPanel';
import { ContactInquiriesPanel } from '../components/admin/ContactInquiriesPanel';
import { EventFormModal } from '../components/admin/EventFormModal';
import { IntegritySessionDrawer } from '../components/admin/IntegritySessionDrawer';
import { TeamManagementPanel } from '../components/admin/TeamManagementPanel';
import { UserManagementSection } from '../components/admin/UserManagementSection';
import { EmptyState } from '../components/common/EmptyState';
import { FlyerImage } from '../components/common/FlyerImage';

type AdminTab =
  | 'overview'
  | 'users'
  | 'events'
  | 'quiz-masters'
  | 'registrations'
  | 'oversight'
  | 'approvals'
  | 'team'
  | 'inquiries'
  | 'audit';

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
  const [integrityNextCursor, setIntegrityNextCursor] = useState<string | null>(null);
  const [integrityHasMore, setIntegrityHasMore] = useState(false);
  const [integrityLoadingMore, setIntegrityLoadingMore] = useState(false);
  const [integrityLoaded, setIntegrityLoaded] = useState(false);

  const [reports, setReports] = useState<QuizReportRecord[]>([]);
  const [reportsNextCursor, setReportsNextCursor] = useState<string | null>(null);
  const [reportsHasMore, setReportsHasMore] = useState(false);
  const [reportsLoadingMore, setReportsLoadingMore] = useState(false);
  const [reportsLoaded, setReportsLoaded] = useState(false);

  const [auditLogs, setAuditLogs] = useState<AuditLogRecord[]>([]);
  const [auditNextCursor, setAuditNextCursor] = useState<string | null>(null);
  const [auditHasMore, setAuditHasMore] = useState(false);
  const [auditLoadingMore, setAuditLoadingMore] = useState(false);
  const [auditLoaded, setAuditLoaded] = useState(false);

  const [eventModalOpen, setEventModalOpen] = useState(false);
  const [editingQuiz, setEditingQuiz] = useState<QuizEvent | null>(null);
  const [regSearch, setRegSearch] = useState('');
  const [regQuizFilter, setRegQuizFilter] = useState('');
  const [integrityQuizFilter, setIntegrityQuizFilter] = useState('');
  const [integritySearch, setIntegritySearch] = useState('');
  const [integrityRiskFilter, setIntegrityRiskFilter] = useState<'ALL' | IntegrityRiskCategory>('ALL');
  const [integrityReviewFilter, setIntegrityReviewFilter] = useState<'ALL' | IntegrityReviewStatus>('ALL');
  const [reviewSessionId, setReviewSessionId] = useState<string | null>(null);
  const [rejectNotesByQuiz, setRejectNotesByQuiz] = useState<Record<string, string>>({});

  const [qmName, setQmName] = useState('');
  const [qmEmail, setQmEmail] = useState('');
  const [qmPassword, setQmPassword] = useState('');
  const [qmOrg, setQmOrg] = useState('');
  const [qmDesignation, setQmDesignation] = useState('Quiz Master');
  const [creatingQm, setCreatingQm] = useState(false);

  const loadCoreData = useCallback(async (forceRefresh = false) => {
    if (!user || user.role !== 'ADMIN') return;
    setLoading(true);
    try {
      const [qz, qms] = await Promise.all([
        listAdminQuizzes(),
        listQuizMasters({ forceRefresh }),
      ]);
      const ov = await getAdminOverviewStats(qz, { forceRefresh });
      setQuizzes(qz);
      setQuizMasters(qms);
      setStats(ov);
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
        const data = await listAdminUsersPage({
          limit: 25,
          role: role !== 'ALL' ? role : undefined,
          status: status !== 'ALL' ? status : undefined,
          cursor,
        });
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
        const data = await listAdminRegistrationsPage({
          limit: 50,
          quizId: quizId || undefined,
          search: search.trim() || undefined,
          cursor,
        });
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

  const loadIntegrity = useCallback(
    async (
      quizIdOverride?: string,
      opts?: { reset?: boolean; cursorOverride?: string | null }
    ) => {
      if (!user || user.role !== 'ADMIN') return;
      const targetQuizId = quizIdOverride !== undefined ? quizIdOverride : integrityQuizFilter;
      const reset = opts?.reset ?? true;
      const cursor = reset ? null : (opts?.cursorOverride ?? integrityNextCursor);
      if (!reset && (!cursor || targetQuizId)) return;

      if (reset) setLoading(true);
      else setIntegrityLoadingMore(true);

      try {
        const page = await listAdminIntegritySummariesPage({
          quizId: targetQuizId || undefined,
          quizLimit: 5,
          quizCursor: cursor,
        });
        setIntegrityNextCursor(page.nextCursor);
        setIntegrityHasMore(page.hasMore);
        setIntegrityLoaded(true);
        setIntegritySummaries((prev) => {
          if (reset) return page.items;
          const seen = new Set(prev.map((s) => s.sessionId));
          const merged = [...prev, ...page.items.filter((s) => !seen.has(s.sessionId))];
          return merged.sort(
            (a, b) => b.riskScore - a.riskScore || (b.lastEventAt ?? 0) - (a.lastEventAt ?? 0)
          );
        });
      } catch (err) {
        setBanner({
          type: 'error',
          text: err instanceof ApiError ? err.message : 'Failed to load integrity reports.',
        });
      } finally {
        setLoading(false);
        setIntegrityLoadingMore(false);
      }
    },
    [user, integrityQuizFilter, integrityNextCursor]
  );

  const loadReportsPage = useCallback(
    async (opts?: { reset?: boolean; cursorOverride?: string | null }) => {
      if (!user || user.role !== 'ADMIN') return;
      const reset = opts?.reset ?? true;
      const cursor = reset ? null : (opts?.cursorOverride ?? reportsNextCursor);
      if (!reset && !cursor) return;

      if (reset) setLoading(true);
      else setReportsLoadingMore(true);

      try {
        const data = await listAdminQuizReportsPage({
          limit: 20,
          cursor,
        });
        setReportsNextCursor(data.nextCursor);
        setReportsHasMore(data.hasMore);
        setReportsLoaded(true);
        setReports((prev) => {
          if (reset) return data.items;
          const seen = new Set(prev.map((r) => r.id));
          return [...prev, ...data.items.filter((r) => !seen.has(r.id))];
        });
      } catch (err) {
        setBanner({
          type: 'error',
          text: err instanceof ApiError ? err.message : 'Failed to load quiz reports.',
        });
      } finally {
        setLoading(false);
        setReportsLoadingMore(false);
      }
    },
    [user, reportsNextCursor]
  );

  const loadAuditLogsPage = useCallback(
    async (opts?: { reset?: boolean; cursorOverride?: string | null }) => {
      if (!user || user.role !== 'ADMIN') return;
      const reset = opts?.reset ?? true;
      const cursor = reset ? null : (opts?.cursorOverride ?? auditNextCursor);
      if (!reset && !cursor) return;

      if (reset) setLoading(true);
      else setAuditLoadingMore(true);

      try {
        const data = await listAdminAuditLogsPage({
          limit: 50,
          cursor,
        });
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
    await loadCoreData(true);
    if (activeTab === 'users') {
      await loadUsersPage({ reset: true });
    } else if (activeTab === 'registrations') {
      await loadRegistrationsPage({ reset: true });
    } else if (activeTab === 'oversight') {
      await loadIntegrity();
    } else if (activeTab === 'approvals') {
      await loadReportsPage({ reset: true });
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
    loadReportsPage,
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
      void loadReportsPage({ reset: true });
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
    loadReportsPage,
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

  useEffect(() => {
    if (activeTab !== 'oversight' || !integrityLoaded) return;
    void loadIntegrity(integrityQuizFilter);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [integrityQuizFilter]);

  if (!user) {
    return null;
  }

  if (user.role !== 'ADMIN') {
    return (
      <main className="mx-auto max-w-xl flex-1 px-4 py-12">
        <div className="rounded-sm border border-rose-500/40 bg-white dark:bg-[#172329] p-6 space-y-4 shadow-sm">
          <h1 className="type-card-title uppercase text-[#111B20] dark:text-[#E8E8DE]">
            Administrator access required
          </h1>
          <p className="text-sm leading-relaxed text-[#3E4D54] dark:text-[#A6B1B6]">
            You are currently signed in as{' '}
            <strong className="text-[#111B20] dark:text-[#E8E8DE]">{user.fullName}</strong> (
            {user.role.replace('_', ' ')}). Continue to your authorized workspace or sign out.
          </p>
          <div className="flex flex-wrap gap-3">
            {onNavigate && (
              <button
                type="button"
                onClick={() => onNavigate(getRouteForRole(user.role))}
                className="min-h-[44px] rounded-sm bg-[#B9D96B] px-5 text-sm font-semibold text-[#111B20] hover:bg-[#66D6CB] transition-colors"
              >
                Go to my dashboard
              </button>
            )}
            <button
              type="button"
              onClick={() => {
                logout();
                onNavigate?.('/login');
              }}
              className="min-h-[44px] rounded-sm border border-[#111B20]/20 dark:border-[#75838A]/40 bg-[#F4F5EF] dark:bg-[#111B20] px-4 text-sm font-semibold text-[#111B20] dark:text-[#E8E8DE] hover:border-[#0F766E] dark:hover:border-[#66D6CB]"
            >
              Sign out
            </button>
          </div>
        </div>
      </main>
    );
  }

  const handleSaveQuiz = async (payload: Record<string, unknown>, existingId?: string) => {
    if (existingId) {
      await updateQuizEvent(existingId, payload, user);
      if (Array.isArray(payload.assignedQuizMasterIds)) {
        await assignQuizMasters(
          existingId,
          payload.assignedQuizMasterIds as string[],
          user
        );
      }
      setBanner({ type: 'success', text: 'Quiz event updated successfully.' });
    } else {
      await createQuizEvent(payload, user);
      setBanner({ type: 'success', text: 'Quiz event created successfully.' });
    }
    await Promise.all([loadAllData(), refreshStatus()]);
  };

  const handleStatusChange = async (
    quiz: QuizEvent,
    status: QuizEvent['status'],
    registrationOpen?: boolean
  ) => {
    try {
      await updateQuizEvent(
        quiz.id,
        { status, registrationOpen: registrationOpen ?? quiz.registrationOpen },
        user
      );
      setBanner({ type: 'success', text: `Updated "${quiz.title}" status to ${status}.` });
      await Promise.all([loadAllData(), refreshStatus()]);
    } catch (err) {
      setBanner({
        type: 'error',
        text: err instanceof Error ? err.message : 'Status update failed.',
      });
    }
  };

  const handleDeleteQuiz = async (quiz: QuizEvent) => {
    try {
      await deleteQuizEvent(quiz.id, user);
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
      await createAdminUser(
        {
          fullName: qmName,
          email: qmEmail,
          password: qmPassword,
          role: 'QUIZ_MASTER',
          organization: qmOrg,
          designation: qmDesignation,
        },
        user
      );
      setQmName('');
      setQmEmail('');
      setQmPassword('');
      setQmOrg('');
      setBanner({ type: 'success', text: 'Quiz Master account created successfully.' });
      await loadAllData();
    } catch (err) {
      setBanner({
        type: 'error',
        text: err instanceof ApiError || err instanceof Error ? err.message : 'Failed to create Quiz Master.',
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
      await assignQuizMasters(quiz.id, nextIds, user);
      setBanner({
        type: 'success',
        text: `Updated Quiz Master assignments for "${quiz.title}".`,
      });
      await loadAllData();
    } catch (err) {
      setBanner({
        type: 'error',
        text: err instanceof Error ? err.message : 'Failed to update assignment.',
      });
    }
  };

  const handleExportCsv = async (includeFullMobile = false) => {
    try {
      await exportAdminRegistrationsCsv(regQuizFilter || undefined, { includeFullMobile });
      setBanner({
        type: 'success',
        text: includeFullMobile
          ? 'Registrations exported with decrypted mobile numbers (audit logged).'
          : 'Registrations exported to CSV (mobile numbers masked).',
      });
    } catch (err) {
      setBanner({ type: 'error', text: err instanceof Error ? err.message : 'CSV export failed.' });
    }
  };

  const handleResultDecision = async (quizId: string, decision: 'APPROVE' | 'REJECT') => {
    try {
      await decideAdminQuizReport(quizId, decision, rejectNotesByQuiz[quizId] ?? '', user);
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

  const quizScopedIntegrity = integritySummaries.filter((s) =>
    integrityQuizFilter ? s.quizId === integrityQuizFilter : true
  );
  const filteredIntegrity = quizScopedIntegrity.filter((s) => {
    if (integrityRiskFilter !== 'ALL' && s.riskCategory !== integrityRiskFilter) return false;
    if (integrityReviewFilter !== 'ALL' && s.reviewStatus !== integrityReviewFilter) return false;
    if (!integritySearch.trim()) return true;
    const q = integritySearch.trim().toLowerCase();
    return (
      s.participantName.toLowerCase().includes(q) ||
      s.participantId.toLowerCase().includes(q) ||
      s.college.toLowerCase().includes(q) ||
      (s.quizTitle ?? '').toLowerCase().includes(q)
    );
  });

  const integrityMetrics = {
    registeredCount: integrityQuizFilter
      ? quizzes.find((q) => q.id === integrityQuizFilter)?.registrationCount ?? 0
      : quizzes.reduce((acc, q) => acc + (q.registrationCount ?? 0), 0) ||
        stats?.registeredParticipants ||
        0,
    activeCount: quizScopedIntegrity.filter((s) => s.sessionStatus === 'IN_PROGRESS').length,
    submittedCount: quizScopedIntegrity.filter((s) => s.sessionStatus === 'SUBMITTED').length,
    autoSubmittedCount: quizScopedIntegrity.filter((s) => s.sessionStatus === 'AUTO_SUBMITTED').length,
    flaggedCount: quizScopedIntegrity.filter(
      (s) => s.flaggedForHumanReview || s.reviewStatus === 'PENDING_REVIEW' || s.reviewStatus === 'ESCALATED'
    ).length,
    lowCount: quizScopedIntegrity.filter((s) => s.riskCategory === 'LOW').length,
    moderateCount: quizScopedIntegrity.filter((s) => s.riskCategory === 'MODERATE').length,
    highCount: quizScopedIntegrity.filter((s) => s.riskCategory === 'HIGH').length,
  };

  const totalUserCount = stats?.totalUsers ?? userCounts?.total ?? directoryUsers.length;
  const tabs: Array<{ id: AdminTab; label: string }> = [
    { id: 'overview', label: 'Overview' },
    { id: 'users', label: `Users & Access (${totalUserCount})` },
    { id: 'events', label: 'Events & Flyers' },
    { id: 'quiz-masters', label: 'Quiz Masters' },
    { id: 'registrations', label: 'Registrations' },
    { id: 'oversight', label: 'Oversight & Security' },
    { id: 'approvals', label: 'Result Approval' },
    { id: 'team', label: 'Team' },
    { id: 'inquiries', label: 'Inquiries' },
    { id: 'audit', label: 'Audit Trail' },
  ];

  const inputClass =
    'mt-1 w-full min-h-[42px] rounded-sm border border-[#111B20]/20 dark:border-[#75838A]/35 bg-[#F4F5EF] dark:bg-[#111B20] px-3 text-sm text-[#111B20] dark:text-[#E8E8DE] placeholder:text-[#5A6870] dark:placeholder:text-[#93A0A6] focus:border-[#0F766E] dark:focus:border-[#66D6CB] focus:outline-none';

  return (
    <main className="mx-auto w-full max-w-7xl flex-1 px-4 py-6 sm:px-6 lg:px-8 space-y-6">
      {/* Governance Header Banner */}
      <motion.section
        initial={{ opacity: 0, y: 10 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.28, ease: [0.16, 1, 0.3, 1] }}
        className="relative overflow-hidden rounded-sm border border-[#111B20]/15 dark:border-[#75838A]/30 bg-white dark:bg-[#0C1317] p-6 sm:p-7 shadow-sm"
      >
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-x-0 top-0 h-[2px] bg-[#3F6212] dark:bg-[#B9D96B]"
        />
        <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
          <div className="space-y-1.5">
            <p className="type-eyebrow text-[#3F6212] dark:text-[#B9D96B]">
              Administrator console · {user.fullName}
            </p>
            <h1 className="type-page-title text-[#111B20] dark:text-[#E8E8DE]">
              National council examination governance
            </h1>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            <button
              type="button"
              onClick={() => void loadAllData()}
              disabled={loading}
              className="inline-flex min-h-[42px] items-center gap-2 rounded-sm border border-[#111B20]/20 dark:border-[#75838A]/40 bg-[#F4F5EF] dark:bg-[#172329] px-3.5 text-sm font-semibold text-[#111B20] dark:text-[#E8E8DE] hover:border-[#0F766E] dark:hover:border-[#66D6CB] hover:text-[#0F766E] dark:hover:text-[#66D6CB] transition-colors whitespace-nowrap"
            >
              <RefreshCw
                className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`}
                aria-hidden="true"
              />
              Refresh
            </button>
            <button
              type="button"
              onClick={() => {
                setEditingQuiz(null);
                setEventModalOpen(true);
              }}
              className="inline-flex min-h-[42px] items-center gap-2 rounded-sm bg-[#B9D96B] px-4 text-sm font-semibold text-[#111B20] hover:bg-[#66D6CB] transition-colors whitespace-nowrap"
            >
              <Plus className="h-4 w-4" aria-hidden="true" />
              Create quiz event
            </button>
          </div>
        </div>
      </motion.section>

      {banner && (
        <div
          role={banner.type === 'error' ? 'alert' : 'status'}
          className={`flex items-center justify-between rounded-sm border px-4 py-3 text-xs font-medium ${
            banner.type === 'error'
              ? 'border-rose-500/40 bg-rose-50 text-rose-800 dark:bg-rose-950/35 dark:text-rose-200'
              : 'border-[#3F6212]/40 bg-[#B9D96B]/20 text-[#3F6212] dark:border-[#B9D96B]/40 dark:bg-[#172329] dark:text-[#B9D96B]'
          }`}
        >
          <span>{banner.text}</span>
          <button
            type="button"
            onClick={() => setBanner(null)}
            className="ml-4 font-semibold underline hover:no-underline"
          >
            Dismiss
          </button>
        </div>
      )}

      {/* Segmented Navigation Bar */}
      <div className="flex items-center gap-1 overflow-x-auto rounded-sm border border-[#111B20]/15 dark:border-[#75838A]/30 bg-[#EAECE4] dark:bg-[#0C1317] p-1.5">
        {tabs.map((tab) => {
          const active = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              aria-pressed={active}
              onClick={() => setActiveTab(tab.id)}
              className={`relative min-h-[40px] whitespace-nowrap shrink-0 rounded-sm px-3.5 text-sm font-semibold transition-colors ${
                active
                  ? 'text-[#111B20]'
                  : 'text-[#3E4D54] dark:text-[#A6B1B6] hover:text-[#111B20] dark:hover:text-[#E8E8DE]'
              }`}
            >
              {active && (
                <motion.span
                  layoutId="adminTabIndicator"
                  transition={{ type: 'spring', stiffness: 450, damping: 35 }}
                  className="absolute inset-0 rounded-sm bg-[#B9D96B]"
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

      {/* TAB: IMA & IMA MSN TEAM MANAGEMENT */}
      {activeTab === 'team' && (
        <TeamManagementPanel
          actor={user}
          onFeedback={(type, text) => setBanner({ type, text })}
        />
      )}

      {/* TAB: CONTACT US INQUIRIES */}
      {activeTab === 'inquiries' && (
        <ContactInquiriesPanel
          onFeedback={(type, text) => setBanner({ type, text })}
        />
      )}

      {/* TAB 1: OVERVIEW */}
      {activeTab === 'overview' && (
        <section className="space-y-6">
          <div className="grid grid-cols-2 gap-px rounded-sm border border-[#111B20]/15 dark:border-[#75838A]/30 bg-[#111B20]/15 dark:bg-[#75838A]/25 sm:grid-cols-4 lg:grid-cols-7">
            {[
              { label: 'Total quizzes', value: stats?.totalQuizzes ?? 0, text: 'text-[#111B20] dark:text-[#E8E8DE]' },
              { label: 'Upcoming', value: stats?.upcomingQuizzes ?? 0, text: 'text-[#0F766E] dark:text-[#66D6CB]' },
              { label: 'Active live', value: stats?.activeQuizzes ?? 0, text: 'text-rose-600 dark:text-rose-400' },
              { label: 'Completed', value: stats?.completedQuizzes ?? 0, text: 'text-[#3F6212] dark:text-[#B9D96B]' },
              { label: 'Participants', value: stats?.registeredParticipants ?? 0, text: 'text-[#0F766E] dark:text-[#66D6CB]' },
              { label: 'Preparation', value: stats?.quizzesUnderPreparation ?? 0, text: 'text-[#3E4D54] dark:text-[#A6B1B6]' },
              { label: 'Awaiting approval', value: stats?.resultsAwaitingApproval ?? 0, text: 'text-amber-700 dark:text-amber-400' },
            ].map((metric) => (
              <div key={metric.label} className="bg-white dark:bg-[#172329] p-4">
                <p className="text-xs font-medium text-[#5A6870] dark:text-[#93A0A6]">
                  {metric.label}
                </p>
                <p className={`mt-2 type-stat text-2xl sm:text-[1.75rem] ${metric.text}`}>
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
            <div className="rounded-sm border border-[#111B20]/15 dark:border-[#75838A]/30 bg-white dark:bg-[#172329] overflow-hidden shadow-sm">
              <div className="border-b border-[#111B20]/12 dark:border-[#75838A]/25 px-5 py-3.5">
                <h2 className="type-sub-title text-[#111B20] dark:text-[#E8E8DE]">
                  Recent examination events
                </h2>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="border-b border-[#111B20]/12 dark:border-[#75838A]/25 bg-[#EAECE4] dark:bg-[#0C1317] text-xs text-[#5A6870] dark:text-[#93A0A6]">
                    <tr>
                      <th className="px-4 py-3 font-semibold">Event Title</th>
                      <th className="px-4 py-3 font-semibold">Status</th>
                      <th className="px-4 py-3 font-semibold text-right">Questions</th>
                      <th className="px-4 py-3 font-semibold text-right">Registrations</th>
                      <th className="px-4 py-3 font-semibold text-right">Submissions</th>
                      <th className="px-4 py-3 font-semibold">Results</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#111B20]/10 dark:divide-[#75838A]/20">
                    {quizzes.map((q) => (
                      <tr key={q.id} className="hover:bg-[#F4F5EF] dark:hover:bg-[#111B20]/60">
                        <td className="px-4 py-3 font-semibold text-[#111B20] dark:text-[#E8E8DE]">{q.title}</td>
                        <td className="px-4 py-3 font-mono text-[#0F766E] dark:text-[#66D6CB]">{q.status}</td>
                        <td className="px-4 py-3 text-right font-mono tabular-nums text-[#111B20] dark:text-[#E8E8DE]">
                          {q.questionCount}
                        </td>
                        <td className="px-4 py-3 text-right font-mono tabular-nums text-[#111B20] dark:text-[#E8E8DE]">
                          {q.registrationCount} / {q.participantCapacity}
                        </td>
                        <td className="px-4 py-3 text-right font-mono tabular-nums text-[#111B20] dark:text-[#E8E8DE]">
                          {q.submittedSessionCount}
                        </td>
                        <td className="px-4 py-3 font-mono text-[#3E4D54] dark:text-[#A6B1B6]">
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
                  className="flex flex-col overflow-hidden rounded-sm border border-[#111B20]/15 dark:border-[#75838A]/30 bg-white dark:bg-[#172329] shadow-sm"
                >
                  <FlyerImage
                    flyer={quiz.flyer}
                    title={quiz.title}
                    category={quiz.category}
                    className="aspect-[16/9]"
                  />
                  <div className="flex flex-1 flex-col justify-between p-5 space-y-4">
                    <div className="space-y-2">
                      <div className="text-xs font-medium text-[#0F766E] dark:text-[#66D6CB]">
                        <span>{quiz.status}</span>
                        <span aria-hidden="true" className="text-[#5A6870] dark:text-[#93A0A6]"> · </span>
                        <span className="text-[#3E4D54] dark:text-[#A6B1B6]">
                          {quiz.competitionScope.replace(/_/g, ' ')}
                        </span>
                        <span aria-hidden="true" className="text-[#5A6870] dark:text-[#93A0A6]"> · </span>
                        <span className="font-mono tabular-nums text-[#3F6212] dark:text-[#B9D96B]">
                          {quiz.durationMinutes} min
                        </span>
                      </div>
                      <h3 className="type-card-title text-xl text-[#111B20] dark:text-[#E8E8DE]">
                        {quiz.title}
                      </h3>
                      {quiz.shortDescription && (
                        <p className="text-sm leading-relaxed text-[#3E4D54] dark:text-[#A6B1B6] line-clamp-2">
                          {quiz.shortDescription}
                        </p>
                      )}
                      <div className="grid grid-cols-3 gap-2 pt-3 text-xs border-t border-[#111B20]/12 dark:border-[#75838A]/25">
                        <div>
                          <span className="text-[11px] font-medium text-[#5A6870] dark:text-[#93A0A6] block">
                            Questions
                          </span>
                          <span className="font-mono font-semibold text-[#111B20] dark:text-[#E8E8DE] tabular-nums">
                            {quiz.questionCount}
                          </span>
                        </div>
                        <div>
                          <span className="text-[11px] font-medium text-[#5A6870] dark:text-[#93A0A6] block">
                            Registered
                          </span>
                          <span className="font-mono font-semibold text-[#111B20] dark:text-[#E8E8DE] tabular-nums">
                            {quiz.registrationCount}/{quiz.participantCapacity}
                          </span>
                        </div>
                        <div>
                          <span className="text-[11px] font-medium text-[#5A6870] dark:text-[#93A0A6] block">
                            Quiz masters
                          </span>
                          <span className="font-mono font-semibold text-[#0F766E] dark:text-[#66D6CB] tabular-nums">
                            {quiz.assignedQuizMasterIds.length}
                          </span>
                        </div>
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-2 pt-3 border-t border-[#111B20]/12 dark:border-[#75838A]/25">
                      <button
                        type="button"
                        onClick={() => {
                          setEditingQuiz(quiz);
                          setEventModalOpen(true);
                        }}
                        className="inline-flex min-h-[38px] items-center gap-1.5 rounded-sm border border-[#111B20]/20 dark:border-[#75838A]/40 bg-[#F4F5EF] dark:bg-[#111B20] px-3 text-xs font-semibold text-[#111B20] dark:text-[#E8E8DE] hover:border-[#0F766E] dark:hover:border-[#66D6CB] transition-colors"
                      >
                        <Edit3 className="h-3.5 w-3.5" aria-hidden="true" />
                        Edit / Flyer
                      </button>

                      {quiz.status === 'DRAFT' ||
                      quiz.status === 'PREPARATION' ||
                      quiz.status === 'ARCHIVED' ? (
                        <button
                          type="button"
                          onClick={() => void handleStatusChange(quiz, 'PUBLISHED', true)}
                          className="min-h-[38px] rounded-sm bg-[#B9D96B] px-3 text-xs font-semibold text-[#111B20] hover:bg-[#66D6CB] transition-colors"
                        >
                          Publish
                        </button>
                      ) : quiz.status === 'PUBLISHED' || quiz.status === 'READY' ? (
                        <button
                          type="button"
                          onClick={() => void handleStatusChange(quiz, 'DRAFT', false)}
                          className="min-h-[38px] rounded-sm border border-[#111B20]/20 dark:border-[#75838A]/40 bg-[#F4F5EF] dark:bg-[#111B20] px-3 text-xs font-semibold text-[#111B20] dark:text-[#E8E8DE] hover:border-[#0F766E] dark:hover:border-[#66D6CB] transition-colors"
                        >
                          Unpublish
                        </button>
                      ) : null}

                      {quiz.status !== 'ARCHIVED' && (
                        <button
                          type="button"
                          onClick={() => void handleStatusChange(quiz, 'ARCHIVED', false)}
                          className="min-h-[38px] rounded-sm border border-[#111B20]/20 dark:border-[#75838A]/35 bg-[#F4F5EF] dark:bg-[#111B20] px-3 text-xs font-medium text-[#3E4D54] dark:text-[#A6B1B6] hover:border-[#111B20] dark:hover:border-[#E8E8DE] hover:text-[#111B20] dark:hover:text-[#E8E8DE] transition-colors"
                        >
                          Archive
                        </button>
                      )}

                      <button
                        type="button"
                        onClick={() => void handleDeleteQuiz(quiz)}
                        aria-label={`Delete ${quiz.title}`}
                        className="ml-auto inline-flex min-h-[38px] items-center gap-1 rounded-sm border border-rose-500/35 bg-[#F4F5EF] dark:bg-[#111B20] px-3 text-xs font-medium text-rose-700 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/35 transition-colors"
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
          <div className="rounded-sm border border-[#111B20]/15 dark:border-[#75838A]/30 bg-white dark:bg-[#172329] p-5 self-start shadow-sm">
            <div className="flex items-center gap-2 text-[#0F766E] dark:text-[#66D6CB]">
              <UserPlus className="h-4 w-4" aria-hidden="true" />
              <h2 className="type-sub-title text-[#111B20] dark:text-[#E8E8DE]">
                Create quiz master account
              </h2>
            </div>
            <p className="mt-1 text-xs leading-relaxed text-[#5A6870] dark:text-[#93A0A6]">
              Quiz Masters can only access examinations explicitly assigned to them below.
            </p>
            <form onSubmit={handleCreateQuizMaster} className="mt-4 space-y-3">
              <div>
                <label
                  htmlFor="qm-name"
                  className="block text-xs font-semibold text-[#5A6870] dark:text-[#A6B1B6]"
                >
                  Full Name *
                </label>
                <input
                  id="qm-name"
                  type="text"
                  required
                  value={qmName}
                  onChange={(e) => setQmName(e.target.value)}
                  className={inputClass}
                />
              </div>
              <div>
                <label
                  htmlFor="qm-email"
                  className="block text-xs font-semibold text-[#5A6870] dark:text-[#A6B1B6]"
                >
                  Email Address *
                </label>
                <input
                  id="qm-email"
                  type="email"
                  required
                  value={qmEmail}
                  onChange={(e) => setQmEmail(e.target.value)}
                  className={inputClass}
                />
              </div>
              <div>
                <label
                  htmlFor="qm-pass"
                  className="block text-xs font-semibold text-[#5A6870] dark:text-[#A6B1B6]"
                >
                  Initial Password (min 8 chars) *
                </label>
                <input
                  id="qm-pass"
                  type="password"
                  required
                  minLength={8}
                  value={qmPassword}
                  onChange={(e) => setQmPassword(e.target.value)}
                  className={inputClass}
                />
              </div>
              <div>
                <label
                  htmlFor="qm-org"
                  className="block text-xs font-semibold text-[#5A6870] dark:text-[#A6B1B6]"
                >
                  Institution / Committee
                </label>
                <input
                  id="qm-org"
                  type="text"
                  value={qmOrg}
                  onChange={(e) => setQmOrg(e.target.value)}
                  className={inputClass}
                />
              </div>
              <div>
                <label
                  htmlFor="qm-desig"
                  className="block text-xs font-semibold text-[#5A6870] dark:text-[#A6B1B6]"
                >
                  Designation
                </label>
                <input
                  id="qm-desig"
                  type="text"
                  value={qmDesignation}
                  onChange={(e) => setQmDesignation(e.target.value)}
                  className={inputClass}
                />
              </div>
              <button
                type="submit"
                disabled={creatingQm}
                className="w-full min-h-[44px] rounded-sm bg-[#B9D96B] px-4 text-sm font-semibold text-[#111B20] hover:bg-[#66D6CB] disabled:opacity-60 transition-colors"
              >
                {creatingQm ? 'Creating...' : 'Create quiz master'}
              </button>
            </form>
          </div>

          <div className="lg:col-span-2 space-y-5">
            <div className="rounded-sm border border-[#111B20]/15 dark:border-[#75838A]/30 bg-white dark:bg-[#172329] overflow-hidden shadow-sm">
              <div className="border-b border-[#111B20]/12 dark:border-[#75838A]/25 px-5 py-3.5">
                <h2 className="type-sub-title text-[#111B20] dark:text-[#E8E8DE]">
                  Registered quiz masters ({quizMasters.length})
                </h2>
              </div>
              {quizMasters.length === 0 ? (
                <div className="p-6 text-sm text-[#5A6870] dark:text-[#93A0A6]">
                  No Quiz Masters have been added yet.
                </div>
              ) : (
                <div className="divide-y divide-[#111B20]/10 dark:divide-[#75838A]/20">
                  {quizMasters.map((qm) => (
                    <div
                      key={qm.id}
                      className="flex flex-col gap-1 px-5 py-3.5 sm:flex-row sm:items-center sm:justify-between"
                    >
                      <div>
                        <p className="text-sm font-semibold text-[#111B20] dark:text-[#E8E8DE]">
                          {qm.fullName}
                        </p>
                        <p className="text-xs text-[#5A6870] dark:text-[#93A0A6]">
                          {qm.email}
                          {qm.organization ? ` · ${qm.organization}` : ''}
                        </p>
                      </div>
                      <span className="font-mono text-xs text-[#0F766E] dark:text-[#66D6CB] tabular-nums">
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
            <div className="rounded-sm border border-[#111B20]/15 dark:border-[#75838A]/30 bg-white dark:bg-[#172329] overflow-hidden shadow-sm">
              <div className="border-b border-[#111B20]/12 dark:border-[#75838A]/25 px-5 py-3.5">
                <h2 className="type-sub-title text-[#111B20] dark:text-[#E8E8DE]">
                  Event-to-quiz master assignments
                </h2>
                <p className="text-xs text-[#5A6870] dark:text-[#93A0A6]">
                  Assign, reassign, or revoke Quiz Master access per examination event.
                </p>
              </div>
              {quizzes.length === 0 || quizMasters.length === 0 ? (
                <div className="p-6 text-sm text-[#5A6870] dark:text-[#93A0A6]">
                  Create at least one Quiz Event and one Quiz Master account to manage assignments.
                </div>
              ) : (
                <div className="divide-y divide-[#111B20]/10 dark:divide-[#75838A]/20">
                  {quizzes.map((quiz) => (
                    <div key={quiz.id} className="p-5 space-y-2.5">
                      <p className="text-sm font-semibold text-[#111B20] dark:text-[#E8E8DE]">
                        {quiz.title}{' '}
                        <span className="font-mono text-xs font-normal text-[#5A6870] dark:text-[#93A0A6]">
                          ({quiz.status})
                        </span>
                      </p>
                      <div className="flex flex-wrap gap-2">
                        {quizMasters.map((qm) => {
                          const assigned = quiz.assignedQuizMasterIds.includes(qm.id);
                          return (
                            <button
                              key={qm.id}
                              type="button"
                              onClick={() => void handleToggleQmAssignment(quiz, qm.id)}
                              className={`min-h-[36px] rounded-sm border px-3 text-xs font-semibold transition-colors ${
                                assigned
                                  ? 'border-[#3F6212] dark:border-[#B9D96B] bg-[#B9D96B]/20 dark:bg-[#B9D96B]/15 text-[#3F6212] dark:text-[#B9D96B]'
                                  : 'border-[#111B20]/20 dark:border-[#75838A]/35 bg-[#F4F5EF] dark:bg-[#111B20] text-[#3E4D54] dark:text-[#A6B1B6] hover:border-[#0F766E] dark:hover:border-[#66D6CB] hover:text-[#111B20] dark:hover:text-[#E8E8DE]'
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
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between rounded-sm border border-[#111B20]/15 dark:border-[#75838A]/30 bg-white dark:bg-[#172329] p-4 shadow-sm">
            <div className="flex flex-1 flex-col gap-2 sm:flex-row sm:items-center">
              <div className="relative flex-1 max-w-sm">
                <Search
                  className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[#5A6870] dark:text-[#93A0A6]"
                  aria-hidden="true"
                />
                <input
                  type="search"
                  aria-label="Search registrations"
                  value={regSearch}
                  onChange={(e) => setRegSearch(e.target.value)}
                  placeholder="Search name, ID, college, state..."
                  className="w-full min-h-[42px] rounded-sm border border-[#111B20]/20 dark:border-[#75838A]/35 bg-[#F4F5EF] dark:bg-[#111B20] pl-9 pr-3 text-sm text-[#111B20] dark:text-[#E8E8DE] placeholder:text-[#5A6870] dark:placeholder:text-[#75838A] focus:border-[#0F766E] dark:focus:border-[#66D6CB] focus:outline-none"
                />
              </div>
              <select
                aria-label="Filter registrations by quiz"
                value={regQuizFilter}
                onChange={(e) => setRegQuizFilter(e.target.value)}
                className="min-h-[42px] rounded-sm border border-[#111B20]/20 dark:border-[#75838A]/35 bg-[#F4F5EF] dark:bg-[#111B20] px-3 text-sm text-[#111B20] dark:text-[#E8E8DE] focus:border-[#0F766E] dark:focus:border-[#66D6CB] focus:outline-none"
              >
                <option value="">All Quiz Events</option>
                {quizzes.map((q) => (
                  <option key={q.id} value={q.id}>
                    {q.title}
                  </option>
                ))}
              </select>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => void handleExportCsv(false)}
                disabled={filteredRegistrations.length === 0}
                className="inline-flex min-h-[42px] items-center justify-center gap-2 rounded-sm bg-[#66D6CB] px-4 text-sm font-semibold text-[#111B20] hover:bg-[#B9D96B] disabled:opacity-50 transition-colors"
              >
                <Download className="h-4 w-4" aria-hidden="true" />
                Export CSV (Masked)
              </button>
              <button
                type="button"
                onClick={() => void handleExportCsv(true)}
                disabled={filteredRegistrations.length === 0}
                className="inline-flex min-h-[42px] items-center justify-center gap-2 rounded-sm border border-[#0F766E]/45 bg-[#F4F5EF] px-3.5 text-xs font-semibold text-[#0F766E] hover:bg-[#0F766E]/10 disabled:opacity-50 dark:border-[#66D6CB]/50 dark:bg-[#111B20] dark:text-[#66D6CB]"
              >
                <Download className="h-3.5 w-3.5" aria-hidden="true" />
                Export Full Mobile CSV
              </button>
            </div>
          </div>

          {filteredRegistrations.length === 0 ? (
            <EmptyState
              title="No participants registered"
              description="Participant registrations will appear here once medical students register for a published quiz event."
            />
          ) : (
            <div className="rounded-sm border border-[#111B20]/15 dark:border-[#75838A]/30 bg-white dark:bg-[#172329] overflow-hidden shadow-sm">
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="border-b border-[#111B20]/12 dark:border-[#75838A]/25 bg-[#EAECE4] dark:bg-[#0C1317] text-xs text-[#5A6870] dark:text-[#93A0A6]">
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
                  <tbody className="divide-y divide-[#111B20]/10 dark:divide-[#75838A]/20">
                    {filteredRegistrations.map((reg) => (
                      <tr key={reg.id} className="hover:bg-[#F4F5EF] dark:hover:bg-[#111B20]/60">
                        <td className="px-4 py-3 font-mono font-semibold text-[#0F766E] dark:text-[#66D6CB] whitespace-nowrap">
                          {reg.participantId}
                        </td>
                        <td className="px-4 py-3 font-medium text-[#111B20] dark:text-[#E8E8DE]">
                          {reg.fullName}
                        </td>
                        <td className="px-4 py-3 text-[#3E4D54] dark:text-[#A6B1B6]">
                          {reg.college} · {reg.batchYear}
                        </td>
                        <td className="px-4 py-3 text-[#3E4D54] dark:text-[#A6B1B6]">{reg.state}</td>
                        <td className="px-4 py-3 text-[#5A6870] dark:text-[#93A0A6]">
                          {reg.email} · {formatMaskedMobile(reg)}
                        </td>
                        <td className="px-4 py-3 text-[#111B20] dark:text-[#E8E8DE]">{reg.quizTitle}</td>
                        <td className="px-4 py-3 font-mono text-[#5A6870] dark:text-[#93A0A6] whitespace-nowrap tabular-nums">
                          {new Date(reg.registeredAt).toLocaleDateString()}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              {regsHasMore && !regSearch.trim() && (
                <div className="flex items-center justify-between border-t border-[#111B20]/12 dark:border-[#75838A]/25 bg-[#EAECE4] dark:bg-[#0C1317] px-4 py-3">
                  <span className="text-xs text-[#5A6870] dark:text-[#93A0A6]">
                    Showing {filteredRegistrations.length} registration
                    {filteredRegistrations.length === 1 ? '' : 's'}
                  </span>
                  <button
                    type="button"
                    disabled={regsLoadingMore}
                    onClick={() => void loadRegistrationsPage({ reset: false })}
                    className="min-h-[36px] rounded-sm border border-[#111B20]/20 dark:border-[#75838A]/40 bg-white dark:bg-[#172329] px-4 text-xs font-semibold text-[#111B20] dark:text-[#E8E8DE] hover:border-[#0F766E] dark:hover:border-[#66D6CB] disabled:opacity-60"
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
          <AppealsManagementPanel
            quizId={integrityQuizFilter || undefined}
            quizzes={quizzes}
            onResolved={() => void loadAllData()}
          />
          <div className="rounded-sm border border-[#111B20]/15 dark:border-[#75838A]/30 bg-white dark:bg-[#172329] p-4 space-y-4 shadow-sm">
            <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
              <div>
                <h2 className="type-sub-title text-[#111B20] dark:text-[#E8E8DE]">
                  Quiz integrity monitor — Security review dashboard
                </h2>
                <p className="text-xs leading-relaxed text-[#5A6870] dark:text-[#93A0A6]">
                  Treat recorded signals as structured evidence for Administrator review, never
                  automatic proof of misconduct.
                </p>
              </div>
              <button
                type="button"
                disabled={filteredIntegrity.length === 0}
                onClick={() => {
                  const selectedQuiz = quizzes.find((q) => q.id === integrityQuizFilter);
                  exportIntegrityReportCsv(filteredIntegrity, selectedQuiz?.title);
                  setBanner({ type: 'success', text: 'Security oversight report exported to CSV.' });
                }}
                className="inline-flex min-h-[40px] items-center gap-2 rounded-sm border border-[#0F766E]/45 dark:border-[#66D6CB]/50 bg-[#F4F5EF] dark:bg-[#111B20] px-3.5 text-xs font-semibold text-[#0F766E] dark:text-[#66D6CB] hover:bg-[#0F766E]/10 dark:hover:bg-[#66D6CB]/10 disabled:opacity-40 whitespace-nowrap self-start lg:self-auto"
              >
                <Download className="h-3.5 w-3.5" aria-hidden="true" />
                Export security CSV
              </button>
            </div>

            {/* Live Security & Attempt Metrics Strip */}
            <div className="grid grid-cols-2 gap-px rounded-sm border border-[#111B20]/15 dark:border-[#75838A]/30 bg-[#111B20]/15 dark:bg-[#75838A]/25 sm:grid-cols-3 lg:grid-cols-6">
              <div className="bg-[#F4F5EF] dark:bg-[#111B20] p-3">
                <p className="text-[11px] font-medium text-[#5A6870] dark:text-[#93A0A6]">
                  Registered
                </p>
                <p className="mt-1 type-stat text-xl text-[#111B20] dark:text-[#E8E8DE]">
                  {integrityMetrics.registeredCount}
                </p>
              </div>
              <div className="bg-[#F4F5EF] dark:bg-[#111B20] p-3">
                <p className="text-[11px] font-medium text-[#5A6870] dark:text-[#93A0A6]">
                  Active / in progress
                </p>
                <p className="mt-1 type-stat text-xl text-[#0F766E] dark:text-[#66D6CB]">
                  {integrityMetrics.activeCount}
                </p>
              </div>
              <div className="bg-[#F4F5EF] dark:bg-[#111B20] p-3">
                <p className="text-[11px] font-medium text-[#5A6870] dark:text-[#93A0A6]">
                  Submitted / auto
                </p>
                <p className="mt-1 type-stat text-xl text-[#3F6212] dark:text-[#B9D96B]">
                  {integrityMetrics.submittedCount} / {integrityMetrics.autoSubmittedCount}
                </p>
              </div>
              <div className="bg-[#F4F5EF] dark:bg-[#111B20] p-3">
                <p className="text-[11px] font-medium text-[#5A6870] dark:text-[#93A0A6]">
                  Flagged / review
                </p>
                <p className="mt-1 type-stat text-xl text-amber-700 dark:text-amber-300">
                  {integrityMetrics.flaggedCount}
                </p>
              </div>
              <div className="bg-[#F4F5EF] dark:bg-[#111B20] p-3">
                <p className="text-[11px] font-medium text-[#5A6870] dark:text-[#93A0A6]">
                  Low / moderate
                </p>
                <p className="mt-1 type-stat text-xl text-[#111B20] dark:text-[#E8E8DE]">
                  <span className="text-[#3F6212] dark:text-[#B9D96B]">{integrityMetrics.lowCount}</span> /{' '}
                  <span className="text-amber-700 dark:text-amber-300">{integrityMetrics.moderateCount}</span>
                </p>
              </div>
              <div className="bg-[#F4F5EF] dark:bg-[#111B20] p-3">
                <p className="text-[11px] font-medium text-[#5A6870] dark:text-[#93A0A6]">
                  High risk
                </p>
                <p className="mt-1 type-stat text-xl text-rose-600 dark:text-rose-400">
                  {integrityMetrics.highCount}
                </p>
              </div>
            </div>

            {/* Oversight Filters */}
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
              <div className="relative">
                <Search
                  className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[#5A6870] dark:text-[#93A0A6]"
                  aria-hidden="true"
                />
                <input
                  type="search"
                  aria-label="Search participant ID, name, or college"
                  value={integritySearch}
                  onChange={(e) => setIntegritySearch(e.target.value)}
                  placeholder="Search participant or college..."
                  className="w-full min-h-[40px] rounded-sm border border-[#111B20]/20 dark:border-[#75838A]/35 bg-[#F4F5EF] dark:bg-[#111B20] pl-9 pr-3 text-xs text-[#111B20] dark:text-[#E8E8DE] placeholder:text-[#5A6870] dark:placeholder:text-[#75838A] focus:border-[#0F766E] dark:focus:border-[#66D6CB] focus:outline-none"
                />
              </div>

              <select
                aria-label="Filter integrity reports by quiz"
                value={integrityQuizFilter}
                onChange={(e) => setIntegrityQuizFilter(e.target.value)}
                className="min-h-[40px] rounded-sm border border-[#111B20]/20 dark:border-[#75838A]/35 bg-[#F4F5EF] dark:bg-[#111B20] px-3 text-xs text-[#111B20] dark:text-[#E8E8DE] focus:border-[#0F766E] dark:focus:border-[#66D6CB] focus:outline-none"
              >
                <option value="">All Examinations</option>
                {quizzes.map((q) => (
                  <option key={q.id} value={q.id}>
                    {q.title}
                  </option>
                ))}
              </select>

              <select
                aria-label="Filter by risk category"
                value={integrityRiskFilter}
                onChange={(e) =>
                  setIntegrityRiskFilter(e.target.value as 'ALL' | IntegrityRiskCategory)
                }
                className="min-h-[40px] rounded-sm border border-[#111B20]/20 dark:border-[#75838A]/35 bg-[#F4F5EF] dark:bg-[#111B20] px-3 text-xs text-[#111B20] dark:text-[#E8E8DE] focus:border-[#0F766E] dark:focus:border-[#66D6CB] focus:outline-none"
              >
                <option value="ALL">All Risk Categories</option>
                <option value="HIGH">High Risk</option>
                <option value="MODERATE">Moderate Risk</option>
                <option value="LOW">Low Risk</option>
              </select>

              <select
                aria-label="Filter by Administrator review status"
                value={integrityReviewFilter}
                onChange={(e) =>
                  setIntegrityReviewFilter(e.target.value as 'ALL' | IntegrityReviewStatus)
                }
                className="min-h-[40px] rounded-sm border border-[#111B20]/20 dark:border-[#75838A]/35 bg-[#F4F5EF] dark:bg-[#111B20] px-3 text-xs text-[#111B20] dark:text-[#E8E8DE] focus:border-[#0F766E] dark:focus:border-[#66D6CB] focus:outline-none"
              >
                <option value="ALL">All Review Statuses</option>
                <option value="PENDING_REVIEW">Pending Review</option>
                <option value="CLEARED">Cleared</option>
                <option value="REVIEWED">Reviewed</option>
                <option value="ESCALATED">Escalated</option>
              </select>
            </div>
          </div>

          {filteredIntegrity.length === 0 ? (
            <EmptyState
              title="No matching examination sessions"
              description="Live participant activity, concurrent session conflicts, and integrity summaries will appear here once sessions match your active filters."
            />
          ) : (
            <div className="rounded-sm border border-[#111B20]/15 dark:border-[#75838A]/30 bg-white dark:bg-[#172329] overflow-hidden shadow-sm">
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="border-b border-[#111B20]/12 dark:border-[#75838A]/25 bg-[#EAECE4] dark:bg-[#0C1317] text-xs text-[#5A6870] dark:text-[#93A0A6]">
                    <tr>
                      <th className="px-4 py-3 font-semibold">Participant</th>
                      <th className="px-4 py-3 font-semibold">Quiz &amp; Status</th>
                      <th className="px-4 py-3 font-semibold">Start / Submit</th>
                      <th className="px-4 py-3 font-semibold text-right">Events &amp; Conflicts</th>
                      <th className="px-4 py-3 font-semibold">Risk Category &amp; Score</th>
                      <th className="px-4 py-3 font-semibold">Review Status</th>
                      <th className="px-4 py-3 font-semibold text-right">Timeline</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#111B20]/10 dark:divide-[#75838A]/20">
                    {filteredIntegrity.map((row) => {
                      const riskColor =
                        row.riskCategory === 'HIGH'
                          ? 'text-rose-600 dark:text-rose-400 font-bold'
                          : row.riskCategory === 'MODERATE'
                            ? 'text-amber-700 dark:text-amber-300 font-semibold'
                            : 'text-[#3F6212] dark:text-[#B9D96B] font-medium';
                      const reviewColor =
                        row.reviewStatus === 'ESCALATED'
                          ? 'text-rose-700 dark:text-rose-300'
                          : row.reviewStatus === 'CLEARED'
                            ? 'text-[#3F6212] dark:text-[#B9D96B]'
                            : row.reviewStatus === 'REVIEWED'
                              ? 'text-[#0F766E] dark:text-[#66D6CB]'
                              : 'text-amber-700 dark:text-amber-300';
                      return (
                        <tr key={row.sessionId} className="hover:bg-[#F4F5EF] dark:hover:bg-[#111B20]/60">
                          <td className="px-4 py-3">
                            <p className="font-semibold text-[#111B20] dark:text-[#E8E8DE]">
                              {row.participantName}
                            </p>
                            <p className="font-mono text-[11px] text-[#5A6870] dark:text-[#93A0A6]">
                              {row.participantId} · {row.college}
                            </p>
                          </td>
                          <td className="px-4 py-3">
                            <p className="text-[#111B20] dark:text-[#E8E8DE]">{row.quizTitle}</p>
                            <p className="font-mono text-[11px] text-[#5A6870] dark:text-[#93A0A6]">
                              {row.sessionStatus ?? 'SESSION'}
                            </p>
                          </td>
                          <td className="px-4 py-3 font-mono text-[11px] text-[#3E4D54] dark:text-[#A6B1B6] tabular-nums">
                            <div>
                              Start: {row.startedAt ? new Date(row.startedAt).toLocaleTimeString() : '—'}
                            </div>
                            <div>
                              End:{' '}
                              {row.submittedAt ? new Date(row.submittedAt).toLocaleTimeString() : 'Active'}
                            </div>
                          </td>
                          <td className="px-4 py-3 text-right font-mono tabular-nums text-[#111B20] dark:text-[#E8E8DE]">
                            <div>
                              {row.totalEvents} events ·{' '}
                              {(row.totalInterruptionDurationMs / 1000).toFixed(1)}s
                            </div>
                            {row.conflictCount > 0 && (
                              <div className="text-[11px] text-rose-600 dark:text-rose-300">
                                {row.conflictCount} session conflict{row.conflictCount > 1 ? 's' : ''}
                              </div>
                            )}
                          </td>
                          <td className={`px-4 py-3 font-mono tabular-nums ${riskColor}`}>
                            <div>{row.riskCategory}</div>
                            <div className="text-[11px] text-[#5A6870] dark:text-[#93A0A6]">
                              Score: {row.riskScore} ({row.riskLevel})
                            </div>
                          </td>
                          <td className={`px-4 py-3 font-mono text-[11px] font-semibold ${reviewColor}`}>
                            <div>{row.reviewStatus.replace(/_/g, ' ')}</div>
                            {row.reviewedByName && (
                              <div className="font-sans font-normal text-[#5A6870] dark:text-[#93A0A6]">
                                {row.reviewedByName}
                              </div>
                            )}
                          </td>
                          <td className="px-4 py-3 text-right">
                            <button
                              type="button"
                              onClick={() => setReviewSessionId(row.sessionId)}
                              className="min-h-[34px] rounded-sm border border-[#111B20]/20 dark:border-[#75838A]/40 bg-[#F4F5EF] dark:bg-[#111B20] px-2.5 text-xs font-semibold text-[#0F766E] dark:text-[#66D6CB] hover:border-[#0F766E] dark:hover:border-[#66D6CB] transition-colors"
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
              {integrityHasMore && !integrityQuizFilter && (
                <div className="border-t border-[#111B20]/10 dark:border-[#75838A]/20 px-4 py-3 text-center">
                  <button
                    type="button"
                    disabled={integrityLoadingMore}
                    onClick={() => void loadIntegrity('', { reset: false })}
                    className="min-h-[38px] rounded-sm border border-[#111B20]/20 dark:border-[#75838A]/40 bg-[#F4F5EF] dark:bg-[#111B20] px-4 text-xs font-semibold text-[#111B20] dark:text-[#E8E8DE] hover:border-[#0F766E] dark:hover:border-[#66D6CB] disabled:opacity-50 transition-colors"
                  >
                    {integrityLoadingMore ? 'Loading older examinations...' : 'Load older examinations'}
                  </button>
                </div>
              )}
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
                  className="rounded-sm border border-[#111B20]/15 dark:border-[#75838A]/30 bg-white dark:bg-[#172329] p-5 space-y-4 shadow-sm"
                >
                  <div className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between border-b border-[#111B20]/12 dark:border-[#75838A]/25 pb-4">
                    <div>
                      <p className="font-mono text-[11px] text-[#5A6870] dark:text-[#93A0A6]">
                        Prepared by {report.preparedByName} ·{' '}
                        {new Date(report.preparedAt).toLocaleString()}
                      </p>
                      <h3 className="type-card-title text-xl text-[#111B20] dark:text-[#E8E8DE]">
                        {report.quizTitle}
                      </h3>
                    </div>
                    <div className="flex flex-wrap items-center gap-3">
                      <span className="font-mono text-xs font-semibold text-[#3F6212] dark:text-[#B9D96B]">
                        Status: {report.approvalStatus.replace(/_/g, ' ')}
                      </span>
                      <button
                        type="button"
                        onClick={() => {
                          void exportQuizResultsCsv(report.quizId, user)
                            .then(() =>
                              setBanner({
                                type: 'success',
                                text: 'Rank-wise results CSV exported.',
                              })
                            )
                            .catch((err) =>
                              setBanner({
                                type: 'error',
                                text: err instanceof Error ? err.message : 'CSV export failed.',
                              })
                            );
                        }}
                        className="inline-flex min-h-[38px] items-center gap-1.5 rounded-sm border border-[#0F766E]/45 dark:border-[#66D6CB]/50 bg-[#F4F5EF] dark:bg-[#111B20] px-3 text-xs font-semibold text-[#0F766E] dark:text-[#66D6CB] hover:bg-[#0F766E]/10 dark:hover:bg-[#66D6CB]/10 transition-colors"
                      >
                        <Download className="h-3.5 w-3.5" aria-hidden="true" />
                        Export rank-wise CSV
                      </button>
                    </div>
                  </div>

                  <div className="grid grid-cols-2 gap-px rounded-sm border border-[#111B20]/15 dark:border-[#75838A]/25 bg-[#111B20]/15 dark:bg-[#75838A]/25 sm:grid-cols-5 text-xs">
                    <div className="bg-[#F4F5EF] dark:bg-[#111B20] p-3">
                      <span className="text-[11px] font-medium text-[#5A6870] dark:text-[#93A0A6] block">
                        Registered
                      </span>
                      <span className="type-stat text-xl text-[#111B20] dark:text-[#E8E8DE]">
                        {report.totalRegistered}
                      </span>
                    </div>
                    <div className="bg-[#F4F5EF] dark:bg-[#111B20] p-3">
                      <span className="text-[11px] font-medium text-[#5A6870] dark:text-[#93A0A6] block">
                        Submitted
                      </span>
                      <span className="type-stat text-xl text-[#0F766E] dark:text-[#66D6CB]">
                        {report.totalSubmitted}
                      </span>
                    </div>
                    <div className="bg-[#F4F5EF] dark:bg-[#111B20] p-3">
                      <span className="text-[11px] font-medium text-[#5A6870] dark:text-[#93A0A6] block">
                        Average score
                      </span>
                      <span className="type-stat text-xl text-[#111B20] dark:text-[#E8E8DE]">
                        {report.averageScore}
                      </span>
                    </div>
                    <div className="bg-[#F4F5EF] dark:bg-[#111B20] p-3">
                      <span className="text-[11px] font-medium text-[#5A6870] dark:text-[#93A0A6] block">
                        Highest score
                      </span>
                      <span className="type-stat text-xl text-[#3F6212] dark:text-[#B9D96B]">
                        {report.highestScore}
                      </span>
                    </div>
                    <div className="bg-[#F4F5EF] dark:bg-[#111B20] p-3">
                      <span className="text-[11px] font-medium text-[#5A6870] dark:text-[#93A0A6] block">
                        Flagged sessions
                      </span>
                      <span className="type-stat text-xl text-amber-700 dark:text-amber-400">
                        {report.flaggedSessionsCount}
                      </span>
                    </div>
                  </div>

                  {report.leaderboard.length > 0 && (
                    <div className="overflow-x-auto rounded-sm border border-[#111B20]/15 dark:border-[#75838A]/25">
                      <table className="w-full text-left text-xs">
                        <thead className="border-b border-[#111B20]/12 dark:border-[#75838A]/25 bg-[#EAECE4] dark:bg-[#0C1317] text-xs text-[#5A6870] dark:text-[#93A0A6]">
                          <tr>
                            <th className="px-3 py-2.5 font-semibold">Rank</th>
                            <th className="px-3 py-2.5 font-semibold">Participant</th>
                            <th className="px-3 py-2.5 font-semibold">College / Batch</th>
                            <th className="px-3 py-2.5 font-semibold text-right">Score</th>
                            <th className="px-3 py-2.5 font-semibold text-right">Response Time</th>
                            <th className="px-3 py-2.5 font-semibold">Integrity</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-[#111B20]/10 dark:divide-[#75838A]/20">
                          {report.leaderboard.slice(0, 20).map((entry) => (
                            <tr key={entry.sessionId} className="hover:bg-[#F4F5EF] dark:hover:bg-[#111B20]/60">
                              <td className="px-3 py-2 font-mono font-bold tabular-nums text-[#3F6212] dark:text-[#B9D96B]">
                                #{entry.rank}
                              </td>
                              <td className="px-3 py-2 font-medium text-[#111B20] dark:text-[#E8E8DE]">
                                {entry.participantName}{' '}
                                <span className="font-mono text-[11px] text-[#5A6870] dark:text-[#93A0A6]">
                                  ({entry.participantId})
                                </span>
                              </td>
                              <td className="px-3 py-2 text-[#3E4D54] dark:text-[#A6B1B6]">
                                {entry.college} · {entry.batchYear}
                              </td>
                              <td className="px-3 py-2 text-right font-mono font-semibold tabular-nums text-[#111B20] dark:text-[#E8E8DE]">
                                {entry.totalScore} / {entry.maxPossibleScore}
                              </td>
                              <td className="px-3 py-2 text-right font-mono tabular-nums text-[#3E4D54] dark:text-[#A6B1B6]">
                                {(entry.totalResponseTimeMs / 1000).toFixed(1)}s
                              </td>
                              <td className="px-3 py-2 font-mono text-[#111B20] dark:text-[#E8E8DE]">
                                {entry.integrityRiskLevel}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}

                  {report.approvalStatus === 'AWAITING_APPROVAL' && (
                    <div className="flex flex-col gap-3 border-t border-[#111B20]/12 dark:border-[#75838A]/25 pt-4 sm:flex-row sm:items-center sm:justify-between">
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
                        className="flex-1 min-h-[42px] rounded-sm border border-[#111B20]/20 dark:border-[#75838A]/35 bg-[#F4F5EF] dark:bg-[#111B20] px-3 text-sm text-[#111B20] dark:text-[#E8E8DE] placeholder:text-[#5A6870] dark:placeholder:text-[#75838A] focus:border-[#0F766E] dark:focus:border-[#66D6CB] focus:outline-none"
                      />
                      <div className="flex items-center gap-2.5">
                        <button
                          type="button"
                          onClick={() => void handleResultDecision(report.quizId, 'REJECT')}
                          className="inline-flex min-h-[42px] items-center gap-1.5 rounded-sm border border-rose-500/40 bg-[#F4F5EF] dark:bg-[#111B20] px-4 text-xs font-semibold text-rose-700 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/35"
                        >
                          <XCircle className="h-4 w-4" aria-hidden="true" />
                          Reject results
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleResultDecision(report.quizId, 'APPROVE')}
                          className="inline-flex min-h-[42px] items-center gap-1.5 rounded-sm bg-[#B9D96B] px-4 text-xs font-semibold text-[#111B20] hover:bg-[#66D6CB] transition-colors"
                        >
                          <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
                          Approve &amp; publish results
                        </button>
                      </div>
                    </div>
                  )}
                </article>
              ))}
              {reportsHasMore && (
                <div className="flex items-center justify-between rounded-sm border border-[#111B20]/15 dark:border-[#75838A]/30 bg-[#EAECE4] dark:bg-[#0C1317] px-4 py-3">
                  <span className="text-xs text-[#5A6870] dark:text-[#93A0A6]">
                    Showing {reports.length} report{reports.length === 1 ? '' : 's'}
                  </span>
                  <button
                    type="button"
                    disabled={reportsLoadingMore}
                    onClick={() => void loadReportsPage({ reset: false })}
                    className="min-h-[36px] rounded-sm border border-[#111B20]/20 dark:border-[#75838A]/40 bg-white dark:bg-[#172329] px-4 text-xs font-semibold text-[#111B20] dark:text-[#E8E8DE] hover:border-[#0F766E] dark:hover:border-[#66D6CB] disabled:opacity-60"
                  >
                    {reportsLoadingMore ? 'Loading more...' : 'Load more reports'}
                  </button>
                </div>
              )}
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
            <div className="rounded-sm border border-[#111B20]/15 dark:border-[#75838A]/30 bg-white dark:bg-[#172329] overflow-hidden shadow-sm">
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="border-b border-[#111B20]/12 dark:border-[#75838A]/25 bg-[#EAECE4] dark:bg-[#0C1317] text-xs text-[#5A6870] dark:text-[#93A0A6]">
                    <tr>
                      <th className="px-4 py-3 font-semibold">Timestamp</th>
                      <th className="px-4 py-3 font-semibold">Action</th>
                      <th className="px-4 py-3 font-semibold">Actor</th>
                      <th className="px-4 py-3 font-semibold">Summary</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#111B20]/10 dark:divide-[#75838A]/20">
                    {auditLogs.map((log) => (
                      <tr key={log.id} className="hover:bg-[#F4F5EF] dark:hover:bg-[#111B20]/60">
                        <td className="px-4 py-3 font-mono text-[11px] text-[#5A6870] dark:text-[#93A0A6] whitespace-nowrap tabular-nums">
                          {new Date(log.timestamp).toLocaleString()}
                        </td>
                        <td className="px-4 py-3 font-mono font-semibold text-[#0F766E] dark:text-[#66D6CB] whitespace-nowrap">
                          {log.action}
                        </td>
                        <td className="px-4 py-3 text-[#111B20] dark:text-[#E8E8DE] whitespace-nowrap">
                          {log.actorName}{' '}
                          <span className="font-mono text-[11px] text-[#5A6870] dark:text-[#93A0A6]">
                            ({log.actorId})
                          </span>
                        </td>
                        <td className="px-4 py-3 text-[#3E4D54] dark:text-[#A6B1B6]">{log.summary}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              {auditHasMore && (
                <div className="flex items-center justify-between border-t border-[#111B20]/12 dark:border-[#75838A]/25 bg-[#EAECE4] dark:bg-[#0C1317] px-4 py-3">
                  <span className="text-xs text-[#5A6870] dark:text-[#93A0A6]">
                    Showing {auditLogs.length} audit event{auditLogs.length === 1 ? '' : 's'}
                  </span>
                  <button
                    type="button"
                    disabled={auditLoadingMore}
                    onClick={() => void loadAuditLogsPage({ reset: false })}
                    className="min-h-[36px] rounded-sm border border-[#111B20]/20 dark:border-[#75838A]/40 bg-white dark:bg-[#172329] px-4 text-xs font-semibold text-[#111B20] dark:text-[#E8E8DE] hover:border-[#0F766E] dark:hover:border-[#66D6CB] disabled:opacity-60"
                  >
                    {auditLoadingMore ? 'Loading more...' : 'Load more audit events'}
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
          onReviewed={() => void loadIntegrity()}
        />
      )}
    </main>
  );
}
