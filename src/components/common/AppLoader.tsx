import React from 'react';
import { motion } from 'motion/react';
import { BRANDING_CONFIG } from '../../config/branding';

interface AppBootSplashProps {
  visible: boolean;
}

/**
 * Full-screen National Council medical-arena boot splash with counter-rotating
 * orbital telemetry rings, dual-tone ECG waveform, and smooth curtain exit.
 */
export function AppBootSplash({ visible }: AppBootSplashProps) {
  if (!visible) return null;

  return (
    <motion.div
      initial={{ opacity: 1 }}
      exit={{ opacity: 0, scale: 1.02, transition: { duration: 0.36, ease: [0.16, 1, 0.3, 1] } }}
      className="fixed inset-0 z-50 flex flex-col items-center justify-center overflow-hidden bg-[#05111a] px-6 text-white"
      role="status"
      aria-live="polite"
      aria-label="Loading IMA MSN Quiz Platform"
    >
      {/* Multi-hue atmospheric championship glow */}
      <div
        className="pointer-events-none absolute inset-0"
        style={{
          background:
            'radial-gradient(circle at 30% 25%, rgba(20, 184, 166, 0.24) 0%, transparent 50%), radial-gradient(circle at 72% 70%, rgba(37, 99, 235, 0.2) 0%, transparent 52%), radial-gradient(circle at 50% 45%, rgba(245, 158, 11, 0.12) 0%, transparent 45%)',
        }}
        aria-hidden="true"
      />
      <div className="arena-grid-bg pointer-events-none absolute inset-0 opacity-35" aria-hidden="true" />

      <motion.div
        initial={{ opacity: 0, scale: 0.92, y: 10 }}
        animate={{ opacity: 1, scale: 1, y: 0 }}
        transition={{ duration: 0.42, ease: [0.16, 1, 0.3, 1] }}
        className="relative flex flex-col items-center text-center"
      >
        {/* Triple orbital ring emblem */}
        <div className="relative flex h-28 w-28 items-center justify-center">
          <motion.span
            animate={{ rotate: 360 }}
            transition={{ duration: 2.2, repeat: Infinity, ease: 'linear' }}
            className="absolute inset-0 rounded-full border-2 border-teal-400/20 border-t-teal-300 border-r-amber-400"
            aria-hidden="true"
          />
          <motion.span
            animate={{ rotate: -360 }}
            transition={{ duration: 3.1, repeat: Infinity, ease: 'linear' }}
            className="absolute inset-2 rounded-full border-2 border-sky-400/15 border-b-sky-400 border-l-emerald-300"
            aria-hidden="true"
          />
          <motion.span
            animate={{ scale: [1, 1.06, 1], opacity: [0.45, 0.8, 0.45] }}
            transition={{ duration: 2.0, repeat: Infinity, ease: 'easeInOut' }}
            className="absolute inset-4 rounded-full bg-teal-400/15 blur-md"
            aria-hidden="true"
          />
          <img
            src={BRANDING_CONFIG.MSN_LOGO_URL}
            alt="IMA MSN Logo"
            referrerPolicy="no-referrer"
            className="relative h-16 w-16 rounded-full bg-white object-contain p-1 shadow-xl ring-2 ring-white/25"
          />
        </div>

        {/* Continuous dual-layer ECG heartbeat waveform */}
        <div className="mt-7 w-60" aria-hidden="true">
          <svg viewBox="0 0 240 44" className="h-11 w-full overflow-visible">
            <defs>
              <linearGradient id="bootEcgGrad" x1="0%" y1="0%" x2="100%" y2="0%">
                <stop offset="0%" stopColor="#2dd4bf" />
                <stop offset="55%" stopColor="#38bdf8" />
                <stop offset="100%" stopColor="#fbbf24" />
              </linearGradient>
            </defs>
            <path
              d="M0 24 L54 24 L68 24 L76 14 L84 32 L94 4 L104 40 L114 18 L122 24 L164 24 L174 16 L184 24 L240 24"
              fill="none"
              stroke="rgba(56, 189, 248, 0.16)"
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
            <path
              d="M0 24 L54 24 L68 24 L76 14 L84 32 L94 4 L104 40 L114 18 L122 24 L164 24 L174 16 L184 24 L240 24"
              fill="none"
              stroke="url(#bootEcgGrad)"
              strokeWidth="2.8"
              strokeLinecap="round"
              strokeLinejoin="round"
              className="animate-ecg-trace"
            />
          </svg>
        </div>

        <p className="mt-2 font-mono text-[11px] font-semibold tracking-widest text-amber-300/90 uppercase">
          National Championship Arena
        </p>
        <h2 className="mt-1 font-display text-xl font-extrabold tracking-tight text-white sm:text-2xl">
          {BRANDING_CONFIG.eventTitle}
        </h2>
        <p className="mt-1.5 text-xs font-medium text-teal-200/85">
          Synchronizing Live Quiz Engine &amp; Cloud Firestore
        </p>

        {/* Smooth loading progress bar */}
        <div className="mt-5 h-1 w-48 overflow-hidden rounded-full bg-white/10" aria-hidden="true">
          <motion.div
            initial={{ scaleX: 0 }}
            animate={{ scaleX: 1 }}
            transition={{ duration: 0.72, ease: [0.16, 1, 0.3, 1] }}
            style={{ transformOrigin: 'left center' }}
            className="h-full w-full rounded-full bg-gradient-to-r from-teal-400 via-sky-400 to-amber-400"
          />
        </div>
      </motion.div>
    </motion.div>
  );
}

/**
 * Colorful animated pulse & shimmer skeleton loader for async quiz feeds.
 */
export function SectionPulseLoader({
  label = 'Loading quizzes...',
  cards = 3,
}: {
  label?: string;
  cards?: number;
}) {
  return (
    <div className="space-y-4" role="status" aria-live="polite">
      <div className="flex items-center gap-3 text-xs font-semibold text-teal-800">
        <svg viewBox="0 0 64 20" className="h-4 w-12 shrink-0" aria-hidden="true">
          <path
            d="M0 11 L14 11 L19 5 L24 16 L30 2 L36 18 L41 8 L45 11 L64 11"
            fill="none"
            stroke="#0d9488"
            strokeWidth="2.2"
            strokeLinecap="round"
            strokeLinejoin="round"
            className="animate-ecg-trace"
          />
        </svg>
        <span>{label}</span>
      </div>

      <div className="grid grid-cols-1 gap-5 md:grid-cols-2 lg:grid-cols-3">
        {Array.from({ length: cards }).map((_, idx) => (
          <div
            key={idx}
            className="overflow-hidden rounded-2xl border border-slate-200/90 bg-white"
          >
            <div className="skeleton-shimmer h-36 bg-gradient-to-br from-teal-50 via-sky-50 to-indigo-50" />
            <div className="p-5 space-y-3">
              <div className="skeleton-shimmer h-3 w-28 rounded bg-slate-100" />
              <div className="skeleton-shimmer h-5 w-4/5 rounded bg-slate-100" />
              <div className="skeleton-shimmer h-3.5 w-full rounded bg-slate-100" />
              <div className="skeleton-shimmer h-10 w-full rounded-xl bg-teal-50/80 mt-4" />
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
