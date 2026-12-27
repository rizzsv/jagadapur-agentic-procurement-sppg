/**
 * The limits that stop a run (AI_AGENT.md §2, §7).
 *
 * A loop that never ends is the failure mode an agent has that ordinary code
 * does not, and "the model will stop on its own" is not a control. Both limits
 * are counted here, from values the caller passes and a clock the caller
 * injects, so the test for "five minutes" takes microseconds and does not
 * depend on when it runs.
 *
 * Pure module: no `Date.now()`, no config, no I/O.
 */

/** Values from configuration, so a demo can lower them without a deploy. */
export interface RunLimits {
  maxToolCalls: number;
  maxRunMs: number;
}

export interface RunProgress {
  toolCallCount: number;
  /** Milliseconds since the run started, as the caller measured them. */
  elapsedMs: number;
}

export type LimitBreach =
  { limit: 'TOOL_CALLS'; reason: string } | { limit: 'DURATION'; reason: string };

/**
 * Which limit the run has reached, or null.
 *
 * Checked *before* the next tool call rather than after, so the count is the
 * number of calls actually made and the message can be honest about it. The
 * reason is Indonesian and names the number, because it is shown to the user
 * as `run.stopped` and "batas tercapai" alone tells them nothing.
 */
export function findLimitBreach(progress: RunProgress, limits: RunLimits): LimitBreach | null {
  if (progress.toolCallCount >= limits.maxToolCalls) {
    return {
      limit: 'TOOL_CALLS',
      reason: `Batas ${String(limits.maxToolCalls)} pemanggilan tool tercapai; run dihentikan sebelum panggilan berikutnya.`,
    };
  }
  if (progress.elapsedMs >= limits.maxRunMs) {
    return {
      limit: 'DURATION',
      reason: `Batas waktu ${String(Math.round(limits.maxRunMs / 1_000))} detik per run tercapai; run dihentikan.`,
    };
  }
  return null;
}

/** Most times one step may be retried after the model sent bad arguments. */
export const MAX_ARGUMENT_RETRIES_PER_STEP = 2;
/** Most times a run is told it may not close before asking for G1 (KAN-28). */
export const MAX_CLOSING_REMINDERS = 2;
/** Most reallocate-and-recheck rounds after the rules first fail (KAN-28). */
export const MAX_REPAIR_ROUNDS = 2;
/** Most times a gate may be asked for again after a rejection (US-2, KAN-28). */
export const MAX_REPLANS_AFTER_REJECTION = 2;
/**
 * Most times a run may be carried on after its process was cut off.
 *
 * Closing the panel is enough to cut a run off, and each return pays for a model
 * turn again. Without this, one admitted run would buy as many as somebody cares
 * to reopen.
 */
export const MAX_RECOVERIES = 10;
/** Most times the planning turn may be asked again for a valid plan. */
export const MAX_PLAN_RETRIES = 2;
/** Most times one model call is retried after 429 or 5xx, per model. */
export const MAX_TRANSPORT_RETRIES = 2;
