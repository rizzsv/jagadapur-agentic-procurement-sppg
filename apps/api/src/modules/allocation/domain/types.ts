/**
 * What the supplier solver is handed and what it gives back (T-31, F2).
 *
 * Everything the solver needs is in the input. It makes no query, reads no
 * clock and calls no model: a loader resolves the requirements, the quotes that
 * are still actionable, the HET/HAP ceilings and the rule parameters, and hands
 * them over. That is what makes an allocation replayable — the same input
 * always yields the same lines, in the same order — and what lets the unit
 * tests be plain objects rather than database fixtures.
 *
 * Money is `bigint` rupiah, quantities are `bigint` thousandths and shares are
 * `bigint` basis points, as everywhere else (BACKEND.md §2.4). There is no
 * `number` for money, a quantity or a share anywhere on this path.
 *
 * Pure module: no Nest, no Prisma, no clock (ARCHITECTURE.md §3).
 */

import type { PurchaseChannel, Unit } from '@dapurjaga/shared';

/** What has to be bought, per commodity, as `compute_requirements` found it. */
export interface AllocationRequirement {
  ingredientCode: string;
  unit: Unit;
  /** The shortfall to buy, in thousandths of the commodity's unit. */
  requiredMilli: bigint;
  /**
   * The HET/HAP ceiling in force for this commodity on the date the lines are
   * dated, or null when none is on file. Null is not "no limit": it means R1
   * will report `NO_REFERENCE_PRICE`, and the solver treats such an offer as
   * neither above nor below a ceiling (DATA.md §3).
   */
  referencePriceRupiah: bigint | null;
}

/**
 * One offer the solver may allocate against: a supplier quote that was received
 * and is still valid at the run's clock.
 *
 * `listingName` and `channel` are what R4 and R9 are judged on later, so they
 * are what the solver screens on now — the same labels, through the same
 * matcher, so the solver and the rule engine can never disagree about whether a
 * line is allowed.
 */
export interface AllocationOffer {
  /** The quote this offer came from, carried through for the audit trail. */
  offerId: string;
  supplierId: string;
  /** Stable tie-break and the handle a reason names (DATA.md §4). */
  supplierCode: string;
  supplierIsLocal: boolean;
  ingredientCode: string;
  unit: Unit;
  unitPriceRupiah: bigint;
  /** How much the supplier says it can deliver, in thousandths. */
  capacityMilli: bigint;
  listingName: string | null;
  channel: PurchaseChannel;
  /** The service day this offer buys for, or null when it covers the period. */
  serviceDate: string | null;
}

export interface AllocationInput {
  requirements: readonly AllocationRequirement[];
  offers: readonly AllocationOffer[];
}

/**
 * The rule parameters the solver respects, already in basis points.
 *
 * Derived from `RuleConfig` by `toAllocationParams`, never written here: a cap
 * in the solver that disagreed with the cap in R2 would be a solver that plans
 * what the rule engine then refuses (ADR-008).
 */
export interface AllocationParams {
  /** R2: at least this many distinct suppliers across the drafts. */
  minSuppliers: number;
  /** R2: cap on one supplier's share of the rupiah value, in basis points. */
  maxSupplierShareBasisPoints: bigint;
  /** R3: share of value that should go to local suppliers, in basis points. */
  localTargetBasisPoints: bigint;
  /** R4: prohibited labels, matched against code and listing name. */
  forbiddenItems: readonly string[];
  /** R9: labels that may only be bought through the mandated portal. */
  mandatoryPortalItems: readonly string[];
}

/**
 * Why a line looks the way it does, as short Indonesian phrases for the agent
 * panel (F2: "Draf PO per pemasok + alasan").
 *
 * Tags rather than a free string: the sentence is composed once, in
 * `reason.ts`, so two lines that were decided the same way read the same way.
 */
