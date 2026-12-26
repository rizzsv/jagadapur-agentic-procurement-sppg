import {
  multiplyRupiahByQuantity,
  parseQuantity,
  parseRupiah,
  serializeQuantity,
  serializeRupiah,
  shareInBasisPoints,
  type G2CheaperOffer,
  type G2PriceComparison,
  type G2PriceComparisonRecord,
  type PurchaseOrderLine,
  type RuleResult,
} from '@dapurjaga/shared';

import { screenOffers, toAllocationParams } from '../../allocation/domain/index.js';
import type { RuleParams } from '../../rules/domain/rule-params.js';

import { toOffer } from './offers.js';
import { isActionableQuote, type QuoteInput } from './quotes.js';

/**
 * What a G2 approver needs to weigh a price above the ceiling: how far above it
 * is, and which cheaper offers were left unused.
 *
 * The agent's reason is prose. In the live smoke it called Rp3.278 (22%) over
 * the HET "sedikit", and never mentioned that a cheaper offer still had stock.
 * These figures come from the stored finding and the stored quotes instead.
 *
 * It only reports. Local suppliers keep their priority (R3, PRD.md §7) and the
 * solver's plan is not changed: whether the difference is worth it is the
 * approver's call. An offer listed here has not been tested against R2's share
 * cap, because that depends on how much of it a new plan would take.
 *
 * Pure module.
 */
export interface PriceComparisonInput {
  findings: readonly RuleResult[];
  /** The checked drafts, for the line each finding is about. */
  orders: readonly {
    id: string;
    supplierCode: string;
    supplierName: string;
    supplierIsLocal: boolean;
    lines: readonly Pick<PurchaseOrderLine, 'lineId' | 'quantity' | 'unit'>[];
  }[];
  /** Everything this period already takes from its suppliers, drafts included. */
  orderedLines: readonly { supplierId: string; ingredientId: string; quantity: string }[];
  quotes: readonly QuoteInput[];
  params: RuleParams;
  asOf: Date;
}

/** Whether a finding is a price a G2 may still waive. */
export function isPriceToWaive(finding: RuleResult): boolean {
  return finding.rule === 'R1' && finding.outcome === 'BLOCK' && !finding.excepted;
}

export function comparePrices(input: PriceComparisonInput): G2PriceComparisonRecord[] {
  const available = findUnusedOffers(input);

  return input.findings.filter(isPriceToWaive).flatMap((finding) => {
    const { poDraftId, lineId, ingredientCode } = finding.subject;
    const { unitPriceRupiah, referencePriceRupiah, referencePriceKind } = finding.facts;
    const order = input.orders.find((entry) => entry.id === poDraftId);
    const line = order?.lines.find((entry) => entry.lineId === lineId);
    if (
      order === undefined ||
      line === undefined ||
      unitPriceRupiah === undefined ||
      referencePriceRupiah === undefined
    ) {
      return [];
    }

    const price = parseRupiah(unitPriceRupiah);
    const reference = parseRupiah(referencePriceRupiah);
    const comparison: G2PriceComparison = {
      supplierCode: order.supplierCode,
      supplierName: order.supplierName,
      supplierIsLocal: order.supplierIsLocal,
      quantity: line.quantity,
      unit: line.unit,
      unitPriceRupiah,
      referencePriceRupiah,
      referencePriceKind: referencePriceKind === 'HET' ? 'HET' : 'HAP',
      ...excessOver(price, reference),
      excessTotalRupiah: serializeRupiah(
        multiplyRupiahByQuantity(price - reference, parseQuantity(line.quantity)),
      ),
      cheaperOffers: available
        .filter(
          ({ quote, unitPrice }) =>
            quote.ingredientCode === ingredientCode &&
            quote.unit === line.unit &&
            unitPrice < price,
        )
        .map(({ quote, unitPrice, remainingMilli }): G2CheaperOffer => ({
          supplierCode: quote.supplierCode,
          supplierName: quote.supplierName,
          supplierIsLocal: quote.supplierIsLocal,
          unitPriceRupiah: serializeRupiah(unitPrice),
          remainingQuantity: serializeQuantity(remainingMilli),
          savingPerUnitRupiah: serializeRupiah(price - unitPrice),
          aboveReference: unitPrice > reference,
          ...excessOver(unitPrice, reference),
        })),
    };
    return [{ poDraftId: order.id, lineId: line.lineId, comparison }];
  });
}

/** How far a price sits above the ceiling. Zero when it does not. */
function excessOver(
  price: bigint,
  reference: bigint,
): Pick<G2PriceComparison, 'excessRupiah' | 'excessBasisPoints'> {
  const excess = price > reference ? price - reference : 0n;
  return {
    excessRupiah: serializeRupiah(excess),
    excessBasisPoints: shareInBasisPoints(excess, reference).toString(),
  };
}

interface UnusedOffer {
  quote: QuoteInput;
  unitPrice: bigint;
  remainingMilli: bigint;
}

/** Offers the solver could still have bought from, cheapest first. */
function findUnusedOffers(input: PriceComparisonInput): UnusedOffer[] {
  const { quotes, params, asOf } = input;
  const live = quotes.filter((quote) => quote.supplierIsActive && isActionableQuote(quote, asOf));
  const allowed = new Set(
    screenOffers(
      live.map((quote) => toOffer(quote, params, null)),
      toAllocationParams(params),
    ).accepted.map((offer) => offer.offerId),
  );

  return live
    .filter((quote) => allowed.has(quote.id))
    .map((quote) => ({
      quote,
      unitPrice: quote.unitPriceRupiah ?? 0n,
      remainingMilli: (quote.quantityAvailableMilli ?? 0n) - orderedFrom(quote, input.orderedLines),
    }))
    .filter((offer) => offer.remainingMilli > 0n)
    .sort((left, right) =>
      left.unitPrice === right.unitPrice
        ? left.quote.supplierCode.localeCompare(right.quote.supplierCode)
        : left.unitPrice < right.unitPrice
          ? -1
          : 1,
    );
}

function orderedFrom(quote: QuoteInput, lines: PriceComparisonInput['orderedLines']): bigint {
  return lines
    .filter(
      (line) => line.supplierId === quote.supplierId && line.ingredientId === quote.ingredientId,
    )
    .reduce((total, line) => total + parseQuantity(line.quantity), 0n);
}
