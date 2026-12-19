import { describe, expect, it } from '@jest/globals';

import { RuleConfigError } from './errors.js';
import { resolveEffectiveReferencePrice, type ReferencePriceRow } from './reference-price.js';

/**
 * R1 compares against the ceiling that was in force on the day, not the newest
 * one on file (DATA.md §3): a purchase made before a price update must still be
 * judged against the figure that was published then.
 */

function price(
  effectiveFrom: string,
  priceRupiah: bigint,
  kind: 'HET' | 'HAP' = 'HAP',
): ReferencePriceRow {
  return {
    kind,
    priceZone: 1,
    priceRupiah,
    effectiveFrom: new Date(effectiveFrom),
    source: 'Panel Harga Pangan Badan Pangan Nasional',
    sourceNote: null,
  };
}

const prices = [
  price('2026-10-01T00:00:00.000Z', 36_000n),
  price('2026-12-01T00:00:00.000Z', 40_000n),
  price('2027-01-01T00:00:00.000Z', 44_000n),
];

describe('resolveEffectiveReferencePrice', () => {
  it('should return the price in force on the given date', () => {
    const at = new Date('2026-12-19T03:00:00.000Z');

    expect(resolveEffectiveReferencePrice(prices, at, 'cabai').priceRupiah).toBe(40_000n);
  });

  it('should return the earlier price for a date before the update', () => {
    const at = new Date('2026-11-30T23:59:59.000Z');

    expect(resolveEffectiveReferencePrice(prices, at, 'cabai').priceRupiah).toBe(36_000n);
  });

  it('should include a price effective exactly at the given instant', () => {
    const at = new Date('2026-12-01T00:00:00.000Z');

    expect(resolveEffectiveReferencePrice(prices, at, 'cabai').priceRupiah).toBe(40_000n);
  });

  it('should ignore a price published after the given date', () => {
    const at = new Date('2026-12-31T23:59:59.000Z');

    expect(resolveEffectiveReferencePrice(prices, at, 'cabai').priceRupiah).toBe(40_000n);
  });

  it('should prefer HET over HAP when both share an effective date', () => {
    const sameDay = [
      price('2026-12-01T00:00:00.000Z', 12_500n, 'HAP'),
      price('2026-12-01T00:00:00.000Z', 12_000n, 'HET'),
    ];
    const at = new Date('2026-12-19T03:00:00.000Z');

    const resolved = resolveEffectiveReferencePrice(sameDay, at, 'beras');
    expect(resolved.kind).toBe('HET');
    expect(resolved.priceRupiah).toBe(12_000n);
  });

  it('should throw REFERENCE_PRICE_NOT_FOUND rather than treat a gap as no limit', () => {
    const at = new Date('2026-09-01T00:00:00.000Z');

    expect(() => resolveEffectiveReferencePrice(prices, at, 'cabai')).toThrow(RuleConfigError);
    expect(() => resolveEffectiveReferencePrice([], at, 'cabai')).toThrow(/cabai/);

    try {
      resolveEffectiveReferencePrice([], at, 'cabai');
      throw new Error('resolveEffectiveReferencePrice menerima daftar kosong');
    } catch (error) {
      expect((error as RuleConfigError).code).toBe('REFERENCE_PRICE_NOT_FOUND');
    }
  });
});
