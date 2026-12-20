import { describe, expect, it } from '@jest/globals';

import { ConfigService } from '../../config/config.service.js';
import type { Env } from '../../config/env.schema.js';

import { DashboardClock } from './dashboard.clock.js';

function clockWith(demoAsOf: string | undefined): DashboardClock {
  return new DashboardClock(new ConfigService({ DEMO_AS_OF: demoAsOf } as unknown as Env));
}

describe('DashboardClock', () => {
  it('should use the real clock when DEMO_AS_OF is unset', () => {
    const before = Date.now();
    const now = clockWith(undefined).now().getTime();

    expect(now).toBeGreaterThanOrEqual(before);
    expect(now).toBeLessThanOrEqual(Date.now());
  });

  it('should pin today to DEMO_AS_OF when it is set', () => {
    // The whole reason it exists: the demo data cooks in January 2027, so on
    // any real today the active period is wholly in the future and the first
    // screen a judge opens would say "no service date left".
    expect(clockWith('2027-01-03').now().toISOString()).toBe('2027-01-03T05:00:00.000Z');
  });

  it('should return the same instant every time, so a render is reproducible', () => {
    const clock = clockWith('2027-01-03');

    expect(clock.now().toISOString()).toBe(clock.now().toISOString());
  });
});
