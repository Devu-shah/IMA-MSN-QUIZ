import React, { useEffect, useState } from 'react';
import { motion } from 'motion/react';
import {
  ArrowRight,
  Calendar,
  ShieldCheck,
  Trophy,
  Zap,
} from 'lucide-react';
import type { ParticipantQuizFeedResponse, ParticipantQuizSummary } from '../../shared/quizFeeds';
import { useAuth } from '../context/AuthContext';
import { getRouteForRole, type AppRoute } from '../hooks/useRouter';
import { apiRequest } from '../lib/api';
import { FlyerImage } from '../components/common/FlyerImage';
import { HeroSlideshow } from '../components/common/HeroSlideshow';
import { InteractiveQuizSpark } from '../components/common/InteractiveQuizSpark';
import { TabletNoticeBanner } from '../components/common/TabletNoticeBanner';
import teamImg from '../assets/images/clinical_team_competition_1797435815000.jpg';

interface HomePageProps {
  onNavigate: (route: AppRoute) => void;
}

const MEDICAL_SPECIALTIES = [
  'Cardiology',
  'Neurology',
  'Clinical Pharmacology',
  'General Surgery',
  'Emergency Diagnostics',
  'Pediatrics & Neonatology',
  'Internal Medicine',
  'Radiology & Imaging',
  'Medical Ethics',
  'Pathology',
];

interface RoundStageSpec {
  id: 'release' | 'countdown' | 'leaderboard';
  step: string;
  accent: string;
  title: string;
  summary: string;
}

const LIVE_ROUND_STAGES: RoundStageSpec[] = [
  {
    id: 'release',
    step: '01',
    accent: 'text-teal-700',
    title: 'Host Releases Question Live',
    summary:
      'Every registered participant stays on the exact same question simultaneously. Unreleased questions remain locked server-side.',
  },
  {
    id: 'countdown',
    step: '02',
    accent: 'text-amber-700',
    title: 'Shared Countdown & Speed Bonus',
    summary:
      'A synchronized server deadline keeps every campus on an identical clock, capturing response speed down to the millisecond.',
  },
  {
    id: 'leaderboard',
    step: '03',
    accent: 'text-indigo-700',
    title: 'Dynamic Stage Leaderboard',
    summary:
      'As validated answers arrive, the backend recalculates ranks and accuracy tie-breakers ready for instant auditorium projection.',
  },
];

