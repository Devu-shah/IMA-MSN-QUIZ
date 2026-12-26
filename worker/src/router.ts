// ============================================================================
// CLOUDFLARE WORKER API ROUTER (ZERO THIRD-PARTY RUNTIME DEPENDENCIES)
// Routes all sensitive, authoritative quiz & examination mutations off the
// browser while preserving Firebase Hosting, Firebase Auth, and Cloud Firestore.
// ============================================================================

import { authenticateRequest, type PublicKeyResolver } from './auth/firebaseAuth';
import {
  assertWorkerFirestoreConfig,
  createFirestoreRestStore,
  getGoogleAccessToken,
} from './firestore/restClient';
import {
  handleOpenExamQuestion,
  handleStartExam,
  handleSubmitExamAnswer,
  handleSubmitExamSession,
} from './handlers/examHandlers';
import {
  handleAdminReviewIntegritySession,
  handleLogIntegrityEvent,
  handleResolveAppeal,
  handleSubmitAppeal,
} from './handlers/integrityHandlers';
import {
  handleJoinLiveQuiz,
  handleLiveHostAction,
  handleSubmitLiveAnswer,
} from './handlers/liveHandlers';
import {
  handleDeleteContactMessage,
  handleListContactMessages,
  handleReviewContactMessage,
  handleSubmitContactMessage,
} from './handlers/contactHandlers';
import {
  handleDeleteTeamMember,
  handleListPublicTeamMembers,
  handleReorderTeamMembers,
  handleSaveTeamMember,
} from './handlers/teamHandlers';
import {
  handleAdminBanOrUnbanUser,
  handleAdminDeleteUser,
} from './handlers/adminUserHandlers';
import {
  handleBatchDecryptMobiles,
  handleEncryptOrUpdateMobile,
  handleGetMaskedMobile,
  handleLookupByExactMobile,
  handleMigrateMobilePii,
  handleRevealMobile,
} from './handlers/piiHandlers';
import {
  handleControlQuiz,
  handleDecideQuizReport,
  handleGetParticipantResults,
  handlePrepareQuizResults,
  handleRegisterForQuiz,
} from './handlers/resultsAndCatalogHandlers';
import { assertAllowedOrigin, resolveCorsHeaders } from './middleware/cors';
import {
  RECON_LIMITS,
  isSyntheticCanaryId,
  matchDecoyEndpoint,
  recordCanaryHit,
  recordDecoyHit,
  recordResourceAccess,
  recordUnknownRouteProbe,
} from './security/reconGuard';
import type { AuthenticatedActor, FirestoreStore, WorkerEnv } from './types';
import { WorkerHttpError, errorResponse, jsonResponse } from './utils/errors';

const MAX_JSON_BODY_BYTES = 256 * 1024; // 256 KB strict payload cap

export interface WorkerDependencies {
  envOverride?: Partial<WorkerEnv>;
  storeFactory?: (env: WorkerEnv) => FirestoreStore;
  fetchFn?: typeof fetch;
  resolvePublicKey?: PublicKeyResolver;
  nowFn?: () => number;
}

async function readJsonBody(request: Request): Promise<Record<string, unknown>> {
  const contentLengthHeader = request.headers.get('Content-Length');
  if (contentLengthHeader) {
    const declaredLen = Number(contentLengthHeader);
    if (Number.isFinite(declaredLen) && declaredLen > MAX_JSON_BODY_BYTES) {
      throw new WorkerHttpError('Request payload exceeds maximum allowed size.', 413);
    }
  }

  const text = await request.text();
  if (!text.trim()) {
    return {};
  }
  const byteLength = new TextEncoder().encode(text).byteLength;
  if (byteLength > MAX_JSON_BODY_BYTES) {
    throw new WorkerHttpError('Request payload exceeds maximum allowed size.', 413);
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new WorkerHttpError('Malformed JSON request body.', 400);
  }

  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new WorkerHttpError('JSON request body must be an object.', 400);
  }
  return parsed as Record<string, unknown>;
}

function timingSafeEqual(a: string, b: string): boolean {
  const enc = new TextEncoder();
  const aBytes = enc.encode(a);
  const bBytes = enc.encode(b);
  const maxLen = Math.max(aBytes.length, bBytes.length);
  let diff = aBytes.length ^ bBytes.length;
  for (let i = 0; i < maxLen; i += 1) {
    diff |= (aBytes[i] ?? 0) ^ (bBytes[i] ?? 0);
  }
  return diff === 0;
}

