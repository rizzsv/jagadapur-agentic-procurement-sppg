import { describe, expect, it } from '@jest/globals';

import { RuleConfigError } from './errors.js';
import { INITIAL_RULE_PARAMS } from './initial-rule-config.js';
import { parseRuleParams, serializeRuleParams, type RuleParamsJson } from './rule-params.js';

/**
 * T-26 §2: `params` is validated on every read and a bad row throws. These
 * tests are what make "no silent default" checkable — every case below would
 * otherwise reach the rule engine as a plausible-looking number.
 */

function paramsWith(overrides: Partial<RuleParamsJson>): unknown {
  return { ...INITIAL_RULE_PARAMS, ...overrides };
}

describe('parseRuleParams', () => {
  it('should accept the seeded version 1 parameters', () => {
    const params = parseRuleParams(INITIAL_RULE_PARAMS, 1);

    expect(params.minSuppliers).toBe(15);
    expect(params.maxSupplierShare).toBe(0.2);
    expect(params.localSupplierTarget).toBe(0.5);
    expect(params.invoiceTolerance).toBe(0.02);
    expect(params.maxPortionsPerDay).toBe(3000);
    expect(params.maxOperationalPerPortion).toBe(3000n);
    expect(params.ingredientBudgetPerPortion.kelompokA).toBe(8000n);
    expect(params.ingredientBudgetPerPortion.kelompokB).toBe(10_000n);
    expect(params.forbiddenItems).toStrictEqual(['Minyakita', 'LPG 3 kg', 'beras SPHP']);
    expect(params.mandatoryPortalItems).toStrictEqual([
      'beras',
      'minyak',
      'ayam',
      'telur',
      'sapi',
      'ikan',
      'susu',
    ]);
  });

  it('should throw RuleConfigError with the version in the message when a field is missing', () => {
    const { minSuppliers: _minSuppliers, ...withoutMinSuppliers } = INITIAL_RULE_PARAMS;

    expect(() => parseRuleParams(withoutMinSuppliers, 7)).toThrow(RuleConfigError);
    expect(() => parseRuleParams(withoutMinSuppliers, 7)).toThrow(/versi 7/);
    expect(() => parseRuleParams(withoutMinSuppliers, 7)).toThrow(/minSuppliers/);
  });

  it('should carry the code RULE_PARAMS_INVALID', () => {
    try {
      parseRuleParams({});
      throw new Error('parseRuleParams menerima objek kosong');
    } catch (error) {
      expect(error).toBeInstanceOf(RuleConfigError);
      expect((error as RuleConfigError).code).toBe('RULE_PARAMS_INVALID');
    }
  });

  it('should reject a percentage above 1, which is a percent figure not a decimal', () => {
    expect(() => parseRuleParams(paramsWith({ maxSupplierShare: 20 }))).toThrow(/maxSupplierShare/);
    expect(() => parseRuleParams(paramsWith({ localSupplierTarget: 1.5 }))).toThrow(
      /localSupplierTarget/,
    );
  });

  it('should reject a negative percentage', () => {
    expect(() => parseRuleParams(paramsWith({ invoiceTolerance: -0.02 }))).toThrow(
      /invoiceTolerance/,
    );
  });

  it('should reject a percentage finer than one basis point', () => {
    expect(() => parseRuleParams(paramsWith({ maxSupplierShare: 0.200_05 }))).toThrow(
      /maxSupplierShare/,
    );
  });

  it('should reject negative money', () => {
    expect(() => parseRuleParams(paramsWith({ maxOperationalPerPortion: '-3000' }))).toThrow(
      /maxOperationalPerPortion/,
    );
    expect(() =>
      parseRuleParams(
        paramsWith({ ingredientBudgetPerPortion: { kelompokA: '-8000', kelompokB: '10000' } }),
      ),
    ).toThrow(/kelompokA/);
  });

  it('should reject money sent as a JSON number rather than a bigint string', () => {
    expect(() => parseRuleParams(paramsWith({ maxOperationalPerPortion: 3000 as never }))).toThrow(
      /maxOperationalPerPortion/,
    );
  });

  it('should reject money with a decimal part: rupiah has none', () => {
    expect(() => parseRuleParams(paramsWith({ maxOperationalPerPortion: '3000.50' }))).toThrow(
      /maxOperationalPerPortion/,
    );
  });

  it('should reject a fractional count of suppliers or portions', () => {
    expect(() => parseRuleParams(paramsWith({ minSuppliers: 15.5 }))).toThrow(/minSuppliers/);
    expect(() => parseRuleParams(paramsWith({ maxPortionsPerDay: 0 }))).toThrow(
      /maxPortionsPerDay/,
    );
  });

  it('should reject an empty R4 or R9 list, which would disable the rule silently', () => {
    expect(() => parseRuleParams(paramsWith({ forbiddenItems: [] }))).toThrow(/forbiddenItems/);
    expect(() => parseRuleParams(paramsWith({ mandatoryPortalItems: [] }))).toThrow(
      /mandatoryPortalItems/,
    );
  });

  it('should reject an unknown field, so a renamed parameter is not ignored', () => {
    expect(() => parseRuleParams({ ...INITIAL_RULE_PARAMS, maxSupplierShar: 0.2 })).toThrow(
      RuleConfigError,
    );
  });

  it('should reject a non-object', () => {
    expect(() => parseRuleParams(null)).toThrow(RuleConfigError);
    expect(() => parseRuleParams('{}')).toThrow(RuleConfigError);
  });

  it('should round-trip through JSON with money as a string', () => {
    const json = serializeRuleParams(parseRuleParams(INITIAL_RULE_PARAMS));

    expect(json).toStrictEqual(INITIAL_RULE_PARAMS);
    expect(json.maxOperationalPerPortion).toBe('3000');
    expect(JSON.stringify(json)).toContain('"maxOperationalPerPortion":"3000"');
  });
});
