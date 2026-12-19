/**
 * R5 — ingredient cost per portion, per portion group (PRD.md §7).
 *
 * Rp8.000 for group A and Rp10.000 for group B, both from `RuleConfig`, judged
 * per service date and per group. Over budget is a `BLOCK` a human may waive at
 * G2 — but the finding's job is to let the agent avoid the gate, so the facts
 * carry the overspend per portion *and* the commodity contributing most, which
 * is the one worth substituting (PRD.md §7: "Agen usul substitusi").
 *
 * The decision multiplies the budget by the portions rather than dividing the
 * cost by them: `cost > budget x portions` is exact, where a per-portion
 * average would have to round first and could turn a one-rupiah breach into a
 * pass. The per-portion figures in the facts are rounded half away from zero,
 * the way a receipt rounds (`money.ts`), and are for reading only.
 *
 * A group with no portions is skipped: a day nobody is served has no cost per
 * portion, and dividing by it would be arithmetic about nothing.
 *
 * Pure function.
 */

import { divideRupiahRoundHalfUp, serializeRupiah, type RuleResult } from '@dapurjaga/shared';

import type { RuleParams } from '../rule-params.js';

import { ruleResult } from './result-builder.js';
import type {
  ComplianceIngredientCost,
  CompliancePortionGroup,
  ComplianceServiceDay,
} from './types.js';

/** The commodity contributing most, for the substitution suggestion. */
function largestContributor(
  costs: readonly ComplianceIngredientCost[],
): ComplianceIngredientCost | null {
  let largest: ComplianceIngredientCost | null = null;
  for (const cost of costs) {
    if (
      largest === null ||
      cost.costRupiah > largest.costRupiah ||
      // Ties broken by code, so the suggestion does not depend on row order.
      (cost.costRupiah === largest.costRupiah && cost.ingredientCode < largest.ingredientCode)
    ) {
      largest = cost;
    }
  }
  return largest;
}

function evaluateGroup(
  day: ComplianceServiceDay,
  group: CompliancePortionGroup,
  params: RuleParams,
): RuleResult | null {
  if (group.portions <= 0n) {
    return null;
  }

  const budgetPerPortionRupiah = params.ingredientBudgetPerPortion[group.portionGroup];
  const totalCostRupiah = group.ingredientCosts.reduce((sum, cost) => sum + cost.costRupiah, 0n);
  const allowedRupiah = budgetPerPortionRupiah * group.portions;

  const subject = { serviceDate: day.serviceDate };
  const facts: Record<string, string> = {
    portionGroup: group.portionGroup,
    portions: group.portions.toString(),
    ingredientCostRupiah: serializeRupiah(totalCostRupiah),
    budgetPerPortionRupiah: serializeRupiah(budgetPerPortionRupiah),
    costPerPortionRupiah: serializeRupiah(divideRupiahRoundHalfUp(totalCostRupiah, group.portions)),
  };

  if (totalCostRupiah <= allowedRupiah) {
    return ruleResult({
      rule: 'R5',
      outcome: 'PASS',
      code: 'INGREDIENT_COST_WITHIN_BUDGET',
      subject,
      facts,
    });
  }

  const excessRupiah = totalCostRupiah - allowedRupiah;
  const largest = largestContributor(group.ingredientCosts);

  return ruleResult({
    rule: 'R5',
    outcome: 'BLOCK',
    code: 'INGREDIENT_COST_ABOVE_BUDGET',
    subject,
    facts: {
      ...facts,
      excessRupiah: serializeRupiah(excessRupiah),
      excessPerPortionRupiah: serializeRupiah(
        divideRupiahRoundHalfUp(excessRupiah, group.portions),
      ),
      ...(largest === null
        ? {}
        : {
            largestContributorCode: largest.ingredientCode,
            largestContributorRupiah: serializeRupiah(largest.costRupiah),
          }),
    },
  });
}

export function evaluateR5(
  serviceDays: readonly ComplianceServiceDay[],
  params: RuleParams,
): RuleResult[] {
  const results: RuleResult[] = [];
  for (const day of serviceDays) {
    for (const group of day.groups) {
      const result = evaluateGroup(day, group, params);
      if (result !== null) {
        results.push(result);
      }
    }
  }
  return results;
}
