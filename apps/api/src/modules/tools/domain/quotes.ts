/**
 * Summarising supplier quotes for the agent (tool `collect_quotes`).
 *
 * Two questions the agent actually has: is there enough to decide on yet, and
 * which quotes may still be acted on. A quote whose validity has run out is
 * counted but kept out of the list — offering the model a stale price is how a
 * purchase order gets built on one.
 *
 * Pure module: `asOf` is an argument, never the clock (ARCHITECTURE.md §3).
 */

import { serializeQuantity, serializeRupiah, type QuoteStatus, type Unit } from '@dapurjaga/shared';

import { wrapSupplierNote } from './result.js';

export interface QuoteInput {
  id: string;
  status: QuoteStatus;
  supplierId: string;
  supplierCode: string;
  supplierName: string;
  supplierIsLocal: boolean;
  supplierIsActive: boolean;
  ingredientId: string;
  ingredientCode: string;
  unit: Unit;
  unitPriceRupiah: bigint | null;
  quantityAvailableMilli: bigint | null;
  validUntil: Date | null;
  supplierNote: string | null;
}

/** Counts per commodity, so the agent can see what it is still waiting for. */
export interface QuoteTally {
  ingredientId: string;
  ingredientCode: string;
  received: number;
  awaiting: number;
  expiredOrRejected: number;
  /** Of the received ones, how many may still be acted on at `asOf`. */
  validNow: number;
}

/** One quote the agent may still act on. Money and quantity are strings. */
export interface QuoteOffer {
  quoteId: string;
  supplierId: string;
  supplierCode: string;
  supplierName: string;
  isLocal: boolean;
  ingredientCode: string;
  unit: Unit;
  unitPriceRupiah: string;
  quantityAvailable: string | null;
  validUntil: string | null;
  /** Supplier text, wrapped as data (AI_AGENT.md §7). */
  supplierNote: string | null;
}

export interface QuoteSummary {
  tallies: QuoteTally[];
  offers: QuoteOffer[];
}

/**
 * A received quote with a price, still valid at `asOf`.
 *
 * Exported because the supplier solver's loader (T-31) needs the very same
 * answer: the offers it allocates against are exactly the offers
 * `collect_quotes` would list, and a second definition of "still actionable"
 * would let the solver plan on a price the agent was never shown.
 */
export function isActionableQuote(quote: QuoteInput, asOf: Date): boolean {
  if (quote.status !== 'RECEIVED' || quote.unitPriceRupiah === null) {
    return false;
  }
  return quote.validUntil === null || quote.validUntil.getTime() >= asOf.getTime();
}

function emptyTally(quote: QuoteInput): QuoteTally {
  return {
    ingredientId: quote.ingredientId,
    ingredientCode: quote.ingredientCode,
    received: 0,
    awaiting: 0,
    expiredOrRejected: 0,
    validNow: 0,
  };
}

function countInto(tally: QuoteTally, quote: QuoteInput, actionable: boolean): void {
  if (quote.status === 'RECEIVED') {
    tally.received += 1;
    if (actionable) {
      tally.validNow += 1;
    }
    return;
  }
  if (quote.status === 'REQUESTED') {
    tally.awaiting += 1;
    return;
  }
  tally.expiredOrRejected += 1;
}

function toOffer(quote: QuoteInput): QuoteOffer {
  return {
    quoteId: quote.id,
    supplierId: quote.supplierId,
    supplierCode: quote.supplierCode,
    supplierName: quote.supplierName,
    isLocal: quote.supplierIsLocal,
    ingredientCode: quote.ingredientCode,
    unit: quote.unit,
    unitPriceRupiah: serializeRupiah(quote.unitPriceRupiah ?? 0n),
    quantityAvailable:
      quote.quantityAvailableMilli === null
        ? null
        : serializeQuantity(quote.quantityAvailableMilli),
    validUntil: quote.validUntil === null ? null : quote.validUntil.toISOString(),
    supplierNote: wrapSupplierNote(quote.supplierNote),
  };
}

/**
 * Tally every quote of the period, and list only the ones still actionable.
 *
 * A quote marked RECEIVED whose `validUntil` has passed counts as received —
 * the supplier did answer — but never appears among the offers, even though the
 * row itself still says RECEIVED. Status alone is not freshness.
 */
export function summarizeQuotes(quotes: readonly QuoteInput[], asOf: Date): QuoteSummary {
  const talliesByIngredient = new Map<string, QuoteTally>();
  const offers: QuoteOffer[] = [];

  for (const quote of quotes) {
    const tally = talliesByIngredient.get(quote.ingredientId) ?? emptyTally(quote);
    const actionable = isActionableQuote(quote, asOf);
    countInto(tally, quote, actionable);
    talliesByIngredient.set(quote.ingredientId, tally);

    if (actionable) {
      offers.push(toOffer(quote));
    }
  }

  return {
    tallies: [...talliesByIngredient.values()].sort((left, right) =>
      left.ingredientCode.localeCompare(right.ingredientCode),
    ),
    offers,
  };
}
