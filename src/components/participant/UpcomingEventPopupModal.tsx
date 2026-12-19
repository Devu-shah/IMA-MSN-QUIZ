import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import {
  ArrowRight,
  Calendar,
  ChevronLeft,
  ChevronRight,
  Clock,
  Users,
  X,
} from 'lucide-react';
import type { ParticipantQuizSummary } from '../../../shared/quizFeeds';
import { FlyerImage } from '../common/FlyerImage';

interface UpcomingEventPopupModalProps {
  events: ParticipantQuizSummary[];
  /** Suppress opening (e.g., while guided tour, consent modal, or active exam is open) */
  disabled?: boolean;
  /** Unique scope prefix for sessionStorage dismissal tracking */
  storageScope: 'home' | 'portal';
  isAuthenticated: boolean;
  onRegister: (quiz: ParticipantQuizSummary) => void;
  onViewDetails?: (quiz: ParticipantQuizSummary) => void;
}

interface CountdownParts {
  days: number;
  hours: number;
  minutes: number;
  seconds: number;
  hasStarted: boolean;
}

function getCountdownParts(targetIso: string | null | undefined, nowMs: number): CountdownParts | null {
  if (!targetIso) return null;
  const targetMs = Date.parse(targetIso);
  if (!Number.isFinite(targetMs)) return null;
  const diff = targetMs - nowMs;
  if (diff <= 0) {
    return { days: 0, hours: 0, minutes: 0, seconds: 0, hasStarted: true };
  }
  const totalSeconds = Math.floor(diff / 1000);
  const days = Math.floor(totalSeconds / 86400);
  const hours = Math.floor((totalSeconds % 86400) / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;
  return { days, hours, minutes, seconds, hasStarted: false };
}

function formatDateTime(value: string | number | null | undefined): string {
  if (!value) return 'Schedule TBA';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return 'Schedule TBA';
  return date.toLocaleString(undefined, {
    dateStyle: 'medium',
    timeStyle: 'short',
  });
}

function formatRelativeDayLabel(targetIso: string | null | undefined, nowMs: number): string | null {
  if (!targetIso) return null;
  const target = new Date(targetIso);
  if (Number.isNaN(target.getTime())) return null;
  const now = new Date(nowMs);
  const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const startOfTarget = new Date(target.getFullYear(), target.getMonth(), target.getDate()).getTime();
  const dayDiff = Math.round((startOfTarget - startOfToday) / 86400000);
  if (dayDiff === 0) return 'Happening today';
  if (dayDiff === 1) return 'Happening tomorrow';
  if (dayDiff === 2) return 'In 2 days';
  if (dayDiff > 2 && dayDiff <= 30) return `In ${dayDiff} days`;
  return 'Upcoming event';
}

function getDismissStorageKey(scope: 'home' | 'portal', eventIds: string[]): string {
  return `imamsn-event-popup-dismissed:${scope}:${eventIds.slice(0, 5).join(',')}`;
}

export function UpcomingEventPopupModal({
  events,
  disabled = false,
  storageScope,
  isAuthenticated,
  onRegister,
  onViewDetails,
}: UpcomingEventPopupModalProps) {
  // Prioritize future published/ready events sorted soonest-first
  const scheduledEvents = useMemo(() => {
    const now = Date.now();
    return events
      .filter((q) => {
        if (!['PUBLISHED', 'READY'].includes(q.status)) return false;
        if (!q.quizStartsAt) return false;
        const startMs = Date.parse(q.quizStartsAt);
        return Number.isFinite(startMs) && startMs > now;
      })
      .sort((a, b) => Date.parse(a.quizStartsAt!) - Date.parse(b.quizStartsAt!));
  }, [events]);

  const [open, setOpen] = useState(false);
  const [activeIndex, setActiveIndex] = useState(0);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [evaluatedKey, setEvaluatedKey] = useState<string>('');

  const eventKey = useMemo(
    () => getDismissStorageKey(storageScope, scheduledEvents.map((e) => e.id)),
    [scheduledEvents, storageScope]
  );

  // Open automatically when upcoming scheduled events are loaded & not yet dismissed this session
  useEffect(() => {
    if (disabled || scheduledEvents.length === 0) return;
    if (evaluatedKey === eventKey) return;

    let dismissed = false;
    try {
      dismissed = window.sessionStorage.getItem(eventKey) === '1';
    } catch {
      dismissed = false;
    }

    setEvaluatedKey(eventKey);
    if (!dismissed) {
      setActiveIndex(0);
      const timer = window.setTimeout(() => {
        setOpen(true);
      }, 450);
      return () => window.clearTimeout(timer);
    }
  }, [disabled, evaluatedKey, eventKey, scheduledEvents.length]);

  // Live 1-second countdown ticker while modal is open
  useEffect(() => {
    if (!open) return;
    setNowMs(Date.now());
    const id = window.setInterval(() => setNowMs(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, [open]);

  const dismiss = useCallback(() => {
    setOpen(false);
    try {
      window.sessionStorage.setItem(eventKey, '1');
    } catch {
      // Ignore storage errors in restricted browsing modes
    }
  }, [eventKey]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        dismiss();
      } else if (scheduledEvents.length > 1 && e.key === 'ArrowRight') {
        setActiveIndex((i) => (i + 1) % scheduledEvents.length);
      } else if (scheduledEvents.length > 1 && e.key === 'ArrowLeft') {
        setActiveIndex((i) => (i - 1 + scheduledEvents.length) % scheduledEvents.length);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, dismiss, scheduledEvents.length]);

  const isVisible = open && !disabled && scheduledEvents.length > 0;
  const safeIndex = scheduledEvents.length > 0 ? Math.min(activeIndex, scheduledEvents.length - 1) : 0;
  const activeEvent = scheduledEvents[safeIndex];
  const countdown = activeEvent ? getCountdownParts(activeEvent.quizStartsAt, nowMs) : null;
  const relativeLabel = activeEvent ? formatRelativeDayLabel(activeEvent.quizStartsAt, nowMs) : null;
  const seatPct = activeEvent
    ? Math.min(
        100,
        Math.max(4, Math.round((activeEvent.registrationCount / Math.max(1, activeEvent.participantCapacity)) * 100))
      )
    : 0;

  const canRegister = activeEvent
    ? !activeEvent.isRegistered &&
      activeEvent.registrationOpen &&
      ['PUBLISHED', 'READY', 'LIVE'].includes(activeEvent.status)
    : false;

  const pad2 = (n: number) => String(n).padStart(2, '0');

  return (
    <AnimatePresence>
      {isVisible && activeEvent && (
        <motion.div
          key="upcoming-event-popup-backdrop"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.2 }}
          className="fixed inset-0 z-50 flex items-center justify-center bg-[#111B20]/65 dark:bg-[#070C0E]/82 backdrop-blur-[2px] p-3 sm:p-5 overflow-y-auto"
          role="dialog"
          aria-modal="true"
          aria-labelledby="upcoming-event-popup-title"
          onClick={dismiss}
        >
        <motion.div
          initial={{ opacity: 0, scale: 0.96, y: 12 }}
          animate={{ opacity: 1, scale: 1, y: 0 }}
          exit={{ opacity: 0, scale: 0.97, y: 8 }}
          transition={{ duration: 0.24, ease: [0.16, 1, 0.3, 1] }}
          onClick={(e) => e.stopPropagation()}
          className="relative my-4 flex max-h-[92vh] w-full max-w-xl flex-col overflow-hidden rounded-sm border border-[#111B20]/20 bg-white text-[#111B20] shadow-2xl dark:border-[#75838A]/45 dark:bg-[#172329] dark:text-[#E8E8DE]"
        >
          {/* Floating close button over flyer top-right */}
          <button
            type="button"
            onClick={dismiss}
            aria-label="Close event announcement"
            className="absolute right-3 top-3 z-20 inline-flex h-9 w-9 items-center justify-center rounded-sm border border-[#111B20]/20 bg-white/92 text-[#111B20] shadow-sm backdrop-blur-sm hover:bg-white transition-colors dark:border-[#75838A]/45 dark:bg-[#111B20]/90 dark:text-[#E8E8DE]"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>

          <div className="overflow-y-auto">
            {/* Flyer Banner */}
            <FlyerImage
              flyer={activeEvent.flyer}
              title={activeEvent.title}
              category={activeEvent.category}
              className="aspect-[16/9] w-full"
            />

            {/* Primary CTA directly below the flyer (as requested) */}
            <div className="flex flex-wrap items-center gap-2.5 border-b border-[#111B20]/12 bg-[#EAECE4] px-5 py-3.5 dark:border-[#75838A]/25 dark:bg-[#0C1317]">
              {canRegister ? (
                <button
                  type="button"
                  onClick={() => {
                    dismiss();
                    onRegister(activeEvent);
                  }}
                  className="inline-flex min-h-[44px] flex-1 items-center justify-center gap-2 rounded-sm bg-[#B9D96B] px-5 text-sm font-bold text-[#111B20] hover:brightness-105 active:scale-[0.99] transition-all whitespace-nowrap"
                >
                  <span>{isAuthenticated ? 'Register Now' : 'Sign In & Register Now'}</span>
                  <ArrowRight className="h-4 w-4" aria-hidden="true" />
                </button>
              ) : activeEvent.isRegistered ? (
                <button
                  type="button"
                  onClick={() => {
                    dismiss();
                    if (onViewDetails) onViewDetails(activeEvent);
                    else onRegister(activeEvent);
                  }}
                  className="inline-flex min-h-[44px] flex-1 items-center justify-center gap-2 rounded-sm bg-[#0F766E] px-5 text-sm font-bold text-white hover:brightness-110 transition-all whitespace-nowrap dark:bg-[#66D6CB] dark:text-[#111B20]"
                >
                  <span>Already Registered · View Event</span>
                  <ArrowRight className="h-4 w-4" aria-hidden="true" />
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => {
                    dismiss();
                    if (onViewDetails) onViewDetails(activeEvent);
                  }}
                  className="inline-flex min-h-[44px] flex-1 items-center justify-center gap-2 rounded-sm bg-[#111B20] px-5 text-sm font-bold text-[#E8E8DE] hover:bg-[#1E2E36] transition-colors whitespace-nowrap dark:bg-[#E8E8DE] dark:text-[#111B20]"
                >
                  <span>View Event Details</span>
                </button>
              )}

              {onViewDetails && (
                <button
                  type="button"
                  onClick={() => {
                    dismiss();
                    onViewDetails(activeEvent);
                  }}
                  className="inline-flex min-h-[44px] items-center justify-center rounded-sm border border-[#111B20]/20 bg-white px-4 text-sm font-semibold text-[#111B20] hover:border-[#0F766E] transition-colors whitespace-nowrap dark:border-[#75838A]/45 dark:bg-[#172329] dark:text-[#E8E8DE] dark:hover:border-[#66D6CB]"
                >
                  Details
                </button>
              )}
            </div>

            {/* Event Countdown + Brief Details */}
            <div className="p-5 sm:p-6 space-y-5">
              <div className="space-y-2">
                <p className="text-xs font-semibold text-[#0F766E] dark:text-[#66D6CB]">
                  {relativeLabel ?? 'Upcoming event'}
                  <span aria-hidden="true" className="text-[#5A6870] dark:text-[#93A0A6]"> · </span>
                  <span className="text-[#5A6870] dark:text-[#93A0A6]">
                    {activeEvent.organizingCommittee} · {activeEvent.category}
                  </span>
                </p>
                <h2
                  id="upcoming-event-popup-title"
                  className="type-card-title text-[#111B20] dark:text-[#E8E8DE]"
                >
                  {activeEvent.title}
                </h2>
                {activeEvent.shortDescription && (
                  <p className="type-secondary text-[#3E4D54] dark:text-[#E8E8DE]/82 line-clamp-3">
                    {activeEvent.shortDescription}
                  </p>
                )}
              </div>

              {/* Live Countdown Strip */}
              {countdown && !countdown.hasStarted && (
                <div className="rounded-sm border border-[#0F766E]/30 bg-[#F4F5EF] p-4 dark:border-[#66D6CB]/35 dark:bg-[#111B20]">
                  <p className="text-xs font-semibold text-[#5A6870] dark:text-[#93A0A6] mb-2.5">
                    Countdown to start
                  </p>
                  <div
                    className="grid grid-cols-4 gap-2 text-center"
                    aria-label={`Starts in ${countdown.days} days, ${countdown.hours} hours, ${countdown.minutes} minutes, ${countdown.seconds} seconds`}
                  >
                    {[
                      { label: 'Days', value: String(countdown.days) },
                      { label: 'Hours', value: pad2(countdown.hours) },
                      { label: 'Mins', value: pad2(countdown.minutes) },
                      { label: 'Secs', value: pad2(countdown.seconds) },
                    ].map((unit) => (
                      <div
                        key={unit.label}
                        className="rounded-sm border border-[#111B20]/12 bg-white px-2 py-2.5 dark:border-[#75838A]/30 dark:bg-[#172329]"
                      >
                        <span className="block font-mono text-xl sm:text-2xl font-semibold text-[#0F766E] dark:text-[#B9D96B] tabular-nums leading-none">
                          {unit.value}
                        </span>
                        <span className="mt-1 block text-[11px] font-medium text-[#5A6870] dark:text-[#93A0A6]">
                          {unit.label}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* Brief Metadata Grid (mirrors quiz cards) */}
              <div className="space-y-3 border-t border-[#111B20]/12 pt-4 dark:border-[#75838A]/25">
                <dl className="grid grid-cols-1 gap-2.5 text-xs sm:grid-cols-2">
                  <div className="flex items-start gap-2">
                    <Calendar className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#0F766E] dark:text-[#66D6CB]" aria-hidden="true" />
                    <div>
                      <dt className="text-[#5A6870] dark:text-[#93A0A6]">Exam date &amp; time</dt>
                      <dd className="font-mono font-medium text-[#111B20] dark:text-[#E8E8DE] tabular-nums">
                        {formatDateTime(activeEvent.quizStartsAt)}
                      </dd>
                    </div>
                  </div>
                  <div className="flex items-start gap-2">
                    <Clock className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#0F766E] dark:text-[#66D6CB]" aria-hidden="true" />
                    <div>
                      <dt className="text-[#5A6870] dark:text-[#93A0A6]">Registration deadline</dt>
                      <dd className="font-mono font-medium text-[#111B20] dark:text-[#E8E8DE] tabular-nums">
                        {formatDateTime(activeEvent.registrationClosesAt)}
                      </dd>
                    </div>
                  </div>
                  <div className="flex items-start gap-2">
                    <Users className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#0F766E] dark:text-[#66D6CB]" aria-hidden="true" />
                    <div className="flex-1">
                      <dt className="text-[#5A6870] dark:text-[#93A0A6]">Seats filled</dt>
                      <dd className="font-mono font-medium text-[#111B20] dark:text-[#E8E8DE] tabular-nums">
                        {activeEvent.registrationCount} / {activeEvent.participantCapacity}
                      </dd>
                    </div>
                  </div>
                  <div>
                    <dt className="text-[#5A6870] dark:text-[#93A0A6]">Format &amp; eligibility</dt>
                    <dd className="text-[#111B20] dark:text-[#E8E8DE]">
                      {activeEvent.durationMinutes} min ·{' '}
                      {activeEvent.config.mode === 'SYNCHRONIZED' ? 'Host-controlled live' : 'Self-paced'}
                      {activeEvent.eligibilityCriteria ? ` · ${activeEvent.eligibilityCriteria}` : ''}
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

              {/* Multi-event navigation & dismiss footer */}
              <div className="flex items-center justify-between gap-3 border-t border-[#111B20]/12 pt-3.5 dark:border-[#75838A]/25">
                {scheduledEvents.length > 1 ? (
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() =>
                        setActiveIndex((i) => (i - 1 + scheduledEvents.length) % scheduledEvents.length)
                      }
                      aria-label="Previous upcoming event"
                      className="inline-flex h-8 w-8 items-center justify-center rounded-sm border border-[#111B20]/20 text-[#111B20] hover:border-[#0F766E] dark:border-[#75838A]/45 dark:text-[#E8E8DE]"
                    >
                      <ChevronLeft className="h-4 w-4" aria-hidden="true" />
                    </button>
                    <span className="font-mono text-xs text-[#5A6870] dark:text-[#93A0A6] tabular-nums">
                      {safeIndex + 1} / {scheduledEvents.length}
                    </span>
                    <button
                      type="button"
                      onClick={() => setActiveIndex((i) => (i + 1) % scheduledEvents.length)}
                      aria-label="Next upcoming event"
                      className="inline-flex h-8 w-8 items-center justify-center rounded-sm border border-[#111B20]/20 text-[#111B20] hover:border-[#0F766E] dark:border-[#75838A]/45 dark:text-[#E8E8DE]"
                    >
                      <ChevronRight className="h-4 w-4" aria-hidden="true" />
                    </button>
                  </div>
                ) : (
                  <span className="text-xs text-[#5A6870] dark:text-[#93A0A6]">
                    {activeEvent.competitionScope.replace('_', ' ')}
                  </span>
                )}

                <button
                  type="button"
                  onClick={dismiss}
                  className="min-h-[36px] px-3 text-xs font-semibold text-[#5A6870] hover:text-[#111B20] underline underline-offset-2 dark:text-[#93A0A6] dark:hover:text-[#E8E8DE]"
                >
                  Dismiss for now
                </button>
              </div>
            </div>
          </div>
        </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
