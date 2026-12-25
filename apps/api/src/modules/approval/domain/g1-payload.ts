/**
 * The G1 snapshot an approver signs (T-38 decision 4).
 *
 * Pure, and that is what makes the gate's central promise testable: the same
 * drafts always produce the same bytes, and one changed rupiah produces
 * different ones. The executor calls this again at execution time against the
 * database as it then stands, and compares the hash — so this function is
 * literally the definition of "the orders did not change".
 *
 * Three things it does that look fussy and are not:
 *
 *  - **It sorts.** Orders by `number`, lines by `lineId`, service dates
 *    ascending. `canonicalJson` sorts object keys but leaves arrays alone, so
 *    without this the hash would depend on the order Postgres happened to
 *    return rows in, and re-running the comparison would fail for no reason
 *    anybody could explain to a judge.
 *  - **It refuses an empty set.** Nothing to approve is not an approval of
 *    nothing; it is the agent naming ids that are not there.
 *  - **It carries no account number.** Supplier code and name only — enough to
 *    read the card, nothing that would put a payment detail inside a payload
 *    the browser renders (SECURITY.md).
 *
 * Pure module (ARCHITECTURE.md §3).
 */

import {
  formatRupiah,
  serializeRupiah,
  type ApprovalPayload,
  type ComplianceVerdict,
  type G1ApprovalPayload,
  type G1PayloadLine,
  type G1PayloadOrder,
  type PurchaseOrderLine,
  type RuleCode,
} from '@dapurjaga/shared';

import { ApprovalError } from './errors.js';

/** One draft purchase order, as the repository reads it. */
export interface G1DraftOrder {
  id: string;
  number: string;
  supplierCode: string;
  supplierName: string;
  totalRupiah: bigint;
  lines: readonly PurchaseOrderLine[];
}

export interface G1PayloadInput {
  periodId: string;
  runId: string;
  ruleConfigVersion: number;
  drafts: readonly G1DraftOrder[];
  /** Commodity code per ingredient id, so the card names things readably. */
  ingredientCodeById: Readonly<Record<string, string>>;
  /** The last rule check over these drafts (decision 4). */
  compliance: {
    verdict: ComplianceVerdict | null;
    failedRuleCodes: readonly RuleCode[];
  };
}

export interface BuiltApprovalPayload {
  /**
   * The payload, whichever gate built it.
   *
   * Widened from G1 when G2 arrived: `ApprovalPayloadRegistry` hands whatever a
   * builder produced to the service, which hashes it without caring which gate
   * it is. A builder that had to lie about its own payload's type to fit here
   * would be a builder whose gate the compiler could not check.
   */
  payload: ApprovalPayload;
  summary: string;
}

/** Ascending, as text: service dates are `YYYY-MM-DD`, so this is also by day. */
function compareText(left: string, right: string): number {
  return left < right ? -1 : left > right ? 1 : 0;
}

function toPayloadLine(
  line: PurchaseOrderLine,
  ingredientCodeById: Readonly<Record<string, string>>,
): G1PayloadLine {
  return {
    lineId: line.lineId,
    // Falls back to the id rather than dropping the field: a commodity whose
    // code could not be resolved is a fact worth hashing, and an absent key
    // would make two different lines serialise the same way.
    ingredientCode: ingredientCodeById[line.ingredientId] ?? line.ingredientId,
    listingName: line.listingName,
    quantity: line.quantity,
    unit: line.unit,
    unitPriceRupiah: line.unitPriceRupiah,
    lineTotalRupiah: line.lineTotalRupiah,
  };
}

function toPayloadOrder(
  draft: G1DraftOrder,
  ingredientCodeById: Readonly<Record<string, string>>,
): G1PayloadOrder {
  const serviceDates = [
    ...new Set(draft.lines.map((line) => line.serviceDate).filter((date) => date !== null)),
  ].sort(compareText);

  return {
    poDraftId: draft.id,
    number: draft.number,
    supplierCode: draft.supplierCode,
    supplierName: draft.supplierName,
    serviceDates,
    lines: [...draft.lines]
      .sort((left, right) => compareText(left.lineId, right.lineId))
      .map((line) => toPayloadLine(line, ingredientCodeById)),
    totalRupiah: serializeRupiah(draft.totalRupiah),
  };
}

/**
 * Builds the payload and the card's title line.
 *
 * The title is built here, beside the numbers it quotes, rather than in a
 * presenter: a summary that said "15 PO" while the payload held fourteen would
 * be a card that lies, and the only way to keep them in step is to compute both
 * from the same list in the same breath (FRONTEND.md §5.1).
 */
export function buildG1Payload(input: G1PayloadInput): {
  payload: G1ApprovalPayload;
  summary: string;
} {
  if (input.drafts.length === 0) {
    throw new ApprovalError(
      'APPROVAL_TARGET_EMPTY',
      'Tidak ada draf PO yang bisa disetujui. Buat draf dulu lewat allocate_suppliers.',
      { runId: input.runId },
    );
  }

  const orders = [...input.drafts]
    .sort((left, right) => compareText(left.number, right.number))
    .map((draft) => toPayloadOrder(draft, input.ingredientCodeById));

  const grandTotal = input.drafts.reduce((sum, draft) => sum + draft.totalRupiah, 0n);

  const payload: G1ApprovalPayload = {
    gate: 'G1',
    periodId: input.periodId,
    runId: input.runId,
    ruleConfigVersion: input.ruleConfigVersion,
    orderCount: orders.length,
    grandTotalRupiah: serializeRupiah(grandTotal),
    complianceVerdict: input.compliance.verdict,
    failedRuleCodes: [...input.compliance.failedRuleCodes].sort(compareText),
    orders,
  };

  return {
    payload,
    summary: `G1 · Kirim ${String(orders.length)} PO, total ${formatRupiah(grandTotal)}`,
  };
}
