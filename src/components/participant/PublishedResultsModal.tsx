import React, { useEffect } from 'react';
import { motion } from 'motion/react';
import { Award, X } from 'lucide-react';
import { computePercentileRanking } from '../../../shared/scoring';

export interface PublishedResultPayload {
  quizTitle: string;
  publishedAt: number;
  totalParticipants?: number;
  percentile?: number | null;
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
    totalScore: number;
    maxPossibleScore: number;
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

interface PublishedResultsModalProps {
  result: PublishedResultPayload | null;
  onClose: () => void;
}

function formatPercentScore(totalScore: number, maxPossibleScore: number): string {
  if (!Number.isFinite(maxPossibleScore) || maxPossibleScore <= 0) return '—';
  const pct = (totalScore / maxPossibleScore) * 100;
  return `${pct.toFixed(1)}%`;
}

export function PublishedResultsModal({ result, onClose }: PublishedResultsModalProps) {
  useEffect(() => {
    if (!result) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [result, onClose]);

  if (!result) return null;

  const totalParticipants = Math.max(
    result.totalParticipants ?? 0,
    result.leaderboard.length,
    result.myResult ? result.myResult.rank : 0
  );

  const percentileValue =
    result.myResult !== null
      ? typeof result.percentile === 'number' && Number.isFinite(result.percentile)
        ? result.percentile
        : totalParticipants > 0
          ? computePercentileRanking(result.myResult.rank, totalParticipants)
          : 0
      : null;

  const topThree = result.leaderboard.slice(0, 3);

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-[#111B20]/65 dark:bg-[#090F12]/85 backdrop-blur-[2px] p-4 overflow-y-auto"
      role="dialog"
      aria-modal="true"
      aria-labelledby="published-results-modal-title"
      onClick={onClose}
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
              id="published-results-modal-title"
              className="mt-1 type-page-title text-[#111B20] dark:text-[#E8E8DE]"
            >
              {result.quizTitle}
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close results"
            className="p-2 rounded-sm text-[#5A6870] hover:bg-[#EAECE4] hover:text-[#111B20] dark:text-[#93A0A6] dark:hover:bg-[#111B20] dark:hover:text-[#E8E8DE]"
          >
            <X className="h-5 w-5" aria-hidden="true" />
          </button>
        </div>

        {/* Viewer's Own Rank & Percentile Highlight (Always Shown First at Top) */}
        {result.myResult && (
          <section className="overflow-hidden rounded-sm border border-[#3F6212]/35 bg-[#F4F5EF] dark:border-[#B9D96B]/45 dark:bg-[#111B20]">
            <div className="grid grid-cols-2 gap-4 p-5 sm:grid-cols-5">
              <div>
                <span className="type-meta text-[#5A6870] dark:text-[#93A0A6] block">Your rank</span>
                <span className="mt-1 block type-stat text-[#3F6212] dark:text-[#B9D96B]">
                  #{result.myResult.rank}
                  {totalParticipants > 0 && (
                    <span className="ml-1 font-mono text-xs font-normal text-[#5A6870] dark:text-[#93A0A6]">
                      / {totalParticipants}
                    </span>
                  )}
                </span>
              </div>
              <div>
                <span className="type-meta text-[#5A6870] dark:text-[#93A0A6] block">Score</span>
                <span className="mt-1 block font-mono text-xl font-semibold text-[#0F766E] dark:text-[#66D6CB] tabular-nums">
                  {formatPercentScore(
                    result.myResult.totalScore,
                    result.myResult.maxPossibleScore
                  )}
                </span>
              </div>
              <div>
                <span className="type-meta text-[#5A6870] dark:text-[#93A0A6] block">Marks</span>
                <span className="mt-1 block font-display text-xl font-semibold text-[#111B20] dark:text-[#E8E8DE] tabular-nums">
                  {result.myResult.totalScore}
                  <span className="font-mono text-sm font-normal text-[#5A6870] dark:text-[#93A0A6]">
                    /{result.myResult.maxPossibleScore}
                  </span>
                </span>
              </div>
              <div>
                <span className="type-meta text-[#5A6870] dark:text-[#93A0A6] block">Correct</span>
                <span className="mt-1 block font-mono text-lg font-semibold text-[#3F6212] dark:text-[#B9D96B] tabular-nums">
                  {result.myResult.correctCount}
                </span>
              </div>
              <div>
                <span className="type-meta text-[#5A6870] dark:text-[#93A0A6] block">Incorrect</span>
                <span className="mt-1 block font-mono text-lg font-semibold text-rose-600 dark:text-rose-400 tabular-nums">
                  {result.myResult.incorrectCount}
                </span>
              </div>
            </div>

            {percentileValue !== null && (
              <div className="flex flex-wrap items-center gap-2 border-t border-[#3F6212]/20 bg-[#B9D96B]/22 px-5 py-3 text-sm font-medium text-[#111B20] dark:border-[#B9D96B]/25 dark:bg-[#B9D96B]/12 dark:text-[#E8E8DE]">
                <Award
                  className="h-4 w-4 shrink-0 text-[#3F6212] dark:text-[#B9D96B]"
                  aria-hidden="true"
                />
                <span>
                  You performed better than{' '}
                  <strong className="font-mono font-bold text-[#3F6212] dark:text-[#B9D96B] tabular-nums">
                    {percentileValue.toFixed(2)}%
                  </strong>{' '}
                  of the people.
                </span>
              </div>
            )}
          </section>
        )}

        {/* Top 3 Merit List — strictly Rank, Name, College, Score & Marks */}
        {topThree.length > 0 && (
          <section className="space-y-3">
            <h3 className="type-sub-title text-[#111B20] dark:text-[#E8E8DE]">
              Top 3 merit list
            </h3>
            <div className="overflow-x-auto rounded-sm border border-[#111B20]/15 dark:border-[#75838A]/35">
              <table className="w-full text-left text-sm">
                <thead className="border-b border-[#111B20]/15 bg-[#EAECE4] text-xs font-sans font-semibold text-[#5A6870] dark:border-[#75838A]/30 dark:bg-[#111B20] dark:text-[#93A0A6]">
                  <tr>
                    <th className="px-3.5 py-2.5 font-semibold">Rank</th>
                    <th className="px-3.5 py-2.5 font-semibold">Name</th>
                    <th className="px-3.5 py-2.5 font-semibold">College</th>
                    <th className="px-3.5 py-2.5 font-semibold text-right">Score</th>
                    <th className="px-3.5 py-2.5 font-semibold text-right">Marks</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#111B20]/10 dark:divide-[#75838A]/20">
                  {topThree.map((row) => (
                    <tr
                      key={row.participantId}
                      className={
                        row.rank === 1
                          ? 'bg-[#B9D96B]/20 dark:bg-[#B9D96B]/10'
                          : row.rank === 2
                            ? 'bg-[#0F766E]/8 dark:bg-[#66D6CB]/10'
                            : 'bg-[#EAECE4]/60 dark:bg-white/5'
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
                        {row.college}
                      </td>
                      <td className="px-3.5 py-2.5 text-right font-mono font-semibold text-[#0F766E] dark:text-[#66D6CB] tabular-nums">
                        {formatPercentScore(row.totalScore, row.maxPossibleScore)}
                      </td>
                      <td className="px-3.5 py-2.5 text-right font-mono font-semibold text-[#111B20] dark:text-[#E8E8DE] tabular-nums">
                        {row.totalScore} / {row.maxPossibleScore}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        )}

        {result.answerReview && result.answerReview.length > 0 && (
          <section className="space-y-3">
            <h3 className="type-sub-title text-[#111B20] dark:text-[#E8E8DE]">
              Authorized answer key &amp; explanations
            </h3>
            {result.answerReview.map((item, idx) => (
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
  );
}
