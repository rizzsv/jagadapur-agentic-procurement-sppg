/**
 * Turning `RuleResult[]` into the one word the agent acts on (decision 6).
 *
 * The verdict exists so the agent does not have to reason over a list of
 * outcomes, which is exactly the arithmetic it must not do (AI_AGENT.md §7).
 * It answers one question: can this go to a human, and if so, to which gate?
 *
 *  - `BLOCKED` — something failed that no exception can waive. Reallocate
 *    (R2), change the channel (R9) or substitute the commodity (R4, R10).
 *    Requesting an approval will not help and must not be the next step.
 *  - `NEEDS_EXCEPTION` — everything still failing is waivable, so G2 is the
 *    next step.
 *  - `PASS_WITH_WARNINGS` — warnings, or findings a G2 exception already
 *    covers. Nothing is in the way.
 *  - `PASS` — every rule passed.
 *  - `NOTHING_TO_CHECK` — no rule had a subject to judge. Not a pass: there
 *    were no drafts, and the agent has work to do before checking again.
 *
 * `BLOCKED` outranks `NEEDS_EXCEPTION` deliberately. A run with one
 * unwaivable failure and ten waivable ones must not send a human an approval
 * card for a decision that cannot be carried out.
 *
 * Pure module.
 */

import {
  TOOL_ROW_LIMIT,
  type ComplianceSummary,
  type ComplianceVerdict,
  type RuleOutcome,
  type RuleOutcomeCounts,
  type RuleResult,
} from '@dapurjaga/shared';

const BLOCKING_OUTCOMES: readonly RuleOutcome[] = ['HOLD', 'BLOCK', 'REJECT'];

function countByOutcome(results: readonly RuleResult[]): RuleOutcomeCounts {
  const counts: RuleOutcomeCounts = { PASS: 0, WARN: 0, HOLD: 0, BLOCK: 0, REJECT: 0 };
  for (const result of results) {
    counts[result.outcome] += 1;
  }
  return counts;
}

function decideVerdict(results: readonly RuleResult[]): ComplianceVerdict {
  if (results.length === 0) {
    return 'NOTHING_TO_CHECK';
  }

  let needsException = false;
  let hasOther = false;

  for (const result of results) {
    if (result.outcome === 'PASS') {
      continue;
    }
    if (!BLOCKING_OUTCOMES.includes(result.outcome)) {
      // A WARN: reported, in nobody's way.
      hasOther = true;
      continue;
    }
    if (result.excepted) {
      // Waived at G2 already, and still listed so the card can show it.
      hasOther = true;
      continue;
    }
    if (!result.exceptionAllowed) {
      return 'BLOCKED';
    }
    needsException = true;
  }

  if (needsException) {
    return 'NEEDS_EXCEPTION';
  }
  return hasOther ? 'PASS_WITH_WARNINGS' : 'PASS';
}

/**
 * The summary `check_compliance` returns.
 *
 * Only the non-PASS results are listed, capped at the row limit every read
 * tool uses: the passes are in the counts, and a hundred lines of
 * "PRICE_WITHIN_REFERENCE" is the table dump AI_AGENT.md §4 forbids. The
 * verdict and the counts are computed over *all* results, so a truncated list
 * never changes the answer.
 */
export function summarizeCompliance(
  results: readonly RuleResult[],
  limit: number = TOOL_ROW_LIMIT,
): ComplianceSummary {
  const findings = results.filter((result) => result.outcome !== 'PASS');

  return {
    verdict: decideVerdict(results),
    counts: countByOutcome(results),
    resultCount: results.length,
    findings: findings.slice(0, limit),
    truncated: findings.length > limit,
  };
}
