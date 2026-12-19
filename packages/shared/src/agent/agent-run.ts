/**
 * What `POST /agent-runs` takes and what `GET /agent-runs/:id` gives back
 * (BACKEND.md §4).
 *
 * The request is two fields and no more. `periodId`, `sppgId` and the rule
 * config version are the run's own context, decided by the orchestrator, never
 * sent by a client and never by the model (AI_AGENT.md §4) — a goal that could
 * name its own period would be a goal that could shop from another kitchen's
 * budget.
 */

import { z } from 'zod';

import { AgentPlanSchema } from './plan.js';
import { AgentRunStatusSchema, AgentModeSchema, AgentPhaseSchema } from '../enums.js';
import { ServiceDateSchema } from '../tools/common.js';
import { ToolNameSchema } from '../tools/tool-declaration.js';

/** Most service dates one goal may name, matching the menu day limit. */
export const AGENT_GOAL_DATE_LIMIT = 10;

export const StartAgentRunRequestSchema = z.strictObject({
  /** What the user asked for, in their own words. */
  goal: z.string().trim().min(3).max(500),
  /**
   * The days the goal is about, when the user named any.
   *
   * Carried separately from the prose rather than parsed out of it: "besok" is
   * a date the server knows and the model does not, and a model that guessed
   * the date would be guessing which day's menu gets bought.
   */
  serviceDates: z.array(ServiceDateSchema).min(1).max(AGENT_GOAL_DATE_LIMIT).optional(),
});
export type StartAgentRunRequest = z.infer<typeof StartAgentRunRequestSchema>;

export const StartAgentRunResponseSchema = z.strictObject({
  runId: z.string().min(1),
  status: AgentRunStatusSchema,
});
export type StartAgentRunResponse = z.infer<typeof StartAgentRunResponseSchema>;

/** One step as the panel and the history endpoint see it: never raw content. */
export const AgentStepSummarySchema = z.strictObject({
  sequence: z.int().nonnegative(),
  type: z.enum(['PLAN', 'MODEL_MESSAGE', 'TOOL_CALL', 'OBSERVATION', 'APPROVAL_WAIT']),
  toolName: ToolNameSchema.nullable(),
  ok: z.boolean(),
  errorCode: z.string().min(1).nullable(),
  durationMs: z.int().nonnegative().nullable(),
  at: z.iso.datetime(),
  /** One short Indonesian line; the full result stays in the database. */
  summary: z.string().max(400),
});
export type AgentStepSummary = z.infer<typeof AgentStepSummarySchema>;

export const AgentRunDetailSchema = z.strictObject({
  runId: z.string().min(1),
  periodId: z.string().min(1),
  goal: z.string().min(1),
  status: AgentRunStatusSchema,
  phase: AgentPhaseSchema,
  mode: AgentModeSchema,
  promptVersion: z.string().min(1),
  model: z.string().min(1),
  ruleConfigVersion: z.int().positive(),
  plan: AgentPlanSchema.nullable(),
  toolCallCount: z.int().nonnegative(),
  stoppedReason: z.string().min(1).nullable(),
  errorCode: z.string().min(1).nullable(),
  errorMessage: z.string().min(1).nullable(),
  startedAt: z.iso.datetime(),
  finishedAt: z.iso.datetime().nullable(),
  steps: z.array(AgentStepSummarySchema),
});
export type AgentRunDetail = z.infer<typeof AgentRunDetailSchema>;
