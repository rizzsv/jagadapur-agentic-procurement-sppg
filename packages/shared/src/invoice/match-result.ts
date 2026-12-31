/**
 * What matching a bill against its order and its deliveries found (T-50).
 *
 * Stored in `Invoice.matchResult`, and the same shape the exception queue reads.
 * Money and quantities are strings, as everywhere (BACKEND.md §2.4).
 *
 * Pure module: Zod only.
 */

import { z } from 'zod';

import { UnitSchema } from '../enums.js';
import { parseRupiah } from '../money.js';

const RupiahSchema = z.string().regex(/^\d+$/);
const SignedRupiahSchema = z.string().regex(/^-?\d+$/);
const QuantitySchema = z.string().regex(/^\d+(\.\d{1,3})?$/);

export const InvoiceLineStatusSchema = z.enum([
  'OK',
  /** Not on the order, or ordered in another unit. */
  'NOT_ORDERED',
  'PRICE_ABOVE_PO',
  'QTY_ABOVE_RECEIVED',
]);
export type InvoiceLineStatus = z.infer<typeof InvoiceLineStatusSchema>;

/**
 *  - `MATCHED`: may be paid through G4.
 *  - `DISPUTED`: a person has to look at it.
 *  - `WAITING`: the claim that would settle it has not reached the supplier yet,
 *    so the invoice keeps the status it had.
 */
export const InvoiceMatchVerdictSchema = z.enum(['MATCHED', 'DISPUTED', 'WAITING']);
export type InvoiceMatchVerdict = z.infer<typeof InvoiceMatchVerdictSchema>;

/** One commodity of the bill; two bill lines for the same goods are one row. */
export const InvoiceMatchLineSchema = z.strictObject({
  ingredientCode: z.string().min(1),
  unit: UnitSchema,
  orderedQuantity: QuantitySchema,
  receivedQuantity: QuantitySchema,
  invoicedQuantity: QuantitySchema,
  /** Null when the order has no such line. */
  poUnitPriceRupiah: RupiahSchema.nullable(),
  invoiceUnitPriceRupiah: RupiahSchema,
  status: InvoiceLineStatusSchema,
});
export type InvoiceMatchLine = z.infer<typeof InvoiceMatchLineSchema>;

export const InvoiceMatchResultSchema = z.strictObject({
  version: z.literal(1),
  verdict: InvoiceMatchVerdictSchema,
  lines: z.array(InvoiceMatchLineSchema),
  invoiceAmountRupiah: RupiahSchema,
  /** What arrived, at the order's prices: R7's `receivedValueRupiah`. */
  supportedValueRupiah: RupiahSchema,
  /** Billed minus supported, before any credit. Negative when billed for less. */
  differenceRupiah: SignedRupiahSchema,
  toleranceBasisPoints: z.string().regex(/^\d+$/),
  ruleConfigVersion: z.int().positive(),
  /** The credit note that closed the difference, when one did. */
  claimId: z.string().min(1).nullable(),
  creditRupiah: RupiahSchema,
  /** What G4 pays. Zero until the invoice is `MATCHED`. */
  payableRupiah: RupiahSchema,
  /** Why, in Indonesian, in this system's own words and never the supplier's. */
  reasons: z.array(z.string().min(1)),
});
export type InvoiceMatchResult = z.infer<typeof InvoiceMatchResultSchema>;

/**
 * What there is to pay on a matched invoice: its match result's figure, or the
 * whole amount for one matched before there was a result (the seed's).
 *
 * Throws on a result it cannot read. Paying the full bill instead could pay for
 * goods that never came.
 */
export function payableRupiahOf(invoice: { amountRupiah: bigint; matchResult?: unknown }): bigint {
  return invoice.matchResult === null || invoice.matchResult === undefined
    ? invoice.amountRupiah
    : parseRupiah(InvoiceMatchResultSchema.parse(invoice.matchResult).payableRupiah);
}