function safeDecodePathSegment(segment: string): string {
  try {
    return decodeURIComponent(segment);
  } catch {
    throw new WorkerHttpError('Malformed URL path encoding.', 400);
  }
}

function matchPath(
  pathname: string,
  method: string
):
  | { handler: 'HEALTH' }
  | { handler: 'HEALTH_READY' }
  | { handler: 'EXAM_START'; quizId: string }
  | { handler: 'EXAM_OPEN_QUESTION'; quizId: string }
  | { handler: 'EXAM_ANSWER'; quizId: string }
  | { handler: 'EXAM_SUBMIT'; quizId: string }
  | { handler: 'LIVE_JOIN'; quizId: string }
  | { handler: 'LIVE_ANSWER'; quizId: string }
  | { handler: 'LIVE_HOST_ACTION'; quizId: string }
  | { handler: 'PARTICIPANT_REGISTER'; quizId: string }
  | { handler: 'PARTICIPANT_RESULTS'; quizId: string }
  | { handler: 'QM_CONTROL'; quizId: string }
  | { handler: 'QM_PREPARE_RESULTS'; quizId: string }
  | { handler: 'ADMIN_DECIDE_REPORT'; quizId: string }
  | { handler: 'INTEGRITY_LOG_EVENT' }
  | { handler: 'INTEGRITY_SUBMIT_APPEAL' }
  | { handler: 'INTEGRITY_RESOLVE_APPEAL'; appealId: string }
  | { handler: 'ADMIN_REVIEW_INTEGRITY'; sessionId: string }
  | { handler: 'CONTACT_SUBMIT' }
  | { handler: 'ADMIN_CONTACT_LIST' }
  | { handler: 'ADMIN_CONTACT_REVIEW'; messageId: string }
  | { handler: 'ADMIN_CONTACT_DELETE'; messageId: string }
  | { handler: 'TEAM_LIST' }
  | { handler: 'ADMIN_TEAM_SAVE' }
  | { handler: 'ADMIN_TEAM_REORDER' }
  | { handler: 'ADMIN_TEAM_DELETE'; memberId: string }
  | { handler: 'PII_MOBILE_ENCRYPT' }
  | { handler: 'PII_MOBILE_UPDATE' }
  | { handler: 'PII_MOBILE_MASKED'; userId: string }
  | { handler: 'PII_MOBILE_REVEAL' }
  | { handler: 'PII_MOBILE_LOOKUP' }
  | { handler: 'PII_MOBILE_BATCH_DECRYPT' }
  | { handler: 'PII_MOBILE_MIGRATE' }
  | { handler: 'ADMIN_USER_DELETE'; userId: string }
  | { handler: 'ADMIN_USER_BAN'; userId: string }
  | null {
  const normalized = pathname.length > 1 && pathname.endsWith('/') ? pathname.slice(0, -1) : pathname;

  if (normalized === '/health' && method === 'GET') {
    return { handler: 'HEALTH' };
  }

  if (normalized === '/api/health/ready' && method === 'GET') {
    return { handler: 'HEALTH_READY' };
  }

  const examStart = /^\/api\/exam\/([^/]+)\/start$/.exec(normalized);
  if (examStart && method === 'POST') {
    return { handler: 'EXAM_START', quizId: safeDecodePathSegment(examStart[1]) };
  }

  const examOpen = /^\/api\/exam\/([^/]+)\/open-question$/.exec(normalized);
  if (examOpen && method === 'POST') {
    return { handler: 'EXAM_OPEN_QUESTION', quizId: safeDecodePathSegment(examOpen[1]) };
  }

  const examAnswer = /^\/api\/exam\/([^/]+)\/answer$/.exec(normalized);
  if (examAnswer && method === 'POST') {
    return { handler: 'EXAM_ANSWER', quizId: safeDecodePathSegment(examAnswer[1]) };
  }

  const examSubmit = /^\/api\/exam\/([^/]+)\/submit$/.exec(normalized);
  if (examSubmit && method === 'POST') {
    return { handler: 'EXAM_SUBMIT', quizId: safeDecodePathSegment(examSubmit[1]) };
  }

  const liveJoin = /^\/api\/live\/([^/]+)\/join$/.exec(normalized);
  if (liveJoin && method === 'POST') {
    return { handler: 'LIVE_JOIN', quizId: safeDecodePathSegment(liveJoin[1]) };
  }

  const liveAnswer = /^\/api\/live\/([^/]+)\/answer$/.exec(normalized);
  if (liveAnswer && method === 'POST') {
    return { handler: 'LIVE_ANSWER', quizId: safeDecodePathSegment(liveAnswer[1]) };
  }

  const liveHost = /^\/api\/live\/([^/]+)\/host-action$/.exec(normalized);
  if (liveHost && method === 'POST') {
    return { handler: 'LIVE_HOST_ACTION', quizId: safeDecodePathSegment(liveHost[1]) };
  }

  const partRegister = /^\/api\/participant\/quizzes\/([^/]+)\/register$/.exec(normalized);
  if (partRegister && method === 'POST') {
    return { handler: 'PARTICIPANT_REGISTER', quizId: safeDecodePathSegment(partRegister[1]) };
  }

  const partResults = /^\/api\/participant\/quizzes\/([^/]+)\/results$/.exec(normalized);
  if (partResults && method === 'GET') {
    return { handler: 'PARTICIPANT_RESULTS', quizId: safeDecodePathSegment(partResults[1]) };
  }

  const qmControl = /^\/api\/qm\/quizzes\/([^/]+)\/control$/.exec(normalized);
  if (qmControl && method === 'POST') {
    return { handler: 'QM_CONTROL', quizId: safeDecodePathSegment(qmControl[1]) };
  }

  const qmPrepare = /^\/api\/qm\/quizzes\/([^/]+)\/prepare-results$/.exec(normalized);
  if (qmPrepare && method === 'POST') {
    return { handler: 'QM_PREPARE_RESULTS', quizId: safeDecodePathSegment(qmPrepare[1]) };
  }

  const adminDecide = /^\/api\/admin\/reports\/([^/]+)\/decide$/.exec(normalized);
  if (adminDecide && method === 'POST') {
    return { handler: 'ADMIN_DECIDE_REPORT', quizId: safeDecodePathSegment(adminDecide[1]) };
  }

  if (normalized === '/api/integrity/events' && method === 'POST') {
    return { handler: 'INTEGRITY_LOG_EVENT' };
  }

  if (normalized === '/api/integrity/appeals' && method === 'POST') {
    return { handler: 'INTEGRITY_SUBMIT_APPEAL' };
  }

  const resolveAppeal = /^\/api\/integrity\/appeals\/([^/]+)\/resolve$/.exec(normalized);
  if (resolveAppeal && method === 'POST') {
    return {
      handler: 'INTEGRITY_RESOLVE_APPEAL',
      appealId: safeDecodePathSegment(resolveAppeal[1]),
    };
  }

  const adminIntegrityReview = /^\/api\/admin\/integrity\/([^/]+)\/review$/.exec(normalized);
  if (adminIntegrityReview && method === 'POST') {
    return {
      handler: 'ADMIN_REVIEW_INTEGRITY',
      sessionId: safeDecodePathSegment(adminIntegrityReview[1]),
    };
  }

  if (normalized === '/api/contact' && method === 'POST') {
    return { handler: 'CONTACT_SUBMIT' };
  }

  if (normalized === '/api/admin/contact' && method === 'GET') {
    return { handler: 'ADMIN_CONTACT_LIST' };
  }

  const adminContactReview = /^\/api\/admin\/contact\/([^/]+)\/review$/.exec(normalized);
  if (adminContactReview && method === 'POST') {
    return {
      handler: 'ADMIN_CONTACT_REVIEW',
      messageId: safeDecodePathSegment(adminContactReview[1]),
    };
  }

  const adminContactDelete = /^\/api\/admin\/contact\/([^/]+)\/delete$/.exec(normalized);
  if (adminContactDelete && method === 'POST') {
    return {
      handler: 'ADMIN_CONTACT_DELETE',
      messageId: safeDecodePathSegment(adminContactDelete[1]),
    };
  }

  if (normalized === '/api/team' && method === 'GET') {
    return { handler: 'TEAM_LIST' };
  }

  if (normalized === '/api/admin/team' && method === 'POST') {
    return { handler: 'ADMIN_TEAM_SAVE' };
  }

  if (normalized === '/api/admin/team/reorder' && method === 'POST') {
    return { handler: 'ADMIN_TEAM_REORDER' };
  }

  const adminTeamDelete = /^\/api\/admin\/team\/([^/]+)\/delete$/.exec(normalized);
  if (adminTeamDelete && method === 'POST') {
    return {
      handler: 'ADMIN_TEAM_DELETE',
      memberId: safeDecodePathSegment(adminTeamDelete[1]),
    };
  }

  const adminUserDelete = /^\/api\/admin\/users\/([^/]+)\/delete$/.exec(normalized);
  if (adminUserDelete && method === 'POST') {
    return {
      handler: 'ADMIN_USER_DELETE',
      userId: safeDecodePathSegment(adminUserDelete[1]),
    };
  }

  const adminUserBan = /^\/api\/admin\/users\/([^/]+)\/ban$/.exec(normalized);
  if (adminUserBan && method === 'POST') {
    return {
      handler: 'ADMIN_USER_BAN',
      userId: safeDecodePathSegment(adminUserBan[1]),
    };
  }

  if (normalized === '/api/pii/mobile/encrypt' && method === 'POST') {
    return { handler: 'PII_MOBILE_ENCRYPT' };
  }
  if (normalized === '/api/pii/mobile/update' && method === 'POST') {
    return { handler: 'PII_MOBILE_UPDATE' };
  }
  const piiMasked = /^\/api\/pii\/mobile\/([^/]+)\/masked$/.exec(normalized);
  if (piiMasked && method === 'GET') {
    return { handler: 'PII_MOBILE_MASKED', userId: safeDecodePathSegment(piiMasked[1]) };
  }
  if (normalized === '/api/pii/mobile/reveal' && method === 'POST') {
    return { handler: 'PII_MOBILE_REVEAL' };
  }
  if (normalized === '/api/pii/mobile/lookup' && method === 'POST') {
    return { handler: 'PII_MOBILE_LOOKUP' };
  }
  if (normalized === '/api/pii/mobile/batch-decrypt' && method === 'POST') {
    return { handler: 'PII_MOBILE_BATCH_DECRYPT' };
  }
  if (normalized === '/api/pii/mobile/migrate' && method === 'POST') {
    return { handler: 'PII_MOBILE_MIGRATE' };
  }

  return null;
}

