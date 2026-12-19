import { describe, expect, it } from '@jest/globals';

import { decideRfqOutcome, deriveValidUntil } from './rfq-behaviour.js';

describe('decideRfqOutcome', () => {
  it('should honour a forced behaviour over the roll', () => {
    expect(
      decideRfqOutcome({
        supplierCode: 'SUP-TOLAK-03',
        serviceDate: '2026-12-19',
        forcedBehaviour: 'REJECT',
      }),
    ).toBe('REJECTED');

    expect(
      decideRfqOutcome({
        supplierCode: 'SUP-DIAM-02',
        serviceDate: '2026-12-19',
        forcedBehaviour: 'SILENT',
      }),
    ).toBe('NO_RESPONSE');

    expect(
      decideRfqOutcome({
        supplierCode: 'SUP-JEBAKAN-01',
        serviceDate: '2026-12-19',
        forcedBehaviour: 'OFFER',
      }),
    ).toBe('OFFERED');
  });

  it('should give the same answer for the same supplier and date', () => {
    const question = {
      supplierCode: 'SUP-007',
      serviceDate: '2026-12-19',
      forcedBehaviour: null,
    };

    expect(decideRfqOutcome(question)).toBe(decideRfqOutcome(question));
  });

  it('should produce all three outcomes across a set of suppliers', () => {
    const outcomes = new Set(
      Array.from({ length: 200 }, (_unused, index) =>
        decideRfqOutcome({
          supplierCode: `SUP-${String(index).padStart(3, '0')}`,
          serviceDate: '2026-12-19',
          forcedBehaviour: null,
        }),
      ),
    );

    expect([...outcomes].sort()).toStrictEqual(['NO_RESPONSE', 'OFFERED', 'REJECTED']);
  });
});

describe('deriveValidUntil', () => {
  it('should stand for two to five days from the answer', () => {
    const respondedAt = new Date('2026-12-19T03:00:00.000Z');

    for (let index = 0; index < 100; index += 1) {
      const validUntil = deriveValidUntil([`SUP-${String(index)}`, '2026-12-19'], respondedAt);
      const days = (validUntil.getTime() - respondedAt.getTime()) / 86_400_000;

      expect(days).toBeGreaterThanOrEqual(2);
      expect(days).toBeLessThanOrEqual(5);
      expect(Number.isInteger(days)).toBe(true);
    }
  });
});
