/**
 * R5 — ingredient budget per portion, per portion group (PRD.md §7).
 *
 * The day's allowance is `sum(group portions x that group's budget per
 * portion)`, both figures coming from somewhere that is versioned or written
 * down: the portions from `MenuPlan.portionGroups`, the budget per portion from
 * `RuleConfig`. For SPPG Melati that is
 * `1.200 x Rp8.000 + 1.800 x Rp10.000 = Rp27.600.000`. It is compared with what
 * the draft purchase orders actually spend on that service date.
 *
 * **Per date, not per group.** A commodity is bought for the day, not for a
 * group: 450 kg of rice feeds both, and the lines carry no group of their own.
 * The rule used to split each commodity's cost between the groups whose menu
 * items used it and judge each group separately — an attribution nobody had
 * recorded, layered on top of a portion split nobody had recorded either. Two
 * guesses do not make a measurement. Summing the budgets and comparing one
 * total is the same arithmetic PRD.md §7 describes and needs neither guess.
 *
 * **No split, no verdict.** A day whose split is missing or invalid gets a
 * finding that says exactly that, never an even division. Before KAN-19 the
 * split lived only in `MenuPlan.notes` as prose, so the service divided the
 * portions evenly: SPPG Melati's 1.200/1.800 day was judged as 1.500/1.500,
 * which understated the allowance by Rp600.000 and failed R5 on a plan that was
 * inside budget. Guessing wrong quietly is worse than refusing loudly, because
 * only one of the two is visible to the person who has to act on it.
 *
 * The comparison multiplies the budget by the portions rather than dividing the
 * cost by them: `cost > budget` is exact, where a per-portion average would
 * have to round first and could turn a one-rupiah breach into a pass. The
 * per-portion figures in the facts are rounded half away from zero, the way a
 * receipt rounds (`money.ts`), and are for reading only.
 *
 * Over budget is a `BLOCK` a human may waive at G2 — but the finding's job is
 * to let the agent avoid the gate, so the facts carry the overspend per portion
 * *and* the commodity contributing most, which is the one worth substituting
 * (PRD.md §7: "Agen usul substitusi").
 *
 * Pure function.
 */

import { divideRupiahRoundHalfUp, serializeRupiah, type RuleResult } from '@dapurjaga/shared';

import type { RuleParams } from '../rule-params.js';

import { ruleResult } from './result-builder.js';
import type { ComplianceIngredientCost, ComplianceServiceDay } from './types.js';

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

/** `kelompokA=1200+kelompokB=1800`, so a reader can check the arithmetic. */
function describeGroups(day: ComplianceServiceDay): string {
  return (day.groups ?? [])
    .map((group) => `${group.portionGroup}=${group.portions.toString()}`)
    .join('+');
}

function evaluateDay(day: ComplianceServiceDay, params: RuleParams): RuleResult | null {
  // Nothing was bought for this date, so there is nothing to judge. Reporting
  // "within budget" for a cost nobody has attributed would be a rule reporting
  // what it has not measured.
  if (day.ingredientCosts.length === 0) {
    return null;
  }

  const subject = { serviceDate: day.serviceDate };
  const totalCostRupiah = day.ingredientCosts.reduce((sum, cost) => sum + cost.costRupiah, 0n);

  if (day.groups === null || day.groups.length === 0) {
    return ruleResult({
      rule: 'R5',
      outcome: 'BLOCK',
      code: 'PORTION_SPLIT_UNAVAILABLE',
      subject,
      facts: {
        portions: day.portions.toString(),
        ingredientCostRupiah: serializeRupiah(totalCostRupiah),
        reason:
          'Pembagian porsi tidak tersedia: MenuPlan.portionGroups kosong atau tidak sah, jadi pagu bahan hari itu tidak bisa dihitung.',
      },
    });
  }

  const allowedRupiah = day.groups.reduce(
    (sum, group) => sum + params.ingredientBudgetPerPortion[group.portionGroup] * group.portions,
    0n,
  );
  const budgetedPortions = day.groups.reduce((sum, group) => sum + group.portions, 0n);

  const facts: Record<string, string> = {
    portions: day.portions.toString(),
    portionGroups: describeGroups(day),
    budgetRupiah: serializeRupiah(allowedRupiah),
    ingredientCostRupiah: serializeRupiah(totalCostRupiah),
    ...(budgetedPortions > 0n
      ? {
          budgetPerPortionRupiah: serializeRupiah(
            divideRupiahRoundHalfUp(allowedRupiah, budgetedPortions),
          ),
          costPerPortionRupiah: serializeRupiah(
            divideRupiahRoundHalfUp(totalCostRupiah, budgetedPortions),
          ),
        }
      : {}),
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
  const largest = largestContributor(day.ingredientCosts);

  return ruleResult({
    rule: 'R5',
    outcome: 'BLOCK',
    code: 'INGREDIENT_COST_ABOVE_BUDGET',
    subject,
    facts: {
      ...facts,
      excessRupiah: serializeRupiah(excessRupiah),
      ...(budgetedPortions > 0n
        ? {
            excessPerPortionRupiah: serializeRupiah(
              divideRupiahRoundHalfUp(excessRupiah, budgetedPortions),
            ),
          }
        : {}),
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
    const result = evaluateDay(day, params);
    if (result !== null) {
      results.push(result);
    }
  }
  return results;
}
