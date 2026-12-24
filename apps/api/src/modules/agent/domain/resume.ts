/**
 * Rebuilding a paused run's conversation (T-38 decision 6).
 *
 * A run can wait hours on an approval, across process restarts, so resuming it
 * means reconstructing the exchange from `AgentStep` — and reconstructing it
 * *verbatim*. Gemini's thought signatures live inside the `content` object of
 * each model turn, and a turn rebuilt from its text is rejected with a 400 on
 * exactly this path (AI_AGENT.md §6). So every model turn is replayed from the
 * stored `modelContent` and never from the summary beside it.
 *
 * The tool side is different and may be rebuilt, because it was this system
 * that wrote it: a `functionResponse` is the orchestrator speaking, and
 * `AgentStep.result` is what it knew. The model was shown the digest of that,
 * and `toFunctionResponseContent` makes the same digest again here (KAN-43).
 *
 * Pure module (ARCHITECTURE.md §3).
 */

import type { LlmContent } from './llm-port.js';
import {
  declinedObservation,
  planAcceptedTurn,
  planRequestTurn,
  toFunctionResponseContent,
} from './observation.js';
import { isEmptyTurn, unrunCallNames } from './turn-sequence.js';

/** One stored turn, as the repository reads it back. */
export interface StoredStep {
  type: string;
  toolName: string | null;
  args?: unknown;
  result: unknown;
  isError: boolean;
  /** Gemini's own content for this turn, or null for turns it did not produce. */
  modelContent: unknown;
  /** Which model answered, so a run that fell back stays there (KAN-28). */
  model?: string | null;
}

/** What `act` needs to carry on where it left off. */
export interface ResumedConversation {
  history: LlmContent[];
  /** Tool calls already spent, so the run's limits still mean what they say. */
  toolCallCount: number;
  /** The next `AgentStep.sequence`, so the replay stays one row per turn. */
  nextSequence: number;
}

/**
 * Whether a stored value looks like a model turn worth replaying.
 *
 * Checked rather than cast: the column is JSON, and a turn that cannot be
 * replayed must be dropped rather than sent to the API as `{}` — which would
 * fail the whole resume for one unreadable row.
 */
export function asModelContent(value: unknown): LlmContent | null {
  if (typeof value !== 'object' || value === null || !('role' in value) || !('parts' in value)) {
    return null;
  }
  const candidate = value;
  if (!Array.isArray(candidate.parts)) {
    return null;
  }
  // Only the two roles the conversation has. Anything else is a row this
  // system did not write, and sending it back would be sending the API a turn
  // nobody can account for.
  if (candidate.role !== 'user' && candidate.role !== 'model') {
    return null;
  }
  return { role: candidate.role, parts: candidate.parts };
}

/**
 * The conversation so far, in order.
 *
 * The two fixed instructions — the one that asks for the plan and the one that
 * follows an accepted plan — are re-sent rather than read back, because they
 * are this system's own sentences, identical for every run, and storing a copy
 * would be storing a constant. Everything else comes off the rows, and both
 * come from the same functions the live loop uses so the replay cannot drift
 * away from the conversation it is replaying.
 */
export function rebuildConversation(steps: readonly StoredStep[]): ResumedConversation {
  const history: LlmContent[] = [planRequestTurn()];
  let toolCallCount = 0;

  for (const step of steps) {
    const modelTurn = asModelContent(step.modelContent);
    // An empty turn is one the live loop did not send back either: the API
    // refuses it, and it says nothing.
    if (modelTurn !== null && !isEmptyTurn(modelTurn)) {
      history.push(modelTurn);
    }

    // The same bridging turn the live loop puts after an accepted plan. It is
    // not stored, because it is this system's own fixed sentence; leaving it
    // out would hand the model a history in which it went straight from
    // planning to calling a tool, which is not what happened (KAN-21).
    if (step.type === 'PLAN' && !step.isError) {
      history.push(planAcceptedTurn());
    }

    if (step.type === 'TOOL_CALL' && step.toolName !== null) {
      toolCallCount += 1;
      history.push(
        toFunctionResponseContent(step.toolName, {
          ok: !step.isError,
          payload: readPayload(step),
        }),
      );
      // The calls the live loop declined, answered again: they are part of the
      // same stored model turn, and an unanswered one makes it illegal.
      const unrun = modelTurn === null ? [] : unrunCallNames(modelTurn, step.toolName);
      for (const name of unrun) {
        history.push(toFunctionResponseContent(name, declinedObservation(name)));
      }
    }
  }

  return { history, toolCallCount, nextSequence: steps.length };
}

/**
 * The observation as the model first read it.
 *
 * `AgentStep.result` *is* that payload. Wrapping it again, as this used to,
 * showed the resumed model every answer one level deeper than it had seen it —
 * and every error dressed as a result. A row that is not a payload is still
 * wrapped, so nothing unreadable is sent bare.
 */
function readPayload(step: StoredStep): Record<string, unknown> {
  const { result } = step;
  if (typeof result === 'object' && result !== null && 'ok' in result) {
    return { ...result };
  }
  return { ok: !step.isError, hasil: result };
}
