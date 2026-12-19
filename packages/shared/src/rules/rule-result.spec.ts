/**
 * The canonical subject key (T-29).
 *
 * One function is both the sort key and the equality test for a G2 exception,
 * so these tests pin that the two cannot disagree: a subject written in another
 * field order is the same subject, and a subject missing a field is not.
 */

import { describe, expect, it } from 'vitest';

import {
  ComplianceSummarySchema,
  isSameRuleSubject,
  RuleResultSchema,
  ruleSubjectKey,
  type RuleSubject,
} from './rule-result.js';

describe('ruleSubjectKey', () => {
  it('should produce the same key when the fields are written in another order', () => {
    const left: RuleSubject = { lineId: 'l-1', poDraftId: 'po-1' };
    const right: RuleSubject = { poDraftId: 'po-1', lineId: 'l-1' };

    expect(ruleSubjectKey(left)).toBe(ruleSubjectKey(right));
    expect(isSameRuleSubject(left, right)).toBe(true);
  });

  it('should name every field so an absent one is visible in the key', () => {
    expect(ruleSubjectKey({ supplierId: 'sup-01' })).toBe(
      'poDraftId=|lineId=|supplierId=sup-01|ingredientCode=|invoiceId=|serviceDate=',
    );
  });

  it('should treat a subject with an extra field as a different subject', () => {
    expect(
      isSameRuleSubject({ poDraftId: 'po-1' }, { poDraftId: 'po-1', lineId: 'l-1' }),
    ).toBe(false);
  });

  it('should treat the empty subject as equal to itself', () => {
    expect(isSameRuleSubject({}, {})).toBe(true);
  });
});

describe('RuleResultSchema', () => {
  it('should accept a well-formed result when every field is present', () => {
    const parsed = RuleResultSchema.parse({
      rule: 'R1',
      outcome: 'BLOCK',
      exceptionAllowed: true,
      excepted: false,
      subject: { poDraftId: 'po-1', lineId: 'l-1' },
      code: 'PRICE_ABOVE_HAP',
      facts: { unitPriceRupiah: '35500', referencePriceRupiah: '32000' },
    });

    expect(parsed.rule).toBe('R1');
  });

  it('should refuse a numeric fact, because money never crosses as a number', () => {
    expect(() =>
      RuleResultSchema.parse({
        rule: 'R1',
        outcome: 'BLOCK',
        exceptionAllowed: true,
        excepted: false,
        subject: {},
        code: 'PRICE_ABOVE_HAP',
        facts: { unitPriceRupiah: 35_500 },
      }),
    ).toThrow();
  });

  it('should refuse an unknown rule code', () => {
    expect(() =>
      RuleResultSchema.parse({
        rule: 'R11',
        outcome: 'BLOCK',
        exceptionAllowed: true,
        excepted: false,
        subject: {},
        code: 'X',
        facts: {},
      }),
    ).toThrow();
  });

  it('should refuse an unknown subject field, so a typo is an error not a no-op', () => {
    expect(() =>
      RuleResultSchema.parse({
        rule: 'R1',
        outcome: 'PASS',
        exceptionAllowed: true,
        excepted: false,
        subject: { poDraftID: 'po-1' },
        code: 'PRICE_WITHIN_REFERENCE',
        facts: {},
      }),
    ).toThrow();
  });
});

describe('ComplianceSummarySchema', () => {
  it('should accept the shape check_compliance returns', () => {
    const parsed = ComplianceSummarySchema.parse({
      verdict: 'NOTHING_TO_CHECK',
      counts: { PASS: 0, WARN: 0, HOLD: 0, BLOCK: 0, REJECT: 0 },
      resultCount: 0,
      findings: [],
      truncated: false,
    });

    expect(parsed.verdict).toBe('NOTHING_TO_CHECK');
  });

  it('should refuse a verdict outside the five', () => {
    expect(() =>
      ComplianceSummarySchema.parse({
        verdict: 'MAYBE',
        counts: { PASS: 0, WARN: 0, HOLD: 0, BLOCK: 0, REJECT: 0 },
        resultCount: 0,
        findings: [],
        truncated: false,
      }),
    ).toThrow();
  });
});
