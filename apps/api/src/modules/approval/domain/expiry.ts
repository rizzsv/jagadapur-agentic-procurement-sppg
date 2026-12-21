/**
 * The twelve hours (ADR-003, T-38 decision 7).
 *
 * Two functions and no clock of their own: both take `now` as an argument,
 * which is what makes "exactly at the boundary" a test that finishes in
 * microseconds rather than one nobody runs. The clock is injected at the
 * service edge (`APPROVAL_CLOCK`).
 *
 * The boundary is deliberate and tested: at exactly `expiresAt` an approval is
 * still good, one millisecond later it is not. An approval that died *on* its
 * deadline would make "valid for twelve hours" false by one tick, and the
 * person it refuses would have no way to know which side they were on.
 *
 * Pure module (ARCHITECTURE.md §3).
 */

import { APPROVAL_TTL_MS, type ApprovalStatus } from '@dapurjaga/shared';

export function approvalExpiresAt(createdAt: Date): Date {
  return new Date(createdAt.getTime() + APPROVAL_TTL_MS);
}

export function hasExpired(expiresAt: Date, now: Date): boolean {
  return now.getTime() > expiresAt.getTime();
}

/**
 * Which statuses the twelve hours still apply to.
 *
 * `CONSUMED` is not one of them: the action already happened, and re-labelling
 * a spent approval as expired would rewrite history to say the purchase orders
 * were never authorised. `REJECTED` and `EXPIRED` are already final.
 */
const EXPIRABLE: readonly ApprovalStatus[] = ['PENDING', 'APPROVED'];

export function isExpirable(status: ApprovalStatus): boolean {
  return EXPIRABLE.includes(status);
}

/** Whether a read of this row has to expire it first (decision 7). */
export function needsExpiry(
  approval: { status: ApprovalStatus; expiresAt: Date },
  now: Date,
): boolean {
  return isExpirable(approval.status) && hasExpired(approval.expiresAt, now);
}
