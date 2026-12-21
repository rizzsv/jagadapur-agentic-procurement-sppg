/**
 * The golden run's event stream, frozen as a file (T-35, KAN-23).
 *
 * `packages/shared/fixtures/agent-run-golden.events.json` holds the exact
 * sequence `GET /agent-runs/:id/stream` sends for the 4 January 2027 run: event
 * name and payload, in order. It exists so the panel can be built and tested
 * without a Gemini key, without Postgres, and without waiting minutes for a run
 * — and so that a change to what the stream sends shows up as a diff somebody
 * has to explain rather than as a panel that quietly stops rendering a step.
 *
 * **Normalised, and that is the point.** A run invents a cuid and stamps every
 * event with the current clock, so two identical runs produce two different
 * files and the diff is noise. `normaliseGoldenEvents` replaces the run id with
 * a fixed one and the timestamps with a fixed sequence, so the committed file
 * changes only when behaviour changes. Durations go to zero for the same
 * reason: how many milliseconds a tool took is real, but it is not a contract,
 * and leaving it in would make the fixture fail on a slow CI runner.
 *
 * What stays untouched is everything the panel actually reads: the order of the
 * events, which tools ran, whether each succeeded, and the Indonesian summary
 * line. Those are the contract.
 */

import { z } from 'zod';

import { AgentEventSchema, type AgentEvent } from './events.js';

/** The run id every normalised event carries, so the file is stable. */
export const GOLDEN_RUN_ID = 'run-golden-2027-01-04';

/**
 * The approval the golden run opens, with its identifiers fixed (T-38).
 *
 * Same reason as the run id: an approval's cuid and its `payloadHash` are
 * per-run values — the hash covers a payload that names the run — so leaving
 * them in would change the committed file on every run and tell the panel
 * nothing it uses. What the panel reads is the gate, the summary line and the
 * deadline, and those stay exactly as the run produced them.
 */
export const GOLDEN_APPROVAL_ID = 'apr-golden-2027-01-04-g1';
export const GOLDEN_PAYLOAD_HASH = '0'.repeat(64);

/** Where the normalised timestamps start, and the step between them. */
export const GOLDEN_RUN_STARTED_AT = '2027-01-03T17:00:00.000Z';
export const GOLDEN_EVENT_INTERVAL_MS = 1_000;

/**
 * One frame as the wire carries it.
 *
 * `event` is duplicated outside `data` on purpose: that is the SSE `event:`
 * field, and a client that dispatches on the frame name should not have to
 * parse the body to learn it. The two are checked against each other on load,
 * so a hand-edited file cannot disagree with itself.
 */
export const GoldenRunFrameSchema = z.strictObject({
  event: z.string().min(1),
  data: AgentEventSchema,
});
export type GoldenRunFrame = z.infer<typeof GoldenRunFrameSchema>;

export const GoldenRunFixtureSchema = z
  .array(GoldenRunFrameSchema)
  .min(1, 'Fixture stream kosong tidak membuktikan apa pun')
  .refine((frames) => frames.every((frame) => frame.event === frame.data.event), {
    error: 'Nama event di frame harus sama dengan event di dalam data',
  })
  .refine((frames) => frames[0]?.data.event === 'plan.created', {
    error: 'Event pertama harus plan.created: panel menampilkan rencana sebelum langkah',
  });
export type GoldenRunFixture = z.infer<typeof GoldenRunFixtureSchema>;

/**
 * Rewrites a run's events into the stable form the file holds.
 *
 * Pure, and exported so the integration test that produces the events and the
 * loader that reads them back agree by construction rather than by two people
 * remembering the same rules.
 */
export function normaliseGoldenEvents(events: readonly AgentEvent[]): GoldenRunFrame[] {
  const startedAt = Date.parse(GOLDEN_RUN_STARTED_AT);

  return events.map((event, index) => {
    const at = new Date(startedAt + index * GOLDEN_EVENT_INTERVAL_MS).toISOString();
    const normalised: AgentEvent = {
      ...event,
      runId: GOLDEN_RUN_ID,
      at,
      ...(event.event === 'step.completed' ? { durationMs: 0 } : {}),
      ...(event.event === 'approval.requested'
        ? { approvalId: GOLDEN_APPROVAL_ID, payloadHash: GOLDEN_PAYLOAD_HASH }
        : {}),
      ...(event.event === 'approval.decided' ? { approvalId: GOLDEN_APPROVAL_ID } : {}),
    };
    return { event: normalised.event, data: normalised };
  });
}

/** Validates a parsed fixture, or throws with the problem named. */
export function parseGoldenRunFixture(value: unknown): GoldenRunFixture {
  return GoldenRunFixtureSchema.parse(value);
}
