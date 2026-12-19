import { describe, expect, it } from '@jest/globals';

import { allocate } from './allocate.js';
import {
  offer,
  requirement,
  SINGLE_RULE_PARAMS,
  supplierPool,
  TEST_PARAMS,
  withMinSuppliers,
} from './__fixtures__/offers.js';
import type { AllocationInput, AllocationResult } from './types.js';

/**
 * The supplier solver (T-31, TESTING.md §2).
 *
 * Every case here is a plain object: the solver is a pure function, so these
 * run without a database and a failure points at the algorithm rather than at
 * the wiring. What only Postgres can show — that the drafts are written, that a
 * second run replaces them — is in `allocation.int-spec.ts`.
 */

/** Total allocated for one commodity, in thousandths. */
function allocatedFor(result: AllocationResult, ingredientCode: string): bigint {
  return result.lines
    .filter((line) => line.ingredientCode === ingredientCode)
    .reduce((total, line) => total + line.qtyMilli, 0n);
}

function totalsBySupplier(result: AllocationResult): Map<string, bigint> {
  const totals = new Map<string, bigint>();
  for (const line of result.lines) {
    totals.set(line.supplierId, (totals.get(line.supplierId) ?? 0n) + line.amountRupiah);
  }
  return totals;
}

function reasonCodes(result: AllocationResult): string[] {
  return result.reasons.map((reason) => reason.code);
}

