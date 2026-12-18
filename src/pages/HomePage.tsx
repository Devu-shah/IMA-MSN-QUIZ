import React, { useEffect, useMemo, useState } from 'react';
import { motion } from 'motion/react';
import {
  ArrowRight,
  Calendar,
  Clock,
  ShieldCheck,
  Trophy,
  Zap,
} from 'lucide-react';
import type { ParticipantQuizFeedResponse, ParticipantQuizSummary } from '../../shared/quizFeeds';
import type { QuizEvent } from '../../shared/types';

type CompetitionScope = QuizEvent['competitionScope'];
import { useAuth } from '../context/AuthContext';
import { getRouteForRole, type AppRoute } from '../hooks/useRouter';
import { getParticipantQuizFeed } from '../services/quizCatalogService';
import { FlyerImage } from '../components/common/FlyerImage';
import { HeroSlideshow } from '../components/common/HeroSlideshow';
import { InteractiveQuizSpark } from '../components/common/InteractiveQuizSpark';
import { TabletNoticeBanner } from '../components/common/TabletNoticeBanner';
import {
  EditorialSectionHeader,
  ExpandingImageReveal,
  MaskedHeadingLine,
} from '../components/graphics/MotionPrimitives';
import { SignatureHeroGraphic } from '../components/graphics/SignatureHeroGraphic';
import {
  ChampionshipPodiumEmblem,
  HeartAtlasIllustration,
  MolecularAtlasIllustration,
  NeuralAtlasIllustration,
} from '../components/graphics/ScientificAtlas';
import teamImg from '../assets/images/clinical_team_competition_1797435815000.jpg';

interface HomePageProps {
  onNavigate: (route: AppRoute) => void;
}

const LIVE_ROUND_STAGES = [
  {
    step: '01',
    title: 'Host Releases Question Live',
    summary:
      'Every registered campus advances in lockstep. Unreleased stems remain protected in Cloud Firestore until released by the Quiz Master.',
  },
  {
    step: '02',
    title: 'Synchronized Clocks & Speed Precision',
    summary:
      'Shared Firestore deadlines keep every participant on an identical clock, recording reaction speed down to the millisecond.',
  },
  {
    step: '03',
    title: 'Auditorium-Ready Standings',
    summary:
      'Scores and tie-breakers calculate deterministically under host control, projected only when authorized.',
  },
];

const COMPETITION_TIERS: {
  scope: CompetitionScope;
  code: string;
  label: string;
  description: string;
}[] = [
  {
    scope: 'NATIONAL_COUNCIL',
    code: '01',
    label: 'National Council',
    description:
      'Flagship all-India medical council championships uniting top college qualifiers on a single synchronized clinical stage.',
  },
  {
    scope: 'STATE_LEVEL',
    code: '02',
    label: 'State Level',
    description:
      'Regional state-chapter eliminations across cardiology, neurology, pharmacology, and emergency clinical vignettes.',
  },
  {
    scope: 'INTERCOLLEGE',
    code: '03',
    label: 'Intercollege',
    description:
      'Campus-to-campus rapid-fire diagnostic showdowns with verified participant IDs and institutional merit tables.',
  },
];

