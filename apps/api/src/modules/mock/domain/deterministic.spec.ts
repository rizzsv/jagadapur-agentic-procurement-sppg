import { describe, expect, it } from '@jest/globals';

import {
  biasBasisPoints,
  hashOf,
  indexOf,
  pickOf,
  quantityBetween,
  rollBasisPoints,
} from './deterministic.js';

/**
 * These tests are the determinism requirement itself: if any of them starts
 * failing after a refactor, a recorded demo and a golden run stop matching.
 */

describe('hashOf', () => {
  it('should return the same digest for the same parts', () => {
    expect(hashOf(['SUP-001', 'BERAS-PREMIUM', '2026-12-19'])).toBe(
      hashOf(['SUP-001', 'BERAS-PREMIUM', '2026-12-19']),
    );
  });

  it('should not let differently split parts collide', () => {
    expect(hashOf(['AB', 'C'])).not.toBe(hashOf(['A', 'BC']));
  });

  it('should change when the service date changes', () => {
    expect(hashOf(['SUP-001', 'BERAS-PREMIUM', '2026-12-19'])).not.toBe(
      hashOf(['SUP-001', 'BERAS-PREMIUM', '2026-12-20']),
    );
  });
});

describe('indexOf', () => {
  it('should stay inside the range', () => {
    for (let index = 0; index < 200; index += 1) {
      expect(indexOf([`supplier-${String(index)}`], 7)).toBeGreaterThanOrEqual(0);
      expect(indexOf([`supplier-${String(index)}`], 7)).toBeLessThan(7);
    }
  });

  it('should return 0 for an empty range rather than divide by zero', () => {
    expect(indexOf(['x'], 0)).toBe(0);
  });
});

describe('pickOf', () => {
  it('should pick the same choice every time', () => {
    const choices = ['a', 'b', 'c', 'd'] as const;

    expect(pickOf(['SUP-001'], choices)).toBe(pickOf(['SUP-001'], choices));
  });

  it('should refuse an empty list instead of returning undefined', () => {
    expect(() => pickOf(['SUP-001'], [])).toThrow('minimal satu pilihan');
  });
});

describe('rollBasisPoints', () => {
  it('should never reach ten thousand, so a rate of 0 can never fire', () => {
    for (let index = 0; index < 500; index += 1) {
      const roll = rollBasisPoints([`key-${String(index)}`]);

      expect(roll).toBeGreaterThanOrEqual(0);
      expect(roll).toBeLessThan(10_000);
    }
  });
});

describe('biasBasisPoints', () => {
  it('should stay within the spread in both directions', () => {
    let sawNegative = false;
    let sawPositive = false;

    for (let index = 0; index < 200; index += 1) {
      const bias = biasBasisPoints([`key-${String(index)}`], 1_500);

      expect(bias).toBeGreaterThanOrEqual(-1_500n);
      expect(bias).toBeLessThanOrEqual(1_500n);
      sawNegative ||= bias < 0n;
      sawPositive ||= bias > 0n;
    }

    expect(sawNegative).toBe(true);
    expect(sawPositive).toBe(true);
  });
});

describe('quantityBetween', () => {
  it('should stay within the bounds', () => {
    const bounds = { minMilli: 50_000n, maxMilli: 400_000n };

    for (let index = 0; index < 200; index += 1) {
      const quantity = quantityBetween([`key-${String(index)}`], bounds);

      expect(quantity).toBeGreaterThanOrEqual(bounds.minMilli);
      expect(quantity).toBeLessThanOrEqual(bounds.maxMilli);
    }
  });

  it('should collapse to the lower bound when the range is empty', () => {
    expect(quantityBetween(['x'], { minMilli: 10n, maxMilli: 10n })).toBe(10n);
  });
});
