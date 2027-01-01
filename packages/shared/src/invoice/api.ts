/**
 * `/invoices`: bills typed in by hand, and the exception queue (T-50).
 *
 * Pure module: Zod only.
 */

import { z } from 'zod';

import { InvoiceStatusSchema, UnitSchema } from '../enums.js';
import { InvoiceLineSchema } from '../purchase-order.js';

import { InvoiceMatchResultSchema } from './match-result.js';
import { INVOICE_NUMBER_MAX_LENGTH, INVOICE_NUMBER_PATTERN } from './number.js';

/** Most lines one bill may have. */
export const INVOICE_LINE_LIMIT = 100;
/** Most invoices `GET /invoices` returns, newest first. */
export const INVOICE_LIST_LIMIT = 100;

/**
 * A supplier writes this number, so it is held to what a bill number looks like:
 * no room for a sentence with markup in it.
 */
const InvoiceNumberSchema = z
  .string()
  .trim()
  // One spelling, so "inv-1" and "INV-1" are the same bill.
  .toUpperCase()
  .max(INVOICE_NUMBER_MAX_LENGTH, 'Nomor tagihan paling panjang 64 karakter')
  .regex(
    INVOICE_NUMBER_PATTERN,
    'Nomor tagihan hanya huruf dan angka, dipisah satu tanda hubung, garis miring, atau garis bawah',
  );

/** Twelve digits of rupiah is already a thousand times a period's budget. */
const RupiahInputSchema = z
  .string()
  .regex(/^[1-9]\d{0,11}$/, 'Nominal rupiah harus string angka bulat di atas nol');

const QuantityInputSchema = z
  .string()
  .regex(/^\d{1,9}(\.\d{1,3})?$/, 'Jumlah harus angka dengan maksimal 3 desimal')
  .refine((value) => /[1-9]/.test(value), 'Jumlah harus di atas nol');

export const RecordInvoiceRequestSchema = z.strictObject({
  poNumber: z.string().trim().min(1).max(64),
  number: InvoiceNumberSchema,
  issuedAt: z.iso.datetime({ offset: true }),
  lines: z
    .array(
      z.strictObject({
        ingredientCode: z.string().trim().min(1).max(64),
        quantity: QuantityInputSchema,
        unit: UnitSchema,
        unitPriceRupiah: RupiahInputSchema,
      }),
    )
    .min(1)
    .max(INVOICE_LINE_LIMIT),
  /** The total on the paper. Refused when the lines do not add up to it. */
  amountRupiah: RupiahInputSchema,
});
export type RecordInvoiceRequest = z.infer<typeof RecordInvoiceRequestSchema>;

export const InvoiceQuerySchema = z.strictObject({ status: InvoiceStatusSchema.optional() });
export type InvoiceQuery = z.infer<typeof InvoiceQuerySchema>;

/** One row of the queue. `matchResult` is null until it has been matched. */
export const InvoiceSummarySchema = z.strictObject({
  id: z.string().min(1),
  number: z.string().min(1),
  status: InvoiceStatusSchema,
  poNumber: z.string().min(1),
  supplierCode: z.string().min(1),
  supplierName: z.string().min(1),
  amountRupiah: z.string().regex(/^\d+$/),
  issuedAt: z.iso.datetime(),
  receivedAt: z.iso.datetime(),
  matchedAt: z.iso.datetime().nullable(),
  matchResult: InvoiceMatchResultSchema.nullable(),
});
export type InvoiceSummary = z.infer<typeof InvoiceSummarySchema>;

export const InvoiceListSchema = z.strictObject({ invoices: z.array(InvoiceSummarySchema) });
export type InvoiceList = z.infer<typeof InvoiceListSchema>;

export const InvoiceDetailSchema = InvoiceSummarySchema.extend({
  lines: z.array(
    z.strictObject({
      ...InvoiceLineSchema.omit({ ingredientId: true }).shape,
      ingredientCode: z.string().min(1),
      ingredientName: z.string().min(1),
    }),
  ),
});
export type InvoiceDetail = z.infer<typeof InvoiceDetailSchema>;

export const InvoiceErrorCodeSchema = z.enum([
  'INVOICE_NOT_FOUND',
  'PURCHASE_ORDER_NOT_FOUND',
  'INVOICE_DUPLICATE',
  'INVOICE_TOTAL_MISMATCH',
  'INVOICE_PO_NOT_RECEIVED',
  'INVOICE_INGREDIENT_UNKNOWN',
  'PERIOD_LOCKED',
]);
export type InvoiceErrorCode = z.infer<typeof InvoiceErrorCodeSchema>;

export const INVOICE_ERROR_STATUS: Readonly<Record<InvoiceErrorCode, number>> = {
  INVOICE_NOT_FOUND: 404,
  PURCHASE_ORDER_NOT_FOUND: 404,
  INVOICE_DUPLICATE: 409,
  INVOICE_TOTAL_MISMATCH: 422,
  INVOICE_PO_NOT_RECEIVED: 422,
  INVOICE_INGREDIENT_UNKNOWN: 422,
  PERIOD_LOCKED: 409,
};
