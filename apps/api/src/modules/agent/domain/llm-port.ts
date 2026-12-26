/**
 * The orchestrator's view of a language model (T-32, decision 1).
 *
 * A port rather than the SDK, for one reason above the others: every test in
 * this module drives the loop with a hand-written sequence of answers, so the
 * loop is tested without a network, without a key, and without a bill
 * (`ScriptedLlm`). Gemini sits behind this interface in `infrastructure/`.
 *
 * Pure module: types and errors only. Nothing here imports `@google/genai`.
 */

import type { RunStopCode, ToolFunctionDeclaration, ToolName } from '@dapurjaga/shared';

import type { QuotaLimit } from './quota.js';
import type { SourcingProgress } from './sourcing-progress.js';

/**
 * One turn of the conversation, kept **verbatim**.
 *
 * `parts` is `unknown[]` on purpose. A model turn carries a thought signature
 * inside its parts, and Gemini rejects a resumed conversation whose signature
 * was rebuilt from text (AI_AGENT.md §6). Treating the parts as opaque is what
 * makes "send it back exactly as it came" the only thing the orchestrator can
 * do with them.
 */
export interface LlmContent {
  readonly role: 'user' | 'model';
  readonly parts: readonly unknown[];
}

export interface LlmFunctionCall {
  name: ToolName;
  /** Whatever the model sent; validated by the registry, never trusted here. */
  args: unknown;
  /** The plan step the model said this belongs to, when it said one. */
  planStepId: string | null;
}

/**
 * Where the run stands, for a planner that is not a language model (KAN-43).
 *
 * Gemini reads the conversation and ignores this. The rule-based planner and
 * the recording read this and ignore the conversation. It is handed over on
 * every turn, rather than remembered by the adapter, because one adapter serves
 * every run and a run may be resumed in another process.
 */
export interface RunView {
  runId: string;
  sppgId: string;
  goal: string;
  serviceDates: readonly string[];
  /** Model turns already taken in this run, so also this turn's index. */
  turnIndex: number;
  /** False while the plan is being asked for. */
  acting: boolean;
  /** What a human decided about G1, once they have. */
  gate: 'NONE' | 'APPROVED' | 'REJECTED';
  /** The approval that decided it, or null before one has. */
  approvalId: string | null;
  /** How the last tool call ended, or null before the first. */
  lastCall: LastToolCall | null;
  sourcing: SourcingProgress;
  /** The model name the last turn answered with, empty before the first. */
  model: string;
}

export interface LastToolCall {
  /** The `AgentStep.sequence` it was stored under. */
  sequence: number;
  toolName: ToolName;
  errorCode: string | null;
  errorMessage: string | null;
}

export interface LlmTurnRequest {
  /** The system prompt. Never carries text written by a supplier (§7). */
  systemInstruction: string;
  /** The conversation so far, oldest first, model turns verbatim. */
  contents: readonly LlmContent[];
  /** Only the tools of the current phase are declared at all (§3). */
  tools: readonly ToolFunctionDeclaration[];
  /**
   * How long this turn may take in all, retries and fallback included, or null
   * for no ceiling beyond the adapter's own.
   *
   * The run's remaining time, passed down. Without it the run's five-minute
   * limit was only ever checked *between* turns, so one slow call ran past the
   * limit with nobody able to interrupt it — which is exactly how the second
   * live run ended: `STOPPED` after two tool calls, three minutes a turn
   * (AI_AGENT.md §2, KAN-21).
   */
  budgetMs: number | null;
  /**
   * Skip the primary model and go straight to the fallback.
   *
   * Set for the rest of a run once the primary has failed in it. The live runs
   * of December paid for that failure again on every turn — ninety seconds of
   * timeouts before a fallback that answered in two (KAN-28 decision 7). Held
   * by the run rather than by the adapter, which every run shares.
   */
  useFallback?: boolean;
  run: RunView;
}

export interface LlmUsage {
  promptTokens: number | null;
  responseTokens: number | null;
  totalTokens: number | null;
  /**
   * Tokens the model spent thinking, when it says.
   *
   * Recorded because it is the number that explains a slow turn. 318 tokens of
   * answer after 163 seconds says nothing on its own; the thinking count says
   * where the time went, and whether `GEMINI_THINKING_LEVEL` is doing anything
   * (KAN-21 decision 4).
   */
  thoughtTokens: number | null;
}

export interface LlmTurnResult {
  /** The response content object, to be appended to the history unchanged. */
  content: LlmContent;
  /** The text parts joined, or null when the model only called tools. */
  text: string | null;
  functionCalls: readonly LlmFunctionCall[];
  /** Which model actually answered — the fallback says so here. */
  model: string;
  /** Whether the fallback model answered, so the run can stay on it. */
  usedFallback?: boolean;
  usage: LlmUsage | null;
  /** Of this turn's time, how much was spent waiting for a quota, 429 or not. */
  quotaWaitMs?: number;
}

/** What went wrong with a model call, in terms the orchestrator acts on. */
export type LlmErrorCode =
  /** 429. Waited out when the quota refills per minute, then the fallback model. */
  | 'RATE_LIMITED'
  /** 5xx or a transport failure. Same treatment. */
  | 'SERVER_ERROR'
  /** 4xx that retrying cannot fix: a bad request, a rejected signature. */
  | 'INVALID_REQUEST'
  /** No key, or a mode that has no model behind it. */
  | 'NOT_CONFIGURED';

/** Longest provider message kept. Enough to read, short enough for a log line. */
export const LLM_ERROR_DETAIL_LIMIT = 500;

/** What is known about a failure besides our own sentence for it. */
export interface LlmErrorContext {
  /** The model that failed, when one was named. */
  model?: string | null;
  /**
   * What the provider actually said, truncated.
   *
   * The first live run failed with `INVALID_REQUEST` and nothing else: the
   * adapter mapped the status onto a code and threw the API's own sentence
   * away, so the reason for the `400` was never visible anywhere. The code
   * stays the thing that is matched on — matching on text is how a library's
   * next patch turns a retryable failure into a fatal one — and this is what a
   * person reads.
   *
   * It never carries the key or the prompt: it is the provider's message and
   * nothing of ours (SECURITY.md §3.7).
   */
  detail?: string | null;
  /** The quota a 429 named, when it named one. */
  quota?: QuotaLimit | null;
}

export class LlmError extends Error {
  public readonly model: string | null;
  public readonly detail: string | null;
  public readonly quota: QuotaLimit | null;

  /**
   * Three parameters, with the last a bundle: `max-params` is 3 and the model
   * and the detail belong together anyway — both describe the same failure
   * from the provider's side rather than ours.
   */
  public constructor(
    public readonly code: LlmErrorCode,
    message: string,
    context: LlmErrorContext = {},
  ) {
    super(message);
    this.name = 'LlmError';
    this.model = context.model ?? null;
    this.detail = context.detail ?? null;
    this.quota = context.quota ?? null;
  }

  /** Whether another attempt could plausibly succeed. */
  public get retryable(): boolean {
    return this.code === 'RATE_LIMITED' || this.code === 'SERVER_ERROR';
  }
}

/**
 * A planner ending the run on purpose, with the reason the user will read.
 *
 * Not a failure: nothing broke. The orchestrator turns it into `run.stopped`.
 */
export class RunStopError extends Error {
  public constructor(
    public readonly code: RunStopCode | null,
    reason: string,
  ) {
    super(reason);
    this.name = 'RunStopError';
  }
}

/** One model turn. Implementations throw `LlmError` or `RunStopError` only. */
export interface LlmPort {
  generate(request: LlmTurnRequest): Promise<LlmTurnResult>;
}
