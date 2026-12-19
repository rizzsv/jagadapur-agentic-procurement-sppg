/**
 * R8 — unspent ingredient funds carry to the next period (PRD.md §7).
 *
 * `computeCarryover` is exported on its own because the period report (US-5,
 * `Period.carryOutRupiah`) needs the number, not a `RuleResult`. Nothing reads
 * it yet; the rule and its arithmetic are here so the report has one definition
 * to call rather than its own.
 *
 * Overspend is a `BLOCK` with no exception: `realisasi > pagu` is arithmetic,
 * and an approval cannot create money. The carryover is then zero rather than
 * negative — a debt is not an amount to carry forward, it is a finding.
 *
 * Pure functions.
 */

import { serializeRupiah, type RuleResult } from '@dapurjaga/shared';

import { ruleResult } from './result-builder.js';
import type { ComplianceBudget } from './types.js';

export interface CarryoverResult {
  /** What goes to the next period: never negative. */
  carryoverRupiah: bigint;
  /** What was spent beyond the allocation: zero unless overspent. */
  overspendRupiah: bigint;
}

/**
 * Splits `pagu - realisasi` into the part that carries forward and the part
 * that is an overspend, so a caller never has to decide what a negative
 * remainder means.
 */
export function computeCarryover(paguRupiah: bigint, realisasiRupiah: bigint): CarryoverResult {
  const remainderRupiah = paguRupiah - realisasiRupiah;
  return remainderRupiah < 0n
    ? { carryoverRupiah: 0n, overspendRupiah: -remainderRupiah }
    : { carryoverRupiah: remainderRupiah, overspendRupiah: 0n };
}

export function evaluateR8(budget: ComplianceBudget | undefined): RuleResult[] {
  if (budget === undefined) {
    return [];
  }

  const { carryoverRupiah, overspendRupiah } = computeCarryover(
    budget.paguRupiah,
    budget.realisasiRupiah,
  );
  const facts: Record<string, string> = {
    paguRupiah: serializeRupiah(budget.paguRupiah),
    realisasiRupiah: serializeRupiah(budget.realisasiRupiah),
    carryoverRupiah: serializeRupiah(carryoverRupiah),
    overspendRupiah: serializeRupiah(overspendRupiah),
  };

  return [
    overspendRupiah > 0n
      ? ruleResult({ rule: 'R8', outcome: 'BLOCK', code: 'OVERSPEND', subject: {}, facts })
      : ruleResult({ rule: 'R8', outcome: 'PASS', code: 'CARRYOVER_OK', subject: {}, facts }),
  ];
}