export function HomePage({ onNavigate }: HomePageProps) {
  const { user, platformStatus, loadingStatus } = useAuth();
  const stats = platformStatus?.publicStats;
  const [feed, setFeed] = useState<ParticipantQuizFeedResponse | null>(null);
  const [loadingFeed, setLoadingFeed] = useState(true);
  const [scopeFilter, setScopeFilter] = useState<'ALL' | CompetitionScope>('ALL');

  useEffect(() => {
    let active = true;
    setLoadingFeed(true);
    getParticipantQuizFeed({
      upcomingLimit: 6,
      previousLimit: 6,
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
    return combined.filter((q) => {
      if (seen.has(q.id)) return false;
      seen.add(q.id);
      return true;
    });
  }, [feed]);

  const filteredArenaQuizzes = useMemo(() => {
    if (scopeFilter === 'ALL') return activeArenaQuizzes;
    return activeArenaQuizzes.filter((q) => q.competitionScope === scopeFilter);
  }, [activeArenaQuizzes, scopeFilter]);

  const previousQuizzes: ParticipantQuizSummary[] = feed?.previousQuizzes ?? [];
  const verifiedPublishedQuizzes = useMemo(
    () => previousQuizzes.filter((q) => q.resultsPublished),
    [previousQuizzes]
  );

  const scopeCountMap = useMemo(() => {
    const counts: Record<CompetitionScope, number> = {
      NATIONAL_COUNCIL: 0,
      STATE_LEVEL: 0,
      INTERCOLLEGE: 0,
    };
    const seen = new Set<string>();
    for (const q of [...activeArenaQuizzes, ...previousQuizzes]) {
      if (seen.has(q.id)) continue;
      seen.add(q.id);
      counts[q.competitionScope] = (counts[q.competitionScope] ?? 0) + 1;
    }
    return counts;
  }, [activeArenaQuizzes, previousQuizzes]);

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

  const [leadQuiz, ...secondaryQuizzes] = filteredArenaQuizzes;

  return (
    <main className="flex-1 bg-[#F4F5EF] dark:bg-[#111B20] text-[#111B20] dark:text-[#E8E8DE] transition-colors">
      {/* ====================================================================
          HERO — ASYMMETRIC SPLIT EXHIBITION STAGE
          ==================================================================== */}
      <section className="relative overflow-hidden bg-[#F4F5EF] dark:bg-[#111B20] border-b border-[#111B20]/15 dark:border-[#75838A]/25">
        <div className="arena-grid-bg pointer-events-none absolute inset-0 opacity-45" aria-hidden="true" />

        <div className="relative mx-auto max-w-7xl px-4 py-8 sm:px-6 sm:py-14 lg:px-8">
          <div className="mb-6">
            <TabletNoticeBanner />
          </div>

          <div className="grid grid-cols-1 items-center gap-10 lg:grid-cols-12 lg:gap-12">
            {/* Left Typography Column (7 cols) */}
            <div className="flex flex-col justify-between space-y-8 lg:col-span-7">
              <div className="space-y-5">
                <p className="font-mono text-xs font-semibold tracking-[0.18em] uppercase text-[#0F766E] dark:text-[#66D6CB]">
                  Indian Medical Association · Medical Students Network · 2026
                </p>

                <h1 className="font-display text-6xl font-extrabold leading-[0.9] tracking-tight uppercase sm:text-7xl lg:text-[84px]">
                  <MaskedHeadingLine delay={0.04} className="text-[#111B20] dark:text-[#E8E8DE]">
                    THINK.
                  </MaskedHeadingLine>
                  <MaskedHeadingLine delay={0.14} className="text-[#111B20] dark:text-[#E8E8DE]">
                    CHALLENGE.
                  </MaskedHeadingLine>
                  <MaskedHeadingLine delay={0.24} className="text-[#3F6212] dark:text-[#B9D96B]">
                    EXCEL.
                  </MaskedHeadingLine>
                </h1>

                <p className="max-w-xl text-sm sm:text-base leading-relaxed text-[#3E4D54] dark:text-[#E8E8DE]/80">
                  The official IMA MSN National Council 2026 digital quiz arena. Engineered for
                  host-controlled buzzer rounds, millisecond server clocks, clinical diagnostics,
                  and verified intercollege merit.
                </p>

                <div className="flex flex-wrap items-center gap-3 pt-2">
                  <button
                    type="button"
                    onClick={() => onNavigate(primaryActionRoute)}
                    className="group inline-flex min-h-[48px] items-center gap-2.5 rounded-sm bg-[#B9D96B] px-6 py-3 text-xs font-extrabold uppercase tracking-[0.14em] text-[#111B20] hover:brightness-105 active:scale-[0.99] transition-all whitespace-nowrap"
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
                    className="inline-flex min-h-[48px] items-center gap-2 rounded-sm border border-[#111B20]/20 dark:border-[#75838A]/45 bg-white dark:bg-[#172329] px-5 py-3 text-xs font-semibold uppercase tracking-[0.12em] text-[#111B20] dark:text-[#E8E8DE] hover:border-[#0F766E] dark:hover:border-[#66D6CB] hover:text-[#0F766E] dark:hover:text-[#66D6CB] transition-colors whitespace-nowrap"
                  >
                    <Zap className="h-3.5 w-3.5 text-[#3F6212] dark:text-[#B9D96B]" aria-hidden="true" />
                    Try 3-Case Warm-Up
                  </a>
                </div>
              </div>

              {/* Architectural Telemetry Strip */}
              <div className="grid grid-cols-2 border border-[#111B20]/15 dark:border-[#75838A]/30 bg-white dark:bg-[#0C1317] sm:grid-cols-4">
                {telemetryCells.map((cell, idx) => (
                  <div
                    key={cell.label}
                    className={`p-4 ${
                      idx > 0
                        ? 'border-t sm:border-t-0 sm:border-l border-[#111B20]/12 dark:border-[#75838A]/25'
                        : ''
                    } ${idx === 1 ? 'border-l sm:border-l border-[#111B20]/12 dark:border-[#75838A]/25' : ''} ${
                      idx === 3 ? 'border-l border-[#111B20]/12 dark:border-[#75838A]/25' : ''
                    }`}
                  >
                    <p className="font-mono text-[10px] tracking-[0.14em] uppercase text-[#5A6870] dark:text-[#75838A]">
                      {cell.label}
                    </p>
                    <p
                      className={`mt-1.5 font-display text-3xl font-bold tabular-nums leading-none ${cell.accent}`}
                    >
                      {cell.value}
                    </p>
                  </div>
                ))}
              </div>
            </div>

            {/* Right 3D Signature Graphic Column (5 cols) */}
            <motion.div
              initial={{ opacity: 0, scale: 0.96 }}
              animate={{ opacity: 1, scale: 1 }}
              transition={{ duration: 0.6, delay: 0.12, ease: [0.16, 1, 0.3, 1] }}
              className="lg:col-span-5"
            >
              <SignatureHeroGraphic />
            </motion.div>
          </div>
        </div>
      </section>

      {/* ====================================================================
          01 / THE ARENA — UPCOMING & LIVE QUIZZES (WARM EDITORIAL CANVAS)
          ==================================================================== */}
      <section className="relative bg-[#EAECE4] dark:bg-[#E8E8DE] text-[#111B20] border-b border-[#111B20]/15">
        <div className="arena-grid-ivory pointer-events-none absolute inset-0 opacity-50" aria-hidden="true" />

        <div className="relative mx-auto max-w-7xl px-4 py-14 sm:px-6 sm:py-20 lg:px-8 space-y-8">
          <EditorialSectionHeader
            identifier="01 / THE ARENA"
            title="Upcoming Championships"
            subtitle="Live and upcoming official medical quiz examinations curated directly from IMA MSN registration records."
            tone="ivory"
            action={
              <div className="flex flex-wrap items-center gap-1.5 border border-[#111B20]/20 bg-[#EAECE4] dark:bg-[#E8E8DE] p-1 rounded-sm">
                {(
                  [
                    { value: 'ALL', label: 'All Scopes' },
                    { value: 'NATIONAL_COUNCIL', label: 'National' },
                    { value: 'STATE_LEVEL', label: 'State' },
                    { value: 'INTERCOLLEGE', label: 'Intercollege' },
                  ] as const
                ).map((tab) => (
                  <button
                    key={tab.value}
                    type="button"
                    onClick={() => setScopeFilter(tab.value)}
                    className={`min-h-[34px] rounded-sm px-3 text-xs font-semibold uppercase tracking-wider transition-colors whitespace-nowrap ${
                      scopeFilter === tab.value
                        ? 'bg-[#111B20] text-[#E8E8DE]'
                        : 'text-[#111B20]/70 hover:text-[#111B20]'
                    }`}
                  >
                    {tab.label}
                  </button>
                ))}
              </div>
            }
          />

          {loadingFeed ? (
            <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
              <div className="lg:col-span-7 h-72 rounded-sm border border-[#111B20]/15 bg-[#111B20]/5 animate-pulse" />
              <div className="lg:col-span-5 h-72 rounded-sm border border-[#111B20]/15 bg-[#111B20]/5 animate-pulse" />
            </div>
          ) : filteredArenaQuizzes.length === 0 ? (
            <div className="flex flex-col items-start justify-between gap-6 border border-[#111B20]/20 bg-white dark:bg-[#F2F2EA] p-8 sm:flex-row sm:items-center rounded-sm">
              <div className="space-y-2 max-w-xl">
                <p className="font-mono text-xs uppercase tracking-[0.16em] text-[#5A6870]">
                  Schedule Update
                </p>
                <h3 className="font-display text-2xl font-bold uppercase text-[#111B20]">
                  {scopeFilter === 'ALL'
                    ? 'No Public Championships Currently Open'
                    : 'No Upcoming Quizzes In This Scope'}
                </h3>
                <p className="text-sm leading-relaxed text-[#111B20]/75">
                  Sign in to view your registered invitations, track upcoming council releases, or
                  practice with the interactive buzzer cases below.
                </p>
              </div>
              <button
                type="button"
                onClick={() => onNavigate(primaryActionRoute)}
                className="inline-flex min-h-[44px] items-center gap-2 rounded-sm bg-[#111B20] px-5 text-xs font-bold uppercase tracking-wider text-[#E8E8DE] hover:bg-[#1E2E36] transition-colors whitespace-nowrap"
              >
                <span>{user ? 'Open Portal' : 'Sign In to Portal'}</span>
                <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
            </div>
          ) : (
            <div className="grid grid-cols-1 gap-6 lg:grid-cols-12 items-stretch">
              {/* Asymmetric Featured Lead Quiz (7 cols) */}
              {leadQuiz && (
                <motion.article
                  initial={{ opacity: 0, y: 14 }}
                  whileInView={{ opacity: 1, y: 0 }}
                  viewport={{ once: true, amount: 0.2 }}
                  transition={{ duration: 0.35 }}
                  className={`flex flex-col justify-between overflow-hidden rounded-sm border border-[#111B20]/25 bg-white dark:bg-[#F4F4EC] ${
                    secondaryQuizzes.length > 0 ? 'lg:col-span-7' : 'lg:col-span-12'
                  }`}
                >
                  <div className="grid grid-cols-1 sm:grid-cols-12 flex-1">
                    <div className="sm:col-span-5 bg-[#111B20]">
                      <FlyerImage
                        flyer={leadQuiz.flyer}
                        title={leadQuiz.title}
                        category={leadQuiz.category}
                        className="h-full min-h-[220px]"
                      />
                    </div>
                    <div className="sm:col-span-7 flex flex-col justify-between p-6 space-y-5">
                      <div className="space-y-3">
                        <div className="font-mono text-[11px] uppercase tracking-wider text-[#5A6870]">
                          <span
                            className={`font-bold ${
                              leadQuiz.status === 'LIVE' ? 'text-rose-700' : 'text-[#111B20]'
                            }`}
                          >
                            {leadQuiz.status === 'LIVE'
                              ? 'Live Broadcast'
                              : leadQuiz.registrationOpen
                                ? 'Registration Open'
                                : leadQuiz.status}
                          </span>
                          <span aria-hidden="true"> · </span>
                          <span>{leadQuiz.category}</span>
                          <span aria-hidden="true"> · </span>
                          <span>{leadQuiz.competitionScope.replace('_', ' ')}</span>
                        </div>

                        <h3 className="font-display text-3xl font-extrabold uppercase leading-tight text-[#111B20]">
                          {leadQuiz.title}
                        </h3>

                        {leadQuiz.shortDescription && (
                          <p className="text-sm leading-relaxed text-[#111B20]/75 line-clamp-3">
                            {leadQuiz.shortDescription}
                          </p>
                        )}
                      </div>

                      <div className="flex flex-wrap items-center justify-between gap-4 border-t border-[#111B20]/15 pt-4">
                        <div className="flex items-center gap-4 font-mono text-xs text-[#111B20]/80 tabular-nums">
                          <span className="inline-flex items-center gap-1.5">
                            <Calendar className="h-3.5 w-3.5" aria-hidden="true" />
                            {leadQuiz.quizStartsAt
                              ? new Date(leadQuiz.quizStartsAt).toLocaleDateString()
                              : 'Schedule TBA'}
                          </span>
                          <span className="inline-flex items-center gap-1.5">
                            <Clock className="h-3.5 w-3.5" aria-hidden="true" />
                            {leadQuiz.durationMinutes} min
                          </span>
                        </div>

                        <button
                          type="button"
                          onClick={() => onNavigate(primaryActionRoute)}
                          className="inline-flex min-h-[40px] items-center gap-2 rounded-sm bg-[#111B20] px-4 text-xs font-bold uppercase tracking-wider text-[#B9D96B] hover:bg-[#1E2E36] transition-colors whitespace-nowrap"
                        >
                          <span>{user ? 'Open Quiz' : 'Register'}</span>
                          <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
                        </button>
                      </div>
                    </div>
                  </div>
                </motion.article>
              )}

              {/* Secondary Schedule Stack (5 cols) */}
              {secondaryQuizzes.length > 0 && (
                <div className="lg:col-span-5 flex flex-col divide-y divide-[#111B20]/20 border border-[#111B20]/25 bg-white dark:bg-[#F4F4EC] rounded-sm">
                  {secondaryQuizzes.slice(0, 4).map((quiz) => (
                    <article
                      key={quiz.id}
                      className="flex flex-col justify-between gap-3 p-5 hover:bg-[#EAECE4] dark:hover:bg-[#EAEAE0] transition-colors"
                    >
                      <div className="space-y-1.5">
                        <p className="font-mono text-[11px] uppercase tracking-wider text-[#5A6870]">
                          <span
                            className={`font-bold ${
                              quiz.status === 'LIVE' ? 'text-rose-700' : 'text-[#111B20]'
                            }`}
                          >
                            {quiz.status === 'LIVE'
                              ? 'Live Now'
                              : quiz.registrationOpen
                                ? 'Registration Open'
                                : quiz.status}
                          </span>
                          <span aria-hidden="true"> · </span>
                          <span>{quiz.category}</span>
                        </p>
                        <h3 className="font-display text-xl font-bold uppercase text-[#111B20]">
                          {quiz.title}
                        </h3>
                      </div>

                      <div className="flex items-center justify-between text-xs text-[#111B20]/75 font-mono tabular-nums">
                        <span>
                          {quiz.quizStartsAt
                            ? new Date(quiz.quizStartsAt).toLocaleDateString()
                            : 'Schedule TBA'}
                        </span>
                        <button
                          type="button"
                          onClick={() => onNavigate(primaryActionRoute)}
                          className="font-sans text-xs font-bold uppercase tracking-wider text-[#111B20] underline underline-offset-4 hover:text-[#1E2E36]"
                        >
                          {user ? 'Open →' : 'Register →'}
                        </button>
                      </div>
                    </article>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>
      </section>

      {/* ====================================================================
          02 / THE CHALLENGE — FEATURED CHAMPIONSHIP + STAGE + BUZZER WARM-UP
          ==================================================================== */}
      <section
        id="the-challenge"
        className="relative bg-[#F4F5EF] dark:bg-[#111B20] text-[#111B20] dark:text-[#E8E8DE] border-b border-[#111B20]/15 dark:border-[#75838A]/25"
      >
        <div className="mx-auto max-w-7xl px-4 py-14 sm:px-6 sm:py-20 lg:px-8 space-y-12">
          <EditorialSectionHeader
            identifier="02 / THE CHALLENGE"
            title="Synchronized Championship Engine"
            subtitle="Engineered around live host question release, trusted backend timers, and auditorium-grade live leaderboards."
            tone="dark"
          />

          <div className="grid grid-cols-1 items-stretch gap-8 lg:grid-cols-12">
            {/* Left: Scientific Atlas + 3 Live Stage Pillars */}
            <div className="lg:col-span-5 flex flex-col justify-between gap-6 border border-[#111B20]/15 dark:border-[#75838A]/30 bg-white dark:bg-[#0C1317] p-6 rounded-sm shadow-sm">
              <NeuralAtlasIllustration className="mx-auto w-full max-w-[340px]" />

              <div className="divide-y divide-[#111B20]/12 dark:divide-[#75838A]/20 border-t border-[#111B20]/15 dark:border-[#75838A]/25">
                {LIVE_ROUND_STAGES.map((stage) => (
                  <div key={stage.step} className="py-4 first:pt-4 last:pb-0 space-y-1">
                    <p className="font-mono text-[11px] font-bold tracking-[0.16em] uppercase text-[#0F766E] dark:text-[#66D6CB] tabular-nums">
                      Phase {stage.step}
                    </p>
                    <h3 className="font-display text-xl font-bold uppercase text-[#111B20] dark:text-[#E8E8DE]">
                      {stage.title}
                    </h3>
                    <p className="text-xs leading-relaxed text-[#3E4D54] dark:text-[#E8E8DE]/75">
                      {stage.summary}
                    </p>
                  </div>
                ))}
              </div>
            </div>

            {/* Right: Exhibition Stage Photography Slideshow */}
            <div className="lg:col-span-7">
              <HeroSlideshow />
            </div>
          </div>

          {/* Interactive Warm-Up Case Arena */}
          <InteractiveQuizSpark
            onEnterArena={() => onNavigate(primaryActionRoute)}
            actionLabel={user ? 'Open My Dashboard' : 'Sign In & Register Now'}
          />
        </div>
      </section>

      {/* ====================================================================
          COMPETITION DIVISIONS & INSTITUTIONAL INTEGRITY
          ==================================================================== */}
      <section className="relative bg-white dark:bg-[#0C1317] text-[#111B20] dark:text-[#E8E8DE] border-b border-[#111B20]/15 dark:border-[#75838A]/25">
        <div className="mx-auto max-w-7xl px-4 py-14 sm:px-6 sm:py-20 lg:px-8 space-y-14">
          {/* Categories Index */}
          <div className="grid grid-cols-1 gap-8 lg:grid-cols-12 items-center">
            <div className="lg:col-span-4 space-y-4">
              <p className="font-mono text-xs font-bold tracking-[0.18em] uppercase text-[#3F6212] dark:text-[#B9D96B]">
                Championship Divisions
              </p>
              <h2 className="font-display text-4xl font-extrabold uppercase tracking-tight text-[#111B20] dark:text-[#E8E8DE]">
                Three Competitive Tiers
              </h2>
              <p className="text-sm leading-relaxed text-[#3E4D54] dark:text-[#E8E8DE]/75">
                Every examination belongs to an official tier with verified college eligibility
                and standardized scoring rules.
              </p>
              <div className="grid grid-cols-2 gap-4 pt-2 border-t border-[#111B20]/15 dark:border-[#75838A]/25">
                <HeartAtlasIllustration tone="dark" className="w-full max-w-[150px]" />
                <MolecularAtlasIllustration className="w-full max-w-[150px]" />
              </div>
            </div>

            <div className="lg:col-span-8 divide-y divide-[#111B20]/12 dark:divide-[#75838A]/25 border border-[#111B20]/15 dark:border-[#75838A]/30 bg-[#F4F5EF] dark:bg-[#111B20] rounded-sm">
              {COMPETITION_TIERS.map((tier) => (
                <div
                  key={tier.scope}
                  className="flex flex-col gap-4 p-6 sm:flex-row sm:items-center sm:justify-between"
                >
                  <div className="space-y-1.5 max-w-xl">
                    <div className="flex items-center gap-3 font-mono text-xs text-[#0F766E] dark:text-[#66D6CB]">
                      <span>{tier.code}</span>
                      <span aria-hidden="true">/</span>
                      <span className="text-[#5A6870] dark:text-[#75838A] tabular-nums">
                        {scopeCountMap[tier.scope]} Active or Archived Events
                      </span>
                    </div>
                    <h3 className="font-display text-2xl font-bold uppercase text-[#111B20] dark:text-[#E8E8DE]">
                      {tier.label}
                    </h3>
                    <p className="text-xs sm:text-sm leading-relaxed text-[#3E4D54] dark:text-[#E8E8DE]/75">
                      {tier.description}
                    </p>
                  </div>

                  <button
                    type="button"
                    onClick={() => onNavigate(primaryActionRoute)}
                    className="inline-flex min-h-[42px] shrink-0 items-center gap-2 rounded-sm border border-[#111B20]/20 dark:border-[#75838A]/45 bg-white dark:bg-transparent px-4 text-xs font-semibold uppercase tracking-wider text-[#111B20] dark:text-[#E8E8DE] hover:border-[#3F6212] dark:hover:border-[#B9D96B] hover:text-[#3F6212] dark:hover:text-[#B9D96B] transition-colors whitespace-nowrap"
                  >
                    <span>Explore</span>
                    <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
                  </button>
                </div>
              ))}
            </div>
          </div>

          {/* Institutional Rigor Split */}
          <div className="grid grid-cols-1 items-stretch gap-8 border-t border-[#111B20]/15 dark:border-[#75838A]/25 pt-12 lg:grid-cols-12">
            <div className="lg:col-span-5">
              <ExpandingImageReveal
                src={teamImg}
                alt="Medical students collaborating over clinical diagnostic cases"
                aspectClass="aspect-[4/3] lg:h-full"
                caption="Clinical Reasoning · Verified Campus Representation"
              />
            </div>

            <div className="lg:col-span-7 flex flex-col justify-between space-y-6">
              <div className="space-y-2">
                <p className="font-mono text-xs font-semibold tracking-[0.16em] uppercase text-[#0F766E] dark:text-[#66D6CB]">
                  Examination Governance
                </p>
                <h2 className="font-display text-3xl font-extrabold uppercase tracking-tight text-[#111B20] dark:text-[#E8E8DE] sm:text-4xl">
                  Institutional Rigor From Entry To Official Merit Lists
                </h2>
              </div>

              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div className="rounded-sm border border-[#111B20]/15 dark:border-[#75838A]/30 bg-[#F4F5EF] dark:bg-[#111B20] p-5 space-y-2">
                  <div className="flex items-center gap-2 text-[#0F766E] dark:text-[#66D6CB]">
                    <ShieldCheck className="h-4 w-4 shrink-0" aria-hidden="true" />
                    <h3 className="font-display text-xl font-bold uppercase text-[#111B20] dark:text-[#E8E8DE]">
                      01. Fair Integrity Signals
                    </h3>
                  </div>
                  <p className="text-xs sm:text-sm leading-relaxed text-[#3E4D54] dark:text-[#E8E8DE]/75">
                    Tracks fullscreen exits, tab switches, focus changes, and clipboard attempts
                    with dynamic participant watermarks—reviewed transparently without arbitrary
                    penalties.
                  </p>
                </div>

                <div className="rounded-sm border border-[#111B20]/15 dark:border-[#75838A]/30 bg-[#F4F5EF] dark:bg-[#111B20] p-5 space-y-2">
                  <div className="flex items-center gap-2 text-[#3F6212] dark:text-[#B9D96B]">
                    <Trophy className="h-4 w-4 shrink-0" aria-hidden="true" />
                    <h3 className="font-display text-xl font-bold uppercase text-[#111B20] dark:text-[#E8E8DE]">
                      02. Rule-Isolated Keys
                    </h3>
                  </div>
                  <p className="text-xs sm:text-sm leading-relaxed text-[#3E4D54] dark:text-[#E8E8DE]/75">
                    Answer keys are protected by Cloud Firestore Security Rules during active
                    play. Marks, negative scoring, and tie-breakers resolve prior to Admin result publication.
                  </p>
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-4 border border-[#3F6212]/35 dark:border-[#B9D96B]/40 bg-[#EAECE4] dark:bg-[#172329] px-6 py-5 rounded-sm">
                <p className="text-xs sm:text-sm font-medium text-[#111B20] dark:text-[#E8E8DE]">
                  Claim your official IMA MSN Participant ID and join the 2026 championship calendar.
                </p>
                <button
                  type="button"
                  onClick={() => onNavigate(primaryActionRoute)}
                  className="inline-flex min-h-[44px] items-center gap-2 rounded-sm bg-[#B9D96B] px-5 text-xs font-extrabold uppercase tracking-wider text-[#111B20] hover:brightness-105 transition-all whitespace-nowrap"
                >
                  <span>{user ? 'Go to My Dashboard' : 'Join With Google or Email'}</span>
                  <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
                </button>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* ====================================================================
          03 / THE ARCHIVE — PREVIOUS COMPLETED QUIZZES (WARM EDITORIAL BAND)
          ==================================================================== */}
      <section className="relative bg-[#EAECE4] dark:bg-[#E8E8DE] text-[#111B20] border-b border-[#111B20]/15">
        <div className="relative mx-auto max-w-7xl px-4 py-14 sm:px-6 sm:py-20 lg:px-8 space-y-8">
          <EditorialSectionHeader
            identifier="03 / THE ARCHIVE"
            title="Previous Championships"
            subtitle="Completed IMA MSN quiz examinations preserved in the official 2026 record."
            tone="ivory"
          />

          {previousQuizzes.length === 0 ? (
            <div className="flex flex-col items-start justify-between gap-4 border border-[#111B20]/20 bg-white dark:bg-[#F4F4EC] p-7 sm:flex-row sm:items-center rounded-sm">
              <div className="space-y-1">
                <p className="font-mono text-xs uppercase tracking-[0.16em] text-[#5A6870]">
                  Season Ledger
                </p>
                <p className="font-display text-2xl font-bold uppercase text-[#111B20]">
                  Completed Examinations Will Appear Here
                </p>
                <p className="text-sm text-[#111B20]/75">
                  Once an examination concludes and closes, its official archive record appears here.
                </p>
              </div>
            </div>
          ) : (
            <div className="grid grid-cols-1 gap-5 md:grid-cols-2 lg:grid-cols-3">
              {previousQuizzes.map((quiz) => (
                <article
                  key={quiz.id}
                  className="flex flex-col justify-between overflow-hidden rounded-sm border border-[#111B20]/20 bg-white dark:bg-[#F4F4EC]"
                >
                  <FlyerImage flyer={quiz.flyer} title={quiz.title} category={quiz.category} />
                  <div className="flex flex-1 flex-col justify-between p-5 space-y-4">
                    <div className="space-y-2">
                      <p className="font-mono text-[11px] uppercase tracking-wider text-[#5A6870]">
                        <span>{quiz.category}</span>
                        <span aria-hidden="true"> · </span>
                        <span className="text-[#111B20] font-semibold">
                          {quiz.resultsPublished ? 'Results Published' : 'Completed'}
                        </span>
                      </p>
                      <h3 className="font-display text-2xl font-bold uppercase text-[#111B20]">
                        {quiz.title}
                      </h3>
                      {quiz.shortDescription && (
                        <p className="text-xs leading-relaxed text-[#111B20]/75 line-clamp-2">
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
                        onClick={() => onNavigate(primaryActionRoute)}
                        className="font-sans text-xs font-bold uppercase tracking-wider text-[#111B20] underline underline-offset-4"
                      >
                        {quiz.resultsPublished ? 'View Results →' : 'View in Portal →'}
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
          04 / THE PODIUM — VERIFIED RESULTS & HONORS (ONLY WHEN REAL PUBLISHED RESULTS EXIST)
          ==================================================================== */}
      {verifiedPublishedQuizzes.length > 0 && (
        <section className="relative bg-[#F4F5EF] dark:bg-[#111B20] text-[#111B20] dark:text-[#E8E8DE] border-b border-[#111B20]/15 dark:border-[#75838A]/25">
          <div className="mx-auto max-w-7xl px-4 py-14 sm:px-6 sm:py-20 lg:px-8 space-y-10">
            <EditorialSectionHeader
              identifier="04 / THE PODIUM"
              title="Verified Official Results"
              subtitle="Examinations whose final standings and rank-wise merit tables have been audited and approved by Administration."
              tone="dark"
            />

            <div className="grid grid-cols-1 items-center gap-8 lg:grid-cols-12">
              <div className="lg:col-span-4 flex flex-col items-center justify-center border border-[#111B20]/15 dark:border-[#75838A]/30 bg-white dark:bg-[#0C1317] p-8 rounded-sm space-y-4 text-center shadow-sm">
                <ChampionshipPodiumEmblem className="w-full max-w-[230px]" />
                <p className="font-mono text-[11px] tracking-[0.16em] uppercase text-[#3F6212] dark:text-[#B9D96B]">
                  {verifiedPublishedQuizzes.length} Verified Result Table
                  {verifiedPublishedQuizzes.length === 1 ? '' : 's'} Published
                </p>
              </div>

              <div className="lg:col-span-8 divide-y divide-[#111B20]/12 dark:divide-[#75838A]/25 border border-[#111B20]/15 dark:border-[#75838A]/30 bg-white dark:bg-[#172329] rounded-sm shadow-sm">
                {verifiedPublishedQuizzes.map((quiz) => (
                  <div
                    key={quiz.id}
                    className="flex flex-col gap-4 p-6 sm:flex-row sm:items-center sm:justify-between"
                  >
                    <div className="space-y-1">
                      <p className="font-mono text-[11px] uppercase tracking-wider text-[#3F6212] dark:text-[#B9D96B]">
                        Official Merit Published · {quiz.category}
                      </p>
                      <h3 className="font-display text-2xl font-bold uppercase text-[#111B20] dark:text-[#E8E8DE]">
                        {quiz.title}
                      </h3>
                      <p className="font-mono text-xs text-[#5A6870] dark:text-[#75838A] tabular-nums">
                        {quiz.endedAt
                          ? `Concluded ${new Date(quiz.endedAt).toLocaleDateString()}`
                          : 'Verified Archive'}
                      </p>
                    </div>

                    <button
                      type="button"
                      onClick={() => onNavigate(primaryActionRoute)}
                      className="inline-flex min-h-[42px] shrink-0 items-center gap-2 rounded-sm bg-[#B9D96B] px-5 text-xs font-bold uppercase tracking-wider text-[#111B20] hover:brightness-105 transition-all whitespace-nowrap"
                    >
                      <span>{user ? 'Inspect Official Standings' : 'Sign In for Merit List'}</span>
                      <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
                    </button>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </section>
      )}
    </main>
  );
}
