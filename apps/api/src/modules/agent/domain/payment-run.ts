/**
 * What makes a run a payment run, and what it may do (T-43).
 *
 * Read out of the goal, which is stored with the run, so a resume in another
 * process reads the same answer. A run either shops or pays: a goal that names
 * invoices to pay never drafts an order, and a shopping run never asks for G4.
 *
 * Pure module: no clock, no I/O.
 */

import { formatRupiah, type PaymentStatus, type SchedulePaymentResult } from '@dapurjaga/shared';
import { z } from 'zod';

const PAY = /\b(?:bayar|bayarkan|membayar|pembayaran|lunasi|melunasi|pelunasan)\b/iu;
const INVOICE_NUMBER = /\bINV(?:-[A-Z0-9]+)+\b/giu;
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
  const numbers = [...goal.matchAll(INVOICE_NUMBER)].map(([number]) => number.toUpperCase());
  if (numbers.length > 0) {
    return [...new Set(numbers)];
  }
  return INVOICE_WORD.test(goal) && !SHOPPING.test(goal) ? [] : null;
}

export const isPaymentRun = (goal: string): boolean => readPaymentTargets(goal) !== null;

const UNNAMED_INVOICES =
  'Tujuan ini meminta pembayaran tanpa menyebut nomor tagihan. Mulai run baru dengan nomornya, misalnya "Bayar tagihan INV-…".';

/**
 * Why this goal cannot become a run at all, or null when the model may be asked.
 *
 * The one rule for both places that refuse: the API before it writes a run, so
 * the refusal costs nobody a place, and the loop before its first turn.
 */
export function findGoalRefusal(goal: string): string | null {
  return readPaymentTargets(goal)?.length === 0 ? UNNAMED_INVOICES : null;
}

const RequestArgsSchema = z.looseObject({
  gate: z.string(),
  targetIds: z.array(z.string()).default([]),
});

/** Why this run may not ask for this gate, or null when it may. */
export function findGateMisuse(goal: string, args: unknown): string | null {
  const parsed = RequestArgsSchema.safeParse(args);
  if (!parsed.success) {
    // The tool's own validation says what is wrong with it.
    return null;
  }
  const { gate, targetIds } = parsed.data;
  const targets = readPaymentTargets(goal);
  if (targets === null) {
    return gate === 'G4'
      ? 'Run belanja tidak bisa meminta G4. Pembayaran butuh run sendiri.'
      : null;
  }
  if (gate !== 'G4') {
    return 'Run pembayaran hanya bisa meminta G4.';
  }
  return targetIds.length === 0 || targetIds.some((id) => !targets.includes(id.toUpperCase()))
    ? `Isi targetIds dengan nomor tagihan yang disebut di tujuan: ${targets.join(', ')}.`
    : null;
}

export function schedulePaymentInstruction(approvalId: string): string {
  return `Panggil schedule_payment dengan approvalId ${approvalId}, tanpa argumen lain.`;
}

/** Where one approved payment stands, in this system's own words. */
export interface PaymentOutcome {
  invoiceNumber: string;
  status: PaymentStatus;
  failureReason: string | null;
}

/** What the summary says about payments: never more than the rows do. */
export function describePayments(
  queued: Pick<SchedulePaymentResult, 'queuedCount' | 'totalRupiah'>,
  outcomes: readonly PaymentOutcome[],
): string[] {
  return [
    `Pembayaran: ${String(queued.queuedCount)} tagihan diantrekan, total ${formatRupiah(BigInt(queued.totalRupiah))}.`,
    ...outcomes.map((outcome) => `${outcome.invoiceNumber}: ${describeOutcome(outcome)}`),
  ];
}

function describeOutcome({ status, failureReason }: PaymentOutcome): string {
  switch (status) {
    case 'SENT':
      return 'diterima simulator pembayaran.';
    case 'FAILED':
      return `GAGAL. ${failureReason ?? 'Tanpa alasan.'}`;
    case 'CANCELLED':
      return `DITAHAN, tidak dikirim. ${failureReason ?? ''}`.trim();
    case 'SCHEDULED':
      return 'masih di antrean, belum dibayar.';
  }
}
