/**
 * The step plan the model writes before anything runs (T-33, AI_AGENT.md §2).
 *
 * This is the "reasoning & task decomposition" the theme asks for, and the
 * whole point of it is that a human sees it *before* a tool executes. It is
 * therefore validated rather than trusted: a plan that does not parse is a
 * planning turn that failed, not a plan with a missing field.
 *
 * Deliberately thin. The plan says what the agent intends and in what order;
 * it does not carry arguments, quantities or prices. The model is not allowed
 * to write numbers (AI_AGENT.md §7), and a plan with a `quantity` field would
 * be an invitation to.
 */

import { z } from 'zod';

import { ToolNameSchema } from '../tools/tool-declaration.js';

/** Most steps one plan may hold. */
export const PLAN_STEP_LIMIT = 12;

/**
 * One planned step.
 *
 * `tool` is nullable because a legitimate step may be a judgement the agent
 * makes from what it already has — "simpulkan apakah penawaran cukup" — and
 * forcing a tool name there would teach the model to invent one. What it may
 * not do is name a tool that does not exist, which is why the field is an enum
 * of the registry's own names rather than a string.
 */
export const AgentPlanStepSchema = z.strictObject({
  /** Short, stable, and the model's own: `s1`, `s2`, … */
  id: z
    .string()
    .trim()
    .min(1)
    .max(16)
    .regex(/^[a-z0-9-]+$/, 'id langkah hanya huruf kecil, angka, dan tanda hubung'),
  /** What this step is for, one short sentence in Indonesian. */
  tujuan: z.string().trim().min(3).max(200),
  tool: ToolNameSchema.nullable(),
});
export type AgentPlanStep = z.infer<typeof AgentPlanStepSchema>;

export const AgentPlanSchema = z.strictObject({
  steps: z.array(AgentPlanStepSchema).min(1).max(PLAN_STEP_LIMIT),
});
export type AgentPlan = z.infer<typeof AgentPlanSchema>;

/**
 * Parses a plan the model wrote, as text.
 *
 * The model answers with a JSON object in a text part, so the failure modes are
 * two and worth telling apart: text that is not JSON at all, and JSON that is
 * not a plan. Both come back as a reason the orchestrator can hand straight
 * back to the model on the retry (AI_AGENT.md §2, at most two).
 */
export function parseAgentPlan(text: string): { ok: true; plan: AgentPlan } | ParsedPlanFailure {
  let parsed: unknown;
  try {
    parsed = JSON.parse(stripCodeFence(text));
  } catch {
    return { ok: false, reason: 'BUKAN_JSON', message: 'Balasan bukan JSON yang bisa dibaca.' };
  }

  const result = AgentPlanSchema.safeParse(parsed);
  if (result.success) {
    return { ok: true, plan: result.data };
  }
  return {
    ok: false,
    reason: 'BUKAN_RENCANA',
    message: result.error.issues
      .map((issue) => `${issue.path.join('.') || '(akar)'}: ${issue.message}`)
      .join('; '),
  };
}

export interface ParsedPlanFailure {
  ok: false;
  reason: 'BUKAN_JSON' | 'BUKAN_RENCANA';
  /** Indonesian, short, and safe to send back to the model as an observation. */
  message: string;
}

/**
 * Removes a ```json fence if the model wrapped its answer in one.
 *
 * Asking for bare JSON and also accepting a fenced block is not indulgence: a
 * fence is the single most common way a chat-tuned model answers "reply with
 * JSON", and failing the turn over three backticks would spend a retry on
 * nothing.
 */
function stripCodeFence(text: string): string {
  const fenced = /^\s*```(?:json)?\s*\n([\s\S]*?)\n?\s*```\s*$/u.exec(text);
  return (fenced?.[1] ?? text).trim();
}
