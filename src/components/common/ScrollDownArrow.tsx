import React, { useEffect, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { ArrowDown } from 'lucide-react';

interface ScrollDownArrowProps {
  /** Hide when an active distraction-free examination is running */
  hidden?: boolean;
}

/**
 * Subtle floating indicator shown whenever substantial content lies below
 * the current viewport. Clicking smoothly scrolls to the bottom of the page
 * so visitors and participants immediately realize more content awaits below.
 */
export function ScrollDownArrow({ hidden = false }: ScrollDownArrowProps) {
  const [show, setShow] = useState(false);

  useEffect(() => {
    if (hidden) {
      setShow(false);
      return;
    }

    const evaluate = () => {
      if (typeof window === 'undefined' || typeof document === 'undefined') return;
      const modalOpen = Boolean(document.querySelector('[role="dialog"][aria-modal="true"]'));
      if (modalOpen) {
        setShow(false);
        return;
      }

      const scrollTop = window.scrollY || document.documentElement.scrollTop || 0;
      const viewportHeight = window.innerHeight || document.documentElement.clientHeight || 0;
      const docHeight = Math.max(
        document.body?.scrollHeight ?? 0,
        document.documentElement?.scrollHeight ?? 0
      );

      const remainingBelow = docHeight - (scrollTop + viewportHeight);
      const isScrollablePage = docHeight > viewportHeight + 220;

      // Keep visible when scrollable content remains meaningfully below (both at top and while scrolling down)
      setShow(isScrollablePage && remainingBelow > 160);
    };

    let rafId: number | null = null;
    const scheduleEvaluate = () => {
      if (rafId !== null) return;
      rafId = window.requestAnimationFrame(() => {
        rafId = null;
        evaluate();
      });
    };

    evaluate();
    const timer = window.setTimeout(evaluate, 400);
    window.addEventListener('scroll', scheduleEvaluate, { passive: true });
    window.addEventListener('resize', scheduleEvaluate, { passive: true });

    const observer = new MutationObserver(scheduleEvaluate);
    observer.observe(document.body, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ['role', 'aria-modal'],
    });

    return () => {
      window.clearTimeout(timer);
      if (rafId !== null) {
        window.cancelAnimationFrame(rafId);
      }
      window.removeEventListener('scroll', scheduleEvaluate);
      window.removeEventListener('resize', scheduleEvaluate);
      observer.disconnect();
    };
  }, [hidden]);

  const handleScrollToBottom = () => {
    const targetTop = Math.max(
      document.body?.scrollHeight ?? 0,
      document.documentElement?.scrollHeight ?? 0
    );
    window.scrollTo({ top: targetTop, behavior: 'smooth' });
  };

  return (
    <AnimatePresence>
      {show && (
        <motion.button
          type="button"
          key="scroll-down-arrow"
          initial={{ opacity: 0, y: 12, scale: 0.92 }}
          animate={{ opacity: 1, y: 0, scale: 1 }}
          exit={{ opacity: 0, y: 10, scale: 0.92 }}
          transition={{ duration: 0.22, ease: [0.16, 1, 0.3, 1] }}
          onClick={handleScrollToBottom}
          aria-label="Scroll to bottom of page"
          title="More below — scroll to bottom"
          className="fixed bottom-5 right-5 z-30 inline-flex items-center gap-1.5 rounded-full border border-[#0F766E]/45 bg-white/95 px-3.5 py-2.5 text-xs font-semibold text-[#111B20] shadow-lg backdrop-blur-sm hover:border-[#0F766E] hover:bg-[#EAECE4] active:scale-95 transition-colors dark:border-[#66D6CB]/50 dark:bg-[#172329]/95 dark:text-[#E8E8DE] dark:hover:border-[#B9D96B] dark:hover:bg-[#1D2B33]"
        >
          <span className="hidden sm:inline">More below</span>
          <motion.span
            aria-hidden="true"
            animate={{ y: [0, 3, 0] }}
            transition={{ duration: 1.6, repeat: Infinity, ease: 'easeInOut' }}
            className="inline-flex text-[#0F766E] dark:text-[#B9D96B]"
          >
            <ArrowDown className="h-4 w-4" />
          </motion.span>
        </motion.button>
      )}
    </AnimatePresence>
  );
}
