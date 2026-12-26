/**
 * One approved payment on its way to the payment rail (T-43, ADR-004).
 *
 * No bank account in it: the account is compared on the `Payment` row right
 * before the call, and the rail is never told it.
 *
 * Pure module: no clock, no I/O.
 */

import { CreatePaymentRequestSchema } from '@dapurjaga/shared';
import { z } from 'zod';

/** `OutboxMessage.type` of a payment. */
export const PAYMENT_MESSAGE = 'PAYMENT';

export const PaymentMessageSchema = z.strictObject({
  paymentId: z.string().min(1),
  invoiceNumber: z.string().min(1),
  request: CreatePaymentRequestSchema.omit({ idempotencyKey: true }),
});
export type PaymentMessage = z.infer<typeof PaymentMessageSchema>;

/** Names the invoice too: one G4 may cover several. */
export function paymentKey(approvalId: string, invoiceId: string): string {
  return `${approvalId}:schedule_payment:${invoiceId}`;
}
