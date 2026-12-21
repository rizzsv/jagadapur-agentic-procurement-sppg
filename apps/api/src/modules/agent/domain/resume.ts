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
 * `AgentStep.result` is what it said.
 *
 * Pure module (ARCHITECTURE.md §3).
 */

import type { ToolName } from '@dapurjaga/shared';

import type { LlmContent } from './llm-port.js';
import { toFunctionResponseContent, toUserTextContent } from './observation.js';

/** One stored turn, as the repository reads it back. */
export interface StoredStep {
  type: string;
  toolName: string | null;
  result: unknown;
  isError: boolean;
  /** Gemini's own content for this turn, or null for turns it did not produce. */
  modelContent: unknown;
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
function asModelContent(value: unknown): LlmContent | null {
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
 * The opening instruction is re-sent because it is not stored: it is this
 * system's own fixed sentence, identical for every run, and storing a copy
 * would be storing a constant. Everything after it comes off the rows.
 */
export function rebuildConversation(steps: readonly StoredStep[]): ResumedConversation {
  const history: LlmContent[] = [
    toUserTextContent('Susun rencana langkah untuk tujuan di atas sekarang.'),
  ];
  let toolCallCount = 0;

  for (const step of steps) {
    const modelTurn = asModelContent(step.modelContent);
    if (modelTurn !== null) {
      history.push(modelTurn);
    }

    if (step.type === 'TOOL_CALL' && step.toolName !== null) {
      toolCallCount += 1;
      history.push(
        toFunctionResponseContent(step.toolName as ToolName, {
          ok: !step.isError,
          payload: { ok: !step.isError, hasil: step.result },
        }),
      );
    }
  }

  return { history, toolCallCount, nextSequence: steps.length };
}
