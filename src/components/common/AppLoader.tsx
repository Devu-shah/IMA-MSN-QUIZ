import React from 'react';
import { motion } from 'motion/react';
import { BRANDING_CONFIG } from '../../config/branding';

interface AppBootSplashProps {
  visible: boolean;
}

export function AppBootSplash({ visible }: AppBootSplashProps) {
  if (!visible) return null;

  return (
    <motion.div
      initial={{ opacity: 1 }}
      exit={{ opacity: 0, transition: { duration: 0.34, ease: [0.16, 1, 0.3, 1] } }}
      className="fixed inset-0 z-50 flex flex-col items-center justify-center overflow-hidden bg-[#F4F5EF] px-6 text-[#111B20] dark:bg-[#111B20] dark:text-[#E8E8DE]"
      role="status"
      aria-live="polite"
      aria-label="Loading IMA MSN Quiz Platform"
    >
      <div className="arena-grid-bg pointer-events-none absolute inset-0 opacity-60" aria-hidden="true" />

      <motion.div
        initial={{ opacity: 0, y: 10 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.38, ease: [0.16, 1, 0.3, 1] }}
        className="relative flex flex-col items-center text-center"
      >
        <div className="relative flex h-24 w-24 items-center justify-center">
          <motion.span
            animate={{ rotate: 360 }}
            transition={{ duration: 2.6, repeat: Infinity, ease: 'linear' }}
            className="absolute inset-0 rounded-full border border-[#0F766E]/25 border-t-[#0F766E] border-r-[#B9D96B] dark:border-[#66D6CB]/25 dark:border-t-[#66D6CB] dark:border-r-[#B9D96B]"
            aria-hidden="true"
          />
          <motion.span
            animate={{ rotate: -360 }}
            transition={{ duration: 4.2, repeat: Infinity, ease: 'linear' }}
            className="absolute inset-2.5 rounded-full border border-[#111B20]/15 border-b-[#0F766E] dark:border-[#75838A]/25 dark:border-b-[#66D6CB]"
            aria-hidden="true"
          />
          <img
            src={BRANDING_CONFIG.MSN_LOGO_URL}
            alt="IMA MSN Logo"
            referrerPolicy="no-referrer"
            className="relative h-12 w-12 bg-[#FFFFFF] dark:bg-[#E8E8DE] object-contain p-1 border border-[#111B20]/10 dark:border-transparent"
          />
        </div>

        <p className="mt-6 font-mono text-[11px] font-semibold tracking-[0.22em] text-[#3F6212] dark:text-[#B9D96B] uppercase">
          National Medical Quiz Championship
        </p>
        <h2 className="mt-1 font-display text-2xl font-extrabold tracking-wide text-[#111B20] dark:text-[#E8E8DE] uppercase sm:text-3xl">
          {BRANDING_CONFIG.eventTitle}
        </h2>
        <p className="mt-1.5 font-mono text-[11px] text-[#5A6870] dark:text-[#75838A]">
          Synchronizing Live Arena &amp; Cloud Firestore
        </p>

        <div className="mt-5 h-[2px] w-48 overflow-hidden bg-[#111B20]/15 dark:bg-[#75838A]/20" aria-hidden="true">
          <motion.div
            initial={{ scaleX: 0 }}
            animate={{ scaleX: 1 }}
            transition={{ duration: 0.6, ease: [0.16, 1, 0.3, 1] }}
            style={{ transformOrigin: 'left center' }}
            className="h-full w-full bg-gradient-to-r from-[#0F766E] to-[#B9D96B] dark:from-[#66D6CB] dark:to-[#B9D96B]"
          />
        </div>
      </motion.div>
    </motion.div>
  );
}

export function SectionPulseLoader({
  label = 'Loading quizzes...',
  cards = 3,
}: {
  label?: string;
  cards?: number;
}) {
  return (
    <div className="space-y-4" role="status" aria-live="polite">
      <div className="flex items-center gap-3 font-mono text-xs font-semibold tracking-wider uppercase text-[#0F766E] dark:text-[#66D6CB]">
        <span className="h-2 w-2 bg-[#3F6212] dark:bg-[#B9D96B]" aria-hidden="true" />
        <span>{label}</span>
      </div>

      <div className="grid grid-cols-1 gap-5 md:grid-cols-2 lg:grid-cols-3">
        {Array.from({ length: cards }).map((_, idx) => (
          <div
            key={idx}
            className="overflow-hidden border border-[#111B20]/15 bg-white dark:border-[#75838A]/25 dark:bg-[#172329]"
          >
            <div className="skeleton-shimmer h-36 bg-[#EAECE4] dark:bg-[#0D1519]" />
            <div className="p-5 space-y-3">
              <div className="skeleton-shimmer h-3 w-28 bg-[#111B20]/10 dark:bg-[#75838A]/20" />
              <div className="skeleton-shimmer h-5 w-4/5 bg-[#111B20]/10 dark:bg-[#75838A]/20" />
              <div className="skeleton-shimmer h-3.5 w-full bg-[#111B20]/8 dark:bg-[#75838A]/15" />
              <div className="skeleton-shimmer h-10 w-full bg-[#0F766E]/10 dark:bg-[#66D6CB]/10 mt-4" />
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
