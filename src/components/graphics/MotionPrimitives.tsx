import React from 'react';
import { motion } from 'motion/react';

interface MaskedHeadingLineProps {
  children: React.ReactNode;
  delay?: number;
  className?: string;
}

/**
 * Masked upward text reveal for condensed championship display headlines.
 */
export function MaskedHeadingLine({
  children,
  delay = 0,
  className = '',
}: MaskedHeadingLineProps) {
  return (
    <span className="block overflow-hidden">
      <motion.span
        initial={{ y: '105%', opacity: 0 }}
        animate={{ y: '0%', opacity: 1 }}
        transition={{ duration: 0.65, delay, ease: [0.16, 1, 0.3, 1] }}
        className={`block ${className}`}
      >
        {children}
      </motion.span>
    </span>
  );
}

interface EditorialSectionHeaderProps {
  identifier: string; // e.g. "01 / THE ARENA"
  title: string;
  subtitle?: string;
  tone?: 'dark' | 'ivory';
  action?: React.ReactNode;
}

export function EditorialSectionHeader({
  identifier,
  title,
  subtitle,
  tone = 'dark',
  action,
}: EditorialSectionHeaderProps) {
  const isIvory = tone === 'ivory';

  return (
    <div
      className={`flex flex-col gap-4 border-b pb-6 sm:flex-row sm:items-end sm:justify-between ${
        isIvory
          ? 'border-[#111B20]/20'
          : 'border-[#111B20]/15 dark:border-[#75838A]/25'
      }`}
    >
      <div className="space-y-2 max-w-2xl">
        <motion.div
          initial={{ opacity: 0, x: -16 }}
          whileInView={{ opacity: 1, x: 0 }}
          viewport={{ once: true, amount: 0.3 }}
          transition={{ duration: 0.45, ease: [0.16, 1, 0.3, 1] }}
          className="flex items-center gap-3"
        >
          <span
            className={`font-mono text-xs font-bold tracking-[0.2em] uppercase ${
              isIvory ? 'text-[#111B20]' : 'text-[#0F766E] dark:text-[#66D6CB]'
            }`}
          >
            {identifier}
          </span>
          <span
            aria-hidden="true"
            className={`h-[1px] w-10 ${
              isIvory ? 'bg-[#111B20]/30' : 'bg-[#0F766E]/45 dark:bg-[#66D6CB]/50'
            }`}
          />
        </motion.div>

        <motion.h2
          initial={{ opacity: 0, y: 14 }}
          whileInView={{ opacity: 1, y: 0 }}
          viewport={{ once: true, amount: 0.3 }}
          transition={{ duration: 0.5, delay: 0.05, ease: [0.16, 1, 0.3, 1] }}
          className={`font-display text-4xl font-extrabold tracking-tight uppercase sm:text-5xl ${
            isIvory ? 'text-[#111B20]' : 'text-[#111B20] dark:text-[#E8E8DE]'
          }`}
        >
          {title}
        </motion.h2>

        {subtitle && (
          <p
            className={`text-sm leading-relaxed ${
              isIvory ? 'text-[#111B20]/75' : 'text-[#3E4D54] dark:text-[#E8E8DE]/75'
            }`}
          >
            {subtitle}
          </p>
        )}
      </div>

      {action && <div className="shrink-0">{action}</div>}
    </div>
  );
}

interface ExpandingImageRevealProps {
  src: string;
  alt: string;
  className?: string;
  aspectClass?: string;
  caption?: string;
}

export function ExpandingImageReveal({
  src,
  alt,
  className = '',
  aspectClass = 'aspect-[16/10]',
  caption,
}: ExpandingImageRevealProps) {
  return (
    <motion.figure
      initial={{ opacity: 0, clipPath: 'inset(12% 0% 12% 0%)' }}
      whileInView={{ opacity: 1, clipPath: 'inset(0% 0% 0% 0%)' }}
      viewport={{ once: true, amount: 0.25 }}
      transition={{ duration: 0.72, ease: [0.16, 1, 0.3, 1] }}
      className={`group relative overflow-hidden border border-[#111B20]/15 bg-[#EAECE4] dark:border-[#75838A]/30 dark:bg-[#0D1519] ${className}`}
    >
      <div className={`relative overflow-hidden ${aspectClass}`}>
        <img
          src={src}
          alt={alt}
          loading="lazy"
          className="h-full w-full object-cover object-center transition-transform duration-700 group-hover:scale-[1.03]"
        />
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 bg-gradient-to-t from-[#111B20]/65 via-transparent to-transparent"
        />
      </div>
      {caption && (
        <figcaption className="border-t border-[#111B20]/15 bg-white px-4 py-2.5 font-mono text-[11px] tracking-wider uppercase text-[#111B20]/80 dark:border-[#75838A]/25 dark:bg-[#111B20] dark:text-[#E8E8DE]/80">
          {caption}
        </figcaption>
      )}
    </motion.figure>
  );
}
