/**
 * One approved supplier claim on its way to the supplier's portal (T-49,
 * ADR-004).
 *
 * Pure module: no clock, no I/O.
 */

import { ReceiveSupplierClaimRequestSchema } from '@dapurjaga/shared';
import { z } from 'zod';

/** `OutboxMessage.type` of a supplier claim. */
export const SUPPLIER_CLAIM_MESSAGE = 'SUPPLIER_CLAIM';

export const ClaimMessageSchema = z.strictObject({
  request: ReceiveSupplierClaimRequestSchema.omit({ idempotencyKey: true }),
});
export type ClaimMessage = z.infer<typeof ClaimMessageSchema>;

/** The key the portal recognises a repeated claim by. */
export function claimKey(approvalId: string, goodsReceiptId: string): string {
  return `${approvalId}:propose_return:${goodsReceiptId}`;
}
