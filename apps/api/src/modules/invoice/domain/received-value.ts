/**
 * What a delivery was worth, for R7 and for matching a bill (T-29, T-50).
 *
 * One function for both, so `check_compliance` and `match_invoice` can never
 * disagree about the figure a bill is held against.
 *
 * Pure module.
 */

import {
  multiplyRupiahByQuantity,
  parseQuantity,
  parseRupiah,
  type GoodsReceiptLine,
  type PurchaseOrderLine,
} from '@dapurjaga/shared';

export type PricedLine = Pick<PurchaseOrderLine, 'ingredientId' | 'unit' | 'unitPriceRupiah'>;
export type ReceivedLine = Pick<GoodsReceiptLine, 'ingredientId' | 'unit' | 'receivedQuantity'>;

/** The same goods: one commodity, counted in one unit. */
export const goodsKey = (line: Pick<PricedLine, 'ingredientId' | 'unit'>): string =>
  `${line.ingredientId}|${line.unit}`;

/** What was agreed for each commodity: the lowest price, as a G3 claim uses. */
export function orderedPrices(orderedLines: readonly PricedLine[]): Map<string, bigint> {
  const prices = new Map<string, bigint>();
  for (const line of orderedLines) {
    const price = parseRupiah(line.unitPriceRupiah);
    const known = prices.get(goodsKey(line));
    if (known === undefined || price < known) {
      prices.set(goodsKey(line), price);
    }
  }
  return prices;
}

/**
 * Received quantity times the *ordered* unit price, never the billed one: goods
 * valued at the bill's own prices would answer the question with itself. Goods
 * nobody ordered are worth nothing here, which leaves the bill looking too high,
 * the direction that gets noticed.
 */
export function valueReceived(
  orderedLines: readonly PricedLine[],
  receiptLines: readonly ReceivedLine[],
): bigint {
  const prices = orderedPrices(orderedLines);
  return receiptLines.reduce((total, line) => {
    const price = prices.get(goodsKey(line)) ?? 0n;
    return total + multiplyRupiahByQuantity(price, parseQuantity(line.receivedQuantity));
  }, 0n);
}
