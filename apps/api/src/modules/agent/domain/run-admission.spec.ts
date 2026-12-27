import { describe, expect, it } from '@jest/globals';

import {
  aliveSince,
  findAdmissionRefusal,
  windowStart,
  type RunAdmissionLimits,
} from './run-admission.js';

const NOW = new Date('2027-01-07T03:00:00.000Z');
const LIMITS: RunAdmissionLimits = {
  maxConcurrentRuns: 2,
  maxNewRuns: 3,
  newRunsWindowMs: 6 * 3_600_000,
  maxRunMs: 300_000,
};

const minutesAgo = (minutes: number): Date => new Date(NOW.getTime() - minutes * 60_000);

describe('findAdmissionRefusal', () => {
  it('should admit a run below both limits', () => {
    const load = { activeRuns: 1, recentStarts: [minutesAgo(1), minutesAgo(2)] };

    expect(findAdmissionRefusal(load, LIMITS, NOW)).toBeNull();
  });

  it('should refuse once as many runs are working as may', () => {
    const refusal = findAdmissionRefusal({ activeRuns: 2, recentStarts: [] }, LIMITS, NOW);

    expect(refusal).toContain('sedang mengerjakan 2 run');
  });

  it('should refuse at the window limit and say when its oldest run leaves', () => {
    const recentStarts = [minutesAgo(1), minutesAgo(100), minutesAgo(275)];

    expect(findAdmissionRefusal({ activeRuns: 0, recentStarts }, LIMITS, NOW)).toBe(
      'Batas 3 run baru per 6 jam untuk semua pengunjung demo sudah tercapai. Coba lagi dalam 1 jam 25 menit.',
    );
  });

  it('should never promise a wait of zero minutes', () => {
    const recentStarts = [
      minutesAgo(1),
      minutesAgo(2),
      new Date(windowStart(NOW, LIMITS).getTime() + 1),
    ];

    expect(findAdmissionRefusal({ activeRuns: 0, recentStarts }, LIMITS, NOW)).toContain(
      'dalam 1 menit',
    );
  });
});

describe('aliveSince', () => {
  it('should leave a run its whole time limit and a minute before calling it dead', () => {
    expect(aliveSince(NOW, LIMITS)).toEqual(minutesAgo(6));
  });
});
