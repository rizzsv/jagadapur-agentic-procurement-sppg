/**
 * What makes a run a claim run (T-49): a return or a credit note for one order
 * that arrived short or damaged.
 *
 * Read out of the goal, like a payment run, so a resume in another process
 * reads the same answer.
 *
 * Pure module: no clock, no I/O.
 */

import { formatRupiah, type SupplierClaimKind, type SupplierClaimStatus } from '@dapurjaga/shared';

const PO_NUMBER = /\bPO(?:-[A-Z0-9]+)+\b/giu;
/** Only ever about a claim. */
const CLAIM =
  /\b(?:retur|diretur|meretur|klaim|diklaim|mengklaim|potong(?:an)?\s+tagihan|tagihan\s+dipotong)\b/iu;
/** Also said while shopping, so on their own they need goods that arrived. */
const DEFECT = /\b(?:kurang|kekurangan|rusak)\b/iu;
const ARRIVED = /\b(?:barang|kiriman|pengiriman|penerimaan|diterima|datang)\b/iu;
const SHOPPING = /\b(?:belanja|beli|membeli)\b/iu;

/**
 * The orders a goal asks to claim, an empty list when it asks for a claim
 * without naming one, or null when it is not about a claim.
 */
export function readClaimTargets(goal: string): string[] | null {
  const numbers = [...goal.matchAll(PO_NUMBER)].map(([number]) => number.toUpperCase());
  if (numbers.length > 0) {
    return CLAIM.test(goal) || DEFECT.test(goal) ? [...new Set(numbers)] : null;
  }
  return CLAIM.test(goal) || (DEFECT.test(goal) && ARRIVED.test(goal) && !SHOPPING.test(goal))
    ? []
    : null;
}

export function proposeReturnInstruction(approvalId: string): string {
  return `Panggil propose_return dengan approvalId ${approvalId}, tanpa argumen lain.`;
}

/** Where one approved claim stands, in this system's own words. */
export interface ClaimOutcome {
  poNumber: string;
  status: SupplierClaimStatus;
  failureReason: string | null;
}

/** What the summary says about a claim: never more than its row does. */
export function describeClaim(
  queued: { kind: SupplierClaimKind; totalClaimRupiah: string },
  outcome: ClaimOutcome | null,
): string {
  const what = queued.kind === 'RETURN' ? 'retur' : 'potong tagihan';
  const order = outcome === null ? '' : ` ${outcome.poNumber}`;
  return `Klaim${order}: ${what} ${formatRupiah(queued.totalClaimRupiah)} ${describeOutcome(outcome)}`;
}

function describeOutcome(outcome: ClaimOutcome | null): string {
  switch (outcome?.status) {
    case 'SENT':
      return 'diterima portal pemasok. Persetujuan pemasok menyusul.';
    case 'FAILED':
      return `GAGAL dikirim. ${outcome.failureReason ?? 'Tanpa alasan.'}`;
    default:
      return 'masih di antrean, belum diterima pemasok.';
  }
}
