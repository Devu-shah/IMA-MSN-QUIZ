import React, { useMemo, useState } from 'react';
import { motion } from 'motion/react';
import { Award, ChevronLeft, ChevronRight, Crown, Medal, SlidersHorizontal, Trophy } from 'lucide-react';
import type { LiveLeaderboardEntry } from '../../../shared/types';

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

const PODIUM_THEMES = [
  {
    wrapper:
      'border-amber-300 bg-gradient-to-br from-amber-50 via-yellow-50/60 to-white shadow-sm shadow-amber-900/10',
    rankText: 'text-amber-700',
    accentBar: 'from-amber-400 via-yellow-400 to-orange-500',
    icon: Crown,
    label: 'Champion',
  },
  {
    wrapper:
      'border-sky-200 bg-gradient-to-br from-sky-50 via-slate-50 to-white shadow-sm shadow-sky-900/5',
    rankText: 'text-sky-700',
    accentBar: 'from-sky-400 via-cyan-400 to-indigo-500',
    icon: Medal,
    label: '2nd Place',
  },
  {
    wrapper:
      'border-orange-200 bg-gradient-to-br from-orange-50/90 via-amber-50/40 to-white shadow-sm shadow-orange-900/5',
    rankText: 'text-orange-700',
    accentBar: 'from-orange-400 via-amber-500 to-rose-400',
    icon: Award,
    label: '3rd Place',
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
      className={`overflow-hidden rounded-2xl border border-slate-200/90 bg-white ${
        projectionMode ? 'shadow-xl shadow-slate-900/10' : 'shadow-sm'
      }`}
    >
      {/* Header */}
      <div className="relative overflow-hidden border-b border-slate-800 bg-gradient-to-r from-[#06141f] via-[#0a2235] to-[#0b2a3c] px-5 py-5 text-white sm:px-6">
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0"
          style={{
            background:
              'radial-gradient(ellipse 50% 90% at 88% 10%, rgba(245, 158, 11, 0.18), transparent 70%), radial-gradient(ellipse 40% 80% at 15% 90%, rgba(20, 184, 166, 0.16), transparent 70%)',
          }}
        />
        <div className="relative flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="space-y-1">
            <div className="flex items-center gap-2 text-xs font-semibold text-amber-300">
              <Trophy className="h-4 w-4 shrink-0" aria-hidden="true" />
              <span>Live Dynamic Standings · Verified Backend Rankings</span>
            </div>
            <h2
              className={`font-display font-bold tracking-tight text-white [text-wrap:balance] ${
                projectionMode ? 'text-2xl sm:text-3xl' : 'text-lg sm:text-xl'
              }`}
            >
              {quizTitle}
            </h2>
            {subtitle && <p className="text-xs text-slate-300/90">{subtitle}</p>}
          </div>

          <div className="flex flex-wrap items-center gap-3 text-xs shrink-0">
            <span className="font-mono tabular-nums text-slate-300">
              Ranked: <strong className="text-white">{entries.length}</strong>
              {leaderboardVersion > 0 && ` · Rev ${leaderboardVersion}`}
            </span>

            {isHostView && onChangeVisibleLimit && (
              <label className="inline-flex items-center gap-1.5 rounded-xl border border-white/15 bg-white/10 px-3 py-1.5 text-xs text-slate-100 backdrop-blur-sm">
                <span>Show:</span>
                <select
                  aria-label="Visible leaderboard rows"
                  value={visibleLimit}
                  onChange={(e) => {
                    setPage(0);
                    onChangeVisibleLimit(Number(e.target.value));
                  }}
                  className="bg-transparent font-mono font-semibold text-white focus:outline-none"
                >
                  <option value={5} className="text-slate-900">
                    Top 5
                  </option>
                  <option value={10} className="text-slate-900">
                    Top 10
                  </option>
                  <option value={25} className="text-slate-900">
                    Top 25
                  </option>
                  <option value={50} className="text-slate-900">
                    Top 50
                  </option>
                  <option value={0} className="text-slate-900">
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
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 bg-slate-50/80 px-5 py-2.5 text-xs text-slate-700">
          <div className="flex flex-wrap items-center gap-4">
            <span className="inline-flex items-center gap-1.5 font-semibold text-slate-600">
              <SlidersHorizontal className="h-3.5 w-3.5 text-teal-700" aria-hidden="true" />
              Columns:
            </span>
            <label className="inline-flex items-center gap-1.5 cursor-pointer">
              <input
                type="checkbox"
                checked={showCollege}
                onChange={(e) => setShowCollege(e.target.checked)}
                className="rounded border-slate-300 text-teal-700"
              />
              College &amp; Batch
            </label>
            <label className="inline-flex items-center gap-1.5 cursor-pointer">
              <input
                type="checkbox"
                checked={showAccuracy}
                onChange={(e) => setShowAccuracy(e.target.checked)}
                className="rounded border-slate-300 text-teal-700"
              />
              Correct / Incorrect
            </label>
            <label className="inline-flex items-center gap-1.5 cursor-pointer">
              <input
                type="checkbox"
                checked={showTime}
                onChange={(e) => setShowTime(e.target.checked)}
                className="rounded border-slate-300 text-teal-700"
              />
              Response Time
            </label>
          </div>

          <span className="text-[11px] text-slate-500">
            Updates automatically as validated responses are scored
          </span>
        </div>
      )}

      {/* Participant Personal Standing Callout (when participant views leaderboard) */}
      {!isHostView && myEntry && (
        <div className="border-b border-teal-200 bg-gradient-to-r from-teal-50 via-cyan-50/60 to-sky-50/50 px-5 py-3 flex flex-wrap items-center justify-between gap-3 text-xs">
          <div className="flex items-center gap-2 font-bold text-teal-950">
            <Award className="h-4 w-4 text-teal-700" aria-hidden="true" />
            <span>Your Current Standing: Rank #{myEntry.rank}</span>
          </div>
          <div className="flex items-center gap-4 font-mono tabular-nums text-teal-950">
            <span>
              Score: <strong>{myEntry.totalScore}</strong>
            </span>
            <span>
              Correct: <strong className="text-emerald-700">{myEntry.correctCount}</strong>
            </span>
            <span>
              Time: <strong>{(myEntry.totalResponseTimeMs / 1000).toFixed(1)}s</strong>
            </span>
          </div>
        </div>
      )}

      {entries.length === 0 ? (
        <div className="px-6 py-14 text-center space-y-2">
          <p className="font-display text-base font-bold text-slate-900">
            No validated participant scores yet
          </p>
          <p className="mx-auto max-w-md text-xs text-slate-600">
            As soon as participants submit answers to live questions, the backend calculates scores
            and updates rankings here automatically.
          </p>
        </div>
      ) : (
        <div className="p-5 sm:p-6 space-y-5">
          {/* Top 3 Championship Podium Cards */}
          <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-3">
            {topThree.map((entry, idx) => {
              const isMe = highlightParticipantId && entry.participantId === highlightParticipantId;
              const theme = PODIUM_THEMES[idx] ?? PODIUM_THEMES[2];
              const PodiumIcon = theme.icon;

              return (
                <motion.div
                  key={entry.id}
                  initial={{ opacity: 0, y: 10 }}
                  animate={{ opacity: 1, y: 0 }}
                  transition={{ duration: 0.25, delay: idx * 0.05, ease: [0.16, 1, 0.3, 1] }}
                  className={`relative overflow-hidden rounded-2xl border p-4 space-y-2 ${theme.wrapper} ${
                    isMe ? 'ring-2 ring-teal-600 ring-offset-1' : ''
                  }`}
                >
                  <div
                    aria-hidden="true"
                    className={`absolute inset-x-0 top-0 h-1 bg-gradient-to-r ${theme.accentBar}`}
                  />
                  <div className="flex items-center justify-between pt-0.5">
                    <span
                      className={`inline-flex items-center gap-1.5 font-mono font-bold tabular-nums ${
                        projectionMode ? 'text-xl' : 'text-base'
                      } ${theme.rankText}`}
                    >
                      <PodiumIcon className="h-4 w-4 shrink-0" aria-hidden="true" />
                      #{entry.rank}
                    </span>
                    <span
                      className={`font-mono font-bold tabular-nums text-slate-900 ${
                        projectionMode ? 'text-2xl' : 'text-lg'
                      }`}
                    >
                      {entry.totalScore}
                      <span className="text-xs font-normal text-slate-500"> pts</span>
                    </span>
                  </div>
                  <p
                    className={`font-display font-bold text-slate-900 truncate ${
                      projectionMode ? 'text-lg' : 'text-sm'
                    }`}
                  >
                    {entry.participantName}
                  </p>
                  <p className="text-xs text-slate-600 truncate">
                    {entry.college} · {entry.batchYear}
                  </p>
                  <p className="font-mono text-[11px] tabular-nums text-slate-500">
                    {entry.correctCount} correct · {(entry.totalResponseTimeMs / 1000).toFixed(1)}s
                  </p>
                </motion.div>
              );
            })}
          </div>

          {/* Full Ranking Table */}
          <div className="overflow-x-auto rounded-xl border border-slate-200">
            <table
              className={`w-full text-left ${projectionMode ? 'text-sm sm:text-base' : 'text-xs sm:text-sm'}`}
            >
              <thead className="border-b border-slate-200 bg-slate-50 text-xs text-slate-600">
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
              <tbody className="divide-y divide-slate-100">
                {visibleEntries.map((row) => {
                  const isMe =
                    highlightParticipantId && row.participantId === highlightParticipantId;
                  return (
                    <tr
                      key={row.id}
                      className={
                        isMe
                          ? 'bg-teal-50/75 font-medium'
                          : 'hover:bg-slate-50/80 transition-colors'
                      }
                    >
                      <td className="px-4 py-3 font-mono font-bold tabular-nums text-slate-900">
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
                      <td className="px-4 py-3">
                        <div className="font-semibold text-slate-900">
                          {row.participantName}
                          {isMe && <span className="ml-1.5 text-xs font-bold text-teal-700">(You)</span>}
                        </div>
                        <div className="font-mono text-[11px] text-slate-500">
                          {row.participantId}
                        </div>
                      </td>
                      {showCollege && (
                        <td className="px-4 py-3 text-slate-600">
                          {row.college} · {row.batchYear}
                        </td>
                      )}
                      <td className="px-4 py-3 text-right font-mono font-bold tabular-nums text-teal-950">
                        {row.totalScore}
                        <span className="font-normal text-slate-400">
                          /{row.maxPossibleScore}
                        </span>
                      </td>
                      {showAccuracy && (
                        <td className="px-4 py-3 text-right font-mono tabular-nums">
                          <span className="text-emerald-700 font-semibold">{row.correctCount}</span>
                          <span className="text-slate-400"> / </span>
                          <span className="text-rose-600">{row.incorrectCount}</span>
                        </td>
                      )}
                      {showTime && (
                        <td className="px-4 py-3 text-right font-mono tabular-nums text-slate-600">
                          {(row.totalResponseTimeMs / 1000).toFixed(1)}s
                        </td>
                      )}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          {/* Pagination for larger events */}
          {totalPages > 1 && (
            <div className="flex items-center justify-between text-xs text-slate-600 pt-1">
              <span className="font-mono tabular-nums">
                Page {safePage + 1} of {totalPages} ({entries.length} participants)
              </span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={safePage === 0}
                  onClick={() => setPage((p) => Math.max(0, p - 1))}
                  className="inline-flex min-h-[36px] items-center gap-1 rounded-xl border border-slate-300 bg-white px-3 font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-40 whitespace-nowrap"
                >
                  <ChevronLeft className="h-3.5 w-3.5" aria-hidden="true" />
                  Previous
                </button>
                <button
                  type="button"
                  disabled={safePage >= totalPages - 1}
                  onClick={() => setPage((p) => Math.min(totalPages - 1, p + 1))}
                  className="inline-flex min-h-[36px] items-center gap-1 rounded-xl border border-slate-300 bg-white px-3 font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-40 whitespace-nowrap"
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
