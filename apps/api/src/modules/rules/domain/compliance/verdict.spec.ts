/**
 * The verdict (T-29 decision 6).
 *
 * Each of the five verdicts has its own test, built from findings rather than
 * from a whole input: the verdict's job is to reduce a list of outcomes, and
 * constructing that list directly is what makes "BLOCKED outranks
 * NEEDS_EXCEPTION" readable as a test.
 */

import { describe, expect, it } from '@jest/globals';
import type { RuleCode, RuleOutcome, RuleResult } from '@dapurjaga/shared';

import { RULE_EXCEPTION_ALLOWED } from './result-builder.js';
import { summarizeCompliance } from './verdict.js';

function finding(
  rule: RuleCode,
  outcome: RuleOutcome,
  code: string,
  excepted = false,
): RuleResult {
  return {
    rule,
    outcome,
    exceptionAllowed: RULE_EXCEPTION_ALLOWED[rule],
    excepted,
    subject: { poDraftId: 'po-1' },
    code,
    facts: {},
  };
}

describe('summarizeCompliance', () => {
  it('should answer NOTHING_TO_CHECK when no rule had a subject to judge', () => {
    const summary = summarizeCompliance([]);

    expect(summary.verdict).toBe('NOTHING_TO_CHECK');
    expect(summary.resultCount).toBe(0);
    expect(summary.findings).toStrictEqual([]);
    expect(summary.counts).toStrictEqual({ PASS: 0, WARN: 0, HOLD: 0, BLOCK: 0, REJECT: 0 });
  });

  it('should answer PASS when every rule passed', () => {
    const summary = summarizeCompliance([
      finding('R1', 'PASS', 'PRICE_WITHIN_REFERENCE'),
      finding('R10', 'PASS', 'PORTIONS_WITHIN_CAP'),
    ]);

    expect(summary.verdict).toBe('PASS');
    expect(summary.counts.PASS).toBe(2);
    expect(summary.findings).toStrictEqual([]);
  });

  it('should answer PASS_WITH_WARNINGS when the only failures are warnings', () => {
    const summary = summarizeCompliance([
      finding('R1', 'PASS', 'PRICE_WITHIN_REFERENCE'),
      finding('R3', 'WARN', 'LOCAL_SHARE_BELOW_TARGET'),
      finding('R6', 'WARN', 'OPERATIONAL_ABOVE_CAP'),
    ]);

    expect(summary.verdict).toBe('PASS_WITH_WARNINGS');
    expect(summary.counts).toMatchObject({ PASS: 1, WARN: 2 });
    expect(summary.findings).toHaveLength(2);
  });

  it('should answer PASS_WITH_WARNINGS when every blocking finding is already excepted', () => {
    const summary = summarizeCompliance([
      finding('R1', 'BLOCK', 'PRICE_ABOVE_HAP', true),
      finding('R7', 'HOLD', 'INVOICE_ABOVE_RECEIPT', true),
    ]);

    expect(summary.verdict).toBe('PASS_WITH_WARNINGS');
    // Still reported, never removed: the card has to show what was waived.
    expect(summary.findings).toHaveLength(2);
    expect(summary.findings.every((result) => result.excepted)).toBe(true);
  });

  it('should answer NEEDS_EXCEPTION when every remaining failure can go through G2', () => {
    const summary = summarizeCompliance([
      finding('R1', 'BLOCK', 'PRICE_ABOVE_HAP'),
      finding('R5', 'BLOCK', 'INGREDIENT_COST_ABOVE_BUDGET'),
      finding('R3', 'WARN', 'LOCAL_SHARE_BELOW_TARGET'),
    ]);

    expect(summary.verdict).toBe('NEEDS_EXCEPTION');
    expect(summary.counts).toMatchObject({ BLOCK: 2, WARN: 1 });
  });

  it('should answer BLOCKED when a finding no exception can waive is present', () => {
    const summary = summarizeCompliance([finding('R4', 'REJECT', 'FORBIDDEN_ITEM')]);

    expect(summary.verdict).toBe('BLOCKED');
  });

  it('should answer BLOCKED when R2 holds, because reallocation is the only fix', () => {
    const summary = summarizeCompliance([finding('R2', 'HOLD', 'TOO_FEW_SUPPLIERS')]);

    expect(summary.verdict).toBe('BLOCKED');
  });

  it('should answer BLOCKED rather than NEEDS_EXCEPTION when both kinds of failure are present', () => {
    const summary = summarizeCompliance([
      finding('R1', 'BLOCK', 'PRICE_ABOVE_HAP'),
      finding('R9', 'BLOCK', 'PORTAL_CHANNEL_REQUIRED'),
    ]);

    // An approval card for a decision that cannot be carried out is worse than
    // no card: the agent must re-source the line first.
    expect(summary.verdict).toBe('BLOCKED');
  });

  it('should list only the non-PASS results when passes outnumber failures', () => {
    const summary = summarizeCompliance([
      finding('R1', 'PASS', 'PRICE_WITHIN_REFERENCE'),
      finding('R1', 'BLOCK', 'PRICE_ABOVE_HAP'),
      finding('R1', 'PASS', 'PRICE_WITHIN_REFERENCE'),
    ]);

    expect(summary.resultCount).toBe(3);
    expect(summary.findings).toHaveLength(1);
    expect(summary.findings[0]?.code).toBe('PRICE_ABOVE_HAP');
    expect(summary.truncated).toBe(false);
  });

  it('should cut the findings list and say so when it exceeds the limit', () => {
    const results = Array.from({ length: 4 }, (_unused, index) =>
      finding('R1', 'BLOCK', `PRICE_ABOVE_HAP_${String(index)}`),
    );

    const summary = summarizeCompliance(results, 2);

    expect(summary.findings).toHaveLength(2);
    expect(summary.truncated).toBe(true);
    // The verdict and the counts are computed over every result, so a cut list
    // never changes the answer.
    expect(summary.verdict).toBe('NEEDS_EXCEPTION');
    expect(summary.counts.BLOCK).toBe(4);
    expect(summary.resultCount).toBe(4);
  });
});
