/**
 * `create_po_drafts` — write purchase-order drafts from a list the model built
 * itself (T-39, AI_AGENT.md §3).
 *
 * Class `internal`: it writes rows inside this system and reaches nothing
 * outside it, so it opens no gate. G1 is what lets one of those drafts leave
 * the building (`send_purchase_orders`), and the approval is what a human signs.
 *
 * Why a tool separate from `allocate_suppliers`: the solver picks suppliers
 * from offers it has already collected. This one takes a list the model
 * decided on, which is what a plan looks like when it starts from a menu and a
 * note ("kurangi ayam, tambah tahu") rather than from a fresh allocation. Both
 * end at the same writer (`AllocationRepository.replaceDraftPurchaseOrders`),
 * so a draft is a draft whoever drew it.
 *
 * The line schema is the project's own `PurchaseOrderLinesSchema`, not a second
 * description of a line: a draft whose lines the rest of the system cannot read
 * would be a draft that fails at G1, which is the worst place to find out.
 *
 * Pure module: Zod only.
 */

import { z } from 'zod';

import { PurchaseOrderLinesSchema } from '../purchase-order.js';

import type { ToolSchemaDefinition } from './tool-declaration.js';

/** Most drafts one call may write. The allocation it replaces caps at the same. */
export const PO_DRAFT_LIMIT = 50;

/**
 * One draft: a supplier and the lines to buy from it.
 *
 * No `number`, no total, no status. The number is the period's next one and the
 * totals are the sum of the lines — both are facts the server owns, and a
 * model that could set them could make a draft say anything.
 */
export const CreatePoDraftSchema = z.strictObject({
  supplierId: z.string().trim().min(1),
  lines: PurchaseOrderLinesSchema,
});
export type CreatePoDraft = z.infer<typeof CreatePoDraftSchema>;

export const CreatePoDraftsArgsSchema = z.strictObject({
  drafts: z
    .array(CreatePoDraftSchema)
    .min(1)
    .max(PO_DRAFT_LIMIT)
    .describe(
      'Draf PO yang ingin ditulis, satu per pemasok. Setiap draf berisi id pemasok dan baris-barisnya; nomor PO dan total dihitung server.',
    ),
});
export type CreatePoDraftsArgs = z.infer<typeof CreatePoDraftsArgsSchema>;

export const createPoDraftsTool: ToolSchemaDefinition<typeof CreatePoDraftsArgsSchema> = {
  name: 'create_po_drafts',
  description:
    'Tulis draf PO dari daftar yang Anda susun sendiri, menggantikan draf periode ini. Pakai ini kalau Anda sudah tahu bahan dan pemasoknya; pakai allocate_suppliers kalau ingin solver memilih dari penawaran. Jangan pakai ini untuk mengirim: draf belum terkirim sampai send_purchase_orders dipanggil dengan G1 yang disetujui.',
  argsSchema: CreatePoDraftsArgsSchema,
};

/** What the tool hands back: what was written, not a confirmation phrase. */
export const CreatePoDraftsResultSchema = z.strictObject({
  draftCount: z.int().nonnegative(),
  lineCount: z.int().nonnegative(),
  totalRupiah: z.string().regex(/^\d+$/),
  poDraftIds: z.array(z.string().min(1)),
});
export type CreatePoDraftsResult = z.infer<typeof CreatePoDraftsResultSchema>;
