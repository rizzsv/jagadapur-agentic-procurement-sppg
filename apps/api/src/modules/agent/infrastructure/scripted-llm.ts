import type { LlmError } from '../domain/llm-port.js';
import { type LlmPort, type LlmTurnRequest, type LlmTurnResult } from '../domain/llm-port.js';
import {
  describeTurnSequenceViolations,
  findTurnSequenceViolations,
  type TurnSequenceViolation,
} from '../domain/turn-sequence.js';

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
 *
 * **And it checks the shape of every request.** It used to accept anything,
 * which is how a loop that sent Gemini a conversation ending with the model's
 * own turn passed every test and then died with a `400` on the first live run.
 * A stub that accepts what the real API refuses is a stub that certifies bugs,
 * so the same `findTurnSequenceViolations` the adapter runs runs here too.
 */

/** One scripted answer: a result, or a failure to raise instead. */
export type ScriptedTurn =
  { kind: 'result'; result: LlmTurnResult } | { kind: 'error'; error: LlmError };

export class ScriptedLlm implements LlmPort {
  private index = 0;
  /** Every request, in order, for the test to assert against. */
  public readonly requests: LlmTurnRequest[] = [];
  /**
   * Every rule an incoming request broke, with the turn number it was asked on.
   *
   * Collected as well as thrown, so a test can report *all* of them instead of
   * stopping the run at the first — which is what made the replay bug visible
   * behind the live one.
   */
  public readonly violations: { turn: number; violation: TurnSequenceViolation }[] = [];

  public constructor(private readonly turns: readonly ScriptedTurn[]) {}

  public get callCount(): number {
    return this.index;
  }

  public generate(request: LlmTurnRequest): Promise<LlmTurnResult> {
    // The history is copied, not referenced: the orchestrator keeps appending
    // to the same array, so a stored reference would show every assertion the
    // *final* conversation rather than the one this turn was sent.
    this.requests.push({ ...request, contents: [...request.contents] });
    const broken = findTurnSequenceViolations(request.contents);
    for (const violation of broken) {
      this.violations.push({ turn: this.index, violation });
    }
    const turn = this.turns[this.index];
    this.index += 1;

    if (broken.length > 0) {
      // Refused, not answered. The real API would refuse it, and a stub that
      // answers anyway is how this bug reached production: the test asserting
      // the run's outcome would go green over a conversation Gemini rejects.
      return Promise.reject(
        new Error(
          `ScriptedLlm menolak request giliran ke-${String(this.index - 1)}: ${describeTurnSequenceViolations(broken)}`,
        ),
      );
    }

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
