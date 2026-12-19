import type { LlmError } from '../domain/llm-port.js';
import { type LlmPort, type LlmTurnRequest, type LlmTurnResult } from '../domain/llm-port.js';

/**
 * A model whose answers are written by hand (T-32, decision 1).
 *
 * Every test of the loop uses this: the orchestrator's job is to sequence
 * turns, validate what comes back and stop when it should, and none of that is
 * made more true by asking a real model. A test that called Gemini would be
 * slow, would need a key, would cost money, and would fail for reasons that
 * have nothing to do with the code under test.
 *
 * It also records what it was asked, because half of what the orchestrator
 * promises is about the *request*: that only this phase's tools were declared,
 * and that the previous model turn came back byte for byte (AI_AGENT.md §6).
 */

/** One scripted answer: a result, or a failure to raise instead. */
export type ScriptedTurn =
  { kind: 'result'; result: LlmTurnResult } | { kind: 'error'; error: LlmError };

export class ScriptedLlm implements LlmPort {
  private index = 0;
  /** Every request, in order, for the test to assert against. */
  public readonly requests: LlmTurnRequest[] = [];

  public constructor(private readonly turns: readonly ScriptedTurn[]) {}

  public get callCount(): number {
    return this.index;
  }

  public generate(request: LlmTurnRequest): Promise<LlmTurnResult> {
    // The history is copied, not referenced: the orchestrator keeps appending
    // to the same array, so a stored reference would show every assertion the
    // *final* conversation rather than the one this turn was sent.
    this.requests.push({ ...request, contents: [...request.contents] });
    const turn = this.turns[this.index];
    this.index += 1;

    if (turn === undefined) {
      // Louder than returning an empty answer: a loop that asked for one turn
      // more than the script has is a loop that did not stop when it should,
      // and that is exactly the bug these tests exist to catch.
      return Promise.reject(
        new Error(
          `ScriptedLlm kehabisan giliran: diminta giliran ke-${String(this.index)} dari ${String(this.turns.length)}.`,
        ),
      );
    }
    if (turn.kind === 'error') {
      return Promise.reject(turn.error);
    }
    return Promise.resolve(turn.result);
  }
}
