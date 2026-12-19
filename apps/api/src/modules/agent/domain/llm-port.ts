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

import type { ToolFunctionDeclaration, ToolName } from '@dapurjaga/shared';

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

export interface LlmTurnRequest {
  /** The system prompt. Never carries text written by a supplier (§7). */
  systemInstruction: string;
  /** The conversation so far, oldest first, model turns verbatim. */
  contents: readonly LlmContent[];
  /** Only the tools of the current phase are declared at all (§3). */
  tools: readonly ToolFunctionDeclaration[];
}

export interface LlmUsage {
  promptTokens: number | null;
  responseTokens: number | null;
  totalTokens: number | null;
}

export interface LlmTurnResult {
  /** The response content object, to be appended to the history unchanged. */
  content: LlmContent;
  /** The text parts joined, or null when the model only called tools. */
  text: string | null;
  functionCalls: readonly LlmFunctionCall[];
  /** Which model actually answered — the fallback says so here. */
  model: string;
  usage: LlmUsage | null;
}

/** What went wrong with a model call, in terms the orchestrator acts on. */
export type LlmErrorCode =
  /** 429. Retried with backoff, then the fallback model. */
  | 'RATE_LIMITED'
  /** 5xx or a transport failure. Same treatment. */
  | 'SERVER_ERROR'
  /** 4xx that retrying cannot fix: a bad request, a rejected signature. */
  | 'INVALID_REQUEST'
  /** No key, or a mode that has no model behind it. */
  | 'NOT_CONFIGURED';

export class LlmError extends Error {
  public constructor(
    public readonly code: LlmErrorCode,
    message: string,
    /** The model that failed, when one was named. */
    public readonly model: string | null = null,
  ) {
    super(message);
    this.name = 'LlmError';
  }

  /** Whether another attempt could plausibly succeed. */
  public get retryable(): boolean {
    return this.code === 'RATE_LIMITED' || this.code === 'SERVER_ERROR';
  }
}

/** One model call. Implementations throw `LlmError` and nothing else. */
export interface LlmPort {
  generate(request: LlmTurnRequest): Promise<LlmTurnResult>;
}
