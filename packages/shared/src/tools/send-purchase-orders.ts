/**
 * `send_purchase_orders` — the first tool that leaves the building (T-39).
 *
 * Class `external` (AI_AGENT.md §3): it reaches a supplier and commits the
 * kitchen to a purchase. Every external tool carries an `approvalId` and the
 * gate in `modules/approval` refuses it without a valid G1 whose payload hash
 * still matches the drafts as they stand.
 *
 * The argument list is deliberately two fields. The model says *which*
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
      'Biasanya dikosongkan: PO yang dikirim selalu semua yang disetujui di G1. Kalau diisi, harus persis sama dengan daftar itu.',
    ),
});
export type SendPurchaseOrdersArgs = z.infer<typeof SendPurchaseOrdersArgsSchema>;

export const sendPurchaseOrdersTool: ToolSchemaDefinition<typeof SendPurchaseOrdersArgsSchema> = {
  name: 'send_purchase_orders',
  description:
    'Masukkan PO yang disetujui di G1 ke antrean kirim ke pemasok. Butuh approvalId G1 yang sudah disetujui; tanpa itu gerbang menolak dan tidak ada yang terkirim. Hasilnya berarti PO diantrekan, belum diterima pemasok. Jangan panggil dengan approvalId hasil tebakan atau milik run lain, dan jangan mengulang setelah persetujuan terpakai: satu persetujuan mengizinkan satu pengiriman.',
  argsSchema: SendPurchaseOrdersArgsSchema,
};

/** One approved purchase order, now waiting in the outbox for its supplier. */
export const QueuedPurchaseOrderSchema = z.strictObject({
  poId: z.string().min(1),
  number: z.string().min(1),
  supplierCode: z.string().min(1),
  totalRupiah: z.string().regex(/^\d+$/),
});
export type QueuedPurchaseOrder = z.infer<typeof QueuedPurchaseOrderSchema>;

/**
 * What is true when the tool answers: these orders are queued.
 *
 * No supplier has been asked yet, so there is no count of sent orders and no
 * acknowledgement here. Those arrive later, on the `PurchaseOrder` row and in
 * the audit trail, and a result that hinted at them would have the agent tell
 * a person that food is on its way when it may not be.
 */
export const SendPurchaseOrdersResultSchema = z.strictObject({
  queuedCount: z.int().positive(),
  totalRupiah: z.string().regex(/^\d+$/),
  orders: z.array(QueuedPurchaseOrderSchema).min(1),
});
export type SendPurchaseOrdersResult = z.infer<typeof SendPurchaseOrdersResultSchema>;
