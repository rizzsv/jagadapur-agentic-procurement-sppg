/**
 * What a 429 says about when to ask again (KAN-43 decision 3).
 *
 * A per-minute quota refills while the run waits; a daily one does not. The
 * live run of 25 December died on the first kind, which a pause of under a
 * minute would have cured.
 *
 * Read from the structured fields of the provider's error, never from its
 * sentence: matching on text is how a library's next patch turns a wait into a
 * failure.
 *
 * Pure module.
 */

import { z } from 'zod';

export interface QuotaLimit {
  /** Whether the spent quota is a daily one, which no wait inside a run cures. */
  daily: boolean;
  /** How long the provider asked to wait, when it said. */
  retryAfterMs: number | null;
}

/** Longest wait for a quota, and the wait when a per-minute 429 names none. */
export const MAX_QUOTA_WAIT_MS = 60_000;

const QuotaErrorSchema = z.looseObject({
  error: z.looseObject({
    details: z.array(
      z.looseObject({
        retryDelay: z.string().optional(),
        violations: z.array(z.looseObject({ quotaId: z.string().optional() })).optional(),
      }),
    ),
  }),
});

/** The quota behind an error body, or null when the body does not name one. */
export function readQuotaLimit(errorBody: string): QuotaLimit | null {
  const parsed = QuotaErrorSchema.safeParse(parseJson(errorBody));
  if (!parsed.success) {
    return null;
  }
  const { details } = parsed.data.error;
  const quotaIds = details.flatMap((detail) =>
    (detail.violations ?? []).flatMap(({ quotaId }) => (quotaId === undefined ? [] : [quotaId])),
  );
  const retryAfterMs =
    details.map((detail) => parseDelay(detail.retryDelay)).find((delay) => delay !== null) ?? null;
  const daily = quotaIds.some((quotaId) => quotaId.includes('PerDay'));
  const perMinute = quotaIds.some((quotaId) => quotaId.includes('PerMinute'));

  return daily || perMinute || retryAfterMs !== null ? { daily, retryAfterMs } : null;
}

/** How long to wait before asking the same model again, or null for not at all. */
export function quotaWaitMs(quota: QuotaLimit | null, remainingMs: number): number | null {
  if (quota === null || quota.daily) {
    return null;
  }
  const wait = Math.min(quota.retryAfterMs ?? MAX_QUOTA_WAIT_MS, MAX_QUOTA_WAIT_MS);
  return wait < remainingMs ? wait : null;
}

/** A protobuf duration as JSON: seconds with a trailing `s`, such as `37.5s`. */
function parseDelay(delay: string | undefined): number | null {
  const seconds = /^(\d+(?:\.\d+)?)s$/u.exec(delay ?? '')?.[1];
  return seconds === undefined ? null : Math.ceil(Number(seconds) * 1_000);
}

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return null;
  }
}
