/**
 * The three repairs that turn a cheap plan into a compliant one (T-31 decision
 * 2d).
 *
 * A plain greedy fill buys everything from whoever is cheapest, which is the
 * one thing R2 exists to prevent. So after the fill the plan is adjusted three
 * times, in this order:
 *
 *  1. **enough suppliers** — split the most valuable commodity to a supplier
 *     the plan does not use yet, until `minSuppliers` is reached;
 *  2. **local share** — move value to local suppliers whose price is still
 *     within the ceiling, until `localSupplierTarget` is reached;
 *  3. **share cap** — move value away from any supplier over
 *     `maxSupplierShare`, which is the only one of the three that is a hard
 *     limit rather than a target.
 *
 * Every repair **moves** quantity; none of them removes any. A plan shaved
 * until the ratios look right is a compliant draft that does not feed anybody,
 * and a kitchen that is short of rice is not a rule violation the rule engine
 * can see. When a move cannot be found the breach is reported and the caller
 * answers `INFEASIBLE` with the plan it could not fix.
 *
 * Each repair only ever picks candidates in the order of `candidates.ts`, so an
 * offer above the ceiling is reached only when no acceptable one has room —
 * which is exactly the condition under which R1 may need a G2 waiver.
 *
 * Pure module.
 */

import { exceedsShareCap } from '@dapurjaga/shared';

import type { IngredientCandidates } from './candidates.js';
import { baseTags } from './fill.js';
import type { AllocationState } from './state.js';
import { amountOf, type DraftEntry } from './state.js';
import type {
  AllocationLineTag,
  AllocationOffer,
  AllocationParams,
  AllocationReason,
} from './types.js';

/** How many times one repair may adjust the plan before it gives up. */
const REPAIR_LIMIT = 200;

/** Commodities by how much of the plan's value they carry, biggest first. */
function byValueDescending(
  state: AllocationState,
  candidates: readonly IngredientCandidates[],
): IngredientCandidates[] {
  const valueOf = (entry: IngredientCandidates): bigint =>
    state
      .forIngredient(entry.requirement.ingredientCode)
      .reduce((total, draft) => total + amountOf(draft.offer, draft.qtyMilli), 0n);

  return [...candidates].sort((left, right) => {
    const difference = valueOf(right) - valueOf(left);
    if (difference !== 0n) {
      return difference > 0n ? 1 : -1;
    }
    return left.requirement.ingredientCode.localeCompare(right.requirement.ingredientCode);
  });
}

/** Planned lines of one commodity, largest quantity first. */
function holdersDescending(
  state: AllocationState,
  ingredientCode: string,
  accept: (entry: DraftEntry) => boolean,
): DraftEntry[] {
  return state
    .forIngredient(ingredientCode)
    .filter((entry) => accept(entry))
    .sort((left, right) => {
      if (left.qtyMilli !== right.qtyMilli) {
        return left.qtyMilli > right.qtyMilli ? -1 : 1;
      }
      return left.offer.supplierCode.localeCompare(right.offer.supplierCode);
    });
}

/**
 * Moves quantity from one planned line to another offer, and reports how much
 * actually moved.
 *
 * Whatever the receiver could not take goes straight back where it came from.
 * A repair that loses a kilogram on the way is a repair that silently shortens
 * the order.
 */
function moveQuantity(request: {
  state: AllocationState;
  from: DraftEntry;
  to: { offer: AllocationOffer; tags: readonly AllocationLineTag[] };
  qtyMilli: bigint;
  /** Tag left on the line the quantity came from, when it still has any. */
  fromTag?: AllocationLineTag;
}): bigint {
  const { state, from, to } = request;
  const removed = state.reduce(from.offer.offerId, request.qtyMilli);
  if (removed <= 0n) {
    return 0n;
  }

  const added = state.add(to.offer, removed, to.tags);
  if (added < removed) {
    // Back where it came from, tags and all. The entry may already have been
    // dropped for reaching zero, so the tags are handed over explicitly rather
    // than left to a lookup that would find nothing and re-create the line with
    // no reason on it.
    state.add(from.offer, removed - added, [...from.tags]);
  }
  if (added > 0n && request.fromTag !== undefined) {
    state.tag(from.offer.offerId, request.fromTag);
  }
  return added;
}

// ------------------------------------------------------- enough suppliers

/** The first candidate within the ceiling whose supplier is not in the plan. */
function unusedCandidate(
  state: AllocationState,
  candidates: IngredientCandidates,
): AllocationOffer | null {
  return (
    candidates.offers.find(
      (offer) =>
        !state.hasSupplier(offer.supplierId) &&
        state.spareCapacity(offer) > 0n &&
        // Within the ceiling only. Bringing in a supplier over the ceiling to
        // satisfy a *count* would create a G2 request nobody needed (R1).
        offer.unitPriceRupiah <=
          (candidates.requirement.referencePriceRupiah ?? offer.unitPriceRupiah),
    ) ?? null
  );
}

