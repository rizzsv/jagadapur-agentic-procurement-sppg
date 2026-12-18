import { describe, expect, it } from '@jest/globals';

import { INITIAL_RULE_PARAMS } from './domain/initial-rule-config.js';
import { parseRuleConfig } from './domain/rule-config.js';
import { RulesController } from './rules.controller.js';
import type { RulesService } from './rules.service.js';

/**
 * The controller is thin by rule (BACKEND.md §2.1), so this checks the one
 * thing it does: the response carries the version and serialises money as a
 * string, never a JSON number.
 */

describe('RulesController', () => {
  it('should return the active version with money as strings', async () => {
    const record = parseRuleConfig({
      version: 1,
      effectiveFrom: new Date('2026-12-01T00:00:00.000Z'),
      params: INITIAL_RULE_PARAMS,
      note: 'Nilai awal; [Asumsi] menunggu verifikasi OD-5',
    });
    const service = { getActive: () => Promise.resolve(record) } as unknown as RulesService;

    const response = await new RulesController(service).active();

    expect(response.version).toBe(1);
    expect(response.effectiveFrom).toBe('2026-12-01T00:00:00.000Z');
    expect(response.note).toBe('Nilai awal; [Asumsi] menunggu verifikasi OD-5');
    expect(response.params.maxOperationalPerPortion).toBe('3000');
    expect(JSON.stringify(response)).toContain('"kelompokA":"8000"');
  });
});
