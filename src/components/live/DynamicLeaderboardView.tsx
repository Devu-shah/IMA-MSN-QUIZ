import React, { useEffect, useMemo, useRef, useState } from 'react';
import { motion, useReducedMotion } from 'motion/react';
import {
  Award,
  ChevronLeft,
  ChevronRight,
  Crown,
  Medal,
  SlidersHorizontal,
  Trophy,
} from 'lucide-react';
import type { LiveLeaderboardEntry } from '../../../shared/types';
import { ChampionshipPodiumEmblem } from '../graphics/ScientificAtlas';

interface DynamicLeaderboardViewProps {
  quizTitle: string;
  entries: LiveLeaderboardEntry[];
  leaderboardVersion: number;
  visibleLimit?: number;
  onChangeVisibleLimit?: (limit: number) => void;
  isHostView: boolean;
  projectionMode?: boolean;
  highlightParticipantId?: string;
  myEntry?: LiveLeaderboardEntry | null;
  subtitle?: string;
}

function AnimatedScoreNumber({
  value,
  shouldCountUp,
}: {
  value: number;
  shouldCountUp: boolean;
}) {
  const prefersReduced = useReducedMotion();
  const [displayValue, setDisplayValue] = useState(shouldCountUp && !prefersReduced ? 0 : value);

  useEffect(() => {
    if (!shouldCountUp || prefersReduced) {
      setDisplayValue(value);
      return;
    }
    let rafId = 0;
    const duration = 680;
    const start = performance.now();
    const tick = (now: number) => {
      const progress = Math.min(1, (now - start) / duration);
      const eased = 1 - Math.pow(1 - progress, 3);
      setDisplayValue(Math.round(value * eased * 10) / 10);
      if (progress < 1) {
        rafId = window.requestAnimationFrame(tick);
      } else {
        setDisplayValue(value);
      }
    };
    rafId = window.requestAnimationFrame(tick);
    return () => window.cancelAnimationFrame(rafId);
  }, [value, shouldCountUp, prefersReduced]);

  const formatted = Number.isInteger(value)
    ? Math.round(displayValue)
    : Number(displayValue.toFixed(1));

  return <span className="tabular-nums">{formatted}</span>;
}

const PODIUM_THEMES = [
  {
    wrapper: 'border-[#3F6212]/45 bg-[#F4F5EF] dark:border-[#B9D96B] dark:bg-[#172329]',
    rankText: 'text-[#3F6212] dark:text-[#B9D96B]',
    accentBar: 'bg-[#B9D96B]',
    icon: Crown,
    label: '01 · Leader',
  },
  {
    wrapper: 'border-[#0F766E]/45 bg-[#F4F5EF] dark:border-[#66D6CB]/60 dark:bg-[#172329]',
    rankText: 'text-[#0F766E] dark:text-[#66D6CB]',
    accentBar: 'bg-[#0F766E] dark:bg-[#66D6CB]',
    icon: Medal,
    label: '02 · Second',
  },
  {
    wrapper: 'border-[#111B20]/25 bg-[#F4F5EF] dark:border-[#75838A]/55 dark:bg-[#172329]',
    rankText: 'text-[#111B20] dark:text-[#E8E8DE]',
    accentBar: 'bg-[#111B20]/60 dark:bg-[#E8E8DE]/75',
    icon: Award,
    label: '03 · Third',
  },
] as const;

