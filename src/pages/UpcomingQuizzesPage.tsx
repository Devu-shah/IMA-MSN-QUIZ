import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { motion } from 'motion/react';
import { ArrowLeft, ArrowRight, Calendar, Clock, Search, Users, X } from 'lucide-react';
import type { ParticipantQuizSummary } from '../../shared/quizFeeds';
import type { QuizEvent } from '../../shared/types';
import { useAuth } from '../context/AuthContext';
import { getRouteForRole, type AppRoute } from '../hooks/useRouter';
import { ApiError } from '../lib/api';
import { getParticipantQuizFeed } from '../services/quizCatalogService';
import { SectionPulseLoader } from '../components/common/AppLoader';
import { FlyerImage } from '../components/common/FlyerImage';

type CompetitionScope = QuizEvent['competitionScope'];

interface UpcomingQuizzesPageProps {
  onNavigate: (route: AppRoute) => void;
}

function formatDateTime(value: string | number | null | undefined): string {
  if (!value) return 'Schedule TBA';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return 'Schedule TBA';
  return date.toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
}

function getRelativeDayTag(quiz: ParticipantQuizSummary): string {
  if (quiz.status === 'LIVE' || quiz.status === 'PAUSED') return 'Live now';
  if (!quiz.quizStartsAt) return 'Date TBA';
  const target = new Date(quiz.quizStartsAt);
  if (Number.isNaN(target.getTime())) return 'Date TBA';
  const now = new Date();
  const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const startOfTarget = new Date(target.getFullYear(), target.getMonth(), target.getDate()).getTime();
  const dayDiff = Math.round((startOfTarget - startOfToday) / 86400000);
  if (dayDiff <= 0) return 'Today';
  if (dayDiff === 1) return 'Tomorrow';
  if (dayDiff <= 30) return `In ${dayDiff} days`;
  return target.toLocaleDateString(undefined, { dateStyle: 'medium' });
}

function parseStartTime(quiz: ParticipantQuizSummary): number {
  if (!quiz.quizStartsAt) return Number.MAX_SAFE_INTEGER;
  const ms = Date.parse(quiz.quizStartsAt);
  return Number.isFinite(ms) ? ms : Number.MAX_SAFE_INTEGER;
}

