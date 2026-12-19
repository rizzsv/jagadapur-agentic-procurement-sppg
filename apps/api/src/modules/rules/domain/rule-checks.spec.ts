import { describe, expect, it } from '@jest/globals';

import { INITIAL_RULE_PARAMS } from './initial-rule-config.js';
import { parseRuleParams, type RuleParams } from './rule-params.js';
import {
  exceedsSupplierShareCap,
  isWithinInvoiceTolerance,
  shareToBasisPoints,
} from './rule-checks.js';

/**
 * The R2 cap and the R7 tolerance come from the stored parameters, not from a
 * constant: changing either is a new `RuleConfig` version. The cap of 20% and
 * the tolerance of 2% are both **[Asumsi]** (OD-5), which is exactly why no
 * code may hardcode them.
 */

const params: RuleParams = parseRuleParams(INITIAL_RULE_PARAMS, 1);

function withShare(maxSupplierShare: number): RuleParams {
  return parseRuleParams({ ...INITIAL_RULE_PARAMS, maxSupplierShare }, 1);
}

describe('shareToBasisPoints', () => {
  it('should convert a decimal share to basis points', () => {
    expect(shareToBasisPoints(0.2)).toBe(2000n);
    expect(shareToBasisPoints(0.5)).toBe(5000n);
    expect(shareToBasisPoints(0.02)).toBe(200n);
    expect(shareToBasisPoints(0)).toBe(0n);
    expect(shareToBasisPoints(1)).toBe(10_000n);
  });

  it('should not drift on shares that float cannot hold exactly', () => {
    expect(shareToBasisPoints(0.07)).toBe(700n);
    expect(shareToBasisPoints(0.29)).toBe(2900n);
  });
});

describe('exceedsSupplierShareCap', () => {
  it('should allow a share exactly at the configured cap', () => {
    expect(exceedsSupplierShareCap(5_522_400n, 27_612_000n, params)).toBe(false);
  });

  it('should flag a share one rupiah over the configured cap', () => {
    expect(exceedsSupplierShareCap(5_522_401n, 27_612_000n, params)).toBe(true);
  });

  it('should follow the parameter rather than a hardcoded 20%', () => {
    const part = 8_283_600n;
    const total = 27_612_000n;

    expect(exceedsSupplierShareCap(part, total, params)).toBe(true);
    expect(exceedsSupplierShareCap(part, total, withShare(0.3))).toBe(false);
    expect(exceedsSupplierShareCap(part, total, withShare(0.1))).toBe(true);
  });

  it('should treat a zero cap as "no share allowed" and a full cap as "any share"', () => {
    expect(exceedsSupplierShareCap(1n, 27_612_000n, withShare(0))).toBe(true);
    expect(exceedsSupplierShareCap(27_612_000n, 27_612_000n, withShare(1))).toBe(false);
  });

  it('should not flag anything when the period has no spend yet', () => {
    expect(exceedsSupplierShareCap(0n, 0n, params)).toBe(false);
  });
});

describe('isWithinInvoiceTolerance', () => {
  it('should accept a difference inside the configured tolerance', () => {
    expect(isWithinInvoiceTolerance(1_000_000n, 1_020_000n, params)).toBe(true);
  });

  it('should reject a difference beyond the configured tolerance', () => {
    expect(isWithinInvoiceTolerance(1_000_000n, 1_020_001n, params)).toBe(false);
  });

  it('should follow the parameter rather than a hardcoded 2%', () => {
    const wider = parseRuleParams({ ...INITIAL_RULE_PARAMS, invoiceTolerance: 0.05 }, 1);

    expect(isWithinInvoiceTolerance(1_000_000n, 1_040_000n, params)).toBe(false);
    expect(isWithinInvoiceTolerance(1_000_000n, 1_040_000n, wider)).toBe(true);
  });
});
