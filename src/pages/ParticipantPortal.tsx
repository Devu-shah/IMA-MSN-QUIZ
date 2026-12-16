import React, { useCallback, useEffect, useState } from 'react';
import { motion } from 'motion/react';
import {
  Award,
  Calendar,
  CheckCircle2,
  ChevronRight,
  Clock,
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
import type { LiveParticipantSnapshot } from '../../shared/types';
import { useAuth } from '../context/AuthContext';
import { getRouteForRole, type AppRoute } from '../hooks/useRouter';
import { ApiError, apiRequest } from '../lib/api';
import { SectionPulseLoader } from '../components/common/AppLoader';
import { FlyerImage } from '../components/common/FlyerImage';
import { TabletNoticeBanner, useIsTabletSuspected } from '../components/common/TabletNoticeBanner';
import { ExamRoom, type ExamStartPayload } from '../components/participant/ExamRoom';
import { LiveQuizRoom } from '../components/participant/LiveQuizRoom';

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

  // Google Sign-In profile completion form
  const [profName, setProfName] = useState('');
  const [profMobile, setProfMobile] = useState('');
  const [profCollege, setProfCollege] = useState('');
  const [profBatch, setProfBatch] = useState('2023');
  const [profState, setProfState] = useState('');
  const [profStudentId, setProfStudentId] = useState('');
  const [savingProfile, setSavingProfile] = useState(false);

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
      const params = new URLSearchParams({
        upcomingLimit: String(DEFAULT_SECTION_LIMIT),
        previousLimit: String(DEFAULT_SECTION_LIMIT),
      });
      if (seeAllUpcoming) params.set('seeAllUpcoming', 'true');
      if (seeAllPrevious) params.set('seeAllPrevious', 'true');

      const data = await apiRequest<ParticipantQuizFeedResponse>(
        `/api/participant/quizzes/feed?${params.toString()}`
      );
      setFeed(data);
    } catch {
      // Keep previous feed state on transient error
    } finally {
      setLoading(false);
    }
  }, [seeAllUpcoming, seeAllPrevious]);

  useEffect(() => {
    void loadFeed();
  }, [loadFeed, user?.id]);

  useEffect(() => {
    onExamActiveChange(Boolean(activeExamData || activeLiveSnapshot));
    return () => onExamActiveChange(false);
  }, [activeExamData, activeLiveSnapshot, onExamActiveChange]);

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
    } catch (err) {
      setBanner({
        type: 'error',
        text: err instanceof ApiError ? err.message : 'Unable to save participant profile.',
      });
    } finally {
      setSavingProfile(false);
    }
  };

  const handleRegisterForQuiz = async (
    quiz: ParticipantQuizSummary,
    options?: { openLobbyAfter?: boolean }
  ) => {
    setBanner(null);
    try {
      await apiRequest(`/api/participant/quizzes/${quiz.id}/register`, { method: 'POST' });
      setBanner({
        type: 'success',
        text: `Confirmed! You are registered for "${quiz.title}" (${participantProfile?.participantId ?? user.participantId}).`,
      });
      setSelectedDetail(null);
      await Promise.all([loadFeed(), refreshStatus()]);
      if (options?.openLobbyAfter) {
        setAcceptedIntegrityRules(false);
        setLobbyQuiz({ ...quiz, isRegistered: true });
      }
    } catch (err) {
      setBanner({
        type: 'error',
        text: err instanceof ApiError ? err.message : 'Registration failed.',
      });
    }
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
        const snapshot = await apiRequest<LiveParticipantSnapshot>(
          `/api/live/${lobbyQuiz.id}/join`,
          {
            method: 'POST',
            body: deviceBody,
          }
        );
        setActiveLiveSnapshot(snapshot);
      } else {
        const payload = await apiRequest<ExamStartPayload>(`/api/exam/${lobbyQuiz.id}/start`, {
          method: 'POST',
          body: deviceBody,
        });
        setActiveExamData(payload);
      }
    } catch (err) {
      setBanner({
        type: 'error',
        text: err instanceof ApiError ? err.message : 'Unable to enter live quiz room.',
      });
      setLobbyQuiz(null);
    } finally {
      setStartingExam(false);
    }
  };

  const handleOpenResults = async (quiz: ParticipantQuizSummary) => {
    setBanner(null);
    try {
      const res = await apiRequest<PublishedResultPayload>(
        `/api/participant/quizzes/${quiz.id}/results`
      );
      setViewingResult(res);
    } catch (err) {
      setBanner({
        type: 'error',
        text: err instanceof ApiError ? err.message : 'Results are not available yet.',
      });
    }
  };

  const isWrongRole = Boolean(user && user.role !== 'PARTICIPANT');
  const liveQuizzes = feed?.liveQuizzes ?? [];
  const upcomingQuizzes = feed?.upcomingQuizzes ?? [];
  const previousQuizzes = feed?.previousQuizzes ?? [];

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
    <main className="mx-auto w-full max-w-7xl flex-1 px-4 py-6 sm:px-6 sm:py-8 lg:px-8 space-y-8">
      <TabletNoticeBanner />

      {isWrongRole ? (
        <div className="rounded-xl border border-amber-200 bg-white p-6 space-y-4">
          <h1 className="font-display text-lg font-bold text-slate-900">
            Signed in as {user.role.replace('_', ' ')}
          </h1>
          <p className="text-sm text-slate-600">
            To register for quizzes and enter examinations as a student participant, sign out and
            sign in with a Participant account through the unified login portal.
          </p>
          <div className="flex flex-wrap gap-3">
            {onNavigate && (
              <button
                type="button"
                onClick={() => onNavigate(getRouteForRole(user.role))}
                className="min-h-[44px] rounded-lg bg-teal-900 px-4 text-sm font-semibold text-white hover:bg-teal-800 transition-colors"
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
              className="min-h-[44px] rounded-lg border border-slate-300 bg-white px-4 text-sm font-semibold text-slate-700 hover:bg-slate-50 transition-colors"
            >
              Sign Out
            </button>
          </div>
        </div>
      ) : (
        <>
          {/* Participant Arena Identity Banner */}
          <motion.section
            initial={{ opacity: 0, y: 10 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.3, ease: [0.16, 1, 0.3, 1] }}
            className="relative overflow-hidden rounded-3xl border border-slate-800 bg-[#06141f] p-6 text-white shadow-xl shadow-slate-900/10 sm:p-8"
          >
            <div
              className="pointer-events-none absolute inset-0"
              style={{
                background:
                  'radial-gradient(ellipse 65% 85% at 92% 15%, rgba(20, 184, 166, 0.28), transparent 65%), radial-gradient(ellipse 45% 75% at 8% 95%, rgba(245, 158, 11, 0.16), transparent 65%)',
              }}
              aria-hidden="true"
            />
            <div
              aria-hidden="true"
              className="pointer-events-none absolute inset-x-0 top-0 h-1 bg-gradient-to-r from-teal-400 via-sky-400 to-amber-400"
            />
            <div className="relative flex flex-col gap-5 sm:flex-row sm:items-center sm:justify-between">
              <div className="space-y-1.5">
                <div className="flex items-center gap-2 text-xs font-semibold text-teal-300">
                  <UserCheck className="h-4 w-4 shrink-0 text-amber-300" aria-hidden="true" />
                  <span>IMA MSN National Council 2026 · Participant Arena</span>
                </div>
                <h1 className="font-display text-2xl font-bold tracking-tight text-white [text-wrap:balance] sm:text-3xl">
                  {participantProfile?.fullName ?? user.fullName}
                </h1>
                <p className="text-xs text-slate-300">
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

              <div className="flex flex-wrap items-center gap-6 border-t border-white/15 pt-4 sm:border-t-0 sm:pt-0">
                <div>
                  <p className="text-[11px] font-medium text-slate-400">Participant ID</p>
                  <p className="mt-0.5 font-mono text-base font-bold text-teal-300 tabular-nums">
                    {participantProfile?.participantId ?? user.participantId ?? 'Pending'}
                  </p>
                </div>
                <div className="h-8 w-px bg-white/15 hidden sm:block" aria-hidden="true" />
                <div>
                  <p className="text-[11px] font-medium text-slate-400">Upcoming</p>
                  <p className="mt-0.5 font-mono text-base font-bold text-sky-300 tabular-nums">
                    {feed ? feed.totalUpcoming : '—'}
                  </p>
                </div>
                <div>
                  <p className="text-[11px] font-medium text-slate-400">Completed</p>
                  <p className="mt-0.5 font-mono text-base font-bold text-amber-300 tabular-nums">
                    {feed ? feed.totalPrevious : '—'}
                  </p>
                </div>
              </div>
            </div>
          </motion.section>

          {/* Profile Completion Prompt (for new Google Sign-In participants missing college/mobile) */}
          {needsProfileCompletion && (
            <section className="rounded-xl border border-teal-200 bg-white p-6 space-y-4">
              <div>
                <h2 className="font-display text-base font-bold text-slate-900">
                  Complete Your Participant Profile
                </h2>
                <p className="mt-1 text-xs text-slate-600">
                  Add your medical college, batch year, and contact number so Quiz Masters and
                  Administrators can verify your eligibility for national and intercollege quizzes.
                </p>
              </div>
              <form onSubmit={handleSaveProfile} className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                <input
                  type="text"
                  required
                  value={profName}
                  onChange={(e) => setProfName(e.target.value)}
                  placeholder="Full Name *"
                  className="min-h-[44px] rounded-lg border border-slate-300 px-3 text-sm"
                />
                <input
                  type="tel"
                  required
                  value={profMobile}
                  onChange={(e) => setProfMobile(e.target.value)}
                  placeholder="10-digit Mobile Number *"
                  className="min-h-[44px] rounded-lg border border-slate-300 px-3 text-sm"
                />
                <input
                  type="text"
                  required
                  value={profCollege}
                  onChange={(e) => setProfCollege(e.target.value)}
                  placeholder="Medical College Name *"
                  className="min-h-[44px] rounded-lg border border-slate-300 px-3 text-sm"
                />
                <input
                  type="text"
                  required
                  value={profBatch}
                  onChange={(e) => setProfBatch(e.target.value)}
                  placeholder="Batch Year (e.g. 2023) *"
                  className="min-h-[44px] rounded-lg border border-slate-300 px-3 text-sm"
                />
                <input
                  type="text"
                  required
                  value={profState}
                  onChange={(e) => setProfState(e.target.value)}
                  placeholder="State / UT *"
                  className="min-h-[44px] rounded-lg border border-slate-300 px-3 text-sm"
                />
                <div className="flex gap-2">
                  <input
                    type="text"
                    value={profStudentId}
                    onChange={(e) => setProfStudentId(e.target.value)}
                    placeholder="Student ID (Optional)"
                    className="min-h-[44px] w-full rounded-lg border border-slate-300 px-3 text-sm"
                  />
                  <button
                    type="submit"
                    disabled={savingProfile}
                    className="min-h-[44px] shrink-0 rounded-lg bg-teal-900 px-4 text-xs font-semibold text-white hover:bg-teal-800 disabled:opacity-60 transition-colors"
                  >
                    {savingProfile ? 'Saving...' : 'Save'}
                  </button>
                </div>
              </form>
            </section>
          )}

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

          {/* LIVE / ACTIVE SESSIONS SECTION (Displayed whenever an active session is live or starting now) */}
          {liveQuizzes.length > 0 && (
            <section className="space-y-4">
              <div className="flex items-center justify-between border-b border-slate-200 pb-3">
                <div className="flex items-center gap-2">
                  <Radio className="h-4 w-4 text-rose-600" aria-hidden="true" />
                  <h2 className="font-display text-lg font-bold tracking-tight text-slate-900">
                    LIVE QUIZ SESSIONS
                  </h2>
                </div>
                <span className="font-mono text-xs font-bold text-rose-700 tabular-nums">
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
                      className="group relative cursor-pointer overflow-hidden rounded-2xl border border-rose-200 bg-white shadow-sm hover:-translate-y-0.5 hover:border-rose-400 hover:shadow-lg hover:shadow-rose-900/5 transition-all duration-200"
                    >
                      <div
                        aria-hidden="true"
                        className="h-1 w-full bg-gradient-to-r from-rose-500 via-amber-500 to-teal-500"
                      />
                      {quiz.flyer?.displayUrl && (
                        <FlyerImage flyer={quiz.flyer} title={quiz.title} category={quiz.category} />
                      )}
                      <div className="p-5 space-y-4">
                        <div className="space-y-1.5">
                          <p className="text-xs font-semibold text-rose-700">
                            <span>{quiz.status === 'LIVE' ? 'Live Now' : quiz.status}</span>
                            <span aria-hidden="true" className="text-slate-400"> · </span>
                            <span className="text-teal-800">{isHostLiveQuiz ? 'Host-Controlled Live' : 'Self-Paced'}</span>
                            <span aria-hidden="true" className="text-slate-400"> · </span>
                            <span className="text-slate-600 font-normal">{quiz.organizingCommittee}</span>
                          </p>
                          <h3 className="font-display text-lg font-bold text-slate-900 group-hover:text-teal-800 transition-colors">
                            {quiz.title}
                          </h3>
                          {quiz.shortDescription && (
                            <p className="text-sm text-slate-600 line-clamp-2">
                              {quiz.shortDescription}
                            </p>
                          )}
                        </div>

                        <div
                          className="flex flex-wrap items-center gap-2.5 pt-3 border-t border-slate-100"
                          onClick={(e) => e.stopPropagation()}
                        >
                          {canEnter ? (
                            <button
                              type="button"
                              onClick={() => {
                                setAcceptedIntegrityRules(false);
                                setLobbyQuiz(quiz);
                              }}
                              className="inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl bg-gradient-to-r from-rose-600 via-orange-600 to-amber-600 px-5 text-sm font-bold text-white shadow-sm hover:from-rose-500 hover:to-amber-500 transition-all"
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
                              onClick={() => void handleRegisterForQuiz(quiz, { openLobbyAfter: true })}
                              className="inline-flex min-h-[44px] items-center justify-center rounded-xl bg-gradient-to-r from-teal-600 to-cyan-600 px-5 text-sm font-bold text-white hover:from-teal-500 hover:to-cyan-500 transition-all"
                            >
                              Register &amp; Join Live
                            </button>
                          ) : null}

                          <button
                            type="button"
                            onClick={() => setSelectedDetail(quiz)}
                            className="inline-flex min-h-[44px] items-center justify-center rounded-xl border border-slate-300 bg-white px-4 text-xs font-semibold text-slate-700 hover:bg-slate-50 transition-colors"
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

          {/* SECTION 1: UPCOMING QUIZZES CARD */}
          <section
            aria-labelledby="upcoming-quizzes-heading"
            className="rounded-2xl border border-slate-200/90 bg-white p-5 sm:p-6 space-y-5 shadow-sm"
          >
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 pb-4">
              <div>
                <h2
                  id="upcoming-quizzes-heading"
                  className="font-display text-lg font-bold tracking-tight text-slate-900"
                >
                  UPCOMING QUIZZES
                </h2>
                <p className="mt-0.5 text-xs text-slate-500">
                  Published IMA MSN examinations scheduled for upcoming dates.
                </p>
              </div>
              <div className="flex items-center gap-3">
                {feed && feed.totalUpcoming > 0 && (
                  <span className="font-mono text-xs text-slate-500 tabular-nums">
                    Showing {upcomingQuizzes.length} of {feed.totalUpcoming}
                  </span>
                )}
                {(feed?.hasMoreUpcoming || seeAllUpcoming) && (
                  <button
                    type="button"
                    onClick={() => setSeeAllUpcoming((prev) => !prev)}
                    className="inline-flex min-h-[40px] items-center gap-1 rounded-xl border border-slate-300 bg-white px-3.5 text-xs font-semibold text-slate-800 hover:border-teal-400 hover:text-teal-800 transition-colors whitespace-nowrap"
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
              <div className="rounded-2xl border border-dashed border-teal-200/80 bg-gradient-to-br from-slate-50 to-teal-50/40 px-6 py-10 text-center">
                <Calendar className="mx-auto h-7 w-7 text-teal-600" aria-hidden="true" />
                <p className="mt-2.5 text-sm font-semibold text-slate-800">
                  No upcoming quizzes at the moment.
                </p>
                <p className="mt-1 text-xs text-slate-500">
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
                      className="group flex cursor-pointer flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white hover:-translate-y-0.5 hover:border-teal-400 hover:shadow-lg hover:shadow-teal-900/5 transition-all duration-200"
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
                          <div className="text-xs text-slate-500">
                            <span
                              className={`font-semibold ${
                                quiz.isRegistered
                                  ? 'text-emerald-700'
                                  : quiz.registrationOpen
                                    ? 'text-teal-700'
                                    : 'text-slate-600'
                              }`}
                            >
                              {regStatusLabel}
                            </span>
                            <span aria-hidden="true"> · </span>
                            <span className="text-indigo-700 font-medium">{quiz.category}</span>
                            <span aria-hidden="true"> · </span>
                            <span className="font-mono tabular-nums">
                              {quiz.registrationCount}/{quiz.participantCapacity} seats
                            </span>
                          </div>

                          <div className="h-1.5 w-full overflow-hidden rounded-full bg-slate-100">
                            <div
                              className={`h-full rounded-full transition-all duration-300 ${
                                seatPct >= 90
                                  ? 'bg-gradient-to-r from-amber-500 to-rose-500'
                                  : 'bg-gradient-to-r from-teal-500 to-sky-500'
                              }`}
                              style={{ width: `${seatPct}%` }}
                            />
                          </div>

                          <h3 className="font-display text-base font-bold text-slate-900 group-hover:text-teal-800 transition-colors">
                            {quiz.title}
                          </h3>

                          {quiz.shortDescription && (
                            <p className="text-sm text-slate-600 line-clamp-2">
                              {quiz.shortDescription}
                            </p>
                          )}

                          <dl className="space-y-1.5 border-t border-slate-100 pt-3 text-xs text-slate-600">
                            <div className="flex items-start justify-between gap-2">
                              <dt className="text-slate-400 shrink-0">Exam Date &amp; Time</dt>
                              <dd className="text-right font-medium text-slate-800 tabular-nums">
                                {formatDateTime(quiz.quizStartsAt)}
                              </dd>
                            </div>
                            <div className="flex items-start justify-between gap-2">
                              <dt className="text-slate-400 shrink-0">Reg. Deadline</dt>
                              <dd className="text-right font-medium text-slate-800 tabular-nums">
                                {formatDateTime(quiz.registrationClosesAt)}
                              </dd>
                            </div>
                            <div className="flex items-start justify-between gap-2">
                              <dt className="text-slate-400 shrink-0">Eligibility</dt>
                              <dd className="text-right text-slate-700 line-clamp-1">
                                {quiz.eligibilityCriteria || 'Open to eligible students'}
                              </dd>
                            </div>
                          </dl>
                        </div>

                        <div
                          className="flex flex-col gap-2 border-t border-slate-100 pt-3"
                          onClick={(e) => e.stopPropagation()}
                        >
                          {!quiz.isRegistered && quiz.registrationOpen && (
                            <button
                              type="button"
                              onClick={() => void handleRegisterForQuiz(quiz)}
                              className="w-full min-h-[44px] rounded-xl bg-gradient-to-r from-teal-600 to-cyan-600 px-4 text-sm font-bold text-white shadow-sm hover:from-teal-500 hover:to-cyan-500 transition-all"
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
                              className="w-full min-h-[44px] rounded-xl bg-gradient-to-r from-indigo-600 to-sky-600 px-4 text-sm font-bold text-white shadow-sm hover:from-indigo-500 hover:to-sky-500 transition-all"
                            >
                              Enter Live Waiting Room
                            </button>
                          )}

                          <button
                            type="button"
                            onClick={() => setSelectedDetail(quiz)}
                            className="w-full min-h-[42px] rounded-xl border border-slate-300 bg-white px-4 text-xs font-semibold text-slate-700 hover:bg-slate-50 transition-colors"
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

          {/* SECTION 2: PREVIOUS QUIZZES CARD */}
          <section
            aria-labelledby="previous-quizzes-heading"
            className="rounded-2xl border border-slate-200/90 bg-white p-5 sm:p-6 space-y-5 shadow-sm"
          >
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 pb-4">
              <div>
                <h2
                  id="previous-quizzes-heading"
                  className="font-display text-lg font-bold tracking-tight text-slate-900"
                >
                  PREVIOUS QUIZZES
                </h2>
                <p className="mt-0.5 text-xs text-slate-500">
                  Completed examinations and official Administrator-approved result archives.
                </p>
              </div>
              <div className="flex items-center gap-3">
                {feed && feed.totalPrevious > 0 && (
                  <span className="font-mono text-xs text-slate-500 tabular-nums">
                    Showing {previousQuizzes.length} of {feed.totalPrevious}
                  </span>
                )}
                {(feed?.hasMorePrevious || seeAllPrevious) && (
                  <button
                    type="button"
                    onClick={() => setSeeAllPrevious((prev) => !prev)}
                    className="inline-flex min-h-[40px] items-center gap-1 rounded-xl border border-slate-300 bg-white px-3.5 text-xs font-semibold text-slate-800 hover:border-amber-400 hover:text-amber-700 transition-colors whitespace-nowrap"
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
              <div className="rounded-2xl border border-dashed border-amber-200/80 bg-gradient-to-br from-slate-50 to-amber-50/35 px-6 py-10 text-center">
                <Award className="mx-auto h-7 w-7 text-amber-600" aria-hidden="true" />
                <p className="mt-2.5 text-sm font-semibold text-slate-800">
                  No previous quizzes available.
                </p>
                <p className="mt-1 text-xs text-slate-500">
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
                    className="group flex cursor-pointer flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white hover:-translate-y-0.5 hover:border-amber-300 hover:shadow-lg hover:shadow-amber-900/5 transition-all duration-200"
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
                        <div className="text-xs text-slate-500">
                          <span
                            className={`font-semibold ${
                              quiz.resultsPublished ? 'text-emerald-700' : 'text-amber-700'
                            }`}
                          >
                            {quiz.resultsPublished ? 'Results Published' : 'Results Pending Approval'}
                          </span>
                          <span aria-hidden="true"> · </span>
                          <span className="text-indigo-700 font-medium">{quiz.category}</span>
                        </div>

                        <h3 className="font-display text-base font-bold text-slate-900 group-hover:text-teal-800 transition-colors">
                          {quiz.title}
                        </h3>

                        <dl className="space-y-1.5 border-t border-slate-100 pt-3 text-xs text-slate-600">
                          <div className="flex items-start justify-between gap-2">
                            <dt className="text-slate-400 shrink-0">Examination Date</dt>
                            <dd className="text-right font-medium text-slate-800 tabular-nums">
                              {formatDateOnly(quiz.quizStartsAt || quiz.endedAt)}
                            </dd>
                          </div>
                          <div className="flex items-start justify-between gap-2">
                            <dt className="text-slate-400 shrink-0">Organizing Committee</dt>
                            <dd className="text-right text-slate-700 line-clamp-1">
                              {quiz.organizingCommittee}
                            </dd>
                          </div>
                          <div className="flex items-start justify-between gap-2">
                            <dt className="text-slate-400 shrink-0">Publication Status</dt>
                            <dd className="text-right font-medium text-slate-800">
                              {quiz.resultsPublished ? 'Officially Published' : 'Not Published Yet'}
                            </dd>
                          </div>
                        </dl>
                      </div>

                      <div
                        className="flex flex-col gap-2 border-t border-slate-100 pt-3"
                        onClick={(e) => e.stopPropagation()}
                      >
                        {quiz.resultsPublished && (
                          <button
                            type="button"
                            onClick={() => void handleOpenResults(quiz)}
                            className="inline-flex w-full min-h-[44px] items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-amber-500 to-orange-500 px-4 text-sm font-bold text-slate-950 shadow-sm hover:from-amber-400 hover:to-orange-400 transition-all"
                          >
                            <Award className="h-4 w-4" aria-hidden="true" />
                            View Results
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => setSelectedDetail(quiz)}
                          className="w-full min-h-[42px] rounded-xl border border-slate-300 bg-white px-4 text-xs font-semibold text-slate-700 hover:bg-slate-50 transition-colors"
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
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/55 backdrop-blur-[2px] p-4 overflow-y-auto"
          role="dialog"
          aria-modal="true"
          aria-label="Event details"
        >
          <motion.div
            initial={{ opacity: 0, scale: 0.97, y: 8 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            transition={{ duration: 0.2, ease: [0.16, 1, 0.3, 1] }}
            className="my-6 w-full max-w-2xl overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-xl"
          >
            <FlyerImage
              flyer={selectedDetail.flyer}
              title={selectedDetail.title}
              category={selectedDetail.category}
            />
            <div className="p-6 space-y-4">
              <div className="flex items-start justify-between gap-3">
                <div>
                  <p className="text-xs text-slate-500">
                    {selectedDetail.organizingCommittee} · {selectedDetail.category}
                  </p>
                  <h2 className="font-display text-xl font-bold text-slate-900">
                    {selectedDetail.title}
                  </h2>
                </div>
                <button
                  type="button"
                  onClick={() => setSelectedDetail(null)}
                  aria-label="Close event details"
                  className="p-2 rounded-lg text-slate-500 hover:bg-slate-100"
                >
                  <X className="h-5 w-5" aria-hidden="true" />
                </button>
              </div>

              {(selectedDetail.detailedDescription || selectedDetail.shortDescription) && (
                <p className="text-sm leading-relaxed text-slate-700">
                  {selectedDetail.detailedDescription || selectedDetail.shortDescription}
                </p>
              )}

              <div className="grid grid-cols-1 gap-2 rounded-lg border border-slate-200 bg-slate-50 p-4 text-xs sm:grid-cols-2">
                <p>
                  <strong>Exam Date &amp; Time:</strong>{' '}
                  {formatDateTime(selectedDetail.quizStartsAt)}
                </p>
                <p>
                  <strong>Registration Deadline:</strong>{' '}
                  {formatDateTime(selectedDetail.registrationClosesAt)}
                </p>
                <p>
                  <strong>Eligibility:</strong> {selectedDetail.eligibilityCriteria || 'All eligible'}
                </p>
                <p>
                  <strong>Target Audience:</strong> {selectedDetail.targetAudience || 'MBBS Students'}
                </p>
                <p>
                  <strong>College Restrictions:</strong> {selectedDetail.collegeRestrictions || 'None'}
                </p>
                <p>
                  <strong>Batch Restrictions:</strong> {selectedDetail.yearRestrictions || 'None'}
                </p>
                <p>
                  <strong>Mode:</strong>{' '}
                  {selectedDetail.config.mode === 'SYNCHRONIZED'
                    ? 'Host-Controlled Live Quiz'
                    : 'Self-Paced Examination'}
                </p>
                <p>
                  <strong>Duration &amp; Seats:</strong>{' '}
                  <span className="font-mono tabular-nums">
                    {selectedDetail.durationMinutes} min · {selectedDetail.registrationCount}/
                    {selectedDetail.participantCapacity}
                  </span>
                </p>
              </div>

              {selectedDetail.instructions && (
                <div className="space-y-1 text-xs text-slate-600">
                  <p className="font-semibold text-slate-900">Examination Instructions</p>
                  <p>{selectedDetail.instructions}</p>
                </div>
              )}

              <div className="flex flex-wrap justify-end gap-3 border-t border-slate-200 pt-4">
                <button
                  type="button"
                  onClick={() => setSelectedDetail(null)}
                  className="min-h-[44px] rounded-lg border border-slate-300 px-4 text-sm font-semibold text-slate-700 hover:bg-slate-50"
                >
                  Close
                </button>
                {user?.role === 'PARTICIPANT' &&
                  selectedDetail.resultsPublished && (
                    <button
                      type="button"
                      onClick={() => {
                        const target = selectedDetail;
                        setSelectedDetail(null);
                        void handleOpenResults(target);
                      }}
                      className="inline-flex min-h-[44px] items-center gap-2 rounded-lg bg-teal-900 px-5 text-sm font-semibold text-white hover:bg-teal-800"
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
                    className="min-h-[44px] rounded-lg bg-teal-900 px-5 text-sm font-semibold text-white hover:bg-teal-800"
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
                      onClick={() => void handleRegisterForQuiz(selectedDetail)}
                      className="min-h-[44px] rounded-lg bg-teal-900 px-5 text-sm font-semibold text-white hover:bg-teal-800"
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
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 backdrop-blur-[2px] p-4 overflow-y-auto"
          role="dialog"
          aria-modal="true"
          aria-labelledby="exam-lobby-title"
        >
          <motion.div
            initial={{ opacity: 0, scale: 0.97, y: 8 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            transition={{ duration: 0.2, ease: [0.16, 1, 0.3, 1] }}
            className="my-6 w-full max-w-xl rounded-2xl border border-slate-200 bg-white p-6 space-y-5 shadow-xl"
          >
            <div className="flex items-start justify-between gap-3 border-b border-slate-200 pb-3">
              <div>
                <p className="text-xs font-semibold text-teal-900">Pre-Examination Verification</p>
                <h2 id="exam-lobby-title" className="font-display text-lg font-bold text-slate-900">
                  {lobbyQuiz.title}
                </h2>
              </div>
              <button
                type="button"
                onClick={() => setLobbyQuiz(null)}
                aria-label="Close examination lobby"
                className="p-2 rounded-lg text-slate-500 hover:bg-slate-100"
              >
                <X className="h-5 w-5" aria-hidden="true" />
              </button>
            </div>

            <TabletNoticeBanner alwaysShowAdvisory={isTabletSuspected} />

            {/* Browser Capability Check */}
            <div className="grid grid-cols-2 gap-2.5 rounded-lg border border-slate-200 bg-slate-50 p-3.5 text-xs">
              <div className="flex items-center gap-2">
                <CheckCircle2 className="h-4 w-4 text-emerald-700 shrink-0" aria-hidden="true" />
                <span>Registration Verified</span>
              </div>
              <div className="flex items-center gap-2">
                <Users className="h-4 w-4 text-emerald-700 shrink-0" aria-hidden="true" />
                <span>Page Visibility API Active</span>
              </div>
              <div className="flex items-center gap-2">
                <Maximize2 className="h-4 w-4 text-teal-900 shrink-0" aria-hidden="true" />
                <span>
                  Fullscreen API:{' '}
                  {typeof document !== 'undefined' &&
                  Boolean(document.fullscreenEnabled || document.documentElement?.requestFullscreen)
                    ? 'Supported'
                    : 'Limited on browser'}
                </span>
              </div>
              <div className="flex items-center gap-2">
                <Clock className="h-4 w-4 text-teal-900 shrink-0" aria-hidden="true" />
                <span className="font-mono tabular-nums">
                  {lobbyQuiz.durationMinutes} min · {lobbyQuiz.config.mode}
                </span>
              </div>
            </div>

            {/* Instructions & Integrity Disclosure */}
            <div className="space-y-3 text-xs leading-relaxed text-slate-700">
              <div>
                <p className="font-semibold text-slate-900">Instructions</p>
                <p className="mt-0.5">{lobbyQuiz.instructions}</p>
              </div>

              <div className="rounded-lg border border-slate-200 bg-slate-50 p-3.5 space-y-1.5">
                <div className="flex items-center gap-1.5 font-semibold text-slate-900">
                  <ShieldCheck className="h-4 w-4 text-teal-900" aria-hidden="true" />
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

            <label className="flex items-start gap-2.5 text-xs text-slate-800 cursor-pointer">
              <input
                type="checkbox"
                checked={acceptedIntegrityRules}
                onChange={(e) => setAcceptedIntegrityRules(e.target.checked)}
                className="mt-0.5 h-4 w-4 rounded border-slate-300 text-teal-900"
              />
              <span>
                I understand the examination rules and consent to browser integrity monitoring
                during this session.
              </span>
            </label>

            <div className="flex flex-col-reverse gap-2.5 sm:flex-row sm:justify-end border-t border-slate-200 pt-4">
              <button
                type="button"
                onClick={() => setLobbyQuiz(null)}
                className="min-h-[46px] rounded-xl border border-slate-300 bg-white px-4 text-sm font-semibold text-slate-700"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={!acceptedIntegrityRules || startingExam}
                onClick={() => void handleEnterExam()}
                className="min-h-[46px] rounded-xl bg-teal-900 px-5 text-sm font-semibold text-white hover:bg-teal-800 disabled:opacity-50"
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
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 backdrop-blur-[2px] p-4 overflow-y-auto"
          role="dialog"
          aria-modal="true"
          aria-labelledby="results-modal-title"
        >
          <motion.div
            initial={{ opacity: 0, scale: 0.97, y: 8 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            transition={{ duration: 0.2, ease: [0.16, 1, 0.3, 1] }}
            className="my-6 max-h-[90vh] w-full max-w-3xl overflow-y-auto rounded-2xl border border-slate-200 bg-white p-6 space-y-6 shadow-xl"
          >
            <div className="flex items-start justify-between gap-3 border-b border-slate-200 pb-4">
              <div>
                <p className="text-xs font-semibold text-emerald-800">
                  Approved &amp; Published Results
                </p>
                <h2 id="results-modal-title" className="font-display text-xl font-bold text-slate-900">
                  {viewingResult.quizTitle}
                </h2>
              </div>
              <button
                type="button"
                onClick={() => setViewingResult(null)}
                aria-label="Close results"
                className="p-2 rounded-lg text-slate-500 hover:bg-slate-100"
              >
                <X className="h-5 w-5" aria-hidden="true" />
              </button>
            </div>

            {viewingResult.myResult && (
              <section className="grid grid-cols-2 gap-3 rounded-xl border border-teal-200 bg-teal-50/60 p-4 sm:grid-cols-5 text-xs">
                <div>
                  <span className="text-slate-600 block">Your Rank</span>
                  <span className="font-mono text-lg font-bold text-teal-950 tabular-nums">
                    #{viewingResult.myResult.rank}
                  </span>
                </div>
                <div>
                  <span className="text-slate-600 block">Final Score</span>
                  <span className="font-mono text-lg font-bold text-teal-950 tabular-nums">
                    {viewingResult.myResult.totalScore} / {viewingResult.myResult.maxPossibleScore}
                  </span>
                </div>
                <div>
                  <span className="text-slate-600 block">Correct</span>
                  <span className="font-mono text-lg font-bold text-emerald-800 tabular-nums">
                    {viewingResult.myResult.correctCount}
                  </span>
                </div>
                <div>
                  <span className="text-slate-600 block">Incorrect</span>
                  <span className="font-mono text-lg font-bold text-red-700 tabular-nums">
                    {viewingResult.myResult.incorrectCount}
                  </span>
                </div>
                <div>
                  <span className="text-slate-600 block">Response Time</span>
                  <span className="font-mono text-lg font-bold text-slate-900 tabular-nums">
                    {(viewingResult.myResult.totalResponseTimeMs / 1000).toFixed(1)}s
                  </span>
                </div>
              </section>
            )}

            {viewingResult.leaderboard.length > 0 && (
              <section className="space-y-2.5">
                <h3 className="font-display text-sm font-bold text-slate-900">
                  Official Leaderboard
                </h3>
                <div className="overflow-x-auto rounded-xl border border-slate-200">
                  <table className="w-full text-left text-xs">
                    <thead className="border-b border-slate-200 bg-slate-50 text-slate-600">
                      <tr>
                        <th className="px-3 py-2.5 font-semibold">Rank</th>
                        <th className="px-3 py-2.5 font-semibold">Participant</th>
                        <th className="px-3 py-2.5 font-semibold">College / Batch</th>
                        <th className="px-3 py-2.5 font-semibold text-right">Score</th>
                        <th className="px-3 py-2.5 font-semibold text-right">Time</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {viewingResult.leaderboard.map((row) => (
                        <tr
                          key={row.participantId}
                          className={
                            row.rank === 1
                              ? 'bg-amber-50/70'
                              : row.rank === 2
                                ? 'bg-sky-50/50'
                                : row.rank === 3
                                  ? 'bg-orange-50/45'
                                  : ''
                          }
                        >
                          <td className="px-3 py-2 font-mono font-bold tabular-nums">
                            <span
                              className={
                                row.rank === 1
                                  ? 'text-amber-700'
                                  : row.rank === 2
                                    ? 'text-sky-700'
                                    : row.rank === 3
                                      ? 'text-orange-700'
                                      : 'text-slate-900'
                              }
                            >
                              #{row.rank}
                            </span>
                          </td>
                          <td className="px-3 py-2 font-semibold text-slate-900">
                            {row.participantName}
                          </td>
                          <td className="px-3 py-2 text-slate-600">
                            {row.college} · {row.batchYear}
                          </td>
                          <td className="px-3 py-2 text-right font-mono font-semibold tabular-nums">
                            {row.totalScore} / {row.maxPossibleScore}
                          </td>
                          <td className="px-3 py-2 text-right font-mono tabular-nums text-slate-600">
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
                <h3 className="font-display text-sm font-semibold text-slate-900">
                  Authorized Answer Key &amp; Explanations
                </h3>
                {viewingResult.answerReview.map((item, idx) => (
                  <div
                    key={item.questionId}
                    className="rounded-lg border border-slate-200 bg-slate-50 p-4 text-xs space-y-1.5"
                  >
                    <div className="flex items-center justify-between font-mono text-slate-500">
                      <span>Q{idx + 1}</span>
                      <span>
                        Awarded: {item.awardedMarks} / {item.maxMarks}
                      </span>
                    </div>
                    <p className="text-sm font-semibold text-slate-900">{item.stem}</p>
                    <p className="text-emerald-800 font-medium">
                      Correct Answer: {String.fromCharCode(65 + item.correctOptionIndex)}.{' '}
                      {item.options[item.correctOptionIndex]}
                    </p>
                    {item.selectedOptionIndex !== null && (
                      <p className="text-slate-700">
                        Your Answer: {String.fromCharCode(65 + item.selectedOptionIndex)}.{' '}
                        {item.options[item.selectedOptionIndex]}
                      </p>
                    )}
                    {item.explanation && (
                      <p className="text-slate-600 pt-1">{item.explanation}</p>
                    )}
                  </div>
                ))}
              </section>
            )}
          </motion.div>
        </div>
      )}
    </main>
  );
}
