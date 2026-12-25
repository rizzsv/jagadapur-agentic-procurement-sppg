import { describe, expect, it } from '@jest/globals';

import { DemoClock } from '../../../config/demo-clock.js';
import type { RulesService } from '../../rules/rules.service.js';
import { recordedAtOf } from '../../tools/domain/context.js';

import { RunContexts } from './run-contexts.js';

const STARTED_AT = new Date('2026-12-25T03:41:00.000Z');
const SCOPE = { sppgId: 'sppg-1', periodId: 'periode-4' };

function contextsWith(demoAsOf: string | undefined): RunContexts {
  const rules = { getActive: () => Promise.resolve({ version: 3 }) } as unknown as RulesService;
  return new RunContexts(rules, new DemoClock(demoAsOf, () => STARTED_AT));
}

describe('RunContexts', () => {
  it('should put the run on the demo day and its audit events on the real one', async () => {
    const context = await contextsWith('2027-01-04').open(SCOPE, STARTED_AT);

    expect(context.asOf.toISOString()).toBe('2027-01-04T03:00:00.000Z');
    expect(recordedAtOf({ ...context, runId: 'run-1' })).toEqual(STARTED_AT);
    expect(context.ruleConfigVersion).toBe(3);
  });

  it('should use one real instant for both without DEMO_AS_OF', async () => {
    const context = await contextsWith(undefined).open(SCOPE, STARTED_AT);

    expect(context.asOf).toEqual(STARTED_AT);
    expect(context.recordedAt).toEqual(STARTED_AT);
  });

  it('should put a run back on the same demo day when it resumes', () => {
    const run = { ...SCOPE, runId: 'run-1', startedAt: STARTED_AT, ruleConfigVersion: 2 };

    expect(contextsWith('2027-01-04').reopen(run)).toEqual({
      ...SCOPE,
      runId: 'run-1',
      asOf: new Date('2027-01-04T03:00:00.000Z'),
      recordedAt: STARTED_AT,
      ruleConfigVersion: 2,
    });
  });
});
