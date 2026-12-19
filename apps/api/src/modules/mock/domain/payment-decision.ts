/**
 * Whether a mock payment succeeds (PRD.md F4, BACKEND.md §4).
 *
 * Two ways to fail, and the distinction matters. A scenario supplier always
 * fails, which is what a demo points at. Everyone else fails at the rate
 * `MOCK_PAYMENT_FAILURE_RATE` asks for — zero by default, so a run that nobody
 * configured never sees a surprise failure, and a test asserting "rate 0 never
 * fails" is asserting something real rather than something unlikely.
 *
 * The roll is seeded from the idempotency key, so a retry of the same payment
 * gets the same verdict even before the store is consulted.
 *
 * Pure module (ARCHITECTURE.md §3).
 */

import { rollBasisPoints } from './deterministic.js';

export interface PaymentDecisionQuestion {
  idempotencyKey: string;
  supplierId: string;
  /** Why this supplier always fails, or null when it does not. */
  scenarioFailureReason: string | null;
  /** `MOCK_PAYMENT_FAILURE_RATE` as basis points: 0 means never. */
  failureRateBasisPoints: number;
}

export interface PaymentDecision {
  status: 'SUCCESS' | 'FAILED';
  failureReason: string | null;
}

const RANDOM_FAILURE_REASON = 'Gangguan sementara di jalur pembayaran tiruan';

export function decidePaymentOutcome(question: PaymentDecisionQuestion): PaymentDecision {
  if (question.scenarioFailureReason !== null) {
    return { status: 'FAILED', failureReason: question.scenarioFailureReason };
  }

  if (question.failureRateBasisPoints <= 0) {
    return { status: 'SUCCESS', failureReason: null };
  }

  const roll = rollBasisPoints([question.idempotencyKey, question.supplierId, 'payment']);
  return roll < question.failureRateBasisPoints
    ? { status: 'FAILED', failureReason: RANDOM_FAILURE_REASON }
    : { status: 'SUCCESS', failureReason: null };
}
