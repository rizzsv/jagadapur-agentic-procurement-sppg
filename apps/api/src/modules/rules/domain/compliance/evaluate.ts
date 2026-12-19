/**
 * The rule engine (T-29, ARCHITECTURE.md §6: "R1-R10 murni, input →
 * RuleResult[]").
 *
 * One function runs every rule its phase calls for, marks what a G2 exception
 * covers, and sorts the findings into a stable order. No I/O, no `Date.now()`,
 * no model: the same input gives the same output, byte for byte, which is what
 * NFR-3 means by a deterministic demo and what lets a run be replayed.
 *
 * The phase decides which rules run, from the input's own discriminant:
 *
 *  - `SOURCE` — R1 to R6, R9, R10 over the draft purchase orders and the menu.
 *  - `SETTLE` — R7 and R8 over the invoices and the period's budget.
 *
 * Rules whose subject does not exist simply produce nothing. No PO drafts means
 * no R1 results, which the tool reports as `NOTHING_TO_CHECK` rather than an
 * error: before `create_po_drafts` exists there is nothing to judge, and that
 * is a fact about the run, not a failure (decision 5).
 *
 * Pure module.
 */

import { ruleSubjectKey, type RuleResult } from '@dapurjaga/shared';

import type { RuleParams } from '../rule-params.js';

import { applyApprovedExceptions } from './exceptions.js';
import { evaluateR1 } from './r1-reference-price.js';
import { evaluateR10 } from './r10-portion-cap.js';
import { evaluateR2 } from './r2-supplier-spread.js';
import { evaluateR3 } from './r3-local-priority.js';
import { evaluateR4 } from './r4-forbidden-items.js';
import { evaluateR5 } from './r5-ingredient-budget.js';
import { evaluateR6 } from './r6-operational-cost.js';
import { evaluateR7 } from './r7-invoice-variance.js';
import { evaluateR8 } from './r8-carryover.js';
import { evaluateR9 } from './r9-portal-channel.js';
import type { ComplianceInput } from './types.js';

/**
 * Rule order as a number, so `R10` sorts after `R9` instead of after `R1`.
 * A string compare on the code would put "R10" between "R1" and "R2".
 */
function ruleOrder(rule: string): number {
  return Number.parseInt(rule.slice(1), 10);
}

/**
 * Sorts by rule, then subject, then code (decision 1).
 *
 * The subject key comes from `ruleSubjectKey`, the same function that matches a
 * G2 exception to a finding, so "the same subject" means one thing throughout.
 * `code` is the third key rather than a tiebreak nobody specified: two rules can
 * report two different things about one subject — R2 reports a count and a
 * share — and leaving their order to the input's row order would make the
 * output depend on a query's `ORDER BY`.
 */
function compareResults(left: RuleResult, right: RuleResult): number {
  const byRule = ruleOrder(left.rule) - ruleOrder(right.rule);
  if (byRule !== 0) {
    return byRule;
  }
  const leftSubject = ruleSubjectKey(left.subject);
  const rightSubject = ruleSubjectKey(right.subject);
  if (leftSubject !== rightSubject) {
    return leftSubject < rightSubject ? -1 : 1;
  }
  if (left.code !== right.code) {
    return left.code < right.code ? -1 : 1;
  }
  return 0;
}

function evaluateRules(input: ComplianceInput, params: RuleParams): RuleResult[] {
  if (input.phase === 'SETTLE') {
    return [...evaluateR7(input.invoices, params), ...evaluateR8(input.budget)];
  }

  return [
    ...evaluateR1(input.poDrafts),
    ...evaluateR2(input.poDrafts, params),
    ...evaluateR3(input.poDrafts, input.localSuppliersByIngredientCode, params),
    ...evaluateR4(input.poDrafts, params),
    ...evaluateR5(input.serviceDays, params),
    ...evaluateR6(input.serviceDays, params),
    ...evaluateR9(input.poDrafts, params),
    ...evaluateR10(input.serviceDays, params),
  ];
}

/**
 * Every rule relevant to the input's phase, waivers applied, in a stable order.
 */
export function evaluateCompliance(input: ComplianceInput, params: RuleParams): RuleResult[] {
  const results = evaluateRules(input, params);
  const marked = applyApprovedExceptions(results, input.approvedExceptions);
  // `sort` is stable in V8, so results that compare equal keep the order the
  // rules produced them in.
  return marked.sort(compareResults);
}
