/**
 * R10 — at most 3.000 portions a day (PRD.md §7: "Input di atas batas ditolak").
 *
 * A `REJECT` with no exception, like R4: the ceiling is on the kitchen's
 * capacity, and an approval does not create a kitchen. Exactly at the ceiling
 * passes — 3.000 is allowed, 3.001 is not.
 *
 * The ceiling comes from `RuleConfig.maxPortionsPerDay`. `Sppg.maxPortionsDaily`
 * carries the same default in the schema, but the rule is judged against the
 * configured parameter: one versioned place to change a rule (ADR-008).
 *
 * Pure function.
 */

import type { RuleResult } from '@dapurjaga/shared';

import type { RuleParams } from '../rule-params.js';

import { ruleResult } from './result-builder.js';
import type { ComplianceServiceDay } from './types.js';

export function evaluateR10(
  serviceDays: readonly ComplianceServiceDay[],
  params: RuleParams,
): RuleResult[] {
  const maxPortionsPerDay = BigInt(params.maxPortionsPerDay);

  return serviceDays.map((day) => {
    const subject = { serviceDate: day.serviceDate };
    const facts: Record<string, string> = {
      portions: day.portions.toString(),
      maxPortionsPerDay: maxPortionsPerDay.toString(),
    };

    return day.portions > maxPortionsPerDay
      ? ruleResult({
          rule: 'R10',
          outcome: 'REJECT',
          code: 'PORTIONS_ABOVE_CAP',
          subject,
          facts: { ...facts, excessPortions: (day.portions - maxPortionsPerDay).toString() },
        })
      : ruleResult({
          rule: 'R10',
          outcome: 'PASS',
          code: 'PORTIONS_WITHIN_CAP',
          subject,
          facts,
        });
  });
}
