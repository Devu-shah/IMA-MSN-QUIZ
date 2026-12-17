import { GoogleAuth } from 'google-auth-library';
import { PROJECT_ID } from './firebaseAdmin';

export interface QuestionLockTaskPayload {
  quizId: string;
  questionId: string;
  questionDeadlineAt: number;
}

const cloudTasksAuth = new GoogleAuth({
  scopes: ['https://www.googleapis.com/auth/cloud-platform'],
});

/**
 * Schedules a Cloud Tasks HTTP target invocation at `questionDeadlineAt`
 * when Cloud Tasks environment configuration is present.
 * Safe no-op when unconfigured so local/emulator execution still enforces deadlines lazily.
 */
export async function scheduleQuestionLockCloudTask(
  payload: QuestionLockTaskPayload
): Promise<{ scheduled: boolean; taskName?: string }> {
  const lockUrl = process.env.CLOUD_TASKS_LOCK_URL?.trim();
  if (!lockUrl) {
    return { scheduled: false };
  }

  const location = process.env.CLOUD_TASKS_LOCATION?.trim() || 'asia-south1';
  const queue = process.env.CLOUD_TASKS_QUEUE?.trim() || 'live-quiz-locks';
  const invokerEmail = process.env.CLOUD_TASKS_INVOKER_EMAIL?.trim();
  const parent = `projects/${PROJECT_ID}/locations/${location}/queues/${queue}`;
  const scheduleEpochSeconds = Math.ceil(payload.questionDeadlineAt / 1000);

  const client = await cloudTasksAuth.getClient();
  const tokenResponse = await client.getAccessToken();
  const accessToken = typeof tokenResponse === 'string' ? tokenResponse : tokenResponse?.token;
  if (!accessToken) {
    throw new Error('Unable to acquire Google Cloud access token for Cloud Tasks.');
  }

  const httpRequest: Record<string, unknown> = {
    httpMethod: 'POST',
    url: lockUrl,
    headers: { 'Content-Type': 'application/json' },
    body: Buffer.from(JSON.stringify(payload)).toString('base64'),
  };

  if (invokerEmail) {
    httpRequest.oidcToken = {
      serviceAccountEmail: invokerEmail,
      audience: lockUrl,
    };
  }

  const res = await fetch(`https://cloudtasks.googleapis.com/v2/${parent}/tasks`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      task: {
        scheduleTime: { seconds: scheduleEpochSeconds },
        httpRequest,
      },
    }),
  });

  if (!res.ok) {
    const errText = await res.text().catch(() => '');
    throw new Error(`Cloud Tasks enqueue failed (${res.status}): ${errText}`);
  }

  const data = (await res.json()) as { name?: string };
  return { scheduled: true, taskName: data.name };
}
