import React, { useEffect, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { ArrowRight, CheckCircle2, Flame, RotateCcw, Timer, Trophy, XCircle } from 'lucide-react';

interface WarmupQuestion {
  id: string;
  specialty: string;
  accentText: string;
  stem: string;
  options: string[];
  correctIndex: number;
  pearl: string;
}

const WARMUP_QUESTIONS: WarmupQuestion[] = [
  {
    id: 'cardio-ecg',
    specialty: 'Cardiology · ECG Localization',
    accentText: 'text-rose-300',
    stem: 'A 54-year-old presents with crushing retrosternal chest pain. ECG shows ST-segment elevation in leads II, III, and aVF with reciprocal ST depression in aVL and lead I. Which vessel is most likely occluded?',
    options: [
      'Left Anterior Descending Artery',
      'Right Coronary Artery',
      'Left Circumflex Artery',
      'Posterior Interventricular Vein',
    ],
    correctIndex: 1,
    pearl:
      'ST elevation in II, III, aVF localizes an inferior wall MI. Elevation greater in lead III than lead II plus reciprocal depression in lead I points strongly to the Right Coronary Artery (80–85% of cases).',
  },
  {
    id: 'tox-organophosphate',
    specialty: 'Emergency Pharmacology · Toxicology',
    accentText: 'text-amber-300',
    stem: 'A farmer arrives with pinpoint pupils, bronchorrhea, bradycardia, and muscle fasciculations after pesticide exposure. After securing the airway, which pair targets both muscarinic and nicotinic toxicity?',
    options: [
      'Flumazenil and Naloxone',
      'Atropine and Pralidoxime (2-PAM)',
      'Physostigmine and Deferoxamine',
      'N-Acetylcysteine and Fomepizole',
    ],
    correctIndex: 1,
    pearl:
      'Atropine competitively blocks muscarinic receptors to dry bronchial secretions rapidly, while Pralidoxime regenerates acetylcholinesterase before "aging" occurs to reverse nicotinic weakness.',
  },
  {
    id: 'neuro-weber',
    specialty: 'Neuroanatomy · Brainstem Syndromes',
    accentText: 'text-sky-300',
    stem: 'A patient develops ipsilateral ptosis with a "down and out" pupil-involving oculomotor palsy alongside contralateral spastic hemiparesis of the arm and leg. Where is the lesion located?',
    options: [
      'Lateral Medulla (PICA territory)',
      'Ventral Midbrain (Cerebral Peduncle)',
      'Dorsal Pons (Paramedian branches)',
      'Internal Capsule Genu',
    ],
    correctIndex: 1,
    pearl:
      'Weber syndrome arises from a paramedian ventral midbrain lesion damaging exiting CN III fascicles (ipsilateral down-and-out eye) and the adjacent corticospinal tract in the crus cerebri (contralateral hemiparesis).',
  },
];

const QUESTION_SECONDS = 20;

interface InteractiveQuizSparkProps {
  onEnterArena: () => void;
  actionLabel: string;
}

export function InteractiveQuizSpark({ onEnterArena, actionLabel }: InteractiveQuizSparkProps) {
  const [qIndex, setQIndex] = useState(0);
  const [selectedIdx, setSelectedIdx] = useState<number | null>(null);
  const [secondsLeft, setSecondsLeft] = useState(QUESTION_SECONDS);
  const [score, setScore] = useState(0);
  const [streak, setStreak] = useState(0);
  const [finished, setFinished] = useState(false);

  const current = WARMUP_QUESTIONS[qIndex];
  const answered = selectedIdx !== null || secondsLeft === 0;
  const isCorrect = selectedIdx === current.correctIndex;

  useEffect(() => {
    if (answered || finished) return;
    const timer = window.setInterval(() => {
      setSecondsLeft((prev) => {
        if (prev <= 1) {
          setStreak(0);
          return 0;
        }
        return prev - 1;
      });
    }, 1000);
    return () => window.clearInterval(timer);
  }, [answered, finished, qIndex]);

  const handleSelectOption = (idx: number) => {
    if (answered) return;
    setSelectedIdx(idx);
    if (idx === current.correctIndex) {
      setScore((s) => s + 1);
      setStreak((st) => st + 1);
    } else {
      setStreak(0);
    }
  };

  const handleNext = () => {
    if (qIndex + 1 < WARMUP_QUESTIONS.length) {
      setQIndex((i) => i + 1);
      setSelectedIdx(null);
      setSecondsLeft(QUESTION_SECONDS);
    } else {
      setFinished(true);
    }
  };

  const handleReset = () => {
    setQIndex(0);
    setSelectedIdx(null);
    setSecondsLeft(QUESTION_SECONDS);
    setScore(0);
    setStreak(0);
    setFinished(false);
  };

  const progressRatio = secondsLeft / QUESTION_SECONDS;
  const radius = 22;
  const circumference = 2 * Math.PI * radius;
  const dashOffset = circumference * (1 - progressRatio);
  const timerStroke =
    secondsLeft <= 5 ? '#f43f5e' : secondsLeft <= 10 ? '#f59e0b' : '#2dd4bf';

  return (
    <div className="relative overflow-hidden rounded-3xl border border-slate-800 bg-[#06141f] p-6 sm:p-8 text-white shadow-2xl">
      {/* Vivid arena ambient glow */}
      <div
        className="pointer-events-none absolute inset-0 opacity-75"
        style={{
          background:
            'radial-gradient(circle at 90% 10%, rgba(20, 184, 166, 0.2), transparent 45%), radial-gradient(circle at 10% 90%, rgba(245, 158, 11, 0.14), transparent 45%)',
        }}
        aria-hidden="true"
      />

      <div className="relative z-10 space-y-6">
        {/* Top bar */}
        <div className="flex flex-wrap items-center justify-between gap-4 border-b border-white/10 pb-4">
          <div className="space-y-1">
            <p className="text-xs font-bold tracking-wide text-amber-300">
              Interactive Clinical Buzzer Warm-Up · Format Demo
            </p>
            <h3 className="font-display text-lg font-bold text-white sm:text-xl">
              Test Your Split-Second Recall Right Now
            </h3>
          </div>

          <div className="flex items-center gap-4">
            <div className="flex items-center gap-1.5 font-mono text-xs font-semibold text-amber-300 tabular-nums">
              <Flame className="h-4 w-4 text-amber-400" aria-hidden="true" />
              <span>Streak {streak}</span>
            </div>
            <div className="h-5 w-px bg-white/15" aria-hidden="true" />
            <div className="font-mono text-xs font-semibold text-teal-200 tabular-nums">
              Score {score}/{WARMUP_QUESTIONS.length}
            </div>

            {!finished && (
              <div className="relative flex h-12 w-12 items-center justify-center" aria-label={`${secondsLeft} seconds remaining`}>
                <svg className="h-12 w-12 -rotate-90" viewBox="0 0 52 52">
                  <circle
                    cx="26"
                    cy="26"
                    r={radius}
                    fill="none"
                    stroke="rgba(255,255,255,0.12)"
                    strokeWidth="4"
                  />
                  <motion.circle
                    cx="26"
                    cy="26"
                    r={radius}
                    fill="none"
                    stroke={timerStroke}
                    strokeWidth="4"
                    strokeLinecap="round"
                    strokeDasharray={circumference}
                    animate={{ strokeDashoffset: dashOffset }}
                    transition={{ duration: 0.35, ease: 'easeOut' }}
                  />
                </svg>
                <span className="absolute font-mono text-xs font-bold tabular-nums text-white">
                  {secondsLeft}s
                </span>
              </div>
            )}
          </div>
        </div>

        <AnimatePresence mode="wait">
          {finished ? (
            <motion.div
              key="warmup-done"
              initial={{ opacity: 0, y: 10 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -8 }}
              transition={{ duration: 0.28, ease: [0.16, 1, 0.3, 1] }}
              className="py-6 text-center space-y-5"
            >
              <div className="mx-auto flex h-16 w-16 items-center justify-center rounded-2xl bg-gradient-to-br from-amber-400 to-orange-500 text-slate-950 shadow-lg shadow-amber-500/25">
                <Trophy className="h-8 w-8" aria-hidden="true" />
              </div>

              <div className="space-y-2">
                <p className="font-mono text-xs font-semibold text-teal-300 uppercase tracking-wider">
                  Warm-Up Complete
                </p>
                <h4 className="font-display text-2xl font-extrabold text-white sm:text-3xl">
                  You Scored {score} out of {WARMUP_QUESTIONS.length}
                </h4>
                <p className="mx-auto max-w-lg text-sm text-slate-300">
                  {score === WARMUP_QUESTIONS.length
                    ? 'Clean sweep! Step into the official National Council portal to register for upcoming live championships.'
                    : 'Great warm-up! Official rounds combine speed bonuses, clinical media vignettes, and live college-wide rankings.'}
                </p>
              </div>

              <div className="flex flex-wrap items-center justify-center gap-3 pt-2">
                <button
                  type="button"
                  onClick={onEnterArena}
                  className="inline-flex min-h-[46px] items-center gap-2 rounded-xl bg-gradient-to-r from-teal-500 via-emerald-500 to-cyan-500 px-6 text-sm font-bold text-slate-950 shadow-lg shadow-teal-500/20 hover:brightness-105 transition-all"
                >
                  <span>{actionLabel}</span>
                  <ArrowRight className="h-4 w-4" aria-hidden="true" />
                </button>
                <button
                  type="button"
                  onClick={handleReset}
                  className="inline-flex min-h-[46px] items-center gap-2 rounded-xl border border-white/20 bg-white/5 px-5 text-sm font-semibold text-white hover:bg-white/10 transition-colors"
                >
                  <RotateCcw className="h-4 w-4" aria-hidden="true" />
                  Replay Warm-Up
                </button>
              </div>
            </motion.div>
          ) : (
            <motion.div
              key={current.id}
              initial={{ opacity: 0, y: 12 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -10 }}
              transition={{ duration: 0.25, ease: [0.16, 1, 0.3, 1] }}
              className="space-y-5"
            >
              <div className="flex items-center justify-between text-xs">
                <span className={`font-semibold ${current.accentText}`}>{current.specialty}</span>
                <span className="font-mono text-slate-400 tabular-nums">
                  Case 0{qIndex + 1} / 0{WARMUP_QUESTIONS.length}
                </span>
              </div>

              <p className="font-display text-base font-bold leading-relaxed text-white sm:text-xl">
                {current.stem}
              </p>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                {current.options.map((opt, idx) => {
                  const isRight = idx === current.correctIndex;
                  const isPickedWrong = answered && selectedIdx === idx && !isRight;
                  return (
                    <motion.button
                      key={opt}
                      type="button"
                      disabled={answered}
                      whileHover={answered ? undefined : { y: -2 }}
                      whileTap={answered ? undefined : { scale: 0.985 }}
                      onClick={() => handleSelectOption(idx)}
                      className={`flex min-h-[56px] items-center gap-3 rounded-xl border px-4 py-3 text-left text-xs sm:text-sm font-medium transition-colors ${
                        answered && isRight
                          ? 'border-emerald-400 bg-emerald-500/20 text-emerald-100 font-semibold'
                          : isPickedWrong
                            ? 'border-rose-400 bg-rose-500/20 text-rose-100 font-semibold'
                            : answered
                              ? 'border-white/10 bg-white/5 text-slate-400 opacity-70'
                              : 'border-white/15 bg-white/5 text-slate-100 hover:border-teal-400/70 hover:bg-teal-500/10'
                      }`}
                    >
                      <span
                        className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-lg font-mono text-xs font-bold ${
                          answered && isRight
                            ? 'bg-emerald-400 text-slate-950'
                            : isPickedWrong
                              ? 'bg-rose-400 text-slate-950'
                              : 'bg-white/10 text-teal-200'
                        }`}
                      >
                        {String.fromCharCode(65 + idx)}
                      </span>
                      <span className="flex-1 leading-snug">{opt}</span>
                    </motion.button>
                  );
                })}
              </div>

              {answered && (
                <motion.div
                  initial={{ opacity: 0, y: 8 }}
                  animate={{ opacity: 1, y: 0 }}
                  className={`rounded-2xl border p-4 space-y-3 ${
                    isCorrect
                      ? 'border-emerald-400/40 bg-emerald-500/10'
                      : 'border-amber-400/40 bg-amber-500/10'
                  }`}
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="inline-flex items-center gap-2 text-xs font-bold text-white">
                      {isCorrect ? (
                        <>
                          <CheckCircle2 className="h-4 w-4 text-emerald-400" aria-hidden="true" />
                          Spot On! Clinical Answer Verified
                        </>
                      ) : secondsLeft === 0 && selectedIdx === null ? (
                        <>
                          <Timer className="h-4 w-4 text-amber-400" aria-hidden="true" />
                          Time Expired — Correct Option is{' '}
                          {String.fromCharCode(65 + current.correctIndex)}
                        </>
                      ) : (
                        <>
                          <XCircle className="h-4 w-4 text-rose-400" aria-hidden="true" />
                          Close! Correct Option is{' '}
                          {String.fromCharCode(65 + current.correctIndex)}
                        </>
                      )}
                    </span>

                    <button
                      type="button"
                      onClick={handleNext}
                      className="inline-flex min-h-[38px] items-center gap-1.5 rounded-lg bg-white px-4 text-xs font-bold text-slate-950 hover:bg-teal-50 transition-colors"
                    >
                      <span>
                        {qIndex + 1 < WARMUP_QUESTIONS.length ? 'Next Case' : 'See Warm-Up Score'}
                      </span>
                      <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
                    </button>
                  </div>
                  <p className="text-xs leading-relaxed text-slate-200">{current.pearl}</p>
                </motion.div>
              )}
            </motion.div>
          )}
        </AnimatePresence>
      </div>
    </div>
  );
}
