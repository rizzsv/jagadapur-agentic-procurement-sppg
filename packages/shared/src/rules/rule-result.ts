/**
 * What the rule engine says about one subject (T-29, PRD.md §7).
 *
 * The shape lives in shared, not in the API, because three readers need the
 * same one: the engine that produces it, the `check_compliance` tool that
 * summarises it, and the G2 approval card that renders it. A result the UI has
 * to re-derive is a result the UI can derive differently.
 *
 * Two deliberate choices:
 *
 *  - **Nothing is removed.** A result that a G2 exception covers is reported
 *    with `excepted: true`, never dropped. The approval card has to show what
 *    was waived, and an audit trail that only lists unwaived findings cannot
 *    answer "what did the approver actually sign off".
 *  - **`facts` are strings.** Every number the explanation needs — the price,
 *    the ceiling, the difference — is carried already formatted as a rupiah or
 *    basis-point string, so neither the model nor the UI does arithmetic on
 *    money (AI_AGENT.md §7, BACKEND.md §2.4).
 *
 * Pure module: Zod only.
 */

import { z } from 'zod';

/** The ten business rules of PRD.md §7. */
export const RuleCodeSchema = z.enum(['R1', 'R2', 'R3', 'R4', 'R5', 'R6', 'R7', 'R8', 'R9', 'R10']);
export type RuleCode = z.infer<typeof RuleCodeSchema>;

/**
 * What a rule's finding does to the work in hand, from weakest to strongest:
 *
 *  - `PASS` — checked and fine.
 *  - `WARN` — reported, nothing stops (R3, R6).
 *  - `HOLD` — the work waits: reallocate (R2) or explain (R7).
 *  - `BLOCK` — refused, but a G2 exception can let it through (R1, R5).
 *  - `REJECT` — refused outright, no exception exists (R4, R10).
 */
export const RuleOutcomeSchema = z.enum(['PASS', 'WARN', 'HOLD', 'BLOCK', 'REJECT']);
export type RuleOutcome = z.infer<typeof RuleOutcomeSchema>;

/**
 * What a result is about. Every field is optional because the subject of a rule
 * differs by rule: R1 is about one PO line, R2 about one supplier's share of
 * the whole draft set, R10 about one service date.
 *
 * `serviceDate` is a `YYYY-MM-DD` string, like every other date a tool exposes.
 */
export const RuleSubjectSchema = z.strictObject({
  poDraftId: z.string().min(1).optional(),
  lineId: z.string().min(1).optional(),
  supplierId: z.string().min(1).optional(),
  ingredientCode: z.string().min(1).optional(),
  invoiceId: z.string().min(1).optional(),
  serviceDate: z.iso.date().optional(),
});
export type RuleSubject = z.infer<typeof RuleSubjectSchema>;

export const RuleResultSchema = z.strictObject({
  rule: RuleCodeSchema,
  outcome: RuleOutcomeSchema,
  /**
   * Whether a G2 exception can waive this finding at all. A property of the
   * rule, not of the finding: R4 and R10 are never waivable, so an approval
   * naming them changes nothing (PRD.md §7).
   */
  exceptionAllowed: z.boolean(),
  /** Whether an APPROVED G2 exception for this rule and subject was found. */
  excepted: z.boolean(),
  subject: RuleSubjectSchema,
  /** Machine code, e.g. `PRICE_ABOVE_HAP`. Matched on; never translated. */
  code: z.string().min(1),
  /** Numbers and labels behind the finding, as strings. */
  facts: z.record(z.string(), z.string()),
});
export type RuleResult = z.infer<typeof RuleResultSchema>;

/**
 * The one-word answer `check_compliance` gives the agent (AI_AGENT.md §3).
 *
 *  - `NOTHING_TO_CHECK` — no subject existed, so no rule ran. Not a pass:
 *    there were no PO drafts to judge.
 *  - `PASS` / `PASS_WITH_WARNINGS` — nothing is in the way.
 *  - `NEEDS_EXCEPTION` — everything still failing can go through G2.
 *  - `BLOCKED` — at least one finding no exception can waive. The agent
 *    reallocates or substitutes; asking for an approval will not help.
 */
export const ComplianceVerdictSchema = z.enum([
  'PASS',
  'PASS_WITH_WARNINGS',
  'NEEDS_EXCEPTION',
  'BLOCKED',
  'NOTHING_TO_CHECK',
]);
export type ComplianceVerdict = z.infer<typeof ComplianceVerdictSchema>;

/** How many results landed on each outcome, so the card needs no counting. */
export const RuleOutcomeCountsSchema = z.strictObject({
  PASS: z.number().int().min(0),
  WARN: z.number().int().min(0),
  HOLD: z.number().int().min(0),
  BLOCK: z.number().int().min(0),
  REJECT: z.number().int().min(0),
});
export type RuleOutcomeCounts = z.infer<typeof RuleOutcomeCountsSchema>;

/** What the tool returns: the verdict, the tally, and the findings that matter. */
export const ComplianceSummarySchema = z.strictObject({
  verdict: ComplianceVerdictSchema,
  counts: RuleOutcomeCountsSchema,
  /** How many results the engine produced, before the findings list was cut. */
  resultCount: z.number().int().min(0),
  /** The non-PASS results, capped at the tool row limit. */
  findings: z.array(RuleResultSchema),
  truncated: z.boolean(),
});
export type ComplianceSummary = z.infer<typeof ComplianceSummarySchema>;

/** A G2 exception the loader found APPROVED for this run's period. */
export const ApprovedExceptionSchema = z.strictObject({
  rule: RuleCodeSchema,
  subject: RuleSubjectSchema,
  approvalId: z.string().min(1),
});
export type ApprovedException = z.infer<typeof ApprovedExceptionSchema>;

/**
 * The subject's fields in a fixed order, so two subjects can be compared and
 * sorted without depending on key insertion order.
 */
const SUBJECT_FIELDS = [
  'poDraftId',
  'lineId',
  'supplierId',
  'ingredientCode',
  'invoiceId',
  'serviceDate',
] as const satisfies readonly (keyof RuleSubject)[];

/**
 * A canonical string for a subject: `poDraftId=po-1|lineId=l-1|…`, absent
 * fields written as empty.
 *
 * One function serves two jobs that must agree. It is the sort key that makes
 * `evaluateCompliance` deterministic, and it is how a G2 exception is matched
 * to a finding. If matching and sorting disagreed about what "the same
 * subject" means, an exception could land on a neighbouring result.
 *
 * Built from a fixed field list rather than `Object.keys`, because an object
 * literal written in another order is still the same subject.
 */
export function ruleSubjectKey(subject: RuleSubject): string {
  return SUBJECT_FIELDS.map((field) => `${field}=${subject[field] ?? ''}`).join('|');
}

/** Whether two subjects name the same thing (used to match a G2 exception). */
export function isSameRuleSubject(left: RuleSubject, right: RuleSubject): boolean {
  return ruleSubjectKey(left) === ruleSubjectKey(right);
}
