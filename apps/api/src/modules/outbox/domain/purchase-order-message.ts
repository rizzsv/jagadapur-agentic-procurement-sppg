/**
 * One approved purchase order on its way to a supplier (T-39, ADR-004).
 *
 * Pure module: no clock, no I/O.
 */

import { ReceivePurchaseOrderRequestSchema } from '@dapurjaga/shared';
import { z } from 'zod';

/** `OutboxMessage.type` of a purchase order. */
export const PURCHASE_ORDER_MESSAGE = 'PURCHASE_ORDER';

/** Tries before a message is `FAILED` and waits for a person. */
export const MAX_SEND_ATTEMPTS = 5;

/**
 * What the row carries: the supplier's request without its key, which has a
 * column of its own, and the number a person knows the order by.
 */
export const PurchaseOrderMessageSchema = z.strictObject({
  number: z.string().min(1),
  request: ReceivePurchaseOrderRequestSchema.omit({ idempotencyKey: true }),
});
export type PurchaseOrderMessage = z.infer<typeof PurchaseOrderMessageSchema>;

/**
 * The key a supplier recognises a repeated order by.
 *
 * It names the order as well as the approval: one G1 covers many orders, and a
 * key without the order would let only the first of them through.
 */
export function purchaseOrderKey(approvalId: string, poId: string): string {
  return `${approvalId}:send_purchase_orders:${poId}`;
}
