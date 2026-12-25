/**
 * Reading a gate's payload without knowing which gate it is (T-42).
 *
 * Before G2 existed, `ApprovalPayload` was a union of one and every card could
 * read `grandTotalRupiah` off it. Now a G2 payload has no orders and no grand
 * total, so a card that reads those fields has to say which gate it is looking
 * at — and the honest answer is "ask the payload, not the label on the row".
 *
 * These helpers exist so the card components do not each grow their own switch.
 * They return `null` rather than a zero or an empty string: "this gate has no
 * such figure" and "the figure is Rp0" are different facts on a card a person
 * is about to sign.
 */

import type { ApprovalPayload } from '@dapurjaga/shared';

/** The figure the card's headline shows, per gate. */
export interface PayloadHeadline {
  /** The number, already a digit string as every amount crosses the wire. */
  amountRupiah: string | null;
  /** What the number counts, for the line under it. Null when there is none. */
  countLabel: string | null;
  /** The payload rendered by a gate this build does not know how to read. */
  unsupported: boolean;
}

export function headlineFor(payload: ApprovalPayload): PayloadHeadline {
  switch (payload.gate) {
    case 'G1':
      return {
        amountRupiah: payload.grandTotalRupiah,
        countLabel: `${String(payload.orderCount)} pesanan`,
        unsupported: false,
      };
    case 'G2':
      return {
        // A waiver has no money in it. Showing Rp0 would read as "nothing to
        // pay" when the truth is "this gate is not about money".
        amountRupiah: null,
        countLabel: `${String(payload.exceptionCount)} temuan dikecualikan`,
        unsupported: false,
      };
    default:
      return { amountRupiah: null, countLabel: null, unsupported: true };
  }
}

/** The payload's rule-config version, which every gate carries. */
export function ruleConfigVersionOf(payload: ApprovalPayload): number {
  return payload.ruleConfigVersion;
}
