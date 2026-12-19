/**
 * The events a run streams to the panel (T-32, BACKEND.md §4).
 *
 * These schemas are in `packages/shared` because the web panel (T-35) is the
 * only consumer and it is written by somebody else: a contract that lives in
 * the API is a contract the front end has to guess at. Each event validates on
 * the way out, so a field that is renamed here fails a test rather than a demo.
 *
 * What is *not* here: Gemini's raw `content`, token counts, prompts, and
 * anything a supplier wrote. The panel shows what the agent did; the verbatim
 * model turn is kept in `AgentStep` for the audit replay and nowhere else
 * (BACKEND.md §8).
 */

import { z } from 'zod';

import { AgentPlanSchema } from './plan.js';
import { AgentRunStatusSchema, AgentPhaseSchema } from '../enums.js';
import { ToolNameSchema } from '../tools/tool-declaration.js';

/** The SSE event names, which are also the `event:` field on the wire. */
export const AgentEventNameSchema = z.enum([
  'plan.created',
  'step.started',
  'step.completed',
  'run.completed',
  'run.failed',
  'run.stopped',
]);
export type AgentEventName = z.infer<typeof AgentEventNameSchema>;

const runIdSchema = z.string().min(1);
const atSchema = z.iso.datetime();

/**
 * The plan, sent before any tool runs.
 *
 * Ordering is the guarantee that matters and it is tested: a panel that showed
 * the first tool result before the plan would be showing an agent that acted
 * before it thought, which is the opposite of what the plan is for.
 */
export const PlanCreatedEventSchema = z.strictObject({
  event: z.literal('plan.created'),
  runId: runIdSchema,
  at: atSchema,
  plan: AgentPlanSchema,
  /** Which prompt wrote it, so a replay can be explained (AI_AGENT.md §5). */
  promptVersion: z.string().min(1),
});

export const StepStartedEventSchema = z.strictObject({
  event: z.literal('step.started'),
  runId: runIdSchema,
  at: atSchema,
  sequence: z.int().nonnegative(),
  toolName: ToolNameSchema,
  /** The plan step this belongs to, when the model named one. */
  planStepId: z.string().min(1).nullable(),
});

export const StepCompletedEventSchema = z.strictObject({
  event: z.literal('step.completed'),
  runId: runIdSchema,
  at: atSchema,
  sequence: z.int().nonnegative(),
  toolName: ToolNameSchema,
  ok: z.boolean(),
  /** One short Indonesian line for the panel, never a dump of the result. */
  summary: z.string().min(1).max(400),
  errorCode: z.string().min(1).nullable(),
  durationMs: z.int().nonnegative(),
});

export const RunCompletedEventSchema = z.strictObject({
  event: z.literal('run.completed'),
  runId: runIdSchema,
  at: atSchema,
  status: AgentRunStatusSchema,
  phase: AgentPhaseSchema,
  toolCallCount: z.int().nonnegative(),
  /** What the run concluded, in Indonesian, for the panel and the report. */
  summary: z.string().min(1),
});

export const RunFailedEventSchema = z.strictObject({
  event: z.literal('run.failed'),
  runId: runIdSchema,
  at: atSchema,
  errorCode: z.string().min(1),
  errorMessage: z.string().min(1),
  toolCallCount: z.int().nonnegative(),
});

export const RunStoppedEventSchema = z.strictObject({
  event: z.literal('run.stopped'),
  runId: runIdSchema,
  at: atSchema,
  /** Which limit was reached, in words a user can act on. */
  reason: z.string().min(1),
  toolCallCount: z.int().nonnegative(),
});

export const AgentEventSchema = z.discriminatedUnion('event', [
  PlanCreatedEventSchema,
  StepStartedEventSchema,
  StepCompletedEventSchema,
  RunCompletedEventSchema,
  RunFailedEventSchema,
  RunStoppedEventSchema,
]);
export type AgentEvent = z.infer<typeof AgentEventSchema>;

export type PlanCreatedEvent = z.infer<typeof PlanCreatedEventSchema>;
export type StepStartedEvent = z.infer<typeof StepStartedEventSchema>;
export type StepCompletedEvent = z.infer<typeof StepCompletedEventSchema>;
export type RunCompletedEvent = z.infer<typeof RunCompletedEventSchema>;
export type RunFailedEvent = z.infer<typeof RunFailedEventSchema>;
export type RunStoppedEvent = z.infer<typeof RunStoppedEventSchema>;

/** The events after which no further event arrives on a stream. */
export const TERMINAL_AGENT_EVENTS: readonly AgentEventName[] = [
  'run.completed',
  'run.failed',
  'run.stopped',
];

export function isTerminalAgentEvent(event: AgentEvent): boolean {
  return TERMINAL_AGENT_EVENTS.includes(event.event);
}
