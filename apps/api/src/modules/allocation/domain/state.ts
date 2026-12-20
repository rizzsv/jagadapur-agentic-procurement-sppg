/**
 * The solver's working set: how much of which offer is currently planned.
 *
 * One entry per offer, keyed by the quote it came from, because that is what
 * carries the price and the capacity the entry is bounded by. Supplier totals
 * are derived rather than stored — a cached total is a second source of truth
 * for the one number R2 is judged on, and the repairs move quantities around
 * often enough that it would go stale.
 *
 * Every read that a decision depends on iterates in sorted order, so the plan
 * does not depend on the order the loader happened to return rows in. That is
 * the whole of the determinism requirement, and it is cheap to keep.
 *
 * Pure module.
 */

import { multiplyRupiahByQuantity } from '@dapurjaga/shared';

import type { AllocationLineTag, AllocationOffer } from './types.js';

export interface DraftEntry {
  offer: AllocationOffer;
  qtyMilli: bigint;
  tags: Set<AllocationLineTag>;
}

/** Rupiah value of a quantity of an offer, rounded the way every total is. */
export function amountOf(offer: AllocationOffer, qtyMilli: bigint): bigint {
  return multiplyRupiahByQuantity(offer.unitPriceRupiah, qtyMilli);
}

export class AllocationState {
  private readonly entries = new Map<string, DraftEntry>();

  /** Planned quantity for one offer, zero when it is not in the plan. */
  public quantityOf(offerId: string): bigint {
    return this.entries.get(offerId)?.qtyMilli ?? 0n;
  }

  /** What is still available of this offer, never below zero. */
  public spareCapacity(offer: AllocationOffer): bigint {
    const spare = offer.capacityMilli - this.quantityOf(offer.offerId);
    return spare < 0n ? 0n : spare;
  }

  /**
   * Adds quantity to an offer, clamped to its own capacity.
   *
   * Clamping here rather than at every call site: the capacity is a property of
   * the offer, and a solver that could promise more than a supplier offered
   * would be a solver whose purchase orders bounce.
   */
  public add(offer: AllocationOffer, qtyMilli: bigint, tags: readonly AllocationLineTag[]): bigint {
    const taken = qtyMilli > this.spareCapacity(offer) ? this.spareCapacity(offer) : qtyMilli;
    if (taken <= 0n) {
      return 0n;
    }

    const existing = this.entries.get(offer.offerId);
    if (existing === undefined) {
      this.entries.set(offer.offerId, { offer, qtyMilli: taken, tags: new Set(tags) });
      return taken;
    }

    existing.qtyMilli += taken;
    for (const tag of tags) {
      existing.tags.add(tag);
    }
    return taken;
  }

  /** Removes quantity from an offer, dropping the entry when it empties. */
  public reduce(offerId: string, qtyMilli: bigint): bigint {
    const existing = this.entries.get(offerId);
    if (existing === undefined || qtyMilli <= 0n) {
      return 0n;
    }

    const removed = qtyMilli > existing.qtyMilli ? existing.qtyMilli : qtyMilli;
    existing.qtyMilli -= removed;
    if (existing.qtyMilli === 0n) {
      this.entries.delete(offerId);
    }
    return removed;
  }

  public tag(offerId: string, tag: AllocationLineTag): void {
    this.entries.get(offerId)?.tags.add(tag);
  }

  /** Every entry, ordered by supplier code then commodity then offer id. */
  public all(): DraftEntry[] {
    return [...this.entries.values()].sort(
      (left, right) =>
        left.offer.supplierCode.localeCompare(right.offer.supplierCode) ||
        left.offer.ingredientCode.localeCompare(right.offer.ingredientCode) ||
        left.offer.offerId.localeCompare(right.offer.offerId),
    );
  }

  /** The entries for one commodity, in the same stable order. */
  public forIngredient(ingredientCode: string): DraftEntry[] {
    return this.all().filter((entry) => entry.offer.ingredientCode === ingredientCode);
  }

  /** Planned quantity for one commodity, across every supplier. */
  public quantityForIngredient(ingredientCode: string): bigint {
    let total = 0n;
    for (const entry of this.forIngredient(ingredientCode)) {
      total += entry.qtyMilli;
    }
    return total;
  }

  /** Rupiah per supplier, keyed by supplier id, in supplier-code order. */
  public totalsBySupplier(): Map<string, bigint> {
    const totals = new Map<string, bigint>();
    for (const entry of this.all()) {
      const current = totals.get(entry.offer.supplierId) ?? 0n;
      totals.set(entry.offer.supplierId, current + amountOf(entry.offer, entry.qtyMilli));
    }
    return totals;
  }

  public grandTotalRupiah(): bigint {
    let total = 0n;
    for (const amount of this.totalsBySupplier().values()) {
      total += amount;
    }
    return total;
  }

  public localTotalRupiah(): bigint {
    let total = 0n;
    for (const entry of this.all()) {
      if (entry.offer.supplierIsLocal) {
        total += amountOf(entry.offer, entry.qtyMilli);
      }
    }
    return total;
  }

  /** Distinct suppliers in the plan. */
  public supplierCount(): number {
    return this.totalsBySupplier().size;
  }

  public hasSupplier(supplierId: string): boolean {
    return this.totalsBySupplier().has(supplierId);
  }
}
