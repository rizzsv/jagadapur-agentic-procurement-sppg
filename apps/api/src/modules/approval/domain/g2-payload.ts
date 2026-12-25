/**
 * The G2 snapshot an approver signs (T-42).
 *
 * G2 is the gate that lets a human waive a rule finding. What it has to pin,
 * therefore, is *which findings* and *why* — an exception for "R1 on line 4"
 * with a reason cannot be re-used for a different line, and a reason that lived
 * outside the payload could be rewritten after the approval without breaking
 * the hash.
 *
 * Two refusals it makes on purpose:
 *
 *  - **An empty set.** Nothing to waive is not a G2: it is the agent asking for
 *    approval of nothing, and a card that says so would be signed by habit.
 *  - **A finding no exception may cover.** R2, R3, R4, R9 and R10 have
 *    `exceptionAllowed: false`; letting one into the payload would produce a
 *    G2 card that promises something the rule engine will still refuse.
 *
 * Pure module (ARCHITECTURE.md §3): no clock, no Prisma, no Nest.
 */

import {
  type ComplianceVerdict,
  type G2ApprovalPayload,
  type G2PayloadException,
  type RuleResult,
} from '@dapurjaga/shared';

import { ApprovalError } from './errors.js';

export interface G2PayloadInput {
  periodId: string;
  runId: string;
  ruleConfigVersion: number;
  verdict: ComplianceVerdict;
  /** The audit seq of the check being waived; part of the signed payload. */
  checkedSeq: number;
  /** The findings the agent wants waived, already filtered by the caller. */
  findings: readonly RuleResult[];
  /** The agent's reason, applied to every finding in this approval. */
  reason: string;
}

export function buildG2Payload(input: G2PayloadInput): {
  payload: G2ApprovalPayload;
  summary: string;
} {
  // A waiver with no stated reason is a signature on nothing, and
  // `requestedReason` is `min(1)` in the schema. Refused here rather than
  // stored and discovered by the hash check at execution time.
  const reason = input.reason.trim();
  if (reason.length === 0) {
    throw new ApprovalError(
      'APPROVAL_TARGET_EMPTY',
      'Pengecualian G2 butuh alasan tertulis. Jelaskan kenapa temuan ini perlu dikecualikan.',
      { runId: input.runId },
    );
  }

  // **Which findings this gate is about**, decided before anything is sorted or
  // hashed.
  //
  // Only `exceptionAllowed: false` findings (R2, R3, R4, R9, R10) are excluded.
  // Sending them would make every G2 refuse as `RULE_NOT_EXCEPTABLE` because a
  // `PASS_WITH_WARNINGS` run carries an R3 or R6 warning beside whatever the
  // agent actually wants waived.
  //
  // **`excepted` is deliberately NOT filtered.** It was, and that made the gate
  // fail against itself: the payload is rebuilt at execution time by reading
  // the run's latest `COMPLIANCE_CHECKED`, and once a G2 is approved the *next*
  // check marks those very findings `excepted: true`. Filtering them out left
  // an empty set, the hash no longer matched, and a waived finding could never
  // actually be waived. Filtering `excepted` is the caller's job, at creation,
  // if it ever wants to skip a finding an earlier approval already covers.
  const waivable = input.findings.filter((finding) => finding.exceptionAllowed);

  if (waivable.length === 0) {
    const blocked = [
      ...new Set(input.findings.filter((f) => !f.exceptionAllowed).map((f) => f.rule)),
    ].sort();
    throw new ApprovalError(
      'RULE_NOT_EXCEPTABLE',
      blocked.length > 0
        ? `Aturan ${blocked.join(', ')} tidak bisa dikecualikan lewat G2. Perbaiki alokasinya, bukan minta pengecualian.`
        : 'Tidak ada temuan aturan yang bisa dikecualikan. Jalankan check_compliance dulu.',
      { runId: input.runId, rules: blocked.join(',') },
    );
  }

  // Sorted so the hash does not depend on the order the rules happened to run.
  const exceptions: G2PayloadException[] = [...waivable]
    .sort((left, right) => {
      const byRule = left.rule < right.rule ? -1 : left.rule > right.rule ? 1 : 0;
      if (byRule !== 0) {
        return byRule;
      }
      const leftKey = `${JSON.stringify(left.subject)}:${left.code}`;
      const rightKey = `${JSON.stringify(right.subject)}:${right.code}`;
      return leftKey < rightKey ? -1 : leftKey > rightKey ? 1 : 0;
    })
    .map((finding) => ({
      rule: finding.rule,
      code: finding.code,
      subject: { ...finding.subject },
      facts: { ...finding.facts },
      requestedReason: reason,
      finding,
    }));

  const rules = [...new Set(exceptions.map((exception) => exception.rule))].sort();

  return {
    payload: {
      gate: 'G2',
      periodId: input.periodId,
      runId: input.runId,
      ruleConfigVersion: input.ruleConfigVersion,
      verdict: input.verdict,
      checkedSeq: input.checkedSeq,
      exceptionCount: exceptions.length,
      exceptions,
    },
    summary: `G2 · Pengecualian ${String(exceptions.length)} temuan (${rules.join(', ')})`,
  };
}
