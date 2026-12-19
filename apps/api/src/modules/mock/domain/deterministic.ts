/**
 * The seeded arithmetic every mock answer is derived from (DATA.md §5).
 *
 * `Math.random()` is banned here, and not only by the lint rule: a demo has to
 * be repeatable and a test has to be able to assert a price. Every figure the
 * mocks produce is a pure function of the identifiers it belongs to — supplier
 * code, commodity code, service date — so the same question on the same day
 * always gets the same answer, on any machine, in any order.
 *
 * FNV-1a over a fixed seed string. It is not a cryptographic hash and does not
 * need to be: nothing here protects anything, it only has to spread evenly and
 * be identical everywhere. The seed is a constant rather than an environment
 * variable on purpose — determinism that depends on configuration is not
 * determinism.
 *
 * Pure module (ARCHITECTURE.md §3).
 */

const SEED = 'dapurjaga-mock-v1';

const FNV_OFFSET_BASIS = 14_695_981_039_346_656_037n;
const FNV_PRIME = 1_099_511_628_211n;
const MASK_64 = (1n << 64n) - 1n;

/** Separator that cannot appear in a code, so parts cannot run together. */
const SEPARATOR = '\u0000';

/**
 * A stable 64-bit digest of the given parts.
 *
 * The separator matters more than it looks: without it `['AB', 'C']` and
 * `['A', 'BC']` would hash alike, and two different suppliers could end up
 * sharing a price by accident.
 */
export function hashOf(parts: readonly string[]): bigint {
  const input = [SEED, ...parts].join(SEPARATOR);
  let hash = FNV_OFFSET_BASIS;
  for (let index = 0; index < input.length; index += 1) {
    hash ^= BigInt(input.charCodeAt(index));
    hash = (hash * FNV_PRIME) & MASK_64;
  }
  return hash;
}

/** A stable index in `[0, bound)`. Returns 0 for an empty range. */
export function indexOf(parts: readonly string[], bound: number): number {
  if (bound <= 0) {
    return 0;
  }
  return Number(hashOf(parts) % BigInt(bound));
}

/** One of `choices`, chosen stably. Throws on an empty list rather than guess. */
export function pickOf<T>(parts: readonly string[], choices: readonly T[]): T {
  const choice = choices[indexOf(parts, choices.length)];
  if (choice === undefined) {
    throw new Error('pickOf membutuhkan minimal satu pilihan');
  }
  return choice;
}

/**
 * A stable roll in `[0, 10000)` basis points, i.e. 0.00%–99.99%.
 *
 * Basis points rather than a float: a failure rate compared as `roll < rate`
 * has to mean exactly the same thing on every run, and comparing floats is how
 * a "0% failure rate" turns into one failure in ten thousand.
 */
export function rollBasisPoints(parts: readonly string[]): number {
  return indexOf(parts, 10_000);
}

/**
 * A stable bias in `[-spread, +spread]` basis points, used to scatter prices
 * around a reference ceiling (DATA.md §4 allows ±15%).
 */
export function biasBasisPoints(parts: readonly string[], spreadBasisPoints: number): bigint {
  const span = spreadBasisPoints * 2 + 1;
  return BigInt(indexOf(parts, span) - spreadBasisPoints);
}

/**
 * A stable quantity in thousandths, between the two bounds inclusive.
 * Bounds arrive as one argument so the signature stays within `max-params`.
 */
export function quantityBetween(
  parts: readonly string[],
  bounds: { readonly minMilli: bigint; readonly maxMilli: bigint },
): bigint {
  if (bounds.maxMilli <= bounds.minMilli) {
    return bounds.minMilli;
  }
  const span = bounds.maxMilli - bounds.minMilli + 1n;
  return bounds.minMilli + (hashOf(parts) % span);
}
