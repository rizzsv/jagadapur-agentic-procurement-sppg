/**
 * Filling the requirements, candidate by candidate (T-31 decision 2c).
 *
 * Two passes, because the R2 share cap is a share of a total that does not
 * exist until the allocation does. The first pass is run on a throwaway state
 * with no cap at all, purely to learn what the plan is worth; the cap is then
 * that figure times `maxSupplierShare`, in whole rupiah, and the second pass
 * respects it while it allocates. An overflow pass finishes whatever the cap
 * left unbought.
 *
 * The overflow pass is deliberate. A requirement left short because a cap bound
 * it would be a solver that reports "not enough stock" when there is plenty —
 * so the quantities go in, the breach is then repaired by *moving* value
 * between suppliers (`repair.ts`), and if no move can fix it the result says
 * `INFEASIBLE` and shows the plan it could not fix. The alternative — shaving
 * the order until the ratio looks right — buys a compliant-looking draft by
 * not feeding people.
 *
 * Pure module.
 */

import type { IngredientCandidates } from './candidates.js';
import { priceStanding } from './candidates.js';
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

function fillOne(
  state: AllocationState,
  candidates: IngredientCandidates,
  capRupiah: bigint | null,
): void {
  let remaining =
    candidates.requirement.requiredMilli -
    state.quantityForIngredient(candidates.requirement.ingredientCode);

  for (const offer of candidates.offers) {
    if (remaining <= 0n) {
      return;
    }
    const takeable = takeableMilli(state, offer, capRupiah);
    const take = remaining < takeable ? remaining : takeable;
    if (take <= 0n) {
      continue;
    }
    remaining -= state.add(offer, take, baseTags(offer, candidates));
  }
}

/**
 * Allocates every requirement in candidate order, up to `capRupiah` per
 * supplier. Called twice: once with the cap, once without, to finish the rest.
 */
export function fillRequirements(request: {
  state: AllocationState;
  candidates: readonly IngredientCandidates[];
  capRupiah: bigint | null;
}): void {
  for (const candidates of request.candidates) {
    fillOne(request.state, candidates, request.capRupiah);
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
  fillRequirements({ state: probe, candidates, capRupiah: null });
  return probe.grandTotalRupiah();
}
