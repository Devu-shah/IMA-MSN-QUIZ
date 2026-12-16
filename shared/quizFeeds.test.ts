import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildParticipantQuizFeed,
  isPreviousCompletedQuiz,
  isUpcomingScheduledQuiz,
  type ParticipantQuizSummary,
} from './quizFeeds';
import type { ExaminationConfig, QuizEvent } from './types';

const baseConfig: ExaminationConfig = {
  mode: 'SYNCHRONIZED',
  totalDurationSeconds: 1800,
  defaultQuestionTimerSeconds: 45,
  randomizeQuestions: false,
  randomizeOptions: false,
  allowRevisiting: true,
  autoSubmitOnDeadline: true,
  answerDisclosurePolicy: 'AFTER_RESULT_APPROVAL',
  showScoreAfterApproval: true,
  showLiveLeaderboard: false,
  leaderboardEnabled: true,
  tieBreakers: ['TOTAL_RESPONSE_TIME_ASC', 'CORRECT_COUNT_DESC'],
  scoring: {
    defaultCorrectMarks: 4,
    defaultIncorrectMarks: 0,
    negativeMarkingEnabled: false,
    negativeMarkValue: 1,
    timeBonusEnabled: false,
    timeBonusFormula: 'LINEAR_DECAY',
    minScoreLimit: 0,
    maxScoreLimit: null,
  },
  integrityPolicy: {
    requireFullscreen: true,
    warningThreshold: 3,
    suspiciousThreshold: 5,
    criticalThreshold: 8,
    debounceWindowMs: 4000,
    correlationWindowMs: 5000,
    restrictCopyPaste: true,
    enableDynamicWatermark: true,
  },
  synchronizedCurrentQuestionIndex: -1,
  synchronizedQuestionStartedAt: null,
};

function makeQuiz(overrides: Partial<ParticipantQuizSummary> & { id: string }): ParticipantQuizSummary {
  const base: QuizEvent = {
    id: overrides.id,
    title: overrides.title ?? `Quiz ${overrides.id}`,
    shortDescription: 'National Council medical quiz.',
    detailedDescription: 'Detailed description of the medical quiz.',
    organizingCommittee: 'IMA MSN National Council 2026',
    category: 'Clinical Medicine',
    competitionScope: 'NATIONAL_COUNCIL',
    eligibilityCriteria: 'MBBS Students',
    targetAudience: 'Undergraduate Medical Students',
    collegeRestrictions: '',
    yearRestrictions: '',
    registrationOpensAt: '2026-04-01T10:00:00.000Z',
    registrationClosesAt: '2026-06-01T10:00:00.000Z',
    registrationOpen: true,
    quizStartsAt: '2026-06-02T10:00:00.000Z',
    durationMinutes: 30,
    participantCapacity: 500,
    contactName: 'IMA MSN Secretariat',
    contactEmail: 'council@msn.org',
    contactPhone: '9000000000',
    instructions: 'Standard examination instructions.',
    termsAndConditions: 'Standard rules apply.',
    flyer: null,
    status: 'PUBLISHED',
    resultApprovalStatus: 'NOT_PREPARED',
    assignedQuizMasterIds: ['qm_official_quizzer'],
    config: baseConfig,
    startedAt: null,
    pausedAt: null,
    endedAt: null,
    createdBy: 'usr_super_admin_devansh',
    createdAt: 1000,
    updatedAt: 1000,
  };
  return {
    ...base,
    registrationCount: 0,
    isRegistered: false,
    myRegistration: null,
    mySessionStatus: null,
    resultsPublished: false,
    ...overrides,
  };
}

test('isUpcomingScheduledQuiz returns true only for future PUBLISHED or READY quizzes', () => {
  const now = Date.parse('2026-05-01T12:00:00.000Z');
  assert.equal(
    isUpcomingScheduledQuiz(
      makeQuiz({ id: 'q1', status: 'PUBLISHED', quizStartsAt: '2026-05-10T10:00:00.000Z' }),
      now
    ),
    true
  );
  assert.equal(
    isUpcomingScheduledQuiz(
      makeQuiz({ id: 'q2', status: 'READY', quizStartsAt: '2026-05-05T10:00:00.000Z' }),
      now
    ),
    true
  );
  assert.equal(
    isUpcomingScheduledQuiz(
      makeQuiz({ id: 'q3', status: 'DRAFT', quizStartsAt: '2026-05-10T10:00:00.000Z' }),
      now
    ),
    false
  );
  assert.equal(
    isUpcomingScheduledQuiz(
      makeQuiz({ id: 'q4', status: 'PREPARATION', quizStartsAt: '2026-05-10T10:00:00.000Z' }),
      now
    ),
    false
  );
  assert.equal(
    isUpcomingScheduledQuiz(
      makeQuiz({ id: 'q5', status: 'PUBLISHED', quizStartsAt: '2026-04-20T10:00:00.000Z' }),
      now
    ),
    false
  );
});

test('isPreviousCompletedQuiz returns true only when status is COMPLETED', () => {
  assert.equal(isPreviousCompletedQuiz(makeQuiz({ id: 'c1', status: 'COMPLETED' })), true);
  assert.equal(isPreviousCompletedQuiz(makeQuiz({ id: 'c2', status: 'LIVE' })), false);
  assert.equal(isPreviousCompletedQuiz(makeQuiz({ id: 'c3', status: 'PUBLISHED' })), false);
});

test('buildParticipantQuizFeed partitions, sorts, paginates, and hides drafts', () => {
  const now = Date.parse('2026-05-01T12:00:00.000Z');
  const feed = buildParticipantQuizFeed(
    [
      makeQuiz({ id: 'draft_1', status: 'DRAFT', quizStartsAt: '2026-05-20T10:00:00.000Z' }),
      makeQuiz({ id: 'live_1', status: 'LIVE', quizStartsAt: '2026-05-01T11:30:00.000Z' }),
      makeQuiz({ id: 'up_later', status: 'PUBLISHED', quizStartsAt: '2026-06-15T10:00:00.000Z' }),
      makeQuiz({ id: 'up_soonest', status: 'READY', quizStartsAt: '2026-05-03T10:00:00.000Z' }),
      makeQuiz({ id: 'up_middle', status: 'PUBLISHED', quizStartsAt: '2026-05-20T10:00:00.000Z' }),
      makeQuiz({
        id: 'prev_older',
        status: 'COMPLETED',
        quizStartsAt: '2026-03-10T10:00:00.000Z',
        endedAt: Date.parse('2026-03-10T11:00:00.000Z'),
        resultsPublished: true,
      }),
      makeQuiz({
        id: 'prev_newest',
        status: 'COMPLETED',
        quizStartsAt: '2026-04-20T10:00:00.000Z',
        endedAt: Date.parse('2026-04-20T11:00:00.000Z'),
        resultsPublished: false,
      }),
    ],
    { now, upcomingLimit: 2, previousLimit: 1 }
  );

  assert.equal(feed.totalLive, 1);
  assert.equal(feed.liveQuizzes[0].id, 'live_1');

  assert.equal(feed.totalUpcoming, 3);
  assert.equal(feed.upcomingQuizzes.length, 2);
  assert.deepEqual(
    feed.upcomingQuizzes.map((q) => q.id),
    ['up_soonest', 'up_middle']
  );
  assert.equal(feed.hasMoreUpcoming, true);

  assert.equal(feed.totalPrevious, 2);
  assert.equal(feed.previousQuizzes.length, 1);
  assert.equal(feed.previousQuizzes[0].id, 'prev_newest');
  assert.equal(feed.hasMorePrevious, true);
});
