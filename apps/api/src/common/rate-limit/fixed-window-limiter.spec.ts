import { describe, expect, it } from '@jest/globals';

import { FixedWindowLimiter } from './fixed-window-limiter.js';

describe('FixedWindowLimiter', () => {
  function limiterAt(limit: number) {
    let now = 1_000;
    return {
      limiter: new FixedWindowLimiter(limit, 60_000, () => now),
      advance: (ms: number) => {
        now += ms;
      },
    };
  }

  it('should pass up to the limit and refuse the next call with the time left', () => {
    const { limiter, advance } = limiterAt(2);

    expect(limiter.take('a')).toBeNull();
    advance(10_000);
    expect(limiter.take('a')).toBeNull();
    expect(limiter.take('a')).toBe(50_000);
  });

  it('should open again when the window ends, not later for having been refused', () => {
    const { limiter, advance } = limiterAt(1);

    limiter.take('a');
    advance(59_999);
    expect(limiter.take('a')).toBe(1);
    advance(1);
    expect(limiter.take('a')).toBeNull();
    expect(limiter.take('a')).toBe(60_000);
  });

  it('should pass one more call for one given back, and never more than the limit', () => {
    const { limiter } = limiterAt(1);

    limiter.giveBack('a');
    limiter.take('a');
    limiter.giveBack('a');
    limiter.giveBack('a');

    expect(limiter.take('a')).toBeNull();
    expect(limiter.take('a')).not.toBeNull();
  });

  it('should count each key by itself', () => {
    const { limiter } = limiterAt(1);

    limiter.take('a');
    expect(limiter.take('a')).not.toBeNull();
    expect(limiter.take('b')).toBeNull();
  });

  it('should forget the oldest key rather than grow without end', () => {
    const { limiter } = limiterAt(1);

    for (let index = 0; index < 10_001; index += 1) {
      limiter.take(`alamat-${String(index)}`);
    }

    expect(limiter.take('alamat-1')).not.toBeNull();
    expect(limiter.take('alamat-0')).toBeNull();
  });
});