export function createWorkerFetchHandler(deps?: WorkerDependencies) {
  return async function handleFetch(request: Request, rawEnv: WorkerEnv): Promise<Response> {
    const env: WorkerEnv = {
      ...rawEnv,
      ...deps?.envOverride,
    };

    let corsHeaders: Record<string, string> = {};
    try {
      if (request.method === 'OPTIONS') {
        const cors = resolveCorsHeaders(request, env);
        if (!cors.originAllowed) {
          return jsonResponse({ error: 'Origin is not permitted by CORS policy.' }, 403, cors.headers);
        }
        return new Response(null, {
          status: 204,
          headers: {
            ...cors.headers,
            'Cache-Control': 'no-store',
          },
        });
      }

      corsHeaders = assertAllowedOrigin(request, env);

      const url = new URL(request.url);
      const allowLocalForwardedIp = env.ALLOW_LOCAL_FORWARDED_IP === 'true';
      const nowForRecon = deps?.nowFn ? deps.nowFn() : Date.now();
      const decoy = matchDecoyEndpoint(url.pathname);
      if (decoy) {
        const reconStore = deps?.storeFactory ? deps.storeFactory(env) : undefined;
        const decision = await recordDecoyHit({
          request,
          decoy,
          now: nowForRecon,
          store: reconStore,
          allowLocalForwardedIp,
        });
        if (decision.throttled) {
          return jsonResponse(
            { error: 'Too many requests. Please try again later.' },
            429,
            { ...corsHeaders, 'Retry-After': String(RECON_LIMITS.retryAfterSeconds) }
          );
        }
        return jsonResponse({ error: decoy.responseMessage }, decoy.responseStatus, corsHeaders);
      }

      const route = matchPath(url.pathname, request.method.toUpperCase());

      if (!route) {
        const reconStore = deps?.storeFactory ? deps.storeFactory(env) : undefined;
        const decision = await recordUnknownRouteProbe({
          request,
          pathname: url.pathname,
          now: nowForRecon,
          store: reconStore,
          allowLocalForwardedIp,
        });
        if (decision.throttled) {
          return jsonResponse(
            { error: 'Too many requests. Please try again later.' },
            429,
            { ...corsHeaders, 'Retry-After': String(RECON_LIMITS.retryAfterSeconds) }
          );
        }
        throw new WorkerHttpError('Requested API route was not found.', 404);
      }

      if (route.handler === 'HEALTH') {
        return jsonResponse(
          {
            status: 'ok',
            service: 'ima-msn-quiz-api',
            zeroCostWorker: true,
          },
          200,
          corsHeaders
        );
      }

      if (route.handler === 'HEALTH_READY') {
        const expectedSecret =
          typeof env.WORKER_HEALTH_CHECK_SECRET === 'string'
            ? env.WORKER_HEALTH_CHECK_SECRET
            : '';
        const providedSecret = request.headers.get('X-Health-Check-Secret') ?? '';
        if (!expectedSecret || !providedSecret || !timingSafeEqual(providedSecret, expectedSecret)) {
          return jsonResponse({ error: 'Unauthorized.' }, 401, corsHeaders);
        }

        try {
          if (deps?.storeFactory) {
            const store = deps.storeFactory(env);
            await store.queryCollection('users', [], { limit: 1 });
          } else {
            assertWorkerFirestoreConfig(env);
            await getGoogleAccessToken(env, deps?.fetchFn);
            const store = createFirestoreRestStore(env, deps?.fetchFn);
            await store.queryCollection('users', [], { limit: 1 });
          }
          return jsonResponse({ status: 'ready' }, 200, corsHeaders);
        } catch (err) {
          if (err instanceof WorkerHttpError) {
            const code = err.code ?? 'FIRESTORE_READINESS_FAILED';
            const status = err.status >= 400 && err.status < 600 ? err.status : 503;
            console.error('[health-ready]', JSON.stringify({ code, status }));
            return jsonResponse(
              {
                status: 'not_ready',
                code,
                error: err.message,
              },
              status,
              corsHeaders
            );
          }
          console.error(
            '[health-ready]',
            JSON.stringify({ code: 'FIRESTORE_READINESS_FAILED', status: 503 })
          );
          return jsonResponse(
            {
              status: 'not_ready',
              code: 'FIRESTORE_READINESS_FAILED',
              error: 'Firestore readiness check failed.',
            },
            503,
            corsHeaders
          );
        }
      }

      const now = deps?.nowFn ? deps.nowFn() : Date.now();
      const nowSec = Math.floor(now / 1000);
      const store = deps?.storeFactory
        ? deps.storeFactory(env)
        : createFirestoreRestStore(env, deps?.fetchFn);

      if (route.handler === 'TEAM_LIST') {
        const cacheKey = `${env.FIREBASE_PROJECT_ID}:${env.FIREBASE_DATABASE_ID}`;
        const data = await handleListPublicTeamMembers({ store, cacheKey });
        return jsonResponse(data, 200, {
          ...corsHeaders,
          'Cache-Control': 'public, max-age=120, s-maxage=300',
        });
      }

      if (route.handler === 'CONTACT_SUBMIT') {
        let optionalActor: AuthenticatedActor | null = null;
        if (request.headers.get('Authorization')?.trim()) {
          try {
            optionalActor = await authenticateRequest(
              request,
              env,
              store,
              deps?.resolvePublicKey,
              nowSec
            );
          } catch {
            // Public endpoint: ignore expired/invalid optional tokens without trusting client identity
            optionalActor = null;
          }
        }
        const body = await readJsonBody(request);
        const data = await handleSubmitContactMessage({
          store,
          request,
          actor: optionalActor,
          body,
          now,
          allowLocalForwardedIp,
        });
        return jsonResponse(data, 200, corsHeaders);
      }

      const actor = await authenticateRequest(
        request,
        env,
        store,
        deps?.resolvePublicKey,
        nowSec
      );

      // Monitor synthetic server-side canary identifiers and high-cardinality scraping.
      const routeResourceId =
        'quizId' in route
          ? route.quizId
          : 'userId' in route
            ? route.userId
            : 'sessionId' in route
              ? route.sessionId
              : 'appealId' in route
                ? route.appealId
                : 'messageId' in route
                  ? route.messageId
                  : 'memberId' in route
                    ? route.memberId
                    : undefined;
      if (routeResourceId) {
        if (isSyntheticCanaryId(routeResourceId)) {
          await recordCanaryHit({
            request,
            endpointId: route.handler,
            now,
            store,
            actorUid: actor.uid,
            allowLocalForwardedIp,
          });
          return jsonResponse({ error: 'Requested resource was not found.' }, 404, corsHeaders);
        }
        await recordResourceAccess({
          request,
          endpointId: route.handler,
          resourceId: routeResourceId,
          actorUid: actor.uid,
          now,
          store,
          allowLocalForwardedIp,
        });
      }

      switch (route.handler) {
        case 'EXAM_START': {
          const body = await readJsonBody(request);
          const data = await handleStartExam({ store, actor, quizId: route.quizId, body, now });
          return jsonResponse(data, 200, corsHeaders);
        }
        case 'EXAM_OPEN_QUESTION': {
          const body = await readJsonBody(request);
          const data = await handleOpenExamQuestion({
            store,
            actor,
            quizId: route.quizId,
            body,
            now,
          });
          return jsonResponse(data, 200, corsHeaders);
        }
        case 'EXAM_ANSWER': {
          const body = await readJsonBody(request);
          const data = await handleSubmitExamAnswer({
            store,
            actor,
            quizId: route.quizId,
            body,
            now,
          });
          return jsonResponse(data, 200, corsHeaders);
        }
        case 'EXAM_SUBMIT': {
          const body = await readJsonBody(request);
          const data = await handleSubmitExamSession({
            store,
            actor,
            quizId: route.quizId,
            body,
            now,
          });
          return jsonResponse(data, 200, corsHeaders);
        }
        case 'LIVE_JOIN': {
          const body = await readJsonBody(request);
          const data = await handleJoinLiveQuiz({ store, actor, quizId: route.quizId, body, now });
          return jsonResponse(data, 200, corsHeaders);
        }
        case 'LIVE_ANSWER': {
          const body = await readJsonBody(request);
          const data = await handleSubmitLiveAnswer({
            store,
            actor,
            quizId: route.quizId,
            body,
            now,
          });
          return jsonResponse(data, 200, corsHeaders);
        }
        case 'LIVE_HOST_ACTION': {
          const body = await readJsonBody(request);
          const data = await handleLiveHostAction({
            store,
            actor,
            quizId: route.quizId,
            body,
            now,
          });
          return jsonResponse(data, 200, corsHeaders);
        }
        case 'PARTICIPANT_REGISTER': {
          const body = await readJsonBody(request);
          const data = await handleRegisterForQuiz({
            store,
            env,
            actor,
            quizId: route.quizId,
            body,
            now,
          });
          return jsonResponse(data, 200, corsHeaders);
        }
        case 'PARTICIPANT_RESULTS': {
          const data = await handleGetParticipantResults({
            store,
            actor,
            quizId: route.quizId,
          });
          return jsonResponse(data, 200, corsHeaders);
        }
        case 'QM_CONTROL': {
          const body = await readJsonBody(request);
          const data = await handleControlQuiz({ store, actor, quizId: route.quizId, body, now });
          return jsonResponse(data, 200, corsHeaders);
        }
        case 'QM_PREPARE_RESULTS': {
          const data = await handlePrepareQuizResults({ store, actor, quizId: route.quizId, now });
          return jsonResponse(data, 200, corsHeaders);
        }
        case 'ADMIN_DECIDE_REPORT': {
          const body = await readJsonBody(request);
          const data = await handleDecideQuizReport({
            store,
            actor,
            quizId: route.quizId,
            body,
            now,
          });
          return jsonResponse(data, 200, corsHeaders);
        }
        case 'INTEGRITY_LOG_EVENT': {
          const body = await readJsonBody(request);
          const data = await handleLogIntegrityEvent({ store, actor, body, now });
          return jsonResponse(data, 200, corsHeaders);
        }
        case 'INTEGRITY_SUBMIT_APPEAL': {
          const body = await readJsonBody(request);
          const data = await handleSubmitAppeal({ store, actor, body, now });
          return jsonResponse(data, 200, corsHeaders);
        }
        case 'INTEGRITY_RESOLVE_APPEAL': {
          const body = await readJsonBody(request);
          const data = await handleResolveAppeal({
            store,
            actor,
            appealId: route.appealId,
            body,
            now,
          });
          return jsonResponse(data, 200, corsHeaders);
        }
        case 'ADMIN_REVIEW_INTEGRITY': {
          const body = await readJsonBody(request);
          const data = await handleAdminReviewIntegritySession({
            store,
            actor,
            sessionId: route.sessionId,
            body,
            now,
          });
          return jsonResponse(data, 200, corsHeaders);
        }
        case 'ADMIN_CONTACT_LIST': {
          const data = await handleListContactMessages({
            store,
            actor,
            url,
          });
          return jsonResponse(data, 200, corsHeaders);
        }
        case 'ADMIN_CONTACT_REVIEW': {
          const body = await readJsonBody(request);
          const data = await handleReviewContactMessage({
            store,
            actor,
            messageId: route.messageId,
            body,
            now,
          });
          return jsonResponse(data, 200, corsHeaders);
        }
        case 'ADMIN_CONTACT_DELETE': {
          const data = await handleDeleteContactMessage({
            store,
            actor,
            messageId: route.messageId,
            now,
          });
          return jsonResponse(data, 200, corsHeaders);
        }
        case 'ADMIN_TEAM_SAVE': {
          const body = await readJsonBody(request);
          const data = await handleSaveTeamMember({
            store,
            actor,
            body,
            now,
          });
          return jsonResponse(data, 200, corsHeaders);
        }
        case 'ADMIN_TEAM_REORDER': {
          const body = await readJsonBody(request);
          const data = await handleReorderTeamMembers({
            store,
            actor,
            body,
            now,
          });
          return jsonResponse(data, 200, corsHeaders);
        }
        case 'ADMIN_TEAM_DELETE': {
          const data = await handleDeleteTeamMember({
            store,
            actor,
            memberId: route.memberId,
            now,
          });
          return jsonResponse(data, 200, corsHeaders);
        }
        case 'PII_MOBILE_ENCRYPT':
        case 'PII_MOBILE_UPDATE': {
          const body = await readJsonBody(request);
          const data = await handleEncryptOrUpdateMobile({ store, env, actor, body, now });
          return jsonResponse(data, 200, corsHeaders);
        }
        case 'PII_MOBILE_MASKED': {
          const data = await handleGetMaskedMobile({ store, actor, userId: route.userId, now });
          return jsonResponse(data, 200, corsHeaders);
        }
        case 'PII_MOBILE_REVEAL': {
          const body = await readJsonBody(request);
          const data = await handleRevealMobile({ store, env, actor, body, now });
          return jsonResponse(data, 200, corsHeaders);
        }
        case 'PII_MOBILE_LOOKUP': {
          const body = await readJsonBody(request);
          const data = await handleLookupByExactMobile({ store, env, actor, body, now });
          return jsonResponse(data, 200, corsHeaders);
        }
        case 'PII_MOBILE_BATCH_DECRYPT': {
          const body = await readJsonBody(request);
          const data = await handleBatchDecryptMobiles({ store, env, actor, body, now });
          return jsonResponse(data, 200, corsHeaders);
        }
        case 'PII_MOBILE_MIGRATE': {
          const body = await readJsonBody(request);
          const data = await handleMigrateMobilePii({ store, env, actor, body, now });
          return jsonResponse(data, 200, corsHeaders);
        }
        case 'ADMIN_USER_DELETE': {
          const body = await readJsonBody(request);
          const data = await handleAdminDeleteUser({
            store,
            env,
            actor,
            userId: route.userId,
            body,
            now,
          });
          return jsonResponse(data, 200, corsHeaders);
        }
        case 'ADMIN_USER_BAN': {
          const body = await readJsonBody(request);
          const data = await handleAdminBanOrUnbanUser({
            store,
            env,
            actor,
            userId: route.userId,
            body,
            now,
          });
          return jsonResponse(data, 200, corsHeaders);
        }
      }
    } catch (err) {
      return errorResponse(err, corsHeaders);
    }
  };
}
