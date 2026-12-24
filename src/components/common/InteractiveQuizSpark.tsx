import React, { useEffect, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import {
  ArrowRight,
  CheckCircle2,
  Flame,
  Play,
  RotateCcw,
  Timer,
  Trophy,
  XCircle,
} from 'lucide-react';

interface WarmupQuestion {
  id: string;
  specialty: string;
  stem: string;
  options: string[];
  correctIndex: number;
  pearl: string;
}

const WARMUP_QUESTIONS: WarmupQuestion[] = [
  {
    id: 'cardio-ecg',
    specialty: 'Cardiology · ECG Localization',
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
  const [started, setStarted] = useState(false);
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
    if (!started || answered || finished) return;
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
  }, [started, answered, finished, qIndex]);

  const handleStart = () => {
    setQIndex(0);
    setSelectedIdx(null);
    setSecondsLeft(QUESTION_SECONDS);
    setScore(0);
    setStreak(0);
    setFinished(false);
    setStarted(true);
  };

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
    setStarted(true);
  };

  const progressRatio = secondsLeft / QUESTION_SECONDS;
  const radius = 21;
  const circumference = 2 * Math.PI * radius;
  const dashOffset = circumference * (1 - progressRatio);
  const timerStroke =
    secondsLeft <= 5 ? '#f43f5e' : secondsLeft <= 10 ? '#f59e0b' : '#0D9488';

  return (
    <div className="relative overflow-hidden rounded-sm border border-[#111B20]/15 bg-white p-6 sm:p-8 text-[#111B20] dark:border-[#75838A]/35 dark:bg-[#172329] dark:text-[#E8E8DE]">
      <div className="arena-grid-bg pointer-events-none absolute inset-0 opacity-30" aria-hidden="true" />

      <div className="relative z-10 space-y-6">
        {/* Top bar */}
        <div className="flex flex-wrap items-center justify-between gap-4 border-b border-[#111B20]/12 pb-5 dark:border-[#75838A]/25">
          <div className="space-y-1.5">
            <p className="type-eyebrow text-[#0F766E] dark:text-[#66D6CB]">
              Clinical buzzer warm-up · Interactive preview
            </p>
            <h3 className="type-section-title text-[#111B20] dark:text-[#E8E8DE]">
              Test your split-second recall
            </h3>
          </div>

          <div className="flex items-center gap-4">
            <div className="flex items-center gap-1.5 font-mono text-xs font-semibold text-[#3F6212] dark:text-[#B9D96B] tabular-nums">
              <Flame className="h-4 w-4 text-[#3F6212] dark:text-[#B9D96B]" aria-hidden="true" />
              <span>Streak {streak}</span>
            </div>
            <div className="h-4 w-px bg-[#111B20]/15 dark:bg-[#75838A]/35" aria-hidden="true" />
            <div className="font-mono text-xs font-semibold text-[#111B20] dark:text-[#E8E8DE] tabular-nums">
              Score {score}/{WARMUP_QUESTIONS.length}
            </div>

            {started && !finished && (
              <div
                className={`relative flex h-12 w-12 items-center justify-center ${
                  secondsLeft > 0 && secondsLeft <= 5 && !answered ? 'animate-pulse' : ''
                }`}
                aria-label={`${secondsLeft} seconds remaining`}
              >
                <svg className="h-12 w-12 -rotate-90" viewBox="0 0 52 52">
                  <circle
                    cx="26"
                    cy="26"
                    r={radius}
                    fill="none"
                    stroke="rgba(117, 131, 138, 0.25)"
                    strokeWidth="3.5"
                  />
                  <motion.circle
                    cx="26"
                    cy="26"
                    r={radius}
                    fill="none"
                    stroke={timerStroke}
                    strokeWidth="3.5"
                    strokeLinecap="square"
                    strokeDasharray={circumference}
                    animate={{ strokeDashoffset: dashOffset }}
                    transition={{ duration: 0.35, ease: 'easeOut' }}
                  />
                </svg>
                <span className="absolute font-mono text-xs font-bold tabular-nums text-[#111B20] dark:text-[#E8E8DE]">
                  {secondsLeft}s
                </span>
              </div>
            )}
          </div>
        </div>

        <AnimatePresence mode="wait">
          {!started ? (
            <motion.div
              key="warmup-intro"
              initial={{ opacity: 0, y: 10 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -8 }}
              transition={{ duration: 0.28, ease: [0.16, 1, 0.3, 1] }}
              className="py-8 text-center space-y-5"
            >
              <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-sm border border-[#0F766E]/35 bg-[#0F766E]/10 text-[#0F766E] dark:border-[#66D6CB]/45 dark:bg-[#66D6CB]/15 dark:text-[#66D6CB]">
                <Timer className="h-7 w-7" aria-hidden="true" />
              </div>

              <div className="space-y-2">
                <p className="type-eyebrow text-[#0F766E] dark:text-[#66D6CB]">
                  {WARMUP_QUESTIONS.length} Rapid-Fire Clinical Cases · {QUESTION_SECONDS}s per case
                </p>
                <h4 className="type-page-title text-[#111B20] dark:text-[#E8E8DE]">
                  Ready to warm up?
                </h4>
                <p className="mx-auto max-w-lg type-body text-[#3E4D54] dark:text-[#E8E8DE]/80">
                  The {QUESTION_SECONDS}-second countdown starts only when you click Start Challenge.
                  Answer Cardiology, Toxicology, and Neuroanatomy vignettes back to back.
                </p>
              </div>

              <div className="pt-1">
                <button
                  type="button"
                  onClick={handleStart}
                  className="inline-flex min-h-[48px] items-center gap-2 rounded-sm bg-[#B9D96B] px-7 text-sm font-bold text-[#111B20] hover:brightness-105 transition-all"
                >
                  <Play className="h-4 w-4 fill-current" aria-hidden="true" />
                  <span>Start Challenge</span>
                </button>
              </div>
            </motion.div>
          ) : finished ? (
            <motion.div
              key="warmup-done"
              initial={{ opacity: 0, y: 10 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -8 }}
              transition={{ duration: 0.28, ease: [0.16, 1, 0.3, 1] }}
              className="py-6 text-center space-y-5"
            >
              <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-sm border border-[#3F6212]/40 bg-[#B9D96B]/25 text-[#3F6212] dark:border-[#B9D96B]/60 dark:bg-[#B9D96B]/15 dark:text-[#B9D96B]">
                <Trophy className="h-7 w-7" aria-hidden="true" />
              </div>

              <div className="space-y-2">
                <p className="type-eyebrow text-[#0F766E] dark:text-[#66D6CB]">
                  Warm-up complete
                </p>
                <h4 className="type-page-title text-[#111B20] dark:text-[#E8E8DE]">
                  You scored {score} out of {WARMUP_QUESTIONS.length}
                </h4>
                <p className="mx-auto max-w-lg type-body text-[#3E4D54] dark:text-[#E8E8DE]/80">
                  {score === WARMUP_QUESTIONS.length
                    ? 'Clean sweep. Enter the official IMA MSN National Council 2026 arena to register for live rounds.'
                    : 'Official championship rounds pair server-synced clocks with clinical vignettes and college-wide rankings.'}
                </p>
              </div>

              <div className="flex flex-wrap items-center justify-center gap-3 pt-2">
                <button
                  type="button"
                  onClick={onEnterArena}
                  className="inline-flex min-h-[46px] items-center gap-2 rounded-sm bg-[#B9D96B] px-6 text-sm font-bold text-[#111B20] hover:brightness-105 transition-all"
                >
                  <span>{actionLabel}</span>
                  <ArrowRight className="h-4 w-4" aria-hidden="true" />
                </button>
                <button
                  type="button"
                  onClick={handleReset}
                  className="inline-flex min-h-[46px] items-center gap-2 rounded-sm border border-[#111B20]/20 bg-[#F4F5EF] px-5 text-sm font-semibold text-[#111B20] hover:border-[#0F766E] transition-colors dark:border-[#75838A]/45 dark:bg-[#111B20] dark:text-[#E8E8DE] dark:hover:border-[#66D6CB]"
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
              <div className="flex items-center justify-between text-xs border-b border-[#111B20]/10 pb-3 dark:border-[#75838A]/15">
                <span className="font-semibold text-[#0F766E] dark:text-[#66D6CB]">
                  {current.specialty}
                </span>
                <span className="font-mono text-[#5A6870] dark:text-[#93A0A6] tabular-nums">
                  Case 0{qIndex + 1}/0{WARMUP_QUESTIONS.length}
                </span>
              </div>

              <p className="type-quiz-question text-[#111B20] dark:text-[#E8E8DE] max-w-4xl">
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
                      whileHover={answered ? undefined : { y: -1 }}
                      whileTap={answered ? undefined : { scale: 0.99 }}
                      onClick={() => handleSelectOption(idx)}
                      className={`flex min-h-[58px] items-center gap-3.5 rounded-sm border px-4 py-3.5 text-left type-quiz-option transition-colors ${
                        answered && isRight
                          ? 'border-[#3F6212] bg-[#B9D96B]/25 text-[#111B20] font-semibold dark:border-[#B9D96B] dark:bg-[#B9D96B]/15 dark:text-[#E8E8DE]'
                          : isPickedWrong
                            ? 'border-rose-500 bg-rose-50 text-rose-900 font-semibold dark:border-rose-400 dark:bg-rose-500/15 dark:text-rose-100'
                            : answered
                              ? 'border-[#111B20]/10 bg-[#EAECE4] text-[#5A6870] dark:border-[#75838A]/20 dark:bg-[#111B20]/50 dark:text-[#93A0A6]'
                              : 'border-[#111B20]/18 bg-[#F4F5EF] text-[#111B20] hover:border-[#0F766E] hover:bg-[#EAECE4] dark:border-[#75838A]/35 dark:bg-[#111B20] dark:text-[#E8E8DE] dark:hover:border-[#66D6CB] dark:hover:bg-[#111B20]/80'
                      }`}
                    >
                      <span
                        className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-sm font-mono text-xs font-semibold ${
                          answered && isRight
                            ? 'bg-[#B9D96B] text-[#111B20]'
                            : isPickedWrong
                              ? 'bg-rose-500 text-white dark:bg-rose-400 dark:text-[#111B20]'
                              : 'border border-[#111B20]/20 bg-white text-[#0F766E] dark:border-[#75838A]/40 dark:bg-[#172329] dark:text-[#66D6CB]'
                        }`}
                      >
                        {String.fromCharCode(65 + idx)}
                      </span>
                      <span className="flex-1">{opt}</span>
                    </motion.button>
                  );
                })}
              </div>

              {answered && (
                <motion.div
                  initial={{ opacity: 0, y: 8 }}
                  animate={{ opacity: 1, y: 0 }}
                  className={`rounded-sm border p-4 space-y-3 ${
                    isCorrect
                      ? 'border-[#3F6212]/40 bg-[#F4F5EF] dark:border-[#B9D96B]/50 dark:bg-[#111B20]'
                      : 'border-amber-500/45 bg-amber-50 dark:border-amber-400/45 dark:bg-[#111B20]'
                  }`}
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="inline-flex items-center gap-2 text-xs font-bold text-[#111B20] dark:text-[#E8E8DE]">
                      {isCorrect ? (
                        <>
                          <CheckCircle2 className="h-4 w-4 text-[#3F6212] dark:text-[#B9D96B]" aria-hidden="true" />
                          Verified Correct Response
                        </>
                      ) : secondsLeft === 0 && selectedIdx === null ? (
                        <>
                          <Timer className="h-4 w-4 text-amber-600 dark:text-amber-300" aria-hidden="true" />
                          Time Expired — Correct Option is{' '}
                          {String.fromCharCode(65 + current.correctIndex)}
                        </>
                      ) : (
                        <>
                          <XCircle className="h-4 w-4 text-rose-600 dark:text-rose-400" aria-hidden="true" />
                          Incorrect — Correct Option is{' '}
                          {String.fromCharCode(65 + current.correctIndex)}
                        </>
                      )}
                    </span>

                    <button
                      type="button"
                      onClick={handleNext}
                      className="inline-flex min-h-[40px] items-center gap-1.5 rounded-sm bg-[#B9D96B] px-4 text-sm font-bold text-[#111B20] hover:brightness-105 transition-all"
                    >
                      <span>
                        {qIndex + 1 < WARMUP_QUESTIONS.length ? 'Next Case' : 'See Summary'}
                      </span>
                      <ArrowRight className="h-4 w-4" aria-hidden="true" />
                    </button>
                  </div>
                  <p className="type-secondary text-[#3E4D54] dark:text-[#E8E8DE]/85 type-prose">
                    {current.pearl}
                  </p>
                </motion.div>
              )}
            </motion.div>
          )}
        </AnimatePresence>
      </div>
    </div>
  );
}
