/**
 * The parameter-driven comparisons of R2 and R7.
 *
 * The money helpers in `@dapurjaga/shared` work in basis points, because that
 * is the only way to compare a share exactly in integer arithmetic. The stored
 * parameters are decimals, because that is how a rule is written down. This is
 * the one place that converts between the two, so no caller has to know 0.20
 * means 2000 and no rule has a hardcoded cap.
 *
 * Pure module (ARCHITECTURE.md §3).
 */

import { exceedsShareCap, isWithinRupiahTolerance } from '@dapurjaga/shared';

import type { RuleParams } from './rule-params.js';

const BASIS_POINT_SCALE = 10_000;

/**
 * Converts a decimal share to basis points: 0.20 becomes 2000n.
 *
 * Rounds, which is safe only because `RuleParamsSchema` has already refused
 * anything finer than one basis point. Without that guard this would be a
 * silent change to an approved number.
 */
export function shareToBasisPoints(share: number): bigint {
  return BigInt(Math.round(share * BASIS_POINT_SCALE));
}

/**
 * R2: whether one supplier's share of the period exceeds the configured cap.
 * The cap comes from `params.maxSupplierShare` — the value is data, and
 * changing it means a new `RuleConfig` version, not an edit here.
 */
export function exceedsSupplierShareCap(part: bigint, total: bigint, params: RuleParams): boolean {
  return exceedsShareCap(part, total, shareToBasisPoints(params.maxSupplierShare));
}

/**
 * R7: whether an invoice amount sits within the configured tolerance of what
 * the receipt supports. Above it, payment waits for an explanation (G3).
 */
export function isWithinInvoiceTolerance(
  expectedRupiah: bigint,
  actualRupiah: bigint,
  params: RuleParams,
): boolean {
  return isWithinRupiahTolerance(
    expectedRupiah,
    actualRupiah,
    shareToBasisPoints(params.invoiceTolerance),
  );
}
