/**
 * The JSON inside `PurchaseOrder.lines` and `GoodsReceipt.lines` (DATA.md §2).
 *
 * Both columns are validated JSON rather than tables, to hold the model count
 * at eighteen; these schemas are what makes that safe. They live in shared
 * because two sides need the same contract: `create_po_drafts` (T-31, T-32)
 * writes the lines, and the rule engine's loader (T-29) reads them.
 *
 * ### `channel`, and why there is no migration
 *
 * R9 needs to know which channel a line is bought through, and one order can
 * mix a portal commodity with an open-market one — so the channel belongs to
 * the line, not to the order. The lines are already a JSON column, so adding it
 * is a schema change to this file and not to Postgres. If it ever needs
 * indexing it can be promoted to a column later; nothing here forecloses that.
 *
 * Money is a whole-rupiah digit string and quantities carry at most three
 * decimals, as everywhere else (BACKEND.md §2.4).
 */

import { z } from 'zod';

import { UnitSchema } from './enums.js';

const RupiahStringSchema = z
  .string()
  .regex(/^\d+$/, 'Nominal rupiah harus string angka bulat tanpa desimal');

const QuantityStringSchema = z
  .string()
  .regex(/^\d+(\.\d{1,3})?$/, 'Jumlah harus angka positif dengan maksimal 3 desimal');

/**
 * How a line is bought (R9).
 *
 *  - `PORTAL_WAJIB` — the mandated supplier portal, the only channel allowed
 *    for the seven commodities on R9's list.
 *  - `LOKAPASAR` — the open marketplace.
 *  - `LANGSUNG` — ordered directly from the supplier.
 */
export const PurchaseChannelSchema = z.enum(['PORTAL_WAJIB', 'LOKAPASAR', 'LANGSUNG']);
export type PurchaseChannel = z.infer<typeof PurchaseChannelSchema>;

export const PurchaseOrderLineSchema = z.strictObject({
  /**
   * Stable within one order, so a rule finding and a G2 exception can name the
   * same line. Without it a waiver would have to be matched on the commodity,
   * and two lines for one commodity would share a waiver nobody granted.
   */
  lineId: z.string().min(1),
  ingredientId: z.string().min(1),
  quantity: QuantityStringSchema,
  unit: UnitSchema,
  unitPriceRupiah: RupiahStringSchema,
  lineTotalRupiah: RupiahStringSchema,
  channel: PurchaseChannelSchema,
  /**
   * What the supplier's listing called it, which need not be the commodity's
   * own name. R4 matches on it: a prohibited item arrives labelled "minyak
   * goreng Minyakita", not as the code the catalogue knows it by. Null when the
   * line was not sourced from a listing.
   */
  listingName: z.string().nullable().default(null),
  /** The service day this line buys for, when the draft is dated per day. */
  serviceDate: z.iso.date().nullable().default(null),
});
export type PurchaseOrderLine = z.infer<typeof PurchaseOrderLineSchema>;

export const PurchaseOrderLinesSchema = z.array(PurchaseOrderLineSchema);

/**
 * One line of a supplier's bill (`Invoice.lines`). Loose about extra fields:
 * the seeded bills carry whole order lines.
 */
export const InvoiceLineSchema = z.object({
  ...PurchaseOrderLineSchema.pick({
    ingredientId: true,
    quantity: true,
    unit: true,
    unitPriceRupiah: true,
    lineTotalRupiah: true,
  }).shape,
  /** What the supplier calls the goods on its bill. Free text, never matched on. */
  listingName: z.string().nullable().optional(),
});
export type InvoiceLine = z.infer<typeof InvoiceLineSchema>;

export const InvoiceLinesSchema = z.array(InvoiceLineSchema);

/**
 * One line of what actually arrived. The shortfall between ordered and received
 * is what opens G3, and what R7 values the invoice against.
 */
export const GoodsReceiptLineSchema = z.strictObject({
  ingredientId: z.string().min(1),
  orderedQuantity: QuantityStringSchema,
  receivedQuantity: QuantityStringSchema,
  unit: UnitSchema,
  note: z.string().nullable().default(null),
});
export type GoodsReceiptLine = z.infer<typeof GoodsReceiptLineSchema>;

export const GoodsReceiptLinesSchema = z.array(GoodsReceiptLineSchema);
