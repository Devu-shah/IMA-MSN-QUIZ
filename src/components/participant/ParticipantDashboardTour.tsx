import React, { useCallback, useEffect, useState } from 'react';
import { ChevronLeft, ChevronRight, Compass, X } from 'lucide-react';
import {
  DASHBOARD_TOUR_STEPS,
  computePopoverPosition,
  type DashboardTourStep,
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

function isElementVisible(el: HTMLElement | null): el is HTMLElement {
  if (!el) return false;
  const style = window.getComputedStyle(el);
  if (style.display === 'none' || style.visibility === 'hidden') return false;
  const rect = el.getBoundingClientRect();
  return rect.width > 0 && rect.height > 0;
}

export function ParticipantDashboardTour({
  open,
  onComplete,
  onSkip,
}: ParticipantDashboardTourProps) {
  const [orderedSteps, setOrderedSteps] = useState<DashboardTourStep[]>([]);
  const [stepIndex, setStepIndex] = useState(0);
  const [targetRect, setTargetRect] = useState<RectBox | null>(null);
  const [viewport, setViewport] = useState(() => ({
    width: typeof window !== 'undefined' ? window.innerWidth : 1280,
    height: typeof window !== 'undefined' ? window.innerHeight : 800,
  }));

  const syncStepGeometry = useCallback(
    (steps: DashboardTourStep[], idx: number, shouldScroll: boolean) => {
      if (typeof window === 'undefined' || typeof document === 'undefined') return;
      const vw = window.innerWidth;
      const vh = window.innerHeight;
      setViewport({ width: vw, height: vh });

      const step = steps[idx];
      if (!step) return;
      const el = document.querySelector(step.selector) as HTMLElement | null;
      if (!isElementVisible(el)) {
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

  // Measure and sort all visible targets strictly top-to-bottom on tour open
  useEffect(() => {
    if (!open || typeof window === 'undefined' || typeof document === 'undefined') return;
    const scrollY = window.scrollY || document.documentElement.scrollTop || 0;
    const scrollX = window.scrollX || document.documentElement.scrollLeft || 0;

    const measured = DASHBOARD_TOUR_STEPS.map((step, originalIndex) => {
      const el = document.querySelector(step.selector) as HTMLElement | null;
      if (!isElementVisible(el)) return null;
      const rect = el.getBoundingClientRect();
      const inStickyHeader = Boolean(el.closest('header'));
      return {
        step,
        originalIndex,
        docTop: inStickyHeader ? -1000 : Math.round(rect.top + scrollY),
        docLeft: Math.round(rect.left + scrollX),
      };
    }).filter((entry): entry is NonNullable<typeof entry> => entry !== null);

    measured.sort((a, b) => {
      // Treat items within 24px vertically as same visual band (left -> right)
      if (Math.abs(a.docTop - b.docTop) > 24) return a.docTop - b.docTop;
      return a.docLeft - b.docLeft;
    });

    const nextSteps = measured.map((m) => m.step);
    if (nextSteps.length === 0) {
      void onComplete();
      return;
    }

    setOrderedSteps(nextSteps);
    setStepIndex(0);
  }, [open, onComplete]);

  useEffect(() => {
    if (!open || orderedSteps.length === 0) return;
    syncStepGeometry(orderedSteps, stepIndex, true);
    const t1 = window.setTimeout(() => syncStepGeometry(orderedSteps, stepIndex, false), 260);
    const t2 = window.setTimeout(() => syncStepGeometry(orderedSteps, stepIndex, false), 520);
    const onResizeOrScroll = () => syncStepGeometry(orderedSteps, stepIndex, false);
    window.addEventListener('resize', onResizeOrScroll);
    window.addEventListener('scroll', onResizeOrScroll, true);
    return () => {
      window.clearTimeout(t1);
      window.clearTimeout(t2);
      window.removeEventListener('resize', onResizeOrScroll);
      window.removeEventListener('scroll', onResizeOrScroll, true);
    };
  }, [open, orderedSteps, stepIndex, syncStepGeometry]);

  const handleNext = useCallback(() => {
    if (stepIndex + 1 >= orderedSteps.length) {
      void onComplete();
    } else {
      setStepIndex((i) => i + 1);
    }
  }, [onComplete, orderedSteps.length, stepIndex]);

  const handlePrev = useCallback(() => {
    if (stepIndex > 0) {
      setStepIndex((i) => i - 1);
    }
  }, [stepIndex]);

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

  if (!open || orderedSteps.length === 0) return null;
  const activeStep = orderedSteps[stepIndex];
  if (!activeStep) return null;

  const isFirstAvailable = stepIndex === 0;
  const isLastAvailable = stepIndex === orderedSteps.length - 1;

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
          <div className="flex items-center gap-2 text-xs font-semibold text-[#0F766E] dark:text-[#66D6CB]">
            <Compass className="h-4 w-4 text-[#3F6212] dark:text-[#B9D96B]" aria-hidden="true" />
            <span>
              Step <span className="font-mono tabular-nums">{stepIndex + 1}</span> of{' '}
              <span className="font-mono tabular-nums">{orderedSteps.length}</span>
            </span>
          </div>
          <button
            type="button"
            onClick={() => void onSkip()}
            aria-label="Skip guided tour"
            className="rounded-sm p-1 text-[#5A6870] dark:text-[#93A0A6] hover:bg-[#F4F5EF] dark:hover:bg-[#172329] hover:text-[#111B20] dark:hover:text-[#E8E8DE]"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        <h3
          id="participant-tour-title"
          className="mt-2 type-card-title text-[#111B20] dark:text-[#E8E8DE]"
        >
          {activeStep.title}
        </h3>
        <p className="mt-2 type-secondary text-[#3E4D54] dark:text-[#E8E8DE]/85">
          {activeStep.description}
        </p>

        <div className="mt-5 flex items-center justify-between gap-2 border-t border-[#111B20]/12 dark:border-[#75838A]/25 pt-3.5">
          <button
            type="button"
            onClick={() => void onSkip()}
            className="min-h-[38px] rounded-sm px-2.5 text-sm font-semibold text-[#5A6870] dark:text-[#93A0A6] hover:text-[#111B20] dark:hover:text-[#E8E8DE]"
          >
            Skip Tour
          </button>

          <div className="flex items-center gap-2">
            {!isFirstAvailable && (
              <button
                type="button"
                onClick={handlePrev}
                className="inline-flex min-h-[38px] items-center gap-1 rounded-sm border border-[#111B20]/20 dark:border-[#75838A]/45 bg-[#F4F5EF] dark:bg-[#172329] px-3 text-sm font-semibold text-[#111B20] dark:text-[#E8E8DE] hover:border-[#0F766E] dark:hover:border-[#66D6CB]"
              >
                <ChevronLeft className="h-4 w-4" aria-hidden="true" />
                <span>Previous</span>
              </button>
            )}
            <button
              type="button"
              onClick={handleNext}
              className="inline-flex min-h-[38px] items-center gap-1 rounded-sm bg-[#B9D96B] px-4 text-sm font-bold text-[#111B20] hover:brightness-105"
            >
              <span>{isLastAvailable ? 'Finish Tour' : 'Next'}</span>
              {!isLastAvailable && <ChevronRight className="h-4 w-4" aria-hidden="true" />}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