export function UpcomingQuizzesPage({ onNavigate }: UpcomingQuizzesPageProps) {
  const { user } = useAuth();
  const [quizzes, setQuizzes] = useState<ParticipantQuizSummary[]>([]);
  const [liveCount, setLiveCount] = useState(0);
  const [loading, setLoading] = useState(true);
  const [searchQuery, setSearchQuery] = useState('');
  const [scopeFilter, setScopeFilter] = useState<'ALL' | CompetitionScope>('ALL');
  const [error, setError] = useState<string | null>(null);
  const [selectedDetail, setSelectedDetail] = useState<ParticipantQuizSummary | null>(null);

  const primaryActionRoute: AppRoute = user ? getRouteForRole(user.role) : '/login';

  const loadUpcoming = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const feed = await getParticipantQuizFeed({
        upcomingLimit: 100,
        previousLimit: 1,
        seeAllUpcoming: true,
        userId: user?.uid ?? user?.id ?? null,
      });
      const combined = [...(feed.liveQuizzes ?? []), ...(feed.upcomingQuizzes ?? [])];
      const seen = new Set<string>();
      const uniqueSorted = combined
        .filter((q) => {
          if (seen.has(q.id)) return false;
          seen.add(q.id);
          return true;
        })
        .sort((a, b) => {
          const aLive = a.status === 'LIVE' || a.status === 'PAUSED' ? 0 : 1;
          const bLive = b.status === 'LIVE' || b.status === 'PAUSED' ? 0 : 1;
          if (aLive !== bLive) return aLive - bLive;
          return parseStartTime(a) - parseStartTime(b);
        });
      setQuizzes(uniqueSorted);
      setLiveCount((feed.liveQuizzes ?? []).filter((q) => q.status === 'LIVE' || q.status === 'PAUSED').length);
    } catch (err) {
      setError(
        err instanceof ApiError || err instanceof Error
          ? err.message
          : 'Unable to load upcoming quizzes right now.'
      );
    } finally {
      setLoading(false);
    }
  }, [user?.uid, user?.id]);

  useEffect(() => {
    void loadUpcoming();
  }, [loadUpcoming]);

  useEffect(() => {
    if (!selectedDetail) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setSelectedDetail(null);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [selectedDetail]);

  const filtered = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return quizzes.filter((quiz) => {
      if (scopeFilter !== 'ALL' && quiz.competitionScope !== scopeFilter) return false;
      if (!q) return true;
      return (
        quiz.title.toLowerCase().includes(q) ||
        quiz.category.toLowerCase().includes(q) ||
        quiz.organizingCommittee.toLowerCase().includes(q)
      );
    });
  }, [quizzes, searchQuery, scopeFilter]);

  return (
    <main className="mx-auto w-full max-w-7xl flex-1 px-4 py-6 sm:px-6 sm:py-10 lg:px-8 space-y-8 text-[#111B20] dark:text-[#E8E8DE]">
      {/* Page Header */}
      <section className="relative overflow-hidden rounded-sm border border-[#111B20]/15 bg-[#EAECE4] p-6 sm:p-8 dark:border-[#75838A]/35 dark:bg-[#0C1317]">
        <div className="arena-grid-bg pointer-events-none absolute inset-0 opacity-35" aria-hidden="true" />
        <div className="relative flex flex-col gap-5 sm:flex-row sm:items-end sm:justify-between">
          <div className="space-y-3">
            <button
              type="button"
              onClick={() => onNavigate(user ? '/participant' : '/')}
              className="inline-flex min-h-[36px] items-center gap-1.5 rounded-sm border border-[#111B20]/20 bg-white px-3 text-xs font-semibold text-[#111B20] hover:border-[#0F766E] hover:text-[#0F766E] transition-colors dark:border-[#75838A]/45 dark:bg-[#172329] dark:text-[#E8E8DE] dark:hover:border-[#66D6CB] dark:hover:text-[#66D6CB]"
            >
              <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
              <span>{user ? 'Back to My Quizzes' : 'Back to Arena'}</span>
            </button>
            <div>
              <p className="type-eyebrow text-[#0F766E] dark:text-[#66D6CB]">
                Schedule &amp; registration
              </p>
              <h1 className="mt-1 type-page-title text-[#111B20] dark:text-[#E8E8DE]">
                Upcoming quizzes
              </h1>
              <p className="mt-1.5 type-secondary type-prose text-[#3E4D54] dark:text-[#E8E8DE]/80">
                Ordered from soonest to latest across all official IMA MSN tiers.
              </p>
            </div>
          </div>

          <div className="flex items-center gap-6 border-t border-[#111B20]/15 pt-4 sm:border-t-0 sm:border-l sm:pl-6 sm:pt-0 dark:border-[#75838A]/25 shrink-0">
            <div>
              <p className="type-meta text-[#5A6870] dark:text-[#93A0A6]">Live now</p>
              <p className="mt-1 type-stat text-2xl text-rose-700 dark:text-rose-400">
                {loading ? '—' : liveCount}
              </p>
            </div>
            <div>
              <p className="type-meta text-[#5A6870] dark:text-[#93A0A6]">Scheduled</p>
              <p className="mt-1 type-stat text-2xl text-[#0F766E] dark:text-[#66D6CB]">
                {loading ? '—' : quizzes.length}
              </p>
            </div>
          </div>
        </div>
      </section>

      {error && (
        <div
          role="alert"
          className="flex items-center justify-between rounded-sm border border-rose-500/40 bg-rose-50 px-4 py-3 text-xs font-medium text-rose-800 dark:border-rose-400/50 dark:bg-rose-950/50 dark:text-rose-200"
        >
          <span>{error}</span>
          <button type="button" onClick={() => setError(null)} className="ml-4 underline">
            Dismiss
          </button>
        </div>
      )}

      {/* Search & Scope Filter Bar */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="relative flex-1 max-w-md">
          <Search
            className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[#5A6870] dark:text-[#93A0A6]"
            aria-hidden="true"
          />
          <input
            type="search"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search by title, category, or committee..."
            aria-label="Search upcoming quizzes"
            className="w-full min-h-[42px] rounded-sm border border-[#111B20]/20 bg-white pl-9 pr-3.5 text-sm text-[#111B20] placeholder-[#5A6870] focus:border-[#0F766E] focus:outline-none dark:border-[#75838A]/45 dark:bg-[#172329] dark:text-[#E8E8DE] dark:placeholder-[#93A0A6] dark:focus:border-[#66D6CB]"
          />
        </div>

        <div className="flex flex-wrap items-center gap-1 rounded-sm border border-[#111B20]/15 bg-[#EAECE4] p-1 dark:border-[#75838A]/30 dark:bg-[#0C1317]">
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
              className={`min-h-[36px] rounded-sm px-3 text-xs font-semibold transition-colors whitespace-nowrap ${
                scopeFilter === tab.value
                  ? 'bg-white text-[#111B20] shadow-sm dark:bg-[#172329] dark:text-[#66D6CB]'
                  : 'text-[#5A6870] hover:text-[#111B20] dark:text-[#93A0A6] dark:hover:text-[#E8E8DE]'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>
      </div>

      {/* Upcoming Grid */}
      {loading ? (
        <SectionPulseLoader label="Loading upcoming quiz schedule..." cards={6} />
      ) : filtered.length === 0 ? (
        <div className="rounded-sm border border-dashed border-[#111B20]/25 bg-white px-6 py-14 text-center dark:border-[#75838A]/35 dark:bg-[#172329]">
          <Calendar className="mx-auto h-8 w-8 text-[#5A6870] dark:text-[#93A0A6]" aria-hidden="true" />
          <h2 className="mt-3 type-card-title text-[#111B20] dark:text-[#E8E8DE]">
            {quizzes.length === 0 ? 'No upcoming quizzes scheduled yet' : 'No matching upcoming quizzes'}
          </h2>
          <p className="mt-1.5 type-secondary text-[#3E4D54] dark:text-[#E8E8DE]/75">
            {quizzes.length === 0
              ? 'New official examinations will appear here as soon as they are published.'
              : 'Try clearing your search or switching the competition scope filter.'}
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-5 md:grid-cols-2 lg:grid-cols-3">
          {filtered.map((quiz, idx) => {
            const seatPct = Math.min(
              100,
              Math.max(4, Math.round((quiz.registrationCount / Math.max(1, quiz.participantCapacity)) * 100))
            );
            const isLive = quiz.status === 'LIVE' || quiz.status === 'PAUSED';
            const dayTag = getRelativeDayTag(quiz);

            return (
              <motion.article
                key={quiz.id}
                initial={{ opacity: 0, y: 12 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ duration: 0.24, delay: Math.min(idx * 0.03, 0.2), ease: [0.16, 1, 0.3, 1] }}
                onClick={() => setSelectedDetail(quiz)}
                className="group flex cursor-pointer flex-col overflow-hidden rounded-sm border border-[#111B20]/15 bg-white hover:border-[#0F766E] transition-colors dark:border-[#75838A]/35 dark:bg-[#172329] dark:hover:border-[#66D6CB]"
              >
                <FlyerImage flyer={quiz.flyer} title={quiz.title} category={quiz.category} />
                <div className="flex flex-1 flex-col justify-between p-5 space-y-4">
                  <div className="space-y-2.5">
                    <p className="font-mono text-xs text-[#5A6870] dark:text-[#93A0A6]">
                      <span
                        className={`font-semibold ${
                          isLive
                            ? 'text-rose-700 dark:text-rose-400'
                            : 'text-[#0F766E] dark:text-[#66D6CB]'
                        }`}
                      >
                        {dayTag}
                      </span>
                      <span aria-hidden="true"> · </span>
                      <span>{quiz.category}</span>
                      <span aria-hidden="true"> · </span>
                      <span>{quiz.competitionScope.replace('_', ' ')}</span>
                    </p>
                    <h2 className="type-card-title text-[#111B20] group-hover:text-[#0F766E] transition-colors dark:text-[#E8E8DE] dark:group-hover:text-[#66D6CB]">
                      {quiz.title}
                    </h2>
                    {quiz.shortDescription && (
                      <p className="type-secondary text-[#3E4D54] dark:text-[#E8E8DE]/80 line-clamp-2">
                        {quiz.shortDescription}
                      </p>
                    )}

                    <dl className="space-y-1.5 border-t border-[#111B20]/12 pt-3 text-xs text-[#3E4D54] dark:border-[#75838A]/20 dark:text-[#E8E8DE]/80">
                      <div className="flex items-start justify-between gap-2">
                        <dt className="text-[#5A6870] dark:text-[#93A0A6] shrink-0">Starts</dt>
                        <dd className="text-right font-mono text-[#111B20] dark:text-[#E8E8DE] tabular-nums">
                          {formatDateTime(quiz.quizStartsAt)}
                        </dd>
                      </div>
                      <div className="flex items-start justify-between gap-2">
                        <dt className="text-[#5A6870] dark:text-[#93A0A6] shrink-0">Duration</dt>
                        <dd className="text-right font-mono tabular-nums">{quiz.durationMinutes} min</dd>
                      </div>
                      <div className="flex items-start justify-between gap-2">
                        <dt className="text-[#5A6870] dark:text-[#93A0A6] shrink-0">Seats</dt>
                        <dd className="text-right font-mono tabular-nums">
                          {quiz.registrationCount} / {quiz.participantCapacity}
                        </dd>
                      </div>
                    </dl>

                    <div className="h-1.5 w-full overflow-hidden rounded-sm bg-[#111B20]/10 dark:bg-white/10">
                      <div
                        className={`h-full transition-all duration-300 ${
                          seatPct >= 90 ? 'bg-rose-600' : 'bg-[#0F766E] dark:bg-[#B9D96B]'
                        }`}
                        style={{ width: `${seatPct}%` }}
                      />
                    </div>
                  </div>

                  <div
                    className="flex flex-col gap-2 border-t border-[#111B20]/12 pt-3 dark:border-[#75838A]/20"
                    onClick={(e) => e.stopPropagation()}
                  >
                    <button
                      type="button"
                      onClick={() => onNavigate(primaryActionRoute)}
                      className="inline-flex w-full min-h-[42px] items-center justify-center gap-2 rounded-sm bg-[#B9D96B] px-4 text-sm font-bold text-[#111B20] hover:brightness-105 transition-all"
                    >
                      <span>{quiz.isRegistered ? 'Open in Portal' : user ? 'Register in Portal' : 'Sign In & Register'}</span>
                      <ArrowRight className="h-4 w-4" aria-hidden="true" />
                    </button>
                    <button
                      type="button"
                      onClick={() => setSelectedDetail(quiz)}
                      className="w-full min-h-[40px] rounded-sm border border-[#111B20]/20 bg-[#F4F5EF] px-4 text-sm font-semibold text-[#111B20] hover:border-[#0F766E] transition-colors dark:border-[#75838A]/45 dark:bg-[#111B20] dark:text-[#E8E8DE] dark:hover:border-[#66D6CB]"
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

      {/* Event Details Modal */}
      {selectedDetail && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-[#111B20]/60 dark:bg-[#090F12]/80 backdrop-blur-[2px] p-4 overflow-y-auto"
          role="dialog"
          aria-modal="true"
          aria-label="Upcoming quiz details"
          onClick={() => setSelectedDetail(null)}
        >
          <motion.div
            initial={{ opacity: 0, scale: 0.97, y: 8 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            transition={{ duration: 0.2, ease: [0.16, 1, 0.3, 1] }}
            onClick={(e) => e.stopPropagation()}
            className="my-6 w-full max-w-2xl overflow-hidden rounded-sm border border-[#111B20]/20 bg-white text-[#111B20] shadow-2xl dark:border-[#75838A]/45 dark:bg-[#172329] dark:text-[#E8E8DE]"
          >
            <FlyerImage
              flyer={selectedDetail.flyer}
              title={selectedDetail.title}
              category={selectedDetail.category}
            />
            <div className="p-6 space-y-4">
              <div className="flex items-start justify-between gap-3">
                <div>
                  <p className="type-eyebrow text-[#0F766E] dark:text-[#66D6CB]">
                    {getRelativeDayTag(selectedDetail)} · {selectedDetail.organizingCommittee} ·{' '}
                    {selectedDetail.category}
                  </p>
                  <h2 className="mt-1 type-page-title text-[#111B20] dark:text-[#E8E8DE]">
                    {selectedDetail.title}
                  </h2>
                </div>
                <button
                  type="button"
                  onClick={() => setSelectedDetail(null)}
                  aria-label="Close quiz details"
                  className="p-2 rounded-sm text-[#5A6870] hover:bg-[#EAECE4] dark:text-[#93A0A6] dark:hover:bg-[#111B20]"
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
                <p className="flex items-center gap-1.5">
                  <Calendar className="h-3.5 w-3.5 text-[#0F766E] dark:text-[#66D6CB]" aria-hidden="true" />
                  <span>
                    <strong className="font-semibold text-[#5A6870] dark:text-[#93A0A6]">Starts:</strong>{' '}
                    {formatDateTime(selectedDetail.quizStartsAt)}
                  </span>
                </p>
                <p className="flex items-center gap-1.5">
                  <Clock className="h-3.5 w-3.5 text-[#0F766E] dark:text-[#66D6CB]" aria-hidden="true" />
                  <span>
                    <strong className="font-semibold text-[#5A6870] dark:text-[#93A0A6]">Deadline:</strong>{' '}
                    {formatDateTime(selectedDetail.registrationClosesAt)}
                  </span>
                </p>
                <p className="flex items-center gap-1.5">
                  <Users className="h-3.5 w-3.5 text-[#0F766E] dark:text-[#66D6CB]" aria-hidden="true" />
                  <span>
                    <strong className="font-semibold text-[#5A6870] dark:text-[#93A0A6]">Seats:</strong>{' '}
                    <span className="font-mono tabular-nums">
                      {selectedDetail.registrationCount} / {selectedDetail.participantCapacity}
                    </span>
                  </span>
                </p>
                <p>
                  <strong className="font-semibold text-[#5A6870] dark:text-[#93A0A6]">Duration:</strong>{' '}
                  <span className="font-mono tabular-nums">{selectedDetail.durationMinutes} min</span> ·{' '}
                  {selectedDetail.config.mode === 'SYNCHRONIZED' ? 'Host-controlled live' : 'Self-paced'}
                </p>
              </div>
              <div className="flex flex-wrap justify-end gap-3 border-t border-[#111B20]/12 pt-4 dark:border-[#75838A]/25">
                <button
                  type="button"
                  onClick={() => setSelectedDetail(null)}
                  className="min-h-[42px] rounded-sm border border-[#111B20]/20 px-4 text-sm font-semibold text-[#111B20] dark:border-[#75838A]/45 dark:text-[#E8E8DE]"
                >
                  Close
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setSelectedDetail(null);
                    onNavigate(primaryActionRoute);
                  }}
                  className="inline-flex min-h-[42px] items-center gap-2 rounded-sm bg-[#B9D96B] px-5 text-sm font-bold text-[#111B20] hover:brightness-105"
                >
                  <span>
                    {selectedDetail.isRegistered
                      ? 'Open in Portal'
                      : user
                        ? 'Register in Portal'
                        : 'Sign In & Register'}
                  </span>
                  <ArrowRight className="h-4 w-4" aria-hidden="true" />
                </button>
              </div>
            </div>
          </motion.div>
        </div>
      )}
    </main>
  );
}
