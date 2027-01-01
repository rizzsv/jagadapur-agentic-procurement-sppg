/**
 * The events a run streams to the panel (T-32, BACKEND.md §4).
 *
 * These schemas are in `packages/shared` because the web panel (T-35) is the
 * only consumer and it is written by somebody else: a contract that lives in
 * the API is a contract the front end has to guess at. Each event validates on
 * the way out, so a field that is renamed here fails a test rather than a demo.
 *
 * What is *not* here: Gemini's raw `content`, token counts, prompts, and
 * anything a supplier wrote. `untrusted.flagged` says that a text was suspicious
 * and who sent it, not what it said. The panel shows what the agent did; the verbatim
 * model turn is kept in `AgentStep` for the audit replay and nowhere else
 * (BACKEND.md §8).
 */

import { z } from 'zod';

import { AgentPlanSchema } from './plan.js';
import { ApprovalDecisionTypeSchema } from '../approval/gate.js';
import {
  AgentRunStatusSchema,
  AgentPhaseSchema,
  ApprovalGateSchema,
  ApprovalStatusSchema,
  UserRoleSchema,
} from '../enums.js';
import { ToolNameSchema } from '../tools/tool-declaration.js';
import { SuspiciousPatternSchema } from '../untrusted/flag.js';
import { UntrustedKindSchema } from '../untrusted/wrap.js';

