/**
 * What makes a run a payment run (T-43). What it may do is in `run-kind.ts`.
 *
 * Read out of the goal, which is stored with the run, so a resume in another
 * process reads the same answer.
 *
 * Pure module: no clock, no I/O.
 */

import {
  cleanUntrusted,
  findInvoiceNumbers,
  formatRupiah,
  INVOICE_NUMBER_MAX_LENGTH,
  type PaymentStatus,
  type SchedulePaymentResult,
} from '@dapurjaga/shared';

const PAY = /\b(?:bayar|bayarkan|membayar|pembayaran|lunasi|melunasi|pelunasan)\b/iu;
const INVOICE_WORD = /\b(?:tagihan|invoice|faktur)\b/iu;
const SHOPPING = /\bbelanja\b/iu;

/**
 * The invoice numbers a goal asks to pay, an empty list when it asks to pay
 * without naming one, or null when it is not about paying.
 */
export function readPaymentTargets(goal: string): string[] | null {
  if (!PAY.test(goal)) {
    return null;
  }
  const numbers = findInvoiceNumbers(goal);
  if (numbers.length > 0) {
    return numbers;
  }
  return INVOICE_WORD.test(goal) && !SHOPPING.test(goal) ? [] : null;
}

export const isPaymentRun = (goal: string): boolean => readPaymentTargets(goal) !== null;

export function schedulePaymentInstruction(approvalId: string): string {
  return `Panggil schedule_payment dengan approvalId ${approvalId}, tanpa argumen lain.`;
}

/** Where one approved payment stands, in this system's own words. */
export interface PaymentOutcome {
  invoiceNumber: string;
  status: PaymentStatus;
  failureReason: string | null;
}

/** Most characters of the rail's own words that go into a summary. */
const FAILURE_REASON_LIMIT = 200;

/** What the summary says about payments: never more than the rows do. */
export function describePayments(
  queued: Pick<SchedulePaymentResult, 'queuedCount' | 'totalRupiah'>,
  outcomes: readonly PaymentOutcome[],
): string[] {
  return [
    `Pembayaran: ${String(queued.queuedCount)} tagihan diantrekan, total ${formatRupiah(BigInt(queued.totalRupiah))}.`,
    ...outcomes.map(
      (outcome) =>
        `${cleanUntrusted(outcome.invoiceNumber, INVOICE_NUMBER_MAX_LENGTH)}: ${describeOutcome(outcome)}`,
    ),
  ];
}

function describeOutcome({ status, failureReason }: PaymentOutcome): string {
  const reason = cleanUntrusted(failureReason ?? '', FAILURE_REASON_LIMIT);
  switch (status) {
    case 'SENT':
      return 'diterima simulator pembayaran.';
    case 'FAILED':
      return `GAGAL. ${reason === '' ? 'Tanpa alasan.' : reason}`;
    case 'CANCELLED':
      return `DITAHAN, tidak dikirim. ${reason}`.trim();
    case 'SCHEDULED':
      return 'masih di antrean, belum dibayar.';
  }
}
