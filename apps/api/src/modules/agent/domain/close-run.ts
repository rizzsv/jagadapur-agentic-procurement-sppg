/**
 * What makes a run a closing run (T-51): one period's report, signed at G5, and
 * the lock that follows.
 *
 * Read out of the goal, like a payment or a claim run, so a resume in another
 * process reads the same answer. Which period a goal without a number is about
 * is for the server to say, once, when the run starts: it is `AgentRun.periodId`.
 *
 * Pure module: no clock, no I/O.
 */

import { formatRupiah } from '@dapurjaga/shared';

const LOCK = /\b(?:tutup|menutup|penutupan|kunci|mengunci|penguncian)\b/iu;
const WHAT = /\b(?:periode|laporan(?:nya)?)\b/iu;
const REPORT = /\blaporan(?:nya)?\b.*\bperiode\b/isu;
/** "Laporan belanja" is a report; "belanja" on its own is shopping. */
const SHOPPING = /(?<!\blaporan\s)\b(?:belanja|beli|membeli)\b/iu;

const MONTH =
  'januari|februari|maret|april|mei|juni|juli|agustus|september|oktober|november|desember';
/** "periode 3", and not the first day of "periode 14-25 Desember". */
const SEQUENCE = new RegExp(
  `\\bperiode\\s+(?:ke[-\\s]?)?(\\d{1,3})(?![\\d-]|\\s*(?:–|sampai|hingga|s/d|${MONTH}))`,
  'giu',
);
const HAS_MONTH = new RegExp(`\\b(?:${MONTH})\\b`, 'iu');

const SEVERAL_PERIODS =
  'Satu run penutupan hanya untuk satu periode. Mulai run terpisah untuk tiap periode.';
const UNREADABLE_PERIOD =
  'Tujuan ini menyebut tanggal tanpa nomor periode. Tulis nomor periodenya, misalnya "Tutup periode 3".';

/**
 * The period a goal asks to close, with a null sequence when it names none, or
 * null when it is not about closing one.
 */
export function readClosingGoal(goal: string): { sequence: number | null } | null {
  const isClosing =
    (LOCK.test(goal) && WHAT.test(goal)) || (REPORT.test(goal) && !SHOPPING.test(goal));
  return isClosing ? { sequence: readSequences(goal)[0] ?? null } : null;
}

export const isClosingRun = (goal: string): boolean => readClosingGoal(goal) !== null;

/** Why this goal does not say which one period to close, or null when it does. */
export function findPeriodRefusal(goal: string): string | null {
  const sequences = readSequences(goal);
  if (sequences.length > 1) {
    return SEVERAL_PERIODS;
  }
  return sequences.length === 0 && HAS_MONTH.test(goal) ? UNREADABLE_PERIOD : null;
}

function readSequences(goal: string): number[] {
  return [...new Set([...goal.matchAll(SEQUENCE)].map(([, sequence]) => Number(sequence)))];
}

export function lockPeriodInstruction(approvalId: string): string {
  return `Panggil lock_period dengan approvalId ${approvalId}, tanpa argumen lain.`;
}

/** What was signed, and whether the period's row says it is locked. */
export interface LockFacts {
  periodSequence: number;
  realisasiRupiah: string;
  carryOutRupiah: string;
  exceptionCount: number;
  isLocked: boolean;
}

/** What the summary says about the lock: never more than the row does. */
export function describeLock(lock: LockFacts): string {
  const period = `Periode ${String(lock.periodSequence)}`;
  return lock.isLocked
    ? `${period} terkunci: realisasi ${formatRupiah(lock.realisasiRupiah)}, sisa dana ${formatRupiah(lock.carryOutRupiah)}, ${String(lock.exceptionCount)} pengecualian.`
    : `${period} belum terkunci.`;
}
