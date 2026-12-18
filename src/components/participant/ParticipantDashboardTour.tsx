import React, { useCallback, useEffect, useState } from 'react';
import { ChevronLeft, ChevronRight, Compass, X } from 'lucide-react';
import {
  DASHBOARD_TOUR_STEPS,
  computePopoverPosition,
  resolveNextAvailableStepIndex,
} from '../../../shared/tour';

interface ParticipantDashboardTourProps {
  open: boolean;
  onComplete: () => Promise<void> | void;
  onSkip: () => Promise<void> | void;
}

interface RectBox {
  top: number;
  bottom: number;
  left: number;
  width: number;
  height: number;
}

export function ParticipantDashboardTour({
  open,
  onComplete,
  onSkip,
}: ParticipantDashboardTourProps) {
  const [stepIndex, setStepIndex] = useState(0);
  const [targetRect, setTargetRect] = useState<RectBox | null>(null);
  const [viewport, setViewport] = useState(() => ({
    width: typeof window !== 'undefined' ? window.innerWidth : 1280,
    height: typeof window !== 'undefined' ? window.innerHeight : 800,
  }));

  const isTargetPresent = useCallback((selector: string): boolean => {
    if (typeof document === 'undefined') return false;
    return Boolean(document.querySelector(selector));
  }, []);

  const syncStepGeometry = useCallback(
    (idx: number, shouldScroll: boolean) => {
      if (typeof window === 'undefined' || typeof document === 'undefined') return;
      const vw = window.innerWidth;
      const vh = window.innerHeight;
      setViewport({ width: vw, height: vh });

      const step = DASHBOARD_TOUR_STEPS[idx];
      if (!step) return;
      const el = document.querySelector(step.selector) as HTMLElement | null;
      if (!el) {
        setTargetRect(null);
        return;
      }

      if (shouldScroll) {
        el.scrollIntoView({ behavior: 'smooth', block: 'center', inline: 'nearest' });
      }
      const rect = el.getBoundingClientRect();
      const top = Math.max(8, rect.top - 6);
      const height = Math.min(vh - 16, rect.height + 12);
      setTargetRect({
        top,
        bottom: Math.min(vh - 8, rect.bottom + 6),
        left: Math.max(8, rect.left - 6),
        width: Math.min(vw - 16, rect.width + 12),
        height,
      });
    },
    []
  );

  useEffect(() => {
    if (!open) return;
    const firstValid = resolveNextAvailableStepIndex(
      DASHBOARD_TOUR_STEPS,
      0,
      1,
      isTargetPresent
    );
    if (firstValid === null) {
      void onComplete();
      return;
    }
    setStepIndex(firstValid);
  }, [open, isTargetPresent, onComplete]);

  useEffect(() => {
    if (!open) return;
    syncStepGeometry(stepIndex, true);
    const timer = window.setTimeout(() => syncStepGeometry(stepIndex, false), 260);
    const onResizeOrScroll = () => syncStepGeometry(stepIndex, false);
    window.addEventListener('resize', onResizeOrScroll);
    window.addEventListener('scroll', onResizeOrScroll, true);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener('resize', onResizeOrScroll);
      window.removeEventListener('scroll', onResizeOrScroll, true);
    };
  }, [open, stepIndex, syncStepGeometry]);

  const handleNext = useCallback(() => {
    const nextIdx = resolveNextAvailableStepIndex(
      DASHBOARD_TOUR_STEPS,
      stepIndex + 1,
      1,
      isTargetPresent
    );
    if (nextIdx === null) {
      void onComplete();
    } else {
      setStepIndex(nextIdx);
    }
  }, [isTargetPresent, onComplete, stepIndex]);

  const handlePrev = useCallback(() => {
    const prevIdx = resolveNextAvailableStepIndex(
      DASHBOARD_TOUR_STEPS,
      stepIndex - 1,
      -1,
      isTargetPresent
    );
    if (prevIdx !== null) {
      setStepIndex(prevIdx);
    }
  }, [isTargetPresent, stepIndex]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        void onSkip();
      } else if (e.key === 'ArrowRight') {
        e.preventDefault();
        handleNext();
      } else if (e.key === 'ArrowLeft') {
        e.preventDefault();
        handlePrev();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [handleNext, handlePrev, onSkip, open]);

  if (!open) return null;
  const activeStep = DASHBOARD_TOUR_STEPS[stepIndex];
  if (!activeStep) return null;

  const isFirstAvailable =
    resolveNextAvailableStepIndex(DASHBOARD_TOUR_STEPS, stepIndex - 1, -1, isTargetPresent) ===
    null;
  const isLastAvailable =
    resolveNextAvailableStepIndex(DASHBOARD_TOUR_STEPS, stepIndex + 1, 1, isTargetPresent) ===
    null;

  const isCompactMobile = viewport.width < 640;
  const pos = computePopoverPosition({
    targetRect,
    viewportWidth: viewport.width,
    viewportHeight: viewport.height,
    popoverWidth: isCompactMobile ? Math.min(360, viewport.width - 24) : 360,
    popoverHeight: 245,
  });

  return (
    <div
      className="fixed inset-0 z-50"
      role="dialog"
      aria-modal="true"
      aria-labelledby="participant-tour-title"
    >
      {/* Dimmed overlay when no rect or spotlight ring around active target */}
      {targetRect ? (
        <div
          aria-hidden="true"
          className="pointer-events-none fixed rounded-sm border-2 border-[#B9D96B] transition-all duration-200"
          style={{
            top: targetRect.top,
            left: targetRect.left,
            width: targetRect.width,
            height: targetRect.height,
            boxShadow: '0 0 0 9999px rgba(9, 15, 18, 0.72)',
          }}
        />
      ) : (
        <div aria-hidden="true" className="fixed inset-0 bg-[#090F12]/75" />
      )}

      {/* Click-outside safe backdrop blocker */}
      <div
        aria-hidden="true"
        className="fixed inset-0"
        onClick={() => void onSkip()}
      />

      {/* High-contrast Popover Card */}
      <div
        onClick={(e) => e.stopPropagation()}
        style={
          isCompactMobile
            ? {
                position: 'fixed',
                left: 12,
                right: 12,
                bottom: 12,
              }
            : {
                position: 'fixed',
                top: pos.top,
                left: pos.left,
                width: 360,
              }
        }
        className="z-10 rounded-sm border border-[#0F766E]/60 dark:border-[#66D6CB]/70 bg-white dark:bg-[#111B20] p-5 text-[#111B20] dark:text-[#E8E8DE] shadow-2xl"
      >
        <div className="flex items-start justify-between gap-2">
          <div className="flex items-center gap-2 font-mono text-[11px] font-bold uppercase tracking-wider text-[#0F766E] dark:text-[#66D6CB]">
            <Compass className="h-4 w-4 text-[#3F6212] dark:text-[#B9D96B]" aria-hidden="true" />
            <span>
              Step {stepIndex + 1} of {DASHBOARD_TOUR_STEPS.length}
            </span>
          </div>
          <button
            type="button"
            onClick={() => void onSkip()}
            aria-label="Skip guided tour"
            className="rounded-sm p-1 text-[#5A6870] dark:text-[#75838A] hover:bg-[#F4F5EF] dark:hover:bg-[#172329] hover:text-[#111B20] dark:hover:text-[#E8E8DE]"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        <h3
          id="participant-tour-title"
          className="mt-2 font-display text-xl font-bold uppercase text-[#111B20] dark:text-[#E8E8DE]"
        >
          {activeStep.title}
        </h3>
        <p className="mt-2 text-xs leading-relaxed text-[#3E4D54] dark:text-[#E8E8DE]/85">
          {activeStep.description}
        </p>

        <div className="mt-5 flex items-center justify-between gap-2 border-t border-[#111B20]/12 dark:border-[#75838A]/25 pt-3.5">
          <button
            type="button"
            onClick={() => void onSkip()}
            className="min-h-[38px] rounded-sm px-2.5 text-xs font-semibold uppercase tracking-wider text-[#5A6870] dark:text-[#75838A] hover:text-[#111B20] dark:hover:text-[#E8E8DE]"
          >
            Skip Tour
          </button>

          <div className="flex items-center gap-2">
            {!isFirstAvailable && (
              <button
                type="button"
                onClick={handlePrev}
                className="inline-flex min-h-[38px] items-center gap-1 rounded-sm border border-[#111B20]/20 dark:border-[#75838A]/45 bg-[#F4F5EF] dark:bg-[#172329] px-3 text-xs font-semibold uppercase tracking-wider text-[#111B20] dark:text-[#E8E8DE] hover:border-[#0F766E] dark:hover:border-[#66D6CB]"
              >
                <ChevronLeft className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Previous</span>
              </button>
            )}
            <button
              type="button"
              onClick={handleNext}
              className="inline-flex min-h-[38px] items-center gap-1 rounded-sm bg-[#B9D96B] px-4 text-xs font-extrabold uppercase tracking-wider text-[#111B20] hover:brightness-105"
            >
              <span>{isLastAvailable ? 'Finish Tour' : 'Next'}</span>
              {!isLastAvailable && <ChevronRight className="h-3.5 w-3.5" aria-hidden="true" />}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
