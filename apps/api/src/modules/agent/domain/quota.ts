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

/** Most times one turn waits out a 429, both models together (KAN-24). */
export const MAX_QUOTA_WAITS_PER_TURN = 3;

/**
 * How long to wait before asking the same model again, or null for not at all.
 *
 * The longer of what the provider asked for and what our own window says. The
 * live run of 25 December was told to wait two seconds, did, and was refused
 * again: the minute it had filled was nowhere near over.
 */
export function quotaWaitMs(
  quota: QuotaLimit,
  clock: { windowEmptyMs: number; remainingMs: number },
): number | null {
  if (quota.daily) {
    return null;
  }
  const asked = quota.retryAfterMs ?? MAX_QUOTA_WAIT_MS;
  const wait = Math.min(Math.max(asked, clock.windowEmptyMs), MAX_QUOTA_WAIT_MS);
  return wait < clock.remainingMs ? wait : null;
}

/**
 * Said to whoever is watching the demo, so it names the way out. Google's day
 * ends at midnight Pacific time.
 */
const DAILY_QUOTA_SPENT =
  'yang habis kuota harian Gemini untuk semua pengunjung demo ini. Kuota kembali tengah malam waktu Pasifik (sekitar 15.00 WIB); mulai run baru sesudah itu.';

/** What was tried before a quota ended the turn, for whoever reads the failure. */
export function describeQuotaGiveUp(turn: {
  daily: boolean;
  waitCount: number;
  waitedMs: number;
  waitsSpent: boolean;
}): string {
  const waited =
    turn.waitCount === 0
      ? 'Belum menunggu kuota sama sekali'
      : `Sudah menunggu kuota ${String(turn.waitCount)} kali, total ${String(Math.ceil(turn.waitedMs / 1_000))} detik`;
  if (turn.daily) {
    return `${waited}; ${DAILY_QUOTA_SPENT}`;
  }
  return turn.waitsSpent
    ? `${waited}; batas menunggu per giliran habis.`
    : `${waited}; sisa waktu run tidak cukup untuk menunggu lagi.`;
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
