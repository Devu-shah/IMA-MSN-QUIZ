import React, { useCallback, useEffect, useState } from 'react';
import { motion } from 'motion/react';
import {
  Award,
  Calendar,
  CheckCircle2,
  ChevronRight,
  Clock,
  Compass,
  Maximize2,
  Radio,
  ShieldCheck,
  UserCheck,
  Users,
  X,
} from 'lucide-react';
import type {
  ParticipantQuizFeedResponse,
  ParticipantQuizSummary,
} from '../../shared/quizFeeds';
import { CURRENT_DASHBOARD_TOUR_VERSION } from '../../shared/tour';
import type { LiveParticipantSnapshot } from '../../shared/types';
import { useAuth } from '../context/AuthContext';
import { getRouteForRole, type AppRoute } from '../hooks/useRouter';
import { ApiError } from '../lib/api';
import { startOrResumeExamSession } from '../services/examService';
import { joinLiveQuizRoom } from '../services/liveQuizService';
import {
  getParticipantQuizFeed,
  getParticipantQuizResults,
  registerForQuiz,
  type RegistrationConsentSubmission,
} from '../services/quizCatalogService';
import { SectionPulseLoader } from '../components/common/AppLoader';
import { FlyerImage } from '../components/common/FlyerImage';
import { TabletNoticeBanner, useIsTabletSuspected } from '../components/common/TabletNoticeBanner';
import { ExamRoom, type ExamStartPayload } from '../components/participant/ExamRoom';
import { IntegrityConsentModal } from '../components/participant/IntegrityConsentModal';
import { LiveQuizRoom } from '../components/participant/LiveQuizRoom';
import { ParticipantDashboardTour } from '../components/participant/ParticipantDashboardTour';

interface PublishedResultPayload {
  quizTitle: string;
  publishedAt: number;
  myResult: {
    rank: number;
    totalScore: number;
    maxPossibleScore: number;
    correctCount: number;
    incorrectCount: number;
    unansweredCount: number;
    totalResponseTimeMs: number;
  } | null;
  leaderboard: Array<{
    rank: number;
    participantId: string;
    participantName: string;
    college: string;
    batchYear: string;
    totalScore: number;
    maxPossibleScore: number;
    totalResponseTimeMs: number;
  }>;
  answerReview: Array<{
    questionId: string;
    stem: string;
    options: string[];
    selectedOptionIndex: number | null;
    correctOptionIndex: number;
    explanation: string;
    awardedMarks: number;
    maxMarks: number;
  }> | null;
}

interface ParticipantPortalProps {
  onExamActiveChange: (active: boolean) => void;
  onNavigate?: (route: AppRoute) => void;
}

const DEFAULT_SECTION_LIMIT = 6;

function formatDateTime(value: string | number | null | undefined): string {
  if (!value) return 'Schedule TBA';
  const date = typeof value === 'number' ? new Date(value) : new Date(value);
  if (Number.isNaN(date.getTime())) return 'Schedule TBA';
  return date.toLocaleString(undefined, {
    dateStyle: 'medium',
    timeStyle: 'short',
  });
}

function formatDateOnly(value: string | number | null | undefined): string {
  if (!value) return 'Date TBA';
  const date = typeof value === 'number' ? new Date(value) : new Date(value);
  if (Number.isNaN(date.getTime())) return 'Date TBA';
  return date.toLocaleDateString(undefined, {
    dateStyle: 'medium',
  });
}

