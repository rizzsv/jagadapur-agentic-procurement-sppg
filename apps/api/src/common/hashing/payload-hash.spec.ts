import { describe, expect, it } from '@jest/globals';

import { buildIdempotencyKey, hashPayload, hashesMatch } from './payload-hash.js';

/**
 * These tests guard ADR-003. If any of them can be made to pass with a weaker
 * hash, G1, G3 and G4 can be walked around.
 */

const purchaseOrderPayload = {
  gate: 'G1',
  periodId: 'ckperiod4',
  totalRupiah: 27_612_000n,
  orders: [
    {
      supplierId: 'cksupplier01',
      lines: [{ ingredientId: 'ckberas', quantity: '225.000', unitPriceRupiah: 14_500n }],
    },
  ],
};

describe('hashPayload', () => {
  it('should return a 64 character hex digest', () => {
    expect(hashPayload(purchaseOrderPayload)).toMatch(/^[0-9a-f]{64}$/);
  });

  it('should return the same hash when called twice with the same payload', () => {
    expect(hashPayload(purchaseOrderPayload)).toBe(hashPayload(purchaseOrderPayload));
  });

  it('should return the same hash when the keys are written in a different order', () => {
    const reordered = {
      orders: [
        {
          lines: [{ unitPriceRupiah: 14_500n, quantity: '225.000', ingredientId: 'ckberas' }],
          supplierId: 'cksupplier01',
        },
      ],
      totalRupiah: 27_612_000n,
      periodId: 'ckperiod4',
      gate: 'G1',
    };
    expect(hashPayload(reordered)).toBe(hashPayload(purchaseOrderPayload));
  });

  it('should change the hash when the total changes by one rupiah', () => {
    const tampered = { ...purchaseOrderPayload, totalRupiah: 27_612_001n };
    expect(hashPayload(tampered)).not.toBe(hashPayload(purchaseOrderPayload));
  });

  it('should change the hash when a line quantity changes in the third decimal', () => {
    const tampered = {
      ...purchaseOrderPayload,
      orders: [
        {
          supplierId: 'cksupplier01',
          lines: [{ ingredientId: 'ckberas', quantity: '225.001', unitPriceRupiah: 14_500n }],
        },
      ],
    };
    expect(hashPayload(tampered)).not.toBe(hashPayload(purchaseOrderPayload));
  });

  it('should change the hash when the supplier changes', () => {
    const tampered = {
      ...purchaseOrderPayload,
      orders: [
        {
          supplierId: 'cksupplier02',
          lines: [{ ingredientId: 'ckberas', quantity: '225.000', unitPriceRupiah: 14_500n }],
        },
      ],
    };
    expect(hashPayload(tampered)).not.toBe(hashPayload(purchaseOrderPayload));
  });

  it('should change the hash when a line is added', () => {
    const tampered = {
      ...purchaseOrderPayload,
      orders: [
        {
          supplierId: 'cksupplier01',
          lines: [
            { ingredientId: 'ckberas', quantity: '225.000', unitPriceRupiah: 14_500n },
            { ingredientId: 'ckminyak', quantity: '10.000', unitPriceRupiah: 18_000n },
          ],
        },
      ],
    };
    expect(hashPayload(tampered)).not.toBe(hashPayload(purchaseOrderPayload));
  });

  it('should change the hash when the gate changes', () => {
    const tampered = { ...purchaseOrderPayload, gate: 'G4' };
    expect(hashPayload(tampered)).not.toBe(hashPayload(purchaseOrderPayload));
  });

  it('should distinguish a money bigint from the same digits as a number', () => {
    expect(hashPayload({ total: 1000n })).not.toBe(hashPayload({ total: 1000 }));
  });

  it('should distinguish an absent field from one explicitly set to null', () => {
    expect(hashPayload({ gate: 'G1' })).not.toBe(hashPayload({ gate: 'G1', reason: null }));
  });

  it('should ignore a field whose value is undefined', () => {
    expect(hashPayload({ gate: 'G1', reason: undefined })).toBe(hashPayload({ gate: 'G1' }));
  });

  it('should change the hash when two array items swap places', () => {
    const ascending = { suppliers: ['a', 'b'] };
    const descending = { suppliers: ['b', 'a'] };
    expect(hashPayload(ascending)).not.toBe(hashPayload(descending));
  });

  it('should produce the known digest for a fixed payload', () => {
    // Pins the algorithm itself, not just its self-consistency. Derived outside
    // this code with: printf '%s' '{"gate":"G1"}' | sha256sum
    // A change to the canonical form or the digest breaks this test, which is
    // the point: every approval ever issued is bound to this exact function.
    expect(hashPayload({ gate: 'G1' })).toBe(
      '7beeb259ad095c6361a7db2767c60e57e115447c71b89891e9cc20dfbb95951b',
    );
  });
});

describe('hashesMatch', () => {
  it('should return true for two identical hashes', () => {
    const hash = hashPayload(purchaseOrderPayload);
    expect(hashesMatch(hash, hash)).toBe(true);
  });

  it('should return false when a single character differs', () => {
    const hash = hashPayload(purchaseOrderPayload);
    const altered = `${hash.slice(0, 63)}${hash.endsWith('a') ? 'b' : 'a'}`;
    expect(hashesMatch(hash, altered)).toBe(false);
  });

  it('should return false when the lengths differ', () => {
    const hash = hashPayload(purchaseOrderPayload);
    expect(hashesMatch(hash, hash.slice(0, 32))).toBe(false);
  });

  it('should return false when one side is empty', () => {
    expect(hashesMatch(hashPayload({ gate: 'G1' }), '')).toBe(false);
  });

  it('should return true for two empty strings', () => {
    expect(hashesMatch('', '')).toBe(true);
  });
});

describe('buildIdempotencyKey', () => {
  it('should join the approval and the tool with a colon', () => {
    expect(buildIdempotencyKey('ckapproval1', 'send_purchase_orders')).toBe(
      'ckapproval1:send_purchase_orders',
    );
  });

  it('should differ per tool for the same approval', () => {
    expect(buildIdempotencyKey('ckapproval1', 'send_purchase_orders')).not.toBe(
      buildIdempotencyKey('ckapproval1', 'schedule_payment'),
    );
  });

  it('should differ per approval for the same tool', () => {
    expect(buildIdempotencyKey('ckapproval1', 'schedule_payment')).not.toBe(
      buildIdempotencyKey('ckapproval2', 'schedule_payment'),
    );
  });
});
