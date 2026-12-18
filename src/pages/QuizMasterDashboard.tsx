import React, { useCallback, useEffect, useState } from 'react';
import { motion } from 'motion/react';
import {
  CheckCircle2,
  ClipboardCheck,
  Download,
  Pause,
  Play,
  RefreshCw,
  SkipForward,
  Square,
  Trophy,
  XCircle,
} from 'lucide-react';
import {
  getIntegrityPolicyForSecurityMode,
  SECURITY_MODE_PRESETS,
} from '../../shared/integrity';
import type {
  ExaminationSecurityMode,
  IntegritySummary,
  QuestionWithKey,
  QuizEvent,
  QuizReportRecord,
  QuizSessionRecord,
  ReadinessResult,
  RegistrationRecord,
} from '../../shared/types';
import { useAuth } from '../context/AuthContext';
import { getRouteForRole, type AppRoute } from '../hooks/useRouter';
import { ApiError } from '../lib/api';
import {
  controlQuiz,
  exportQuizResultsCsv,
  getQuizWorkspace,
  listAssignedQuizzes,
  prepareQuizResults,
  updateQuizConfig,
} from '../services/quizCatalogService';
import { EmptyState } from '../components/common/EmptyState';
import { QuestionEditorSection } from '../components/qm/QuestionEditorSection';
import { QuestionBankSection } from '../components/qm/QuestionBankSection';
import { LiveControlRoom } from '../components/qm/LiveControlRoom';
import { IntegritySessionDrawer } from '../components/admin/IntegritySessionDrawer';

interface AssignedQuizSummary extends QuizEvent {
  questionCount: number;
  registrationCount: number;
  activeSessionCount: number;
  submittedSessionCount: number;
  readiness: ReadinessResult;
}

interface QuizWorkspaceData {
  quiz: QuizEvent;
  questions: QuestionWithKey[];
  readiness: ReadinessResult;
  registrations: RegistrationRecord[];
  sessions: QuizSessionRecord[];
  integritySummaries: IntegritySummary[];
  report: QuizReportRecord | null;
}

type QmSubTab = 'live' | 'config' | 'questions' | 'bank' | 'control';

interface QuizMasterDashboardProps {
  onNavigate?: (route: AppRoute) => void;
}

