/**
 * The order offers are considered in (T-31 decision 2b).
 *
 * Price against the ceiling first, then local, then cheapest, then the supplier
 * code. That is the order the rules themselves are written in: R1 is a limit
 * and the others are preferences, so an offer over the ceiling is never
 * preferred to one under it however local or cheap it is. The supplier code at
 * the end makes the order total — two offers that tie on everything else still
 * sort the same way in every run, which is what makes the plan reproducible.
 *
 * Pure module.
 */

import type { AllocationOffer, AllocationRequirement } from './types.js';

/** Where an offer's unit price sits against the HET/HAP ceiling (R1). */
export type PriceStanding = 'BELOW' | 'AT' | 'ABOVE' | 'NO_REFERENCE';

export function priceStanding(
  offer: AllocationOffer,
  referencePriceRupiah: bigint | null,
): PriceStanding {
  if (referencePriceRupiah === null) {
    return 'NO_REFERENCE';
  }
  if (offer.unitPriceRupiah > referencePriceRupiah) {
    return 'ABOVE';
  }
  return offer.unitPriceRupiah === referencePriceRupiah ? 'AT' : 'BELOW';
}

/**
 * Whether this offer may be used without a G2 waiver.
 *
 * A commodity with no ceiling on file counts as within: R1 reports that as a
 * warning, not a breach, and treating it as a breach would make every unpriced
 * commodity unbuyable (DATA.md §3).
 */
export function isWithinReference(
  offer: AllocationOffer,
  referencePriceRupiah: bigint | null,
): boolean {
  return priceStanding(offer, referencePriceRupiah) !== 'ABOVE';
}

function rank(offer: AllocationOffer, referencePriceRupiah: bigint | null): [number, number] {
  return [isWithinReference(offer, referencePriceRupiah) ? 0 : 1, offer.supplierIsLocal ? 0 : 1];
}

/** Compares two offers for the same commodity, cheapest-acceptable first. */
export function compareOffers(
  left: AllocationOffer,
  right: AllocationOffer,
  referencePriceRupiah: bigint | null,
): number {
  const [leftReference, leftLocal] = rank(left, referencePriceRupiah);
  const [rightReference, rightLocal] = rank(right, referencePriceRupiah);

  if (leftReference !== rightReference) {
    return leftReference - rightReference;
  }
  if (leftLocal !== rightLocal) {
    return leftLocal - rightLocal;
  }
  if (left.unitPriceRupiah !== right.unitPriceRupiah) {
    return left.unitPriceRupiah < right.unitPriceRupiah ? -1 : 1;
  }
  return (
    left.supplierCode.localeCompare(right.supplierCode) || left.offerId.localeCompare(right.offerId)
  );
}

/**
 * Accepted offers grouped per commodity and sorted, with the requirement they
 * belong to.
 *
 * Requirements with nothing left to buy are left out entirely: stock already
 * covers them, and an empty order to a supplier is not a plan (F1).
 */
export interface IngredientCandidates {
  requirement: AllocationRequirement;
  offers: readonly AllocationOffer[];
  /** The lowest unit price on offer, for the "termurah" reason tag. */
  cheapestUnitPriceRupiah: bigint | null;
  /** Everything these suppliers together could deliver, in thousandths. */
  totalCapacityMilli: bigint;
}

export function groupCandidates(
  requirements: readonly AllocationRequirement[],
  offers: readonly AllocationOffer[],
): IngredientCandidates[] {
  const offersByCode = new Map<string, AllocationOffer[]>();
  for (const offer of offers) {
    const bucket = offersByCode.get(offer.ingredientCode) ?? [];
    bucket.push(offer);
    offersByCode.set(offer.ingredientCode, bucket);
  }

  return requirements
    .filter((requirement) => requirement.requiredMilli > 0n)
    .sort((left, right) => left.ingredientCode.localeCompare(right.ingredientCode))
    .map((requirement) => {
      const bucket = [...(offersByCode.get(requirement.ingredientCode) ?? [])].sort((left, right) =>
        compareOffers(left, right, requirement.referencePriceRupiah),
      );
      return {
        requirement,
        offers: bucket,
        cheapestUnitPriceRupiah: bucket.reduce<bigint | null>(
          (cheapest, offer) =>
            cheapest === null || offer.unitPriceRupiah < cheapest
              ? offer.unitPriceRupiah
              : cheapest,
          null,
        ),
        totalCapacityMilli: bucket.reduce((total, offer) => total + offer.capacityMilli, 0n),
      };
    });
}
