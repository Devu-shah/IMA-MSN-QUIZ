import React, { useCallback, useEffect, useState } from 'react';
import { motion } from 'motion/react';
import {
  BookOpen,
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
import type {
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
import { ApiError, apiRequest, downloadAuthenticatedCsv } from '../lib/api';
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

  // Dashboard state
  const [assignedQuizzes, setAssignedQuizzes] = useState<AssignedQuizSummary[]>([]);
  const [selectedQuizId, setSelectedQuizId] = useState<string | null>(null);
  const [workspace, setWorkspace] = useState<QuizWorkspaceData | null>(null);
  const [subTab, setSubTab] = useState<QmSubTab>('live');
  const [loading, setLoading] = useState(false);
  const [banner, setBanner] = useState<{ type: 'success' | 'error'; text: string } | null>(null);
  const [reviewSessionId, setReviewSessionId] = useState<string | null>(null);

  // Configuration draft state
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
      const list = await apiRequest<AssignedQuizSummary[]>('/api/qm/quizzes');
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
      const data = await apiRequest<QuizWorkspaceData>(`/api/qm/quizzes/${selectedQuizId}`);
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
      setCfgRequireFs(q.config.integrityPolicy.requireFullscreen);
      setCfgWatermark(q.config.integrityPolicy.enableDynamicWatermark);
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
        <div className="rounded-xl border border-red-200 bg-white p-6 space-y-4">
          <h1 className="font-display text-xl font-bold text-slate-900">
            Quiz Master Access Required
          </h1>
          <p className="text-sm text-slate-600">
            You are signed in as <strong>{user.fullName}</strong> ({user.role.replace('_', ' ')}).
            Continue to your assigned workspace or sign out to switch accounts.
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

  const handleSaveConfig = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!workspace) return;
    setSavingConfig(true);
    try {
      await apiRequest(`/api/qm/quizzes/${workspace.quiz.id}/config`, {
        method: 'PUT',
        body: {
          title: cfgTitle,
          instructions: cfgInstructions,
          config: {
            mode: cfgMode,
            totalDurationSeconds: Math.max(60, Math.round((Number(cfgDurationMin) || 30) * 60)),
            defaultQuestionTimerSeconds: Math.max(10, Number(cfgQuestionTimer) || 45),
            randomizeQuestions: cfgRandomQ,
            randomizeOptions: cfgRandomOpt,
            allowRevisiting: cfgAllowRevisit,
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
              requireFullscreen: cfgRequireFs,
              enableDynamicWatermark: cfgWatermark,
            },
          },
        },
      });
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
      await apiRequest(`/api/qm/quizzes/${workspace.quiz.id}/control`, {
        method: 'POST',
        body: { action },
      });
      showFeedback('success', `Examination action "${action.replace(/_/g, ' ')}" completed.`);
      await Promise.all([loadWorkspace(), loadAssignedQuizzes()]);
    } catch (err) {
      showFeedback('error', err instanceof ApiError ? err.message : 'Action failed.');
    }
  };

  const handlePrepareResults = async () => {
    if (!workspace) return;
    setPreparingResults(true);
    try {
      const res = await apiRequest<{ report: QuizReportRecord; quiz: QuizEvent }>(
        `/api/qm/quizzes/${workspace.quiz.id}/prepare-results`,
        { method: 'POST' }
      );
      setWorkspace((prev) =>
        prev ? { ...prev, quiz: res.quiz, report: res.report } : prev
      );
      showFeedback(
        'success',
        `Rank-wise results generated (${res.report.leaderboard.length} ranked) and submitted to Administrator for approval.`
      );
      await Promise.all([loadWorkspace(), loadAssignedQuizzes()]);
    } catch (err) {
      showFeedback('error', err instanceof ApiError ? err.message : 'Failed to prepare results.');
    } finally {
      setPreparingResults(false);
    }
  };

  const handleExportResultsCsv = async () => {
    if (!workspace) return;
    setExportingCsv(true);
    try {
      const safeSlug =
        workspace.quiz.title
          .toLowerCase()
          .replace(/[^a-z0-9]+/g, '-')
          .replace(/^-+|-+$/g, '')
          .slice(0, 48) || workspace.quiz.id;
      await downloadAuthenticatedCsv(
        `/api/qm/quizzes/${workspace.quiz.id}/results/export.csv`,
        `imamsn-2026-results-${safeSlug}.csv`
      );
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

  return (
    <main className="mx-auto w-full max-w-7xl flex-1 px-4 py-6 sm:px-6 lg:px-8 space-y-6">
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
              'radial-gradient(ellipse 65% 85% at 92% 15%, rgba(56, 189, 248, 0.22), transparent 65%), radial-gradient(ellipse 50% 80% at 8% 95%, rgba(20, 184, 166, 0.22), transparent 65%)',
          }}
        />
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-x-0 top-0 h-1 bg-gradient-to-r from-sky-400 via-teal-400 to-amber-400"
        />
        <div className="relative flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
          <div className="space-y-1">
            <p className="text-xs font-semibold text-sky-300">
              Quiz Master Console · {user.fullName}
            </p>
            <h1 className="font-display text-2xl font-bold tracking-tight text-white [text-wrap:balance] sm:text-3xl">
              Assigned Examinations &amp; Question Authoring
            </h1>
          </div>
          <button
            type="button"
            onClick={() => void Promise.all([loadAssignedQuizzes(), loadWorkspace()])}
            disabled={loading}
            className="inline-flex min-h-[42px] items-center gap-2 rounded-xl border border-white/20 bg-white/10 px-4 text-xs font-semibold text-white hover:bg-white/20 transition-colors self-start sm:self-auto whitespace-nowrap"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} aria-hidden="true" />
            Refresh Workspace
          </button>
        </div>
      </motion.section>

      {/* Color-Coded Category Summary Row */}
      <section className="grid grid-cols-2 gap-3 sm:grid-cols-4 lg:grid-cols-7">
        {[
          { label: 'Assigned Quizzes', val: summaryCounts.assigned, border: 'border-indigo-200/80', text: 'text-indigo-700', bar: 'from-indigo-500 to-sky-500' },
          { label: 'Draft', val: summaryCounts.draft, border: 'border-slate-200', text: 'text-slate-700', bar: 'from-slate-400 to-slate-500' },
          { label: 'Under Preparation', val: summaryCounts.prep, border: 'border-sky-200/80', text: 'text-sky-700', bar: 'from-sky-500 to-cyan-500' },
          { label: 'Ready', val: summaryCounts.ready, border: 'border-teal-200/80', text: 'text-teal-700', bar: 'from-teal-500 to-emerald-500' },
          { label: 'Live', val: summaryCounts.live, border: 'border-rose-200/80', text: 'text-rose-600', bar: 'from-rose-500 to-orange-500' },
          { label: 'Completed', val: summaryCounts.completed, border: 'border-emerald-200/80', text: 'text-emerald-700', bar: 'from-emerald-500 to-teal-500' },
          { label: 'Awaiting Approval', val: summaryCounts.awaitingApproval, border: 'border-amber-200/80', text: 'text-amber-700', bar: 'from-amber-500 to-orange-500' },
        ].map((item) => (
          <div
            key={item.label}
            className={`relative overflow-hidden rounded-2xl border ${item.border} bg-white p-3.5 shadow-sm`}
          >
            <div aria-hidden="true" className={`absolute inset-x-0 top-0 h-0.5 bg-gradient-to-r ${item.bar}`} />
            <p className="text-[11px] font-medium text-slate-500">{item.label}</p>
            <p className={`mt-1 font-mono text-xl font-bold tabular-nums ${item.text}`}>
              {item.val}
            </p>
          </div>
        ))}
      </section>

      {banner && (
        <div
          role={banner.type === 'error' ? 'alert' : 'status'}
          className={`flex items-center justify-between rounded-lg border px-4 py-3 text-xs font-medium ${
            banner.type === 'error'
              ? 'border-red-200 bg-red-50 text-red-800'
              : 'border-emerald-200 bg-emerald-50 text-emerald-900'
          }`}
        >
          <span>{banner.text}</span>
          <button type="button" onClick={() => setBanner(null)} className="ml-4 underline">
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
          {/* Quiz Selector */}
          <div className="flex flex-col gap-3 rounded-xl border border-slate-200 bg-white p-4 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex-1">
              <label htmlFor="qm-quiz-select" className="block text-xs font-semibold text-slate-500">
                Active Assigned Examination
              </label>
              <select
                id="qm-quiz-select"
                value={selectedQuizId ?? ''}
                onChange={(e) => setSelectedQuizId(e.target.value)}
                className="mt-1 w-full max-w-xl min-h-[42px] rounded-lg border border-slate-300 bg-white px-3 text-sm font-semibold text-slate-900"
              >
                {assignedQuizzes.map((q) => (
                  <option key={q.id} value={q.id}>
                    {q.title} — [{q.status}] ({q.questionCount} Qs · {q.registrationCount} Regs)
                  </option>
                ))}
              </select>
            </div>

            {workspace && (
              <div className="text-xs text-slate-600 font-mono">
                Status: <strong className="text-slate-900">{workspace.quiz.status}</strong> ·
                Readiness:{' '}
                <strong
                  className={
                    workspace.readiness.isLaunchable ? 'text-emerald-700' : 'text-amber-700'
                  }
                >
                  {workspace.readiness.passedMandatory}/{workspace.readiness.totalMandatory} Mandatory
                </strong>
              </div>
            )}
          </div>

          {/* Sub-Navigation with Animated Active Pill */}
          <div className="flex items-center gap-1 overflow-x-auto rounded-2xl border border-slate-200 bg-white p-1.5 shadow-sm">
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
                  className={`relative min-h-[40px] whitespace-nowrap shrink-0 rounded-xl px-4 text-xs font-semibold transition-colors ${
                    active ? 'text-white' : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {active && (
                    <motion.span
                      layoutId="qmSubTabIndicator"
                      transition={{ type: 'spring', stiffness: 450, damping: 35 }}
                      className="absolute inset-0 rounded-xl bg-gradient-to-r from-teal-600 to-cyan-600 shadow-sm"
                    />
                  )}
                  <span className="relative z-10">{t.label}</span>
                </button>
              );
            })}
          </div>

          {/* SUBTAB 0: HOST-CONTROLLED LIVE QUIZ CONTROL ROOM (PRIMARY) */}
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

          {/* SUBTAB 1: CONFIGURATION */}
          {subTab === 'config' && workspace && (
            <form
              onSubmit={handleSaveConfig}
              className="rounded-xl border border-slate-200 bg-white p-6 space-y-6"
            >
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div className="sm:col-span-2">
                  <label htmlFor="cfg-title" className="block text-xs font-semibold text-slate-700">
                    Examination Title
                  </label>
                  <input
                    id="cfg-title"
                    type="text"
                    required
                    value={cfgTitle}
                    onChange={(e) => setCfgTitle(e.target.value)}
                    className="mt-1 w-full min-h-[42px] rounded-lg border border-slate-300 px-3 text-sm"
                  />
                </div>
                <div className="sm:col-span-2">
                  <label htmlFor="cfg-inst" className="block text-xs font-semibold text-slate-700">
                    Participant Instructions
                  </label>
                  <textarea
                    id="cfg-inst"
                    rows={3}
                    value={cfgInstructions}
                    onChange={(e) => setCfgInstructions(e.target.value)}
                    className="mt-1 w-full rounded-lg border border-slate-300 p-3 text-sm"
                  />
                </div>

                <div>
                  <label htmlFor="cfg-mode" className="block text-xs font-semibold text-slate-700">
                    Examination Mode
                  </label>
                  <select
                    id="cfg-mode"
                    value={cfgMode}
                    onChange={(e) => setCfgMode(e.target.value as 'INDIVIDUAL' | 'SYNCHRONIZED')}
                    className="mt-1 w-full min-h-[42px] rounded-lg border border-slate-300 bg-white px-3 text-sm"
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
                    <label htmlFor="cfg-dur" className="block text-xs font-semibold text-slate-700">
                      Total Duration (min)
                    </label>
                    <input
                      id="cfg-dur"
                      type="number"
                      min={1}
                      value={cfgDurationMin}
                      onChange={(e) => setCfgDurationMin(e.target.value)}
                      className="mt-1 w-full min-h-[42px] rounded-lg border border-slate-300 px-3 font-mono text-sm"
                    />
                  </div>
                  <div>
                    <label htmlFor="cfg-qtimer" className="block text-xs font-semibold text-slate-700">
                      Default Q Timer (sec)
                    </label>
                    <input
                      id="cfg-qtimer"
                      type="number"
                      min={10}
                      value={cfgQuestionTimer}
                      onChange={(e) => setCfgQuestionTimer(e.target.value)}
                      className="mt-1 w-full min-h-[42px] rounded-lg border border-slate-300 px-3 font-mono text-sm"
                    />
                  </div>
                </div>
              </div>

              {/* Scoring Configuration */}
              <div className="border-t border-slate-200 pt-5 space-y-4">
                <h3 className="font-display text-sm font-semibold text-slate-900">
                  Trusted Server Scoring Policy
                </h3>
                <div className="grid grid-cols-2 gap-4 sm:grid-cols-4">
                  <div>
                    <label htmlFor="cfg-marks" className="block text-xs font-semibold text-slate-700">
                      Default Correct Marks
                    </label>
                    <input
                      id="cfg-marks"
                      type="number"
                      min={0.5}
                      step={0.5}
                      value={cfgCorrectMarks}
                      onChange={(e) => setCfgCorrectMarks(e.target.value)}
                      className="mt-1 w-full min-h-[40px] rounded-lg border border-slate-300 px-3 font-mono text-sm"
                    />
                  </div>
                  <div>
                    <label htmlFor="cfg-neg" className="block text-xs font-semibold text-slate-700">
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
                      className="mt-1 w-full min-h-[40px] rounded-lg border border-slate-300 px-3 font-mono text-sm disabled:bg-slate-100"
                    />
                  </div>
                  <div>
                    <label htmlFor="cfg-min" className="block text-xs font-semibold text-slate-700">
                      Min Score Limit
                    </label>
                    <input
                      id="cfg-min"
                      type="number"
                      value={cfgMinScore}
                      onChange={(e) => setCfgMinScore(e.target.value)}
                      placeholder="No min"
                      className="mt-1 w-full min-h-[40px] rounded-lg border border-slate-300 px-3 font-mono text-sm"
                    />
                  </div>
                  <div>
                    <label htmlFor="cfg-max" className="block text-xs font-semibold text-slate-700">
                      Max Score Limit
                    </label>
                    <input
                      id="cfg-max"
                      type="number"
                      value={cfgMaxScore}
                      onChange={(e) => setCfgMaxScore(e.target.value)}
                      placeholder="No cap"
                      className="mt-1 w-full min-h-[40px] rounded-lg border border-slate-300 px-3 font-mono text-sm"
                    />
                  </div>
                </div>

                <div className="flex flex-wrap gap-5 text-xs text-slate-800">
                  <label className="flex items-center gap-2 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={cfgNegEnabled}
                      onChange={(e) => setCfgNegEnabled(e.target.checked)}
                    />
                    Enable negative marking on wrong answers
                  </label>
                  <label className="flex items-center gap-2 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={cfgTimeBonus}
                      onChange={(e) => setCfgTimeBonus(e.target.checked)}
                    />
                    Enable time-based bonus (Score = MaxMarks × (1 − ResponseTime / MaxTime))
                  </label>
                </div>
              </div>

              {/* Navigation, Disclosure & Integrity Options */}
              <div className="border-t border-slate-200 pt-5 grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div className="space-y-2.5 text-xs text-slate-800">
                  <h4 className="font-display text-sm font-semibold text-slate-900">
                    Delivery &amp; Integrity Rules
                  </h4>
                  <label className="flex items-center gap-2 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={cfgRandomQ}
                      onChange={(e) => setCfgRandomQ(e.target.checked)}
                    />
                    Randomize question order per participant
                  </label>
                  <label className="flex items-center gap-2 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={cfgRandomOpt}
                      onChange={(e) => setCfgRandomOpt(e.target.checked)}
                    />
                    Randomize answer option order per participant
                  </label>
                  <label className="flex items-center gap-2 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={cfgAllowRevisit}
                      onChange={(e) => setCfgAllowRevisit(e.target.checked)}
                    />
                    Allow revisiting previous questions
                  </label>
                  <label className="flex items-center gap-2 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={cfgAutoSubmit}
                      onChange={(e) => setCfgAutoSubmit(e.target.checked)}
                    />
                    Auto-submit examination when deadline is reached
                  </label>
                  <label className="flex items-center gap-2 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={cfgRequireFs}
                      onChange={(e) => setCfgRequireFs(e.target.checked)}
                    />
                    Request fullscreen mode before examination start
                  </label>
                  <label className="flex items-center gap-2 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={cfgWatermark}
                      onChange={(e) => setCfgWatermark(e.target.checked)}
                    />
                    Display dynamic Participant ID + Quiz ID watermark
                  </label>
                </div>

                <div className="space-y-3">
                  <h4 className="font-display text-sm font-semibold text-slate-900">
                    Disclosure &amp; Results Visibility
                  </h4>
                  <div>
                    <label
                      htmlFor="cfg-disclosure"
                      className="block text-xs font-semibold text-slate-700"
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
                      className="mt-1 w-full min-h-[40px] rounded-lg border border-slate-300 bg-white px-3 text-sm"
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
                  <div className="space-y-2 text-xs text-slate-800">
                    <label className="flex items-center gap-2 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={cfgShowScore}
                        onChange={(e) => setCfgShowScore(e.target.checked)}
                      />
                      Show participant personal score after Administrator approval
                    </label>
                    <label className="flex items-center gap-2 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={cfgLeaderboard}
                        onChange={(e) => setCfgLeaderboard(e.target.checked)}
                      />
                      Publish precomputed leaderboard after Administrator approval
                    </label>
                    <label className="flex items-center gap-2 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={cfgLiveLeaderboard}
                        onChange={(e) => setCfgLiveLeaderboard(e.target.checked)}
                      />
                      Enable live leaderboard updates (optional — disabled by default to save reads)
                    </label>
                  </div>
                </div>
              </div>

              <div className="flex justify-end border-t border-slate-200 pt-4">
                <button
                  type="submit"
                  disabled={savingConfig}
                  className="min-h-[44px] rounded-lg bg-teal-900 px-6 text-sm font-semibold text-white hover:bg-teal-800 disabled:opacity-60"
                >
                  {savingConfig ? 'Saving Configuration...' : 'Save Examination Configuration'}
                </button>
              </div>
            </form>
          )}

          {/* SUBTAB 2: QUESTION EDITOR */}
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

          {/* SUBTAB 3: QUESTION BANK */}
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

          {/* SUBTAB 4: READINESS CHECKLIST & LIVE EXAMINATION CONTROLS */}
          {subTab === 'control' && workspace && (
            <div className="space-y-6">
              <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
                {/* Readiness Checklist */}
                <section className="rounded-xl border border-slate-200 bg-white p-5 space-y-4">
                  <div className="flex items-center justify-between">
                    <h3 className="font-display text-base font-semibold text-slate-900">
                      Examination Readiness Checklist
                    </h3>
                    <span
                      className={`text-xs font-semibold ${
                        workspace.readiness.isLaunchable ? 'text-emerald-700' : 'text-amber-700'
                      }`}
                    >
                      {workspace.readiness.isLaunchable ? 'Ready to Launch' : 'Incomplete'}
                    </span>
                  </div>
                  <div className="divide-y divide-slate-100">
                    {workspace.readiness.checks.map((item) => (
                      <div key={item.key} className="flex items-start gap-3 py-3 text-xs">
                        {item.passed ? (
                          <CheckCircle2
                            className="mt-0.5 h-4 w-4 shrink-0 text-emerald-700"
                            aria-hidden="true"
                          />
                        ) : (
                          <XCircle
                            className={`mt-0.5 h-4 w-4 shrink-0 ${
                              item.mandatory ? 'text-red-600' : 'text-amber-600'
                            }`}
                            aria-hidden="true"
                          />
                        )}
                        <div>
                          <p className="font-semibold text-slate-900">
                            {item.label}{' '}
                            {!item.mandatory && (
                              <span className="font-normal text-slate-500">(Advisory)</span>
                            )}
                          </p>
                          <p className="mt-0.5 text-slate-600">{item.detail}</p>
                        </div>
                      </div>
                    ))}
                  </div>
                </section>

                {/* Live Controls & Result Preparation */}
                <section className="rounded-xl border border-slate-200 bg-white p-5 space-y-5">
                  <div>
                    <h3 className="font-display text-base font-semibold text-slate-900">
                      Examination Lifecycle Controls
                    </h3>
                    <p className="mt-0.5 text-xs text-slate-600">
                      Current Status: <strong>{workspace.quiz.status}</strong> · Mode:{' '}
                      <strong>{workspace.quiz.config.mode}</strong> · Registered:{' '}
                      <strong className="font-mono">{workspace.registrations.length}</strong> ·
                      Active Sessions:{' '}
                      <strong className="font-mono">
                        {workspace.sessions.filter((s) => s.status === 'IN_PROGRESS').length}
                      </strong>{' '}
                      · Submitted:{' '}
                      <strong className="font-mono">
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
                            className="inline-flex min-h-[42px] items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-4 text-xs font-semibold text-slate-800 hover:bg-slate-50 disabled:opacity-40"
                          >
                            Mark Ready
                          </button>
                          <button
                            type="button"
                            disabled={!workspace.readiness.isLaunchable}
                            onClick={() => void handleExamControl('START')}
                            className="inline-flex min-h-[42px] items-center gap-1.5 rounded-lg bg-teal-900 px-5 text-xs font-semibold text-white hover:bg-teal-800 disabled:opacity-40"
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
                          className="inline-flex min-h-[42px] items-center gap-1.5 rounded-lg border border-amber-300 bg-amber-50 px-4 text-xs font-semibold text-amber-900 hover:bg-amber-100"
                        >
                          <Pause className="h-4 w-4" aria-hidden="true" />
                          Pause Examination
                        </button>
                        {workspace.quiz.config.mode === 'SYNCHRONIZED' && (
                          <button
                            type="button"
                            onClick={() => void handleExamControl('SYNC_NEXT_QUESTION')}
                            className="inline-flex min-h-[42px] items-center gap-1.5 rounded-lg bg-teal-900 px-4 text-xs font-semibold text-white hover:bg-teal-800"
                          >
                            <SkipForward className="h-4 w-4" aria-hidden="true" />
                            Next Sync Question (Current Q
                            {workspace.quiz.config.synchronizedCurrentQuestionIndex + 1})
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => void handleExamControl('END')}
                          className="inline-flex min-h-[42px] items-center gap-1.5 rounded-lg border border-red-300 bg-red-50 px-4 text-xs font-semibold text-red-800 hover:bg-red-100"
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
                          className="inline-flex min-h-[42px] items-center gap-1.5 rounded-lg bg-teal-900 px-4 text-xs font-semibold text-white hover:bg-teal-800"
                        >
                          <Play className="h-4 w-4" aria-hidden="true" />
                          Resume Examination
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleExamControl('END')}
                          className="inline-flex min-h-[42px] items-center gap-1.5 rounded-lg border border-red-300 bg-red-50 px-4 text-xs font-semibold text-red-800 hover:bg-red-100"
                        >
                          <Square className="h-4 w-4" aria-hidden="true" />
                          End Examination
                        </button>
                      </>
                    )}
                  </div>

                  {/* Prepare Results for Admin Approval */}
                  <div className="rounded-lg border border-slate-200 bg-slate-50 p-4 space-y-3">
                    <div className="flex items-center gap-2 text-slate-900">
                      <ClipboardCheck className="h-4 w-4 text-teal-900" aria-hidden="true" />
                      <h4 className="font-display text-sm font-semibold">
                        Trusted Scoring, Rank-Wise Results &amp; CSV Export
                      </h4>
                    </div>
                    <p className="text-xs text-slate-600">
                      Evaluates server-stored answers against isolated keys, assigns deterministic
                      ranks with tie-breakers, and submits the report for Administrator approval.
                    </p>
                    <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                      <span className="text-xs font-medium text-slate-700">
                        Approval Status:{' '}
                        <strong>
                          {workspace.quiz.resultApprovalStatus.replace(/_/g, ' ')}
                        </strong>
                      </span>
                      <div className="flex flex-wrap items-center gap-2">
                        <button
                          type="button"
                          disabled={preparingResults}
                          onClick={() => void handlePrepareResults()}
                          className="min-h-[40px] rounded-lg bg-slate-900 px-4 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-60 transition-colors"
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
                            className="inline-flex min-h-[40px] items-center gap-1.5 rounded-lg border border-teal-700 bg-white px-3.5 text-xs font-semibold text-teal-900 hover:bg-teal-50 disabled:opacity-60 transition-colors"
                          >
                            <Download className="h-3.5 w-3.5" aria-hidden="true" />
                            {exportingCsv ? 'Exporting...' : 'Export CSV'}
                          </button>
                        )}
                      </div>
                    </div>
                    {workspace.quiz.resultRejectionReason && (
                      <p className="text-xs text-red-700">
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
                  <section className="rounded-xl border border-slate-200 bg-white overflow-hidden">
                    <div className="flex flex-col gap-3 border-b border-slate-200 px-5 py-4 sm:flex-row sm:items-center sm:justify-between">
                      <div>
                        <h3 className="inline-flex items-center gap-2 font-display text-base font-semibold text-slate-900">
                          <Trophy className="h-4 w-4 text-amber-600" aria-hidden="true" />
                          Rank-Wise Result Sheet
                        </h3>
                        <p className="mt-0.5 text-xs text-slate-500">
                          {report
                            ? `Generated ${new Date(report.preparedAt).toLocaleString()} · ${report.leaderboard.length} ranked · ${unattemptedRegs.length} not attempted`
                            : 'Click "Generate Rank-Wise Results" above to score submissions and build the official rank-wise table.'}
                        </p>
                      </div>

                      {report && (
                        <div className="flex flex-wrap items-center gap-2">
                          <div className="flex items-center gap-1 rounded-lg bg-slate-100 p-1 text-xs">
                            <button
                              type="button"
                              onClick={() => setResultsViewFilter('ALL')}
                              className={`rounded-md px-3 py-1.5 font-medium transition-colors ${
                                resultsViewFilter === 'ALL'
                                  ? 'bg-white text-slate-900 shadow-xs'
                                  : 'text-slate-600 hover:text-slate-900'
                              }`}
                            >
                              All Participants ({report.leaderboard.length + unattemptedRegs.length})
                            </button>
                            <button
                              type="button"
                              onClick={() => setResultsViewFilter('RANKED')}
                              className={`rounded-md px-3 py-1.5 font-medium transition-colors ${
                                resultsViewFilter === 'RANKED'
                                  ? 'bg-white text-slate-900 shadow-xs'
                                  : 'text-slate-600 hover:text-slate-900'
                              }`}
                            >
                              Ranked Only ({report.leaderboard.length})
                            </button>
                          </div>

                          <button
                            type="button"
                            disabled={exportingCsv}
                            onClick={() => void handleExportResultsCsv()}
                            className="inline-flex min-h-[38px] items-center gap-1.5 rounded-lg bg-teal-900 px-4 text-xs font-semibold text-white hover:bg-teal-800 disabled:opacity-60 transition-colors"
                          >
                            <Download className="h-3.5 w-3.5" aria-hidden="true" />
                            {exportingCsv ? 'Exporting CSV...' : 'Export Rank-Wise CSV'}
                          </button>
                        </div>
                      )}
                    </div>

                    {!report ? (
                      <div className="p-6 text-sm text-slate-500">
                        No result report generated yet for this quiz.
                      </div>
                    ) : (
                      <>
                        <div className="grid grid-cols-2 gap-4 border-b border-slate-200 bg-slate-50/70 px-5 py-3.5 text-xs sm:grid-cols-6">
                          <div>
                            <span className="block text-slate-500">Registered</span>
                            <span className="font-mono text-base font-bold tabular-nums text-slate-900">
                              {activeRegs.length}
                            </span>
                          </div>
                          <div>
                            <span className="block text-slate-500">Ranked</span>
                            <span className="font-mono text-base font-bold tabular-nums text-teal-800">
                              {report.leaderboard.length}
                            </span>
                          </div>
                          <div>
                            <span className="block text-slate-500">Not Attempted</span>
                            <span className="font-mono text-base font-bold tabular-nums text-slate-700">
                              {unattemptedRegs.length}
                            </span>
                          </div>
                          <div>
                            <span className="block text-slate-500">Average Score</span>
                            <span className="font-mono text-base font-bold tabular-nums text-slate-900">
                              {report.averageScore}
                            </span>
                          </div>
                          <div>
                            <span className="block text-slate-500">Highest Score</span>
                            <span className="font-mono text-base font-bold tabular-nums text-emerald-700">
                              {report.highestScore}
                            </span>
                          </div>
                          <div>
                            <span className="block text-slate-500">Flagged</span>
                            <span className="font-mono text-base font-bold tabular-nums text-amber-800">
                              {report.flaggedSessionsCount}
                            </span>
                          </div>
                        </div>

                        {report.leaderboard.length === 0 &&
                        (resultsViewFilter === 'RANKED' || unattemptedRegs.length === 0) ? (
                          <div className="p-6 text-sm text-slate-500">
                            No ranked participant submissions recorded for this examination yet.
                          </div>
                        ) : (
                          <div className="overflow-x-auto">
                            <table className="w-full text-left text-xs">
                              <thead className="border-b border-slate-200 bg-slate-50 text-slate-600">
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
                              <tbody className="divide-y divide-slate-100">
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
                                    <tr key={entry.sessionId} className="hover:bg-slate-50/70">
                                      <td className="px-4 py-3 font-mono font-bold tabular-nums text-slate-900">
                                        <span
                                          className={
                                            entry.rank === 1
                                              ? 'text-amber-600'
                                              : entry.rank <= 3
                                                ? 'text-teal-800'
                                                : 'text-slate-700'
                                          }
                                        >
                                          #{entry.rank}
                                        </span>
                                      </td>
                                      <td className="px-4 py-3">
                                        <span className="font-semibold text-slate-900 block">
                                          {entry.participantName}
                                        </span>
                                        <span className="font-mono text-[11px] text-slate-500">
                                          {entry.participantId}
                                          {reg?.email ? ` · ${reg.email}` : ''}
                                        </span>
                                      </td>
                                      <td className="px-4 py-3 text-slate-600">
                                        <span>{entry.college}</span>
                                        <span className="block text-[11px] text-slate-400">
                                          Batch {entry.batchYear}
                                          {reg?.state ? ` · ${reg.state}` : ''}
                                        </span>
                                      </td>
                                      <td className="px-4 py-3 text-slate-700 font-medium">
                                        {statusText}
                                      </td>
                                      <td className="px-4 py-3 text-right font-mono font-bold tabular-nums text-slate-900">
                                        {entry.totalScore} / {entry.maxPossibleScore}
                                      </td>
                                      <td className="px-4 py-3 text-right font-mono tabular-nums text-slate-600">
                                        <span className="text-emerald-700">{entry.correctCount}</span> /{' '}
                                        <span className="text-rose-700">{entry.incorrectCount}</span> /{' '}
                                        <span className="text-slate-500">{entry.unansweredCount}</span>
                                      </td>
                                      <td className="px-4 py-3 text-right font-mono tabular-nums text-slate-600">
                                        {(entry.totalResponseTimeMs / 1000).toFixed(1)}s
                                      </td>
                                      <td className="px-4 py-3 font-semibold text-slate-700">
                                        {entry.integrityRiskLevel}
                                      </td>
                                    </tr>
                                  );
                                })}

                                {resultsViewFilter === 'ALL' &&
                                  unattemptedRegs.map((reg) => (
                                    <tr key={reg.id} className="bg-slate-50/40 text-slate-500">
                                      <td className="px-4 py-3 font-mono tabular-nums">—</td>
                                      <td className="px-4 py-3">
                                        <span className="font-semibold text-slate-700 block">
                                          {reg.fullName}
                                        </span>
                                        <span className="font-mono text-[11px] text-slate-400">
                                          {reg.participantId} · {reg.email}
                                        </span>
                                      </td>
                                      <td className="px-4 py-3">
                                        <span>{reg.college}</span>
                                        <span className="block text-[11px] text-slate-400">
                                          Batch {reg.batchYear} · {reg.state}
                                        </span>
                                      </td>
                                      <td className="px-4 py-3 text-slate-500">Not Attempted</td>
                                      <td className="px-4 py-3 text-right font-mono tabular-nums">
                                        0 / {report.leaderboard[0]?.maxPossibleScore ?? 0}
                                      </td>
                                      <td className="px-4 py-3 text-right font-mono tabular-nums">
                                        0 / 0 / {workspace.questions.length}
                                      </td>
                                      <td className="px-4 py-3 text-right font-mono tabular-nums">
                                        —
                                      </td>
                                      <td className="px-4 py-3 text-slate-400">N/A</td>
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

              {/* Session Progress & Integrity Monitor Table for Assigned Quiz */}
              <section className="rounded-xl border border-slate-200 bg-white overflow-hidden">
                <div className="border-b border-slate-200 px-5 py-3.5">
                  <h3 className="font-display text-sm font-semibold text-slate-900">
                    Participant Submissions &amp; Integrity Monitor ({workspace.integritySummaries.length})
                  </h3>
                </div>
                {workspace.integritySummaries.length === 0 ? (
                  <div className="p-6 text-sm text-slate-500">
                    No participant sessions have started for this examination yet.
                  </div>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-xs">
                      <thead className="border-b border-slate-200 bg-slate-50 text-slate-600">
                        <tr>
                          <th className="px-4 py-3 font-semibold">Participant</th>
                          <th className="px-4 py-3 font-semibold">College</th>
                          <th className="px-4 py-3 font-semibold text-right">Violations</th>
                          <th className="px-4 py-3 font-semibold text-right">Interruption</th>
                          <th className="px-4 py-3 font-semibold">Risk Category</th>
                          <th className="px-4 py-3 font-semibold text-right">Evidence</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {workspace.integritySummaries.map((s) => (
                          <tr key={s.sessionId} className="hover:bg-slate-50/70">
                            <td className="px-4 py-3">
                              <span className="font-semibold text-slate-900">
                                {s.participantName}
                              </span>{' '}
                              <span className="font-mono text-[11px] text-slate-500">
                                ({s.participantId})
                              </span>
                            </td>
                            <td className="px-4 py-3 text-slate-600">{s.college}</td>
                            <td className="px-4 py-3 text-right font-mono tabular-nums">
                              {s.totalEvents}
                            </td>
                            <td className="px-4 py-3 text-right font-mono tabular-nums">
                              {(s.totalInterruptionDurationMs / 1000).toFixed(1)}s
                            </td>
                            <td className="px-4 py-3 font-semibold text-slate-800">
                              {s.riskLevel}
                              {s.flaggedForHumanReview ? ' (Review)' : ''}
                            </td>
                            <td className="px-4 py-3 text-right">
                              <button
                                type="button"
                                onClick={() => setReviewSessionId(s.sessionId)}
                                className="min-h-[34px] rounded-md border border-slate-300 bg-white px-2.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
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
