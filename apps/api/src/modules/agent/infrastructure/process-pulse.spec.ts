import { describe, expect, it } from '@jest/globals';

import { ProcessPulse } from './process-pulse.js';

describe('ProcessPulse', () => {
  it('counts a frozen process, and not the ordinary lateness of a timer', () => {
    let now = 0;
    const pulse = new ProcessPulse(() => now);

    now += 1_500;
    expect(pulse.lostMs()).toBe(0);
    now += 600_000;
    expect(pulse.lostMs()).toBe(598_000);
    pulse.stop();
  });

  it('counts everything as lost once the process is told to stop', () => {
    const pulse = new ProcessPulse(() => 0);

    pulse.stop();

    expect(pulse.lostMs()).toBe(Number.POSITIVE_INFINITY);
  });
});
