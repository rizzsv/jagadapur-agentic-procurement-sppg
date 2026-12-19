/**
 * A seeded generator for the solver's property tests (TESTING.md §4: "acak
 * dengan seed tetap").
 *
 * `fast-check` is not a dependency of this workspace, and adding one for fifty
 * cases would be a dependency to audit and license for the proposal
 * (GUIDEBOOK_CHECKLIST.md). mulberry32 is eight lines, deterministic, and a
 * failing case prints its own seed, which is the part that matters: a property
 * failure nobody can reproduce is a flake.
 */

import type { AllocationInput, AllocationOffer, AllocationRequirement } from '../types.js';

/** mulberry32: a small, well-known 32-bit PRNG. Same seed, same sequence. */
export function seededRandom(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296;
  };
}

function between(next: () => number, min: number, max: number): number {
  return min + Math.floor(next() * (max - min + 1));
}

/**
 * Commodity codes chosen so none of them matches R4's or R9's label lists.
 *
 * The matching is substring-based and deliberately generous (matching.ts), so
 * "BAYAM" contains "ayam" and would be screened out as a portal commodity. A
 * property test about quantities must not accidentally be a test about R9.
 */
const CODES = ['KANGKUNG', 'WORTEL', 'TEMPE', 'KOL', 'BUNCIS', 'TOMAT'] as const;

function randomOffers(request: {
  next: () => number;
  ingredientCode: string;
  count: number;
}): AllocationOffer[] {
  const { next, ingredientCode } = request;
  return Array.from({ length: request.count }, (_unused, index) => ({
    offerId: `${ingredientCode}-${String(index)}`,
    supplierId: `sup-${String(between(next, 1, 25))}-${String(index)}`,
    supplierCode: `SUP-${String(index).padStart(2, '0')}`,
    supplierIsLocal: next() < 0.5,
    ingredientCode,
    unit: 'KG' as const,
    unitPriceRupiah: BigInt(between(next, 1_000, 60_000)),
    capacityMilli: BigInt(between(next, 0, 80) * 1_000),
    listingName: null,
    channel: 'LANGSUNG' as const,
    serviceDate: null,
  }));
}

/** One random but reproducible allocation problem. */
export function randomInput(seed: number): AllocationInput {
  const next = seededRandom(seed);
  const codes = CODES.slice(0, between(next, 1, CODES.length));

  const requirements: AllocationRequirement[] = codes.map((ingredientCode) => ({
    ingredientCode,
    unit: 'KG',
    requiredMilli: BigInt(between(next, 0, 400) * 1_000),
    // A third of the commodities have no published ceiling, like the seed
    // (DATA.md §4: fish, tempeh, tofu and the rest).
    referencePriceRupiah: next() < 0.33 ? null : BigInt(between(next, 5_000, 55_000)),
  }));

  const offers = codes.flatMap((ingredientCode) =>
    randomOffers({ next, ingredientCode, count: between(next, 0, 20) }),
  );

  return { requirements, offers };
}

/** Shuffles a copy, so the same rows can be handed over in another order. */
export function shuffled<T>(items: readonly T[], seed: number): T[] {
  const next = seededRandom(seed);
  const copy = [...items];
  for (let index = copy.length - 1; index > 0; index -= 1) {
    const swap = Math.floor(next() * (index + 1));
    const left = copy[index];
    const right = copy[swap];
    if (left !== undefined && right !== undefined) {
      copy[index] = right;
      copy[swap] = left;
    }
  }
  return copy;
}
