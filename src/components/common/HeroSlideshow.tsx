import React, { useEffect, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { ChevronLeft, ChevronRight, Pause, Play } from 'lucide-react';
import stageImg from '../../assets/images/hero_medical_quiz_stage_1797435807489.jpg';
import buzzerImg from '../../assets/images/quiz_buzzer_showdown_1797435862468.jpg';
import diagnosticsImg from '../../assets/images/clinical_diagnostics_projection_1797435864372.jpg';
import teamImg from '../../assets/images/clinical_team_competition_1797435815000.jpg';
import trophyImg from '../../assets/images/medical_trophy_stage_1797435865986.jpg';

interface SlideItem {
  id: string;
  src: string;
  alt: string;
  kicker: string;
  title: string;
  caption: string;
}

const HERO_SLIDES: SlideItem[] = [
  {
    id: 'stage',
    src: stageImg,
    alt: 'Medical students seated in an auditorium during a national medical quiz championship stage finale',
    kicker: 'National Council Finale Stage',
    title: 'One Host. One Clock. Every Campus Synced.',
    caption:
      'Questions release simultaneously across every participant device as the Quiz Master advances rounds live.',
  },
  {
    id: 'buzzer',
    src: buzzerImg,
    alt: 'Medical students in white clinical coats poised over illuminated quiz buzzers',
    kicker: 'High-Speed Clinical Buzzer',
    title: 'Precision Meets Split-Second Recall',
    caption:
      'Server-verified response timers capture accuracy and reaction speed down to the millisecond.',
  },
  {
    id: 'diagnostics',
    src: diagnosticsImg,
    alt: 'Modern auditorium projection showing glowing teal cardiac ECG waveforms and radiological anatomy',
    kicker: 'Visual Diagnostic Rounds',
    title: 'Built for Real Clinical Case Vignettes',
    caption:
      'From ECG strips and neuroimaging to rapid-fire pharmacology across national and state rounds.',
  },
  {
    id: 'team',
    src: teamImg,
    alt: 'Medical students collaborating over clinical case questions in a contemporary atrium',
    kicker: 'Intercollege & State Qualifiers',
    title: 'Compete Across Medical Colleges Nationwide',
    caption:
      'Seamless registration, official IMA MSN Participant IDs, and transparent college-wise standings.',
  },
  {
    id: 'trophy',
    src: trophyImg,
    alt: 'National championship trophy illuminated on an architectural stage podium',
    kicker: 'Verified Merit & Official Honors',
    title: 'Dynamic Live Leaderboards & Certified Results',
    caption:
      'Project live standings mid-quiz or publish admin-verified final scorecards with full answer reviews.',
  },
];

const SLIDE_INTERVAL_MS = 4800;

interface HeroSlideshowProps {
  variant?: 'card' | 'background';
}

export function HeroSlideshow({ variant = 'card' }: HeroSlideshowProps = {}) {
  const [index, setIndex] = useState(0);
  const [paused, setPaused] = useState(false);

  useEffect(() => {
    if (paused) return;
    const timer = window.setInterval(() => {
      setIndex((prev) => (prev + 1) % HERO_SLIDES.length);
    }, SLIDE_INTERVAL_MS);
    return () => window.clearInterval(timer);
  }, [paused]);

  const current = HERO_SLIDES[index];

  const goPrev = () => {
    setIndex((prev) => (prev - 1 + HERO_SLIDES.length) % HERO_SLIDES.length);
  };

  const goNext = () => {
    setIndex((prev) => (prev + 1) % HERO_SLIDES.length);
  };

  if (variant === 'background') {
    return (
      <div
        className="absolute inset-0 overflow-hidden bg-[#091014]"
        aria-roledescription="carousel"
        aria-label="IMA MSN Championship Photography Slideshow"
      >
        <AnimatePresence mode="sync" initial={false}>
          <motion.div
            key={current.id}
            initial={{ opacity: 0, scale: 1.05 }}
            animate={{ opacity: 1, scale: 1 }}
            exit={{ opacity: 0 }}
            transition={{
              opacity: { duration: 0.9, ease: [0.16, 1, 0.3, 1] },
              scale: { duration: 5.2, ease: 'linear' },
            }}
            className="absolute inset-0"
          >
            <img
              src={current.src}
              alt={current.alt}
              referrerPolicy="no-referrer"
              className="h-full w-full object-cover brightness-[0.68] contrast-[1.06] saturate-[0.9]"
            />
          </motion.div>
        </AnimatePresence>

        {/* Darkened multi-stop contrast scrim so hero headline & stats stay effortlessly readable */}
        <div
          className="pointer-events-none absolute inset-0 bg-[#091014]/55"
          aria-hidden="true"
        />
        <div
          className="pointer-events-none absolute inset-0 bg-gradient-to-r from-[#091014]/88 via-[#0B1216]/72 to-[#091014]/52"
          aria-hidden="true"
        />
        <div
          className="pointer-events-none absolute inset-0 bg-gradient-to-t from-[#091014]/85 via-transparent to-[#091014]/45"
          aria-hidden="true"
        />

        {/* Minimal bottom-right slideshow indicator & controls */}
        <div className="absolute bottom-3 right-3 sm:bottom-4 sm:right-6 z-20 flex items-center gap-2">
          <div className="hidden sm:flex items-center gap-1.5 mr-1">
            {HERO_SLIDES.map((slide, i) => (
              <button
                key={slide.id}
                type="button"
                aria-label={`Show slide ${i + 1}: ${slide.kicker}`}
                onClick={() => setIndex(i)}
                className={`h-1.5 rounded-full transition-all ${
                  i === index
                    ? 'w-6 bg-[#B9D96B]'
                    : 'w-2 bg-white/40 hover:bg-white/70'
                }`}
              />
            ))}
          </div>
          <span className="hidden md:inline font-mono text-[11px] text-[#E8E8DE]/75 tabular-nums mr-1">
            0{index + 1}/0{HERO_SLIDES.length}
          </span>
          <button
            type="button"
            onClick={() => setPaused((p) => !p)}
            aria-label={paused ? 'Play background slideshow' : 'Pause background slideshow'}
            className="inline-flex h-8 w-8 items-center justify-center rounded-sm border border-white/20 bg-[#091014]/70 text-[#E8E8DE] backdrop-blur-sm hover:border-[#B9D96B] hover:text-[#B9D96B] transition-colors"
          >
            {paused ? <Play className="h-3.5 w-3.5" /> : <Pause className="h-3.5 w-3.5" />}
          </button>
          <button
            type="button"
            onClick={goPrev}
            aria-label="Previous background slide"
            className="inline-flex h-8 w-8 items-center justify-center rounded-sm border border-white/20 bg-[#091014]/70 text-[#E8E8DE] backdrop-blur-sm hover:border-[#66D6CB] hover:text-[#66D6CB] transition-colors"
          >
            <ChevronLeft className="h-4 w-4" />
          </button>
          <button
            type="button"
            onClick={goNext}
            aria-label="Next background slide"
            className="inline-flex h-8 w-8 items-center justify-center rounded-sm border border-white/20 bg-[#091014]/70 text-[#E8E8DE] backdrop-blur-sm hover:border-[#66D6CB] hover:text-[#66D6CB] transition-colors"
          >
            <ChevronRight className="h-4 w-4" />
          </button>
        </div>
      </div>
    );
  }

  return (
    <div
      className="relative flex h-full min-h-[340px] sm:min-h-[420px] lg:min-h-[480px] w-full flex-col justify-end overflow-hidden rounded-sm border border-[#111B20]/20 dark:border-[#75838A]/35 bg-[#0C1317]"
      onMouseEnter={() => setPaused(true)}
      onMouseLeave={() => setPaused(false)}
      aria-roledescription="carousel"
      aria-label="IMA MSN Live Championship Exhibition Highlights"
    >
      <AnimatePresence mode="sync" initial={false}>
        <motion.div
          key={current.id}
          initial={{ opacity: 0, scale: 1.04 }}
          animate={{ opacity: 1, scale: 1 }}
          exit={{ opacity: 0 }}
          transition={{
            opacity: { duration: 0.65, ease: [0.16, 1, 0.3, 1] },
            scale: { duration: 4.8, ease: 'linear' },
          }}
          className="absolute inset-0"
        >
          <img
            src={current.src}
            alt={current.alt}
            referrerPolicy="no-referrer"
            className="h-full w-full object-cover"
          />
        </motion.div>
      </AnimatePresence>

      {/* Architectural cinema scrim */}
      <div
        className="pointer-events-none absolute inset-0 bg-gradient-to-t from-[#111B20] via-[#111B20]/55 to-[#111B20]/25"
        aria-hidden="true"
      />

      {/* Top exhibition frame bar */}
      <div className="relative z-10 flex items-center justify-between px-5 pt-4 sm:px-6 sm:pt-5">
        <span className="text-xs font-semibold text-[#B9D96B] tabular-nums">
          <span className="font-mono">0{index + 1}/0{HERO_SLIDES.length}</span> · {current.kicker}
        </span>

        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => setPaused((p) => !p)}
            aria-label={paused ? 'Play slideshow' : 'Pause slideshow'}
            className="inline-flex h-9 w-9 items-center justify-center rounded-sm border border-[#75838A]/45 bg-[#111B20]/80 text-[#E8E8DE] hover:border-[#66D6CB] transition-colors"
          >
            {paused ? <Play className="h-3.5 w-3.5" /> : <Pause className="h-3.5 w-3.5" />}
          </button>
          <button
            type="button"
            onClick={goPrev}
            aria-label="Previous slide"
            className="inline-flex h-9 w-9 items-center justify-center rounded-sm border border-[#75838A]/45 bg-[#111B20]/80 text-[#E8E8DE] hover:border-[#66D6CB] transition-colors"
          >
            <ChevronLeft className="h-4 w-4" />
          </button>
          <button
            type="button"
            onClick={goNext}
            aria-label="Next slide"
            className="inline-flex h-9 w-9 items-center justify-center rounded-sm border border-[#75838A]/45 bg-[#111B20]/80 text-[#E8E8DE] hover:border-[#66D6CB] transition-colors"
          >
            <ChevronRight className="h-4 w-4" />
          </button>
        </div>
      </div>

      {/* Bottom caption & progress selector strip */}
      <div className="relative z-10 mt-auto p-5 sm:p-6 space-y-4">
        <AnimatePresence mode="wait">
          <motion.div
            key={current.id}
            initial={{ opacity: 0, y: 10 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -6 }}
            transition={{ duration: 0.3, ease: [0.16, 1, 0.3, 1] }}
            className="space-y-1.5 max-w-xl"
          >
            <p className="text-xs font-semibold text-[#66D6CB]">
              {current.kicker}
            </p>
            <h3 className="type-section-title text-[#E8E8DE]">
              {current.title}
            </h3>
            <p className="text-sm leading-relaxed text-[#E8E8DE]/85 max-w-[60ch]">{current.caption}</p>
          </motion.div>
        </AnimatePresence>

        <div
          className="grid grid-cols-5 gap-2 pt-1"
          role="tablist"
          aria-label="Choose exhibition frame"
        >
          {HERO_SLIDES.map((slide, i) => {
            const isActive = i === index;
            return (
              <button
                key={slide.id}
                type="button"
                role="tab"
                aria-selected={isActive}
                aria-label={`Slide ${i + 1}: ${slide.kicker}`}
                onClick={() => setIndex(i)}
                className="group relative flex flex-col gap-1.5 rounded-sm focus-visible:outline-2 focus-visible:outline-[#66D6CB]"
              >
                <div
                  className={`relative h-9 sm:h-11 w-full overflow-hidden rounded-sm border transition-all ${
                    isActive
                      ? 'border-[#B9D96B] opacity-100'
                      : 'border-[#75838A]/35 opacity-60 hover:opacity-90'
                  }`}
                >
                  <img
                    src={slide.src}
                    alt=""
                    referrerPolicy="no-referrer"
                    className="h-full w-full object-cover"
                  />
                </div>
                <span className="h-[2px] w-full overflow-hidden bg-[#75838A]/30">
                  {isActive && (
                    <motion.span
                      key={`${current.id}-${paused ? 'paused' : 'play'}`}
                      initial={{ scaleX: 0 }}
                      animate={{ scaleX: paused ? 0.45 : 1 }}
                      transition={{
                        duration: paused ? 0.2 : SLIDE_INTERVAL_MS / 1000,
                        ease: 'linear',
                      }}
                      style={{ transformOrigin: 'left center' }}
                      className="block h-full w-full bg-[#B9D96B]"
                    />
                  )}
                  {!isActive && i < index && (
                    <span className="block h-full w-full bg-[#66D6CB]/75" />
                  )}
                </span>
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
}