export function ParticipantPortal({ onExamActiveChange, onNavigate }: ParticipantPortalProps) {
  const {
    user,
    participantProfile,
    needsProfileCompletion,
    updateParticipantProfile,
    completeDashboardTour,
    logout,
    refreshStatus,
  } = useAuth();
  const isTabletSuspected = useIsTabletSuspected();

  // Dynamic Feed State (Upcoming + Previous + Live)
  const [feed, setFeed] = useState<ParticipantQuizFeedResponse | null>(null);
  const [seeAllUpcoming, setSeeAllUpcoming] = useState(false);
  const [seeAllPrevious, setSeeAllPrevious] = useState(false);
  const [loading, setLoading] = useState(false);
  const [banner, setBanner] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  // Google Sign-In profile completion / editing state
  const [editingProfile, setEditingProfile] = useState(false);
  const [profName, setProfName] = useState('');
  const [profMobile, setProfMobile] = useState('');
  const [profCollege, setProfCollege] = useState('');
  const [profBatch, setProfBatch] = useState('2023');
  const [profState, setProfState] = useState('');
  const [profStudentId, setProfStudentId] = useState('');
  const [savingProfile, setSavingProfile] = useState(false);

  // Guided Tour & Consent Modals
  const [tourOpen, setTourOpen] = useState(false);
  const [tourAutoEvaluated, setTourAutoEvaluated] = useState(false);
  const [consentTargetQuiz, setConsentTargetQuiz] = useState<ParticipantQuizSummary | null>(null);
  const [openLobbyAfterConsent, setOpenLobbyAfterConsent] = useState(false);
  const [submittingConsent, setSubmittingConsent] = useState(false);
  const [consentError, setConsentError] = useState<string | null>(null);

  // Modals & Live Exam State
  const [selectedDetail, setSelectedDetail] = useState<ParticipantQuizSummary | null>(null);
  const [lobbyQuiz, setLobbyQuiz] = useState<ParticipantQuizSummary | null>(null);
  const [acceptedIntegrityRules, setAcceptedIntegrityRules] = useState(false);
  const [startingExam, setStartingExam] = useState(false);
  const [activeExamData, setActiveExamData] = useState<ExamStartPayload | null>(null);
  const [activeLiveSnapshot, setActiveLiveSnapshot] = useState<LiveParticipantSnapshot | null>(null);
  const [viewingResult, setViewingResult] = useState<PublishedResultPayload | null>(null);

  useEffect(() => {
    if (participantProfile) {
      setProfName(participantProfile.fullName || user?.fullName || '');
      setProfMobile(participantProfile.mobileNumber || '');
      setProfCollege(participantProfile.college || '');
      setProfBatch(participantProfile.batchYear || '2023');
      setProfState(participantProfile.state || '');
      setProfStudentId(participantProfile.studentId || '');
    }
  }, [participantProfile, user?.fullName]);

  const loadFeed = useCallback(async () => {
    setLoading(true);
    try {
      const data = await getParticipantQuizFeed({
        upcomingLimit: DEFAULT_SECTION_LIMIT,
        previousLimit: DEFAULT_SECTION_LIMIT,
        seeAllUpcoming,
        seeAllPrevious,
        userId: user?.uid ?? user?.id ?? null,
      });
      setFeed(data);
    } catch {
      // Keep previous feed state on transient error
    } finally {
      setLoading(false);
    }
  }, [seeAllUpcoming, seeAllPrevious, user?.uid, user?.id]);

  useEffect(() => {
    void loadFeed();
  }, [loadFeed, user?.uid, user?.id]);

  useEffect(() => {
    onExamActiveChange(Boolean(activeExamData || activeLiveSnapshot));
    return () => onExamActiveChange(false);
  }, [activeExamData, activeLiveSnapshot, onExamActiveChange]);

  useEffect(() => {
    if (
      !tourAutoEvaluated &&
      !loading &&
      user?.role === 'PARTICIPANT' &&
      !user.dashboardTourCompletedAt &&
      !activeExamData &&
      !activeLiveSnapshot
    ) {
      setTourAutoEvaluated(true);
      setTourOpen(true);
    }
  }, [
    activeExamData,
    activeLiveSnapshot,
    loading,
    tourAutoEvaluated,
    user?.dashboardTourCompletedAt,
    user?.role,
  ]);

  // Primary experience: Host-Controlled Live Quiz Room
  if (activeLiveSnapshot) {
    return (
      <LiveQuizRoom
        initialSnapshot={activeLiveSnapshot}
        onExitLiveRoom={() => {
          setActiveLiveSnapshot(null);
          setLobbyQuiz(null);
          void loadFeed();
        }}
      />
    );
  }

  // Secondary Individual Self-Paced Examination mode
  if (activeExamData) {
    return (
      <ExamRoom
        initialData={activeExamData}
        onExitExam={() => {
          setActiveExamData(null);
          setLobbyQuiz(null);
          void loadFeed();
        }}
      />
    );
  }

  if (!user) {
    return null;
  }

  const handleSaveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    setBanner(null);
    setSavingProfile(true);
    try {
      await updateParticipantProfile({
        fullName: profName.trim(),
        mobileNumber: profMobile.trim(),
        college: profCollege.trim(),
        batchYear: profBatch.trim(),
        state: profState.trim(),
        studentId: profStudentId.trim() || undefined,
      });
      setBanner({
        type: 'success',
        text: 'Participant profile saved successfully.',
      });
      setEditingProfile(false);
    } catch (err) {
      setBanner({
        type: 'error',
        text: err instanceof ApiError ? err.message : 'Unable to save participant profile.',
      });
    } finally {
      setSavingProfile(false);
    }
  };

  const openRegistrationConsent = (
    quiz: ParticipantQuizSummary,
    options?: { openLobbyAfter?: boolean }
  ) => {
    setBanner(null);
    setConsentError(null);
    setOpenLobbyAfterConsent(Boolean(options?.openLobbyAfter));
    setConsentTargetQuiz(quiz);
  };

  const handleConfirmRegistrationConsent = async (consent: RegistrationConsentSubmission) => {
    if (!consentTargetQuiz) return;
    setSubmittingConsent(true);
    setConsentError(null);
    try {
      await registerForQuiz(consentTargetQuiz.id, user, consent);
      const registeredQuiz = consentTargetQuiz;
      const shouldOpenLobby = openLobbyAfterConsent;
      setConsentTargetQuiz(null);
      setSelectedDetail(null);
      setBanner({
        type: 'success',
        text: `Confirmed! You are registered for "${registeredQuiz.title}" (${participantProfile?.participantId ?? user.participantId}). Integrity consent proof recorded.`,
      });
      await Promise.all([loadFeed(), refreshStatus()]);
      if (shouldOpenLobby) {
        setAcceptedIntegrityRules(false);
        setLobbyQuiz({ ...registeredQuiz, isRegistered: true });
      }
    } catch (err) {
      setConsentError(
        err instanceof ApiError || err instanceof Error ? err.message : 'Registration failed.'
      );
    } finally {
      setSubmittingConsent(false);
    }
  };

  const handleTourClose = async () => {
    setTourOpen(false);
    await completeDashboardTour(CURRENT_DASHBOARD_TOUR_VERSION);
  };

  const handleEnterExam = async () => {
    if (!lobbyQuiz) return;
    setStartingExam(true);
    setBanner(null);
    try {
      if (
        lobbyQuiz.config.integrityPolicy.requireFullscreen &&
        document.documentElement?.requestFullscreen &&
        !document.fullscreenElement
      ) {
        try {
          await document.documentElement.requestFullscreen();
        } catch {
          // Proceed cleanly if fullscreen is restricted by browser policy
        }
      }

      const deviceBody = {
        viewportWidth: window.innerWidth,
        viewportHeight: window.innerHeight,
        isTabletSuspected,
        fullscreenSupported: Boolean(
          document.fullscreenEnabled || document.documentElement?.requestFullscreen
        ),
      };

      if (lobbyQuiz.config?.mode !== 'INDIVIDUAL') {
        const snapshot = await joinLiveQuizRoom(lobbyQuiz.id, user, deviceBody);
        setActiveLiveSnapshot(snapshot);
      } else {
        const payload = await startOrResumeExamSession(lobbyQuiz.id, user, deviceBody);
        setActiveExamData(payload);
      }
    } catch (err) {
      setBanner({
        type: 'error',
        text:
          err instanceof ApiError || err instanceof Error
            ? err.message
            : 'Unable to enter live quiz room.',
      });
      setLobbyQuiz(null);
    } finally {
      setStartingExam(false);
    }
  };

  const handleOpenResults = async (quiz: ParticipantQuizSummary) => {
    setBanner(null);
    try {
      const res = await getParticipantQuizResults(quiz.id, user.uid ?? user.id);
      setViewingResult(res);
    } catch (err) {
      setBanner({
        type: 'error',
        text:
          err instanceof ApiError || err instanceof Error
            ? err.message
            : 'Results are not available yet.',
      });
    }
  };

  const isWrongRole = Boolean(user && user.role !== 'PARTICIPANT');
  const liveQuizzes = feed?.liveQuizzes ?? [];
  const upcomingQuizzes = feed?.upcomingQuizzes ?? [];
  const previousQuizzes = feed?.previousQuizzes ?? [];
  const registeredQuizzes = [...liveQuizzes, ...upcomingQuizzes].filter((q) => q.isRegistered);

  const canEnterQuizRoom = (quiz: ParticipantQuizSummary): boolean => {
    const isHostLiveQuiz = quiz.config.mode === 'SYNCHRONIZED';
    if (isHostLiveQuiz) {
      return (
        quiz.isRegistered && ['PUBLISHED', 'READY', 'LIVE', 'PAUSED'].includes(quiz.status)
      );
    }
    return (
      quiz.isRegistered &&
      (quiz.status === 'LIVE' || quiz.status === 'PAUSED') &&
      quiz.mySessionStatus !== 'SUBMITTED' &&
      quiz.mySessionStatus !== 'AUTO_SUBMITTED'
    );
  };

  const inputClass =
    'min-h-[44px] rounded-sm border border-[#75838A]/45 bg-[#111B20] px-3 text-sm text-[#E8E8DE] placeholder-[#75838A] focus:border-[#66D6CB] focus:outline-none';

  return (
    <main className="mx-auto w-full max-w-7xl flex-1 px-4 py-6 sm:px-6 sm:py-10 lg:px-8 space-y-10 text-[#E8E8DE]">
      <TabletNoticeBanner />

      {isWrongRole ? (
        <div className="rounded-sm border border-[#75838A]/40 bg-[#172329] p-6 space-y-4">
          <h1 className="font-display text-2xl font-bold uppercase text-[#E8E8DE]">
            Signed in as {user.role.replace('_', ' ')}
          </h1>
          <p className="text-sm text-[#E8E8DE]/80">
            To register for quizzes and enter examinations as a student participant, sign out and
            sign in with a Participant account through the unified login portal.
          </p>
          <div className="flex flex-wrap gap-3">
            {onNavigate && (
              <button
                type="button"
                onClick={() => onNavigate(getRouteForRole(user.role))}
                className="min-h-[44px] rounded-sm bg-[#B9D96B] px-5 text-xs font-bold uppercase tracking-wider text-[#111B20] hover:brightness-105 transition-all"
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
              className="min-h-[44px] rounded-sm border border-[#75838A]/45 bg-[#111B20] px-4 text-xs font-semibold uppercase tracking-wider text-[#E8E8DE] hover:border-[#66D6CB] transition-colors"
            >
              Sign Out
            </button>
          </div>
        </div>
      ) : (
        <>
          {/* Participant Identity Banner */}
          <motion.section
            data-tour="welcome-banner"
            initial={{ opacity: 0, y: 10 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.3, ease: [0.16, 1, 0.3, 1] }}
            className="relative overflow-hidden rounded-sm border border-[#75838A]/35 bg-[#0C1317] p-6 sm:p-8"
          >
            <div className="arena-grid-bg pointer-events-none absolute inset-0 opacity-35" aria-hidden="true" />
            <div className="relative flex flex-col gap-6 lg:flex-row lg:items-center lg:justify-between">
              <div className="space-y-2.5">
                <div className="flex flex-wrap items-center gap-3">
                  <div className="flex items-center gap-2 font-mono text-xs font-semibold tracking-[0.14em] uppercase text-[#66D6CB]">
                    <UserCheck className="h-4 w-4 shrink-0 text-[#B9D96B]" aria-hidden="true" />
                    <span>IMA MSN National Council 2026 · Participant Arena</span>
                  </div>
                  <button
                    type="button"
                    onClick={() => setTourOpen(true)}
                    className="inline-flex min-h-[32px] items-center gap-1.5 rounded-sm border border-[#66D6CB]/45 bg-[#111B20] px-3 text-[11px] font-semibold uppercase tracking-wider text-[#66D6CB] hover:border-[#B9D96B] hover:text-[#B9D96B] transition-colors"
                  >
                    <Compass className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Take Dashboard Tour Again</span>
                  </button>
                </div>
                <h1 className="font-display text-3xl sm:text-4xl font-extrabold tracking-tight uppercase text-[#E8E8DE]">
                  {participantProfile?.fullName ?? user.fullName}
                </h1>
                <p className="text-xs text-[#E8E8DE]/75">
                  {participantProfile?.college ? (
                    <>
                      <span>{participantProfile.college}</span>
                      <span aria-hidden="true"> · </span>
                      <span>Batch {participantProfile.batchYear || '—'}</span>
                      <span aria-hidden="true"> · </span>
                      <span>{participantProfile.state || 'India'}</span>
                    </>
                  ) : (
                    <span>{user.email} · Complete your medical college details below</span>
                  )}
                </p>
              </div>

              <div
                data-tour="dashboard-overview"
                className="grid grid-cols-2 sm:grid-cols-4 gap-5 border-t border-[#75838A]/25 pt-4 lg:border-t-0 lg:border-l lg:pl-6 lg:pt-0"
              >
                <div>
                  <p className="font-mono text-[10px] uppercase tracking-wider text-[#75838A]">
                    Participant ID
                  </p>
                  <p className="mt-1 font-mono text-sm sm:text-base font-bold text-[#66D6CB] tabular-nums">
                    {participantProfile?.participantId ?? user.participantId ?? 'Pending'}
                  </p>
                </div>
                <div>
                  <p className="font-mono text-[10px] uppercase tracking-wider text-[#75838A]">
                    Registered
                  </p>
                  <p className="mt-1 font-display text-2xl font-bold text-[#66D6CB] tabular-nums leading-none">
                    {registeredQuizzes.length}
                  </p>
                </div>
                <div>
                  <p className="font-mono text-[10px] uppercase tracking-wider text-[#75838A]">
                    Upcoming
                  </p>
                  <p className="mt-1 font-display text-2xl font-bold text-[#E8E8DE] tabular-nums leading-none">
                    {feed ? feed.totalUpcoming : '—'}
                  </p>
                </div>
                <div>
                  <p className="font-mono text-[10px] uppercase tracking-wider text-[#75838A]">
                    Completed
                  </p>
                  <p className="mt-1 font-display text-2xl font-bold text-[#B9D96B] tabular-nums leading-none">
                    {feed ? feed.totalPrevious : '—'}
                  </p>
                </div>
              </div>
            </div>
          </motion.section>

          {/* Participant Profile & Verification Section (always targetable by guided tour) */}
          <section
            data-tour="participant-profile"
            className={`rounded-sm border p-5 sm:p-6 space-y-4 ${
              needsProfileCompletion
                ? 'border-[#66D6CB]/50 bg-[#172329]'
                : 'border-[#75838A]/35 bg-[#172329]'
            }`}
          >
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="font-display text-xl sm:text-2xl font-bold uppercase text-[#E8E8DE]">
                  {needsProfileCompletion
                    ? 'Complete Your Participant Profile'
                    : 'Participant Identity & Profile'}
                </h2>
                <p className="mt-0.5 text-xs text-[#E8E8DE]/75">
                  {needsProfileCompletion
                    ? 'Add your medical college, batch year, and contact number so Quiz Masters and Administrators can verify your eligibility.'
                    : `${participantProfile?.fullName ?? user.fullName} · ${participantProfile?.college || 'College pending'} · ${participantProfile?.mobileNumber || 'Mobile pending'} · ${participantProfile?.state || 'State pending'}`}
                </p>
              </div>
              {!needsProfileCompletion && (
                <button
                  type="button"
                  onClick={() => setEditingProfile((prev) => !prev)}
                  className="min-h-[38px] rounded-sm border border-[#75838A]/45 bg-[#111B20] px-3.5 text-xs font-semibold uppercase tracking-wider text-[#E8E8DE] hover:border-[#66D6CB]"
                >
                  {editingProfile ? 'Cancel Edit' : 'Update Profile'}
                </button>
              )}
            </div>

            {(needsProfileCompletion || editingProfile) && (
              <form onSubmit={handleSaveProfile} className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                <input
                  type="text"
                  required
                  value={profName}
                  onChange={(e) => setProfName(e.target.value)}
                  placeholder="Full Name *"
                  className={inputClass}
                />
                <input
                  type="tel"
                  required
                  value={profMobile}
                  onChange={(e) => setProfMobile(e.target.value)}
                  placeholder="10-digit Mobile Number *"
                  className={inputClass}
                />
                <input
                  type="text"
                  required
                  value={profCollege}
                  onChange={(e) => setProfCollege(e.target.value)}
                  placeholder="Medical College Name *"
                  className={inputClass}
                />
                <input
                  type="text"
                  required
                  value={profBatch}
                  onChange={(e) => setProfBatch(e.target.value)}
                  placeholder="Batch Year (e.g. 2023) *"
                  className={inputClass}
                />
                <input
                  type="text"
                  required
                  value={profState}
                  onChange={(e) => setProfState(e.target.value)}
                  placeholder="State / UT *"
                  className={inputClass}
                />
                <div className="flex gap-2">
                  <input
                    type="text"
                    value={profStudentId}
                    onChange={(e) => setProfStudentId(e.target.value)}
                    placeholder="Student ID (Optional)"
                    className={`w-full ${inputClass}`}
                  />
                  <button
                    type="submit"
                    disabled={savingProfile}
                    className="min-h-[44px] shrink-0 rounded-sm bg-[#B9D96B] px-5 text-xs font-extrabold uppercase tracking-wider text-[#111B20] hover:brightness-105 disabled:opacity-60 transition-all"
                  >
                    {savingProfile ? 'Saving...' : 'Save'}
                  </button>
                </div>
              </form>
            )}
          </section>

          {banner && (
            <div
              role={banner.type === 'error' ? 'alert' : 'status'}
              className={`flex items-center justify-between rounded-sm border px-4 py-3 text-xs font-medium ${
                banner.type === 'error'
                  ? 'border-rose-400/50 bg-rose-950/50 text-rose-200'
                  : 'border-[#B9D96B]/50 bg-[#172329] text-[#B9D96B]'
              }`}
            >
              <span>{banner.text}</span>
              <button type="button" onClick={() => setBanner(null)} className="ml-4 underline">
                Dismiss
              </button>
            </div>
          )}

          {/* LIVE / ACTIVE SESSIONS SECTION */}
          {liveQuizzes.length > 0 && (
            <section className="space-y-4">
              <div className="flex items-center justify-between border-b border-[#75838A]/30 pb-3">
                <div className="flex items-center gap-2.5">
                  <Radio className="h-4 w-4 text-rose-400" aria-hidden="true" />
                  <h2 className="font-display text-2xl font-bold tracking-tight uppercase text-[#E8E8DE]">
                    Live Quiz Sessions
                  </h2>
                </div>
                <span className="font-mono text-xs font-bold uppercase text-rose-300 tabular-nums">
                  {liveQuizzes.length} active
                </span>
              </div>

              <div className="grid grid-cols-1 gap-5 md:grid-cols-2">
                {liveQuizzes.map((quiz, idx) => {
                  const canEnter = canEnterQuizRoom(quiz);
                  const isHostLiveQuiz = quiz.config.mode === 'SYNCHRONIZED';
                  return (
                    <motion.article
                      key={quiz.id}
                      initial={{ opacity: 0, y: 12 }}
                      animate={{ opacity: 1, y: 0 }}
                      transition={{ duration: 0.25, delay: idx * 0.05, ease: [0.16, 1, 0.3, 1] }}
                      onClick={() => setSelectedDetail(quiz)}
                      className="group relative cursor-pointer overflow-hidden rounded-sm border border-[#66D6CB]/50 bg-[#172329] hover:border-[#B9D96B] transition-colors"
                    >
                      {quiz.flyer?.displayUrl && (
                        <FlyerImage flyer={quiz.flyer} title={quiz.title} category={quiz.category} />
                      )}
                      <div className="p-5 space-y-4">
                        <div className="space-y-1.5">
                          <p className="font-mono text-[11px] uppercase tracking-wider text-rose-300">
                            <span>{quiz.status === 'LIVE' ? 'Live Now' : quiz.status}</span>
                            <span aria-hidden="true" className="text-[#75838A]"> · </span>
                            <span className="text-[#66D6CB]">
                              {isHostLiveQuiz ? 'Host-Controlled Live' : 'Self-Paced'}
                            </span>
                            <span aria-hidden="true" className="text-[#75838A]"> · </span>
                            <span className="text-[#75838A]">{quiz.organizingCommittee}</span>
                          </p>
                          <h3 className="font-display text-2xl font-bold uppercase text-[#E8E8DE] group-hover:text-[#B9D96B] transition-colors">
                            {quiz.title}
                          </h3>
                          {quiz.shortDescription && (
                            <p className="text-sm text-[#E8E8DE]/75 line-clamp-2">
                              {quiz.shortDescription}
                            </p>
                          )}
                        </div>

                        <div
                          className="flex flex-wrap items-center gap-2.5 pt-3 border-t border-[#75838A]/25"
                          onClick={(e) => e.stopPropagation()}
                        >
                          {canEnter ? (
                            <button
                              type="button"
                              onClick={() => {
                                setAcceptedIntegrityRules(false);
                                setLobbyQuiz(quiz);
                              }}
                              className="inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-sm bg-[#B9D96B] px-5 text-xs font-extrabold uppercase tracking-wider text-[#111B20] hover:brightness-105 transition-all"
                            >
                              {isHostLiveQuiz
                                ? quiz.status === 'LIVE' || quiz.status === 'PAUSED'
                                  ? 'Join Live Quiz Session'
                                  : 'Enter Live Waiting Room'
                                : 'Enter Examination Lobby'}
                            </button>
                          ) : !quiz.isRegistered && quiz.registrationOpen ? (
                            <button
                              type="button"
                              onClick={() => openRegistrationConsent(quiz, { openLobbyAfter: true })}
                              className="inline-flex min-h-[44px] items-center justify-center rounded-sm bg-[#66D6CB] px-5 text-xs font-extrabold uppercase tracking-wider text-[#111B20] hover:brightness-105 transition-all"
                            >
                              Register &amp; Join Live
                            </button>
                          ) : null}

                          <button
                            type="button"
                            onClick={() => setSelectedDetail(quiz)}
                            className="inline-flex min-h-[44px] items-center justify-center rounded-sm border border-[#75838A]/45 bg-[#111B20] px-4 text-xs font-semibold uppercase tracking-wider text-[#E8E8DE] hover:border-[#66D6CB] transition-colors"
                          >
                            View Details
                          </button>
                        </div>
                      </div>
                    </motion.article>
                  );
                })}
              </div>
            </section>
          )}

          {/* MY REGISTRATIONS & QUICK ENTRY */}
          <section
            data-tour="my-registrations"
            className="rounded-sm border border-[#75838A]/35 bg-[#172329] p-5 sm:p-6 space-y-4"
          >
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#75838A]/25 pb-3">
              <div>
                <p className="font-mono text-[11px] font-bold uppercase tracking-[0.16em] text-[#66D6CB]">
                  Enrollment &amp; Quick Entry
                </p>
                <h2 className="font-display text-2xl font-bold uppercase text-[#E8E8DE]">
                  My Registered Quizzes
                </h2>
              </div>
              <span className="font-mono text-xs text-[#E8E8DE]/75 tabular-nums">
                {registeredQuizzes.length} enrolled
              </span>
            </div>

            {registeredQuizzes.length === 0 ? (
              <p className="text-xs text-[#E8E8DE]/75">
                You have not enrolled in any upcoming or active quizzes yet. Review the mandatory
                integrity disclosure when registering on any upcoming event card below.
              </p>
            ) : (
              <div className="grid grid-cols-1 gap-3 md:grid-cols-2 lg:grid-cols-3">
                {registeredQuizzes.map((quiz) => {
                  const canEnter = canEnterQuizRoom(quiz);
                  return (
                    <div
                      key={quiz.id}
                      className="flex flex-col justify-between gap-3 rounded-sm border border-[#75838A]/35 bg-[#111B20] p-4"
                    >
                      <div className="space-y-1">
                        <p className="font-mono text-[10px] uppercase tracking-wider text-[#B9D96B]">
                          Registered · {quiz.status}
                        </p>
                        <h3 className="font-display text-lg font-bold uppercase text-[#E8E8DE]">
                          {quiz.title}
                        </h3>
                        <p className="text-xs text-[#75838A] tabular-nums">
                          {formatDateTime(quiz.quizStartsAt)}
                        </p>
                      </div>
                      <div className="flex flex-wrap gap-2">
                        {canEnter && (
                          <button
                            type="button"
                            onClick={() => {
                              setAcceptedIntegrityRules(false);
                              setLobbyQuiz(quiz);
                            }}
                            className="min-h-[38px] flex-1 rounded-sm bg-[#B9D96B] px-3 text-xs font-extrabold uppercase tracking-wider text-[#111B20] hover:brightness-105"
                          >
                            Enter Exam Lobby
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => setSelectedDetail(quiz)}
                          className="min-h-[38px] rounded-sm border border-[#75838A]/45 px-3 text-xs font-semibold uppercase tracking-wider text-[#E8E8DE] hover:border-[#66D6CB]"
                        >
                          Details
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </section>

          {/* SECTION 1: UPCOMING QUIZZES (WARM IVORY EXHIBITION BAND) */}
          <section
            data-tour="upcoming-exams"
            aria-labelledby="upcoming-quizzes-heading"
            className="rounded-sm border border-[#111B20]/20 bg-[#E8E8DE] text-[#111B20] p-5 sm:p-7 space-y-6"
          >
            <div className="flex flex-wrap items-end justify-between gap-3 border-b border-[#111B20]/20 pb-4">
              <div>
                <p className="font-mono text-[11px] font-bold uppercase tracking-[0.16em] text-[#75838A]">
                  01 / Schedule
                </p>
                <h2
                  id="upcoming-quizzes-heading"
                  className="font-display text-3xl font-extrabold tracking-tight uppercase text-[#111B20]"
                >
                  Upcoming Quizzes
                </h2>
                <p className="mt-0.5 text-xs text-[#111B20]/75">
                  Published IMA MSN examinations scheduled for upcoming dates.
                </p>
              </div>
              <div
                data-tour="open-eligibility"
                className="flex flex-wrap items-center gap-3 rounded-sm border border-[#111B20]/20 bg-[#F4F4EC] px-3 py-2"
              >
                <span className="font-mono text-[11px] font-semibold uppercase tracking-wider text-[#111B20]">
                  Eligibility &amp; Capacity Verified Live
                </span>
                {feed && feed.totalUpcoming > 0 && (
                  <span className="font-mono text-xs text-[#111B20]/70 tabular-nums">
                    Showing {upcomingQuizzes.length} of {feed.totalUpcoming}
                  </span>
                )}
                {(feed?.hasMoreUpcoming || seeAllUpcoming) && (
                  <button
                    type="button"
                    onClick={() => setSeeAllUpcoming((prev) => !prev)}
                    className="inline-flex min-h-[36px] items-center gap-1 rounded-sm border border-[#111B20]/30 bg-[#E8E8DE] px-3 text-xs font-bold uppercase tracking-wider text-[#111B20] hover:bg-[#111B20] hover:text-[#E8E8DE] transition-colors whitespace-nowrap"
                  >
                    <span>{seeAllUpcoming ? 'Show Fewer' : 'See All'}</span>
                    <ChevronRight className="h-3.5 w-3.5" aria-hidden="true" />
                  </button>
                )}
              </div>
            </div>

            {loading && !feed ? (
              <SectionPulseLoader label="Fetching upcoming national & intercollege quizzes..." cards={3} />
            ) : upcomingQuizzes.length === 0 ? (
              <div className="rounded-sm border border-dashed border-[#111B20]/30 bg-[#F4F4EC] px-6 py-10 text-center">
                <Calendar className="mx-auto h-7 w-7 text-[#111B20]/70" aria-hidden="true" />
                <p className="mt-2.5 font-display text-xl font-bold uppercase text-[#111B20]">
                  No Upcoming Quizzes Scheduled
                </p>
                <p className="mt-1 text-xs text-[#111B20]/70">
                  New national council, state-level, and intercollege quizzes will appear here once published.
                </p>
              </div>
            ) : (
              <div className="grid grid-cols-1 gap-5 md:grid-cols-2 lg:grid-cols-3">
                {upcomingQuizzes.map((quiz, idx) => {
                  const canEnter = canEnterQuizRoom(quiz);
                  const regStatusLabel = quiz.isRegistered
                    ? 'Registered'
                    : quiz.registrationOpen
                      ? 'Registration Open'
                      : 'Registration Closed';
                  const seatPct = Math.min(
                    100,
                    Math.max(4, Math.round((quiz.registrationCount / Math.max(1, quiz.participantCapacity)) * 100))
                  );

                  return (
                    <motion.article
                      key={quiz.id}
                      initial={{ opacity: 0, y: 12 }}
                      animate={{ opacity: 1, y: 0 }}
                      transition={{ duration: 0.25, delay: Math.min(idx * 0.04, 0.2), ease: [0.16, 1, 0.3, 1] }}
                      onClick={() => setSelectedDetail(quiz)}
                      className="group flex cursor-pointer flex-col overflow-hidden rounded-sm border border-[#111B20]/25 bg-[#F4F4EC] hover:border-[#111B20] transition-colors"
                    >
                      {quiz.flyer?.displayUrl && (
                        <FlyerImage
                          flyer={quiz.flyer}
                          title={quiz.title}
                          category={quiz.category}
                        />
                      )}

                      <div className="flex flex-1 flex-col justify-between p-5 space-y-4">
                        <div className="space-y-2.5">
                          <div className="font-mono text-[11px] uppercase tracking-wider text-[#75838A]">
                            <span
                              className={`font-bold ${
                                quiz.isRegistered
                                  ? 'text-emerald-800'
                                  : quiz.registrationOpen
                                    ? 'text-[#111B20]'
                                    : 'text-[#75838A]'
                              }`}
                            >
                              {regStatusLabel}
                            </span>
                            <span aria-hidden="true"> · </span>
                            <span>{quiz.category}</span>
                            <span aria-hidden="true"> · </span>
                            <span className="tabular-nums">
                              {quiz.registrationCount}/{quiz.participantCapacity} seats
                            </span>
                          </div>

                          <div className="h-1 w-full overflow-hidden bg-[#111B20]/10">
                            <div
                              className={`h-full transition-all duration-300 ${
                                seatPct >= 90 ? 'bg-rose-600' : 'bg-[#111B20]'
                              }`}
                              style={{ width: `${seatPct}%` }}
                            />
                          </div>

                          <h3 className="font-display text-2xl font-bold uppercase text-[#111B20] group-hover:underline">
                            {quiz.title}
                          </h3>

                          {quiz.shortDescription && (
                            <p className="text-sm text-[#111B20]/75 line-clamp-2">
                              {quiz.shortDescription}
                            </p>
                          )}

                          <dl className="space-y-1.5 border-t border-[#111B20]/15 pt-3 text-xs text-[#111B20]/80">
                            <div className="flex items-start justify-between gap-2">
                              <dt className="text-[#75838A] shrink-0">Exam Date &amp; Time</dt>
                              <dd className="text-right font-mono font-medium text-[#111B20] tabular-nums">
                                {formatDateTime(quiz.quizStartsAt)}
                              </dd>
                            </div>
                            <div className="flex items-start justify-between gap-2">
                              <dt className="text-[#75838A] shrink-0">Reg. Deadline</dt>
                              <dd className="text-right font-mono font-medium text-[#111B20] tabular-nums">
                                {formatDateTime(quiz.registrationClosesAt)}
                              </dd>
                            </div>
                            <div className="flex items-start justify-between gap-2">
                              <dt className="text-[#75838A] shrink-0">Eligibility</dt>
                              <dd className="text-right text-[#111B20]/80 line-clamp-1">
                                {quiz.eligibilityCriteria || 'Open to eligible students'}
                              </dd>
                            </div>
                          </dl>
                        </div>

                        <div
                          className="flex flex-col gap-2 border-t border-[#111B20]/15 pt-3"
                          onClick={(e) => e.stopPropagation()}
                        >
                          {!quiz.isRegistered && quiz.registrationOpen && (
                            <button
                              type="button"
                              onClick={() => openRegistrationConsent(quiz)}
                              className="w-full min-h-[44px] rounded-sm bg-[#111B20] px-4 text-xs font-extrabold uppercase tracking-wider text-[#B9D96B] hover:bg-[#1E2E36] transition-colors"
                            >
                              Register Now
                            </button>
                          )}

                          {canEnter && (
                            <button
                              type="button"
                              onClick={() => {
                                setAcceptedIntegrityRules(false);
                                setLobbyQuiz(quiz);
                              }}
                              className="w-full min-h-[44px] rounded-sm bg-[#B9D96B] px-4 text-xs font-extrabold uppercase tracking-wider text-[#111B20] hover:brightness-105 transition-all"
                            >
                              Enter Live Waiting Room
                            </button>
                          )}

                          <button
                            type="button"
                            onClick={() => setSelectedDetail(quiz)}
                            className="w-full min-h-[42px] rounded-sm border border-[#111B20]/30 bg-transparent px-4 text-xs font-bold uppercase tracking-wider text-[#111B20] hover:bg-[#111B20]/5 transition-colors"
                          >
                            View Details
                          </button>
                        </div>
                      </div>
                    </motion.article>
                  );
                })}
              </div>
            )}
          </section>

          {/* EXAMINATION INSTRUCTIONS & INTEGRITY GUIDELINES */}
          <section
            data-tour="exam-instructions"
            className="rounded-sm border border-[#75838A]/35 bg-[#0C1317] p-5 sm:p-6 space-y-3"
          >
            <div className="flex items-center gap-2 font-mono text-xs font-semibold uppercase tracking-wider text-[#66D6CB]">
              <ShieldCheck className="h-4 w-4 text-[#B9D96B]" aria-hidden="true" />
              <span>Examination Instructions &amp; Integrity Notice</span>
            </div>
            <p className="text-xs leading-relaxed text-[#E8E8DE]/80">
              All examinations enforce single-session locking, server-authoritative timers, and
              mode-based browser integrity monitoring (fullscreen exits, tab/focus shifts,
              clipboard actions, and network interruptions). Only browser events within the exam
              tab are logged—no webcam, microphone, or background system monitoring is used.
            </p>
          </section>

          {/* SECTION 2: PREVIOUS QUIZZES CARD */}
          <section
            data-tour="results-leaderboard"
            aria-labelledby="previous-quizzes-heading"
            className="rounded-sm border border-[#75838A]/35 bg-[#172329] p-5 sm:p-7 space-y-6"
          >
            <div className="flex flex-wrap items-end justify-between gap-3 border-b border-[#75838A]/25 pb-4">
              <div>
                <p className="font-mono text-[11px] font-bold uppercase tracking-[0.16em] text-[#66D6CB]">
                  02 / Archive
                </p>
                <h2
                  id="previous-quizzes-heading"
                  className="font-display text-3xl font-extrabold tracking-tight uppercase text-[#E8E8DE]"
                >
                  Previous Quizzes
                </h2>
                <p className="mt-0.5 text-xs text-[#E8E8DE]/75">
                  Completed examinations and official Administrator-approved result archives.
                </p>
              </div>
              <div className="flex items-center gap-3">
                {feed && feed.totalPrevious > 0 && (
                  <span className="font-mono text-xs text-[#75838A] tabular-nums">
                    Showing {previousQuizzes.length} of {feed.totalPrevious}
                  </span>
                )}
                {(feed?.hasMorePrevious || seeAllPrevious) && (
                  <button
                    type="button"
                    onClick={() => setSeeAllPrevious((prev) => !prev)}
                    className="inline-flex min-h-[40px] items-center gap-1 rounded-sm border border-[#75838A]/45 bg-[#111B20] px-3.5 text-xs font-bold uppercase tracking-wider text-[#E8E8DE] hover:border-[#B9D96B] transition-colors whitespace-nowrap"
                  >
                    <span>{seeAllPrevious ? 'Show Fewer' : 'See All'}</span>
                    <ChevronRight className="h-3.5 w-3.5" aria-hidden="true" />
                  </button>
                )}
              </div>
            </div>

            {loading && !feed ? (
              <SectionPulseLoader label="Loading completed quiz archives..." cards={3} />
            ) : previousQuizzes.length === 0 ? (
              <div className="rounded-sm border border-dashed border-[#75838A]/35 bg-[#111B20] px-6 py-10 text-center">
                <Award className="mx-auto h-7 w-7 text-[#75838A]" aria-hidden="true" />
                <p className="mt-2.5 font-display text-xl font-bold uppercase text-[#E8E8DE]">
                  No Previous Quizzes Available
                </p>
                <p className="mt-1 text-xs text-[#E8E8DE]/70">
                  Completed quizzes and approved official results will appear here after examinations conclude.
                </p>
              </div>
            ) : (
              <div className="grid grid-cols-1 gap-5 md:grid-cols-2 lg:grid-cols-3">
                {previousQuizzes.map((quiz, idx) => (
                  <motion.article
                    key={quiz.id}
                    initial={{ opacity: 0, y: 12 }}
                    animate={{ opacity: 1, y: 0 }}
                    transition={{ duration: 0.25, delay: Math.min(idx * 0.04, 0.2), ease: [0.16, 1, 0.3, 1] }}
                    onClick={() => setSelectedDetail(quiz)}
                    className="group flex cursor-pointer flex-col overflow-hidden rounded-sm border border-[#75838A]/35 bg-[#111B20] hover:border-[#66D6CB] transition-colors"
                  >
                    {quiz.flyer?.displayUrl && (
                      <FlyerImage
                        flyer={quiz.flyer}
                        title={quiz.title}
                        category={quiz.category}
                      />
                    )}

                    <div className="flex flex-1 flex-col justify-between p-5 space-y-4">
                      <div className="space-y-2.5">
                        <div className="font-mono text-[11px] uppercase tracking-wider text-[#75838A]">
                          <span
                            className={`font-bold ${
                              quiz.resultsPublished ? 'text-[#B9D96B]' : 'text-amber-300'
                            }`}
                          >
                            {quiz.resultsPublished ? 'Results Published' : 'Results Pending Approval'}
                          </span>
                          <span aria-hidden="true"> · </span>
                          <span className="text-[#66D6CB]">{quiz.category}</span>
                        </div>

                        <h3 className="font-display text-2xl font-bold uppercase text-[#E8E8DE] group-hover:text-[#66D6CB] transition-colors">
                          {quiz.title}
                        </h3>

                        <dl className="space-y-1.5 border-t border-[#75838A]/20 pt-3 text-xs text-[#E8E8DE]/75">
                          <div className="flex items-start justify-between gap-2">
                            <dt className="text-[#75838A] shrink-0">Examination Date</dt>
                            <dd className="text-right font-mono text-[#E8E8DE] tabular-nums">
                              {formatDateOnly(quiz.quizStartsAt || quiz.endedAt)}
                            </dd>
                          </div>
                          <div className="flex items-start justify-between gap-2">
                            <dt className="text-[#75838A] shrink-0">Organizing Committee</dt>
                            <dd className="text-right line-clamp-1">{quiz.organizingCommittee}</dd>
                          </div>
                          <div className="flex items-start justify-between gap-2">
                            <dt className="text-[#75838A] shrink-0">Publication Status</dt>
                            <dd className="text-right font-medium text-[#E8E8DE]">
                              {quiz.resultsPublished ? 'Officially Published' : 'Not Published Yet'}
                            </dd>
                          </div>
                        </dl>
                      </div>

                      <div
                        className="flex flex-col gap-2 border-t border-[#75838A]/20 pt-3"
                        onClick={(e) => e.stopPropagation()}
                      >
                        {quiz.resultsPublished && (
                          <button
                            type="button"
                            onClick={() => void handleOpenResults(quiz)}
                            className="inline-flex w-full min-h-[44px] items-center justify-center gap-2 rounded-sm bg-[#B9D96B] px-4 text-xs font-extrabold uppercase tracking-wider text-[#111B20] hover:brightness-105 transition-all"
                          >
                            <Award className="h-4 w-4" aria-hidden="true" />
                            View Official Results
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => setSelectedDetail(quiz)}
                          className="w-full min-h-[42px] rounded-sm border border-[#75838A]/45 bg-[#172329] px-4 text-xs font-semibold uppercase tracking-wider text-[#E8E8DE] hover:border-[#66D6CB] transition-colors"
                        >
                          View Details
                        </button>
                      </div>
                    </div>
                  </motion.article>
                ))}
              </div>
            )}
          </section>
        </>
      )}

      {/* Event Details Modal */}
      {selectedDetail && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-[#090F12]/80 backdrop-blur-[2px] p-4 overflow-y-auto"
          role="dialog"
          aria-modal="true"
          aria-label="Event details"
        >
          <motion.div
            initial={{ opacity: 0, scale: 0.97, y: 8 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            transition={{ duration: 0.2, ease: [0.16, 1, 0.3, 1] }}
            className="my-6 w-full max-w-2xl overflow-hidden rounded-sm border border-[#75838A]/45 bg-[#172329] text-[#E8E8DE] shadow-2xl"
          >
            <FlyerImage
              flyer={selectedDetail.flyer}
              title={selectedDetail.title}
              category={selectedDetail.category}
            />
            <div className="p-6 space-y-5">
              <div className="flex items-start justify-between gap-3">
                <div>
                  <p className="font-mono text-xs uppercase tracking-wider text-[#66D6CB]">
                    {selectedDetail.organizingCommittee} · {selectedDetail.category}
                  </p>
                  <h2 className="mt-1 font-display text-3xl font-extrabold uppercase text-[#E8E8DE]">
                    {selectedDetail.title}
                  </h2>
                </div>
                <button
                  type="button"
                  onClick={() => setSelectedDetail(null)}
                  aria-label="Close event details"
                  className="p-2 rounded-sm text-[#75838A] hover:bg-[#111B20] hover:text-[#E8E8DE]"
                >
                  <X className="h-5 w-5" aria-hidden="true" />
                </button>
              </div>

              {(selectedDetail.detailedDescription || selectedDetail.shortDescription) && (
                <p className="text-sm leading-relaxed text-[#E8E8DE]/80">
                  {selectedDetail.detailedDescription || selectedDetail.shortDescription}
                </p>
              )}

              <div className="grid grid-cols-1 gap-2 rounded-sm border border-[#75838A]/30 bg-[#111B20] p-4 text-xs sm:grid-cols-2">
                <p>
                  <strong className="text-[#75838A]">Exam Date &amp; Time:</strong>{' '}
                  {formatDateTime(selectedDetail.quizStartsAt)}
                </p>
                <p>
                  <strong className="text-[#75838A]">Registration Deadline:</strong>{' '}
                  {formatDateTime(selectedDetail.registrationClosesAt)}
                </p>
                <p>
                  <strong className="text-[#75838A]">Eligibility:</strong>{' '}
                  {selectedDetail.eligibilityCriteria || 'All eligible'}
                </p>
                <p>
                  <strong className="text-[#75838A]">Target Audience:</strong>{' '}
                  {selectedDetail.targetAudience || 'MBBS Students'}
                </p>
                <p>
                  <strong className="text-[#75838A]">College Restrictions:</strong>{' '}
                  {selectedDetail.collegeRestrictions || 'None'}
                </p>
                <p>
                  <strong className="text-[#75838A]">Batch Restrictions:</strong>{' '}
                  {selectedDetail.yearRestrictions || 'None'}
                </p>
                <p>
                  <strong className="text-[#75838A]">Mode:</strong>{' '}
                  {selectedDetail.config.mode === 'SYNCHRONIZED'
                    ? 'Host-Controlled Live Quiz'
                    : 'Self-Paced Examination'}
                </p>
                <p>
                  <strong className="text-[#75838A]">Duration &amp; Seats:</strong>{' '}
                  <span className="font-mono tabular-nums">
                    {selectedDetail.durationMinutes} min · {selectedDetail.registrationCount}/
                    {selectedDetail.participantCapacity}
                  </span>
                </p>
              </div>

              {selectedDetail.instructions && (
                <div className="space-y-1 text-xs text-[#E8E8DE]/75">
                  <p className="font-semibold text-[#E8E8DE]">Examination Instructions</p>
                  <p>{selectedDetail.instructions}</p>
                </div>
              )}

              <div className="flex flex-wrap justify-end gap-3 border-t border-[#75838A]/25 pt-4">
                <button
                  type="button"
                  onClick={() => setSelectedDetail(null)}
                  className="min-h-[44px] rounded-sm border border-[#75838A]/45 px-4 text-xs font-semibold uppercase tracking-wider text-[#E8E8DE] hover:border-[#66D6CB]"
                >
                  Close
                </button>
                {user?.role === 'PARTICIPANT' && selectedDetail.resultsPublished && (
                  <button
                    type="button"
                    onClick={() => {
                      const target = selectedDetail;
                      setSelectedDetail(null);
                      void handleOpenResults(target);
                    }}
                    className="inline-flex min-h-[44px] items-center gap-2 rounded-sm bg-[#B9D96B] px-5 text-xs font-extrabold uppercase tracking-wider text-[#111B20] hover:brightness-105"
                  >
                    <Award className="h-4 w-4" aria-hidden="true" />
                    View Results
                  </button>
                )}
                {user?.role === 'PARTICIPANT' && canEnterQuizRoom(selectedDetail) && (
                  <button
                    type="button"
                    onClick={() => {
                      setAcceptedIntegrityRules(false);
                      setLobbyQuiz(selectedDetail);
                      setSelectedDetail(null);
                    }}
                    className="min-h-[44px] rounded-sm bg-[#B9D96B] px-5 text-xs font-extrabold uppercase tracking-wider text-[#111B20] hover:brightness-105"
                  >
                    Enter Live Quiz Room
                  </button>
                )}
                {user?.role === 'PARTICIPANT' &&
                  !selectedDetail.isRegistered &&
                  selectedDetail.registrationOpen &&
                  ['PUBLISHED', 'READY', 'LIVE'].includes(selectedDetail.status) && (
                    <button
                      type="button"
                      onClick={() => openRegistrationConsent(selectedDetail)}
                      className="min-h-[44px] rounded-sm bg-[#B9D96B] px-5 text-xs font-extrabold uppercase tracking-wider text-[#111B20] hover:brightness-105"
                    >
                      Register Now
                    </button>
                  )}
              </div>
            </div>
          </motion.div>
        </div>
      )}

      {/* Pre-Examination Lobby & Integrity Disclosure Modal */}
      {lobbyQuiz && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-[#090F12]/85 backdrop-blur-[2px] p-4 overflow-y-auto"
          role="dialog"
          aria-modal="true"
          aria-labelledby="exam-lobby-title"
        >
          <motion.div
            initial={{ opacity: 0, scale: 0.97, y: 8 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            transition={{ duration: 0.2, ease: [0.16, 1, 0.3, 1] }}
            className="my-6 w-full max-w-xl rounded-sm border border-[#75838A]/45 bg-[#172329] text-[#E8E8DE] p-6 space-y-5 shadow-2xl"
          >
            <div className="flex items-start justify-between gap-3 border-b border-[#75838A]/25 pb-3">
              <div>
                <p className="font-mono text-xs font-semibold uppercase tracking-wider text-[#66D6CB]">
                  Pre-Examination Verification
                </p>
                <h2 id="exam-lobby-title" className="mt-1 font-display text-2xl font-bold uppercase text-[#E8E8DE]">
                  {lobbyQuiz.title}
                </h2>
              </div>
              <button
                type="button"
                onClick={() => setLobbyQuiz(null)}
                aria-label="Close examination lobby"
                className="p-2 rounded-sm text-[#75838A] hover:bg-[#111B20] hover:text-[#E8E8DE]"
              >
                <X className="h-5 w-5" aria-hidden="true" />
              </button>
            </div>

            <TabletNoticeBanner alwaysShowAdvisory={isTabletSuspected} />

            {/* Browser Capability Check */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 rounded-sm border border-[#75838A]/30 bg-[#111B20] p-3.5 text-xs">
              <div className="flex items-center gap-2">
                <CheckCircle2 className="h-4 w-4 text-[#B9D96B] shrink-0" aria-hidden="true" />
                <span>Registration Verified</span>
              </div>
              <div className="flex items-center gap-2">
                <Users className="h-4 w-4 text-[#66D6CB] shrink-0" aria-hidden="true" />
                <span>Page Visibility API Active</span>
              </div>
              <div className="flex items-center gap-2">
                <Maximize2 className="h-4 w-4 text-[#66D6CB] shrink-0" aria-hidden="true" />
                <span>
                  Fullscreen API:{' '}
                  {typeof document !== 'undefined' &&
                  Boolean(document.fullscreenEnabled || document.documentElement?.requestFullscreen)
                    ? 'Supported'
                    : 'Limited on browser'}
                </span>
              </div>
              <div className="flex items-center gap-2">
                <Clock className="h-4 w-4 text-[#B9D96B] shrink-0" aria-hidden="true" />
                <span className="font-mono tabular-nums">
                  {lobbyQuiz.durationMinutes} min · {lobbyQuiz.config.mode}
                </span>
              </div>
            </div>

            {/* Instructions & Integrity Disclosure */}
            <div className="space-y-3 text-xs leading-relaxed text-[#E8E8DE]/80">
              <div>
                <p className="font-semibold text-[#E8E8DE]">Instructions</p>
                <p className="mt-0.5">{lobbyQuiz.instructions}</p>
              </div>

              <div className="rounded-sm border border-[#75838A]/30 bg-[#111B20] p-3.5 space-y-1.5">
                <div className="flex items-center gap-1.5 font-semibold text-[#66D6CB]">
                  <ShieldCheck className="h-4 w-4" aria-hidden="true" />
                  <span>Examination Integrity Monitoring Disclosure</span>
                </div>
                <p>
                  During the examination, fullscreen exits, tab switches, browser focus loss,
                  interruption duration, and copy/paste/context-menu attempts are recorded with
                  server timestamps. A subtle watermark with your Participant ID will appear on
                  screen. Recorded signals are reviewed by the organizing committee and never
                  auto-disqualify you on a single interruption.
                </p>
              </div>
            </div>

            <label className="flex items-start gap-2.5 text-xs text-[#E8E8DE] cursor-pointer">
              <input
                type="checkbox"
                checked={acceptedIntegrityRules}
                onChange={(e) => setAcceptedIntegrityRules(e.target.checked)}
                className="mt-0.5 h-4 w-4 rounded-sm border-[#75838A] bg-[#111B20] accent-[#B9D96B]"
              />
              <span>
                I understand the examination rules and consent to browser integrity monitoring
                during this session.
              </span>
            </label>

            <div className="flex flex-col-reverse gap-2.5 sm:flex-row sm:justify-end border-t border-[#75838A]/25 pt-4">
              <button
                type="button"
                onClick={() => setLobbyQuiz(null)}
                className="min-h-[46px] rounded-sm border border-[#75838A]/45 bg-[#111B20] px-4 text-xs font-semibold uppercase tracking-wider text-[#E8E8DE]"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={!acceptedIntegrityRules || startingExam}
                onClick={() => void handleEnterExam()}
                className="min-h-[46px] rounded-sm bg-[#B9D96B] px-5 text-xs font-extrabold uppercase tracking-wider text-[#111B20] hover:brightness-105 disabled:opacity-50"
              >
                {startingExam
                  ? 'Preparing Session...'
                  : lobbyQuiz.config.mode === 'SYNCHRONIZED'
                    ? 'Enter Fullscreen & Join Live Session'
                    : 'Enter Fullscreen & Begin Examination'}
              </button>
            </div>
          </motion.div>
        </div>
      )}

      {/* Approved Results & Precomputed Leaderboard Modal */}
      {viewingResult && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-[#090F12]/85 backdrop-blur-[2px] p-4 overflow-y-auto"
          role="dialog"
          aria-modal="true"
          aria-labelledby="results-modal-title"
        >
          <motion.div
            initial={{ opacity: 0, scale: 0.97, y: 8 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            transition={{ duration: 0.2, ease: [0.16, 1, 0.3, 1] }}
            className="my-6 max-h-[90vh] w-full max-w-3xl overflow-y-auto rounded-sm border border-[#75838A]/45 bg-[#172329] text-[#E8E8DE] p-6 space-y-6 shadow-2xl"
          >
            <div className="flex items-start justify-between gap-3 border-b border-[#75838A]/25 pb-4">
              <div>
                <p className="font-mono text-xs font-semibold uppercase tracking-wider text-[#B9D96B]">
                  Approved &amp; Published Results
                </p>
                <h2 id="results-modal-title" className="mt-1 font-display text-3xl font-extrabold uppercase text-[#E8E8DE]">
                  {viewingResult.quizTitle}
                </h2>
              </div>
              <button
                type="button"
                onClick={() => setViewingResult(null)}
                aria-label="Close results"
                className="p-2 rounded-sm text-[#75838A] hover:bg-[#111B20] hover:text-[#E8E8DE]"
              >
                <X className="h-5 w-5" aria-hidden="true" />
              </button>
            </div>

            {viewingResult.myResult && (
              <section className="grid grid-cols-2 gap-3 rounded-sm border border-[#B9D96B]/40 bg-[#111B20] p-4 sm:grid-cols-5 text-xs">
                <div>
                  <span className="text-[#75838A] block">Your Rank</span>
                  <span className="font-display text-2xl font-bold text-[#B9D96B] tabular-nums">
                    #{viewingResult.myResult.rank}
                  </span>
                </div>
                <div>
                  <span className="text-[#75838A] block">Final Score</span>
                  <span className="font-mono text-lg font-bold text-[#E8E8DE] tabular-nums">
                    {viewingResult.myResult.totalScore} / {viewingResult.myResult.maxPossibleScore}
                  </span>
                </div>
                <div>
                  <span className="text-[#75838A] block">Correct</span>
                  <span className="font-mono text-lg font-bold text-[#B9D96B] tabular-nums">
                    {viewingResult.myResult.correctCount}
                  </span>
                </div>
                <div>
                  <span className="text-[#75838A] block">Incorrect</span>
                  <span className="font-mono text-lg font-bold text-rose-400 tabular-nums">
                    {viewingResult.myResult.incorrectCount}
                  </span>
                </div>
                <div>
                  <span className="text-[#75838A] block">Response Time</span>
                  <span className="font-mono text-lg font-bold text-[#66D6CB] tabular-nums">
                    {(viewingResult.myResult.totalResponseTimeMs / 1000).toFixed(1)}s
                  </span>
                </div>
              </section>
            )}

            {viewingResult.leaderboard.length > 0 && (
              <section className="space-y-2.5">
                <h3 className="font-display text-lg font-bold uppercase text-[#E8E8DE]">
                  Official Leaderboard
                </h3>
                <div className="overflow-x-auto rounded-sm border border-[#75838A]/35">
                  <table className="w-full text-left text-xs">
                    <thead className="border-b border-[#75838A]/30 bg-[#111B20] text-[#75838A] uppercase font-mono">
                      <tr>
                        <th className="px-3 py-2.5 font-semibold">Rank</th>
                        <th className="px-3 py-2.5 font-semibold">Participant</th>
                        <th className="px-3 py-2.5 font-semibold">College / Batch</th>
                        <th className="px-3 py-2.5 font-semibold text-right">Score</th>
                        <th className="px-3 py-2.5 font-semibold text-right">Time</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#75838A]/20">
                      {viewingResult.leaderboard.map((row) => (
                        <tr
                          key={row.participantId}
                          className={
                            row.rank === 1
                              ? 'bg-[#B9D96B]/10'
                              : row.rank === 2
                                ? 'bg-[#66D6CB]/10'
                                : row.rank === 3
                                  ? 'bg-white/5'
                                  : ''
                          }
                        >
                          <td className="px-3 py-2 font-mono font-bold tabular-nums">
                            <span
                              className={
                                row.rank === 1
                                  ? 'text-[#B9D96B]'
                                  : row.rank === 2
                                    ? 'text-[#66D6CB]'
                                    : 'text-[#E8E8DE]'
                              }
                            >
                              #{row.rank}
                            </span>
                          </td>
                          <td className="px-3 py-2 font-semibold text-[#E8E8DE]">
                            {row.participantName}
                          </td>
                          <td className="px-3 py-2 text-[#E8E8DE]/75">
                            {row.college} · {row.batchYear}
                          </td>
                          <td className="px-3 py-2 text-right font-mono font-semibold text-[#E8E8DE] tabular-nums">
                            {row.totalScore} / {row.maxPossibleScore}
                          </td>
                          <td className="px-3 py-2 text-right font-mono tabular-nums text-[#75838A]">
                            {(row.totalResponseTimeMs / 1000).toFixed(1)}s
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </section>
            )}

            {viewingResult.answerReview && viewingResult.answerReview.length > 0 && (
              <section className="space-y-3">
                <h3 className="font-display text-lg font-bold uppercase text-[#E8E8DE]">
                  Authorized Answer Key &amp; Explanations
                </h3>
                {viewingResult.answerReview.map((item, idx) => (
                  <div
                    key={item.questionId}
                    className="rounded-sm border border-[#75838A]/30 bg-[#111B20] p-4 text-xs space-y-1.5"
                  >
                    <div className="flex items-center justify-between font-mono text-[#75838A]">
                      <span>Q{idx + 1}</span>
                      <span>
                        Awarded: {item.awardedMarks} / {item.maxMarks}
                      </span>
                    </div>
                    <p className="text-sm font-semibold text-[#E8E8DE]">{item.stem}</p>
                    <p className="text-[#B9D96B] font-medium">
                      Correct Answer: {String.fromCharCode(65 + item.correctOptionIndex)}.{' '}
                      {item.options[item.correctOptionIndex]}
                    </p>
                    {item.selectedOptionIndex !== null && (
                      <p className="text-[#66D6CB]">
                        Your Answer: {String.fromCharCode(65 + item.selectedOptionIndex)}.{' '}
                        {item.options[item.selectedOptionIndex]}
                      </p>
                    )}
                    {item.explanation && (
                      <p className="text-[#E8E8DE]/75 pt-1">{item.explanation}</p>
                    )}
                  </div>
                ))}
              </section>
            )}
          </motion.div>
        </div>
      )}

      {/* Mandatory Examination Integrity Consent Modal during Enrollment */}
      {consentTargetQuiz && (
        <IntegrityConsentModal
          quiz={consentTargetQuiz}
          submitting={submittingConsent}
          errorMessage={consentError}
          onCancel={() => {
            if (!submittingConsent) {
              setConsentTargetQuiz(null);
              setConsentError(null);
            }
          }}
          onConfirm={handleConfirmRegistrationConsent}
        />
      )}

      {/* Guided Participant Dashboard Tour */}
      <ParticipantDashboardTour
        open={tourOpen}
        onComplete={handleTourClose}
        onSkip={handleTourClose}
      />
    </main>
  );
}
