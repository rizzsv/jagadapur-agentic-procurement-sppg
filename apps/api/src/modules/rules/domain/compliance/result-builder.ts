/**
 * Building one `RuleResult` (T-29).
 *
 * Every rule file goes through here instead of writing the object out, for two
 * reasons. `excepted` starts false and is only ever set by
 * `applyApprovedExceptions`, so no rule can mark its own finding waived. And
 * `exceptionAllowed` is read from one table below rather than repeated per
 * call site, so "R4 is never waivable" is stated once (PRD.md §7).
 *
 * Pure module.
 */

import type { RuleCode, RuleOutcome, RuleResult, RuleSubject } from '@dapurjaga/shared';

/**
 * Which rules a G2 exception can waive at all (PRD.md §7).
 *
 * This is a property of the rule, not of a finding:
 *
 *  - R1, R5 and R7 are judgement calls a human may override with a reason.
 *  - R2 is not: too few suppliers is fixed by reallocating, and an approval
 *    that waived it would leave the concentration in place.
 *  - R3 and R6 are warnings, so there is nothing to waive.
 *  - R4 and R10 are refusals with no exception in the regulation itself, and
 *    `applyApprovedExceptions` therefore ignores any approval naming them.
 *  - R8 overspend is arithmetic; it cannot be approved away.
 */
export const RULE_EXCEPTION_ALLOWED: Readonly<Record<RuleCode, boolean>> = {
  R1: true,
  R2: false,
  R3: false,
  R4: false,
  R5: true,
  R6: false,
  R7: true,
  R8: false,
  R9: false,
  R10: false,
};

/**
 * One finding. `facts` is copied so a rule cannot hand out a reference it later
 * mutates, and sorted by key so two runs serialise identically — the agent's
 * steps are hashed and compared (NFR-3).
 */
export function ruleResult(definition: {
  rule: RuleCode;
  outcome: RuleOutcome;
  code: string;
  subject: RuleSubject;
  facts?: Readonly<Record<string, string>>;
}): RuleResult {
  const entries = Object.entries(definition.facts ?? {}).sort(([left], [right]) =>
    left < right ? -1 : left > right ? 1 : 0,
  );

  return {
    rule: definition.rule,
    outcome: definition.outcome,
    exceptionAllowed: RULE_EXCEPTION_ALLOWED[definition.rule],
    excepted: false,
    subject: { ...definition.subject },
    code: definition.code,
    facts: Object.fromEntries(entries),
  };
}
