// ============================================================================
// WORKER HTTP ERRORS & SANITIZED JSON RESPONSES
// ============================================================================

export class WorkerHttpError extends Error {
  public readonly status: number;
  public readonly code?: string;
  public readonly details?: unknown;

  constructor(message: string, status = 400, details?: unknown, code?: string) {
    super(message);
    this.name = 'WorkerHttpError';
    this.status = status;
    this.details = details;
    this.code = code;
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
        ...(err.code ? { code: err.code } : {}),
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
      code: 'INTERNAL_ERROR',
    },
    500,
    corsHeaders
  );
}
