import {
  RunStopError,
  type LlmPort,
  type LlmTurnRequest,
  type LlmTurnResult,
} from '../domain/llm-port.js';
import { isClosingRun } from '../domain/close-run.js';
import { readClaimTargets } from '../domain/claim-run.js';
import { readMatchTargets } from '../domain/match-run.js';
import { readPaymentTargets } from '../domain/payment-run.js';
import {
  buildClaimPlan,
  buildClosePlan,
  buildMatchPlan,
  buildPaymentPlan,
  buildTemplatePlan,
  decideNextMove,
  resolveServiceDates,
  UNCLEAR_DATES,
  type NextMove,
} from '../domain/rule-based-plan.js';

/** What `AgentStep.model` says of a turn no model produced. */
export const MANUAL_MODEL = 'manual';

/**
 * `AGENT_MODE=manual`: the model's seat, taken by rules (KAN-43 decision 6).
 *
 * Behind the same port, so the loop, the gates, the audit trail and the panel's
 * events are the ones a live run has. Holds no state: every turn is decided
 * from the run it is handed.
 */
export class RuleBasedPlanner implements LlmPort {
  public generate({ run }: LlmTurnRequest): Promise<LlmTurnResult> {
    return Promise.resolve().then(() =>
      toTurnResult(run.acting ? decideNextMove(run) : planMove(run), MANUAL_MODEL),
    );
  }
}

function planMove(run: LlmTurnRequest['run']): NextMove {
  if (isClosingRun(run.goal)) {
    return { kind: 'text', text: buildClosePlan() };
  }
  const claimed = readClaimTargets(run.goal);
  if (claimed !== null) {
    return { kind: 'text', text: buildClaimPlan(claimed) };
  }
  const payable = readPaymentTargets(run.goal);
  if (payable !== null) {
    return { kind: 'text', text: buildPaymentPlan(payable) };
  }
  const matching = readMatchTargets(run.goal);
  if (matching !== null) {
    return { kind: 'text', text: buildMatchPlan(matching) };
  }
  const dates = resolveServiceDates(run);
  return dates === null ? UNCLEAR_DATES : { kind: 'text', text: buildTemplatePlan(dates) };
}

/** A decided move as the turn a model would have answered with. */
export function toTurnResult(move: NextMove, model: string): LlmTurnResult {
  if (move.kind === 'stop') {
    throw new RunStopError(move.code, move.reason);
  }
  if (move.kind === 'text') {
    return {
      content: { role: 'model', parts: [{ text: move.text }] },
      text: move.text,
      functionCalls: [],
      model,
      usage: null,
    };
  }
  const { name, args } = move;
  return {
    content: { role: 'model', parts: [{ functionCall: { name, args } }] },
    text: null,
    functionCalls: [{ name, args, planStepId: null }],
    model,
    usage: null,
  };
}
