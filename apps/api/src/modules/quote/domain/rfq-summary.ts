/**
 * What `request_quotes` hands back to the model (AI_AGENT.md §4).
 *
 * A summary and ids, no prices. The tool's job is to send RFQs and record what
 * came back; reading the offers is `collect_quotes`, and returning them here
 * would give the model two places to read the same number from and two chances
 * to read a stale one.
 *
 * `RATE_LIMITED` is a reported outcome rather than an error on purpose: an
 * agent that asked the same supplier twice in a day should learn that it did,
 * carry on with the rest, and not have its step fail (BACKEND.md §5).
 *
 * Pure module (ARCHITECTURE.md §3).
 */

export type SupplierRfqStatus =
  /** The supplier answered with an offer. */
  | 'RESPONDED'
  /** The supplier refused. */
  | 'REJECTED'
  /** The RFQ went out and nothing came back; its Quote stays `REQUESTED`. */
  | 'AWAITING'
  /** Already asked today; nothing was sent (BACKEND.md §5). */
  | 'RATE_LIMITED'
  /** The supplier sells none of the commodities asked about. */
  | 'NO_MATCHING_OFFERING';

export interface SupplierRfqOutcome {
  supplierId: string;
  supplierCode: string;
  isLocal: boolean;
  status: SupplierRfqStatus;
  /** The RFQ sent, or the one that already claimed today. Null when none. */
  rfqId: string | null;
  /** How many Quote rows this supplier now has for this RFQ. */
  quoteCount: number;
  /**
   * What a supplier that made no offer wrote back, wrapped for the model. An
   * offer's note is read with the offer, in `collect_quotes`.
   */
  portalAnswer?: string;
}

export type SkippedIngredientReason = 'PROHIBITED' | 'NOT_IN_CATALOG';

export interface SkippedIngredient {
  ingredientCode: string;
  reason: SkippedIngredientReason;
}

export interface RequestQuotesSummary {
  /** The Jakarta calendar day the limit was counted in. */
  rfqDate: string;
  ingredientCodes: string[];
  skippedIngredients: SkippedIngredient[];
  /** Supplier ids that are not an active supplier of this kitchen. */
  unknownSupplierIds: string[];
  supplierCount: number;
  contactedCount: number;
  rateLimitedCount: number;
  respondedCount: number;
  rejectedCount: number;
  awaitingCount: number;
  suppliers: SupplierRfqOutcome[];
}

export interface SummaryInput {
  rfqDate: string;
  ingredientCodes: readonly string[];
  skippedIngredients: readonly SkippedIngredient[];
  unknownSupplierIds: readonly string[];
  outcomes: readonly SupplierRfqOutcome[];
}

/** Counts that the orchestrator can read without walking the list. */
export function summarizeRfqDispatch(input: SummaryInput): RequestQuotesSummary {
  const count = (status: SupplierRfqStatus): number =>
    input.outcomes.filter((outcome) => outcome.status === status).length;

  const rateLimitedCount = count('RATE_LIMITED');
  const noOfferingCount = count('NO_MATCHING_OFFERING');

  return {
    rfqDate: input.rfqDate,
    ingredientCodes: [...input.ingredientCodes],
    skippedIngredients: [...input.skippedIngredients],
    unknownSupplierIds: [...input.unknownSupplierIds],
    supplierCount: input.outcomes.length,
    // Contacted means an RFQ actually went out: neither a supplier that was
    // rate limited nor one that sells nothing relevant was sent anything.
    contactedCount: input.outcomes.length - rateLimitedCount - noOfferingCount,
    rateLimitedCount,
    respondedCount: count('RESPONDED'),
    rejectedCount: count('REJECTED'),
    awaitingCount: count('AWAITING'),
    suppliers: [...input.outcomes],
  };
}