/** The SSE event names, which are also the `event:` field on the wire. */
export const AgentEventNameSchema = z.enum([
  'plan.created',
  'step.started',
  'step.completed',
  'untrusted.flagged',
  'approval.requested',
  'approval.decided',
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

/**
 * A tool read text from outside that looks like an order (T-55).
 *
 * Once per source in a run, right after the step that read it. The run carries
 * on as if nothing was said, which is what the panel should show. The text
 * itself is not here: an 80-character piece of it is in the audit trail.
 */
export const UntrustedFlaggedEventSchema = z.strictObject({
  event: z.literal('untrusted.flagged'),
  runId: runIdSchema,
  at: atSchema,
  /** The step that read it. */
  sequence: z.int().nonnegative(),
  /** Who it came from: a supplier code, a bill, a delivery, an approval. */
  source: z.string().min(1).max(100),
  kind: UntrustedKindSchema,
  patterns: z.array(SuspiciousPatternSchema).min(1),
  /** One Indonesian line for the panel, in this system's own words. */
  summary: z.string().min(1).max(200),
});

/**
 * A gate opened and the run stopped (T-38 decision 5, FRONTEND.md §4).
 *
 * Carries exactly what the panel badge and the approval card's first paint
 * need, and nothing that would put the orders themselves on the wire twice: the
 * payload is read from `GET /approvals/:id` by whoever is allowed to decide,
 * which is not necessarily whoever is watching the run.
 */
export const ApprovalRequestedEventSchema = z.strictObject({
  event: z.literal('approval.requested'),
  runId: runIdSchema,
  at: atSchema,
  approvalId: z.string().min(1),
  gate: ApprovalGateSchema,
  /** The card's title line, e.g. `G1 · Kirim 15 PO, total Rp27.612.000`. */
  summary: z.string().min(1).max(200),
  payloadHash: z.string().length(64),
  expiresAt: atSchema,
  requiredRoles: z.array(UserRoleSchema).min(1),
});

/**
 * Somebody decided (decision 6).
 *
 * `status` is the approval's, not the decision's: for G4 the first APPROVE
 * leaves it `PENDING`, and a panel that read the decision alone would announce
 * a payment as approved when one of two approvers had signed.
 *
 * The rejection reason travels because the panel shows it and the agent is
 * about to be handed the same sentence as its new constraint (US-2). It is
 * written by a signed-in approver, not by a supplier.
 */
export const ApprovalDecidedEventSchema = z.strictObject({
  event: z.literal('approval.decided'),
  runId: runIdSchema,
  at: atSchema,
  approvalId: z.string().min(1),
  gate: ApprovalGateSchema,
  decision: ApprovalDecisionTypeSchema,
  decidedByRole: UserRoleSchema,
  status: ApprovalStatusSchema,
  reason: z.string().max(500).nullable(),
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

/**
 * Why a run was stopped, when the reason is about the work and not a limit
 * (KAN-28).
 *
 *  - `RULE_FAILED` — the rules still failed after every repair round.
 *  - `APPROVAL_REJECTED` — the gate was refused more often than it may be asked.
 *  - `APPROVAL_NOT_REQUESTED` — the model kept closing the run without G1.
 *  - `ORDERS_NOT_SENT` — G1 was approved and the orders never reached the
 *    outbox (T-39).
 *  - `PAYMENT_NOT_SCHEDULED` — G4 was approved and the payment was never queued
 *    (T-43).
 *  - `CLAIM_NOT_QUEUED` — G3 was approved and the claim was never queued (T-49).
 *  - `INVOICES_NOT_MATCHED` — a matching run closed without matching (T-50).
 *  - `PERIOD_NOT_LOCKED` — a closing run ended with its period still open
 *    (T-51).
 *  - `PERIOD_NOT_CLOSABLE` — the period has open work or has not ended yet.
 *  - `PERIOD_LOCKED` — the period is already locked.
 *  - `BANK_ACCOUNT_CHANGED` — a supplier's account changed or cannot be
 *    verified. Only a person outside this system can settle that.
 *  - `REPLAY_DIVERGED` — a tool answered differently from the recorded run, so
 *    the rest of the recording no longer applies (KAN-43).
 */
export const RunStopCodeSchema = z.enum([
  'RULE_FAILED',
  'APPROVAL_REJECTED',
  'APPROVAL_NOT_REQUESTED',
  'ORDERS_NOT_SENT',
  'PAYMENT_NOT_SCHEDULED',
  'CLAIM_NOT_QUEUED',
  'INVOICES_NOT_MATCHED',
  'PERIOD_NOT_LOCKED',
  'PERIOD_NOT_CLOSABLE',
  'PERIOD_LOCKED',
  'BANK_ACCOUNT_CHANGED',
  'REPLAY_DIVERGED',
]);
export type RunStopCode = z.infer<typeof RunStopCodeSchema>;

export const RunStoppedEventSchema = z.strictObject({
  event: z.literal('run.stopped'),
  runId: runIdSchema,
  at: atSchema,
  /** Why it stopped, in words a user can act on. */
  reason: z.string().min(1),
  /** The same as a code to branch on; null when a limit or a person stopped it. */
  reasonCode: RunStopCodeSchema.nullable(),
  toolCallCount: z.int().nonnegative(),
});

export const AgentEventSchema = z.discriminatedUnion('event', [
  PlanCreatedEventSchema,
  StepStartedEventSchema,
  StepCompletedEventSchema,
  UntrustedFlaggedEventSchema,
  ApprovalRequestedEventSchema,
  ApprovalDecidedEventSchema,
  RunCompletedEventSchema,
  RunFailedEventSchema,
  RunStoppedEventSchema,
]);
export type AgentEvent = z.infer<typeof AgentEventSchema>;

export type PlanCreatedEvent = z.infer<typeof PlanCreatedEventSchema>;
export type StepStartedEvent = z.infer<typeof StepStartedEventSchema>;
export type StepCompletedEvent = z.infer<typeof StepCompletedEventSchema>;
export type UntrustedFlaggedEvent = z.infer<typeof UntrustedFlaggedEventSchema>;
export type ApprovalRequestedEvent = z.infer<typeof ApprovalRequestedEventSchema>;
export type ApprovalDecidedEvent = z.infer<typeof ApprovalDecidedEventSchema>;
export type RunCompletedEvent = z.infer<typeof RunCompletedEventSchema>;
export type RunFailedEvent = z.infer<typeof RunFailedEventSchema>;
export type RunStoppedEvent = z.infer<typeof RunStoppedEventSchema>;

/**
 * The events after which no further event arrives on a stream.
 *
 * `approval.requested` is deliberately **not** one of them, although the run
 * stops there. A run waiting on a gate is paused, not finished: the next thing
 * the panel must see is `approval.decided`, on the same stream, possibly hours
 * later (ARCHITECTURE.md §1.4). Treating the pause as terminal would close the
 * stream at exactly the moment a human is expected to act on it.
 */
export const TERMINAL_AGENT_EVENTS: readonly AgentEventName[] = [
  'run.completed',
  'run.failed',
  'run.stopped',
];

export function isTerminalAgentEvent(event: AgentEvent): boolean {
  return TERMINAL_AGENT_EVENTS.includes(event.event);
}
