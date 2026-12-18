// ============================================================================
// WORKER HTTP ERRORS & SANITIZED JSON RESPONSES
// ============================================================================

export class WorkerHttpError extends Error {
  public readonly status: number;
  public readonly details?: unknown;

  constructor(message: string, status = 400, details?: unknown) {
    super(message);
    this.name = 'WorkerHttpError';
    this.status = status;
    this.details = details;
  }
}

export function jsonResponse(
  body: unknown,
  status = 200,
  corsHeaders: Record<string, string> = {}
): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
      ...corsHeaders,
    },
  });
}

export function errorResponse(
  err: unknown,
  corsHeaders: Record<string, string> = {}
): Response {
  if (err instanceof WorkerHttpError) {
    return jsonResponse(
      {
        error: err.message,
        ...(err.details !== undefined ? { details: err.details } : {}),
      },
      err.status,
      corsHeaders
    );
  }

  // Never leak stack traces, private keys, or internal upstream error payloads
  return jsonResponse(
    {
      error: 'An internal server error occurred while processing the request.',
    },
    500,
    corsHeaders
  );
}
