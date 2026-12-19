import { describe, expect, it } from '@jest/globals';

import { derivePriceRupiah, deriveQuantityMilli, PRICE_SPREAD_BASIS_POINTS } from './pricing.js';

const PARTS = ['SUP-001', 'BERAS-PREMIUM', '2026-12-19'];
const HET_RICE = 14_500n;

describe('derivePriceRupiah', () => {
  it('should return the same rupiah for the same identity', () => {
    const basis = { referencePriceRupiah: HET_RICE, forcedBiasBasisPoints: null };

    expect(derivePriceRupiah(PARTS, basis)).toBe(derivePriceRupiah(PARTS, basis));
  });

  it('should stay within the fifteen percent band around the ceiling', () => {
    const margin = (HET_RICE * BigInt(PRICE_SPREAD_BASIS_POINTS)) / 10_000n + 1n;

    for (let index = 0; index < 200; index += 1) {
      const price = derivePriceRupiah([`SUP-${String(index)}`, 'BERAS-PREMIUM', '2026-12-19'], {
        referencePriceRupiah: HET_RICE,
        forcedBiasBasisPoints: null,
      });

      expect(price).toBeGreaterThanOrEqual(HET_RICE - margin);
      expect(price).toBeLessThanOrEqual(HET_RICE + margin);
    }
  });

  it('should put a forced positive bias above the ceiling', () => {
    const price = derivePriceRupiah(PARTS, {
      referencePriceRupiah: HET_RICE,
      forcedBiasBasisPoints: 2_200,
    });

    expect(price).toBeGreaterThan(HET_RICE);
    expect(price).toBe(17_690n);
  });

  it('should still price a commodity with no published ceiling', () => {
    const price = derivePriceRupiah(PARTS, {
      referencePriceRupiah: null,
      forcedBiasBasisPoints: null,
    });

    expect(price).toBeGreaterThan(0n);
    expect(price).toBe(
      derivePriceRupiah(PARTS, {
        referencePriceRupiah: null,
        forcedBiasBasisPoints: null,
      }),
    );
  });
});

describe('deriveQuantityMilli', () => {
  it('should scale the band to the unit', () => {
    const eggs = deriveQuantityMilli(PARTS, 'BUTIR');
    const rice = deriveQuantityMilli(PARTS, 'KG');

    expect(eggs).toBeGreaterThanOrEqual(500_000n);
    expect(rice).toBeGreaterThanOrEqual(50_000n);
    expect(rice).toBeLessThanOrEqual(600_000n);
  });
});
