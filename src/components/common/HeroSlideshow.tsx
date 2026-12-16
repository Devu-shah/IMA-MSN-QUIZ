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
  kickerColor: string;
  accentBarClass: string;
  title: string;
  caption: string;
}

const HERO_SLIDES: SlideItem[] = [
  {
    id: 'stage',
    src: stageImg,
    alt: 'Medical students seated in an auditorium during a national medical quiz championship stage finale',
    kicker: 'National Council Finale Stage',
    kickerColor: 'text-teal-300',
    accentBarClass: 'bg-gradient-to-r from-teal-400 to-cyan-300',
    title: 'One Host. One Clock. Every Campus Synced.',
    caption:
      'Questions release simultaneously across every participant device as the Quiz Master advances rounds live.',
  },
  {
    id: 'buzzer',
    src: buzzerImg,
    alt: 'Medical students in white clinical coats poised over illuminated quiz buzzers',
    kicker: 'High-Speed Clinical Buzzer',
    kickerColor: 'text-rose-300',
    accentBarClass: 'bg-gradient-to-r from-rose-400 to-amber-300',
    title: 'Precision Meets Split-Second Recall',
    caption:
      'Server-verified response timers capture accuracy and reaction speed down to the millisecond.',
  },
  {
    id: 'diagnostics',
    src: diagnosticsImg,
    alt: 'Modern auditorium projection showing glowing teal cardiac ECG waveforms and radiological anatomy',
    kicker: 'Visual Diagnostic Rounds',
    kickerColor: 'text-sky-300',
    accentBarClass: 'bg-gradient-to-r from-sky-400 to-indigo-400',
    title: 'Built for Real Clinical Case Vignettes',
    caption:
      'From ECG strips and neuroimaging to rapid-fire pharmacology across national and state rounds.',
  },
  {
    id: 'team',
    src: teamImg,
    alt: 'Medical students collaborating over clinical case questions in a contemporary atrium',
    kicker: 'Intercollege & State Qualifiers',
    kickerColor: 'text-emerald-300',
    accentBarClass: 'bg-gradient-to-r from-emerald-400 to-teal-300',
    title: 'Compete Across Medical Colleges Nationwide',
    caption:
      'Seamless registration, official IMA MSN Participant IDs, and transparent college-wise standings.',
  },
  {
    id: 'trophy',
    src: trophyImg,
    alt: 'National championship trophy illuminated on an architectural stage podium',
    kicker: 'Verified Merit & Official Honors',
    kickerColor: 'text-amber-300',
    accentBarClass: 'bg-gradient-to-r from-amber-400 to-orange-400',
    title: 'Dynamic Live Leaderboards & Certified Results',
    caption:
      'Project live standings mid-quiz or publish admin-verified final scorecards with full answer reviews.',
  },
];

const SLIDE_INTERVAL_MS = 4800;

export function HeroSlideshow() {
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

  return (
    <div
      className="relative flex h-full min-h-[360px] sm:min-h-[430px] lg:min-h-[500px] w-full flex-col justify-end overflow-hidden rounded-2xl border border-white/15 bg-[#071522] shadow-2xl shadow-black/40"
      onMouseEnter={() => setPaused(true)}
      onMouseLeave={() => setPaused(false)}
      aria-roledescription="carousel"
      aria-label="IMA MSN Live Quiz Highlights"
    >
      <AnimatePresence mode="sync" initial={false}>
        <motion.div
          key={current.id}
          initial={{ opacity: 0, scale: 1.06 }}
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

      {/* Rich cinema scrim + subtle teal/amber corner highlight */}
      <div
        className="pointer-events-none absolute inset-0 bg-gradient-to-t from-[#05101a]/95 via-[#071828]/45 to-[#06131f]/25"
        aria-hidden="true"
      />

      {/* Top slide index & playback controls */}
      <div className="relative z-10 flex items-center justify-between px-5 pt-4 sm:px-6 sm:pt-5">
        <span className="font-mono text-xs font-semibold tracking-wider text-amber-300 tabular-nums">
          0{index + 1} / 0{HERO_SLIDES.length} · {current.kicker}
        </span>

        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => setPaused((p) => !p)}
            aria-label={paused ? 'Play slideshow' : 'Pause slideshow'}
            className="inline-flex h-9 w-9 items-center justify-center rounded-lg border border-white/15 bg-slate-950/60 text-white backdrop-blur-md hover:bg-slate-900/90 transition-colors focus-visible:outline-2 focus-visible:outline-teal-300"
          >
            {paused ? <Play className="h-3.5 w-3.5" /> : <Pause className="h-3.5 w-3.5" />}
          </button>
          <button
            type="button"
            onClick={goPrev}
            aria-label="Previous slide"
            className="inline-flex h-9 w-9 items-center justify-center rounded-lg border border-white/15 bg-slate-950/60 text-white backdrop-blur-md hover:bg-slate-900/90 transition-colors focus-visible:outline-2 focus-visible:outline-teal-300"
          >
            <ChevronLeft className="h-4 w-4" />
          </button>
          <button
            type="button"
            onClick={goNext}
            aria-label="Next slide"
            className="inline-flex h-9 w-9 items-center justify-center rounded-lg border border-white/15 bg-slate-950/60 text-white backdrop-blur-md hover:bg-slate-900/90 transition-colors focus-visible:outline-2 focus-visible:outline-teal-300"
          >
            <ChevronRight className="h-4 w-4" />
          </button>
        </div>
      </div>

      {/* Bottom editorial caption + colorful progress selectors */}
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
            <p className={`text-xs font-bold tracking-wide ${current.kickerColor}`}>
              {current.kicker}
            </p>
            <h2 className="font-display text-xl font-extrabold tracking-tight text-white sm:text-2xl">
              {current.title}
            </h2>
            <p className="text-xs leading-relaxed text-slate-200 sm:text-sm">{current.caption}</p>
          </motion.div>
        </AnimatePresence>

        {/* Interactive multi-slide thumbnail bar */}
        <div
          className="grid grid-cols-5 gap-2.5 pt-1"
          role="tablist"
          aria-label="Choose slideshow highlight"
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
                className="group relative flex flex-col gap-1.5 focus-visible:outline-2 focus-visible:outline-teal-300 rounded"
              >
                <div
                  className={`relative h-9 sm:h-11 w-full overflow-hidden rounded-lg border transition-all ${
                    isActive
                      ? 'border-amber-300 ring-1 ring-amber-300/60 opacity-100 scale-[1.02]'
                      : 'border-white/20 opacity-60 hover:opacity-90'
                  }`}
                >
                  <img
                    src={slide.src}
                    alt=""
                    referrerPolicy="no-referrer"
                    className="h-full w-full object-cover"
                  />
                </div>
                <span className="h-1 w-full overflow-hidden rounded-full bg-white/20">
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
                      className={`block h-full w-full ${slide.accentBarClass}`}
                    />
                  )}
                  {!isActive && i < index && (
                    <span className="block h-full w-full bg-white/70" />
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
