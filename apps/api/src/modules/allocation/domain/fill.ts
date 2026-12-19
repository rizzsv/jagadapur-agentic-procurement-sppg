/**
 * Filling the requirements, candidate by candidate (T-31 decision 2c).
 *
 * Three passes over the same candidate order, because two limits pull against
 * each other:
 *
 *  1. **within the ceiling, under the cap** — the R2 share cap is a share of a
 *     total that does not exist until the allocation does, so it is taken of
 *     what an unconstrained plan would be worth (`plannedTotalRupiah`, run on a
 *     throwaway state) and applied as whole rupiah per supplier;
 *  2. **within the ceiling, ignoring the cap** — whatever the cap left
 *     unbought is bought anyway, and the concentration is then repaired by
 *     *moving* value between suppliers (`repair.ts`);
 *  3. **anything left** — and only now may an offer above the HET/HAP ceiling
 *     be reached, which is precisely the condition under which R1 has a case
 *     for G2: every acceptable offer is exhausted.
 *
 * The order of the three is the whole of decision 2e. Running the cap pass over
 * every candidate would let a cap on the cheap supplier push volume onto one
 * over the ceiling — a rule breach created to satisfy a different rule.
 *
 * Passes 2 and 3 are deliberate. A requirement left short because a cap bound
 * it would be a solver that reports "not enough stock" when there is plenty,
 * and shaving the order until the ratio looks right buys a compliant-looking
 * draft by not feeding people. If no move can fix the concentration the result
 * says `INFEASIBLE` and shows the plan it could not fix.
 *
 * Pure module.
 */

import type { IngredientCandidates } from './candidates.js';
import { isWithinReference, priceStanding } from './candidates.js';
import { AllocationState } from './state.js';
import type { AllocationLineTag, AllocationOffer } from './types.js';

/** Quantity, in thousandths, that `roomRupiah` still pays for at this price. */
function quantityWithinRoom(offer: AllocationOffer, roomRupiah: bigint): bigint {
  if (roomRupiah <= 0n) {
    return 0n;
  }
  return (roomRupiah * 1000n) / offer.unitPriceRupiah;
}

const STANDING_TAGS = {
  BELOW: 'PRICE_BELOW_REFERENCE',
  AT: 'PRICE_AT_REFERENCE',
  ABOVE: 'PRICE_ABOVE_REFERENCE',
  NO_REFERENCE: 'NO_REFERENCE_PRICE',
} as const satisfies Record<string, AllocationLineTag>;

/** What is true about an offer the moment it is chosen. */
export function baseTags(
  offer: AllocationOffer,
  candidates: IngredientCandidates,
): AllocationLineTag[] {
  const tags: AllocationLineTag[] = [
    STANDING_TAGS[priceStanding(offer, candidates.requirement.referencePriceRupiah)],
  ];
  if (offer.unitPriceRupiah === candidates.cheapestUnitPriceRupiah) {
    tags.push('CHEAPEST');
  }
  if (offer.supplierIsLocal) {
    tags.push('LOCAL');
  }
  if (offer.channel === 'PORTAL_WAJIB') {
    tags.push('PORTAL_CHANNEL');
  }
  return tags;
}

/** How much more of this offer may be taken under the cap, if there is one. */
function takeableMilli(
  state: AllocationState,
  offer: AllocationOffer,
  capRupiah: bigint | null,
): bigint {
  const spare = state.spareCapacity(offer);
  if (capRupiah === null || spare <= 0n) {
    return spare;
  }
  const used = state.totalsBySupplier().get(offer.supplierId) ?? 0n;
  const allowed = quantityWithinRoom(offer, capRupiah - used);
  return allowed < spare ? allowed : spare;
}

interface FillOptions {
  /** Rupiah ceiling per supplier, or null for a pass that ignores the cap. */
  capRupiah: bigint | null;
  /** When true, offers above the HET/HAP ceiling are not considered at all. */
  withinReferenceOnly: boolean;
}

function fillOne(
  state: AllocationState,
  candidates: IngredientCandidates,
  options: FillOptions,
): void {
  const ceiling = candidates.requirement.referencePriceRupiah;
  let remaining =
    candidates.requirement.requiredMilli -
    state.quantityForIngredient(candidates.requirement.ingredientCode);

  for (const offer of candidates.offers) {
    if (remaining <= 0n) {
      return;
    }
    if (options.withinReferenceOnly && !isWithinReference(offer, ceiling)) {
      continue;
    }
    const takeable = takeableMilli(state, offer, options.capRupiah);
    const take = remaining < takeable ? remaining : takeable;
    if (take <= 0n) {
      continue;
    }
    remaining -= state.add(offer, take, baseTags(offer, candidates));
  }
}

/** Allocates every requirement in candidate order, under the given limits. */
export function fillRequirements(request: {
  state: AllocationState;
  candidates: readonly IngredientCandidates[];
  options: FillOptions;
}): void {
  for (const candidates of request.candidates) {
    fillOne(request.state, candidates, request.options);
  }
}

/**
 * What the plan is worth when nothing constrains it, which is the denominator
 * the share cap is taken of.
 *
 * Computed on its own state rather than by allocating and undoing: an undo that
 * forgets one tag is a bug nobody sees until a reason reads wrong.
 */
export function plannedTotalRupiah(candidates: readonly IngredientCandidates[]): bigint {
  const probe = new AllocationState();
  fillRequirements({
    state: probe,
    candidates,
    options: { capRupiah: null, withinReferenceOnly: false },
  });
  return probe.grandTotalRupiah();
}
