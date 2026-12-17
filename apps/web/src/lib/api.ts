import { ErrorEnvelopeSchema, HealthResponseSchema, type HealthResponse } from '@dapurjaga/shared';

/**
 * Typed API client.
 *
 * Every response is validated with the shared Zod schema before it is used
 * (FRONTEND.md §3.2), so a contract change surfaces here rather than as a blank
 * panel somewhere in the UI.
 */

const API_BASE_URL = process.env.NEXT_PUBLIC_API_BASE_URL ?? 'http://localhost:8080';

export class ApiError extends Error {
  public readonly code: string;
  public readonly status: number;

  public constructor(code: string, message: string, status: number) {
    super(message);
    this.name = 'ApiError';
    this.code = code;
    this.status = status;
  }
}

async function readError(response: Response): Promise<ApiError> {
  const body: unknown = await response.json().catch(() => null);
  const parsed = ErrorEnvelopeSchema.safeParse(body);
  if (parsed.success) {
    return new ApiError(parsed.data.error.code, parsed.data.error.message, response.status);
  }
  return new ApiError(
    'UNEXPECTED_ERROR',
    'Server mengembalikan respons yang tidak dikenali',
    response.status,
  );
}

/**
 * Reads the API health endpoint.
 *
 * `cache: 'no-store'` is deliberate: a cached health check reports the state of
 * some earlier minute, which is worse than no check. Cloud Run and Neon both
 * cold start (INFRA.md §9), so the caller handles a slow first response.
 */
export async function fetchHealth(signal?: AbortSignal): Promise<HealthResponse> {
  const response = await fetch(`${API_BASE_URL}/api/v1/health`, {
    cache: 'no-store',
    headers: { accept: 'application/json' },
    ...(signal ? { signal } : {}),
  });

  if (!response.ok) {
    throw await readError(response);
  }

  const body: unknown = await response.json();
  const parsed = HealthResponseSchema.safeParse(body);
  if (!parsed.success) {
    throw new ApiError(
      'INVALID_RESPONSE',
      'Respons /health tidak sesuai kontrak yang disepakati',
      response.status,
    );
  }
  return parsed.data;
}

export { API_BASE_URL };
