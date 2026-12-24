/**
 * Picking the reference ceiling that applied on a given date (R1).
 *
 * HET and HAP stay in `ReferencePrice`, not in `RuleConfig` (DATA.md §3): they
 * are per commodity, per zone and per effective date, published figures with a
 * source, not knobs the team sets. What they share with `RuleConfig` is the
 * read: a price is chosen for a date, so an order placed last week can still be
 * explained against the ceiling that was in force last week.
 *
 * Pure module: the date is an argument (ARCHITECTURE.md §3).
 */

import { RuleConfigError } from './errors.js';

/** HET for rice, HAP for every other commodity (DATA.md §2). */
export type ReferencePriceKind = 'HET' | 'HAP';

/** A `ReferencePrice` row, already narrowed to one commodity and zone. */
export interface ReferencePriceRow {
  kind: ReferencePriceKind;
  priceZone: number;
  priceRupiah: bigint;
  effectiveFrom: Date;
  source: string;
  sourceNote: string | null;
}

/**
 * HET outranks HAP when two rows share an effective date. A commodity is
 * expected to carry one kind only — rice has a HET, the rest have a HAP — so
 * this decides a case the seed should never produce, rather than leaving the
 * answer to row order.
 */
const KIND_PRECEDENCE: Readonly<Record<ReferencePriceKind, number>> = { HET: 1, HAP: 0 };

function isBetter(candidate: ReferencePriceRow, incumbent: ReferencePriceRow): boolean {
  const candidateTime = candidate.effectiveFrom.getTime();
  const incumbentTime = incumbent.effectiveFrom.getTime();
  if (candidateTime !== incumbentTime) {
    return candidateTime > incumbentTime;
  }
  return KIND_PRECEDENCE[candidate.kind] > KIND_PRECEDENCE[incumbent.kind];
}

/** The row in force at `at`, or null when none has taken effect yet. */
export function findEffectiveReferencePrice(
  prices: readonly ReferencePriceRow[],
  at: Date,
): ReferencePriceRow | null {
  let best: ReferencePriceRow | null = null;
  for (const price of prices) {
    if (price.effectiveFrom.getTime() > at.getTime()) {
      continue;
    }
    if (best === null || isBetter(price, best)) {
      best = price;
    }
  }
  return best;
}

/**
 * The ceiling in force at `at`: the latest row whose `effectiveFrom` has
 * passed. A row dated after `at` is ignored, so a price published today does
 * not retroactively make last week's purchase a violation.
 *
 * No applicable row is an error. R1 has no sensible default: without a ceiling
 * the rule cannot be evaluated, and treating that as "no limit" would let every
 * price through unchecked.
 */
export function resolveEffectiveReferencePrice(
  prices: readonly ReferencePriceRow[],
  at: Date,
  commodityLabel: string,
): ReferencePriceRow {
  const best = findEffectiveReferencePrice(prices, at);
  if (best === null) {
    throw new RuleConfigError(
      'REFERENCE_PRICE_NOT_FOUND',
      `Tidak ada harga acuan (HET/HAP) untuk ${commodityLabel} yang berlaku pada ${at.toISOString()}`,
    );
  }
  return best;
}
