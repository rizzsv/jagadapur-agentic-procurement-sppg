/**
 * Builders for the solver's unit tests (TESTING.md §4: "data uji dari factory
 * bersama, bukan copy-paste").
 *
 * Deliberately not the synthetic seed and not the database: the solver is a
 * pure function, so its tests are plain objects and run in milliseconds. What
 * the seed proves is a different question, and it is asked in the integration
 * lane.
 */

import type { PurchaseChannel, Unit } from '@dapurjaga/shared';

import type { AllocationOffer, AllocationParams, AllocationRequirement } from '../types.js';

/** Version 1 of `RuleConfig`, as basis points (DATA.md §3). */
export const TEST_PARAMS: AllocationParams = {
  minSuppliers: 15,
  maxSupplierShareBasisPoints: 2_000n,
  localTargetBasisPoints: 5_000n,
  forbiddenItems: ['Minyakita', 'LPG 3 kg', 'beras SPHP'],
  mandatoryPortalItems: ['beras', 'minyak', 'ayam', 'telur', 'sapi', 'ikan', 'susu'],
};

/** The same parameters with a smaller supplier floor, for single-rule cases. */
export function withMinSuppliers(minSuppliers: number): AllocationParams {
  return { ...TEST_PARAMS, minSuppliers };
}

/**
 * Only R1, R4 and R9 in force: one supplier is enough, it may take everything,
 * and no local share is expected.
 *
 * For the cases that are about a single rule. Leaving R2 and R3 switched on
 * would make every one of them `INFEASIBLE` for a reason that is somebody
 * else's test, and the failure would point at the wrong rule.
 */
export const SINGLE_RULE_PARAMS: AllocationParams = {
  ...TEST_PARAMS,
  minSuppliers: 1,
  maxSupplierShareBasisPoints: 10_000n,
  localTargetBasisPoints: 0n,
};

export function requirement(
  overrides: Partial<AllocationRequirement> & { ingredientCode: string },
): AllocationRequirement {
  return {
    unit: 'KG',
    requiredMilli: 100_000n,
    referencePriceRupiah: 10_000n,
    ...overrides,
  };
}

let sequence = 0;

/**
 * One offer. `supplierCode` doubles as the supplier id unless one is given:
 * tests read better when the tie-break key and the identity are the same
 * string, and nothing in the solver requires them to differ.
 */
export function offer(
  overrides: Partial<AllocationOffer> & { supplierCode: string; ingredientCode: string },
): AllocationOffer {
  sequence += 1;
  const unit: Unit = overrides.unit ?? 'KG';
  return {
    offerId: `quote-${String(sequence)}`,
    supplierId: overrides.supplierId ?? overrides.supplierCode,
    supplierIsLocal: false,
    unit,
    unitPriceRupiah: 9_000n,
    capacityMilli: 50_000n,
    listingName: null,
    channel: 'LANGSUNG',
    serviceDate: null,
    ...overrides,
  };
}

/**
 * `count` interchangeable suppliers for one commodity, all within the ceiling.
 *
 * The prices step by one rupiah so the candidate order is total and a reader
 * can see which one the solver should reach for first.
 */
export function supplierPool(request: {
  count: number;
  ingredientCode: string;
  capacityMilli?: bigint;
  localCount?: number;
  basePriceRupiah?: bigint;
  channel?: PurchaseChannel;
  unit?: Unit;
}): AllocationOffer[] {
  const { count, ingredientCode } = request;
  return Array.from({ length: count }, (_unused, index) =>
    offer({
      supplierCode: `SUP-${String(index + 1).padStart(2, '0')}`,
      ingredientCode,
      unitPriceRupiah: (request.basePriceRupiah ?? 9_000n) + BigInt(index),
      capacityMilli: request.capacityMilli ?? 50_000n,
      supplierIsLocal: index < (request.localCount ?? 0),
      channel: request.channel ?? 'LANGSUNG',
      unit: request.unit ?? 'KG',
    }),
  );
}
