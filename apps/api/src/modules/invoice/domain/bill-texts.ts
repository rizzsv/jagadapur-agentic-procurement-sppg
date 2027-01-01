import {
  cleanUntrusted,
  INVOICE_NUMBER_MAX_LENGTH,
  InvoiceLinesSchema,
  isInvoiceNumber,
  wrapUntrusted,
  type OutsideText,
} from '@dapurjaga/shared';

/**
 * What a supplier wrote on its bill, wrapped for the model (T-55).
 *
 * The names of the goods, and the bill's number when that is not a plain number:
 * a sentence there is text like any other.
 *
 * Pure module.
 */
export function wrapBillTexts(number: string, lines: unknown): OutsideText[] {
  const parsed = InvoiceLinesSchema.safeParse(lines);
  const names = parsed.success ? parsed.data.map(({ listingName }) => listingName) : [];
  const source = cleanUntrusted(number, INVOICE_NUMBER_MAX_LENGTH);
  return [...new Set([isInvoiceNumber(number) ? null : number, ...names])].flatMap((text) => {
    const wrapped = wrapUntrusted('teks_invoice', text);
    return wrapped === null ? [] : [{ source, text: wrapped }];
  });
}
