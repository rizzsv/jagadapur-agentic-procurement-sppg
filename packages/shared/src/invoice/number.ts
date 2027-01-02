/**
 * What a bill's number looks like, where it is typed in and where a goal names it.
 *
 * One grammar for both (T-50): a goal parser that knew fewer characters would
 * read `INV-7/A` as `INV-7`, which can be another supplier's bill.
 *
 * Pure module.
 */

/** Letters and digits in groups, with one `-`, `/` or `_` between two groups. */
export const INVOICE_NUMBER_PATTERN = /^[A-Z0-9]+(?:[-/_][A-Z0-9]+)*$/;
export const INVOICE_NUMBER_MAX_LENGTH = 64;

/** Whether a bill's number has the shape of one, with no room for a sentence. */
export function isInvoiceNumber(number: string): boolean {
  return number.length <= INVOICE_NUMBER_MAX_LENGTH && INVOICE_NUMBER_PATTERN.test(number);
}

/** Whole numbers only: with more of a number on either side, nothing matches. */
const NUMBER_IN_TEXT =
  /(?<![A-Z0-9][-/_]?)INV(?:[-/_][A-Z0-9]+)+(?![A-Z0-9]|[-/_]+[A-Z0-9]|\.\d)/giu;

/** The `INV…` numbers a sentence names, each once, as they are stored. */
export function findInvoiceNumbers(text: string): string[] {
  return [...new Set([...text.matchAll(NUMBER_IN_TEXT)].map(([number]) => number.toUpperCase()))];
}
