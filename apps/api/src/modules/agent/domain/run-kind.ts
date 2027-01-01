/**
 * What a run may do, read out of its goal (T-43, T-49, T-50, T-51).
 *
 * A run shops, pays, claims, matches bills or closes a period, and never two of
 * them: all but matching end in a gate of their own, and nobody should sign one
 * while meaning another.
 *
 * Pure module: no clock, no I/O.
 */

import type { ToolName } from '@dapurjaga/shared';
import { z } from 'zod';

import { readClaimTargets } from './claim-run.js';
import { findPeriodRefusal, isClosingRun } from './close-run.js';
import { readMatchTargets } from './match-run.js';
import { readPaymentTargets } from './payment-run.js';

const UNNAMED_INVOICES =
  'Tujuan ini meminta pembayaran tanpa menyebut nomor tagihan. Mulai run baru dengan nomornya, misalnya "Bayar tagihan INV-…".';
const UNNAMED_ORDER =
  'Tujuan ini meminta retur atau potong tagihan tanpa menyebut nomor PO. Mulai run baru dengan nomornya, misalnya "Tindak lanjuti barang kurang PO-…".';
const SEVERAL_ORDERS =
  'Satu run klaim hanya untuk satu PO. Mulai run terpisah untuk tiap nomor PO.';
const CLAIM_AND_PAYMENT =
  'Tujuan ini meminta klaim ke pemasok dan pembayaran sekaligus. Pisahkan jadi dua run: satu untuk klaim, satu untuk pembayaran.';
const CLOSE_AND_MORE =
  'Tujuan ini meminta penutupan periode bersama klaim atau pembayaran. Pisahkan jadi run sendiri-sendiri; periode baru bisa dikunci sesudah semuanya beres.';

/**
 * Why this goal cannot become a run at all, or null when the model may be asked.
 *
 * The one rule for both places that refuse: the API before it writes a run, so
 * the refusal costs nobody a place, and the loop before its first turn.
 */
export function findGoalRefusal(goal: string): string | null {
  const payable = readPaymentTargets(goal);
  const claimed = readClaimTargets(goal);
  if (isClosingRun(goal)) {
    return payable !== null || claimed !== null ? CLOSE_AND_MORE : findPeriodRefusal(goal);
  }
  if (payable !== null && claimed !== null) {
    return CLAIM_AND_PAYMENT;
  }
  if (payable?.length === 0) {
    return UNNAMED_INVOICES;
  }
  if (claimed?.length === 0) {
    return UNNAMED_ORDER;
  }
  return claimed !== null && claimed.length > 1 ? SEVERAL_ORDERS : null;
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
  if (isClosingRun(goal)) {
    if (gate !== 'G5') {
      return 'Run penutupan hanya bisa meminta G5.';
    }
    return targetIds.length > 0
      ? 'Kosongkan targetIds. Periodenya sudah ditentukan server saat run dimulai.'
      : null;
  }
  const claimed = readClaimTargets(goal);
  if (claimed !== null) {
    if (gate !== 'G3') {
      return 'Run klaim hanya bisa meminta G3.';
    }
    // Whole words of the goal: an order number, or a receipt somebody named.
    const named = new Set(goal.toUpperCase().split(/[^A-Z0-9-]+/u));
    return targetIds.length === 0 || targetIds.some((id) => !named.has(id.toUpperCase()))
      ? `Isi targetIds dengan nomor PO yang disebut di tujuan: ${claimed.join(', ')}.`
      : null;
  }
  const payable = readPaymentTargets(goal);
  if (payable !== null) {
    if (gate !== 'G4') {
      return 'Run pembayaran hanya bisa meminta G4.';
    }
    return targetIds.length === 0 || targetIds.some((id) => !payable.includes(id.toUpperCase()))
      ? `Isi targetIds dengan nomor tagihan yang disebut di tujuan: ${payable.join(', ')}.`
      : null;
  }
  switch (gate) {
    case 'G3':
      return 'Run belanja tidak bisa meminta G3. Retur dan potong tagihan butuh run sendiri.';
    case 'G4':
      return 'Run belanja tidak bisa meminta G4. Pembayaran butuh run sendiri.';
    case 'G5':
      return 'Run belanja tidak bisa meminta G5. Penutupan periode butuh run sendiri.';
    default:
      return null;
  }
}

const MatchArgsSchema = z.looseObject({ invoiceIds: z.array(z.string()).default([]) });

/**
 * Why this run may not match these bills, or null when it may.
 *
 * A goal that names its bills is about those bills, whether it pays or matches.
 */
export function findMatchMisuse(goal: string, args: unknown): string | null {
  const parsed = MatchArgsSchema.safeParse(args);
  const named = readPaymentTargets(goal) ?? readMatchTargets(goal) ?? [];
  if (!parsed.success || named.length === 0) {
    return null;
  }
  const { invoiceIds } = parsed.data;
  return invoiceIds.length === 0 || invoiceIds.some((id) => !named.includes(id.toUpperCase()))
    ? `Isi invoiceIds dengan nomor tagihan yang disebut di tujuan: ${named.join(', ')}.`
    : null;
}

const CLOSING_TOOLS: readonly ToolName[] = [
  'draft_period_report',
  'request_approval',
  'lock_period',
];

/** These runs share a phase, but none is offered what belongs to another. */
export function isToolOfRun(goal: string, tool: ToolName): boolean {
  if (isClosingRun(goal)) {
    return CLOSING_TOOLS.includes(tool);
  }
  if (readMatchTargets(goal) !== null) {
    return tool === 'match_invoice';
  }
  switch (tool) {
    case 'draft_period_report':
    case 'lock_period':
      return false;
    case 'propose_return':
      return readClaimTargets(goal) !== null;
    case 'match_invoice':
    case 'schedule_payment':
      return readClaimTargets(goal) === null;
    default:
      return true;
  }
}
