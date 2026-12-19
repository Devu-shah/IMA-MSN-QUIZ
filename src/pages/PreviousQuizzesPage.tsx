import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { motion } from 'motion/react';
import { ArrowLeft, Award, Search, X } from 'lucide-react';
import type { ParticipantQuizSummary } from '../../shared/quizFeeds';
import { useAuth } from '../context/AuthContext';
import type { AppRoute } from '../hooks/useRouter';
import { ApiError } from '../lib/api';
import {
  getParticipantQuizFeed,
  getParticipantQuizResults,
} from '../services/quizCatalogService';
import { SectionPulseLoader } from '../components/common/AppLoader';
import { FlyerImage } from '../components/common/FlyerImage';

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

interface PreviousQuizzesPageProps {
  onNavigate: (route: AppRoute) => void;
}

function formatDateOnly(value: string | number | null | undefined): string {
  if (!value) return 'Date TBA';
  const date = typeof value === 'number' ? new Date(value) : new Date(value);
  if (Number.isNaN(date.getTime())) return 'Date TBA';
  return date.toLocaleDateString(undefined, { dateStyle: 'medium' });
}

function formatDateTime(value: string | number | null | undefined): string {
  if (!value) return 'Schedule TBA';
  const date = typeof value === 'number' ? new Date(value) : new Date(value);
  if (Number.isNaN(date.getTime())) return 'Schedule TBA';
  return date.toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
}

