/**
 * What makes a run a matching run (T-50): bills held against their orders and
 * what arrived. It opens no gate and calls nobody outside.
 *
 * Read out of the goal, like a payment or a claim run. Those two win: a goal
 * that also pays or claims is one of them. So does closing a period.
 *
 * Pure module: no clock, no I/O.
 */

import {
  cleanUntrusted,
  findInvoiceNumbers,
  formatRupiah,
  INVOICE_NUMBER_MAX_LENGTH,
  type InvoiceMatchResult,
  type InvoiceStatus,
  type MatchInvoiceResult,
} from '@dapurjaga/shared';

import { isClosingRun } from './close-run.js';
import { readClaimTargets } from './claim-run.js';
import { readPaymentTargets } from './payment-run.js';

const CHECK =
  /\b(?:cocokkan|cocokan|mencocokkan|pencocokan|periksa|memeriksa|pemeriksaan|cek|mengecek)\b/iu;
const INVOICE_WORD = /\b(?:tagihan|invoice|faktur)\b/iu;
const SHOPPING = /\b(?:belanja|beli|membeli)\b/iu;

/**
 * The invoice numbers a goal asks to match, an empty list for every bill not
 * matched yet, or null when it is not about matching.
 */
export function readMatchTargets(goal: string): string[] | null {
  if (
    !CHECK.test(goal) ||
    isClosingRun(goal) ||
    readPaymentTargets(goal) !== null ||
    readClaimTargets(goal) !== null
  ) {
    return null;
  }
  const numbers = findInvoiceNumbers(goal);
  if (numbers.length > 0) {
    return numbers;
  }
  return INVOICE_WORD.test(goal) && !SHOPPING.test(goal) ? [] : null;
}

export const isMatchRun = (goal: string): boolean => readMatchTargets(goal) !== null;

/** The call that does what the goal asks. */
export const matchArgs = (targets: readonly string[]): { invoiceIds?: string[] } =>
  targets.length === 0 ? {} : { invoiceIds: [...targets] };

/** Where one bill stands, read back from its row. */
export interface MatchOutcome {
  invoiceNumber: string;
  status: InvoiceStatus;
  /** Null for a bill matched before results were kept. */
  match: Pick<
    InvoiceMatchResult,
    'verdict' | 'lines' | 'creditRupiah' | 'payableRupiah' | 'reasons'
  > | null;
}

/** What this run matched: which bills, and how many it had no room for. */
export interface MatchFacts {
  invoiceIds: readonly string[];
  remainingCount: number;
  outcomes: readonly MatchOutcome[];
}

/** Adds one call's result to what the run matched before. */
export function addMatches(known: MatchFacts | null, result: MatchInvoiceResult): MatchFacts {
  return {
    invoiceIds: [
      ...new Set([
        ...(known?.invoiceIds ?? []),
        ...result.invoices.map(({ invoiceId }) => invoiceId),
      ]),
    ],
    remainingCount: result.remainingCount,
    outcomes: [],
  };
}

/** Most bills named one by one; the queue shows the rest. */
const NAMED_LIMIT = 10;

/** What the summary says about matching: never more than the rows do. */
export function describeMatches({ outcomes: rows, remainingCount }: MatchFacts): string[] {
  // The supplier wrote the number; a person reads this.
  const outcomes = rows.map((row) => ({
    ...row,
    invoiceNumber: cleanUntrusted(row.invoiceNumber, INVOICE_NUMBER_MAX_LENGTH),
  }));
  const waiting = outcomes.filter(({ match }) => match?.verdict === 'WAITING');
  const disputed = outcomes.filter(
    (outcome) => outcome.status === 'DISPUTED' && !waiting.includes(outcome),
  );
  const matched = outcomes.filter(({ status }) => status === 'MATCHED' || status === 'PAID');
  const lines = outcomes.flatMap(({ match }) => match?.lines ?? []);
  const okLines = lines.filter(({ status }) => status === 'OK').length;

  const named = [
    ...disputed.map(
      ({ invoiceNumber, match }) =>
        `${invoiceNumber}: masuk antrean pengecualian. ${match?.reasons.join(' ') ?? ''}`,
    ),
    ...waiting.map(
      ({ invoiceNumber, match }) =>
        `${invoiceNumber}: menunggu klaim. ${match?.reasons.join(' ') ?? ''}`,
    ),
    ...matched.flatMap(({ invoiceNumber, match }) =>
      match === null || match.creditRupiah === '0'
        ? []
        : [
            `${invoiceNumber}: cocok, sisa tagihan ${formatRupiah(match.payableRupiah)} sesudah potongan ${formatRupiah(match.creditRupiah)}.`,
          ],
    ),
  ];
  return [
    `Pencocokan tagihan: ${String(matched.length)} cocok, ${String(disputed.length)} masuk antrean pengecualian, ${String(waiting.length)} menunggu klaim.`,
    ...(lines.length === 0
      ? []
      : [
          `${String(okLines)} dari ${String(lines.length)} baris cocok otomatis (${formatShare(okLines, lines.length)}).`,
        ]),
    ...named.slice(0, NAMED_LIMIT).map((line) => line.trim()),
    ...(named.length > NAMED_LIMIT
      ? [`${String(named.length - NAMED_LIMIT)} tagihan lain ada di antrean pengecualian.`]
      : []),
    ...(remainingCount > 0
      ? [`${String(remainingCount)} tagihan belum dicocokkan; mulai run pencocokan lagi.`]
      : []),
  ];
}

/** Rounded down to two decimals, so a share under a target never reads as it. */
function formatShare(part: number, whole: number): string {
  return `${(Math.floor((part * 10_000) / whole) / 100).toFixed(2).replace('.', ',')}%`;
}
