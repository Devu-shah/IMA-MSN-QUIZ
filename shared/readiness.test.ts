import test from 'node:test';
import assert from 'node:assert/strict';
import { evaluateExamReadiness } from './readiness';
import { DEFAULT_INTEGRITY_POLICY } from './integrity';
import type { QuestionWithKey, QuizEvent } from './types';

function createQuiz(overrides: Partial<QuizEvent> = {}): QuizEvent {
  return {
    id: 'quiz1',
    title: 'National Pathology Quiz',
    shortDescription: 'Short',
    detailedDescription: 'Detailed',
    organizingCommittee: 'IMA MSN',
    category: 'Pathology',
    competitionScope: 'NATIONAL_COUNCIL',
    eligibilityCriteria: 'MBBS',
    targetAudience: 'Undergraduate Medical Students',
    collegeRestrictions: 'All NMC recognized colleges',
    yearRestrictions: 'All batches',
    registrationOpensAt: '',
    registrationClosesAt: '',
    registrationOpen: true,
    quizStartsAt: '',
    durationMinutes: 30,
    participantCapacity: 200,
    contactName: 'Coordinator',
    contactEmail: 'coord@example.org',
    contactPhone: '',
    instructions: 'Read every question carefully before answering.',
    termsAndConditions: 'Standard rules apply.',
    flyer: null,
    status: 'PUBLISHED',
    resultApprovalStatus: 'NOT_PREPARED',
    assignedQuizMasterIds: ['qm1'],
    config: {
      mode: 'INDIVIDUAL',
      totalDurationSeconds: 1800,
      defaultQuestionTimerSeconds: 45,
      randomizeQuestions: true,
      randomizeOptions: true,
      allowRevisiting: false,
      autoSubmitOnDeadline: true,
      answerDisclosurePolicy: 'AFTER_RESULT_APPROVAL',
      showScoreAfterApproval: true,
      showLiveLeaderboard: false,
      leaderboardEnabled: true,
      tieBreakers: ['TOTAL_RESPONSE_TIME_ASC'],
      scoring: {
        defaultCorrectMarks: 4,
        defaultIncorrectMarks: 0,
        negativeMarkingEnabled: true,
        negativeMarkValue: 1,
        timeBonusEnabled: false,
        timeBonusFormula: 'LINEAR_DECAY',
        minScoreLimit: 0,
        maxScoreLimit: null,
      },
      integrityPolicy: DEFAULT_INTEGRITY_POLICY,
      synchronizedCurrentQuestionIndex: 0,
      synchronizedQuestionStartedAt: null,
    },
    startedAt: null,
    pausedAt: null,
    endedAt: null,
    createdBy: 'admin1',
    createdAt: 1,
    updatedAt: 1,
    ...overrides,
  };
}

test('evaluateExamReadiness blocks launch when no questions exist', () => {
  const result = evaluateExamReadiness(createQuiz(), []);
  assert.equal(result.isLaunchable, false);
});

test('evaluateExamReadiness passes when all mandatory prerequisites are satisfied', () => {
  const questions: QuestionWithKey[] = [
    {
      id: 'q1',
      quizId: 'quiz1',
      orderIndex: 0,
      stem: 'Which cell mediates humoral immunity?',
      options: ['B lymphocyte', 'Neutrophil', 'Basophil', 'Eosinophil'],
      correctOptionIndex: 0,
      explanation: 'B lymphocytes differentiate into plasma cells.',
      marks: 4,
      timerSeconds: 45,
      createdBy: 'qm1',
      createdAt: 1,
      updatedAt: 1,
    },
  ];
  const result = evaluateExamReadiness(createQuiz(), questions);
  assert.equal(result.isLaunchable, true);
  assert.equal(result.passedMandatory, result.totalMandatory);
});
