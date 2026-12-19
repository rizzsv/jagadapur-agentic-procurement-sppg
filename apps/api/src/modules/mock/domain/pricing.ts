/**
 * How a mock price is derived (DATA.md §4, R1).
 *
 * The published HET/HAP ceiling is the anchor and the price scatters ±15%
 * around it, so most offers clear R1 and some do not. A scenario supplier can
 * override the scatter with a fixed bias, which is how "cabai di atas HAP"
 * becomes something a demo can show on purpose rather than hope for.
 *
 * A commodity with no published ceiling still needs a price — the catalogue has
 * more commodities than the price tables do — so it falls back to a seeded
 * figure in a plausible band. That figure is fiction and is only ever compared
 * against other fiction; R1 cannot be judged without a ceiling, and
 * `get_reference_price` is what says so (AI_AGENT.md §3).
 *
 * Pure module (ARCHITECTURE.md §3).
 */

import { basisPointsOfRupiah, QUANTITY_SCALE, type Unit } from '@dapurjaga/shared';

import { biasBasisPoints, quantityBetween } from './deterministic.js';

/** The ±15% band of DATA.md §4, in basis points. */
export const PRICE_SPREAD_BASIS_POINTS = 1_500;

/** Band a commodity without a published ceiling is priced in, in rupiah. */
const FALLBACK_MIN_RUPIAH = 8_000n;
const FALLBACK_MAX_RUPIAH = 60_000n;

/** Nobody sells at nothing: a derived price is never below one rupiah. */
const MINIMUM_RUPIAH = 1n;

export interface MockPriceBasis {
  /** The HET/HAP ceiling, or null when no figure is published (R1). */
  referencePriceRupiah: bigint | null;
  /** A scenario's fixed bias in basis points, or null for the usual scatter. */
  forcedBiasBasisPoints: number | null;
}

/**
 * The unit price one supplier quotes for one commodity on one date.
 *
 * `parts` is the identity the figure is derived from — supplier code, commodity
 * code, service date — and the same identity always yields the same rupiah.
 */
export function derivePriceRupiah(parts: readonly string[], basis: MockPriceBasis): bigint {
  const base =
    basis.referencePriceRupiah ??
    quantityBetween([...parts, 'fallback-base'], {
      minMilli: FALLBACK_MIN_RUPIAH,
      maxMilli: FALLBACK_MAX_RUPIAH,
    });

  const bias =
    basis.forcedBiasBasisPoints === null
      ? biasBasisPoints(parts, PRICE_SPREAD_BASIS_POINTS)
      : BigInt(basis.forcedBiasBasisPoints);

  const price = base + basisPointsOfRupiah(base, bias);
  return price < MINIMUM_RUPIAH ? MINIMUM_RUPIAH : price;
}

/**
 * How much of a commodity one supplier has, in thousandths of its unit.
 *
 * The bands differ by unit because the numbers have to read as plausible: 250
 * kg of rice and 250 eggs are both believable, 250 kg of eggs is not.
 */
export function deriveQuantityMilli(parts: readonly string[], unit: Unit): bigint {
  const bounds = QUANTITY_BOUNDS[unit];
  return quantityBetween([...parts, 'quantity'], bounds);
}

const QUANTITY_BOUNDS: Readonly<Record<Unit, { minMilli: bigint; maxMilli: bigint }>> = {
  KG: { minMilli: 50n * QUANTITY_SCALE, maxMilli: 600n * QUANTITY_SCALE },
  LITER: { minMilli: 20n * QUANTITY_SCALE, maxMilli: 400n * QUANTITY_SCALE },
  BUTIR: { minMilli: 500n * QUANTITY_SCALE, maxMilli: 6_000n * QUANTITY_SCALE },
  PCS: { minMilli: 20n * QUANTITY_SCALE, maxMilli: 800n * QUANTITY_SCALE },
};
