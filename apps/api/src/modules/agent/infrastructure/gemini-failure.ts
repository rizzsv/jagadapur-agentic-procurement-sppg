import { ApiError } from '@google/genai';

/**
 * Why a Gemini call failed, in words that are safe to log.
 *
 * `SERVER_ERROR` covers a timeout, a 503 and a reset socket alike, because the
 * retry ladder answers all three the same way. Whoever reads the log needs them
 * apart: the live smoke lost its primary model three times and nothing said how.
 *
 * Only codes come out of here. The provider's message and the thrown error's
 * text may quote the request, so neither is copied (SECURITY.md §3.7).
 */
export function describeGeminiFailure(error: unknown, timeoutMs: number): string {
  if (error instanceof ApiError) {
    return ['HTTP', String(error.status), readStatusName(error.message)].filter(Boolean).join(' ');
  }
  if (isAbort(error)) {
    return `timeout ${String(timeoutMs)} ms`;
  }
  return `jaringan ${asCode(readCause(error)) ?? 'tanpa kode'}`;
}

/** A 200 with nothing in it, and the reason the model gave for stopping. */
export function describeEmptyAnswer(finishReason: string | undefined): string {
  return `jawaban kosong ${asCode(finishReason) ?? 'tanpa alasan'}`;
}

/**
 * Whether this is the deadline firing rather than the network failing.
 *
 * `AbortSignal.timeout` rejects with a `TimeoutError`, and an explicit
 * `controller.abort()` with an `AbortError`; both arrive as a `DOMException`
 * whose name is the only thing that distinguishes them from a reset socket.
 */
export function isAbort(error: unknown): boolean {
  if (typeof error !== 'object' || error === null || !('name' in error)) {
    return false;
  }
  const { name } = error;
  return name === 'TimeoutError' || name === 'AbortError';
}

/** `UNAVAILABLE` and its like, out of the JSON body the SDK puts in `message`. */
function readStatusName(message: string): string {
  try {
    const body = JSON.parse(message) as { error?: { status?: unknown } } | null;
    return asCode(body?.error?.status) ?? '';
  } catch {
    return '';
  }
}

/** `fetch` hides the socket's own code one level down, in `cause`. */
function readCause(error: unknown): unknown {
  if (!(error instanceof Error) || typeof error.cause !== 'object' || error.cause === null) {
    return undefined;
  }
  return 'code' in error.cause ? error.cause.code : undefined;
}

/** The value if it looks like a constant, and nothing at all if it is prose. */
function asCode(value: unknown): string | null {
  return typeof value === 'string' && /^[A-Z][A-Z0-9_]{1,59}$/.test(value) ? value : null;
}