export function HomePage({ onNavigate }: HomePageProps) {
  const { user, platformStatus, loadingStatus } = useAuth();
  const stats = platformStatus?.publicStats;
  const [publicQuizzes, setPublicQuizzes] = useState<ParticipantQuizSummary[]>([]);

  useEffect(() => {
    let active = true;
    apiRequest<ParticipantQuizFeedResponse>(
      '/api/participant/quizzes/feed?upcomingLimit=3&previousLimit=0'
    )
      .then((res) => {
        if (!active) return;
        const combined = [...(res.liveQuizzes ?? []), ...(res.upcomingQuizzes ?? [])];
        const seen = new Set<string>();
        const unique = combined.filter((q) => {
          if (seen.has(q.id)) return false;
          seen.add(q.id);
          return true;
        });
        setPublicQuizzes(unique.slice(0, 3));
      })
      .catch(() => {
        // Keep silent if feed unavailable during initial boot
      });
    return () => {
      active = false;
    };
  }, []);

  const primaryActionRoute: AppRoute = user ? getRouteForRole(user.role) : '/login';

  const metricCards = [
    {
      label: 'Published Quizzes',
      value: loadingStatus ? '—' : stats?.publishedQuizzes ?? 0,
      accentBorder: 'border-teal-400/35 bg-teal-500/10',
      valueColor: 'text-teal-300',
      labelColor: 'text-teal-100/80',
    },
    {
      label: 'Live Examinations',
      value: loadingStatus ? '—' : stats?.liveQuizzes ?? 0,
      accentBorder: 'border-rose-400/35 bg-rose-500/10',
      valueColor: 'text-rose-300',
      labelColor: 'text-rose-100/80',
    },
    {
      label: 'Completed Quizzes',
      value: loadingStatus ? '—' : stats?.completedQuizzes ?? 0,
      accentBorder: 'border-sky-400/35 bg-sky-500/10',
      valueColor: 'text-sky-300',
      labelColor: 'text-sky-100/80',
    },
    {
      label: 'Registered Students',
      value: loadingStatus ? '—' : stats?.registeredParticipants ?? 0,
      accentBorder: 'border-amber-400/35 bg-amber-500/10',
      valueColor: 'text-amber-300',
      labelColor: 'text-amber-100/80',
    },
  ];

  return (
    <main className="flex-1">
      {/* 1. ELECTRIC MIDNIGHT ARENA HERO */}
      <section className="relative overflow-hidden bg-[#06141f] text-white">
        {/* Multi-hue atmospheric championship lights */}
        <div
          className="pointer-events-none absolute inset-0"
          style={{
            background:
              'radial-gradient(ellipse 65% 55% at 12% 10%, rgba(20, 184, 166, 0.25), transparent 65%), radial-gradient(ellipse 55% 50% at 88% 18%, rgba(37, 99, 235, 0.24), transparent 62%), radial-gradient(ellipse 45% 40% at 50% 95%, rgba(245, 158, 11, 0.14), transparent 65%)',
          }}
          aria-hidden="true"
        />
        <div className="arena-grid-bg pointer-events-none absolute inset-0 opacity-30" aria-hidden="true" />

        <div className="relative mx-auto max-w-7xl px-4 py-8 sm:px-6 sm:py-12 lg:px-8">
          <div className="mb-6">
            <TabletNoticeBanner />
          </div>

          <div className="grid grid-cols-1 items-stretch gap-8 lg:grid-cols-12">
            {/* Left Focal Proposition (5 cols) */}
            <motion.div
              initial={{ opacity: 0, y: 16 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.42, ease: [0.16, 1, 0.3, 1] }}
              className="flex flex-col justify-between space-y-6 lg:col-span-5 lg:py-2"
            >
              <div className="space-y-5">
                <p className="text-xs font-bold tracking-wide text-amber-300">
                  Indian Medical Association · Medical Students Network · 2026
                </p>

                <h1 className="font-display text-3xl font-extrabold tracking-tight text-white sm:text-4xl lg:text-[44px] lg:leading-[1.1]">
                  Where India&apos;s{' '}
                  <span className="bg-gradient-to-r from-teal-300 via-cyan-300 to-amber-300 bg-clip-text text-transparent">
                    Sharpest Medical Minds
                  </span>{' '}
                  Compete Live.
                </h1>

                <p className="text-sm sm:text-base leading-relaxed text-slate-300">
                  National Council, State, and Intercollege medical quizzes engineered around
                  host-controlled buzzer rounds, millisecond clocks, clinical diagnostics, and
                  auditorium-ready live leaderboards.
                </p>

                <div className="flex flex-wrap items-center gap-3 pt-1">
                  <button
                    type="button"
                    onClick={() => onNavigate(primaryActionRoute)}
                    className="group inline-flex min-h-[48px] items-center gap-2 rounded-xl bg-gradient-to-r from-teal-400 via-emerald-400 to-cyan-400 px-6 py-3 text-sm font-extrabold text-slate-950 shadow-lg shadow-teal-500/25 hover:brightness-105 active:scale-[0.99] transition-all whitespace-nowrap"
                  >
                    <span>
                      {user ? `Open ${user.role.replace('_', ' ')} Dashboard` : 'Enter Quiz Arena'}
                    </span>
                    <ArrowRight
                      className="h-4 w-4 transition-transform duration-200 group-hover:translate-x-0.5"
                      aria-hidden="true"
                    />
                  </button>

                  <a
                    href="#buzzer-warmup"
                    className="inline-flex min-h-[48px] items-center gap-2 rounded-xl border border-white/20 bg-white/5 px-5 py-3 text-sm font-semibold text-white backdrop-blur-sm hover:bg-white/10 transition-colors whitespace-nowrap"
                  >
                    <Zap className="h-4 w-4 text-amber-300" aria-hidden="true" />
                    Try 3-Case Warm-Up
                  </a>
                </div>
              </div>

              <div className="border-t border-white/15 pt-5 text-xs text-slate-300 flex flex-wrap items-center gap-x-4 gap-y-2">
                <span>Synchronized Host Rounds</span>
                <span aria-hidden="true" className="text-teal-400">·</span>
                <span>Google &amp; Email Sign-In</span>
                <span aria-hidden="true" className="text-amber-400">·</span>
                <span>Verified Official Merit</span>
              </div>
            </motion.div>

            {/* Right Running Championship Slideshow (7 cols) */}
            <motion.div
              initial={{ opacity: 0, y: 18 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.48, delay: 0.08, ease: [0.16, 1, 0.3, 1] }}
              className="lg:col-span-7"
            >
              <HeroSlideshow />
            </motion.div>
          </div>

          {/* 4 Color-Coded Live Telemetry Counters */}
          <motion.div
            initial={{ opacity: 0, y: 14 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.4, delay: 0.16, ease: [0.16, 1, 0.3, 1] }}
            className="mt-8 grid grid-cols-2 gap-4 sm:grid-cols-4"
          >
            {metricCards.map((item) => (
              <div
                key={item.label}
                className={`rounded-2xl border p-4 sm:p-5 backdrop-blur-sm transition-transform duration-200 hover:-translate-y-0.5 ${item.accentBorder}`}
              >
                <p className={`text-xs font-medium ${item.labelColor}`}>{item.label}</p>
                <p className={`mt-1.5 font-mono text-2xl sm:text-3xl font-extrabold tabular-nums ${item.valueColor}`}>
                  {item.value}
                </p>
              </div>
            ))}
          </motion.div>
        </div>
      </section>

      {/* 2. VIVID MEDICAL DISCIPLINES MARQUEE */}
      <div className="overflow-hidden border-y border-teal-500/20 bg-gradient-to-r from-teal-900 via-sky-900 to-indigo-900 py-3.5 text-white">
        <motion.div
          animate={{ x: ['0%', '-50%'] }}
          transition={{ duration: 26, repeat: Infinity, ease: 'linear' }}
          className="flex w-max items-center gap-8 whitespace-nowrap text-xs font-semibold tracking-wide"
        >
          {[...MEDICAL_SPECIALTIES, ...MEDICAL_SPECIALTIES].map((item, idx) => (
            <span key={`${item}-${idx}`} className="inline-flex items-center gap-8">
              <span>{item}</span>
              <span className="text-amber-300" aria-hidden="true">
                /
              </span>
            </span>
          ))}
        </motion.div>
      </div>

      {/* 3. INTERACTIVE CLINICAL BUZZER WARM-UP (THE PLAYABLE SPARK) */}
      <section id="buzzer-warmup" className="mx-auto max-w-7xl px-4 py-12 sm:px-6 sm:py-16 lg:px-8">
        <InteractiveQuizSpark
          onEnterArena={() => onNavigate(primaryActionRoute)}
          actionLabel={user ? 'Open My Dashboard' : 'Sign In & Register Now'}
        />
      </section>

      {/* 4. GENUINE LIVE & UPCOMING FIRESTORE QUIZZES SPOTLIGHT (ONLY REAL RECORDS) */}
      {publicQuizzes.length > 0 && (
        <section className="mx-auto max-w-7xl px-4 pb-12 sm:px-6 lg:px-8 space-y-5">
          <div className="flex flex-wrap items-end justify-between gap-4 border-b border-slate-200 pb-4">
            <div className="space-y-1">
              <p className="text-xs font-bold tracking-wide text-teal-700">
                Live From Cloud Firestore
              </p>
              <h2 className="font-display text-2xl font-extrabold tracking-tight text-slate-900 sm:text-3xl">
                Featured Championships Open Now
              </h2>
            </div>
            <button
              type="button"
              onClick={() => onNavigate(primaryActionRoute)}
              className="inline-flex min-h-[42px] items-center gap-1.5 rounded-xl bg-slate-900 px-4 text-xs font-bold text-white hover:bg-slate-800 transition-colors"
            >
              <span>{user ? 'View All in Portal' : 'Sign In to Register'}</span>
              <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
          </div>

          <div className="grid grid-cols-1 gap-5 md:grid-cols-2 lg:grid-cols-3">
            {publicQuizzes.map((quiz, idx) => (
              <motion.article
                key={quiz.id}
                initial={{ opacity: 0, y: 12 }}
                whileInView={{ opacity: 1, y: 0 }}
                viewport={{ once: true }}
                transition={{ duration: 0.28, delay: idx * 0.05 }}
                className="group flex flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-xs hover:-translate-y-1 hover:border-teal-500 hover:shadow-lg transition-all duration-200"
              >
                <FlyerImage flyer={quiz.flyer} title={quiz.title} category={quiz.category} />
                <div className="flex flex-1 flex-col justify-between p-5 space-y-4">
                  <div className="space-y-2">
                    <div className="text-xs text-slate-500">
                      <span
                        className={`font-bold ${
                          quiz.status === 'LIVE'
                            ? 'text-rose-600'
                            : quiz.registrationOpen
                              ? 'text-teal-700'
                              : 'text-slate-600'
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
                    </div>
                    <h3 className="font-display text-base font-bold text-slate-900 group-hover:text-teal-800 transition-colors">
                      {quiz.title}
                    </h3>
                    {quiz.shortDescription && (
                      <p className="text-sm text-slate-600 line-clamp-2">{quiz.shortDescription}</p>
                    )}
                  </div>

                  <div className="flex items-center justify-between border-t border-slate-100 pt-3 text-xs text-slate-600">
                    <span className="inline-flex items-center gap-1.5 font-mono tabular-nums">
                      <Calendar className="h-3.5 w-3.5 text-teal-700" aria-hidden="true" />
                      {quiz.quizStartsAt
                        ? new Date(quiz.quizStartsAt).toLocaleDateString()
                        : 'Schedule TBA'}
                    </span>
                    <button
                      type="button"
                      onClick={() => onNavigate(primaryActionRoute)}
                      className="font-bold text-teal-700 hover:text-teal-900 transition-colors"
                    >
                      {user ? 'Open Quiz →' : 'Register →'}
                    </button>
                  </div>
                </div>
              </motion.article>
            ))}
          </div>
        </section>
      )}

      {/* 5. INTERACTIVE "INSIDE A LIVE QUIZ ROUND" ARENA PREVIEW */}
      <section
        id="live-format"
        className="border-t border-slate-200 bg-gradient-to-b from-white via-[#f4f7fb] to-[#eef4fb]"
      >
        <div className="mx-auto max-w-7xl px-4 py-12 sm:px-6 sm:py-16 lg:px-8">
          <div className="max-w-2xl space-y-2">
            <p className="text-xs font-bold tracking-wide text-indigo-700">
              Synchronized Round Engine
            </p>
            <h2 className="font-display text-2xl font-extrabold tracking-tight text-slate-900 sm:text-3xl">
              Not a Solo Test Form. A True Live Arena.
            </h2>
            <p className="text-sm leading-relaxed text-slate-600">
              Explore the three synchronized live-quiz phases orchestrated by your Quiz Master in
              real time across all participating medical colleges.
            </p>
          </div>

          <div className="mt-8 grid grid-cols-1 gap-5 md:grid-cols-3">
            {LIVE_ROUND_STAGES.map((stage) => (
              <div
                key={stage.id}
                className="rounded-2xl border border-slate-200 bg-white p-6 shadow-xs"
              >
                <div className="space-y-2">
                  <p className={`font-mono text-xs font-bold tabular-nums ${stage.accent}`}>
                    Stage {stage.step}
                  </p>
                  <h3 className="font-display text-base font-bold text-slate-900">
                    {stage.title}
                  </h3>
                  <p className="text-xs leading-relaxed text-slate-600">{stage.summary}</p>
                </div>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* 6. INSTITUTIONAL RIGOR & INTEGRITY BENTO */}
      <section className="border-t border-slate-200 bg-white">
        <div className="mx-auto max-w-7xl px-4 py-12 sm:px-6 sm:py-16 lg:px-8">
          <div className="grid grid-cols-1 items-stretch gap-8 lg:grid-cols-12">
            <div className="lg:col-span-5 overflow-hidden rounded-3xl border border-slate-200 bg-slate-900 shadow-sm">
              <img
                src={teamImg}
                alt="Medical students collaborating over clinical quiz cases"
                referrerPolicy="no-referrer"
                className="h-full min-h-[290px] w-full object-cover transition-transform duration-500 hover:scale-[1.03]"
              />
            </div>

            <div className="lg:col-span-7 flex flex-col justify-between space-y-6">
              <div className="space-y-2">
                <p className="text-xs font-bold tracking-wide text-teal-700">
                  Built for Competitive Fairness
                </p>
                <h2 className="font-display text-2xl font-extrabold tracking-tight text-slate-900 sm:text-3xl">
                  Institutional Rigor From Registration to Official Merit Lists
                </h2>
              </div>

              <div className="grid grid-cols-1 gap-5 sm:grid-cols-2 border-t border-slate-200 pt-6">
                <div className="rounded-2xl border border-indigo-100 bg-indigo-50/45 p-5 space-y-2">
                  <div className="flex items-center gap-2 text-indigo-800">
                    <ShieldCheck className="h-4 w-4 shrink-0" aria-hidden="true" />
                    <h3 className="font-display text-base font-bold text-slate-900">
                      01. Fair Integrity Signals
                    </h3>
                  </div>
                  <p className="text-xs sm:text-sm leading-relaxed text-slate-600">
                    Monitors fullscreen transitions, focus loss, visibility switches, and clipboard
                    attempts with dynamic participant watermarks—reviewed fairly by administrators
                    without automatic penalties.
                  </p>
                </div>

                <div className="rounded-2xl border border-amber-100 bg-amber-50/45 p-5 space-y-2">
                  <div className="flex items-center gap-2 text-amber-800">
                    <Trophy className="h-4 w-4 shrink-0" aria-hidden="true" />
                    <h3 className="font-display text-base font-bold text-slate-900">
                      02. Server-Isolated Answer Keys
                    </h3>
                  </div>
                  <p className="text-xs sm:text-sm leading-relaxed text-slate-600">
                    Answer keys never reach participant browsers during active play. Negative
                    marking, speed bonuses, and tie-breakers are computed server-side with admin
                    approval before results publish.
                  </p>
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-4 rounded-2xl bg-gradient-to-r from-[#071928] to-[#0d2d3d] px-6 py-5 text-white">
                <p className="text-xs sm:text-sm font-medium text-slate-200">
                  Ready to claim your official IMA MSN Participant ID and join the 2026 season?
                </p>
                <button
                  type="button"
                  onClick={() => onNavigate(primaryActionRoute)}
                  className="inline-flex min-h-[44px] items-center gap-2 rounded-xl bg-gradient-to-r from-amber-400 to-orange-400 px-5 text-xs font-extrabold text-slate-950 hover:brightness-105 transition-all whitespace-nowrap"
                >
                  {user ? 'Go to My Dashboard' : 'Join with Google or Email'}
                  <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
                </button>
              </div>
            </div>
          </div>
        </div>
      </section>
    </main>
  );
}
