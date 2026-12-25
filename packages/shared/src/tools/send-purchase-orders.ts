/**
 * `send_purchase_orders` — the first tool that leaves the building (T-39).
 *
 * Class `external` (AI_AGENT.md §3): it reaches a supplier and commits the
 * kitchen to a purchase. Every external tool carries an `approvalId` and the
 * gate in `modules/approval` refuses it without a valid G1 whose payload hash
 * still matches the drafts as they stand.
 *
 * The argument list is deliberately three fields. The model says *which*
 * approval and, optionally, *which* drafts; it never says what the orders
 * contain. The content comes from the rows G1 hashed, so the thing sent and the
 * thing approved cannot be two different things (BACKEND.md §5.3).
 *
 * No supplier, no amount, no confirmation number: all of them are facts the
 * server or the supplier's own answer owns.
 *
 * Pure module: Zod only.
 */

import { z } from 'zod';

import type { ToolSchemaDefinition } from './tool-declaration.js';

/** Most purchase orders one approval may cover (APPROVAL_TARGET_LIMIT). */
export const SEND_PO_LIMIT = 50;

export const SendPurchaseOrdersArgsSchema = z.strictObject({
  approvalId: z
    .string()
    .trim()
    .min(1)
    .describe(
      'Id persetujuan G1 yang dikembalikan request_approval dan sudah disetujui manusia. Tanpa ini gerbang menolak.',
    ),
  targetIds: z
    .array(z.string().trim().min(1))
    .max(SEND_PO_LIMIT)
    .optional()
    .describe(
      'Id draf PO yang dikirim. Kosongkan untuk semua draf yang dicakup persetujuan — biasanya yang Anda mau.',
    ),
});
export type SendPurchaseOrdersArgs = z.infer<typeof SendPurchaseOrdersArgsSchema>;

export const sendPurchaseOrdersTool: ToolSchemaDefinition<typeof SendPurchaseOrdersArgsSchema> = {
  name: 'send_purchase_orders',
  description:
    'Kirim draf PO ke pemasok. Butuh approvalId G1 yang sudah disetujui; tanpa itu gerbang menolak dan tidak ada yang terkirim. Jangan panggil dengan approvalId hasil tebakan atau milik run lain, dan jangan mengulang setelah persetujuan terpakai: satu persetujuan mengizinkan satu pengiriman.',
  argsSchema: SendPurchaseOrdersArgsSchema,
};

/**
 * One supplier's answer to one purchase order.
 *
 * Kept beside the result rather than folded into a count, because a supplier
 * that accepted only part of an order is a fact the run summary and the card
 * have to be able to say.
 */
export const SentOrderAckSchema = z.strictObject({
  poId: z.string().min(1),
  number: z.string().min(1),
  supplierCode: z.string().min(1),
  confirmationNumber: z.string().min(1),
  acceptedLineCount: z.int().nonnegative(),
  supplierNote: z.string().nullable(),
});
export type SentOrderAck = z.infer<typeof SentOrderAckSchema>;

export const SendPurchaseOrdersResultSchema = z.strictObject({
  orderCount: z.int().nonnegative(),
  sentCount: z.int().nonnegative(),
  totalRupiah: z.string().regex(/^\d+$/),
  acknowledgements: z.array(SentOrderAckSchema),
});
export type SendPurchaseOrdersResult = z.infer<typeof SendPurchaseOrdersResultSchema>;
