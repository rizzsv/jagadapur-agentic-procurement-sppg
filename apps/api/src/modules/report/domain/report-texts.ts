/**
 * What people outside wrote into a period's report, wrapped for the model (T-55).
 *
 * Beside the report and not in it: G5 signs every word as it was written, and
 * the same rows keep giving the same `reportHash`.
 *
 * Each writer is a source of its own, so a flag on one never hides another.
 *
 * Pure module.
 */

import {
  isInvoiceNumber,
  wrapUntrusted,
  type OutsideText,
  type PeriodReport,
  type PeriodReportException,
  type UntrustedKind,
} from '@dapurjaga/shared';

import { wrapBillTexts } from '../../invoice/domain/bill-texts.js';

export function wrapReportTexts({
  exceptions,
  openItems,
}: Pick<PeriodReport, 'exceptions' | 'openItems'>): OutsideText[] {
  const texts = [
    ...exceptions.flatMap(textsOf),
    // A plain number says nothing; a sentence in its place is text.
    ...openItems.flatMap(({ reference }) => wrapBillTexts(reference, [])),
  ];
  return [...new Map(texts.map((text) => [JSON.stringify(text), text])).values()];
}

function textsOf(exception: PeriodReportException): OutsideText[] {
  switch (exception.kind) {
    case 'OVERSPEND':
      return [];
    case 'G2_WAIVER': {
      const source = `G2/${exception.approvalId}`;
      return [
        ...exception.findings.flatMap(({ requestedReason }) =>
          wrap(`${source}/permintaan`, 'alasan_penolak', requestedReason),
        ),
        ...exception.decisions.flatMap(({ reason }) => wrap(source, 'alasan_penolak', reason)),
      ];
    }
    case 'G3_CLAIM':
      return wrap(
        `${exception.supplierCode}/${exception.poNumber}`,
        'jawaban_portal',
        exception.failureReason,
      );
    case 'INVOICE_DISPUTED':
      return wrapBillTexts(exception.number, []);
    case 'PAYMENT_FAILED': {
      const { invoiceNumber, poNumber, failureReason } = exception;
      const source = isInvoiceNumber(invoiceNumber) ? invoiceNumber : `bayar/${poNumber}`;
      return [
        ...wrapBillTexts(invoiceNumber, []),
        ...wrap(source, 'jawaban_portal', failureReason),
      ];
    }
    case 'RECEIPT_SHORT': {
      const { goodsReceiptId, notes, lines } = exception;
      return [
        ...wrap(goodsReceiptId, 'catatan_penerimaan', notes),
        ...lines.flatMap(({ ingredientCode, note }) =>
          wrap(`${goodsReceiptId}/${ingredientCode}`, 'catatan_penerimaan', note),
        ),
      ];
    }
  }
}

function wrap(source: string, kind: UntrustedKind, words: string | null): OutsideText[] {
  const text = wrapUntrusted(kind, words);
  return text === null ? [] : [{ source, text }];
}
