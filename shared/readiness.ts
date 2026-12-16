// ============================================================================
// EXAMINATION READINESS CHECKLIST ENGINE
// Enforces mandatory prerequisites before a Quiz Master may launch an exam.
// ============================================================================

import type { QuestionWithKey, QuizEvent, ReadinessCheckItem, ReadinessResult } from './types';

export function evaluateExamReadiness(
  quiz: QuizEvent,
  questions: QuestionWithKey[]
): ReadinessResult {
  const checks: ReadinessCheckItem[] = [];

  // 1. Title & instructions
  const hasTitleAndInstructions =
    quiz.title.trim().length >= 3 && quiz.instructions.trim().length >= 10;
  checks.push({
    key: 'title_instructions',
    label: 'Examination title and participant instructions',
    passed: hasTitleAndInstructions,
    detail: hasTitleAndInstructions
      ? 'Title and clear participant instructions are configured.'
      : 'Provide an examination title (min 3 chars) and instructions (min 10 chars).',
    mandatory: true,
  });

  // 2. Duration & timers
  const validDuration =
    quiz.config.totalDurationSeconds >= 60 && quiz.config.defaultQuestionTimerSeconds >= 10;
  checks.push({
    key: 'timers',
    label: 'Examination duration and question timer limits',
    passed: validDuration,
    detail: validDuration
      ? `Total duration ${Math.round(quiz.config.totalDurationSeconds / 60)} min; default question timer ${quiz.config.defaultQuestionTimerSeconds}s.`
      : 'Total duration must be at least 60 seconds and default question timer at least 10 seconds.',
    mandatory: true,
  });

  // 3. Minimum question count
  const hasQuestions = questions.length >= 1;
  checks.push({
    key: 'question_count',
    label: 'At least one MCQ question authored',
    passed: hasQuestions,
    detail: hasQuestions
      ? `${questions.length} question${questions.length === 1 ? '' : 's'} configured.`
      : 'Add at least one multiple-choice question before launching.',
    mandatory: true,
  });

  // 4. All questions valid (stem, >= 2 non-empty options, valid answer key index, positive marks)
  let invalidQuestionCount = 0;
  for (const q of questions) {
    const validStem = q.stem.trim().length >= 3;
    const validOptions =
      Array.isArray(q.options) &&
      q.options.length >= 2 &&
      q.options.every((opt) => opt.trim().length > 0);
    const validKey =
      Number.isInteger(q.correctOptionIndex) &&
      q.correctOptionIndex >= 0 &&
      q.correctOptionIndex < q.options.length;
    const validMarks = q.marks > 0;
    if (!validStem || !validOptions || !validKey || !validMarks) {
      invalidQuestionCount += 1;
    }
  }
  const allQuestionsValid = hasQuestions && invalidQuestionCount === 0;
  checks.push({
    key: 'answer_keys_valid',
    label: 'All questions have valid options, marks, and separated answer keys',
    passed: allQuestionsValid,
    detail: allQuestionsValid
      ? 'Every question has complete options, positive marks, and a verified server-side answer key.'
      : hasQuestions
        ? `${invalidQuestionCount} question(s) have missing text, empty options, invalid marks, or an unset correct answer.`
        : 'Pending authored questions.',
    mandatory: true,
  });

  // 5. Scoring configuration coherent
  const scoringCoherent =
    quiz.config.scoring.defaultCorrectMarks > 0 &&
    (!quiz.config.scoring.negativeMarkingEnabled || quiz.config.scoring.negativeMarkValue >= 0) &&
    (quiz.config.scoring.minScoreLimit === null ||
      quiz.config.scoring.maxScoreLimit === null ||
      quiz.config.scoring.minScoreLimit <= quiz.config.scoring.maxScoreLimit);
  checks.push({
    key: 'scoring_policy',
    label: 'Trusted scoring policy configured',
    passed: scoringCoherent,
    detail: scoringCoherent
      ? `Correct: +${quiz.config.scoring.defaultCorrectMarks}, Negative marking: ${
          quiz.config.scoring.negativeMarkingEnabled
            ? `-${quiz.config.scoring.negativeMarkValue}`
            : 'Off'
        }, Time bonus: ${quiz.config.scoring.timeBonusEnabled ? 'Enabled' : 'Off'}.`
      : 'Check default marks, negative marking value, and min/max score bounds.',
    mandatory: true,
  });

  // 6. Assigned Quiz Master
  const hasQuizMaster = quiz.assignedQuizMasterIds.length >= 1;
  checks.push({
    key: 'assigned_qm',
    label: 'Authorized Quiz Master assigned',
    passed: hasQuizMaster,
    detail: hasQuizMaster
      ? `${quiz.assignedQuizMasterIds.length} Quiz Master(s) assigned to manage this examination.`
      : 'Administrator must assign at least one Quiz Master.',
    mandatory: true,
  });

  // 7. Advisory check: Event published for participant visibility
  const isPublishedOrReady =
    quiz.status === 'PUBLISHED' || quiz.status === 'READY' || quiz.status === 'LIVE' || quiz.status === 'PAUSED';
  checks.push({
    key: 'event_published',
    label: 'Event published to Participant Portal',
    passed: isPublishedOrReady,
    detail: isPublishedOrReady
      ? `Event status is ${quiz.status}.`
      : 'Administrator should publish the event so participants can discover and register.',
    mandatory: false,
  });

  // 8. Advisory check: Flyer attached
  const hasFlyer = Boolean(quiz.flyer && quiz.flyer.displayUrl);
  checks.push({
    key: 'event_flyer',
    label: 'Event flyer attached (optional)',
    passed: hasFlyer,
    detail: hasFlyer
      ? `Flyer linked via ${quiz.flyer?.sourceType === 'GOOGLE_DRIVE' ? 'Google Drive' : 'HTTPS URL'}.`
      : 'No flyer attached; institutional fallback banner will be shown.',
    mandatory: false,
  });

  const mandatoryChecks = checks.filter((c) => c.mandatory);
  const passedMandatory = mandatoryChecks.filter((c) => c.passed).length;

  return {
    isLaunchable: passedMandatory === mandatoryChecks.length,
    passedMandatory,
    totalMandatory: mandatoryChecks.length,
    checks,
  };
}