export function QuizMasterDashboard({ onNavigate }: QuizMasterDashboardProps) {
  const { user, logout } = useAuth();

  const [assignedQuizzes, setAssignedQuizzes] = useState<AssignedQuizSummary[]>([]);
  const [selectedQuizId, setSelectedQuizId] = useState<string | null>(null);
  const [workspace, setWorkspace] = useState<QuizWorkspaceData | null>(null);
  const [subTab, setSubTab] = useState<QmSubTab>('live');
  const [loading, setLoading] = useState(false);
  const [banner, setBanner] = useState<{ type: 'success' | 'error'; text: string } | null>(null);
  const [reviewSessionId, setReviewSessionId] = useState<string | null>(null);

  const [cfgTitle, setCfgTitle] = useState('');
  const [cfgInstructions, setCfgInstructions] = useState('');
  const [cfgMode, setCfgMode] = useState<'INDIVIDUAL' | 'SYNCHRONIZED'>('SYNCHRONIZED');
  const [cfgDurationMin, setCfgDurationMin] = useState('30');
  const [cfgQuestionTimer, setCfgQuestionTimer] = useState('45');
  const [cfgCorrectMarks, setCfgCorrectMarks] = useState('4');
  const [cfgNegEnabled, setCfgNegEnabled] = useState(false);
  const [cfgNegValue, setCfgNegValue] = useState('1');
  const [cfgTimeBonus, setCfgTimeBonus] = useState(false);
  const [cfgMinScore, setCfgMinScore] = useState('0');
  const [cfgMaxScore, setCfgMaxScore] = useState('');
  const [cfgRandomQ, setCfgRandomQ] = useState(false);
  const [cfgRandomOpt, setCfgRandomOpt] = useState(false);
  const [cfgAllowRevisit, setCfgAllowRevisit] = useState(true);
  const [cfgAutoSubmit, setCfgAutoSubmit] = useState(true);
  const [cfgDisclosure, setCfgDisclosure] = useState<
    'NEVER' | 'AFTER_RESULT_APPROVAL' | 'IMMEDIATE_AFTER_SUBMISSION'
  >('AFTER_RESULT_APPROVAL');
  const [cfgShowScore, setCfgShowScore] = useState(true);
  const [cfgLeaderboard, setCfgLeaderboard] = useState(true);
  const [cfgLiveLeaderboard, setCfgLiveLeaderboard] = useState(false);
  const [cfgRequireFs, setCfgRequireFs] = useState(true);
  const [cfgWatermark, setCfgWatermark] = useState(true);
  const [cfgRestrictCopyPaste, setCfgRestrictCopyPaste] = useState(true);
  const [cfgSecurityMode, setCfgSecurityMode] = useState<ExaminationSecurityMode>('ENHANCED');
  const [cfgAllowMultipleAttempts, setCfgAllowMultipleAttempts] = useState(false);
  const [cfgModerateThreshold, setCfgModerateThreshold] = useState('4');
  const [cfgHighThreshold, setCfgHighThreshold] = useState('9');
  const [cfgMaxEventsPerMinute, setCfgMaxEventsPerMinute] = useState('45');
  const [cfgRequireAdminReview, setCfgRequireAdminReview] = useState(true);
  const [savingConfig, setSavingConfig] = useState(false);
  const [preparingResults, setPreparingResults] = useState(false);
  const [exportingCsv, setExportingCsv] = useState(false);
  const [resultsViewFilter, setResultsViewFilter] = useState<'ALL' | 'RANKED'>('ALL');

  const showFeedback = useCallback((type: 'success' | 'error', text: string) => {
    setBanner({ type, text });
  }, []);

  const loadAssignedQuizzes = useCallback(async () => {
    if (!user || (user.role !== 'QUIZ_MASTER' && user.role !== 'ADMIN')) return;
    setLoading(true);
    try {
      const list = await listAssignedQuizzes(user);
      setAssignedQuizzes(list);
      if (list.length > 0 && (!selectedQuizId || !list.some((q) => q.id === selectedQuizId))) {
        setSelectedQuizId(list[0].id);
      } else if (list.length === 0) {
        setSelectedQuizId(null);
        setWorkspace(null);
      }
    } catch (err) {
      showFeedback('error', err instanceof Error ? err.message : 'Failed to load assigned quizzes.');
    } finally {
      setLoading(false);
    }
  }, [user, selectedQuizId, showFeedback]);

  const loadWorkspace = useCallback(async () => {
    if (!selectedQuizId || !user || (user.role !== 'QUIZ_MASTER' && user.role !== 'ADMIN')) return;
    try {
      const data = await getQuizWorkspace(selectedQuizId, user);
      setWorkspace(data);
      const q = data.quiz;
      setCfgTitle(q.title);
      setCfgInstructions(q.instructions);
      setCfgMode(q.config.mode);
      setCfgDurationMin(String(Math.round(q.config.totalDurationSeconds / 60)));
      setCfgQuestionTimer(String(q.config.defaultQuestionTimerSeconds));
      setCfgCorrectMarks(String(q.config.scoring.defaultCorrectMarks));
      setCfgNegEnabled(q.config.scoring.negativeMarkingEnabled);
      setCfgNegValue(String(q.config.scoring.negativeMarkValue));
      setCfgTimeBonus(q.config.scoring.timeBonusEnabled);
      setCfgMinScore(q.config.scoring.minScoreLimit === null ? '' : String(q.config.scoring.minScoreLimit));
      setCfgMaxScore(q.config.scoring.maxScoreLimit === null ? '' : String(q.config.scoring.maxScoreLimit));
      setCfgRandomQ(q.config.randomizeQuestions);
      setCfgRandomOpt(q.config.randomizeOptions);
      setCfgAllowRevisit(q.config.allowRevisiting);
      setCfgAutoSubmit(q.config.autoSubmitOnDeadline);
      setCfgDisclosure(q.config.answerDisclosurePolicy);
      setCfgShowScore(q.config.showScoreAfterApproval);
      setCfgLeaderboard(q.config.leaderboardEnabled);
      setCfgLiveLeaderboard(q.config.showLiveLeaderboard);
      const resolvedMode: ExaminationSecurityMode =
        q.config.securityMode ?? q.config.integrityPolicy.securityMode ?? 'ENHANCED';
      setCfgSecurityMode(resolvedMode);
      setCfgAllowMultipleAttempts(Boolean(q.config.allowMultipleAttempts));
      setCfgRequireFs(q.config.integrityPolicy.requireFullscreen);
      setCfgWatermark(q.config.integrityPolicy.enableDynamicWatermark);
      setCfgRestrictCopyPaste(q.config.integrityPolicy.restrictCopyPaste);
      setCfgModerateThreshold(
        String(
          q.config.integrityPolicy.moderateThreshold ??
            q.config.integrityPolicy.warningThreshold ??
            4
        )
      );
      setCfgHighThreshold(
        String(
          q.config.integrityPolicy.highThreshold ??
            q.config.integrityPolicy.suspiciousThreshold ??
            9
        )
      );
      setCfgMaxEventsPerMinute(String(q.config.integrityPolicy.maxEventsPerMinute ?? 45));
      setCfgRequireAdminReview(q.config.integrityPolicy.requireAdminReviewOnHighRisk !== false);
    } catch (err) {
      showFeedback('error', err instanceof Error ? err.message : 'Failed to load quiz workspace.');
    }
  }, [selectedQuizId, user, showFeedback]);

  useEffect(() => {
    void loadAssignedQuizzes();
  }, [loadAssignedQuizzes]);

  useEffect(() => {
    void loadWorkspace();
  }, [loadWorkspace]);

  if (!user) {
    return null;
  }

  if (user.role !== 'QUIZ_MASTER' && user.role !== 'ADMIN') {
    return (
      <main className="mx-auto max-w-xl flex-1 px-4 py-12">
        <div className="rounded-sm border border-rose-500/40 bg-white dark:bg-[#172329] p-6 space-y-4 shadow-sm">
          <h1 className="font-display text-2xl font-bold uppercase tracking-wide text-[#111B20] dark:text-[#E8E8DE]">
            Quiz Master Access Required
          </h1>
          <p className="text-sm text-[#3E4D54] dark:text-[#A6B1B6]">
            You are signed in as{' '}
            <strong className="text-[#111B20] dark:text-[#E8E8DE]">{user.fullName}</strong> (
            {user.role.replace('_', ' ')}). Continue to your assigned workspace or sign out to switch
            accounts.
          </p>
          <div className="flex flex-wrap gap-3">
            {onNavigate && (
              <button
                type="button"
                onClick={() => onNavigate(getRouteForRole(user.role))}
                className="min-h-[44px] rounded-sm bg-[#B9D96B] px-5 text-xs font-bold uppercase tracking-[0.12em] text-[#111B20] hover:bg-[#66D6CB] transition-colors"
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
              className="min-h-[44px] rounded-sm border border-[#111B20]/20 dark:border-[#75838A]/40 bg-[#F4F5EF] dark:bg-[#111B20] px-4 text-xs font-semibold uppercase tracking-wider text-[#111B20] dark:text-[#E8E8DE] hover:border-[#0F766E] dark:hover:border-[#66D6CB]"
            >
              Sign Out
            </button>
          </div>
        </div>
      </main>
    );
  }

  const handleSaveConfig = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!workspace) return;
    setSavingConfig(true);
    try {
      await updateQuizConfig(
        workspace.quiz.id,
        {
          title: cfgTitle,
          instructions: cfgInstructions,
          config: {
            mode: cfgMode,
            securityMode: cfgSecurityMode,
            totalDurationSeconds: Math.max(60, Math.round((Number(cfgDurationMin) || 30) * 60)),
            defaultQuestionTimerSeconds: Math.max(10, Number(cfgQuestionTimer) || 45),
            randomizeQuestions: cfgRandomQ,
            randomizeOptions: cfgRandomOpt,
            allowRevisiting: cfgSecurityMode === 'STRICT' ? false : cfgAllowRevisit,
            allowMultipleAttempts: cfgAllowMultipleAttempts,
            autoSubmitOnDeadline: cfgAutoSubmit,
            answerDisclosurePolicy: cfgDisclosure,
            showScoreAfterApproval: cfgShowScore,
            leaderboardEnabled: cfgLeaderboard,
            showLiveLeaderboard: cfgLiveLeaderboard,
            scoring: {
              defaultCorrectMarks: Number(cfgCorrectMarks) || 4,
              negativeMarkingEnabled: cfgNegEnabled,
              negativeMarkValue: Number(cfgNegValue) || 0,
              timeBonusEnabled: cfgTimeBonus,
              minScoreLimit: cfgMinScore === '' ? null : Number(cfgMinScore),
              maxScoreLimit: cfgMaxScore === '' ? null : Number(cfgMaxScore),
            },
            integrityPolicy: {
              securityMode: cfgSecurityMode,
              requireFullscreen: cfgRequireFs,
              restrictCopyPaste: cfgRestrictCopyPaste,
              enableDynamicWatermark: cfgWatermark,
              moderateThreshold: Math.max(1, Number(cfgModerateThreshold) || 4),
              highThreshold: Math.max(
                (Number(cfgModerateThreshold) || 4) + 1,
                Number(cfgHighThreshold) || 9
              ),
              maxEventsPerMinute: Math.max(10, Math.min(180, Number(cfgMaxEventsPerMinute) || 45)),
              requireAdminReviewOnHighRisk: cfgRequireAdminReview,
            },
          },
        },
        user
      );
      showFeedback('success', 'Examination configuration saved.');
      await Promise.all([loadWorkspace(), loadAssignedQuizzes()]);
    } catch (err) {
      showFeedback('error', err instanceof Error ? err.message : 'Failed to save configuration.');
    } finally {
      setSavingConfig(false);
    }
  };

  const handleExamControl = async (
    action: 'MARK_READY' | 'START' | 'PAUSE' | 'RESUME' | 'SYNC_NEXT_QUESTION' | 'END'
  ) => {
    if (!workspace) return;
    try {
      await controlQuiz(workspace.quiz.id, action, user);
      showFeedback('success', `Examination action "${action.replace(/_/g, ' ')}" completed.`);
      await Promise.all([loadWorkspace(), loadAssignedQuizzes()]);
    } catch (err) {
      showFeedback(
        'error',
        err instanceof ApiError || err instanceof Error ? err.message : 'Action failed.'
      );
    }
  };

  const handlePrepareResults = async () => {
    if (!workspace) return;
    setPreparingResults(true);
    try {
      const res = await prepareQuizResults(workspace.quiz.id, user);
      setWorkspace((prev) =>
        prev ? { ...prev, quiz: res.quiz, report: res.report } : prev
      );
      showFeedback(
        'success',
        `Rank-wise results generated (${res.report.leaderboard.length} ranked) and submitted to Administrator for approval.`
      );
      await Promise.all([loadWorkspace(), loadAssignedQuizzes()]);
    } catch (err) {
      showFeedback(
        'error',
        err instanceof ApiError || err instanceof Error ? err.message : 'Failed to prepare results.'
      );
    } finally {
      setPreparingResults(false);
    }
  };

  const handleExportResultsCsv = async () => {
    if (!workspace) return;
    setExportingCsv(true);
    try {
      await exportQuizResultsCsv(workspace.quiz.id, user);
      showFeedback('success', 'Rank-wise results CSV exported successfully.');
    } catch (err) {
      showFeedback(
        'error',
        err instanceof ApiError || err instanceof Error ? err.message : 'CSV export failed.'
      );
    } finally {
      setExportingCsv(false);
    }
  };

  const summaryCounts = {
    assigned: assignedQuizzes.length,
    draft: assignedQuizzes.filter((q) => q.status === 'DRAFT').length,
    prep: assignedQuizzes.filter((q) => q.status === 'PREPARATION' || q.status === 'PUBLISHED').length,
    ready: assignedQuizzes.filter((q) => q.status === 'READY').length,
    live: assignedQuizzes.filter((q) => q.status === 'LIVE' || q.status === 'PAUSED').length,
    completed: assignedQuizzes.filter((q) => q.status === 'COMPLETED').length,
    awaitingApproval: assignedQuizzes.filter((q) => q.resultApprovalStatus === 'AWAITING_APPROVAL')
      .length,
  };

  const themedInput =
    'mt-1 w-full rounded-sm border border-[#111B20]/20 dark:border-[#75838A]/35 bg-[#F4F5EF] dark:bg-[#111B20] px-3 text-sm text-[#111B20] dark:text-[#E8E8DE] placeholder:text-[#5A6870] dark:placeholder:text-[#75838A] focus:border-[#0F766E] dark:focus:border-[#66D6CB] focus:outline-none';

  return (
    <main className="mx-auto w-full max-w-7xl flex-1 px-4 py-6 sm:px-6 lg:px-8 space-y-6">
      <motion.section
        initial={{ opacity: 0, y: 10 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.28, ease: [0.16, 1, 0.3, 1] }}
        className="relative overflow-hidden rounded-sm border border-[#111B20]/15 dark:border-[#75838A]/30 bg-white dark:bg-[#0C1317] p-6 sm:p-7 shadow-sm"
      >
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-x-0 top-0 h-[2px] bg-[#0F766E] dark:bg-[#66D6CB]"
        />
        <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
          <div className="space-y-1">
            <p className="font-mono text-[11px] font-semibold tracking-[0.14em] uppercase text-[#0F766E] dark:text-[#66D6CB]">
              Quiz Master Console · {user.fullName}
            </p>
            <h1 className="font-display text-3xl font-bold uppercase tracking-wide text-[#111B20] dark:text-[#E8E8DE] [text-wrap:balance] sm:text-4xl">
              Assigned Examinations &amp; Question Authoring
            </h1>
          </div>
          <button
            type="button"
            onClick={() => void Promise.all([loadAssignedQuizzes(), loadWorkspace()])}
            disabled={loading}
            className="inline-flex min-h-[42px] items-center gap-2 rounded-sm border border-[#111B20]/20 dark:border-[#75838A]/40 bg-[#F4F5EF] dark:bg-[#172329] px-4 text-xs font-semibold uppercase tracking-wider text-[#111B20] dark:text-[#E8E8DE] hover:border-[#0F766E] dark:hover:border-[#66D6CB] hover:text-[#0F766E] dark:hover:text-[#66D6CB] transition-colors self-start sm:self-auto whitespace-nowrap"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} aria-hidden="true" />
            Refresh Workspace
          </button>
        </div>
      </motion.section>

      {/* Architectural Status Counter Strip */}
      <section className="grid grid-cols-2 gap-px rounded-sm border border-[#111B20]/15 dark:border-[#75838A]/30 bg-[#111B20]/15 dark:bg-[#75838A]/25 sm:grid-cols-4 lg:grid-cols-7">
        {[
          { label: 'Assigned', val: summaryCounts.assigned, text: 'text-[#111B20] dark:text-[#E8E8DE]' },
          { label: 'Draft', val: summaryCounts.draft, text: 'text-[#3E4D54] dark:text-[#A6B1B6]' },
          { label: 'Preparation', val: summaryCounts.prep, text: 'text-[#0F766E] dark:text-[#66D6CB]' },
          { label: 'Ready', val: summaryCounts.ready, text: 'text-[#3F6212] dark:text-[#B9D96B]' },
          { label: 'Live', val: summaryCounts.live, text: 'text-rose-600 dark:text-rose-400' },
          { label: 'Completed', val: summaryCounts.completed, text: 'text-[#0F766E] dark:text-[#66D6CB]' },
          { label: 'Awaiting Approval', val: summaryCounts.awaitingApproval, text: 'text-amber-700 dark:text-amber-400' },
        ].map((item) => (
          <div key={item.label} className="bg-white dark:bg-[#172329] p-4">
            <p className="font-mono text-[10px] tracking-[0.12em] uppercase text-[#5A6870] dark:text-[#75838A]">
              {item.label}
            </p>
            <p className={`mt-1.5 font-mono text-2xl font-bold tabular-nums ${item.text}`}>
              {item.val}
            </p>
          </div>
        ))}
      </section>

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
            className="ml-4 font-mono uppercase tracking-wider underline hover:no-underline"
          >
            Dismiss
          </button>
        </div>
      )}

      {assignedQuizzes.length === 0 ? (
        <EmptyState
          title="No examinations assigned to you yet"
          description="Only examinations assigned by the National Council Administrator appear here. Contact an Administrator to assign you to a quiz event."
        />
      ) : (
        <div className="space-y-6">
          {/* Active Quiz Selector */}
          <div className="flex flex-col gap-3 rounded-sm border border-[#111B20]/15 dark:border-[#75838A]/30 bg-white dark:bg-[#172329] p-4 sm:flex-row sm:items-center sm:justify-between shadow-sm">
            <div className="flex-1">
              <label
                htmlFor="qm-quiz-select"
                className="block font-mono text-[11px] font-semibold tracking-[0.12em] uppercase text-[#5A6870] dark:text-[#75838A]"
              >
                Active Assigned Examination
              </label>
              <select
                id="qm-quiz-select"
                value={selectedQuizId ?? ''}
                onChange={(e) => setSelectedQuizId(e.target.value)}
                className="mt-1 w-full max-w-xl min-h-[42px] rounded-sm border border-[#111B20]/20 dark:border-[#75838A]/35 bg-[#F4F5EF] dark:bg-[#111B20] px-3 text-sm font-semibold text-[#111B20] dark:text-[#E8E8DE] focus:border-[#0F766E] dark:focus:border-[#66D6CB] focus:outline-none"
              >
                {assignedQuizzes.map((q) => (
                  <option key={q.id} value={q.id}>
                    {q.title} — [{q.status}] ({q.questionCount} Qs · {q.registrationCount} Regs)
                  </option>
                ))}
              </select>
            </div>

            {workspace && (
              <div className="text-xs text-[#3E4D54] dark:text-[#A6B1B6] font-mono">
                Status:{' '}
                <strong className="text-[#111B20] dark:text-[#E8E8DE]">{workspace.quiz.status}</strong>{' '}
                · Readiness:{' '}
                <strong
                  className={
                    workspace.readiness.isLaunchable
                      ? 'text-[#3F6212] dark:text-[#B9D96B]'
                      : 'text-amber-700 dark:text-amber-400'
                  }
                >
                  {workspace.readiness.passedMandatory}/{workspace.readiness.totalMandatory} Mandatory
                </strong>
              </div>
            )}
          </div>

          {/* Sub-Navigation with Animated Indicator */}
          <div className="flex items-center gap-1 overflow-x-auto rounded-sm border border-[#111B20]/15 dark:border-[#75838A]/30 bg-[#EAECE4] dark:bg-[#0C1317] p-1.5">
            {[
              { id: 'live' as const, label: 'Live Quiz Control Room' },
              { id: 'questions' as const, label: 'MCQ Question Editor' },
              { id: 'config' as const, label: 'Quiz Configuration' },
              { id: 'bank' as const, label: 'Reusable Question Bank' },
              { id: 'control' as const, label: 'Readiness & Final Results' },
            ].map((t) => {
              const active = subTab === t.id;
              return (
                <button
                  key={t.id}
                  type="button"
                  aria-pressed={active}
                  onClick={() => setSubTab(t.id)}
                  className={`relative min-h-[40px] whitespace-nowrap shrink-0 rounded-sm px-4 text-xs font-bold tracking-[0.08em] uppercase transition-colors ${
                    active
                      ? 'text-[#111B20]'
                      : 'text-[#3E4D54] dark:text-[#A6B1B6] hover:text-[#111B20] dark:hover:text-[#E8E8DE]'
                  }`}
                >
                  {active && (
                    <motion.span
                      layoutId="qmSubTabIndicator"
                      transition={{ type: 'spring', stiffness: 450, damping: 35 }}
                      className="absolute inset-0 rounded-sm bg-[#B9D96B]"
                    />
                  )}
                  <span className="relative z-10">{t.label}</span>
                </button>
              );
            })}
          </div>

          {subTab === 'live' && workspace && (
            <LiveControlRoom
              quizId={workspace.quiz.id}
              readiness={workspace.readiness}
              onRefreshParent={async () => {
                await Promise.all([loadWorkspace(), loadAssignedQuizzes()]);
              }}
              onFeedback={showFeedback}
              onInspectIntegrity={(sessionId) => setReviewSessionId(sessionId)}
              onViewResults={() => setSubTab('control')}
            />
          )}

          {subTab === 'config' && workspace && (
            <form
              onSubmit={handleSaveConfig}
              className="rounded-sm border border-[#111B20]/15 dark:border-[#75838A]/30 bg-white dark:bg-[#172329] p-6 space-y-6 shadow-sm"
            >
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div className="sm:col-span-2">
                  <label
                    htmlFor="cfg-title"
                    className="block font-mono text-[11px] font-semibold uppercase tracking-wider text-[#5A6870] dark:text-[#A6B1B6]"
                  >
                    Examination Title
                  </label>
                  <input
                    id="cfg-title"
                    type="text"
                    required
                    value={cfgTitle}
                    onChange={(e) => setCfgTitle(e.target.value)}
                    className={`${themedInput} min-h-[42px]`}
                  />
                </div>
                <div className="sm:col-span-2">
                  <label
                    htmlFor="cfg-inst"
                    className="block font-mono text-[11px] font-semibold uppercase tracking-wider text-[#5A6870] dark:text-[#A6B1B6]"
                  >
                    Participant Instructions
                  </label>
                  <textarea
                    id="cfg-inst"
                    rows={3}
                    value={cfgInstructions}
                    onChange={(e) => setCfgInstructions(e.target.value)}
                    className="mt-1 w-full rounded-sm border border-[#111B20]/20 dark:border-[#75838A]/35 bg-[#F4F5EF] dark:bg-[#111B20] p-3 text-sm text-[#111B20] dark:text-[#E8E8DE] focus:border-[#0F766E] dark:focus:border-[#66D6CB] focus:outline-none"
                  />
                </div>

                <div>
                  <label
                    htmlFor="cfg-mode"
                    className="block font-mono text-[11px] font-semibold uppercase tracking-wider text-[#5A6870] dark:text-[#A6B1B6]"
                  >
                    Examination Mode
                  </label>
                  <select
                    id="cfg-mode"
                    value={cfgMode}
                    onChange={(e) => setCfgMode(e.target.value as 'INDIVIDUAL' | 'SYNCHRONIZED')}
                    className={`${themedInput} min-h-[42px]`}
                  >
                    <option value="SYNCHRONIZED">
                      Primary: Host-Controlled Live Quiz (Synchronized)
                    </option>
                    <option value="INDIVIDUAL">
                      Secondary: Individual Self-Paced Examination
                    </option>
                  </select>
                </div>

                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label
                      htmlFor="cfg-dur"
                      className="block font-mono text-[11px] font-semibold uppercase tracking-wider text-[#5A6870] dark:text-[#A6B1B6]"
                    >
                      Total Duration (min)
                    </label>
                    <input
                      id="cfg-dur"
                      type="number"
                      min={1}
                      value={cfgDurationMin}
                      onChange={(e) => setCfgDurationMin(e.target.value)}
                      className={`${themedInput} min-h-[42px] font-mono`}
                    />
                  </div>
                  <div>
                    <label
                      htmlFor="cfg-qtimer"
                      className="block font-mono text-[11px] font-semibold uppercase tracking-wider text-[#5A6870] dark:text-[#A6B1B6]"
                    >
                      Default Q Timer (sec)
                    </label>
                    <input
                      id="cfg-qtimer"
                      type="number"
                      min={10}
                      value={cfgQuestionTimer}
                      onChange={(e) => setCfgQuestionTimer(e.target.value)}
                      className={`${themedInput} min-h-[42px] font-mono`}
                    />
                  </div>
                </div>
              </div>

              {/* Scoring Configuration */}
              <div className="border-t border-[#111B20]/12 dark:border-[#75838A]/25 pt-5 space-y-4">
                <h3 className="font-display text-lg font-bold uppercase tracking-wide text-[#111B20] dark:text-[#E8E8DE]">
                  Trusted Server Scoring Policy
                </h3>
                <div className="grid grid-cols-2 gap-4 sm:grid-cols-4">
                  <div>
                    <label
                      htmlFor="cfg-marks"
                      className="block font-mono text-[11px] font-semibold uppercase tracking-wider text-[#5A6870] dark:text-[#A6B1B6]"
                    >
                      Default Correct Marks
                    </label>
                    <input
                      id="cfg-marks"
                      type="number"
                      min={0.5}
                      step={0.5}
                      value={cfgCorrectMarks}
                      onChange={(e) => setCfgCorrectMarks(e.target.value)}
                      className={`${themedInput} min-h-[40px] font-mono`}
                    />
                  </div>
                  <div>
                    <label
                      htmlFor="cfg-neg"
                      className="block font-mono text-[11px] font-semibold uppercase tracking-wider text-[#5A6870] dark:text-[#A6B1B6]"
                    >
                      Negative Deduction
                    </label>
                    <input
                      id="cfg-neg"
                      type="number"
                      min={0}
                      step={0.25}
                      disabled={!cfgNegEnabled}
                      value={cfgNegValue}
                      onChange={(e) => setCfgNegValue(e.target.value)}
                      className={`${themedInput} min-h-[40px] font-mono disabled:opacity-40`}
                    />
                  </div>
                  <div>
                    <label
                      htmlFor="cfg-min"
                      className="block font-mono text-[11px] font-semibold uppercase tracking-wider text-[#5A6870] dark:text-[#A6B1B6]"
                    >
                      Min Score Limit
                    </label>
                    <input
                      id="cfg-min"
                      type="number"
                      value={cfgMinScore}
                      onChange={(e) => setCfgMinScore(e.target.value)}
                      placeholder="No min"
                      className={`${themedInput} min-h-[40px] font-mono`}
                    />
                  </div>
                  <div>
                    <label
                      htmlFor="cfg-max"
                      className="block font-mono text-[11px] font-semibold uppercase tracking-wider text-[#5A6870] dark:text-[#A6B1B6]"
                    >
                      Max Score Limit
                    </label>
                    <input
                      id="cfg-max"
                      type="number"
                      value={cfgMaxScore}
                      onChange={(e) => setCfgMaxScore(e.target.value)}
                      placeholder="No cap"
                      className={`${themedInput} min-h-[40px] font-mono`}
                    />
                  </div>
                </div>

                <div className="flex flex-wrap gap-5 text-xs text-[#111B20] dark:text-[#E8E8DE]">
                  <label className="flex items-center gap-2 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={cfgNegEnabled}
                      onChange={(e) => setCfgNegEnabled(e.target.checked)}
                      className="accent-[#0F766E] dark:accent-[#66D6CB]"
                    />
                    Enable negative marking on wrong answers
                  </label>
                  <label className="flex items-center gap-2 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={cfgTimeBonus}
                      onChange={(e) => setCfgTimeBonus(e.target.checked)}
                      className="accent-[#0F766E] dark:accent-[#66D6CB]"
                    />
                    Enable time-based bonus (Score = MaxMarks × (1 − ResponseTime / MaxTime))
                  </label>
                </div>
              </div>

              {/* Navigation, Disclosure & Integrity Options */}
              <div className="border-t border-[#111B20]/12 dark:border-[#75838A]/25 pt-5 grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div className="space-y-2.5 text-xs text-[#111B20] dark:text-[#E8E8DE]">
                  <h4 className="font-display text-base font-bold uppercase tracking-wide text-[#111B20] dark:text-[#E8E8DE]">
                    Delivery &amp; Integrity Rules
                  </h4>
                  <label className="flex items-center gap-2 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={cfgRandomQ}
                      onChange={(e) => setCfgRandomQ(e.target.checked)}
                      className="accent-[#0F766E] dark:accent-[#66D6CB]"
                    />
                    Randomize question order per participant
                  </label>
                  <label className="flex items-center gap-2 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={cfgRandomOpt}
                      onChange={(e) => setCfgRandomOpt(e.target.checked)}
                      className="accent-[#0F766E] dark:accent-[#66D6CB]"
                    />
                    Randomize answer option order per participant
                  </label>
                  <label className="flex items-center gap-2 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={cfgSecurityMode === 'STRICT' ? false : cfgAllowRevisit}
                      disabled={cfgSecurityMode === 'STRICT'}
                      onChange={(e) => setCfgAllowRevisit(e.target.checked)}
                      className="accent-[#0F766E] dark:accent-[#66D6CB] disabled:opacity-40"
                    />
                    Allow revisiting previous questions{' '}
                    {cfgSecurityMode === 'STRICT' && (
                      <span className="font-mono text-[10px] text-amber-700 dark:text-amber-300">
                        (Locked forward-only in Strict mode)
                      </span>
                    )}
                  </label>
                  <label className="flex items-center gap-2 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={cfgAllowMultipleAttempts}
                      onChange={(e) => setCfgAllowMultipleAttempts(e.target.checked)}
                      className="accent-[#0F766E] dark:accent-[#66D6CB]"
                    />
                    Allow multiple attempts per participant (disabled by default)
                  </label>
                  <label className="flex items-center gap-2 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={cfgAutoSubmit}
                      onChange={(e) => setCfgAutoSubmit(e.target.checked)}
                      className="accent-[#0F766E] dark:accent-[#66D6CB]"
                    />
                    Auto-submit examination when deadline is reached
                  </label>
                  <label className="flex items-center gap-2 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={cfgRequireFs}
                      onChange={(e) => setCfgRequireFs(e.target.checked)}
                      className="accent-[#0F766E] dark:accent-[#66D6CB]"
                    />
                    Request fullscreen mode before examination start
                  </label>
                  <label className="flex items-center gap-2 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={cfgRestrictCopyPaste}
                      onChange={(e) => setCfgRestrictCopyPaste(e.target.checked)}
                      className="accent-[#0F766E] dark:accent-[#66D6CB]"
                    />
                    Restrict copy, cut, paste, and right-click context menu
                  </label>
                  <label className="flex items-center gap-2 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={cfgWatermark}
                      onChange={(e) => setCfgWatermark(e.target.checked)}
                      className="accent-[#0F766E] dark:accent-[#66D6CB]"
                    />
                    Display dynamic Participant ID + Quiz ID watermark
                  </label>
                </div>

                <div className="space-y-3">
                  <h4 className="font-display text-base font-bold uppercase tracking-wide text-[#111B20] dark:text-[#E8E8DE]">
                    Disclosure &amp; Results Visibility
                  </h4>
                  <div>
                    <label
                      htmlFor="cfg-disclosure"
                      className="block font-mono text-[11px] font-semibold uppercase tracking-wider text-[#5A6870] dark:text-[#A6B1B6]"
                    >
                      Answer Key Disclosure Policy
                    </label>
                    <select
                      id="cfg-disclosure"
                      value={cfgDisclosure}
                      onChange={(e) =>
                        setCfgDisclosure(
                          e.target.value as
                            | 'NEVER'
                            | 'AFTER_RESULT_APPROVAL'
                            | 'IMMEDIATE_AFTER_SUBMISSION'
                        )
                      }
                      className={`${themedInput} min-h-[40px]`}
                    >
                      <option value="AFTER_RESULT_APPROVAL">
                        After Administrator Approves &amp; Publishes Results
                      </option>
                      <option value="NEVER">Never disclose answer keys to participants</option>
                      <option value="IMMEDIATE_AFTER_SUBMISSION">
                        After Admin Approval (with full review)
                      </option>
                    </select>
                  </div>
                  <div className="space-y-2 text-xs text-[#111B20] dark:text-[#E8E8DE]">
                    <label className="flex items-center gap-2 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={cfgShowScore}
                        onChange={(e) => setCfgShowScore(e.target.checked)}
                        className="accent-[#0F766E] dark:accent-[#66D6CB]"
                      />
                      Show participant personal score after Administrator approval
                    </label>
                    <label className="flex items-center gap-2 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={cfgLeaderboard}
                        onChange={(e) => setCfgLeaderboard(e.target.checked)}
                        className="accent-[#0F766E] dark:accent-[#66D6CB]"
                      />
                      Publish precomputed leaderboard after Administrator approval
                    </label>
                    <label className="flex items-center gap-2 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={cfgLiveLeaderboard}
                        onChange={(e) => setCfgLiveLeaderboard(e.target.checked)}
                        className="accent-[#0F766E] dark:accent-[#66D6CB]"
                      />
                      Enable live leaderboard updates (optional — disabled by default to save reads)
                    </label>
                  </div>
                </div>
              </div>

              {/* Configurable Security Mode & Review Thresholds */}
              <div className="border-t border-[#111B20]/12 dark:border-[#75838A]/25 pt-5 space-y-4">
                <div>
                  <h3 className="font-display text-lg font-bold uppercase tracking-wide text-[#111B20] dark:text-[#E8E8DE]">
                    Security Mode &amp; Monitoring Policy
                  </h3>
                  <p className="text-xs text-[#3E4D54] dark:text-[#A6B1B6]">
                    Select a preset security tier or fine-tune suspicious-activity thresholds and
                    telemetry rate limits.
                  </p>
                </div>

                <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
                  {(['STANDARD', 'ENHANCED', 'STRICT'] as ExaminationSecurityMode[]).map(
                    (modeKey) => {
                      const preset = SECURITY_MODE_PRESETS[modeKey];
                      const active = cfgSecurityMode === modeKey;
                      return (
                        <button
                          key={modeKey}
                          type="button"
                          onClick={() => {
                            const nextPolicy = getIntegrityPolicyForSecurityMode(modeKey);
                            setCfgSecurityMode(modeKey);
                            setCfgRequireFs(nextPolicy.requireFullscreen);
                            setCfgRestrictCopyPaste(nextPolicy.restrictCopyPaste);
                            setCfgWatermark(nextPolicy.enableDynamicWatermark);
                            setCfgModerateThreshold(String(nextPolicy.moderateThreshold ?? 4));
                            setCfgHighThreshold(String(nextPolicy.highThreshold ?? 9));
                            setCfgMaxEventsPerMinute(String(nextPolicy.maxEventsPerMinute ?? 45));
                            setCfgRequireAdminReview(
                              nextPolicy.requireAdminReviewOnHighRisk !== false
                            );
                            if (modeKey === 'STRICT') {
                              setCfgAllowRevisit(false);
                            }
                          }}
                          className={`rounded-sm border p-3.5 text-left transition-colors ${
                            active
                              ? 'border-[#3F6212] dark:border-[#B9D96B] bg-[#B9D96B]/20 dark:bg-[#B9D96B]/10 text-[#111B20] dark:text-[#E8E8DE]'
                              : 'border-[#111B20]/15 dark:border-[#75838A]/35 bg-[#F4F5EF] dark:bg-[#111B20] text-[#3E4D54] dark:text-[#A6B1B6] hover:border-[#0F766E] dark:hover:border-[#66D6CB]/60'
                          }`}
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="font-mono text-xs font-bold uppercase text-[#111B20] dark:text-[#E8E8DE]">
                              {preset.label}
                            </span>
                            {active && (
                              <span className="font-mono text-[10px] font-bold uppercase text-[#3F6212] dark:text-[#B9D96B]">
                                Active
                              </span>
                            )}
                          </div>
                          <p className="mt-1.5 text-[11px] leading-relaxed text-[#3E4D54] dark:text-[#A6B1B6]">
                            {preset.description}
                          </p>
                        </button>
                      );
                    }
                  )}
                </div>

                <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
                  <div>
                    <label
                      htmlFor="cfg-mod-thresh"
                      className="block font-mono text-[11px] font-semibold uppercase tracking-wider text-[#5A6870] dark:text-[#A6B1B6]"
                    >
                      Moderate Risk Threshold
                    </label>
                    <input
                      id="cfg-mod-thresh"
                      type="number"
                      min={1}
                      max={100}
                      value={cfgModerateThreshold}
                      onChange={(e) => setCfgModerateThreshold(e.target.value)}
                      className={`${themedInput} min-h-[40px] font-mono`}
                    />
                  </div>
                  <div>
                    <label
                      htmlFor="cfg-high-thresh"
                      className="block font-mono text-[11px] font-semibold uppercase tracking-wider text-[#5A6870] dark:text-[#A6B1B6]"
                    >
                      High Risk Threshold
                    </label>
                    <input
                      id="cfg-high-thresh"
                      type="number"
                      min={2}
                      max={200}
                      value={cfgHighThreshold}
                      onChange={(e) => setCfgHighThreshold(e.target.value)}
                      className={`${themedInput} min-h-[40px] font-mono`}
                    />
                  </div>
                  <div>
                    <label
                      htmlFor="cfg-max-epm"
                      className="block font-mono text-[11px] font-semibold uppercase tracking-wider text-[#5A6870] dark:text-[#A6B1B6]"
                    >
                      Telemetry Limit / Min
                    </label>
                    <input
                      id="cfg-max-epm"
                      type="number"
                      min={10}
                      max={180}
                      value={cfgMaxEventsPerMinute}
                      onChange={(e) => setCfgMaxEventsPerMinute(e.target.value)}
                      className={`${themedInput} min-h-[40px] font-mono`}
                    />
                  </div>
                </div>

                <label className="flex items-center gap-2 text-xs text-[#111B20] dark:text-[#E8E8DE] cursor-pointer">
                  <input
                    type="checkbox"
                    checked={cfgRequireAdminReview}
                    onChange={(e) => setCfgRequireAdminReview(e.target.checked)}
                    className="accent-[#0F766E] dark:accent-[#66D6CB]"
                  />
                  Automatically flag High-Risk sessions for mandatory Administrator review
                </label>
              </div>

              <div className="flex justify-end border-t border-[#111B20]/12 dark:border-[#75838A]/25 pt-4">
                <button
                  type="submit"
                  disabled={savingConfig}
                  className="min-h-[44px] rounded-sm bg-[#B9D96B] px-6 text-xs font-bold uppercase tracking-[0.12em] text-[#111B20] hover:bg-[#66D6CB] disabled:opacity-60 transition-colors"
                >
                  {savingConfig ? 'Saving Configuration...' : 'Save Examination Configuration'}
                </button>
              </div>
            </form>
          )}

          {subTab === 'questions' && workspace && (
            <QuestionEditorSection
              quiz={workspace.quiz}
              questions={workspace.questions}
              onRefresh={async () => {
                await Promise.all([loadWorkspace(), loadAssignedQuizzes()]);
              }}
              onFeedback={showFeedback}
            />
          )}

          {subTab === 'bank' && (
            <QuestionBankSection
              activeQuizId={workspace?.quiz.id ?? null}
              activeQuizTitle={workspace?.quiz.title}
              onImportedToQuiz={async () => {
                await Promise.all([loadWorkspace(), loadAssignedQuizzes()]);
              }}
              onFeedback={showFeedback}
            />
          )}

          {subTab === 'control' && workspace && (
            <div className="space-y-6">
              <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
                <section className="rounded-sm border border-[#111B20]/15 dark:border-[#75838A]/30 bg-white dark:bg-[#172329] p-5 space-y-4 shadow-sm">
                  <div className="flex items-center justify-between border-b border-[#111B20]/12 dark:border-[#75838A]/25 pb-3">
                    <h3 className="font-display text-lg font-bold uppercase tracking-wide text-[#111B20] dark:text-[#E8E8DE]">
                      Examination Readiness Checklist
                    </h3>
                    <span
                      className={`font-mono text-xs font-semibold uppercase tracking-wider ${
                        workspace.readiness.isLaunchable
                          ? 'text-[#3F6212] dark:text-[#B9D96B]'
                          : 'text-amber-700 dark:text-amber-400'
                      }`}
                    >
                      {workspace.readiness.isLaunchable ? 'Ready to Launch' : 'Incomplete'}
                    </span>
                  </div>
                  <div className="divide-y divide-[#111B20]/10 dark:divide-[#75838A]/20">
                    {workspace.readiness.checks.map((item) => (
                      <div key={item.key} className="flex items-start gap-3 py-3 text-xs">
                        {item.passed ? (
                          <CheckCircle2
                            className="mt-0.5 h-4 w-4 shrink-0 text-[#3F6212] dark:text-[#B9D96B]"
                            aria-hidden="true"
                          />
                        ) : (
                          <XCircle
                            className={`mt-0.5 h-4 w-4 shrink-0 ${
                              item.mandatory
                                ? 'text-rose-600 dark:text-rose-400'
                                : 'text-amber-600 dark:text-amber-400'
                            }`}
                            aria-hidden="true"
                          />
                        )}
                        <div>
                          <p className="font-semibold text-[#111B20] dark:text-[#E8E8DE]">
                            {item.label}{' '}
                            {!item.mandatory && (
                              <span className="font-normal text-[#5A6870] dark:text-[#75838A]">
                                (Advisory)
                              </span>
                            )}
                          </p>
                          <p className="mt-0.5 text-[#3E4D54] dark:text-[#A6B1B6]">{item.detail}</p>
                        </div>
                      </div>
                    ))}
                  </div>
                </section>

                <section className="rounded-sm border border-[#111B20]/15 dark:border-[#75838A]/30 bg-white dark:bg-[#172329] p-5 space-y-5 shadow-sm">
                  <div>
                    <h3 className="font-display text-lg font-bold uppercase tracking-wide text-[#111B20] dark:text-[#E8E8DE]">
                      Examination Lifecycle Controls
                    </h3>
                    <p className="mt-1 text-xs text-[#3E4D54] dark:text-[#A6B1B6]">
                      Current Status:{' '}
                      <strong className="text-[#111B20] dark:text-[#E8E8DE]">
                        {workspace.quiz.status}
                      </strong>{' '}
                      · Mode:{' '}
                      <strong className="text-[#0F766E] dark:text-[#66D6CB]">
                        {workspace.quiz.config.mode}
                      </strong>{' '}
                      · Registered:{' '}
                      <strong className="font-mono text-[#111B20] dark:text-[#E8E8DE]">
                        {workspace.registrations.length}
                      </strong>{' '}
                      · Active:{' '}
                      <strong className="font-mono text-[#0F766E] dark:text-[#66D6CB]">
                        {workspace.sessions.filter((s) => s.status === 'IN_PROGRESS').length}
                      </strong>{' '}
                      · Submitted:{' '}
                      <strong className="font-mono text-[#3F6212] dark:text-[#B9D96B]">
                        {workspace.sessions.filter((s) => s.status !== 'IN_PROGRESS').length}
                      </strong>
                    </p>
                  </div>

                  <div className="flex flex-wrap gap-2.5">
                    {workspace.quiz.status !== 'LIVE' &&
                      workspace.quiz.status !== 'PAUSED' &&
                      workspace.quiz.status !== 'COMPLETED' && (
                        <>
                          <button
                            type="button"
                            disabled={!workspace.readiness.isLaunchable}
                            onClick={() => void handleExamControl('MARK_READY')}
                            className="inline-flex min-h-[42px] items-center gap-1.5 rounded-sm border border-[#111B20]/20 dark:border-[#75838A]/40 bg-[#F4F5EF] dark:bg-[#111B20] px-4 text-xs font-semibold uppercase tracking-wider text-[#111B20] dark:text-[#E8E8DE] hover:border-[#0F766E] dark:hover:border-[#66D6CB] disabled:opacity-40 transition-colors"
                          >
                            Mark Ready
                          </button>
                          <button
                            type="button"
                            disabled={!workspace.readiness.isLaunchable}
                            onClick={() => void handleExamControl('START')}
                            className="inline-flex min-h-[42px] items-center gap-1.5 rounded-sm bg-[#B9D96B] px-5 text-xs font-bold uppercase tracking-wider text-[#111B20] hover:bg-[#66D6CB] disabled:opacity-40 transition-colors"
                          >
                            <Play className="h-4 w-4" aria-hidden="true" />
                            Start Examination
                          </button>
                        </>
                      )}

                    {workspace.quiz.status === 'LIVE' && (
                      <>
                        <button
                          type="button"
                          onClick={() => void handleExamControl('PAUSE')}
                          className="inline-flex min-h-[42px] items-center gap-1.5 rounded-sm border border-amber-500/45 bg-amber-50 text-amber-800 hover:bg-amber-100 dark:border-amber-400/40 dark:bg-amber-950/30 dark:text-amber-200 dark:hover:bg-amber-950/50 px-4 text-xs font-semibold transition-colors"
                        >
                          <Pause className="h-4 w-4" aria-hidden="true" />
                          Pause Examination
                        </button>
                        {workspace.quiz.config.mode === 'SYNCHRONIZED' && (
                          <button
                            type="button"
                            onClick={() => void handleExamControl('SYNC_NEXT_QUESTION')}
                            className="inline-flex min-h-[42px] items-center gap-1.5 rounded-sm bg-[#B9D96B] px-4 text-xs font-bold uppercase tracking-wider text-[#111B20] hover:bg-[#66D6CB] transition-colors"
                          >
                            <SkipForward className="h-4 w-4" aria-hidden="true" />
                            Next Sync Question (Current Q
                            {workspace.quiz.config.synchronizedCurrentQuestionIndex + 1})
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => void handleExamControl('END')}
                          className="inline-flex min-h-[42px] items-center gap-1.5 rounded-sm border border-rose-500/45 bg-rose-50 text-rose-800 hover:bg-rose-100 dark:border-rose-500/40 dark:bg-rose-950/30 dark:text-rose-200 dark:hover:bg-rose-950/50 px-4 text-xs font-semibold transition-colors"
                        >
                          <Square className="h-4 w-4" aria-hidden="true" />
                          End Examination
                        </button>
                      </>
                    )}

                    {workspace.quiz.status === 'PAUSED' && (
                      <>
                        <button
                          type="button"
                          onClick={() => void handleExamControl('RESUME')}
                          className="inline-flex min-h-[42px] items-center gap-1.5 rounded-sm bg-[#B9D96B] px-4 text-xs font-bold uppercase tracking-wider text-[#111B20] hover:bg-[#66D6CB] transition-colors"
                        >
                          <Play className="h-4 w-4" aria-hidden="true" />
                          Resume Examination
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleExamControl('END')}
                          className="inline-flex min-h-[42px] items-center gap-1.5 rounded-sm border border-rose-500/45 bg-rose-50 text-rose-800 hover:bg-rose-100 dark:border-rose-500/40 dark:bg-rose-950/30 dark:text-rose-200 dark:hover:bg-rose-950/50 px-4 text-xs font-semibold transition-colors"
                        >
                          <Square className="h-4 w-4" aria-hidden="true" />
                          End Examination
                        </button>
                      </>
                    )}
                  </div>

                  {/* Prepare Results for Admin Approval */}
                  <div className="rounded-sm border border-[#111B20]/15 dark:border-[#75838A]/30 bg-[#F4F5EF] dark:bg-[#111B20] p-4 space-y-3">
                    <div className="flex items-center gap-2 text-[#111B20] dark:text-[#E8E8DE]">
                      <ClipboardCheck className="h-4 w-4 text-[#0F766E] dark:text-[#66D6CB]" aria-hidden="true" />
                      <h4 className="font-display text-base font-bold uppercase tracking-wide">
                        Trusted Scoring, Rank-Wise Results &amp; CSV Export
                      </h4>
                    </div>
                    <p className="text-xs text-[#3E4D54] dark:text-[#A6B1B6] leading-relaxed">
                      Evaluates server-stored answers against isolated keys, assigns deterministic
                      ranks with tie-breakers, and submits the report for Administrator approval.
                    </p>
                    <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                      <span className="font-mono text-xs text-[#3E4D54] dark:text-[#A6B1B6]">
                        Approval:{' '}
                        <strong className="text-[#111B20] dark:text-[#E8E8DE]">
                          {workspace.quiz.resultApprovalStatus.replace(/_/g, ' ')}
                        </strong>
                      </span>
                      <div className="flex flex-wrap items-center gap-2">
                        <button
                          type="button"
                          disabled={preparingResults}
                          onClick={() => void handlePrepareResults()}
                          className="min-h-[40px] rounded-sm bg-[#B9D96B] px-4 text-xs font-bold uppercase tracking-wider text-[#111B20] hover:bg-[#66D6CB] disabled:opacity-60 transition-colors"
                        >
                          {preparingResults
                            ? 'Generating Results...'
                            : workspace.report
                              ? 'Regenerate Rank-Wise Results'
                              : 'Generate Rank-Wise Results'}
                        </button>
                        {workspace.report && (
                          <button
                            type="button"
                            disabled={exportingCsv}
                            onClick={() => void handleExportResultsCsv()}
                            className="inline-flex min-h-[40px] items-center gap-1.5 rounded-sm border border-[#0F766E]/45 dark:border-[#66D6CB]/50 bg-white dark:bg-[#172329] px-3.5 text-xs font-semibold uppercase tracking-wider text-[#0F766E] dark:text-[#66D6CB] hover:bg-[#0F766E]/10 dark:hover:bg-[#66D6CB]/10 disabled:opacity-60 transition-colors"
                          >
                            <Download className="h-3.5 w-3.5" aria-hidden="true" />
                            {exportingCsv ? 'Exporting...' : 'Export CSV'}
                          </button>
                        )}
                      </div>
                    </div>
                    {workspace.quiz.resultRejectionReason && (
                      <p className="text-xs text-rose-700 dark:text-rose-400">
                        Admin Rejection Note: {workspace.quiz.resultRejectionReason}
                      </p>
                    )}
                  </div>
                </section>
              </div>

              {/* Rank-Wise Results & All Participants Table */}
              {(() => {
                const report = workspace.report;
                const activeRegs = workspace.registrations.filter(
                  (r) => r.status === 'REGISTERED'
                );
                const sessionById = new Map(workspace.sessions.map((s) => [s.id, s]));
                const regByUserId = new Map(activeRegs.map((r) => [r.userId, r]));
                const regByParticipantId = new Map(activeRegs.map((r) => [r.participantId, r]));
                const rankedUserIds = new Set<string>();
                const rankedParticipantIds = new Set<string>();

                if (report) {
                  for (const entry of report.leaderboard) {
                    const sess = sessionById.get(entry.sessionId);
                    if (sess?.userId) rankedUserIds.add(sess.userId);
                    rankedParticipantIds.add(entry.participantId);
                  }
                }

                const unattemptedRegs = report
                  ? activeRegs
                      .filter(
                        (r) =>
                          !rankedUserIds.has(r.userId) &&
                          !rankedParticipantIds.has(r.participantId)
                      )
                      .sort(
                        (a, b) =>
                          a.fullName.localeCompare(b.fullName) ||
                          a.participantId.localeCompare(b.participantId)
                      )
                  : [];

                return (
                  <section className="rounded-sm border border-[#111B20]/15 dark:border-[#75838A]/30 bg-white dark:bg-[#172329] overflow-hidden shadow-sm">
                    <div className="flex flex-col gap-3 border-b border-[#111B20]/12 dark:border-[#75838A]/25 px-5 py-4 sm:flex-row sm:items-center sm:justify-between">
                      <div>
                        <h3 className="inline-flex items-center gap-2 font-display text-lg font-bold uppercase tracking-wide text-[#111B20] dark:text-[#E8E8DE]">
                          <Trophy className="h-4 w-4 text-[#3F6212] dark:text-[#B9D96B]" aria-hidden="true" />
                          Rank-Wise Result Sheet
                        </h3>
                        <p className="mt-0.5 text-xs text-[#3E4D54] dark:text-[#A6B1B6]">
                          {report
                            ? `Generated ${new Date(report.preparedAt).toLocaleString()} · ${report.leaderboard.length} ranked · ${unattemptedRegs.length} not attempted`
                            : 'Click "Generate Rank-Wise Results" above to score submissions and build the official rank-wise table.'}
                        </p>
                      </div>

                      {report && (
                        <div className="flex flex-wrap items-center gap-2">
                          <div className="flex items-center gap-1 rounded-sm border border-[#111B20]/15 dark:border-[#75838A]/30 bg-[#EAECE4] dark:bg-[#0C1317] p-1 text-xs">
                            <button
                              type="button"
                              onClick={() => setResultsViewFilter('ALL')}
                              className={`rounded-sm px-3 py-1.5 font-semibold transition-colors ${
                                resultsViewFilter === 'ALL'
                                  ? 'bg-[#B9D96B] text-[#111B20]'
                                  : 'text-[#3E4D54] dark:text-[#A6B1B6] hover:text-[#111B20] dark:hover:text-[#E8E8DE]'
                              }`}
                            >
                              All Participants ({report.leaderboard.length + unattemptedRegs.length})
                            </button>
                            <button
                              type="button"
                              onClick={() => setResultsViewFilter('RANKED')}
                              className={`rounded-sm px-3 py-1.5 font-semibold transition-colors ${
                                resultsViewFilter === 'RANKED'
                                  ? 'bg-[#B9D96B] text-[#111B20]'
                                  : 'text-[#3E4D54] dark:text-[#A6B1B6] hover:text-[#111B20] dark:hover:text-[#E8E8DE]'
                              }`}
                            >
                              Ranked Only ({report.leaderboard.length})
                            </button>
                          </div>

                          <button
                            type="button"
                            disabled={exportingCsv}
                            onClick={() => void handleExportResultsCsv()}
                            className="inline-flex min-h-[38px] items-center gap-1.5 rounded-sm bg-[#66D6CB] px-4 text-xs font-bold uppercase tracking-wider text-[#111B20] hover:bg-[#B9D96B] disabled:opacity-60 transition-colors"
                          >
                            <Download className="h-3.5 w-3.5" aria-hidden="true" />
                            {exportingCsv ? 'Exporting CSV...' : 'Export Rank-Wise CSV'}
                          </button>
                        </div>
                      )}
                    </div>

                    {!report ? (
                      <div className="p-6 text-sm text-[#5A6870] dark:text-[#75838A]">
                        No result report generated yet for this quiz.
                      </div>
                    ) : (
                      <>
                        <div className="grid grid-cols-2 gap-px border-b border-[#111B20]/12 dark:border-[#75838A]/25 bg-[#111B20]/12 dark:bg-[#75838A]/25 text-xs sm:grid-cols-6">
                          <div className="bg-[#F4F5EF] dark:bg-[#111B20] px-4 py-3">
                            <span className="block font-mono text-[10px] uppercase tracking-wider text-[#5A6870] dark:text-[#75838A]">
                              Registered
                            </span>
                            <span className="font-mono text-base font-bold tabular-nums text-[#111B20] dark:text-[#E8E8DE]">
                              {activeRegs.length}
                            </span>
                          </div>
                          <div className="bg-[#F4F5EF] dark:bg-[#111B20] px-4 py-3">
                            <span className="block font-mono text-[10px] uppercase tracking-wider text-[#5A6870] dark:text-[#75838A]">
                              Ranked
                            </span>
                            <span className="font-mono text-base font-bold tabular-nums text-[#0F766E] dark:text-[#66D6CB]">
                              {report.leaderboard.length}
                            </span>
                          </div>
                          <div className="bg-[#F4F5EF] dark:bg-[#111B20] px-4 py-3">
                            <span className="block font-mono text-[10px] uppercase tracking-wider text-[#5A6870] dark:text-[#75838A]">
                              Not Attempted
                            </span>
                            <span className="font-mono text-base font-bold tabular-nums text-[#3E4D54] dark:text-[#A6B1B6]">
                              {unattemptedRegs.length}
                            </span>
                          </div>
                          <div className="bg-[#F4F5EF] dark:bg-[#111B20] px-4 py-3">
                            <span className="block font-mono text-[10px] uppercase tracking-wider text-[#5A6870] dark:text-[#75838A]">
                              Average Score
                            </span>
                            <span className="font-mono text-base font-bold tabular-nums text-[#111B20] dark:text-[#E8E8DE]">
                              {report.averageScore}
                            </span>
                          </div>
                          <div className="bg-[#F4F5EF] dark:bg-[#111B20] px-4 py-3">
                            <span className="block font-mono text-[10px] uppercase tracking-wider text-[#5A6870] dark:text-[#75838A]">
                              Highest Score
                            </span>
                            <span className="font-mono text-base font-bold tabular-nums text-[#3F6212] dark:text-[#B9D96B]">
                              {report.highestScore}
                            </span>
                          </div>
                          <div className="bg-[#F4F5EF] dark:bg-[#111B20] px-4 py-3">
                            <span className="block font-mono text-[10px] uppercase tracking-wider text-[#5A6870] dark:text-[#75838A]">
                              Flagged
                            </span>
                            <span className="font-mono text-base font-bold tabular-nums text-amber-700 dark:text-amber-400">
                              {report.flaggedSessionsCount}
                            </span>
                          </div>
                        </div>

                        {report.leaderboard.length === 0 &&
                        (resultsViewFilter === 'RANKED' || unattemptedRegs.length === 0) ? (
                          <div className="p-6 text-sm text-[#5A6870] dark:text-[#75838A]">
                            No ranked participant submissions recorded for this examination yet.
                          </div>
                        ) : (
                          <div className="overflow-x-auto">
                            <table className="w-full text-left text-xs">
                              <thead className="border-b border-[#111B20]/12 dark:border-[#75838A]/25 bg-[#EAECE4] dark:bg-[#0C1317] font-mono text-[11px] uppercase tracking-wider text-[#5A6870] dark:text-[#75838A]">
                                <tr>
                                  <th className="px-4 py-3 font-semibold">Rank</th>
                                  <th className="px-4 py-3 font-semibold">Participant</th>
                                  <th className="px-4 py-3 font-semibold">College / State</th>
                                  <th className="px-4 py-3 font-semibold">Status</th>
                                  <th className="px-4 py-3 font-semibold text-right">Score</th>
                                  <th className="px-4 py-3 font-semibold text-right">C / W / U</th>
                                  <th className="px-4 py-3 font-semibold text-right">Time</th>
                                  <th className="px-4 py-3 font-semibold">Integrity</th>
                                </tr>
                              </thead>
                              <tbody className="divide-y divide-[#111B20]/10 dark:divide-[#75838A]/20">
                                {report.leaderboard.map((entry) => {
                                  const sess = sessionById.get(entry.sessionId);
                                  const reg =
                                    (sess?.userId ? regByUserId.get(sess.userId) : undefined) ??
                                    regByParticipantId.get(entry.participantId);
                                  const statusText =
                                    sess?.status === 'AUTO_SUBMITTED'
                                      ? 'Auto-Submitted'
                                      : sess?.status === 'IN_PROGRESS'
                                        ? 'In Progress'
                                        : 'Submitted';

                                  return (
                                    <tr key={entry.sessionId} className="hover:bg-[#F4F5EF] dark:hover:bg-[#111B20]/60">
                                      <td className="px-4 py-3 font-mono font-bold tabular-nums">
                                        <span
                                          className={
                                            entry.rank === 1
                                              ? 'text-[#3F6212] dark:text-[#B9D96B]'
                                              : entry.rank <= 3
                                                ? 'text-[#0F766E] dark:text-[#66D6CB]'
                                                : 'text-[#111B20] dark:text-[#E8E8DE]'
                                          }
                                        >
                                          #{entry.rank}
                                        </span>
                                      </td>
                                      <td className="px-4 py-3">
                                        <span className="font-semibold text-[#111B20] dark:text-[#E8E8DE] block">
                                          {entry.participantName}
                                        </span>
                                        <span className="font-mono text-[11px] text-[#5A6870] dark:text-[#75838A]">
                                          {entry.participantId}
                                          {reg?.email ? ` · ${reg.email}` : ''}
                                        </span>
                                      </td>
                                      <td className="px-4 py-3 text-[#3E4D54] dark:text-[#A6B1B6]">
                                        <span>{entry.college}</span>
                                        <span className="block text-[11px] text-[#5A6870] dark:text-[#75838A]">
                                          Batch {entry.batchYear}
                                          {reg?.state ? ` · ${reg.state}` : ''}
                                        </span>
                                      </td>
                                      <td className="px-4 py-3 text-[#111B20] dark:text-[#E8E8DE] font-medium">
                                        {statusText}
                                      </td>
                                      <td className="px-4 py-3 text-right font-mono font-bold tabular-nums text-[#111B20] dark:text-[#E8E8DE]">
                                        {entry.totalScore} / {entry.maxPossibleScore}
                                      </td>
                                      <td className="px-4 py-3 text-right font-mono tabular-nums">
                                        <span className="text-[#3F6212] dark:text-[#B9D96B]">{entry.correctCount}</span> /{' '}
                                        <span className="text-rose-600 dark:text-rose-400">{entry.incorrectCount}</span> /{' '}
                                        <span className="text-[#5A6870] dark:text-[#75838A]">{entry.unansweredCount}</span>
                                      </td>
                                      <td className="px-4 py-3 text-right font-mono tabular-nums text-[#3E4D54] dark:text-[#A6B1B6]">
                                        {(entry.totalResponseTimeMs / 1000).toFixed(1)}s
                                      </td>
                                      <td className="px-4 py-3 font-mono font-semibold text-[#111B20] dark:text-[#E8E8DE]">
                                        {entry.integrityRiskLevel}
                                      </td>
                                    </tr>
                                  );
                                })}

                                {resultsViewFilter === 'ALL' &&
                                  unattemptedRegs.map((reg) => (
                                    <tr key={reg.id} className="bg-[#F4F5EF]/70 dark:bg-[#111B20]/40 text-[#5A6870] dark:text-[#75838A]">
                                      <td className="px-4 py-3 font-mono tabular-nums">—</td>
                                      <td className="px-4 py-3">
                                        <span className="font-semibold text-[#3E4D54] dark:text-[#A6B1B6] block">
                                          {reg.fullName}
                                        </span>
                                        <span className="font-mono text-[11px] text-[#5A6870] dark:text-[#75838A]">
                                          {reg.participantId} · {reg.email}
                                        </span>
                                      </td>
                                      <td className="px-4 py-3">
                                        <span>{reg.college}</span>
                                        <span className="block text-[11px] text-[#5A6870] dark:text-[#75838A]">
                                          Batch {reg.batchYear} · {reg.state}
                                        </span>
                                      </td>
                                      <td className="px-4 py-3 text-[#5A6870] dark:text-[#75838A]">Not Attempted</td>
                                      <td className="px-4 py-3 text-right font-mono tabular-nums">
                                        0 / {report.leaderboard[0]?.maxPossibleScore ?? 0}
                                      </td>
                                      <td className="px-4 py-3 text-right font-mono tabular-nums">
                                        0 / 0 / {workspace.questions.length}
                                      </td>
                                      <td className="px-4 py-3 text-right font-mono tabular-nums">
                                        —
                                      </td>
                                      <td className="px-4 py-3 text-[#5A6870] dark:text-[#75838A]">N/A</td>
                                    </tr>
                                  ))}
                              </tbody>
                            </table>
                          </div>
                        )}
                      </>
                    )}
                  </section>
                );
              })()}

              {/* Session Progress & Integrity Monitor Table */}
              <section className="rounded-sm border border-[#111B20]/15 dark:border-[#75838A]/30 bg-white dark:bg-[#172329] overflow-hidden shadow-sm">
                <div className="border-b border-[#111B20]/12 dark:border-[#75838A]/25 px-5 py-3.5">
                  <h3 className="font-display text-base font-bold uppercase tracking-wide text-[#111B20] dark:text-[#E8E8DE]">
                    Participant Submissions &amp; Integrity Monitor ({workspace.integritySummaries.length})
                  </h3>
                </div>
                {workspace.integritySummaries.length === 0 ? (
                  <div className="p-6 text-sm text-[#5A6870] dark:text-[#75838A]">
                    No participant sessions have started for this examination yet.
                  </div>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-xs">
                      <thead className="border-b border-[#111B20]/12 dark:border-[#75838A]/25 bg-[#EAECE4] dark:bg-[#0C1317] font-mono text-[11px] uppercase tracking-wider text-[#5A6870] dark:text-[#75838A]">
                        <tr>
                          <th className="px-4 py-3 font-semibold">Participant</th>
                          <th className="px-4 py-3 font-semibold">College</th>
                          <th className="px-4 py-3 font-semibold text-right">Events / Conflicts</th>
                          <th className="px-4 py-3 font-semibold text-right">Interruption</th>
                          <th className="px-4 py-3 font-semibold">Risk Category</th>
                          <th className="px-4 py-3 font-semibold">Review Status</th>
                          <th className="px-4 py-3 font-semibold text-right">Evidence</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[#111B20]/10 dark:divide-[#75838A]/20">
                        {workspace.integritySummaries.map((s) => (
                          <tr key={s.sessionId} className="hover:bg-[#F4F5EF] dark:hover:bg-[#111B20]/60">
                            <td className="px-4 py-3">
                              <span className="font-semibold text-[#111B20] dark:text-[#E8E8DE]">
                                {s.participantName}
                              </span>{' '}
                              <span className="font-mono text-[11px] text-[#5A6870] dark:text-[#75838A]">
                                ({s.participantId})
                              </span>
                            </td>
                            <td className="px-4 py-3 text-[#3E4D54] dark:text-[#A6B1B6]">{s.college}</td>
                            <td className="px-4 py-3 text-right font-mono tabular-nums text-[#111B20] dark:text-[#E8E8DE]">
                              {s.totalEvents}
                              {s.conflictCount > 0 ? ` · ${s.conflictCount}C` : ''}
                            </td>
                            <td className="px-4 py-3 text-right font-mono tabular-nums text-[#3E4D54] dark:text-[#A6B1B6]">
                              {(s.totalInterruptionDurationMs / 1000).toFixed(1)}s
                            </td>
                            <td
                              className={`px-4 py-3 font-mono font-semibold ${
                                s.riskCategory === 'HIGH'
                                  ? 'text-rose-600 dark:text-rose-400'
                                  : s.riskCategory === 'MODERATE'
                                    ? 'text-amber-700 dark:text-amber-300'
                                    : 'text-[#3F6212] dark:text-[#B9D96B]'
                              }`}
                            >
                              {s.riskCategory} ({s.riskScore})
                            </td>
                            <td className="px-4 py-3 font-mono text-[11px] text-[#0F766E] dark:text-[#66D6CB]">
                              {s.reviewStatus.replace(/_/g, ' ')}
                            </td>
                            <td className="px-4 py-3 text-right">
                              <button
                                type="button"
                                onClick={() => setReviewSessionId(s.sessionId)}
                                className="min-h-[34px] rounded-sm border border-[#111B20]/20 dark:border-[#75838A]/40 bg-[#F4F5EF] dark:bg-[#111B20] px-2.5 text-xs font-semibold text-[#0F766E] dark:text-[#66D6CB] hover:border-[#0F766E] dark:hover:border-[#66D6CB] transition-colors"
                              >
                                Inspect
                              </button>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </section>
            </div>
          )}
        </div>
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