/** Half of the biggest holding, so the holder it came from stays in the plan. */
function splitOnce(
  state: AllocationState,
  candidates: IngredientCandidates,
  target: AllocationOffer,
): bigint {
  const holders = holdersDescending(
    state,
    candidates.requirement.ingredientCode,
    (entry) => entry.offer.supplierId !== target.supplierId && entry.qtyMilli >= 2n,
  );

  for (const holder of holders) {
    const half = holder.qtyMilli / 2n;
    const spare = state.spareCapacity(target);
    const moved = moveQuantity({
      state,
      from: holder,
      to: { offer: target, tags: [...baseTags(target, candidates), 'ADDED_FOR_MIN_SUPPLIERS'] },
      qtyMilli: half < spare ? half : spare,
    });
    if (moved > 0n) {
      return moved;
    }
  }
  return 0n;
}

/**
 * R2's count: split the most valuable commodities until the plan uses at least
 * `minSuppliers` of them.
 */
export function repairSupplierCount(
  state: AllocationState,
  candidates: readonly IngredientCandidates[],
  params: AllocationParams,
): AllocationReason[] {
  for (let attempt = 0; attempt < REPAIR_LIMIT; attempt += 1) {
    if (state.supplierCount() >= params.minSuppliers) {
      return [];
    }

    const moved = byValueDescending(state, candidates).some((entry) => {
      const target = unusedCandidate(state, entry);
      return target !== null && splitOnce(state, entry, target) > 0n;
    });

    if (!moved) {
      return [
        {
          code: 'NO_SPARE_CANDIDATE',
          message: `Tidak ada kandidat pemasok baru yang bisa dipakai; baru ${String(state.supplierCount())} dari ${String(params.minSuppliers)} pemasok.`,
        },
      ];
    }
  }

  return [
    {
      code: 'REPAIR_LIMIT_REACHED',
      message: 'Pemecahan alokasi untuk jumlah pemasok berhenti di batas percobaan.',
    },
  ];
}

// ----------------------------------------------------------- local share

function belowLocalTarget(state: AllocationState, params: AllocationParams): boolean {
  const total = state.grandTotalRupiah();
  return state.localTotalRupiah() * 10_000n < total * params.localTargetBasisPoints;
}

/** The first local candidate within the ceiling that still has room. */
function localCandidate(
  state: AllocationState,
  candidates: IngredientCandidates,
  capRupiah: bigint,
): AllocationOffer | null {
  return (
    candidates.offers.find((offer) => {
      if (!offer.supplierIsLocal || state.spareCapacity(offer) <= 0n) {
        return false;
      }
      const ceiling = candidates.requirement.referencePriceRupiah;
      if (ceiling !== null && offer.unitPriceRupiah > ceiling) {
        return false;
      }
      return (state.totalsBySupplier().get(offer.supplierId) ?? 0n) < capRupiah;
    }) ?? null
  );
}

function shiftOnce(
  state: AllocationState,
  candidates: IngredientCandidates,
  capRupiah: bigint,
): bigint {
  const target = localCandidate(state, candidates, capRupiah);
  if (target === null) {
    return 0n;
  }

  const room = capRupiah - (state.totalsBySupplier().get(target.supplierId) ?? 0n);
  const allowedByCap = (room * 1000n) / target.unitPriceRupiah;
  const holders = holdersDescending(
    state,
    candidates.requirement.ingredientCode,
    (entry) => !entry.offer.supplierIsLocal,
  );

  for (const holder of holders) {
    const wanted = holder.qtyMilli < allowedByCap ? holder.qtyMilli : allowedByCap;
    const moved = moveQuantity({
      state,
      from: holder,
      to: { offer: target, tags: [...baseTags(target, candidates), 'SHIFTED_TO_LOCAL'] },
      qtyMilli: wanted,
    });
    if (moved > 0n) {
      return moved;
    }
  }
  return 0n;
}

/**
 * R3's target: move value from non-local suppliers to local ones, as far as the
 * ceiling and the share cap allow.
 *
 * Falling short is a warning, not a failure (PRD.md §7), so the shortfall is
 * reported and the plan stands.
 */
export function repairLocalShare(
  state: AllocationState,
  candidates: readonly IngredientCandidates[],
  params: AllocationParams,
): AllocationReason[] {
  for (let attempt = 0; attempt < REPAIR_LIMIT; attempt += 1) {
    if (!belowLocalTarget(state, params)) {
      return [];
    }

    const capRupiah = (state.grandTotalRupiah() * params.maxSupplierShareBasisPoints) / 10_000n;
    const moved = byValueDescending(state, candidates).some(
      (entry) => shiftOnce(state, entry, capRupiah) > 0n,
    );

    if (!moved) {
      return [
        {
          code: 'LOCAL_TARGET_NOT_REACHED',
          message:
            'Target pangsa pemasok lokal belum tercapai; tidak ada penawaran lokal di bawah harga acuan yang masih bisa dipakai (R3, peringatan).',
        },
      ];
    }
  }

  return [
    {
      code: 'REPAIR_LIMIT_REACHED',
      message: 'Penggeseran ke pemasok lokal berhenti di batas percobaan.',
    },
  ];
}

