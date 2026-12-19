/**
 * What the rule engine is handed (T-29, ARCHITECTURE.md §6: "R1-R10 murni,
 * input → RuleResult[]").
 *
 * Everything the rules need is in the input. The engine makes no query, reads
 * no clock and calls no model: a loader resolves the PO drafts, the menu, the
 * reference ceilings and the approved G2 exceptions, and hands them over. That
 * is what makes the engine replayable — the same input always produces the same
 * `RuleResult[]`, in the same order — and what lets Abiyi's extra cases (T-30)
 * be plain JSON files rather than database fixtures.
 *
 * Money is `bigint` rupiah and quantities are thousandths, as everywhere else
 * (BACKEND.md §2.4). There is no `number` for money, a quantity or a share.
 * Portions are a `bigint` too, so R5 can multiply a budget by them without a
 * cast.
 *
 * Pure module: no Nest, no Prisma, no clock.
 */

import type { ApprovedException, ReferencePriceKind } from '@dapurjaga/shared';

/**
 * How a PO line is bought (R9).
 *
 * `PORTAL_WAJIB` is the mandated supplier portal. The other two are the open
 * market and a direct order; for a commodity on R9's list neither is allowed.
 *
 * It is a field on the line rather than a column on `PurchaseOrder`: one order
 * can mix a portal commodity with an open-market one, and R9 is a per-line
 * rule. `PurchaseOrder.lines` is validated JSON (DATA.md §2), so adding it
 * needs no migration.
 */
export type PurchaseChannel = 'PORTAL_WAJIB' | 'LOKAPASAR' | 'LANGSUNG';

/** The portion groups R5 budgets separately (DATA.md §3). */
export type PortionGroup = 'kelompokA' | 'kelompokB';

/** One line of a draft purchase order, as the loader resolved it. */
export interface CompliancePurchaseOrderLine {
  lineId: string;
  ingredientCode: string;
  /**
   * The name the supplier's listing carries, which need not be the commodity's
   * own name. R4 matches on it as well as on the code: a prohibited item
   * arrives labelled "minyak goreng Minyakita", not as code `MINYAKITA-1L`.
   * Null when the line was not sourced from a listing.
   */
  listingName: string | null;
  quantityMilli: bigint;
  unitPriceRupiah: bigint;
  lineTotalRupiah: bigint;
  channel: PurchaseChannel;
  /**
   * The HET/HAP ceiling in force for this commodity, this zone and this
   * service date, resolved by the loader through `getReferencePrice`. Null
   * means no ceiling is on file — which R1 reports, rather than treating it as
   * "no limit" (DATA.md §3).
   */
  referencePriceRupiah: bigint | null;
  referencePriceKind: ReferencePriceKind | null;
  /** The service date this line buys for, when the draft is dated per day. */
  serviceDate: string | null;
}

/** One draft purchase order to one supplier. */
export interface CompliancePurchaseOrder {
  poDraftId: string;
  supplierId: string;
  /** R3 gives local suppliers priority (PRD.md §7). */
  supplierIsLocal: boolean;
  totalRupiah: bigint;
  lines: readonly CompliancePurchaseOrderLine[];
}

/** What one commodity contributes to a portion group's cost on one day (R5). */
export interface ComplianceIngredientCost {
  ingredientCode: string;
  costRupiah: bigint;
}

/** One portion group of one service day: its portions and its ingredient cost. */
export interface CompliancePortionGroup {
  portionGroup: PortionGroup;
  portions: bigint;
  /**
   * Cost per commodity, not a single total. R5 has to name the biggest
   * contributor so the agent can propose a substitution, and a total cannot be
   * decomposed after the fact.
   */
  ingredientCosts: readonly ComplianceIngredientCost[];
}

/** One service day of the menu, as R5, R6 and R10 need it. */
export interface ComplianceServiceDay {
  serviceDate: string;
  /** Portions served that day, all groups together (R10). */
  portions: bigint;
  groups: readonly CompliancePortionGroup[];
  /**
   * Operational cost for the day (R6). Null when it has not been recorded:
   * there is no operational-cost model yet, and inventing a zero would make
   * every day pass a rule nobody measured.
   */
  operationalCostRupiah: bigint | null;
}

/** The SOURCE phase: draft purchase orders, the menu, and who is local. */
export interface ComplianceSourceInput {
  phase: 'SOURCE';
  poDrafts: readonly CompliancePurchaseOrder[];
  serviceDays: readonly ComplianceServiceDay[];
  /**
   * Active local suppliers that sell each commodity, keyed by commodity code.
   * Resolved by the loader through the supplier portal's `getOfferings`, never
   * here: R3's job is to report the shortfall and name the alternatives, and
   * finding the alternatives is I/O (AI_AGENT.md §3).
   */
  localSuppliersByIngredientCode: Readonly<Record<string, readonly string[]>>;
  approvedExceptions: readonly ApprovedException[];
}

/** One invoice against what its receipts support (R7). */
export interface ComplianceInvoice {
  invoiceId: string;
  poDraftId: string;
  supplierId: string;
  amountRupiah: bigint;
  /**
   * What the goods actually received are worth at PO prices: the loader
   * multiplies each received quantity by its ordered unit price. R7 compares
   * the invoice against this, not against the order.
   */
  receivedValueRupiah: bigint;
}

/** The period's budget against its spend (R8). */
export interface ComplianceBudget {
  /** `pagu`: what the period was allocated, carry-in included. */
  paguRupiah: bigint;
  /** `realisasi`: what it actually spent. */
  realisasiRupiah: bigint;
}

/** The SETTLE phase: invoices, and optionally the period's budget. */
export interface ComplianceSettleInput {
  phase: 'SETTLE';
  invoices: readonly ComplianceInvoice[];
  /** Absent until the period is being closed; R8 then runs (US-5). */
  budget?: ComplianceBudget;
  approvedExceptions: readonly ApprovedException[];
}

/**
 * The engine's input: a discriminated union, so a SETTLE call cannot carry PO
 * drafts and a SOURCE call cannot carry invoices. The alternative — one shape
 * with everything optional — makes "which rules ran" a question about which
 * fields happened to be filled.
 */
export type ComplianceInput = ComplianceSourceInput | ComplianceSettleInput;
