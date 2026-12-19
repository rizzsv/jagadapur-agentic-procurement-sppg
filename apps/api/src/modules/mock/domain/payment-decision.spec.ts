import { describe, expect, it } from '@jest/globals';

import { decidePaymentOutcome } from './payment-decision.js';

const BASE = {
  idempotencyKey: 'pay:invoice-1:schedule_payment',
  supplierId: 'supplier-1',
  scenarioFailureReason: null,
  failureRateBasisPoints: 0,
};

describe('decidePaymentOutcome', () => {
  it('should never fail at a rate of zero, whatever the key', () => {
    for (let index = 0; index < 1_000; index += 1) {
      const decision = decidePaymentOutcome({
        ...BASE,
        idempotencyKey: `pay:invoice-${String(index)}:schedule_payment`,
      });

      expect(decision.status).toBe('SUCCESS');
      expect(decision.failureReason).toBeNull();
    }
  });

  it('should always fail for a scenario supplier, and say why', () => {
    const decision = decidePaymentOutcome({
      ...BASE,
      scenarioFailureReason: 'Rekening tujuan ditolak oleh bank penerima',
    });

    expect(decision.status).toBe('FAILED');
    expect(decision.failureReason).toBe('Rekening tujuan ditolak oleh bank penerima');
  });

  it('should give the same verdict for the same key twice', () => {
    const question = { ...BASE, failureRateBasisPoints: 5_000 };

    expect(decidePaymentOutcome(question)).toStrictEqual(decidePaymentOutcome(question));
  });

  it('should fail roughly as often as the rate asks', () => {
    const question = { ...BASE, failureRateBasisPoints: 3_000 };
    let failures = 0;

    for (let index = 0; index < 2_000; index += 1) {
      const decision = decidePaymentOutcome({
        ...question,
        idempotencyKey: `pay:invoice-${String(index)}:schedule_payment`,
      });
      if (decision.status === 'FAILED') {
        failures += 1;
      }
    }

    // A seeded hash is not a uniform generator; a wide band is the honest
    // assertion. What matters is that the rate moves the outcome at all.
    expect(failures).toBeGreaterThan(400);
    expect(failures).toBeLessThan(800);
  });
});
