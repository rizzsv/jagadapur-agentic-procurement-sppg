/**
 * Marking the findings a G2 exception covers (T-29, decision 4).
 *
 * Marking, not removing. A waived finding stays in the list with
 * `excepted: true`, because the approval card has to show what was waived and
 * the audit trail has to answer "what did the approver sign off" after the fact
 * (PRD.md §8 US-2, NFR-5).
 *
 * Two guards:
 *
 *  - A rule whose `exceptionAllowed` is false is never marked, whatever the
 *    approval says. An approval naming R4 or R10 for the exact same line
 *    changes nothing — that is the point of "tanpa pengecualian" (PRD.md §7).
 *  - Only the rule *and the subject* together match. An exception for one PO
 *    line does not cover the next line of the same order.
 *
 * Verifying that the approval's payload hash still matches is T-38's job, in
 * the executor: this module is handed exceptions the loader already filtered to
 * APPROVED, and a pure function cannot hash a payload it was never given
 * (BACKEND.md §5).
 *
 * Pure function.
 */

import {
  canonicalJson,
  isSameRuleSubject,
  type ApprovedException,
  type RuleResult,
} from '@dapurjaga/shared';

export function applyApprovedExceptions(
  results: readonly RuleResult[],
  approvedExceptions: readonly (ApprovedException & { finding?: RuleResult })[],
): RuleResult[] {
  if (approvedExceptions.length === 0) {
    return [...results];
  }

  return results.map((result) => {
    if (!result.exceptionAllowed || result.outcome === 'PASS') {
      return result;
    }
    const covered = approvedExceptions.some(
      (exception) =>
        (exception.finding === undefined ||
          canonicalJson(exception.finding) === canonicalJson(result)) &&
        exception.rule === result.rule &&
        isSameRuleSubject(exception.subject, result.subject),
    );
    return covered ? { ...result, excepted: true } : result;
  });
}
