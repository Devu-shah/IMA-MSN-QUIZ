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
import { ParticipantProfileModal } from '../components/participant/ParticipantProfileModal';
import { UpcomingEventPopupModal } from '../components/participant/UpcomingEventPopupModal';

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
    completeDashboardTour,
    logout,
    refreshStatus,
  } = useAuth();
  const isTabletSuspected = useIsTabletSuspected();

  // Dynamic Feed State (Upcoming + Previous + Live)
  const [feed, setFeed] = useState<ParticipantQuizFeedResponse | null>(null);
  const [seeAllUpcoming, setSeeAllUpcoming] = useState(false);
  const [loading, setLoading] = useState(false);
  const [banner, setBanner] = useState<{ type: 'success' | 'error'; text: string } | null>(null);
  const [profileModalOpen, setProfileModalOpen] = useState(false);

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

  const loadFeed = useCallback(async () => {
    setLoading(true);
    try {
      const data = await getParticipantQuizFeed({
        upcomingLimit: DEFAULT_SECTION_LIMIT,
        previousLimit: 2,
        seeAllUpcoming,
        seeAllPrevious: false,
        userId: user?.uid ?? user?.id ?? null,
      });
      setFeed(data);
    } catch {
      // Keep previous feed state on transient error
    } finally {
      setLoading(false);
    }
  }, [seeAllUpcoming, user?.uid, user?.id]);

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
  const previousQuizzes = (feed?.previousQuizzes ?? []).slice(0, 2);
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

  return (
    <main className="mx-auto w-full max-w-7xl flex-1 px-4 py-6 sm:px-6 sm:py-10 lg:px-8 space-y-10 text-[#111B20] dark:text-[#E8E8DE]">
      <TabletNoticeBanner />

      {isWrongRole ? (
        <div className="rounded-sm border border-[#111B20]/20 bg-white p-6 sm:p-8 space-y-4 dark:border-[#75838A]/40 dark:bg-[#172329]">
          <h1 className="type-card-title text-[#111B20] dark:text-[#E8E8DE]">
            Signed in as {user.role.replace('_', ' ')}
          </h1>
          <p className="type-body text-[#3E4D54] dark:text-[#E8E8DE]/80">
            To register for quizzes and enter examinations as a student participant, sign out and
            sign in with a Participant account through the unified login portal.
          </p>
          <div className="flex flex-wrap gap-3">
            {onNavigate && (
              <button
                type="button"
                onClick={() => onNavigate(getRouteForRole(user.role))}
                className="min-h-[44px] rounded-sm bg-[#B9D96B] px-5 text-sm font-bold text-[#111B20] hover:brightness-105 transition-all"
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
              className="min-h-[44px] rounded-sm border border-[#111B20]/25 bg-[#F4F5EF] px-4 text-sm font-semibold text-[#111B20] hover:border-[#0F766E] transition-colors dark:border-[#75838A]/45 dark:bg-[#111B20] dark:text-[#E8E8DE] dark:hover:border-[#66D6CB]"
            >
              Sign out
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
            className="relative overflow-hidden rounded-sm border border-[#111B20]/15 bg-[#EAECE4] p-6 sm:p-8 dark:border-[#75838A]/35 dark:bg-[#0C1317]"
          >
            <div className="arena-grid-bg pointer-events-none absolute inset-0 opacity-35" aria-hidden="true" />
            <div className="relative flex flex-col gap-6 lg:flex-row lg:items-center lg:justify-between">
              <div className="space-y-3">
                <div className="flex flex-wrap items-center gap-3">
                  <div className="flex items-center gap-2 type-eyebrow text-[#0F766E] dark:text-[#66D6CB]">
                    <UserCheck className="h-4 w-4 shrink-0 text-[#3F6212] dark:text-[#B9D96B]" aria-hidden="true" />
                    <span>IMA MSN National Council 2026 · Participant Arena</span>
                  </div>
                  <button
                    type="button"
                    onClick={() => setTourOpen(true)}
                    className="inline-flex min-h-[34px] items-center gap-1.5 rounded-sm border border-[#0F766E]/35 bg-white px-3 text-xs font-semibold text-[#0F766E] hover:border-[#111B20] hover:text-[#111B20] transition-colors dark:border-[#66D6CB]/45 dark:bg-[#111B20] dark:text-[#66D6CB] dark:hover:border-[#B9D96B] dark:hover:text-[#B9D96B]"
                  >
                    <Compass className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Take dashboard tour</span>
                  </button>
                </div>
                <h1 className="type-page-title text-[#111B20] dark:text-[#E8E8DE]">
                  {participantProfile?.fullName ?? user.fullName}
                </h1>
                <p className="type-secondary text-[#3E4D54] dark:text-[#E8E8DE]/80">
                  {participantProfile?.college ? (
                    <>
                      <span>{participantProfile.college}</span>
                      <span aria-hidden="true"> · </span>
                      <span>Batch {participantProfile.batchYear || '—'}</span>
                      <span aria-hidden="true"> · </span>
                      <span>{participantProfile.state || 'India'}</span>
                      {participantProfile.studentId ? (
                        <>
                          <span aria-hidden="true"> · </span>
                          <span className="font-mono text-xs">MSN ID: {participantProfile.studentId}</span>
                        </>
                      ) : null}
                    </>
                  ) : (
                    <span>
                      {user.email} · Click your name in the top navigation bar to complete your
                      medical college profile
                    </span>
                  )}
                </p>
              </div>

              <div
                data-tour="dashboard-overview"
                className="grid grid-cols-2 sm:grid-cols-4 gap-6 border-t border-[#111B20]/15 pt-5 lg:border-t-0 lg:border-l lg:pl-7 lg:pt-0 dark:border-[#75838A]/25"
              >
                <div>
                  <p className="type-meta text-[#5A6870] dark:text-[#93A0A6]">
                    Participant ID
                  </p>
                  <p className="mt-1.5 font-mono text-sm sm:text-base font-semibold text-[#0F766E] dark:text-[#66D6CB] tabular-nums">
                    {participantProfile?.participantId ?? user.participantId ?? 'Pending'}
                  </p>
                </div>
                <div>
                  <p className="type-meta text-[#5A6870] dark:text-[#93A0A6]">
                    Registered
                  </p>
                  <p className="mt-1.5 type-stat text-[#0F766E] dark:text-[#66D6CB]">
                    {registeredQuizzes.length}
                  </p>
                </div>
                <div>
                  <p className="type-meta text-[#5A6870] dark:text-[#93A0A6]">
                    Upcoming
                  </p>
                  <p className="mt-1.5 type-stat text-[#111B20] dark:text-[#E8E8DE]">
                    {feed ? feed.totalUpcoming : '—'}
                  </p>
                </div>
                <div>
                  <p className="type-meta text-[#5A6870] dark:text-[#93A0A6]">
                    Completed
                  </p>
                  <p className="mt-1.5 type-stat text-[#3F6212] dark:text-[#B9D96B]">
                    {feed ? feed.totalPrevious : '—'}
                  </p>
                </div>
              </div>
            </div>
          </motion.section>

          {/* Compact onboarding nudge strictly when profile completion is pending (edits open in Navbar Profile Modal) */}
          {needsProfileCompletion && (
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-sm border border-[#0F766E]/40 bg-white px-5 py-4 text-sm dark:border-[#66D6CB]/50 dark:bg-[#172329]">
              <p className="text-[#111B20] dark:text-[#E8E8DE]">
                <strong className="font-semibold text-[#0F766E] dark:text-[#66D6CB]">Profile setup needed:</strong>{' '}
                Add your medical college, batch year, and mobile number so Quiz Masters can verify
                your eligibility.
              </p>
              <button
                type="button"
                onClick={() => setProfileModalOpen(true)}
                className="min-h-[40px] rounded-sm bg-[#B9D96B] px-4 text-sm font-bold text-[#111B20] hover:brightness-105 transition-all"
              >
                Complete profile
              </button>
            </div>
          )}

          {banner && (
            <div
              role={banner.type === 'error' ? 'alert' : 'status'}
              className={`flex items-center justify-between rounded-sm border px-4 py-3 text-xs font-medium ${
                banner.type === 'error'
                  ? 'border-rose-500/40 bg-rose-50 text-rose-800 dark:border-rose-400/50 dark:bg-rose-950/50 dark:text-rose-200'
                  : 'border-[#3F6212]/35 bg-white text-[#3F6212] dark:border-[#B9D96B]/50 dark:bg-[#172329] dark:text-[#B9D96B]'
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
              <div className="flex items-center justify-between border-b border-[#111B20]/15 pb-3 dark:border-[#75838A]/30">
                <div className="flex items-center gap-2.5">
                  <Radio className="h-4 w-4 text-rose-600 dark:text-rose-400" aria-hidden="true" />
                  <h2 className="type-section-title text-[#111B20] dark:text-[#E8E8DE]">
                    Live quiz sessions
                  </h2>
                </div>
                <span className="font-mono text-xs font-semibold text-rose-600 dark:text-rose-300 tabular-nums">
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
                      className="group relative cursor-pointer overflow-hidden rounded-sm border border-[#0F766E]/40 bg-white hover:border-[#111B20] transition-colors dark:border-[#66D6CB]/50 dark:bg-[#172329] dark:hover:border-[#B9D96B]"
                    >
                      {quiz.flyer?.displayUrl && (
                        <FlyerImage flyer={quiz.flyer} title={quiz.title} category={quiz.category} />
                      )}
                      <div className="p-5 sm:p-6 space-y-4">
                        <div className="space-y-2">
                          <p className="font-mono text-xs text-rose-600 dark:text-rose-300">
                            <span className="font-semibold">{quiz.status === 'LIVE' ? 'Live now' : quiz.status}</span>
                            <span aria-hidden="true" className="text-[#5A6870] dark:text-[#93A0A6]"> · </span>
                            <span className="text-[#0F766E] dark:text-[#66D6CB]">
                              {isHostLiveQuiz ? 'Host-controlled live' : 'Self-paced'}
                            </span>
                            <span aria-hidden="true" className="text-[#5A6870] dark:text-[#93A0A6]"> · </span>
                            <span className="text-[#5A6870] dark:text-[#93A0A6]">{quiz.organizingCommittee}</span>
                          </p>
                          <h3 className="type-card-title text-[#111B20] group-hover:text-[#0F766E] transition-colors dark:text-[#E8E8DE] dark:group-hover:text-[#B9D96B]">
                            {quiz.title}
                          </h3>
                          {quiz.shortDescription && (
                            <p className="type-secondary text-[#3E4D54] dark:text-[#E8E8DE]/80 line-clamp-2">
                              {quiz.shortDescription}
                            </p>
                          )}
                        </div>

                        <div
                          className="flex flex-wrap items-center gap-2.5 pt-3.5 border-t border-[#111B20]/12 dark:border-[#75838A]/25"
                          onClick={(e) => e.stopPropagation()}
                        >
                          {canEnter ? (
                            <button
                              type="button"
                              onClick={() => {
                                setAcceptedIntegrityRules(false);
                                setLobbyQuiz(quiz);
                              }}
                              className="inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-sm bg-[#B9D96B] px-5 text-sm font-bold text-[#111B20] hover:brightness-105 transition-all"
                            >
                              {isHostLiveQuiz
                                ? quiz.status === 'LIVE' || quiz.status === 'PAUSED'
                                  ? 'Join live session'
                                  : 'Enter waiting room'
                                : 'Enter exam lobby'}
                            </button>
                          ) : !quiz.isRegistered && quiz.registrationOpen ? (
                            <button
                              type="button"
                              onClick={() => openRegistrationConsent(quiz, { openLobbyAfter: true })}
                              className="inline-flex min-h-[44px] items-center justify-center rounded-sm bg-[#0F766E] px-5 text-sm font-bold text-white hover:brightness-110 transition-all dark:bg-[#66D6CB] dark:text-[#111B20]"
                            >
                              Register &amp; join live
                            </button>
                          ) : null}

                          <button
                            type="button"
                            onClick={() => setSelectedDetail(quiz)}
                            className="inline-flex min-h-[44px] items-center justify-center rounded-sm border border-[#111B20]/20 bg-[#F4F5EF] px-4 text-sm font-semibold text-[#111B20] hover:border-[#0F766E] transition-colors dark:border-[#75838A]/45 dark:bg-[#111B20] dark:text-[#E8E8DE] dark:hover:border-[#66D6CB]"
                          >
                            View details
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
            className="rounded-sm border border-[#111B20]/15 bg-white p-5 sm:p-6 space-y-4 dark:border-[#75838A]/35 dark:bg-[#172329]"
          >
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#111B20]/12 pb-3.5 dark:border-[#75838A]/25">
              <div>
                <p className="type-eyebrow text-[#0F766E] dark:text-[#66D6CB]">
                  Enrollment &amp; quick entry
                </p>
                <h2 className="type-section-title text-[#111B20] dark:text-[#E8E8DE]">
                  My registered quizzes
                </h2>
              </div>
              <span className="font-mono text-xs text-[#3E4D54] dark:text-[#E8E8DE]/80 tabular-nums">
                {registeredQuizzes.length} enrolled
              </span>
            </div>

            {registeredQuizzes.length === 0 ? (
              <p className="type-secondary text-[#3E4D54] dark:text-[#E8E8DE]/80">
                You have not enrolled in any upcoming or active quizzes yet. Review the mandatory
                integrity disclosure when registering on any upcoming event card below.
              </p>
            ) : (
              <div className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-3">
                {registeredQuizzes.map((quiz) => {
                  const canEnter = canEnterQuizRoom(quiz);
                  return (
                    <div
                      key={quiz.id}
                      className="flex flex-col justify-between gap-3.5 rounded-sm border border-[#111B20]/15 bg-[#F4F5EF] p-4 dark:border-[#75838A]/35 dark:bg-[#111B20]"
                    >
                      <div className="space-y-1.5">
                        <p className="font-mono text-xs font-semibold text-[#3F6212] dark:text-[#B9D96B]">
                          Registered · {quiz.status}
                        </p>
                        <h3 className="type-sub-title text-[#111B20] dark:text-[#E8E8DE]">
                          {quiz.title}
                        </h3>
                        <p className="font-mono text-xs text-[#5A6870] dark:text-[#93A0A6] tabular-nums">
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
                            className="min-h-[40px] flex-1 rounded-sm bg-[#B9D96B] px-3 text-sm font-bold text-[#111B20] hover:brightness-105"
                          >
                            Enter lobby
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => setSelectedDetail(quiz)}
                          className="min-h-[40px] rounded-sm border border-[#111B20]/20 bg-white px-3.5 text-sm font-semibold text-[#111B20] hover:border-[#0F766E] dark:border-[#75838A]/45 dark:bg-transparent dark:text-[#E8E8DE] dark:hover:border-[#66D6CB]"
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
            className="rounded-sm border border-[#111B20]/20 bg-[#EAECE4] text-[#111B20] p-5 sm:p-7 space-y-6 dark:bg-[#E8E8DE]"
          >
            <div className="flex flex-wrap items-end justify-between gap-3 border-b border-[#111B20]/20 pb-4">
              <div>
                <p className="type-eyebrow text-[#5A6870]">
                  01 · Schedule
                </p>
                <h2
                  id="upcoming-quizzes-heading"
                  className="type-section-title text-[#111B20] mt-1"
                >
                  Upcoming quizzes
                </h2>
                <p className="mt-1 type-secondary text-[#111B20]/75">
                  Published IMA MSN examinations scheduled for upcoming dates.
                </p>
              </div>
              <div
                data-tour="open-eligibility"
                className="flex flex-wrap items-center gap-3 rounded-sm border border-[#111B20]/20 bg-white/80 px-3.5 py-2 dark:bg-[#F4F4EC]"
              >
                <span className="font-sans text-xs font-semibold text-[#111B20]">
                  Eligibility &amp; capacity verified live
                </span>
                {feed && feed.totalUpcoming > 0 && (
                  <span className="font-mono text-xs text-[#111B20]/70 tabular-nums">
                    {upcomingQuizzes.length} of {feed.totalUpcoming}
                  </span>
                )}
                {(feed?.hasMoreUpcoming || seeAllUpcoming) && (
                  <button
                    type="button"
                    onClick={() => setSeeAllUpcoming((prev) => !prev)}
                    className="inline-flex min-h-[36px] items-center gap-1 rounded-sm border border-[#111B20]/30 bg-[#EAECE4] px-3 text-sm font-semibold text-[#111B20] hover:bg-[#111B20] hover:text-[#E8E8DE] transition-colors whitespace-nowrap dark:bg-[#E8E8DE]"
                  >
                    <span>{seeAllUpcoming ? 'Show fewer' : 'See all'}</span>
                    <ChevronRight className="h-3.5 w-3.5" aria-hidden="true" />
                  </button>
                )}
              </div>
            </div>

            {loading && !feed ? (
              <SectionPulseLoader label="Fetching upcoming national & intercollege quizzes..." cards={3} />
            ) : upcomingQuizzes.length === 0 ? (
              <div className="rounded-sm border border-dashed border-[#111B20]/30 bg-white/85 px-6 py-12 text-center dark:bg-[#F4F4EC]">
                <Calendar className="mx-auto h-7 w-7 text-[#111B20]/70" aria-hidden="true" />
                <p className="mt-3 type-card-title text-[#111B20]">
                  No upcoming quizzes scheduled
                </p>
                <p className="mt-1.5 type-secondary text-[#111B20]/75">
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
                      className="group flex cursor-pointer flex-col overflow-hidden rounded-sm border border-[#111B20]/20 bg-white hover:border-[#111B20] transition-colors dark:border-[#111B20]/25 dark:bg-[#F4F4EC]"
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
                          <div className="font-mono text-xs text-[#5A6870]">
                            <span
                              className={`font-semibold ${
                                quiz.isRegistered
                                  ? 'text-emerald-800'
                                  : quiz.registrationOpen
                                    ? 'text-[#111B20]'
                                    : 'text-[#5A6870]'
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

                          <h3 className="type-card-title text-[#111B20] group-hover:underline">
                            {quiz.title}
                          </h3>

                          {quiz.shortDescription && (
                            <p className="type-secondary text-[#111B20]/80 line-clamp-2">
                              {quiz.shortDescription}
                            </p>
                          )}

                          <dl className="space-y-1.5 border-t border-[#111B20]/15 pt-3 text-xs text-[#111B20]/85">
                            <div className="flex items-start justify-between gap-2">
                              <dt className="text-[#5A6870] shrink-0">Exam date &amp; time</dt>
                              <dd className="text-right font-mono font-medium text-[#111B20] tabular-nums">
                                {formatDateTime(quiz.quizStartsAt)}
                              </dd>
                            </div>
                            <div className="flex items-start justify-between gap-2">
                              <dt className="text-[#5A6870] shrink-0">Reg. deadline</dt>
                              <dd className="text-right font-mono font-medium text-[#111B20] tabular-nums">
                                {formatDateTime(quiz.registrationClosesAt)}
                              </dd>
                            </div>
                            <div className="flex items-start justify-between gap-2">
                              <dt className="text-[#5A6870] shrink-0">Eligibility</dt>
                              <dd className="text-right text-[#111B20]/85 line-clamp-1">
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
                              className="w-full min-h-[44px] rounded-sm bg-[#111B20] px-4 text-sm font-bold text-[#B9D96B] hover:bg-[#1E2E36] transition-colors"
                            >
                              Register now
                            </button>
                          )}

                          {canEnter && (
                            <button
                              type="button"
                              onClick={() => {
                                setAcceptedIntegrityRules(false);
                                setLobbyQuiz(quiz);
                              }}
                              className="w-full min-h-[44px] rounded-sm bg-[#B9D96B] px-4 text-sm font-bold text-[#111B20] hover:brightness-105 transition-all"
                            >
                              Enter waiting room
                            </button>
                          )}

                          <button
                            type="button"
                            onClick={() => setSelectedDetail(quiz)}
                            className="w-full min-h-[42px] rounded-sm border border-[#111B20]/30 bg-transparent px-4 text-sm font-semibold text-[#111B20] hover:bg-[#111B20]/5 transition-colors"
                          >
                            View details
                          </button>
                        </div>
                      </div>
                    </motion.article>
                  );
                })}
              </div>
            )}
          </section>

          {/* EXAMINATION INSTRUCTIONS & FAIR-PLAY QUICK GUIDE */}
          <section
            data-tour="exam-instructions"
            className="rounded-sm border border-[#111B20]/15 bg-[#F4F5EF] p-5 sm:p-6 dark:border-[#75838A]/30 dark:bg-[#0C1317]"
          >
            <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
              <div className="flex items-start gap-3">
                <ShieldCheck className="mt-0.5 h-5 w-5 shrink-0 text-[#0F766E] dark:text-[#66D6CB]" aria-hidden="true" />
                <div className="space-y-1">
                  <h2 className="type-sub-title text-[#111B20] dark:text-[#E8E8DE] font-semibold">
                    Examination integrity &amp; fair-play rules
                  </h2>
                  <p className="type-secondary type-prose text-[#3E4D54] dark:text-[#E8E8DE]/80">
                    All live rounds use server-synchronized timers, single-session protection,
                    and transparent integrity signals. Single accidental interruptions never
                    auto-disqualify you — flagged sessions receive fair human review.
                  </p>
                </div>
              </div>
              {onNavigate && (
                <button
                  type="button"
                  onClick={() => onNavigate('/previous-quizzes')}
                  className="inline-flex min-h-[38px] shrink-0 items-center gap-1.5 rounded-sm border border-[#111B20]/20 bg-white px-3.5 text-xs font-semibold text-[#111B20] hover:border-[#0F766E] hover:text-[#0F766E] transition-colors whitespace-nowrap dark:border-[#75838A]/45 dark:bg-[#172329] dark:text-[#E8E8DE] dark:hover:border-[#66D6CB] dark:hover:text-[#66D6CB]"
                >
                  <Award className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Open Previous Quizzes</span>
                </button>
              )}
            </div>
          </section>

          {/* SECTION 2: PREVIOUS QUIZZES CARD */}
          <section
            data-tour="results-leaderboard"
            aria-labelledby="previous-quizzes-heading"
            className="rounded-sm border border-[#111B20]/15 bg-white p-5 sm:p-7 space-y-6 dark:border-[#75838A]/35 dark:bg-[#172329]"
          >
            <div className="flex flex-wrap items-end justify-between gap-3 border-b border-[#111B20]/12 pb-4 dark:border-[#75838A]/25">
              <div>
                <p className="type-eyebrow text-[#0F766E] dark:text-[#66D6CB]">
                  02 · Archive
                </p>
                <h2
                  id="previous-quizzes-heading"
                  className="type-section-title text-[#111B20] dark:text-[#E8E8DE] mt-1"
                >
                  Previous quizzes
                </h2>
                <p className="mt-1 type-secondary text-[#3E4D54] dark:text-[#E8E8DE]/80">
                  Completed examinations and official Administrator-approved result archives.
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-3">
                {feed && feed.totalPrevious > 0 && (
                  <span className="font-mono text-xs text-[#5A6870] dark:text-[#93A0A6] tabular-nums">
                    {previousQuizzes.length} of {feed.totalPrevious}
                  </span>
                )}
                {onNavigate && (
                  <button
                    type="button"
                    onClick={() => onNavigate('/previous-quizzes')}
                    className="inline-flex min-h-[40px] items-center gap-1 rounded-sm border border-[#0F766E]/35 bg-white px-3.5 text-sm font-semibold text-[#0F766E] hover:border-[#0F766E] transition-colors whitespace-nowrap dark:border-[#66D6CB]/45 dark:bg-[#111B20] dark:text-[#66D6CB] dark:hover:border-[#B9D96B] dark:hover:text-[#B9D96B]"
                  >
                    <span>
                      {feed && feed.totalPrevious > 2
                        ? `Full Archive (${feed.totalPrevious})`
                        : 'Full Archive'}
                    </span>
                    <ChevronRight className="h-3.5 w-3.5" aria-hidden="true" />
                  </button>
                )}
              </div>
            </div>

            {loading && !feed ? (
              <SectionPulseLoader label="Loading completed quiz archives..." cards={2} />
            ) : previousQuizzes.length === 0 ? (
              <div className="rounded-sm border border-dashed border-[#111B20]/25 bg-[#F4F5EF] px-6 py-12 text-center dark:border-[#75838A]/35 dark:bg-[#111B20]">
                <Award className="mx-auto h-7 w-7 text-[#5A6870] dark:text-[#93A0A6]" aria-hidden="true" />
                <p className="mt-3 type-card-title text-[#111B20] dark:text-[#E8E8DE]">
                  No previous quizzes available
                </p>
                <p className="mt-1.5 type-secondary text-[#3E4D54] dark:text-[#E8E8DE]/75">
                  Completed quizzes and approved official results will appear here after examinations conclude.
                </p>
              </div>
            ) : (
              <div className="grid grid-cols-1 gap-5 md:grid-cols-2">
                {previousQuizzes.map((quiz, idx) => (
                  <motion.article
                    key={quiz.id}
                    initial={{ opacity: 0, y: 12 }}
                    animate={{ opacity: 1, y: 0 }}
                    transition={{ duration: 0.25, delay: Math.min(idx * 0.04, 0.2), ease: [0.16, 1, 0.3, 1] }}
                    onClick={() => setSelectedDetail(quiz)}
                    className="group flex cursor-pointer flex-col overflow-hidden rounded-sm border border-[#111B20]/15 bg-[#F4F5EF] hover:border-[#0F766E] transition-colors dark:border-[#75838A]/35 dark:bg-[#111B20] dark:hover:border-[#66D6CB]"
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
                        <div className="font-mono text-xs text-[#5A6870] dark:text-[#93A0A6]">
                          <span
                            className={`font-semibold ${
                              quiz.resultsPublished
                                ? 'text-[#3F6212] dark:text-[#B9D96B]'
                                : 'text-amber-700 dark:text-amber-300'
                            }`}
                          >
                            {quiz.resultsPublished ? 'Results published' : 'Results pending'}
                          </span>
                          <span aria-hidden="true"> · </span>
                          <span className="text-[#0F766E] dark:text-[#66D6CB]">{quiz.category}</span>
                        </div>

                        <h3 className="type-card-title text-[#111B20] group-hover:text-[#0F766E] transition-colors dark:text-[#E8E8DE] dark:group-hover:text-[#66D6CB]">
                          {quiz.title}
                        </h3>

                        <dl className="space-y-1.5 border-t border-[#111B20]/12 pt-3 text-xs text-[#3E4D54] dark:border-[#75838A]/20 dark:text-[#E8E8DE]/80">
                          <div className="flex items-start justify-between gap-2">
                            <dt className="text-[#5A6870] dark:text-[#93A0A6] shrink-0">Examination date</dt>
                            <dd className="text-right font-mono text-[#111B20] dark:text-[#E8E8DE] tabular-nums">
                              {formatDateOnly(quiz.quizStartsAt || quiz.endedAt)}
                            </dd>
                          </div>
                          <div className="flex items-start justify-between gap-2">
                            <dt className="text-[#5A6870] dark:text-[#93A0A6] shrink-0">Organizing committee</dt>
                            <dd className="text-right line-clamp-1">{quiz.organizingCommittee}</dd>
                          </div>
                          <div className="flex items-start justify-between gap-2">
                            <dt className="text-[#5A6870] dark:text-[#93A0A6] shrink-0">Publication status</dt>
                            <dd className="text-right font-medium text-[#111B20] dark:text-[#E8E8DE]">
                              {quiz.resultsPublished ? 'Officially published' : 'Not published yet'}
                            </dd>
                          </div>
                        </dl>
                      </div>

                      <div
                        className="flex flex-col gap-2 border-t border-[#111B20]/12 pt-3 dark:border-[#75838A]/20"
                        onClick={(e) => e.stopPropagation()}
                      >
                        {quiz.resultsPublished && (
                          <button
                            type="button"
                            onClick={() => void handleOpenResults(quiz)}
                            className="inline-flex w-full min-h-[44px] items-center justify-center gap-2 rounded-sm bg-[#B9D96B] px-4 text-sm font-bold text-[#111B20] hover:brightness-105 transition-all"
                          >
                            <Award className="h-4 w-4" aria-hidden="true" />
                            View official results
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => setSelectedDetail(quiz)}
                          className="w-full min-h-[42px] rounded-sm border border-[#111B20]/20 bg-white px-4 text-sm font-semibold text-[#111B20] hover:border-[#0F766E] transition-colors dark:border-[#75838A]/45 dark:bg-[#172329] dark:text-[#E8E8DE] dark:hover:border-[#66D6CB]"
                        >
                          View details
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
          className="fixed inset-0 z-50 flex items-center justify-center bg-[#111B20]/60 dark:bg-[#090F12]/80 backdrop-blur-[2px] p-4 overflow-y-auto"
          role="dialog"
          aria-modal="true"
          aria-label="Event details"
        >
          <motion.div
            initial={{ opacity: 0, scale: 0.97, y: 8 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            transition={{ duration: 0.2, ease: [0.16, 1, 0.3, 1] }}
            className="my-6 w-full max-w-2xl overflow-hidden rounded-sm border border-[#111B20]/20 bg-white text-[#111B20] shadow-2xl dark:border-[#75838A]/45 dark:bg-[#172329] dark:text-[#E8E8DE]"
          >
            <FlyerImage
              flyer={selectedDetail.flyer}
              title={selectedDetail.title}
              category={selectedDetail.category}
            />
            <div className="p-6 space-y-5">
              <div className="flex items-start justify-between gap-3">
                <div>
                  <p className="type-eyebrow text-[#0F766E] dark:text-[#66D6CB]">
                    {selectedDetail.organizingCommittee} · {selectedDetail.category}
                  </p>
                  <h2 className="mt-1 type-page-title text-[#111B20] dark:text-[#E8E8DE]">
                    {selectedDetail.title}
                  </h2>
                </div>
                <button
                  type="button"
                  onClick={() => setSelectedDetail(null)}
                  aria-label="Close event details"
                  className="p-2 rounded-sm text-[#5A6870] hover:bg-[#EAECE4] hover:text-[#111B20] dark:text-[#93A0A6] dark:hover:bg-[#111B20] dark:hover:text-[#E8E8DE]"
                >
                  <X className="h-5 w-5" aria-hidden="true" />
                </button>
              </div>

              {(selectedDetail.detailedDescription || selectedDetail.shortDescription) && (
                <p className="type-body text-[#3E4D54] dark:text-[#E8E8DE]/85">
                  {selectedDetail.detailedDescription || selectedDetail.shortDescription}
                </p>
              )}

              <div className="grid grid-cols-1 gap-2.5 rounded-sm border border-[#111B20]/15 bg-[#F4F5EF] p-4 text-xs sm:grid-cols-2 dark:border-[#75838A]/30 dark:bg-[#111B20]">
                <p>
                  <strong className="font-semibold text-[#5A6870] dark:text-[#93A0A6]">Exam date &amp; time:</strong>{' '}
                  {formatDateTime(selectedDetail.quizStartsAt)}
                </p>
                <p>
                  <strong className="font-semibold text-[#5A6870] dark:text-[#93A0A6]">Registration deadline:</strong>{' '}
                  {formatDateTime(selectedDetail.registrationClosesAt)}
                </p>
                <p>
                  <strong className="font-semibold text-[#5A6870] dark:text-[#93A0A6]">Eligibility:</strong>{' '}
                  {selectedDetail.eligibilityCriteria || 'All eligible'}
                </p>
                <p>
                  <strong className="font-semibold text-[#5A6870] dark:text-[#93A0A6]">Target audience:</strong>{' '}
                  {selectedDetail.targetAudience || 'MBBS Students'}
                </p>
                <p>
                  <strong className="font-semibold text-[#5A6870] dark:text-[#93A0A6]">College restrictions:</strong>{' '}
                  {selectedDetail.collegeRestrictions || 'None'}
                </p>
                <p>
                  <strong className="font-semibold text-[#5A6870] dark:text-[#93A0A6]">Batch restrictions:</strong>{' '}
                  {selectedDetail.yearRestrictions || 'None'}
                </p>
                <p>
                  <strong className="font-semibold text-[#5A6870] dark:text-[#93A0A6]">Mode:</strong>{' '}
                  {selectedDetail.config.mode === 'SYNCHRONIZED'
                    ? 'Host-controlled live quiz'
                    : 'Self-paced examination'}
                </p>
                <p>
                  <strong className="font-semibold text-[#5A6870] dark:text-[#93A0A6]">Duration &amp; seats:</strong>{' '}
                  <span className="font-mono tabular-nums">
                    {selectedDetail.durationMinutes} min · {selectedDetail.registrationCount}/
                    {selectedDetail.participantCapacity}
                  </span>
                </p>
              </div>

              {selectedDetail.instructions && (
                <div className="space-y-1.5 type-secondary text-[#3E4D54] dark:text-[#E8E8DE]/80">
                  <p className="font-semibold text-[#111B20] dark:text-[#E8E8DE]">
                    Examination instructions
                  </p>
                  <p className="leading-relaxed">{selectedDetail.instructions}</p>
                </div>
              )}

              <div className="flex flex-wrap justify-end gap-3 border-t border-[#111B20]/12 pt-4 dark:border-[#75838A]/25">
                <button
                  type="button"
                  onClick={() => setSelectedDetail(null)}
                  className="min-h-[44px] rounded-sm border border-[#111B20]/20 px-4 text-sm font-semibold text-[#111B20] hover:border-[#0F766E] dark:border-[#75838A]/45 dark:text-[#E8E8DE] dark:hover:border-[#66D6CB]"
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
                    className="inline-flex min-h-[44px] items-center gap-2 rounded-sm bg-[#B9D96B] px-5 text-sm font-bold text-[#111B20] hover:brightness-105"
                  >
                    <Award className="h-4 w-4" aria-hidden="true" />
                    View results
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
                    className="min-h-[44px] rounded-sm bg-[#B9D96B] px-5 text-sm font-bold text-[#111B20] hover:brightness-105"
                  >
                    Enter live room
                  </button>
                )}
                {user?.role === 'PARTICIPANT' &&
                  !selectedDetail.isRegistered &&
                  selectedDetail.registrationOpen &&
                  ['PUBLISHED', 'READY', 'LIVE'].includes(selectedDetail.status) && (
                    <button
                      type="button"
                      onClick={() => openRegistrationConsent(selectedDetail)}
                      className="min-h-[44px] rounded-sm bg-[#B9D96B] px-5 text-sm font-bold text-[#111B20] hover:brightness-105"
                    >
                      Register now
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
          className="fixed inset-0 z-50 flex items-center justify-center bg-[#111B20]/65 dark:bg-[#090F12]/85 backdrop-blur-[2px] p-4 overflow-y-auto"
          role="dialog"
          aria-modal="true"
          aria-labelledby="exam-lobby-title"
        >
          <motion.div
            initial={{ opacity: 0, scale: 0.97, y: 8 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            transition={{ duration: 0.2, ease: [0.16, 1, 0.3, 1] }}
            className="my-6 w-full max-w-xl rounded-sm border border-[#111B20]/20 bg-white text-[#111B20] p-6 space-y-5 shadow-2xl dark:border-[#75838A]/45 dark:bg-[#172329] dark:text-[#E8E8DE]"
          >
            <div className="flex items-start justify-between gap-3 border-b border-[#111B20]/12 pb-3.5 dark:border-[#75838A]/25">
              <div>
                <p className="type-eyebrow text-[#0F766E] dark:text-[#66D6CB]">
                  Pre-examination verification
                </p>
                <h2
                  id="exam-lobby-title"
                  className="mt-1 type-card-title text-[#111B20] dark:text-[#E8E8DE]"
                >
                  {lobbyQuiz.title}
                </h2>
              </div>
              <button
                type="button"
                onClick={() => setLobbyQuiz(null)}
                aria-label="Close examination lobby"
                className="p-2 rounded-sm text-[#5A6870] hover:bg-[#EAECE4] hover:text-[#111B20] dark:text-[#93A0A6] dark:hover:bg-[#111B20] dark:hover:text-[#E8E8DE]"
              >
                <X className="h-5 w-5" aria-hidden="true" />
              </button>
            </div>

            <TabletNoticeBanner alwaysShowAdvisory={isTabletSuspected} />

            {/* Browser Capability Check */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 rounded-sm border border-[#111B20]/15 bg-[#F4F5EF] p-4 text-xs dark:border-[#75838A]/30 dark:bg-[#111B20]">
              <div className="flex items-center gap-2">
                <CheckCircle2 className="h-4 w-4 text-[#3F6212] dark:text-[#B9D96B] shrink-0" aria-hidden="true" />
                <span>Registration verified</span>
              </div>
              <div className="flex items-center gap-2">
                <Users className="h-4 w-4 text-[#0F766E] dark:text-[#66D6CB] shrink-0" aria-hidden="true" />
                <span>Page Visibility API active</span>
              </div>
              <div className="flex items-center gap-2">
                <Maximize2 className="h-4 w-4 text-[#0F766E] dark:text-[#66D6CB] shrink-0" aria-hidden="true" />
                <span>
                  Fullscreen API:{' '}
                  {typeof document !== 'undefined' &&
                  Boolean(document.fullscreenEnabled || document.documentElement?.requestFullscreen)
                    ? 'Supported'
                    : 'Limited on browser'}
                </span>
              </div>
              <div className="flex items-center gap-2">
                <Clock className="h-4 w-4 text-[#3F6212] dark:text-[#B9D96B] shrink-0" aria-hidden="true" />
                <span className="font-mono tabular-nums">
                  {lobbyQuiz.durationMinutes} min · {lobbyQuiz.config.mode}
                </span>
              </div>
            </div>

            {/* Instructions & Integrity Disclosure */}
            <div className="space-y-3 type-secondary leading-relaxed text-[#3E4D54] dark:text-[#E8E8DE]/85">
              <div>
                <p className="font-semibold text-[#111B20] dark:text-[#E8E8DE]">Instructions</p>
                <p className="mt-1">{lobbyQuiz.instructions}</p>
              </div>

              <div className="rounded-sm border border-[#111B20]/15 bg-[#F4F5EF] p-4 space-y-1.5 dark:border-[#75838A]/30 dark:bg-[#111B20]">
                <div className="flex items-center gap-1.5 font-semibold text-[#0F766E] dark:text-[#66D6CB]">
                  <ShieldCheck className="h-4 w-4" aria-hidden="true" />
                  <span>Examination integrity monitoring disclosure</span>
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

            <label className="flex items-start gap-2.5 type-secondary text-[#111B20] dark:text-[#E8E8DE] cursor-pointer">
              <input
                type="checkbox"
                checked={acceptedIntegrityRules}
                onChange={(e) => setAcceptedIntegrityRules(e.target.checked)}
                className="mt-1 h-4 w-4 rounded-sm border-[#111B20]/30 bg-[#F4F5EF] accent-[#0F766E] dark:border-[#75838A] dark:bg-[#111B20] dark:accent-[#B9D96B]"
              />
              <span>
                I understand the examination rules and consent to browser integrity monitoring
                during this session.
              </span>
            </label>

            <div className="flex flex-col-reverse gap-2.5 sm:flex-row sm:justify-end border-t border-[#111B20]/12 pt-4 dark:border-[#75838A]/25">
              <button
                type="button"
                onClick={() => setLobbyQuiz(null)}
                className="min-h-[46px] rounded-sm border border-[#111B20]/20 bg-[#F4F5EF] px-4 text-sm font-semibold text-[#111B20] dark:border-[#75838A]/45 dark:bg-[#111B20] dark:text-[#E8E8DE]"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={!acceptedIntegrityRules || startingExam}
                onClick={() => void handleEnterExam()}
                className="min-h-[46px] rounded-sm bg-[#B9D96B] px-5 text-sm font-bold text-[#111B20] hover:brightness-105 disabled:opacity-50"
              >
                {startingExam
                  ? 'Preparing session...'
                  : lobbyQuiz.config.mode === 'SYNCHRONIZED'
                    ? 'Enter fullscreen & join live'
                    : 'Enter fullscreen & begin exam'}
              </button>
            </div>
          </motion.div>
        </div>
      )}

      {/* Approved Results & Precomputed Leaderboard Modal */}
      {viewingResult && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-[#111B20]/65 dark:bg-[#090F12]/85 backdrop-blur-[2px] p-4 overflow-y-auto"
          role="dialog"
          aria-modal="true"
          aria-labelledby="results-modal-title"
        >
          <motion.div
            initial={{ opacity: 0, scale: 0.97, y: 8 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            transition={{ duration: 0.2, ease: [0.16, 1, 0.3, 1] }}
            className="my-6 max-h-[90vh] w-full max-w-3xl overflow-y-auto rounded-sm border border-[#111B20]/20 bg-white text-[#111B20] p-6 space-y-6 shadow-2xl dark:border-[#75838A]/45 dark:bg-[#172329] dark:text-[#E8E8DE]"
          >
            <div className="flex items-start justify-between gap-3 border-b border-[#111B20]/12 pb-4 dark:border-[#75838A]/25">
              <div>
                <p className="type-eyebrow text-[#3F6212] dark:text-[#B9D96B]">
                  Approved &amp; published results
                </p>
                <h2
                  id="results-modal-title"
                  className="mt-1 type-page-title text-[#111B20] dark:text-[#E8E8DE]"
                >
                  {viewingResult.quizTitle}
                </h2>
              </div>
              <button
                type="button"
                onClick={() => setViewingResult(null)}
                aria-label="Close results"
                className="p-2 rounded-sm text-[#5A6870] hover:bg-[#EAECE4] hover:text-[#111B20] dark:text-[#93A0A6] dark:hover:bg-[#111B20] dark:hover:text-[#E8E8DE]"
              >
                <X className="h-5 w-5" aria-hidden="true" />
              </button>
            </div>

            {viewingResult.myResult && (
              <section className="grid grid-cols-2 gap-4 rounded-sm border border-[#3F6212]/30 bg-[#F4F5EF] p-5 sm:grid-cols-5 dark:border-[#B9D96B]/40 dark:bg-[#111B20]">
                <div>
                  <span className="type-meta text-[#5A6870] dark:text-[#93A0A6] block">Your rank</span>
                  <span className="mt-1 block type-stat text-[#3F6212] dark:text-[#B9D96B]">
                    #{viewingResult.myResult.rank}
                  </span>
                </div>
                <div>
                  <span className="type-meta text-[#5A6870] dark:text-[#93A0A6] block">Final score</span>
                  <span className="mt-1 block font-display text-2xl font-semibold text-[#111B20] dark:text-[#E8E8DE] tabular-nums">
                    {viewingResult.myResult.totalScore}
                    <span className="font-mono text-sm font-normal text-[#5A6870] dark:text-[#93A0A6]">
                      /{viewingResult.myResult.maxPossibleScore}
                    </span>
                  </span>
                </div>
                <div>
                  <span className="type-meta text-[#5A6870] dark:text-[#93A0A6] block">Correct</span>
                  <span className="mt-1 block font-mono text-lg font-semibold text-[#3F6212] dark:text-[#B9D96B] tabular-nums">
                    {viewingResult.myResult.correctCount}
                  </span>
                </div>
                <div>
                  <span className="type-meta text-[#5A6870] dark:text-[#93A0A6] block">Incorrect</span>
                  <span className="mt-1 block font-mono text-lg font-semibold text-rose-600 dark:text-rose-400 tabular-nums">
                    {viewingResult.myResult.incorrectCount}
                  </span>
                </div>
                <div>
                  <span className="type-meta text-[#5A6870] dark:text-[#93A0A6] block">Response time</span>
                  <span className="mt-1 block font-mono text-lg font-semibold text-[#0F766E] dark:text-[#66D6CB] tabular-nums">
                    {(viewingResult.myResult.totalResponseTimeMs / 1000).toFixed(1)}s
                  </span>
                </div>
              </section>
            )}

            {viewingResult.leaderboard.length > 0 && (
              <section className="space-y-3">
                <h3 className="type-sub-title text-[#111B20] dark:text-[#E8E8DE]">
                  Official leaderboard
                </h3>
                <div className="overflow-x-auto rounded-sm border border-[#111B20]/15 dark:border-[#75838A]/35">
                  <table className="w-full text-left text-sm">
                    <thead className="border-b border-[#111B20]/15 bg-[#EAECE4] text-xs font-sans font-semibold text-[#5A6870] dark:border-[#75838A]/30 dark:bg-[#111B20] dark:text-[#93A0A6]">
                      <tr>
                        <th className="px-3.5 py-2.5 font-semibold">Rank</th>
                        <th className="px-3.5 py-2.5 font-semibold">Participant</th>
                        <th className="px-3.5 py-2.5 font-semibold">College / Batch</th>
                        <th className="px-3.5 py-2.5 font-semibold text-right">Score</th>
                        <th className="px-3.5 py-2.5 font-semibold text-right">Time</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#111B20]/10 dark:divide-[#75838A]/20">
                      {viewingResult.leaderboard.map((row) => (
                        <tr
                          key={row.participantId}
                          className={
                            row.rank === 1
                              ? 'bg-[#B9D96B]/20 dark:bg-[#B9D96B]/10'
                              : row.rank === 2
                                ? 'bg-[#0F766E]/8 dark:bg-[#66D6CB]/10'
                                : row.rank === 3
                                  ? 'bg-[#EAECE4]/60 dark:bg-white/5'
                                  : ''
                          }
                        >
                          <td className="px-3.5 py-2.5 font-mono font-bold tabular-nums">
                            <span
                              className={
                                row.rank === 1
                                  ? 'text-[#3F6212] dark:text-[#B9D96B]'
                                  : row.rank === 2
                                    ? 'text-[#0F766E] dark:text-[#66D6CB]'
                                    : 'text-[#111B20] dark:text-[#E8E8DE]'
                              }
                            >
                              #{row.rank}
                            </span>
                          </td>
                          <td className="px-3.5 py-2.5 font-semibold text-[#111B20] dark:text-[#E8E8DE]">
                            {row.participantName}
                          </td>
                          <td className="px-3.5 py-2.5 text-[#3E4D54] dark:text-[#E8E8DE]/80">
                            {row.college} · {row.batchYear}
                          </td>
                          <td className="px-3.5 py-2.5 text-right font-mono font-semibold text-[#111B20] dark:text-[#E8E8DE] tabular-nums">
                            {row.totalScore} / {row.maxPossibleScore}
                          </td>
                          <td className="px-3.5 py-2.5 text-right font-mono text-xs tabular-nums text-[#5A6870] dark:text-[#93A0A6]">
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
                <h3 className="type-sub-title text-[#111B20] dark:text-[#E8E8DE]">
                  Authorized answer key &amp; explanations
                </h3>
                {viewingResult.answerReview.map((item, idx) => (
                  <div
                    key={item.questionId}
                    className="rounded-sm border border-[#111B20]/15 bg-[#F4F5EF] p-4 sm:p-5 space-y-2 dark:border-[#75838A]/30 dark:bg-[#111B20]"
                  >
                    <div className="flex items-center justify-between font-mono text-xs text-[#5A6870] dark:text-[#93A0A6]">
                      <span>Q{idx + 1}</span>
                      <span>
                        Awarded: {item.awardedMarks} / {item.maxMarks}
                      </span>
                    </div>
                    <p className="type-quiz-question text-[#111B20] dark:text-[#E8E8DE]">
                      {item.stem}
                    </p>
                    <p className="type-secondary text-[#3F6212] dark:text-[#B9D96B] font-semibold">
                      Correct answer: {String.fromCharCode(65 + item.correctOptionIndex)}.{' '}
                      {item.options[item.correctOptionIndex]}
                    </p>
                    {item.selectedOptionIndex !== null && (
                      <p className="type-secondary text-[#0F766E] dark:text-[#66D6CB]">
                        Your answer: {String.fromCharCode(65 + item.selectedOptionIndex)}.{' '}
                        {item.options[item.selectedOptionIndex]}
                      </p>
                    )}
                    {item.explanation && (
                      <p className="type-secondary leading-relaxed text-[#3E4D54] dark:text-[#E8E8DE]/80 pt-1">
                        {item.explanation}
                      </p>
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

      {/* Profile Modal opened from newcomer banner */}
      <ParticipantProfileModal
        open={profileModalOpen}
        onClose={() => setProfileModalOpen(false)}
      />

      {/* Guided Participant Dashboard Tour */}
      <ParticipantDashboardTour
        open={tourOpen}
        onComplete={handleTourClose}
        onSkip={handleTourClose}
      />

      {/* Upcoming Event Countdown Announcement Modal */}
      <UpcomingEventPopupModal
        events={upcomingQuizzes}
        storageScope="portal"
        isAuthenticated
        disabled={
          isWrongRole ||
          loading ||
          tourOpen ||
          profileModalOpen ||
          Boolean(consentTargetQuiz || lobbyQuiz || selectedDetail || viewingResult)
        }
        onRegister={(quiz) => openRegistrationConsent(quiz)}
        onViewDetails={(quiz) => setSelectedDetail(quiz)}
      />
    </main>
  );
}
