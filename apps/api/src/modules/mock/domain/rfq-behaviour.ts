/**
 * What a supplier does with an RFQ, decided from the codes (BACKEND.md §4).
 *
 * Three answers, all of them legitimate: it offers, it refuses, or it says
 * nothing at all. The silent case is the one worth naming — a Quote that stays
 * `REQUESTED` is what `collect_quotes` has to be able to report, and a mock
 * that always answers would never exercise it.
 *
 * A scenario supplier overrides the roll, so a demo can show a refusal and a
 * silence on cue rather than waiting for the hash to cooperate.
 *
 * Pure module (ARCHITECTURE.md §3).
 */

import type { RfqOutcome } from '@dapurjaga/shared';

import { indexOf, rollBasisPoints } from './deterministic.js';

/** What a scenario forces a supplier to do, when it forces anything. */
export type ScenarioRfqBehaviour = 'OFFER' | 'REJECT' | 'SILENT';

/** Share of ordinary suppliers that refuse, in basis points. */
export const RFQ_REJECT_SHARE_BASIS_POINTS = 1_200;
/** Share that stays silent, counted after the refusals. */
export const RFQ_SILENT_SHARE_BASIS_POINTS = 1_500;

const MINIMUM_VALID_DAYS = 2;
const MAXIMUM_VALID_DAYS = 5;
const MILLISECONDS_PER_DAY = 86_400_000;

export interface RfqDecisionQuestion {
  supplierCode: string;
  serviceDate: string;
  /** The scenario's forced behaviour, or null when the supplier has none. */
  forcedBehaviour: ScenarioRfqBehaviour | null;
}

export function decideRfqOutcome(question: RfqDecisionQuestion): RfqOutcome {
  if (question.forcedBehaviour !== null) {
    return question.forcedBehaviour === 'OFFER'
      ? 'OFFERED'
      : forcedOutcome(question.forcedBehaviour);
  }

  const roll = rollBasisPoints([question.supplierCode, question.serviceDate, 'rfq']);
  if (roll < RFQ_REJECT_SHARE_BASIS_POINTS) {
    return 'REJECTED';
  }
  if (roll < RFQ_REJECT_SHARE_BASIS_POINTS + RFQ_SILENT_SHARE_BASIS_POINTS) {
    return 'NO_RESPONSE';
  }
  return 'OFFERED';
}

function forcedOutcome(behaviour: Exclude<ScenarioRfqBehaviour, 'OFFER'>): RfqOutcome {
  return behaviour === 'REJECT' ? 'REJECTED' : 'NO_RESPONSE';
}

/**
 * How long an offer stands: two to five days from when it was given, derived
 * from the same codes so a replayed run gets the same expiry.
 */
export function deriveValidUntil(parts: readonly string[], respondedAt: Date): Date {
  const span = MAXIMUM_VALID_DAYS - MINIMUM_VALID_DAYS + 1;
  const days = MINIMUM_VALID_DAYS + indexOf([...parts, 'valid-until'], span);
  return new Date(respondedAt.getTime() + days * MILLISECONDS_PER_DAY);
}
