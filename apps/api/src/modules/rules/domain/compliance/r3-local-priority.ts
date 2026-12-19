/**
 * R3 — local suppliers first (PRD.md §7).
 *
 * A warning, not a block: the target is a priority, and a period that misses it
 * is reported rather than stopped. The useful part of the finding is the way
 * out, so the facts carry the active local suppliers that sell the commodities
 * in the draft — resolved by the loader through the supplier portal, never
 * here (AI_AGENT.md §3).
 *
 * The comparison is exact, like R2's: a local share of exactly the target
 * passes.
 *
 * Pure function.
 */

import { serializeRupiah, shareInBasisPoints, type RuleResult } from '@dapurjaga/shared';

import { shareToBasisPoints } from '../rule-checks.js';
import type { RuleParams } from '../rule-params.js';

import { ruleResult } from './result-builder.js';
import type { CompliancePurchaseOrder } from './types.js';

/**
 * Local suppliers worth suggesting, as one sorted, de-duplicated list.
 *
 * Sorted because the list goes into `facts` as a string and two runs must
 * produce the same string; the loader's map order is a query's order.
 */
function suggestedLocalSuppliers(
  poDrafts: readonly CompliancePurchaseOrder[],
  localSuppliersByIngredientCode: Readonly<Record<string, readonly string[]>>,
): string[] {
  const suggestions = new Set<string>();
  for (const draft of poDrafts) {
    for (const line of draft.lines) {
      for (const supplierId of localSuppliersByIngredientCode[line.ingredientCode] ?? []) {
        suggestions.add(supplierId);
      }
    }
  }
  return [...suggestions].sort();
}

export function evaluateR3(
  poDrafts: readonly CompliancePurchaseOrder[],
  localSuppliersByIngredientCode: Readonly<Record<string, readonly string[]>>,
  params: RuleParams,
): RuleResult[] {
  if (poDrafts.length === 0) {
    return [];
  }

  let totalRupiah = 0n;
  let localRupiah = 0n;
  for (const draft of poDrafts) {
    totalRupiah += draft.totalRupiah;
    if (draft.supplierIsLocal) {
      localRupiah += draft.totalRupiah;
    }
  }

  const targetBasisPoints = shareToBasisPoints(params.localSupplierTarget);
  // Below target, compared exactly: local x 10000 < total x target.
  const belowTarget = localRupiah * 10_000n < totalRupiah * targetBasisPoints;

  const facts: Record<string, string> = {
    localTotalRupiah: serializeRupiah(localRupiah),
    draftTotalRupiah: serializeRupiah(totalRupiah),
    localShareBasisPoints: String(shareInBasisPoints(localRupiah, totalRupiah)),
    targetBasisPoints: String(targetBasisPoints),
  };

  if (!belowTarget) {
    return [
      ruleResult({
        rule: 'R3',
        outcome: 'PASS',
        code: 'LOCAL_SHARE_AT_TARGET',
        subject: {},
        facts,
      }),
    ];
  }

  const suggestions = suggestedLocalSuppliers(poDrafts, localSuppliersByIngredientCode);
  return [
    ruleResult({
      rule: 'R3',
      outcome: 'WARN',
      code: 'LOCAL_SHARE_BELOW_TARGET',
      subject: {},
      facts: {
        ...facts,
        suggestedLocalSupplierIds: suggestions.join(','),
        suggestedLocalSupplierCount: String(suggestions.length),
      },
    }),
  ];
}