export function DynamicLeaderboardView({
  quizTitle,
  entries,
  leaderboardVersion,
  visibleLimit = 10,
  onChangeVisibleLimit,
  isHostView,
  projectionMode = false,
  highlightParticipantId,
  myEntry,
  subtitle,
}: DynamicLeaderboardViewProps) {
  const [showCollege, setShowCollege] = useState(true);
  const [showAccuracy, setShowAccuracy] = useState(true);
  const [showTime, setShowTime] = useState(true);
  const [page, setPage] = useState(0);

  // Trigger count-up animation strictly once on the initial reveal when entries first load
  const hasPlayedInitialCountUpRef = useRef(false);
  const shouldCountUpThisRender = useMemo(() => {
    if (entries.length === 0) return false;
    if (!hasPlayedInitialCountUpRef.current) {
      return true;
    }
    return false;
  }, [entries.length]);

  useEffect(() => {
    if (entries.length > 0 && !hasPlayedInitialCountUpRef.current) {
      const timer = window.setTimeout(() => {
        hasPlayedInitialCountUpRef.current = true;
      }, 750);
      return () => window.clearTimeout(timer);
    }
  }, [entries.length]);

  const effectivePageSize = visibleLimit > 0 ? visibleLimit : Math.max(25, entries.length);
  const totalPages = Math.max(1, Math.ceil(entries.length / effectivePageSize));
  const safePage = Math.min(page, totalPages - 1);

  const visibleEntries = useMemo(() => {
    const start = safePage * effectivePageSize;
    return entries.slice(start, start + effectivePageSize);
  }, [entries, safePage, effectivePageSize]);

  const topThree = entries.slice(0, 3);

  return (
    <section
      aria-label="Live dynamic leaderboard"
      className={`overflow-hidden rounded-sm border border-[#111B20]/20 bg-white text-[#111B20] dark:border-[#75838A]/40 dark:bg-[#111B20] dark:text-[#E8E8DE] ${
        projectionMode ? 'shadow-2xl' : ''
      }`}
    >
      {/* Broadcast Scoreboard Header */}
      <div className="relative overflow-hidden border-b border-[#111B20]/15 bg-[#EAECE4] px-5 py-5 sm:px-6 dark:border-[#75838A]/30 dark:bg-[#0C1317]">
        <div className="arena-grid-bg pointer-events-none absolute inset-0 opacity-35" aria-hidden="true" />
        <div className="relative flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-center gap-4">
            <ChampionshipPodiumEmblem className="hidden sm:block h-14 w-auto shrink-0" />
            <div className="space-y-1">
              <div className="flex items-center gap-2 font-mono text-[11px] font-bold uppercase tracking-[0.16em] text-[#3F6212] dark:text-[#B9D96B]">
                <Trophy className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                <span>Live Standings · Verified Live Rankings</span>
              </div>
              <h2
                className={`font-display font-extrabold tracking-tight uppercase text-[#111B20] dark:text-[#E8E8DE] ${
                  projectionMode ? 'text-3xl sm:text-4xl' : 'text-2xl sm:text-3xl'
                }`}
              >
                {quizTitle}
              </h2>
              {subtitle && (
                <p className="text-xs text-[#3E4D54] dark:text-[#E8E8DE]/75">{subtitle}</p>
              )}
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-3 text-xs shrink-0">
            <span className="font-mono tabular-nums text-[#5A6870] dark:text-[#75838A]">
              Ranked: <strong className="text-[#111B20] dark:text-[#E8E8DE]">{entries.length}</strong>
              {leaderboardVersion > 0 && ` · Rev ${leaderboardVersion}`}
            </span>

            {isHostView && onChangeVisibleLimit && (
              <label className="inline-flex items-center gap-1.5 rounded-sm border border-[#111B20]/20 bg-white px-3 py-1.5 text-xs text-[#111B20] dark:border-[#75838A]/45 dark:bg-[#172329] dark:text-[#E8E8DE]">
                <span>Show:</span>
                <select
                  aria-label="Visible leaderboard rows"
                  value={visibleLimit}
                  onChange={(e) => {
                    setPage(0);
                    onChangeVisibleLimit(Number(e.target.value));
                  }}
                  className="bg-transparent font-mono font-bold text-[#3F6212] focus:outline-none dark:text-[#B9D96B]"
                >
                  <option value={5} className="bg-white text-[#111B20] dark:bg-[#111B20] dark:text-[#E8E8DE]">
                    Top 5
                  </option>
                  <option value={10} className="bg-white text-[#111B20] dark:bg-[#111B20] dark:text-[#E8E8DE]">
                    Top 10
                  </option>
                  <option value={25} className="bg-white text-[#111B20] dark:bg-[#111B20] dark:text-[#E8E8DE]">
                    Top 25
                  </option>
                  <option value={50} className="bg-white text-[#111B20] dark:bg-[#111B20] dark:text-[#E8E8DE]">
                    Top 50
                  </option>
                  <option value={0} className="bg-white text-[#111B20] dark:bg-[#111B20] dark:text-[#E8E8DE]">
                    All
                  </option>
                </select>
              </label>
            )}
          </div>
        </div>
      </div>

      {/* Host Column Configuration Strip */}
      {isHostView && entries.length > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#111B20]/12 bg-[#F4F5EF] px-5 py-2.5 text-xs text-[#3E4D54] dark:border-[#75838A]/25 dark:bg-[#172329] dark:text-[#E8E8DE]/85">
          <div className="flex flex-wrap items-center gap-4">
            <span className="inline-flex items-center gap-1.5 font-mono text-[11px] uppercase tracking-wider text-[#0F766E] dark:text-[#66D6CB]">
              <SlidersHorizontal className="h-3.5 w-3.5" aria-hidden="true" />
              Columns:
            </span>
            <label className="inline-flex items-center gap-1.5 cursor-pointer">
              <input
                type="checkbox"
                checked={showCollege}
                onChange={(e) => setShowCollege(e.target.checked)}
                className="rounded-sm accent-[#0F766E] dark:accent-[#B9D96B]"
              />
              College &amp; Batch
            </label>
            <label className="inline-flex items-center gap-1.5 cursor-pointer">
              <input
                type="checkbox"
                checked={showAccuracy}
                onChange={(e) => setShowAccuracy(e.target.checked)}
                className="rounded-sm accent-[#0F766E] dark:accent-[#B9D96B]"
              />
              Correct / Incorrect
            </label>
            <label className="inline-flex items-center gap-1.5 cursor-pointer">
              <input
                type="checkbox"
                checked={showTime}
                onChange={(e) => setShowTime(e.target.checked)}
                className="rounded-sm accent-[#0F766E] dark:accent-[#B9D96B]"
              />
              Response Time
            </label>
          </div>

          <span className="font-mono text-[11px] text-[#5A6870] dark:text-[#75838A]">
            Auto-syncing as validated answers score
          </span>
        </div>
      )}

      {/* Participant Personal Standing Callout */}
      {!isHostView && myEntry && (
        <div className="border-b border-[#0F766E]/25 bg-[#F4F5EF] px-5 py-3 flex flex-wrap items-center justify-between gap-3 text-xs dark:border-[#66D6CB]/35 dark:bg-[#172329]">
          <div className="flex items-center gap-2 font-bold text-[#0F766E] dark:text-[#66D6CB]">
            <Award className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span>Your Current Standing: Rank #{myEntry.rank}</span>
          </div>
          <div className="flex items-center gap-5 font-mono tabular-nums text-[#111B20] dark:text-[#E8E8DE]">
            <span>
              Score: <strong className="text-[#3F6212] dark:text-[#B9D96B]">{myEntry.totalScore}</strong>
            </span>
            <span>
              Correct: <strong className="text-[#0F766E] dark:text-[#66D6CB]">{myEntry.correctCount}</strong>
            </span>
            <span>
              Time: <strong>{(myEntry.totalResponseTimeMs / 1000).toFixed(1)}s</strong>
            </span>
          </div>
        </div>
      )}

      {entries.length === 0 ? (
        <div className="px-6 py-14 text-center space-y-2">
          <p className="font-display text-2xl font-bold uppercase text-[#111B20] dark:text-[#E8E8DE]">
            No Validated Participant Scores Yet
          </p>
          <p className="mx-auto max-w-md text-xs text-[#5A6870] dark:text-[#E8E8DE]/70">
            As soon as participants submit answers to live questions, validated scores calculate and
            rankings synchronize here automatically.
          </p>
        </div>
      ) : (
        <div className="p-5 sm:p-6 space-y-6">
          {/* Top 3 Staggered Podium Cards */}
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
            {topThree.map((entry, idx) => {
              const isMe = highlightParticipantId && entry.participantId === highlightParticipantId;
              const theme = PODIUM_THEMES[idx] ?? PODIUM_THEMES[2];
              const PodiumIcon = theme.icon;

              return (
                <motion.div
                  key={entry.id}
                  initial={{ opacity: 0, y: 14 }}
                  animate={{ opacity: 1, y: 0 }}
                  transition={{ duration: 0.35, delay: idx * 0.08, ease: [0.16, 1, 0.3, 1] }}
                  className={`relative overflow-hidden rounded-sm border p-5 space-y-2.5 ${
                    theme.wrapper
                  } ${isMe ? 'ring-2 ring-[#0F766E] dark:ring-[#66D6CB]' : ''} ${
                    idx === 0 ? 'sm:scale-[1.015]' : ''
                  }`}
                >
                  <div
                    aria-hidden="true"
                    className={`absolute inset-x-0 top-0 h-1 ${theme.accentBar}`}
                  />
                  <div className="flex items-center justify-between pt-0.5">
                    <span
                      className={`inline-flex items-center gap-1.5 font-mono font-bold tabular-nums ${
                        projectionMode ? 'text-xl' : 'text-sm'
                      } ${theme.rankText}`}
                    >
                      <PodiumIcon className="h-4 w-4 shrink-0" aria-hidden="true" />
                      #{entry.rank}
                    </span>
                    <span
                      className={`font-display font-extrabold tabular-nums text-[#111B20] dark:text-[#E8E8DE] ${
                        projectionMode ? 'text-3xl' : 'text-2xl'
                      }`}
                    >
                      <AnimatedScoreNumber
                        value={entry.totalScore}
                        shouldCountUp={shouldCountUpThisRender}
                      />
                      <span className="ml-1 font-mono text-[11px] font-normal text-[#5A6870] dark:text-[#75838A]">
                        pts
                      </span>
                    </span>
                  </div>
                  <p
                    className={`font-display font-bold uppercase text-[#111B20] dark:text-[#E8E8DE] truncate ${
                      projectionMode ? 'text-2xl' : 'text-lg'
                    }`}
                  >
                    {entry.participantName}
                  </p>
                  <p className="text-xs text-[#3E4D54] dark:text-[#E8E8DE]/75 truncate">
                    {entry.college} · {entry.batchYear}
                  </p>
                  <p className="font-mono text-[11px] tabular-nums text-[#5A6870] dark:text-[#75838A]">
                    {entry.correctCount} correct · {(entry.totalResponseTimeMs / 1000).toFixed(1)}s
                  </p>
                </motion.div>
              );
            })}
          </div>

          {/* Full Ranking Table */}
          <div className="overflow-x-auto rounded-sm border border-[#111B20]/15 bg-[#F4F5EF] dark:border-[#75838A]/35 dark:bg-[#0C1317]">
            <table
              className={`w-full text-left ${projectionMode ? 'text-sm sm:text-base' : 'text-xs sm:text-sm'}`}
            >
              <thead className="border-b border-[#111B20]/15 bg-[#EAECE4] font-mono text-[11px] uppercase tracking-wider text-[#5A6870] dark:border-[#75838A]/30 dark:bg-[#172329] dark:text-[#75838A]">
                <tr>
                  <th className="px-4 py-3 font-semibold">Rank</th>
                  <th className="px-4 py-3 font-semibold">Participant</th>
                  {showCollege && <th className="px-4 py-3 font-semibold">College &amp; Batch</th>}
                  <th className="px-4 py-3 font-semibold text-right">Score</th>
                  {showAccuracy && (
                    <th className="px-4 py-3 font-semibold text-right">Correct / Wrong</th>
                  )}
                  {showTime && <th className="px-4 py-3 font-semibold text-right">Response Time</th>}
                </tr>
              </thead>
              <tbody className="divide-y divide-[#111B20]/10 dark:divide-[#75838A]/20">
                {visibleEntries.map((row) => {
                  const isMe =
                    highlightParticipantId && row.participantId === highlightParticipantId;
                  return (
                    <tr
                      key={row.id}
                      className={
                        isMe
                          ? 'bg-[#0F766E]/10 font-medium dark:bg-[#66D6CB]/10'
                          : 'hover:bg-white transition-colors dark:hover:bg-[#172329]/70'
                      }
                    >
                      <td className="px-4 py-3 font-mono font-bold tabular-nums">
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
                      <td className="px-4 py-3">
                        <div className="font-semibold text-[#111B20] dark:text-[#E8E8DE]">
                          {row.participantName}
                          {isMe && (
                            <span className="ml-1.5 font-mono text-[11px] font-bold text-[#0F766E] dark:text-[#66D6CB]">
                              (YOU)
                            </span>
                          )}
                        </div>
                        <div className="font-mono text-[11px] text-[#5A6870] dark:text-[#75838A]">
                          {row.participantId}
                        </div>
                      </td>
                      {showCollege && (
                        <td className="px-4 py-3 text-[#3E4D54] dark:text-[#E8E8DE]/75">
                          {row.college} · {row.batchYear}
                        </td>
                      )}
                      <td className="px-4 py-3 text-right font-mono font-bold tabular-nums text-[#3F6212] dark:text-[#B9D96B]">
                        {row.totalScore}
                        <span className="font-normal text-[#5A6870] dark:text-[#75838A]">
                          /{row.maxPossibleScore}
                        </span>
                      </td>
                      {showAccuracy && (
                        <td className="px-4 py-3 text-right font-mono tabular-nums">
                          <span className="text-[#3F6212] font-semibold dark:text-[#B9D96B]">
                            {row.correctCount}
                          </span>
                          <span className="text-[#5A6870] dark:text-[#75838A]"> / </span>
                          <span className="text-rose-600 dark:text-rose-400">
                            {row.incorrectCount}
                          </span>
                        </td>
                      )}
                      {showTime && (
                        <td className="px-4 py-3 text-right font-mono tabular-nums text-[#3E4D54] dark:text-[#E8E8DE]/80">
                          {(row.totalResponseTimeMs / 1000).toFixed(1)}s
                        </td>
                      )}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          {/* Pagination */}
          {totalPages > 1 && (
            <div className="flex items-center justify-between text-xs text-[#5A6870] dark:text-[#75838A] pt-1">
              <span className="font-mono tabular-nums">
                Page {safePage + 1} of {totalPages} ({entries.length} participants)
              </span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={safePage === 0}
                  onClick={() => setPage((p) => Math.max(0, p - 1))}
                  className="inline-flex min-h-[38px] items-center gap-1 rounded-sm border border-[#111B20]/20 bg-[#F4F5EF] px-3 font-semibold text-[#111B20] hover:border-[#0F766E] disabled:opacity-40 whitespace-nowrap dark:border-[#75838A]/45 dark:bg-[#172329] dark:text-[#E8E8DE] dark:hover:border-[#66D6CB]"
                >
                  <ChevronLeft className="h-3.5 w-3.5" aria-hidden="true" />
                  Previous
                </button>
                <button
                  type="button"
                  disabled={safePage >= totalPages - 1}
                  onClick={() => setPage((p) => Math.min(totalPages - 1, p + 1))}
                  className="inline-flex min-h-[38px] items-center gap-1 rounded-sm border border-[#111B20]/20 bg-[#F4F5EF] px-3 font-semibold text-[#111B20] hover:border-[#0F766E] disabled:opacity-40 whitespace-nowrap dark:border-[#75838A]/45 dark:bg-[#172329] dark:text-[#E8E8DE] dark:hover:border-[#66D6CB]"
                >
                  Next
                  <ChevronRight className="h-3.5 w-3.5" aria-hidden="true" />
                </button>
              </div>
            </div>
          )}
        </div>
      )}
    </section>
  );
}
