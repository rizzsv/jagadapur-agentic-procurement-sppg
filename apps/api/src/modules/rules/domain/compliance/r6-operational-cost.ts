/**
 * R6 — operational cost per portion (PRD.md §7: "Peringatan di laporan").
 *
 * A warning only, and not waivable: there is nothing to waive on a figure that
 * stops nothing. It exists so the period report can say the ceiling was passed.
 *
 * A day whose operational cost has not been recorded produces no result at all,
 * rather than a pass. There is no operational-cost model yet, and a rule that
 * reports "within budget" for a figure nobody has entered is a rule that
 * reports what it has not measured.
 *
 * Like R5, the comparison multiplies rather than divides, so the decision never
 * rounds.
 *
 * Pure function.
 */

import { divideRupiahRoundHalfUp, serializeRupiah, type RuleResult } from '@dapurjaga/shared';

import type { RuleParams } from '../rule-params.js';

import { ruleResult } from './result-builder.js';
import type { ComplianceServiceDay } from './types.js';

export function evaluateR6(
  serviceDays: readonly ComplianceServiceDay[],
  params: RuleParams,
): RuleResult[] {
  const results: RuleResult[] = [];

  for (const day of serviceDays) {
    const operationalCostRupiah = day.operationalCostRupiah;
    if (operationalCostRupiah === null || day.portions <= 0n) {
      continue;
    }

    const capRupiah = params.maxOperationalPerPortion;
    const allowedRupiah = capRupiah * day.portions;
    const facts: Record<string, string> = {
      portions: day.portions.toString(),
      operationalCostRupiah: serializeRupiah(operationalCostRupiah),
      maxOperationalPerPortionRupiah: serializeRupiah(capRupiah),
      operationalPerPortionRupiah: serializeRupiah(
        divideRupiahRoundHalfUp(operationalCostRupiah, day.portions),
      ),
    };
    const subject = { serviceDate: day.serviceDate };

    results.push(
      operationalCostRupiah > allowedRupiah
        ? ruleResult({
            rule: 'R6',
            outcome: 'WARN',
            code: 'OPERATIONAL_ABOVE_CAP',
            subject,
            facts: {
              ...facts,
              excessRupiah: serializeRupiah(operationalCostRupiah - allowedRupiah),
              excessPerPortionRupiah: serializeRupiah(
                divideRupiahRoundHalfUp(operationalCostRupiah - allowedRupiah, day.portions),
              ),
            },
          })
        : ruleResult({
            rule: 'R6',
            outcome: 'PASS',
            code: 'OPERATIONAL_WITHIN_CAP',
            subject,
            facts,
          }),
    );
  }

  return results;
}
