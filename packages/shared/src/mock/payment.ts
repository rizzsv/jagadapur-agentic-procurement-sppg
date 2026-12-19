/**
 * The mock payment rail contract (ARCHITECTURE.md §1, PRD.md F4).
 *
 * No bank account anywhere in it, in or out. The account a payment goes to is
 * never the payment rail's business here: whether the supplier's account
 * changed is decided at G4 against `Supplier.bankAccountHash` before anything
 * is sent (BACKEND.md §6, SECURITY.md §1). Putting an account number in this
 * contract would create a second place it could leak from, for no gain — so
 * the schemas below carry an amount and ids, and a test asserts that.
 */

import { z } from 'zod';

import { EntityIdSchema, IdempotencyKeySchema, RupiahStringSchema } from './common.js';

export const CreatePaymentRequestSchema = z.strictObject({
  idempotencyKey: IdempotencyKeySchema,
  invoiceId: EntityIdSchema,
  supplierId: EntityIdSchema,
  amountRupiah: RupiahStringSchema,
});
export type CreatePaymentRequest = z.infer<typeof CreatePaymentRequestSchema>;

export const PaymentOutcomeSchema = z.enum(['SUCCESS', 'FAILED']);
export type PaymentOutcome = z.infer<typeof PaymentOutcomeSchema>;

export const PaymentResultSchema = z.strictObject({
  idempotencyKey: IdempotencyKeySchema,
  invoiceId: EntityIdSchema,
  supplierId: EntityIdSchema,
  amountRupiah: RupiahStringSchema,
  status: PaymentOutcomeSchema,
  /** Null exactly when the status is `SUCCESS`. */
  failureReason: z.string().max(200).nullable(),
  /** The rail's own reference, null when nothing was sent. */
  reference: z.string().trim().min(1).max(64).nullable(),
  processedAt: z.iso.datetime(),
});
export type PaymentResult = z.infer<typeof PaymentResultSchema>;