// ------------------------------------------------------------- share cap

interface Offender {
  supplierId: string;
  amountRupiah: bigint;
}

/** The supplier furthest over the cap, or null when nobody is over it. */
function worstOffender(state: AllocationState, params: AllocationParams): Offender | null {
  const total = state.grandTotalRupiah();
  const over = [...state.totalsBySupplier().entries()]
    .filter(([, amount]) => exceedsShareCap(amount, total, params.maxSupplierShareBasisPoints))
    .sort(([leftId, leftAmount], [rightId, rightAmount]) => {
      if (leftAmount !== rightAmount) {
        return leftAmount > rightAmount ? -1 : 1;
      }
      return leftId.localeCompare(rightId);
    });

  const worst = over[0];
  return worst === undefined ? null : { supplierId: worst[0], amountRupiah: worst[1] };
}

/**
 * The first candidate other than `offender` that can take more value.
 *
 * Within the ceiling only, like every other repair. Moving value to a supplier
 * over the HET/HAP to satisfy R2 would trade a breach that cannot be waived for
 * one that can, and would quietly put a G2 request on the agent's plate that
 * nobody asked for. When no acceptable supplier has room the breach is reported
 * instead, and the caller answers `INFEASIBLE`.
 */
function receiver(request: {
  state: AllocationState;
  candidates: IngredientCandidates;
  offenderId: string;
  capRupiah: bigint;
}): AllocationOffer | null {
  const { state, candidates, offenderId, capRupiah } = request;
  const ceiling = candidates.requirement.referencePriceRupiah;
  return (
    candidates.offers.find(
      (offer) =>
        offer.supplierId !== offenderId &&
        state.spareCapacity(offer) > 0n &&
        (ceiling === null || offer.unitPriceRupiah <= ceiling) &&
        (state.totalsBySupplier().get(offer.supplierId) ?? 0n) < capRupiah,
    ) ?? null
  );
}

function relieveOnce(request: {
  state: AllocationState;
  candidates: IngredientCandidates;
  offender: Offender;
  params: AllocationParams;
}): bigint {
  const { state, candidates, offender, params } = request;
  const total = state.grandTotalRupiah();
  const capRupiah = (total * params.maxSupplierShareBasisPoints) / 10_000n;
  const target = receiver({ state, candidates, offenderId: offender.supplierId, capRupiah });
  if (target === null) {
    return 0n;
  }

  const holders = holdersDescending(
    state,
    candidates.requirement.ingredientCode,
    (entry) => entry.offer.supplierId === offender.supplierId,
  );
  const excessRupiah = offender.amountRupiah - capRupiah;
  const room = capRupiah - (state.totalsBySupplier().get(target.supplierId) ?? 0n);
  const limitRupiah = excessRupiah < room ? excessRupiah : room;

  for (const holder of holders) {
    // Rounded up: moving a rupiah more than strictly needed is harmless, while
    // moving one less leaves the same supplier over the cap next round.
    const wanted =
      (limitRupiah * 1000n + holder.offer.unitPriceRupiah - 1n) / holder.offer.unitPriceRupiah;
    const moved = moveQuantity({
      state,
      from: holder,
      to: { offer: target, tags: [...baseTags(target, candidates), 'SPLIT_FOR_SHARE_CAP'] },
      qtyMilli: wanted < holder.qtyMilli ? wanted : holder.qtyMilli,
      fromTag: 'SPLIT_FOR_SHARE_CAP',
    });
    if (moved > 0n) {
      return moved;
    }
  }
  return 0n;
}

/**
 * R2's cap: move value away from every supplier over `maxSupplierShare`.
 *
 * The comparison is `exceedsShareCap`, the same cross-multiplication R2 itself
 * uses, so a share of exactly 20,00% is left alone and 20,01% is not.
 */
export function repairShareCap(
  state: AllocationState,
  candidates: readonly IngredientCandidates[],
  params: AllocationParams,
): AllocationReason[] {
  for (let attempt = 0; attempt < REPAIR_LIMIT; attempt += 1) {
    const offender = worstOffender(state, params);
    if (offender === null) {
      return [];
    }

    const moved = byValueDescending(state, candidates).some(
      (entry) => relieveOnce({ state, candidates: entry, offender, params }) > 0n,
    );

    if (!moved) {
      return [
        {
          code: 'SHARE_CAP_NOT_SATISFIED',
          message:
            'Pangsa satu pemasok masih di atas batas dan tidak ada pemasok lain yang sanggup menampung sisanya (R2, tidak bisa dikecualikan).',
          supplierId: offender.supplierId,
        },
      ];
    }
  }

  return [
    {
      code: 'REPAIR_LIMIT_REACHED',
      message: 'Perbaikan batas pangsa berhenti di batas percobaan.',
    },
  ];
}
