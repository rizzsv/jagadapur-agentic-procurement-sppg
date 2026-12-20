import { describe, expect, it } from '@jest/globals';

import { allocate } from './allocate.js';
import { TEST_PARAMS } from './__fixtures__/offers.js';
import { randomInput, shuffled } from './__fixtures__/random.js';
import type { AllocationInput, AllocationResult } from './types.js';

/**
 * Properties that must hold for every input, not just the ones a reviewer
 * thought of (T-31 "Test wajib").
 *
 * Fifty seeded cases rather than a property-testing library: the seeds are
 * fixed, so a failure is reproducible and names itself, and the workspace does
 * not grow a dependency for fifty loops (see `__fixtures__/random.ts`).
 *
 * Determinism is checked the hard way — the same input handed over in a
 * different row order must produce a byte-identical result — because the
 * loader's row order is a query's order, and a plan that changes with it cannot
 * be replayed (NFR-3).
 */

const SEEDS = Array.from({ length: 50 }, (_unused, index) => 1_000 + index);

/** `bigint` has no JSON form, so the comparison stringifies it explicitly. */
function serialise(result: AllocationResult): string {
  return JSON.stringify(result, (_key, value: unknown) =>
    typeof value === 'bigint' ? value.toString() : value,
  );
}

function capacityFor(input: AllocationInput, ingredientCode: string): bigint {
  return input.offers
    .filter((candidate) => candidate.ingredientCode === ingredientCode)
    .reduce((total, candidate) => total + candidate.capacityMilli, 0n);
}

function allocatedFor(result: AllocationResult, ingredientCode: string): bigint {
  return result.lines
    .filter((line) => line.ingredientCode === ingredientCode)
    .reduce((total, line) => total + line.qtyMilli, 0n);
}

describe('allocate properties', () => {
  it.each(SEEDS)('should buy min(kebutuhan, kapasitas) per commodity for seed %i', (seed) => {
    const input = randomInput(seed);

    const result = allocate(input, TEST_PARAMS);

    for (const requirement of input.requirements) {
      const capacity = capacityFor(input, requirement.ingredientCode);
      const expected = requirement.requiredMilli < capacity ? requirement.requiredMilli : capacity;
      // Exactly, in both directions. Under it would mean a repair shaved the
      // order to make a ratio look right; over it would mean the solver
      // promised a supplier's quantity twice.
      expect({
        code: requirement.ingredientCode,
        allocated: allocatedFor(result, requirement.ingredientCode),
      }).toStrictEqual({ code: requirement.ingredientCode, allocated: expected });
    }
  });

  it.each(SEEDS)('should keep every figure non-negative for seed %i', (seed) => {
    const result = allocate(randomInput(seed), TEST_PARAMS);

    for (const line of result.lines) {
      expect(line.qtyMilli > 0n).toBe(true);
      expect(line.unitPriceRupiah > 0n).toBe(true);
      expect(line.amountRupiah >= 0n).toBe(true);
    }
    for (const missing of result.unmet) {
      expect(missing.qtyShortMilli > 0n).toBe(true);
    }
    expect(result.metrics.totalAmountRupiah >= 0n).toBe(true);
    expect(result.metrics.maxShareBasisPoints >= 0n).toBe(true);
    expect(result.metrics.localShareBasisPoints >= 0n).toBe(true);
  });

  it.each(SEEDS)('should report a total that is the sum of its lines for seed %i', (seed) => {
    const result = allocate(randomInput(seed), TEST_PARAMS);

    const sum = result.lines.reduce((total, line) => total + line.amountRupiah, 0n);
    expect(result.metrics.totalAmountRupiah).toBe(sum);
    expect(result.metrics.lineCount).toBe(result.lines.length);
    expect(result.metrics.supplierCount).toBe(
      new Set(result.lines.map((line) => line.supplierId)).size,
    );
  });

  it.each(SEEDS)('should never promise more than an offer carries for seed %i', (seed) => {
    const input = randomInput(seed);

    const result = allocate(input, TEST_PARAMS);

    const capacityByLine = new Map(
      input.offers.map((candidate) => [
        `${candidate.supplierId}|${candidate.ingredientCode}`,
        candidate.capacityMilli,
      ]),
    );
    for (const line of result.lines) {
      const capacity = capacityByLine.get(`${line.supplierId}|${line.ingredientCode}`) ?? 0n;
      expect(line.qtyMilli <= capacity).toBe(true);
    }
  });

  it.each(SEEDS)('should return the same plan for a shuffled input for seed %i', (seed) => {
    const input = randomInput(seed);
    const reordered: AllocationInput = {
      requirements: shuffled(input.requirements, seed + 1),
      offers: shuffled(input.offers, seed + 2),
    };

    expect(serialise(allocate(reordered, TEST_PARAMS))).toBe(
      serialise(allocate(input, TEST_PARAMS)),
    );
  });
});
