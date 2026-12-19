/**
 * R4 — prohibited commodities (PRD.md §7: "Tolak, tanpa pengecualian").
 *
 * The only rule whose finding no human can override. `exceptionAllowed` is
 * false, so `applyApprovedExceptions` ignores an approval naming R4 even when
 * it names the very same line: subsidised goods are not the kitchen's to buy,
 * and a gate that could waive this would be the gate an attacker aims at.
 *
 * Matched on the commodity code *and* the supplier's listing name, through
 * `matching.ts`. The prohibited thing arrives labelled whatever the seller
 * chose — "MinyaKita 1L", "minyak goreng minyakita" — so a code-only check
 * would catch only the honest mistake.
 *
 * The forbidden list comes from `RuleConfig`; no commodity name is written
 * here.
 *
 * Pure function.
 */

import type { RuleResult } from '@dapurjaga/shared';

import type { RuleParams } from '../rule-params.js';

import { findMatchingLabel } from './matching.js';
import { ruleResult } from './result-builder.js';
import type { CompliancePurchaseOrder } from './types.js';

export function evaluateR4(
  poDrafts: readonly CompliancePurchaseOrder[],
  params: RuleParams,
): RuleResult[] {
  const results: RuleResult[] = [];

  for (const draft of poDrafts) {
    for (const line of draft.lines) {
      const subject = {
        poDraftId: draft.poDraftId,
        lineId: line.lineId,
        supplierId: draft.supplierId,
        ingredientCode: line.ingredientCode,
        ...(line.serviceDate === null ? {} : { serviceDate: line.serviceDate }),
      };

      const matched = findMatchingLabel(params.forbiddenItems, [
        line.ingredientCode,
        line.listingName,
      ]);

      results.push(
        matched === null
          ? ruleResult({ rule: 'R4', outcome: 'PASS', code: 'ITEM_ALLOWED', subject })
          : ruleResult({
              rule: 'R4',
              outcome: 'REJECT',
              code: 'FORBIDDEN_ITEM',
              subject,
              facts: {
                forbiddenLabel: matched,
                matchedOn: line.listingName ?? line.ingredientCode,
                reason: 'Barang dilarang R4; tidak ada pengecualian G2',
              },
            }),
      );
    }
  }

  return results;
}
