/**
 * Whether a payment may go to the account a supplier has now (T-43,
 * BACKEND.md §6).
 *
 * One rule for all four moments it is asked: at the request, at each decision,
 * at the schedule, and right before the payment rail is called. It compares
 * hashes and answers with a word, so no caller has a hash to pass on.
 *
 * Pure module: no clock, no I/O.
 */

export interface SupplierAccount {
  currentHash: string;
  /** When the account on file was last changed, or null when it never was. */
  updatedAt: Date | null;
  /** The snapshot on the last payment this supplier really received. */
  lastPaidHash: string | null;
}

/** `UNVERIFIED`: it changed at some point, and no payment ever proved it. */
export type AccountVerdict = 'MATCHES' | 'CHANGED' | 'UNVERIFIED';

export function judgeAccount(account: SupplierAccount, signedHash?: string): AccountVerdict {
  const { currentHash, updatedAt, lastPaidHash } = account;
  if (currentHash === '') {
    return 'UNVERIFIED';
  }
  if (signedHash !== undefined && signedHash !== currentHash) {
    return 'CHANGED';
  }
  if (lastPaidHash !== null) {
    return lastPaidHash === currentHash ? 'MATCHES' : 'CHANGED';
  }
  return updatedAt === null ? 'MATCHES' : 'UNVERIFIED';
}
