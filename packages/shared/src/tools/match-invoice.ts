/**
 * `match_invoice`: bills against their orders and what arrived (T-50).
 *
 * Class `internal`: it writes the verdict on the invoice and reaches nobody
 * outside, so no gate. Paying a matched bill is G4's decision.
 *
 * Pure module: Zod only.
 */

import { z } from 'zod';

import { InvoiceMatchVerdictSchema } from '../invoice/match-result.js';

import { OutsideTextSchema } from '../untrusted/outside-text.js';

import type { ToolSchemaDefinition } from './tool-declaration.js';

/** Most invoices one call matches. */
export const MATCH_INVOICE_LIMIT = 50;

export const MatchInvoiceArgsSchema = z.strictObject({
  invoiceIds: z
    .array(z.string().trim().min(1))
    .max(MATCH_INVOICE_LIMIT)
    .optional()
    .describe(
      'Nomor atau id tagihan yang dicocokkan. Kosongkan untuk semua tagihan yang belum cocok.',
    ),
});
export type MatchInvoiceArgs = z.infer<typeof MatchInvoiceArgsSchema>;

export const matchInvoiceTool: ToolSchemaDefinition<typeof MatchInvoiceArgsSchema> = {
  name: 'match_invoice',
  description:
    'Cocokkan tagihan pemasok dengan PO dan barang yang diterima. Hasilnya MATCHED (boleh diajukan ke G4), DISPUTED (masuk antrean pengecualian), atau WAITING (klaim G3 belum diterima portal). Tidak membayar apa pun. Jangan menghitung selisih sendiri dan jangan mengulang untuk hasil yang sama.',
  argsSchema: MatchInvoiceArgsSchema,
};

const RupiahSchema = z.string().regex(/^\d+$/);

export const MatchedInvoiceSchema = z.strictObject({
  invoiceId: z.string().min(1),
  /** The supplier's own text. Wrapped for the model unless it is a plain number. */
  number: z.string().min(1),
  poNumber: z.string().min(1),
  verdict: InvoiceMatchVerdictSchema,
  amountRupiah: RupiahSchema,
  creditRupiah: RupiahSchema,
  payableRupiah: RupiahSchema,
  reason: z.string(),
  /** What the supplier called the goods on its bill. */
  outsideTexts: z.array(OutsideTextSchema).optional(),
});
export type MatchedInvoice = z.infer<typeof MatchedInvoiceSchema>;

export const MatchInvoiceResultSchema = z.strictObject({
  matched: z.int().nonnegative(),
  disputed: z.int().nonnegative(),
  waiting: z.int().nonnegative(),
  /** Lines that agreed without anyone looking, of all the lines matched. */
  lineCount: z.int().nonnegative(),
  okLineCount: z.int().nonnegative(),
  autoMatchedBasisPoints: z.int().min(0).max(10_000),
  /** Invoices beyond the limit of one call, still to be matched. */
  remainingCount: z.int().nonnegative(),
  invoices: z.array(MatchedInvoiceSchema),
});
export type MatchInvoiceResult = z.infer<typeof MatchInvoiceResultSchema>;
