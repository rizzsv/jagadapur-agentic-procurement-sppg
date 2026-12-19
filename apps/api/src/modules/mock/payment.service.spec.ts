import { describe, expect, it } from '@jest/globals';
import { PaymentResultSchema } from '@dapurjaga/shared';

import type { ConfigService } from '../../config/config.service.js';

import { MockPaymentService } from './payment.service.js';
import { fakeMockRepository, fakeRuntime, supplier, type MockWorld } from './test-doubles.js';

const NOW = '2026-12-19T03:00:00.000Z';

const WORLD: MockWorld = {
  suppliers: [supplier('SUP-001'), supplier('SUP-BAYARGAGAL-05')],
  ingredients: [],
};

function fakeConfig(rateBasisPoints: number): ConfigService {
  return { mockPaymentFailureRateBasisPoints: rateBasisPoints } as unknown as ConfigService;
}

function serviceWith(rateBasisPoints = 0): MockPaymentService {
  return new MockPaymentService(
    fakeMockRepository(WORLD),
    fakeRuntime(NOW),
    fakeConfig(rateBasisPoints),
  );
}

const PAYMENT = {
  idempotencyKey: 'approval-9:schedule_payment',
  invoiceId: 'invoice-1',
  supplierId: 'id-SUP-001',
  amountRupiah: '3625000',
};

describe('MockPaymentService', () => {
  it('should never fail at the default rate of zero', async () => {
    const service = serviceWith(0);

    for (let index = 0; index < 50; index += 1) {
      const result = await service.createPayment({
        ...PAYMENT,
        idempotencyKey: `approval-${String(index)}:schedule_payment`,
      });

      expect(result.status).toBe('SUCCESS');
      expect(result.failureReason).toBeNull();
    }
  });

  it('should always fail for the failing scenario supplier, and say why', async () => {
    const result = await serviceWith(0).createPayment({
      ...PAYMENT,
      supplierId: 'id-SUP-BAYARGAGAL-05',
    });

    expect(result.status).toBe('FAILED');
    expect(result.failureReason).toContain('ditolak oleh bank penerima');
    expect(result.reference).toBeNull();
    // The same field check as the success case: a failure is the other way an
    // account number could escape, and it must not carry one either.
    expect(Object.keys(result)).not.toContain('supplierBankAccountHash');
    expect(Object.keys(result).join(',')).not.toMatch(/account|rekening|last4/i);
  });

  it('should return the identical result for a replayed key', async () => {
    const service = serviceWith(0);

    const first = await service.createPayment(PAYMENT);
    const second = await service.createPayment(PAYMENT);

    expect(second).toStrictEqual(first);
  });

  it('should keep a failure a failure on retry rather than rolling again', async () => {
    const service = serviceWith(10_000 - 1);
    const failing = { ...PAYMENT, supplierId: 'id-SUP-BAYARGAGAL-05' };

    const first = await service.createPayment(failing);
    const second = await service.createPayment(failing);

    expect(first.status).toBe('FAILED');
    expect(second).toStrictEqual(first);
  });

  it('should carry no bank detail in or out', async () => {
    const result = await serviceWith(0).createPayment(PAYMENT);

    expect(JSON.stringify(result)).not.toMatch(/bank|rekening|account|last4/i);
    expect(Object.keys(result).sort()).toStrictEqual([
      'amountRupiah',
      'failureReason',
      'idempotencyKey',
      'invoiceId',
      'processedAt',
      'reference',
      'status',
      'supplierId',
    ]);
  });

  it('should return a result that passes its own schema', async () => {
    const result = await serviceWith(0).createPayment(PAYMENT);

    expect(PaymentResultSchema.safeParse(result).success).toBe(true);
  });
});