export function PreviousQuizzesPage({ onNavigate }: PreviousQuizzesPageProps) {
  const { user } = useAuth();
  const [quizzes, setQuizzes] = useState<ParticipantQuizSummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<'ALL' | 'PUBLISHED' | 'PENDING'>('ALL');
  const [error, setError] = useState<string | null>(null);
  const [selectedDetail, setSelectedDetail] = useState<ParticipantQuizSummary | null>(null);
  const [viewingResult, setViewingResult] = useState<PublishedResultPayload | null>(null);

  const loadArchive = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const feed = await getParticipantQuizFeed({
        upcomingLimit: 1,
        previousLimit: 100,
        seeAllPrevious: true,
        userId: user?.uid ?? user?.id ?? null,
      });
      setQuizzes(feed.previousQuizzes ?? []);
    } catch (err) {
      setError(
        err instanceof ApiError || err instanceof Error
          ? err.message
          : 'Unable to load previous quizzes right now.'
      );
    } finally {
      setLoading(false);
    }
  }, [user?.uid, user?.id]);

  useEffect(() => {
    void loadArchive();
  }, [loadArchive]);

  useEffect(() => {
    if (!selectedDetail && !viewingResult) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (viewingResult) setViewingResult(null);
        else if (selectedDetail) setSelectedDetail(null);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [selectedDetail, viewingResult]);

  const filtered = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return quizzes.filter((quiz) => {
      if (statusFilter === 'PUBLISHED' && !quiz.resultsPublished) return false;
      if (statusFilter === 'PENDING' && quiz.resultsPublished) return false;
      if (!q) return true;
      return (
        quiz.title.toLowerCase().includes(q) ||
        quiz.category.toLowerCase().includes(q) ||
        quiz.organizingCommittee.toLowerCase().includes(q)
      );
    });
  }, [quizzes, searchQuery, statusFilter]);

  const handleOpenResults = async (quiz: ParticipantQuizSummary) => {
    if (!user) {
      onNavigate('/login');
      return;
    }
    setError(null);
    try {
      const res = await getParticipantQuizResults(quiz.id, user.uid ?? user.id);
      setViewingResult(res);
    } catch (err) {
      setError(
        err instanceof ApiError || err instanceof Error
          ? err.message
          : 'Results are not available yet.'
      );
    }
  };

  const publishedCount = quizzes.filter((q) => q.resultsPublished).length;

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
                Archive &amp; official results
              </p>
              <h1 className="mt-1 type-page-title text-[#111B20] dark:text-[#E8E8DE]">
                Previous quizzes
              </h1>
              <p className="mt-1.5 type-secondary type-prose text-[#3E4D54] dark:text-[#E8E8DE]/80">
                Browse completed IMA MSN examinations, inspect official leaderboards, and review
                authorized answer keys once approved by Administration.
              </p>
            </div>
          </div>

          <div className="flex items-center gap-6 border-t border-[#111B20]/15 pt-4 sm:border-t-0 sm:border-l sm:pl-6 sm:pt-0 dark:border-[#75838A]/25 shrink-0">
            <div>
              <p className="type-meta text-[#5A6870] dark:text-[#93A0A6]">Completed</p>
              <p className="mt-1 type-stat text-2xl text-[#111B20] dark:text-[#E8E8DE]">
                {loading ? '—' : quizzes.length}
              </p>
            </div>
            <div>
              <p className="type-meta text-[#5A6870] dark:text-[#93A0A6]">Results live</p>
              <p className="mt-1 type-stat text-2xl text-[#3F6212] dark:text-[#B9D96B]">
                {loading ? '—' : publishedCount}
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

      {/* Search & Status Filter Bar */}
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
            aria-label="Search previous quizzes"
            className="w-full min-h-[42px] rounded-sm border border-[#111B20]/20 bg-white pl-9 pr-3.5 text-sm text-[#111B20] placeholder-[#5A6870] focus:border-[#0F766E] focus:outline-none dark:border-[#75838A]/45 dark:bg-[#172329] dark:text-[#E8E8DE] dark:placeholder-[#93A0A6] dark:focus:border-[#66D6CB]"
          />
        </div>

        <div className="flex flex-wrap items-center gap-1 rounded-sm border border-[#111B20]/15 bg-[#EAECE4] p-1 dark:border-[#75838A]/30 dark:bg-[#0C1317]">
          {(
            [
              { value: 'ALL', label: 'All Archived' },
              { value: 'PUBLISHED', label: 'Results Published' },
              { value: 'PENDING', label: 'Pending Approval' },
            ] as const
          ).map((tab) => (
            <button
              key={tab.value}
              type="button"
              onClick={() => setStatusFilter(tab.value)}
              className={`min-h-[36px] rounded-sm px-3 text-xs font-semibold transition-colors whitespace-nowrap ${
                statusFilter === tab.value
                  ? 'bg-white text-[#111B20] shadow-sm dark:bg-[#172329] dark:text-[#66D6CB]'
                  : 'text-[#5A6870] hover:text-[#111B20] dark:text-[#93A0A6] dark:hover:text-[#E8E8DE]'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>
      </div>

      {/* Archive Grid */}
      {loading ? (
        <SectionPulseLoader label="Loading completed quiz archives..." cards={6} />
      ) : filtered.length === 0 ? (
        <div className="rounded-sm border border-dashed border-[#111B20]/25 bg-white px-6 py-14 text-center dark:border-[#75838A]/35 dark:bg-[#172329]">
          <Award className="mx-auto h-8 w-8 text-[#5A6870] dark:text-[#93A0A6]" aria-hidden="true" />
          <h2 className="mt-3 type-card-title text-[#111B20] dark:text-[#E8E8DE]">
            {quizzes.length === 0 ? 'No previous quizzes yet' : 'No matching archived quizzes'}
          </h2>
          <p className="mt-1.5 type-secondary text-[#3E4D54] dark:text-[#E8E8DE]/75">
            {quizzes.length === 0
              ? 'Completed quizzes and approved results will appear here once examinations conclude.'
              : 'Try clearing your search or switching the result status filter.'}
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-5 md:grid-cols-2 lg:grid-cols-3">
          {filtered.map((quiz, idx) => (
            <motion.article
              key={quiz.id}
              initial={{ opacity: 0, y: 12 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.24, delay: Math.min(idx * 0.03, 0.2), ease: [0.16, 1, 0.3, 1] }}
              onClick={() => setSelectedDetail(quiz)}
              className="group flex cursor-pointer flex-col overflow-hidden rounded-sm border border-[#111B20]/15 bg-white hover:border-[#0F766E] transition-colors dark:border-[#75838A]/35 dark:bg-[#172329] dark:hover:border-[#66D6CB]"
            >
              <FlyerImage
                flyer={quiz.flyer}
                title={quiz.title}
                category={quiz.category}
              />
              <div className="flex flex-1 flex-col justify-between p-5 space-y-4">
                <div className="space-y-2.5">
                  <p className="font-mono text-xs text-[#5A6870] dark:text-[#93A0A6]">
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
                      <dt className="text-[#5A6870] dark:text-[#93A0A6] shrink-0">Examination date</dt>
                      <dd className="text-right font-mono text-[#111B20] dark:text-[#E8E8DE] tabular-nums">
                        {formatDateOnly(quiz.quizStartsAt || quiz.endedAt)}
                      </dd>
                    </div>
                    <div className="flex items-start justify-between gap-2">
                      <dt className="text-[#5A6870] dark:text-[#93A0A6] shrink-0">Committee</dt>
                      <dd className="text-right line-clamp-1">{quiz.organizingCommittee}</dd>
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
                      className="inline-flex w-full min-h-[42px] items-center justify-center gap-2 rounded-sm bg-[#B9D96B] px-4 text-sm font-bold text-[#111B20] hover:brightness-105 transition-all"
                    >
                      <Award className="h-4 w-4" aria-hidden="true" />
                      View official results
                    </button>
                  )}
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
          ))}
        </div>
      )}

      {/* Event Details Modal */}
      {selectedDetail && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-[#111B20]/60 dark:bg-[#090F12]/80 backdrop-blur-[2px] p-4 overflow-y-auto"
          role="dialog"
          aria-modal="true"
          aria-label="Archived quiz details"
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
                    {selectedDetail.organizingCommittee} · {selectedDetail.category}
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
                <p>
                  <strong className="font-semibold text-[#5A6870] dark:text-[#93A0A6]">Held on:</strong>{' '}
                  {formatDateTime(selectedDetail.quizStartsAt || selectedDetail.endedAt)}
                </p>
                <p>
                  <strong className="font-semibold text-[#5A6870] dark:text-[#93A0A6]">Duration:</strong>{' '}
                  <span className="font-mono tabular-nums">{selectedDetail.durationMinutes} min</span>
                </p>
                <p>
                  <strong className="font-semibold text-[#5A6870] dark:text-[#93A0A6]">Result status:</strong>{' '}
                  {selectedDetail.resultsPublished ? 'Officially published' : 'Pending approval'}
                </p>
                <p>
                  <strong className="font-semibold text-[#5A6870] dark:text-[#93A0A6]">Scope:</strong>{' '}
                  {selectedDetail.competitionScope.replace('_', ' ')}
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
                {selectedDetail.resultsPublished && (
                  <button
                    type="button"
                    onClick={() => {
                      const target = selectedDetail;
                      setSelectedDetail(null);
                      void handleOpenResults(target);
                    }}
                    className="inline-flex min-h-[42px] items-center gap-2 rounded-sm bg-[#B9D96B] px-5 text-sm font-bold text-[#111B20] hover:brightness-105"
                  >
                    <Award className="h-4 w-4" aria-hidden="true" />
                    View official results
                  </button>
                )}
              </div>
            </div>
          </motion.div>
        </div>
      )}

      {/* Official Results Modal */}
      {viewingResult && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-[#111B20]/65 dark:bg-[#090F12]/85 backdrop-blur-[2px] p-4 overflow-y-auto"
          role="dialog"
          aria-modal="true"
          aria-labelledby="archive-results-title"
          onClick={() => setViewingResult(null)}
        >
          <motion.div
            initial={{ opacity: 0, scale: 0.97, y: 8 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            transition={{ duration: 0.2, ease: [0.16, 1, 0.3, 1] }}
            onClick={(e) => e.stopPropagation()}
            className="my-6 max-h-[90vh] w-full max-w-3xl overflow-y-auto rounded-sm border border-[#111B20]/20 bg-white text-[#111B20] p-6 space-y-6 shadow-2xl dark:border-[#75838A]/45 dark:bg-[#172329] dark:text-[#E8E8DE]"
          >
            <div className="flex items-start justify-between gap-3 border-b border-[#111B20]/12 pb-4 dark:border-[#75838A]/25">
              <div>
                <p className="type-eyebrow text-[#3F6212] dark:text-[#B9D96B]">
                  Approved &amp; published results
                </p>
                <h2
                  id="archive-results-title"
                  className="mt-1 type-page-title text-[#111B20] dark:text-[#E8E8DE]"
                >
                  {viewingResult.quizTitle}
                </h2>
              </div>
              <button
                type="button"
                onClick={() => setViewingResult(null)}
                aria-label="Close results"
                className="p-2 rounded-sm text-[#5A6870] hover:bg-[#EAECE4] dark:text-[#93A0A6] dark:hover:bg-[#111B20]"
              >
                <X className="h-5 w-5" aria-hidden="true" />
              </button>
            </div>

            {viewingResult.myResult && (
              <section className="grid grid-cols-2 gap-4 rounded-sm border border-[#3F6212]/30 bg-[#F4F5EF] p-5 sm:grid-cols-5 dark:border-[#B9D96B]/40 dark:bg-[#111B20]">
                <div>
                  <span className="type-meta text-[#5A6870] dark:text-[#93A0A6] block">Your rank</span>
                  <span className="mt-1 block type-stat text-2xl text-[#3F6212] dark:text-[#B9D96B]">
                    #{viewingResult.myResult.rank}
                  </span>
                </div>
                <div>
                  <span className="type-meta text-[#5A6870] dark:text-[#93A0A6] block">Score</span>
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
                  <span className="type-meta text-[#5A6870] dark:text-[#93A0A6] block">Time</span>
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
                    <thead className="border-b border-[#111B20]/15 bg-[#EAECE4] text-xs font-semibold text-[#5A6870] dark:border-[#75838A]/30 dark:bg-[#111B20] dark:text-[#93A0A6]">
                      <tr>
                        <th className="px-3.5 py-2.5">Rank</th>
                        <th className="px-3.5 py-2.5">Participant</th>
                        <th className="px-3.5 py-2.5">College / Batch</th>
                        <th className="px-3.5 py-2.5 text-right">Score</th>
                        <th className="px-3.5 py-2.5 text-right">Time</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#111B20]/10 dark:divide-[#75838A]/20">
                      {viewingResult.leaderboard.map((row) => (
                        <tr key={row.participantId}>
                          <td className="px-3.5 py-2.5 font-mono font-bold tabular-nums">#{row.rank}</td>
                          <td className="px-3.5 py-2.5 font-semibold">{row.participantName}</td>
                          <td className="px-3.5 py-2.5 text-[#3E4D54] dark:text-[#E8E8DE]/80">
                            {row.college} · {row.batchYear}
                          </td>
                          <td className="px-3.5 py-2.5 text-right font-mono font-semibold tabular-nums">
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
                    <p className="type-quiz-question text-[#111B20] dark:text-[#E8E8DE]">{item.stem}</p>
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
    </main>
  );
}
