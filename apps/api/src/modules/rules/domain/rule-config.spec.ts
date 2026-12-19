import { describe, expect, it } from '@jest/globals';

import { RuleConfigError } from './errors.js';
import { INITIAL_RULE_PARAMS } from './initial-rule-config.js';
import {
  parseRuleConfig,
  resolveActiveVersion,
  toRuleConfigView,
  type RuleConfigRow,
  type RuleConfigSummary,
} from './rule-config.js';

/**
 * T-26 §4: the active version is the highest version whose `effectiveFrom` has
 * passed. The clock is an argument here, which is the whole reason a staged
 * change and a locked run can both be tested without waiting for a date.
 */

const NOW = new Date('2026-12-19T03:00:00.000Z');

function summary(version: number, effectiveFrom: string): RuleConfigSummary {
  return { version, effectiveFrom: new Date(effectiveFrom) };
}

describe('resolveActiveVersion', () => {
  it('should pick the only version when one is effective', () => {
    const active = resolveActiveVersion([summary(1, '2026-12-01T00:00:00.000Z')], NOW);

    expect(active.version).toBe(1);
  });

  it('should pick the highest effective version, whatever order the rows arrive in', () => {
    const configs = [
      summary(2, '2026-12-15T00:00:00.000Z'),
      summary(1, '2026-12-01T00:00:00.000Z'),
      summary(3, '2026-12-18T00:00:00.000Z'),
    ];

    expect(resolveActiveVersion(configs, NOW).version).toBe(3);
    expect(resolveActiveVersion([...configs].reverse(), NOW).version).toBe(3);
  });

  it('should ignore a version whose effectiveFrom has not arrived yet', () => {
    const configs = [
      summary(1, '2026-12-01T00:00:00.000Z'),
      summary(2, '2027-01-01T00:00:00.000Z'),
    ];

    expect(resolveActiveVersion(configs, NOW).version).toBe(1);
  });

  it('should take a version effective exactly at the given instant', () => {
    const configs = [summary(1, '2026-12-01T00:00:00.000Z'), summary(2, NOW.toISOString())];

    expect(resolveActiveVersion(configs, NOW).version).toBe(2);
  });

  it('should prefer the higher version when two share an effectiveFrom', () => {
    const configs = [
      summary(4, '2026-12-10T00:00:00.000Z'),
      summary(5, '2026-12-10T00:00:00.000Z'),
    ];

    expect(resolveActiveVersion(configs, NOW).version).toBe(5);
  });

  it('should throw RULE_CONFIG_NOT_FOUND when nothing is effective yet', () => {
    expect(() => resolveActiveVersion([summary(1, '2027-01-01T00:00:00.000Z')], NOW)).toThrow(
      RuleConfigError,
    );

    try {
      resolveActiveVersion([summary(1, '2027-01-01T00:00:00.000Z')], NOW);
      throw new Error('resolveActiveVersion menerima daftar tanpa versi berlaku');
    } catch (error) {
      expect((error as RuleConfigError).code).toBe('RULE_CONFIG_NOT_FOUND');
    }
  });

  it('should throw when there is no version at all', () => {
    expect(() => resolveActiveVersion([], NOW)).toThrow(/Tidak ada versi parameter aturan/);
  });
});

describe('parseRuleConfig', () => {
  const row: RuleConfigRow = {
    version: 1,
    effectiveFrom: new Date('2026-12-01T00:00:00.000Z'),
    params: INITIAL_RULE_PARAMS,
    note: 'Nilai awal; [Asumsi] menunggu verifikasi OD-5',
  };

  it('should validate params and keep money as bigint', () => {
    const record = parseRuleConfig(row);

    expect(record.version).toBe(1);
    expect(record.params.maxOperationalPerPortion).toBe(3000n);
    expect(record.note).toBe('Nilai awal; [Asumsi] menunggu verifikasi OD-5');
  });

  it('should throw naming the version when params are invalid', () => {
    expect(() => parseRuleConfig({ ...row, version: 9, params: { minSuppliers: 15 } })).toThrow(
      /versi 9/,
    );
  });

  it('should render an API view with an ISO date and money as strings', () => {
    const view = toRuleConfigView(parseRuleConfig(row));

    expect(view).toStrictEqual({
      version: 1,
      effectiveFrom: '2026-12-01T00:00:00.000Z',
      note: 'Nilai awal; [Asumsi] menunggu verifikasi OD-5',
      params: INITIAL_RULE_PARAMS,
    });
  });
});
