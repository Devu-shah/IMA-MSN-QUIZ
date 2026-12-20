import React, { useEffect, useMemo, useState } from 'react';
import { motion } from 'motion/react';
import {
  ArrowRight,
  Calendar,
  Clock,
  Zap,
} from 'lucide-react';
import type { ParticipantQuizFeedResponse, ParticipantQuizSummary } from '../../shared/quizFeeds';
import { useAuth } from '../context/AuthContext';
import { getRouteForRole, type AppRoute } from '../hooks/useRouter';
import { getParticipantQuizFeed } from '../services/quizCatalogService';
import { FlyerImage } from '../components/common/FlyerImage';
import { HeroSlideshow } from '../components/common/HeroSlideshow';
import { InteractiveQuizSpark } from '../components/common/InteractiveQuizSpark';
import { TabletNoticeBanner } from '../components/common/TabletNoticeBanner';
import { UpcomingEventPopupModal } from '../components/participant/UpcomingEventPopupModal';
import {
  EditorialSectionHeader,
  MaskedHeadingLine,
} from '../components/graphics/MotionPrimitives';

interface HomePageProps {
  onNavigate: (route: AppRoute) => void;
}

export function HomePage({ onNavigate }: HomePageProps) {
  const { user, platformStatus, loadingStatus } = useAuth();
  const stats = platformStatus?.publicStats;
  const [feed, setFeed] = useState<ParticipantQuizFeedResponse | null>(null);
  const [loadingFeed, setLoadingFeed] = useState(true);

  useEffect(() => {
    let active = true;
    setLoadingFeed(true);
    getParticipantQuizFeed({
      upcomingLimit: 20,
      previousLimit: 12,
      userId: user?.uid ?? user?.id ?? null,
    })
      .then((res) => {
        if (!active) return;
        setFeed(res);
      })
      .catch(() => {
        // Keep silent if feed unavailable during initial boot
      })
      .finally(() => {
        if (active) setLoadingFeed(false);
      });
    return () => {
      active = false;
    };
  }, [user?.uid, user?.id]);

  const primaryActionRoute: AppRoute = user ? getRouteForRole(user.role) : '/login';

  const activeArenaQuizzes = useMemo(() => {
    if (!feed) return [];
    const combined = [...(feed.liveQuizzes ?? []), ...(feed.upcomingQuizzes ?? [])];
    const seen = new Set<string>();
    const parseStart = (iso: string | null | undefined) => {
      if (!iso) return Number.MAX_SAFE_INTEGER;
      const ms = Date.parse(iso);
      return Number.isFinite(ms) ? ms : Number.MAX_SAFE_INTEGER;
    };
    return combined
      .filter((q) => {
        if (seen.has(q.id)) return false;
        seen.add(q.id);
        return true;
      })
      .sort((a, b) => {
        const aLive = a.status === 'LIVE' || a.status === 'PAUSED' ? 0 : 1;
        const bLive = b.status === 'LIVE' || b.status === 'PAUSED' ? 0 : 1;
        if (aLive !== bLive) return aLive - bLive;
        return parseStart(a.quizStartsAt) - parseStart(b.quizStartsAt);
      });
  }, [feed]);

  const nearestTwoArenaQuizzes = useMemo(
    () => activeArenaQuizzes.slice(0, 2),
    [activeArenaQuizzes]
  );

  const previousQuizzes: ParticipantQuizSummary[] = feed?.previousQuizzes ?? [];
  const latestPreviousQuizzes = useMemo(
    () => previousQuizzes.slice(0, 2),
    [previousQuizzes]
  );
  const totalPreviousCount = Math.max(feed?.totalPrevious ?? 0, previousQuizzes.length);
  const hasMoreArchive = totalPreviousCount > 2;

  const verifiedPublishedQuizzes = useMemo(
    () => previousQuizzes.filter((q) => q.resultsPublished),
    [previousQuizzes]
  );
  const latestPublishedResults = useMemo(
    () => verifiedPublishedQuizzes.slice(0, 2),
    [verifiedPublishedQuizzes]
  );
  const hasMoreResults = verifiedPublishedQuizzes.length > 2;

  const telemetryCells = [
    {
      label: 'Published Quizzes',
      value: loadingStatus ? '—' : stats?.publishedQuizzes ?? 0,
      accent: 'text-[#111B20] dark:text-[#E8E8DE]',
    },
    {
      label: 'Live Rounds',
      value: loadingStatus ? '—' : stats?.liveQuizzes ?? 0,
      accent: 'text-[#0F766E] dark:text-[#66D6CB]',
    },
    {
      label: 'Completed Archives',
      value: loadingStatus ? '—' : stats?.completedQuizzes ?? 0,
      accent: 'text-[#111B20] dark:text-[#E8E8DE]',
    },
    {
      label: 'Registered Scholars',
      value: loadingStatus ? '—' : stats?.registeredParticipants ?? 0,
      accent: 'text-[#3F6212] dark:text-[#B9D96B]',
    },
  ];

  const getRelativeDayLabel = (quiz: ParticipantQuizSummary): string => {
    if (quiz.status === 'LIVE' || quiz.status === 'PAUSED') return 'Live Broadcast';
    if (!quiz.quizStartsAt) return quiz.registrationOpen ? 'Registration Open' : quiz.status;
    const target = new Date(quiz.quizStartsAt);
    if (Number.isNaN(target.getTime())) return quiz.registrationOpen ? 'Registration Open' : quiz.status;
    const now = new Date();
    const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
    const startOfTarget = new Date(target.getFullYear(), target.getMonth(), target.getDate()).getTime();
    const dayDiff = Math.round((startOfTarget - startOfToday) / 86400000);
    if (dayDiff <= 0) return 'Today';
    if (dayDiff === 1) return 'Tomorrow';
    if (dayDiff <= 30) return `In ${dayDiff} days`;
    return target.toLocaleDateString(undefined, { dateStyle: 'medium' });
  };

  return (
    <main className="flex-1 bg-[#F4F5EF] dark:bg-[#111B20] text-[#111B20] dark:text-[#E8E8DE] transition-colors">
      {/* ====================================================================
          HERO — DARKENED PHOTO SLIDESHOW BACKDROP + SPLIT EXHIBITION STAGE
          ==================================================================== */}
      <section className="relative overflow-hidden bg-[#091014] text-[#F4F5EF] border-b border-[#111B20]/25 dark:border-[#75838A]/30">
        <HeroSlideshow variant="background" />

        <div className="relative z-10 mx-auto max-w-7xl px-4 py-10 pb-16 sm:px-6 sm:py-16 lg:px-8">
          <div className="mb-6">
            <TabletNoticeBanner />
          </div>

          <div className="max-w-3xl flex flex-col justify-between space-y-8 py-4 sm:py-8">
            <div className="space-y-6">
              <p className="type-eyebrow text-[#66D6CB] drop-shadow-[0_1px_6px_rgba(0,0,0,0.75)]">
                Indian Medical Association · Medical Students Network · 2026
              </p>

              <h1 className="type-hero uppercase drop-shadow-[0_3px_14px_rgba(0,0,0,0.65)]">
                <MaskedHeadingLine delay={0.04} className="text-[#F4F5EF]">
                  THINK SHARPLY.
                </MaskedHeadingLine>
                <MaskedHeadingLine delay={0.14} className="text-[#F4F5EF]">
                  CHALLENGE NATIONWIDE.
                </MaskedHeadingLine>
                <MaskedHeadingLine delay={0.24} className="text-[#B9D96B]">
                  EXCEL TOGETHER.
                </MaskedHeadingLine>
              </h1>

              <p className="type-body type-prose text-[#F4F5EF]/92 drop-shadow-[0_2px_10px_rgba(0,0,0,0.75)]">
                The official IMA MSN National Council 2026 digital quiz arena. Engineered for
                host-controlled buzzer rounds, millisecond server clocks, clinical diagnostics,
                and verified intercollege merit.
              </p>

              <div className="flex flex-wrap items-center gap-3 pt-2">
                <button
                  type="button"
                  onClick={() => onNavigate(primaryActionRoute)}
                  className="group inline-flex min-h-[48px] items-center gap-2.5 rounded-sm bg-[#B9D96B] px-6 py-3 text-sm font-bold text-[#111B20] hover:brightness-105 active:scale-[0.99] transition-all whitespace-nowrap shadow-md"
                >
                  <span>
                    {user
                      ? `Open ${user.role.replace('_', ' ')} Dashboard`
                      : 'Enter Quiz Arena'}
                  </span>
                  <ArrowRight
                    className="h-4 w-4 transition-transform duration-200 group-hover:translate-x-0.5"
                    aria-hidden="true"
                  />
                </button>

                <a
                  href="#the-challenge"
                  className="inline-flex min-h-[48px] items-center gap-2 rounded-sm border border-white/35 bg-[#091014]/65 px-5 py-3 text-sm font-semibold text-[#F4F5EF] backdrop-blur-sm hover:border-[#66D6CB] hover:text-[#66D6CB] transition-colors whitespace-nowrap"
                >
                  <Zap className="h-4 w-4 text-[#B9D96B]" aria-hidden="true" />
                  Try 3-Case Warm-Up
                </a>
              </div>
            </div>

            {/* Architectural Telemetry Strip (high-contrast frosted dark glass over slideshow) */}
            <div className="grid grid-cols-2 border border-white/25 bg-[#091014]/72 backdrop-blur-sm sm:grid-cols-4">
              {telemetryCells.map((cell, idx) => (
                <div
                  key={cell.label}
                  className={`p-4 ${
                    idx > 0 ? 'border-t sm:border-t-0 sm:border-l border-white/15' : ''
                  } ${idx === 1 ? 'border-l sm:border-l border-white/15' : ''} ${
                    idx === 3 ? 'border-l border-white/15' : ''
                  }`}
                >
                  <p className="type-meta text-[#D4DDE1]">
                    {cell.label}
                  </p>
                  <p
                    className={`mt-2 type-stat text-3xl ${
                      cell.label === 'Live Rounds'
                        ? 'text-[#66D6CB]'
                        : cell.label === 'Registered Scholars'
                          ? 'text-[#B9D96B]'
                          : 'text-[#F4F5EF]'
                    }`}
                  >
                    {cell.value}
                  </p>
                </div>
              ))}
            </div>
          </div>
        </div>
      </section>

      {/* ====================================================================
          01 / THE ARENA — UPCOMING & LIVE QUIZZES (WARM EDITORIAL CANVAS)
          ==================================================================== */}
      <section className="relative bg-[#EAECE4] dark:bg-[#E8E8DE] text-[#111B20] border-b border-[#111B20]/15">
        <div className="arena-grid-ivory pointer-events-none absolute inset-0 opacity-50" aria-hidden="true" />

        <div className="relative mx-auto max-w-7xl px-4 py-16 sm:px-6 sm:py-20 lg:px-8 space-y-8">
          <EditorialSectionHeader
            identifier="01 · The Arena"
            title="Upcoming championships"
            subtitle="Live and upcoming official medical quiz examinations curated directly from IMA MSN Academic Subcommittee."
            tone="ivory"
          />

          {loadingFeed ? (
            <div className="grid grid-cols-1 gap-6 md:grid-cols-2">
              <div className="h-72 rounded-sm border border-[#111B20]/15 bg-[#111B20]/5 animate-pulse" />
              <div className="h-72 rounded-sm border border-[#111B20]/15 bg-[#111B20]/5 animate-pulse" />
            </div>
          ) : activeArenaQuizzes.length === 0 ? (
            <div className="flex flex-col items-start justify-between gap-6 border border-[#111B20]/20 bg-white dark:bg-[#F2F2EA] p-8 sm:flex-row sm:items-center rounded-sm">
              <div className="space-y-2 max-w-xl">
                <p className="type-eyebrow text-[#5A6870]">
                  Schedule update
                </p>
                <h3 className="type-card-title text-[#111B20]">
                  No public championships currently open
                </h3>
                <p className="type-body text-[#111B20]/75">
                  Sign in to view your registered invitations, track upcoming council releases, or
                  practice with the interactive buzzer cases below.
                </p>
              </div>
              <button
                type="button"
                onClick={() => onNavigate(primaryActionRoute)}
                className="inline-flex min-h-[44px] items-center gap-2 rounded-sm bg-[#111B20] px-5 text-sm font-bold text-[#E8E8DE] hover:bg-[#1E2E36] transition-colors whitespace-nowrap"
              >
                <span>{user ? 'Open Portal' : 'Sign In to Portal'}</span>
                <ArrowRight className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>
          ) : (
            <div className="space-y-6">
              <div
                className={`grid grid-cols-1 gap-6 items-stretch ${
                  nearestTwoArenaQuizzes.length > 1 ? 'md:grid-cols-2' : ''
                }`}
              >
                {nearestTwoArenaQuizzes.map((quiz) => (
                  <motion.article
                    key={quiz.id}
                    initial={{ opacity: 0, y: 14 }}
                    whileInView={{ opacity: 1, y: 0 }}
                    viewport={{ once: true, amount: 0.2 }}
                    transition={{ duration: 0.35 }}
                    className="flex flex-col justify-between overflow-hidden rounded-sm border border-[#111B20]/25 bg-white dark:bg-[#F4F4EC]"
                  >
                    <FlyerImage
                      flyer={quiz.flyer}
                      title={quiz.title}
                      category={quiz.category}
                      className="aspect-[16/9] w-full bg-[#111B20]"
                    />
                    <div className="flex flex-1 flex-col justify-between p-6 space-y-6">
                      <div className="space-y-3">
                        <div className="text-xs font-medium text-[#5A6870]">
                          <span
                            className={`font-semibold ${
                              quiz.status === 'LIVE' || quiz.status === 'PAUSED'
                                ? 'text-rose-700'
                                : 'text-[#0F766E]'
                            }`}
                          >
                            {getRelativeDayLabel(quiz)}
                          </span>
                          <span aria-hidden="true"> · </span>
                          <span>{quiz.category}</span>
                          <span aria-hidden="true"> · </span>
                          <span>{quiz.competitionScope.replace('_', ' ')}</span>
                        </div>

                        <h3 className="type-card-title text-[#111B20]">
                          {quiz.title}
                        </h3>

                        {quiz.shortDescription && (
                          <p className="type-body text-[#111B20]/75 line-clamp-2">
                            {quiz.shortDescription}
                          </p>
                        )}
                      </div>

                      <div className="flex flex-wrap items-center justify-between gap-4 border-t border-[#111B20]/15 pt-4">
                        <div className="flex items-center gap-4 font-mono text-xs text-[#111B20]/80 tabular-nums">
                          <span className="inline-flex items-center gap-1.5">
                            <Calendar className="h-3.5 w-3.5" aria-hidden="true" />
                            {quiz.quizStartsAt
                              ? new Date(quiz.quizStartsAt).toLocaleDateString()
                              : 'Schedule TBA'}
                          </span>
                          <span className="inline-flex items-center gap-1.5">
                            <Clock className="h-3.5 w-3.5" aria-hidden="true" />
                            {quiz.durationMinutes} min
                          </span>
                        </div>

                        <button
                          type="button"
                          onClick={() => onNavigate(primaryActionRoute)}
                          className="inline-flex min-h-[42px] items-center gap-2 rounded-sm bg-[#111B20] px-4 text-sm font-bold text-[#B9D96B] hover:bg-[#1E2E36] transition-colors whitespace-nowrap"
                        >
                          <span>{user ? 'Open Quiz' : 'Register'}</span>
                          <ArrowRight className="h-4 w-4" aria-hidden="true" />
                        </button>
                      </div>
                    </div>
                  </motion.article>
                ))}
              </div>

              <div className="flex justify-center pt-2">
                <button
                  type="button"
                  onClick={() => onNavigate('/upcoming-quizzes')}
                  className="inline-flex min-h-[44px] items-center gap-2 rounded-sm bg-[#111B20] px-6 text-sm font-bold text-[#E8E8DE] hover:bg-[#1E2E36] transition-colors whitespace-nowrap"
                >
                  <span>
                    {activeArenaQuizzes.length > 2
                      ? `Explore all ${activeArenaQuizzes.length} upcoming quizzes`
                      : 'Explore upcoming quizzes'}
                  </span>
                  <ArrowRight className="h-4 w-4" aria-hidden="true" />
                </button>
              </div>
            </div>
          )}
        </div>
      </section>

      {/* ====================================================================
          02 / 3-CASE WARM-UP ARENA
          ==================================================================== */}
      <section
        id="the-challenge"
        className="relative bg-[#F4F5EF] dark:bg-[#111B20] text-[#111B20] dark:text-[#E8E8DE] border-b border-[#111B20]/15 dark:border-[#75838A]/25"
      >
        <div className="mx-auto max-w-7xl px-4 py-14 sm:px-6 sm:py-16 lg:px-8">
          <InteractiveQuizSpark
            onEnterArena={() => onNavigate(primaryActionRoute)}
            actionLabel={user ? 'Open My Dashboard' : 'Sign In & Register Now'}
          />
        </div>
      </section>

      {/* ====================================================================
          03 / THE ARCHIVE — LATEST 2 COMPLETED QUIZZES (FULL LIST ON ARCHIVES PAGE)
          ==================================================================== */}
      <section className="relative bg-[#EAECE4] dark:bg-[#E8E8DE] text-[#111B20] border-b border-[#111B20]/15">
        <div className="relative mx-auto max-w-7xl px-4 py-14 sm:px-6 sm:py-18 lg:px-8 space-y-8">
          <EditorialSectionHeader
            identifier="03 · The Archive"
            title="Latest completed championships"
            tone="ivory"
            action={
              previousQuizzes.length > 0 ? (
                <button
                  type="button"
                  onClick={() => onNavigate('/previous-quizzes')}
                  className="inline-flex min-h-[42px] items-center gap-2 rounded-sm bg-[#111B20] px-4 text-sm font-bold text-[#E8E8DE] hover:bg-[#1E2E36] transition-colors whitespace-nowrap"
                >
                  <span>
                    {hasMoreArchive
                      ? `View all ${totalPreviousCount} in Archive`
                      : 'Open Archive'}
                  </span>
                  <ArrowRight className="h-4 w-4" aria-hidden="true" />
                </button>
              ) : undefined
            }
          />

          {latestPreviousQuizzes.length === 0 ? (
            <div className="flex flex-col items-start justify-between gap-4 border border-[#111B20]/20 bg-white dark:bg-[#F4F4EC] p-8 sm:flex-row sm:items-center rounded-sm">
              <div className="space-y-1.5">
                <p className="type-eyebrow text-[#5A6870]">
                  Season ledger
                </p>
                <p className="type-card-title text-[#111B20]">
                  Completed examinations will appear here
                </p>
                <p className="type-body text-[#111B20]/75">
                  Once an examination concludes and closes, its official archive record appears here.
                </p>
              </div>
            </div>
          ) : (
            <div className="grid grid-cols-1 gap-6 md:grid-cols-2">
              {latestPreviousQuizzes.map((quiz) => (
                <article
                  key={quiz.id}
                  className="flex flex-col justify-between overflow-hidden rounded-sm border border-[#111B20]/20 bg-white dark:bg-[#F4F4EC]"
                >
                  <FlyerImage flyer={quiz.flyer} title={quiz.title} category={quiz.category} />
                  <div className="flex flex-1 flex-col justify-between p-6 space-y-4">
                    <div className="space-y-2">
                      <p className="text-xs font-medium text-[#5A6870]">
                        <span>{quiz.category}</span>
                        <span aria-hidden="true"> · </span>
                        <span className="text-[#0F766E] font-semibold">
                          {quiz.resultsPublished ? 'Results Published' : 'Completed'}
                        </span>
                      </p>
                      <h3 className="font-display text-xl font-semibold leading-snug text-[#111B20]">
                        {quiz.title}
                      </h3>
                      {quiz.shortDescription && (
                        <p className="type-secondary text-[#111B20]/75 line-clamp-2">
                          {quiz.shortDescription}
                        </p>
                      )}
                    </div>

                    <div className="flex items-center justify-between border-t border-[#111B20]/15 pt-3 text-xs font-mono text-[#111B20]/80 tabular-nums">
                      <span>
                        {quiz.endedAt
                          ? new Date(quiz.endedAt).toLocaleDateString()
                          : quiz.quizStartsAt
                            ? new Date(quiz.quizStartsAt).toLocaleDateString()
                            : 'Completed'}
                      </span>
                      <button
                        type="button"
                        onClick={() => onNavigate(quiz.resultsPublished ? primaryActionRoute : '/previous-quizzes')}
                        className="font-sans text-sm font-bold text-[#111B20] underline underline-offset-4"
                      >
                        {quiz.resultsPublished ? 'View Results →' : 'View in Archive →'}
                      </button>
                    </div>
                  </div>
                </article>
              ))}
            </div>
          )}
        </div>
      </section>

      {/* ====================================================================
          04 / THE PODIUM — LATEST 2 VERIFIED RESULTS (FULL LIST ON ARCHIVES PAGE)
          ==================================================================== */}
      {latestPublishedResults.length > 0 && (
        <section className="relative bg-[#F4F5EF] dark:bg-[#111B20] text-[#111B20] dark:text-[#E8E8DE] border-b border-[#111B20]/15 dark:border-[#75838A]/25">
          <div className="mx-auto max-w-7xl px-4 py-14 sm:px-6 sm:py-18 lg:px-8 space-y-10">
            <EditorialSectionHeader
              identifier="04 · The Podium"
              title="Verified official results"
              tone="dark"
              action={
                <button
                  type="button"
                  onClick={() => onNavigate('/previous-quizzes')}
                  className="inline-flex min-h-[42px] items-center gap-2 rounded-sm border border-[#111B20]/20 bg-white px-4 text-sm font-semibold text-[#111B20] hover:border-[#0F766E] hover:text-[#0F766E] transition-colors whitespace-nowrap dark:border-[#75838A]/45 dark:bg-[#172329] dark:text-[#E8E8DE] dark:hover:border-[#B9D96B] dark:hover:text-[#B9D96B]"
                >
                  <span>
                    {hasMoreResults
                      ? `View all ${verifiedPublishedQuizzes.length} results`
                      : 'Open Results Archive'}
                  </span>
                  <ArrowRight className="h-4 w-4" aria-hidden="true" />
                </button>
              }
            />

            <div className="divide-y divide-[#111B20]/12 dark:divide-[#75838A]/25 border border-[#111B20]/15 dark:border-[#75838A]/30 bg-white dark:bg-[#172329] rounded-sm shadow-sm">
              {latestPublishedResults.map((quiz) => (
                <div
                  key={quiz.id}
                  className="flex flex-col gap-4 p-6 sm:flex-row sm:items-center sm:justify-between"
                >
                  <div className="space-y-1.5">
                    <p className="text-xs font-semibold text-[#3F6212] dark:text-[#B9D96B]">
                      Official merit published · {quiz.category}
                    </p>
                    <h3 className="type-card-title text-[#111B20] dark:text-[#E8E8DE]">
                      {quiz.title}
                    </h3>
                    <p className="font-mono text-xs text-[#5A6870] dark:text-[#93A0A6] tabular-nums">
                      {quiz.endedAt
                        ? `Concluded ${new Date(quiz.endedAt).toLocaleDateString()}`
                        : 'Verified Archive'}
                    </p>
                  </div>

                  <button
                    type="button"
                    onClick={() => onNavigate(primaryActionRoute)}
                    className="inline-flex min-h-[42px] shrink-0 items-center gap-2 rounded-sm bg-[#B9D96B] px-5 text-sm font-bold text-[#111B20] hover:brightness-105 transition-all whitespace-nowrap"
                  >
                    <span>{user ? 'Inspect Official Standings' : 'Sign In for Merit List'}</span>
                    <ArrowRight className="h-4 w-4" aria-hidden="true" />
                  </button>
                </div>
              ))}
            </div>
          </div>
        </section>
      )}

      <UpcomingEventPopupModal
        events={feed?.upcomingQuizzes ?? []}
        storageScope="home"
        isAuthenticated={Boolean(user)}
        disabled={loadingFeed}
        onRegister={() => onNavigate(primaryActionRoute)}
        onViewDetails={() => onNavigate(primaryActionRoute)}
      />
    </main>
  );
}