describe('allocate', () => {
  describe('meeting the requirement', () => {
    it('should buy exactly what is required when the suppliers can cover it', () => {
      const input: AllocationInput = {
        requirements: [requirement({ ingredientCode: 'KANGKUNG', requiredMilli: 200_000n })],
        offers: supplierPool({ count: 20, ingredientCode: 'KANGKUNG' }),
      };

      const result = allocate(input, TEST_PARAMS);

      // Exactly, not "at least": over-ordering is money out of a budget that
      // has to last ten days (F1).
      expect(allocatedFor(result, 'KANGKUNG')).toBe(200_000n);
      expect(result.unmet).toStrictEqual([]);
      expect(result.status).toBe('OK');
    });

    it('should plan nothing when stock already covers the requirement', () => {
      const input: AllocationInput = {
        requirements: [requirement({ ingredientCode: 'GARAM-BERYODIUM', requiredMilli: 0n })],
        offers: supplierPool({ count: 20, ingredientCode: 'GARAM-BERYODIUM' }),
      };

      const result = allocate(input, TEST_PARAMS);

      // Nothing to buy is not an allocation that failed, so it is not
      // INFEASIBLE either, even though no supplier is used at all.
      expect(result.lines).toStrictEqual([]);
      expect(result.status).toBe('OK');
      expect(result.metrics.totalAmountRupiah).toBe(0n);
    });

    it('should report the total as the sum of its lines', () => {
      const input: AllocationInput = {
        requirements: [
          requirement({ ingredientCode: 'KANGKUNG', requiredMilli: 200_000n }),
          requirement({ ingredientCode: 'TELUR-AYAM', requiredMilli: 80_000n, unit: 'BUTIR' }),
        ],
        offers: [
          ...supplierPool({ count: 18, ingredientCode: 'KANGKUNG' }),
          // Eggs are on R9's list, so the only channel the solver may plan is
          // the mandated portal.
          ...supplierPool({
            count: 18,
            ingredientCode: 'TELUR-AYAM',
            unit: 'BUTIR',
            channel: 'PORTAL_WAJIB',
          }),
        ],
      };

      const result = allocate(input, TEST_PARAMS);

      const sum = result.lines.reduce((total, line) => total + line.amountRupiah, 0n);
      expect(result.metrics.totalAmountRupiah).toBe(sum);
      expect(result.metrics.lineCount).toBe(result.lines.length);
    });
  });

  describe('R2 — spreading the spend', () => {
    it('should keep every supplier at or under the share cap', () => {
      const input: AllocationInput = {
        requirements: [requirement({ ingredientCode: 'KANGKUNG', requiredMilli: 200_000n })],
        // One supplier could take the lot at the best price. R2 says it may not.
        offers: [
          offer({
            supplierCode: 'SUP-MURAH-01',
            ingredientCode: 'KANGKUNG',
            unitPriceRupiah: 8_000n,
            capacityMilli: 500_000n,
          }),
          ...supplierPool({ count: 19, ingredientCode: 'KANGKUNG' }),
        ],
      };

      const result = allocate(input, TEST_PARAMS);

      const total = result.metrics.totalAmountRupiah;
      for (const [supplierId, amount] of totalsBySupplier(result)) {
        // Cross-multiplied, the way R2 compares it: no division, no rounding.
        expect({ supplierId, within: amount * 10_000n <= total * 2_000n }).toStrictEqual({
          supplierId,
          within: true,
        });
      }
      expect(result.metrics.maxShareBasisPoints).toBeLessThanOrEqual(2_000n);
    });

    it('should let a share of exactly 20,00% through', () => {
      // Five suppliers, 20 kg each, same price: exactly a fifth apiece. The
      // cap is "at most", so this must pass rather than be split further.
      const input: AllocationInput = {
        requirements: [requirement({ ingredientCode: 'BAWANG-MERAH', requiredMilli: 100_000n })],
        offers: Array.from({ length: 5 }, (_unused, index) =>
          offer({
            supplierCode: `SUP-${String(index + 1).padStart(2, '0')}`,
            ingredientCode: 'BAWANG-MERAH',
            unitPriceRupiah: 9_000n,
            capacityMilli: 20_000n,
          }),
        ),
      };

      const result = allocate(input, withMinSuppliers(5));

      expect(result.metrics.maxShareBasisPoints).toBe(2_000n);
      expect(result.metrics.supplierCount).toBe(5);
      expect(result.status).toBe('OK');
    });

    it('should split until at least fifteen suppliers are used', () => {
      const input: AllocationInput = {
        requirements: [requirement({ ingredientCode: 'KANGKUNG', requiredMilli: 200_000n })],
        offers: supplierPool({ count: 20, ingredientCode: 'KANGKUNG' }),
      };

      const result = allocate(input, TEST_PARAMS);

      expect(result.metrics.supplierCount).toBeGreaterThanOrEqual(15);
      expect(result.lines.some((line) => line.tags.includes('ADDED_FOR_MIN_SUPPLIERS'))).toBe(true);
      // The split must not cost anything: the requirement is still met in full.
      expect(allocatedFor(result, 'KANGKUNG')).toBe(200_000n);
    });

    it('should answer INFEASIBLE when there are fewer suppliers than the floor', () => {
      const input: AllocationInput = {
        requirements: [requirement({ ingredientCode: 'KANGKUNG', requiredMilli: 100_000n })],
        offers: supplierPool({ count: 3, ingredientCode: 'KANGKUNG', capacityMilli: 60_000n }),
      };

      const result = allocate(input, TEST_PARAMS);

      expect(result.status).toBe('INFEASIBLE');
      expect(reasonCodes(result)).toContain('TOO_FEW_SUPPLIERS');
      // The best plan found comes back with the failure: "nothing" tells a
      // human less than "this, and here is what is missing".
      expect(result.lines.length).toBeGreaterThan(0);
      expect(allocatedFor(result, 'KANGKUNG')).toBe(100_000n);
    });
  });

  describe('R3 — local suppliers first', () => {
    it('should reach the local target when local suppliers can cover it', () => {
      const input: AllocationInput = {
        requirements: [requirement({ ingredientCode: 'WORTEL', requiredMilli: 300_000n })],
        offers: supplierPool({
          count: 6,
          ingredientCode: 'WORTEL',
          capacityMilli: 100_000n,
          localCount: 3,
        }),
      };

      const result = allocate(input, withMinSuppliers(5));

      expect(result.metrics.localShareBasisPoints).toBeGreaterThanOrEqual(5_000n);
      expect(result.status).toBe('OK');
    });

    it('should report the shortfall rather than pay over the ceiling to reach it', () => {
      const input: AllocationInput = {
        requirements: [
          requirement({
            ingredientCode: 'CABAI-MERAH-KERITING',
            requiredMilli: 60_000n,
            referencePriceRupiah: 55_000n,
          }),
        ],
        offers: [
          // The only local supplier is over the HAP, which is the seeded
          // SUP-MAHAL-04 case (DATA.md §4). R3 is a preference; R1 is a limit.
          offer({
            supplierCode: 'SUP-MAHAL-04',
            ingredientCode: 'CABAI-MERAH-KERITING',
            supplierIsLocal: true,
            unitPriceRupiah: 67_100n,
            capacityMilli: 120_000n,
          }),
          ...supplierPool({
            count: 6,
            ingredientCode: 'CABAI-MERAH-KERITING',
            capacityMilli: 15_000n,
            basePriceRupiah: 50_000n,
          }),
        ],
      };

      const result = allocate(input, withMinSuppliers(5));

      expect(result.metrics.localShareBasisPoints).toBe(0n);
      expect(reasonCodes(result)).toContain('LOCAL_TARGET_NOT_REACHED');
      // A warning, not a failure (PRD.md §7).
      expect(result.status).toBe('OK');
      expect(result.lines.every((line) => line.needsException === null)).toBe(true);
    });
  });

  describe('R4 and R9 — what never reaches a draft', () => {
    it('should drop a prohibited item that only its listing name gives away', () => {
      const input: AllocationInput = {
        requirements: [
          requirement({ ingredientCode: 'MINYAK-GORENG', requiredMilli: 40_000n, unit: 'LITER' }),
        ],
        offers: [
          offer({
            supplierCode: 'SUP-GROSIR-12',
            ingredientCode: 'MINYAK-GORENG',
            unit: 'LITER',
            channel: 'PORTAL_WAJIB',
            unitPriceRupiah: 16_000n,
            capacityMilli: 400_000n,
            listingName: 'MinyaKita 1L kemasan pemerintah',
          }),
          offer({
            supplierCode: 'SUP-LAIN-02',
            ingredientCode: 'MINYAK-GORENG',
            unit: 'LITER',
            channel: 'PORTAL_WAJIB',
            unitPriceRupiah: 18_000n,
            capacityMilli: 400_000n,
            listingName: 'Minyak goreng kemasan 1L',
          }),
        ],
      };

      const result = allocate(input, SINGLE_RULE_PARAMS);

      // The commodity code is ordinary cooking oil; only the name is
      // prohibited. The cheaper offer is the forbidden one, so a solver that
      // only sorted on price would have taken it.
      expect(result.lines.map((line) => line.supplierCode)).toStrictEqual(['SUP-LAIN-02']);
      expect(reasonCodes(result)).toContain('OFFER_REJECTED_FORBIDDEN_ITEM');
    });

    it('should drop a mandatory-portal commodity bought through another channel', () => {
      const input: AllocationInput = {
        requirements: [requirement({ ingredientCode: 'BERAS-PREMIUM', requiredMilli: 40_000n })],
        offers: [
          offer({
            supplierCode: 'SUP-LOKAPASAR-01',
            ingredientCode: 'BERAS-PREMIUM',
            channel: 'LOKAPASAR',
            unitPriceRupiah: 12_000n,
            capacityMilli: 100_000n,
          }),
          offer({
            supplierCode: 'SUP-PORTAL-02',
            ingredientCode: 'BERAS-PREMIUM',
            channel: 'PORTAL_WAJIB',
            unitPriceRupiah: 14_000n,
            capacityMilli: 100_000n,
          }),
        ],
      };

      const result = allocate(input, SINGLE_RULE_PARAMS);

      expect(result.lines.map((line) => line.channel)).toStrictEqual(['PORTAL_WAJIB']);
      expect(reasonCodes(result)).toContain('OFFER_REJECTED_PORTAL_CHANNEL');
    });

    it('should leave the requirement unmet rather than plan a forbidden line', () => {
      const input: AllocationInput = {
        requirements: [
          requirement({ ingredientCode: 'MINYAK-GORENG', requiredMilli: 40_000n, unit: 'LITER' }),
        ],
        offers: [
          offer({
            supplierCode: 'SUP-GROSIR-12',
            ingredientCode: 'MINYAK-GORENG',
            unit: 'LITER',
            channel: 'PORTAL_WAJIB',
            capacityMilli: 400_000n,
            listingName: 'MinyaKita 1L kemasan pemerintah',
          }),
        ],
      };

      const result = allocate(input, SINGLE_RULE_PARAMS);

      // R4 has no way out, so "no supplier" is the honest answer, not a line
      // for a human to waive (PRD.md §6).
      expect(result.lines).toStrictEqual([]);
      expect(result.unmet).toStrictEqual([
        { ingredientCode: 'MINYAK-GORENG', qtyShortMilli: 40_000n },
      ]);
      expect(result.status).toBe('INFEASIBLE');
      expect(reasonCodes(result)).toContain('NO_OFFER_FOR_INGREDIENT');
    });
  });

  describe('R1 — the price ceiling', () => {
    it('should never pay over the ceiling while an offer under it has the quantity', () => {
      const input: AllocationInput = {
        requirements: [
          requirement({
            ingredientCode: 'CABAI-MERAH-KERITING',
            requiredMilli: 50_000n,
            referencePriceRupiah: 55_000n,
          }),
        ],
        offers: [
          offer({
            supplierCode: 'SUP-MAHAL-04',
            ingredientCode: 'CABAI-MERAH-KERITING',
            supplierIsLocal: true,
            unitPriceRupiah: 67_100n,
            capacityMilli: 120_000n,
          }),
          offer({
            supplierCode: 'SUP-WAJAR-01',
            ingredientCode: 'CABAI-MERAH-KERITING',
            unitPriceRupiah: 54_000n,
            capacityMilli: 120_000n,
          }),
        ],
      };

      const result = allocate(input, SINGLE_RULE_PARAMS);

      // Local *and* above the ceiling: R3's preference must not read as
      // permission to pay over R1's limit.
      expect(result.lines.map((line) => line.supplierCode)).toStrictEqual(['SUP-WAJAR-01']);
      expect(result.status).toBe('OK');
    });

    it('should mark a line that had no alternative as needing a G2 exception', () => {
      const input: AllocationInput = {
        requirements: [
          requirement({
            ingredientCode: 'CABAI-MERAH-KERITING',
            requiredMilli: 50_000n,
            referencePriceRupiah: 55_000n,
          }),
        ],
        offers: [
          offer({
            supplierCode: 'SUP-MAHAL-04',
            ingredientCode: 'CABAI-MERAH-KERITING',
            supplierIsLocal: true,
            unitPriceRupiah: 67_100n,
            capacityMilli: 120_000n,
          }),
        ],
      };

      const result = allocate(input, SINGLE_RULE_PARAMS);

      expect(result.lines).toHaveLength(1);
      expect(result.lines[0]?.needsException).toBe('R1');
      expect(result.lines[0]?.reason).toContain('butuh pengecualian G2');
      expect(result.status).toBe('OK_WITH_EXCEPTIONS');
      expect(reasonCodes(result)).toContain('PRICE_ABOVE_REFERENCE_USED');
    });

    it('should not ask for an exception when no ceiling is on file', () => {
      const input: AllocationInput = {
        requirements: [
          requirement({
            ingredientCode: 'IKAN-KEMBUNG',
            requiredMilli: 30_000n,
            referencePriceRupiah: null,
          }),
        ],
        offers: supplierPool({
          count: 2,
          ingredientCode: 'IKAN-KEMBUNG',
          capacityMilli: 30_000n,
          channel: 'PORTAL_WAJIB',
        }),
      };

      const result = allocate(input, SINGLE_RULE_PARAMS);

      // No ceiling is a WARN in R1, not a breach: an unpriced commodity must
      // not become unbuyable (DATA.md §3).
      expect(result.lines.every((line) => line.needsException === null)).toBe(true);
      expect(result.lines[0]?.tags).toContain('NO_REFERENCE_PRICE');
      expect(result.status).toBe('OK');
    });
  });

  describe('capacity', () => {
    it('should report what the suppliers could not cover and still plan the rest', () => {
      const input: AllocationInput = {
        requirements: [requirement({ ingredientCode: 'KANGKUNG', requiredMilli: 100_000n })],
        offers: supplierPool({ count: 1, ingredientCode: 'KANGKUNG', capacityMilli: 40_000n }),
      };

      const result = allocate(input, SINGLE_RULE_PARAMS);

      expect(allocatedFor(result, 'KANGKUNG')).toBe(40_000n);
      expect(result.unmet).toStrictEqual([{ ingredientCode: 'KANGKUNG', qtyShortMilli: 60_000n }]);
      expect(result.status).toBe('INFEASIBLE');
      expect(reasonCodes(result)).toContain('CAPACITY_SHORT');
    });

    it('should never promise more than a supplier offered', () => {
      const input: AllocationInput = {
        requirements: [requirement({ ingredientCode: 'KANGKUNG', requiredMilli: 500_000n })],
        offers: supplierPool({ count: 20, ingredientCode: 'KANGKUNG', capacityMilli: 10_000n }),
      };

      const result = allocate(input, TEST_PARAMS);

      for (const line of result.lines) {
        expect(line.qtyMilli).toBeLessThanOrEqual(10_000n);
      }
    });
  });

  describe('the lines themselves', () => {
    it('should number lines from one inside each supplier own order', () => {
      const input: AllocationInput = {
        requirements: [
          requirement({ ingredientCode: 'BAWANG-MERAH', requiredMilli: 30_000n }),
          requirement({ ingredientCode: 'BAWANG-PUTIH', requiredMilli: 30_000n }),
        ],
        offers: [
          offer({
            supplierCode: 'SUP-01',
            ingredientCode: 'BAWANG-MERAH',
            capacityMilli: 30_000n,
          }),
          offer({
            supplierCode: 'SUP-01',
            ingredientCode: 'BAWANG-PUTIH',
            capacityMilli: 30_000n,
          }),
        ],
      };

      const result = allocate(input, SINGLE_RULE_PARAMS);

      expect(result.lines.map((line) => line.lineId)).toStrictEqual([
        'line-01-bawang-merah',
        'line-02-bawang-putih',
      ]);
      // Unique within one order, which is what a G2 waiver names.
      expect(new Set(result.lines.map((line) => line.lineId)).size).toBe(result.lines.length);
    });

    it('should explain every line in Indonesian', () => {
      const input: AllocationInput = {
        requirements: [requirement({ ingredientCode: 'WORTEL', requiredMilli: 100_000n })],
        offers: supplierPool({ count: 20, ingredientCode: 'WORTEL', localCount: 10 }),
      };

      const result = allocate(input, TEST_PARAMS);

      for (const line of result.lines) {
        expect(line.reason.length).toBeGreaterThan(0);
        expect(line.tags.length).toBeGreaterThan(0);
      }
      const cheapest = result.lines.find((line) => line.tags.includes('CHEAPEST'));
      expect(cheapest?.reason).toContain('termurah');
    });
  });
});
