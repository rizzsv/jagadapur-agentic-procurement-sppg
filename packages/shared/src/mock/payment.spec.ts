import { describe, expect, it } from 'vitest';
import type { z } from 'zod';

import { CreatePaymentRequestSchema, PaymentResultSchema } from './payment.js';

/**
 * The payment contract's job is partly what it does *not* carry. A bank field
 * that crept in here would be a second place an account number lives, and G4
 * (BACKEND.md §6) is the only place it is supposed to be compared.
 */

const BANK_WORDS = /bank|account|rekening|iban|rtgs|va|virtual/i;

function propertyNames(schema: z.ZodObject): string[] {
  return Object.keys(schema.shape);
}

describe('payment contract', () => {
  it.each([
    ['CreatePaymentRequest', CreatePaymentRequestSchema],
    ['PaymentResult', PaymentResultSchema],
  ])('should keep every bank detail out of %s', (_name, schema) => {
    for (const property of propertyNames(schema)) {
      expect(property).not.toMatch(BANK_WORDS);
    }
  });

  it('should reject an amount that is not whole rupiah', () => {
    const request = {
      idempotencyKey: 'pay:invoice-1',
      invoiceId: 'invoice-1',
      supplierId: 'supplier-1',
      amountRupiah: '1250.50',
    };

    expect(CreatePaymentRequestSchema.safeParse(request).success).toBe(false);
  });

  it('should reject an unknown field rather than drop it', () => {
    const request = {
      idempotencyKey: 'pay:invoice-1',
      invoiceId: 'invoice-1',
      supplierId: 'supplier-1',
      amountRupiah: '1250',
      bankAccountNumber: '1234567890',
    };

    expect(CreatePaymentRequestSchema.safeParse(request).success).toBe(false);
  });

  it('should accept a successful result without a failure reason', () => {
    const result = PaymentResultSchema.parse({
      idempotencyKey: 'pay:invoice-1',
      invoiceId: 'invoice-1',
      supplierId: 'supplier-1',
      amountRupiah: '1250',
      status: 'SUCCESS',
      failureReason: null,
      reference: 'MOCKPAY-0001',
      processedAt: '2026-12-19T03:00:00.000Z',
    });

    expect(result.status).toBe('SUCCESS');
  });
});
