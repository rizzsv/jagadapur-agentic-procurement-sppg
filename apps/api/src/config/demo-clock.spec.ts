import { describe, expect, it } from '@jest/globals';

import { DemoClock } from './demo-clock.js';

const HOUR_MS = 3_600_000;

/** A clock whose real time the test moves by hand. */
function clockAt(demoAsOf: string | undefined, realStart = '2026-12-25T03:41:00.000Z') {
  let real = new Date(realStart);
  const clock = new DemoClock(demoAsOf, () => real);
  return {
    clock,
    advance: (ms: number) => {
      real = new Date(real.getTime() + ms);
    },
  };
}

describe('DemoClock', () => {
  it('should be the real clock when DEMO_AS_OF is unset', () => {
    const { clock, advance } = clockAt(undefined);

    expect(clock.now().toISOString()).toBe('2026-12-25T03:41:00.000Z');
    advance(HOUR_MS);
    expect(clock.now().toISOString()).toBe('2026-12-25T04:41:00.000Z');
  });

  it('should start at 10.00 WIB on DEMO_AS_OF, whatever the real time', () => {
    expect(clockAt('2027-01-04').clock.now().toISOString()).toBe('2027-01-04T03:00:00.000Z');
    expect(clockAt('2027-01-04', '2027-06-30T20:00:00.000Z').clock.now().toISOString()).toBe(
      '2027-01-04T03:00:00.000Z',
    );
  });

  it('should move forward with the time that has passed', () => {
    const { clock, advance } = clockAt('2027-01-04');

    advance(90_000);

    expect(clock.now().toISOString()).toBe('2027-01-04T03:01:30.000Z');
  });

  it('should never leave the day, however long the process lives', () => {
    const { clock, advance } = clockAt('2027-01-04');

    advance(72 * HOUR_MS);

    // 23:59:59.999 WIB, still 4 January in Jakarta.
    expect(clock.now().toISOString()).toBe('2027-01-04T16:59:59.999Z');
  });

  it('should read an instant from before the process started as the start of the demo day', () => {
    // A run resumed by a later process: its real `startedAt` is older.
    const { clock } = clockAt('2027-01-04');

    expect(clock.at(new Date('2026-12-24T00:00:00.000Z')).toISOString()).toBe(
      '2027-01-04T03:00:00.000Z',
    );
  });

  it('should leave a real instant alone when DEMO_AS_OF is unset', () => {
    const instant = new Date('2026-12-24T00:00:00.000Z');

    expect(clockAt(undefined).clock.at(instant)).toEqual(instant);
  });

  it('should say which clock is in use', () => {
    expect(clockAt('2027-01-04').clock.describe()).toBe('Jam demo: 2027-01-04 (DEMO_AS_OF)');
    expect(clockAt(undefined).clock.describe()).toBe('Jam demo: asli');
  });
});
