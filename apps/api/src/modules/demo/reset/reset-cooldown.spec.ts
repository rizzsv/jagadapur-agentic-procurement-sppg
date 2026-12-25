import { describe, expect, it } from '@jest/globals';
import { HttpException } from '@nestjs/common';

import { ResetCooldown } from './reset-cooldown.js';

describe('ResetCooldown', () => {
  function cooldownAt(start: number) {
    let now = start;
    return {
      cooldown: new ResetCooldown(() => now),
      advance: (ms: number) => {
        now += ms;
      },
    };
  }

  it('should let one reset through every thirty seconds', () => {
    const { cooldown, advance } = cooldownAt(1_000);

    cooldown.claim();
    advance(29_999);
    expect(() => {
      cooldown.claim();
    }).toThrow(HttpException);
    advance(1);
    expect(() => {
      cooldown.claim();
    }).not.toThrow();
  });

  it('should not let a refused request push the next one further away', () => {
    const { cooldown, advance } = cooldownAt(1_000);

    cooldown.claim();
    advance(20_000);
    expect(() => {
      cooldown.claim();
    }).toThrow('10 detik');
    advance(10_000);
    expect(() => {
      cooldown.claim();
    }).not.toThrow();
  });
});
