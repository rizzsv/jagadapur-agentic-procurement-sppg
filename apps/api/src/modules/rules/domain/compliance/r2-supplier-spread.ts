/**
 * R2 — spread the spend (PRD.md §7).
 *
 * Two findings, one rule. The draft set needs at least `minSuppliers` distinct
 * suppliers, and no single supplier may take more than `maxSupplierShare` of
 * its rupiah value. Both are `HOLD` and neither is waivable: a concentration a
 * human approved is still a concentration, and the fix is to reallocate (T-31).
 *
 * The share is computed on rupiah, not on line count: ten cheap lines and one
 * expensive one are not a spread. It is compared by cross-multiplication
 * (`exceedsSupplierShareCap` → `exceedsShareCap`), so a share of exactly 20.00%
 * passes and 20.01% does not, with no rounding in between. The reported figure
 * is rounded for the card; the decision never is.
 *
 * Pure function.
 */

import { serializeRupiah, shareInBasisPoints, type RuleResult } from '@dapurjaga/shared';

import { exceedsSupplierShareCap, shareToBasisPoints } from '../rule-checks.js';
import type { RuleParams } from '../rule-params.js';

import { ruleResult } from './result-builder.js';
import type { CompliancePurchaseOrder } from './types.js';

/** Rupiah per supplier, in first-seen order so the output order is stable. */
function totalBySupplier(poDrafts: readonly CompliancePurchaseOrder[]): Map<string, bigint> {
  const totals = new Map<string, bigint>();
  for (const draft of poDrafts) {
    totals.set(draft.supplierId, (totals.get(draft.supplierId) ?? 0n) + draft.totalRupiah);
  }
  return totals;
}

export function evaluateR2(
  poDrafts: readonly CompliancePurchaseOrder[],
  params: RuleParams,
): RuleResult[] {
  if (poDrafts.length === 0) {
    return [];
  }

  const totals = totalBySupplier(poDrafts);
  const grandTotalRupiah = [...totals.values()].reduce((sum, value) => sum + value, 0n);
  const results: RuleResult[] = [];

  const supplierCount = totals.size;
  const countFacts = {
    supplierCount: String(supplierCount),
    minSuppliers: String(params.minSuppliers),
  };
  results.push(
    supplierCount < params.minSuppliers
      ? ruleResult({
          rule: 'R2',
          outcome: 'HOLD',
          code: 'TOO_FEW_SUPPLIERS',
          subject: {},
          facts: { ...countFacts, shortfall: String(params.minSuppliers - supplierCount) },
        })
      : ruleResult({
          rule: 'R2',
          outcome: 'PASS',
          code: 'SUPPLIER_COUNT_OK',
          subject: {},
          facts: countFacts,
        }),
  );

  const capBasisPoints = shareToBasisPoints(params.maxSupplierShare);
  for (const [supplierId, supplierTotalRupiah] of totals) {
    const facts = {
      supplierTotalRupiah: serializeRupiah(supplierTotalRupiah),
      draftTotalRupiah: serializeRupiah(grandTotalRupiah),
      shareBasisPoints: String(shareInBasisPoints(supplierTotalRupiah, grandTotalRupiah)),
      capBasisPoints: String(capBasisPoints),
    };

    results.push(
      exceedsSupplierShareCap(supplierTotalRupiah, grandTotalRupiah, params)
        ? ruleResult({
            rule: 'R2',
            outcome: 'HOLD',
            code: 'SUPPLIER_SHARE_ABOVE_CAP',
            subject: { supplierId },
            facts,
          })
        : ruleResult({
            rule: 'R2',
            outcome: 'PASS',
            code: 'SUPPLIER_SHARE_OK',
            subject: { supplierId },
            facts,
          }),
    );
  }

  return results;
}
