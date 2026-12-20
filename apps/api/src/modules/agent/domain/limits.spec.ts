import { describe, expect, it } from '@jest/globals';

import { findLimitBreach, type RunLimits } from './limits.js';

/**
 * The two stops (AI_AGENT.md §2).
 *
 * Both are tested with the elapsed time handed in rather than slept through,
 * which is the point of injecting the clock: the five-minute limit is checked
 * in microseconds and the result does not depend on how loaded the machine is.
 */
const LIMITS: RunLimits = { maxToolCalls: 40, maxRunMs: 300_000 };

describe('batas run', () => {
  it('membiarkan run jalan selama di bawah kedua batas', () => {
    expect(findLimitBreach({ toolCallCount: 39, elapsedMs: 299_999 }, LIMITS)).toBeNull();
  });

  it('berhenti tepat di panggilan tool ke-40, bukan setelahnya', () => {
    const breach = findLimitBreach({ toolCallCount: 40, elapsedMs: 0 }, LIMITS);
    expect(breach?.limit).toBe('TOOL_CALLS');
    expect(breach?.reason).toContain('40');
  });

  it('berhenti saat lima menit tercapai', () => {
    const breach = findLimitBreach({ toolCallCount: 1, elapsedMs: 300_000 }, LIMITS);
    expect(breach?.limit).toBe('DURATION');
    expect(breach?.reason).toContain('300 detik');
  });

  it('menyebut batas panggilan lebih dulu kalau keduanya tercapai', () => {
    // Deliberate: the count is the limit the user can act on ("the goal was too
    // big"), while a timeout at the same moment is usually its consequence.
    expect(findLimitBreach({ toolCallCount: 40, elapsedMs: 600_000 }, LIMITS)?.limit).toBe(
      'TOOL_CALLS',
    );
  });

  it('memakai angka dari konfigurasi, bukan angka bawaan', () => {
    const tight: RunLimits = { maxToolCalls: 3, maxRunMs: 10_000 };
    expect(findLimitBreach({ toolCallCount: 2, elapsedMs: 0 }, tight)).toBeNull();
    expect(findLimitBreach({ toolCallCount: 3, elapsedMs: 0 }, tight)?.reason).toContain('3');
    expect(findLimitBreach({ toolCallCount: 0, elapsedMs: 10_000 }, tight)?.reason).toContain(
      '10 detik',
    );
  });

  it('tidak pernah menganggap run baru melewati batas', () => {
    expect(findLimitBreach({ toolCallCount: 0, elapsedMs: 0 }, LIMITS)).toBeNull();
  });
});