export type AllocationLineTag =
  | 'PRICE_BELOW_REFERENCE'
  | 'PRICE_AT_REFERENCE'
  | 'PRICE_ABOVE_REFERENCE'
  | 'NO_REFERENCE_PRICE'
  | 'CHEAPEST'
  | 'LOCAL'
  | 'SPLIT_FOR_SHARE_CAP'
  | 'ADDED_FOR_MIN_SUPPLIERS'
  | 'SHIFTED_TO_LOCAL'
  | 'PORTAL_CHANNEL';

/** One line of the plan: one supplier, one commodity, one quantity. */
export interface AllocationLine {
  /** Stable within the supplier's own order, so a G2 waiver can name it. */
  lineId: string;
  supplierId: string;
  supplierCode: string;
  ingredientCode: string;
  unit: Unit;
  listingName: string | null;
  channel: PurchaseChannel;
  serviceDate: string | null;
  /** Quantity in thousandths of the commodity's unit. */
  qtyMilli: bigint;
  unitPriceRupiah: bigint;
  /** `unitPriceRupiah x qtyMilli`, rounded to whole rupiah. */
  amountRupiah: bigint;
  /** One short Indonesian sentence, composed from `tags`. */
  reason: string;
  tags: readonly AllocationLineTag[];
  /**
   * The rule this line will fail unless a human waives it at G2. Only `R1`
   * today: the solver never plans a line that fails a rule with no way out, so
   * R4 and R9 can never appear here (PRD.md §6).
   */
  needsException: 'R1' | null;
}

/** What could not be bought, per commodity. */
export interface AllocationUnmet {
  ingredientCode: string;
  /** How much is still missing, in thousandths. */
  qtyShortMilli: bigint;
}

/** Codes the solver reports, so a caller matches on a code not on prose. */
export type AllocationReasonCode =
  | 'OFFER_REJECTED_FORBIDDEN_ITEM'
  | 'OFFER_REJECTED_PORTAL_CHANNEL'
  | 'OFFER_WITHOUT_CAPACITY'
  | 'NO_OFFER_FOR_INGREDIENT'
  | 'CAPACITY_SHORT'
  | 'TOO_FEW_SUPPLIERS'
  | 'NO_SPARE_CANDIDATE'
  | 'SHARE_CAP_NOT_SATISFIED'
  | 'LOCAL_TARGET_NOT_REACHED'
  | 'PRICE_ABOVE_REFERENCE_USED'
  | 'REPAIR_LIMIT_REACHED';

/** One structured explanation: a code, a sentence, and what it is about. */
export interface AllocationReason {
  code: AllocationReasonCode;
  /** Short Indonesian, for the agent panel and the approval card. */
  message: string;
  ingredientCode?: string;
  supplierId?: string;
  supplierCode?: string;
}

/** The figures R2 and R3 will be judged on, computed from the final lines. */
export interface AllocationMetrics {
  supplierCount: number;
  /** The largest single supplier's share of the total, in basis points. */
  maxShareBasisPoints: bigint;
  /** Local suppliers' share of the total, in basis points. */
  localShareBasisPoints: bigint;
  totalAmountRupiah: bigint;
  lineCount: number;
}

/**
 * How the plan came out.
 *
 *  - `OK` — every requirement met, every limit respected.
 *  - `OK_WITH_EXCEPTIONS` — complete, but at least one line needs a G2 waiver
 *    (always R1: the only price nobody could beat).
 *  - `INFEASIBLE` — a limit cannot be met at all from these offers. The best
 *    plan found is still returned, with the reasons, because "nothing" tells a
 *    human less than "this, and here is what is missing".
 */
export type AllocationStatus = 'OK' | 'OK_WITH_EXCEPTIONS' | 'INFEASIBLE';

export interface AllocationResult {
  status: AllocationStatus;
  lines: readonly AllocationLine[];
  metrics: AllocationMetrics;
  unmet: readonly AllocationUnmet[];
  reasons: readonly AllocationReason[];
}
