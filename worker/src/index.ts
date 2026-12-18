// ============================================================================
// CLOUDFLARE WORKER MODULE ENTRYPOINT
// ============================================================================

import { createWorkerFetchHandler } from './router';
import type { WorkerEnv } from './types';

const handler = createWorkerFetchHandler();

export default {
  fetch(request: Request, env: WorkerEnv): Promise<Response> {
    return handler(request, env);
  },
};
