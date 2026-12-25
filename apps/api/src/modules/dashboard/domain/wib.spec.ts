import { describe, expect, it } from '@jest/globals';

import { wibDateOf, WIB_OFFSET_MS } from './wib.js';

describe('wibDateOf', () => {
  it('should read 07:00 WIB as that day', () => {
    // 00:00 UTC is 07:00 in Jakarta, so the Indonesian day has begun.
    expect(wibDateOf(new Date('2027-01-04T00:00:00.000Z'))).toBe('2027-01-04');
  });

  it('should read the last UTC hours of a day as the next WIB day', () => {
    // 17:00 UTC is midnight in Jakarta. This is the seven-hour window where
    // slicing the UTC timestamp gives the wrong day.
    expect(wibDateOf(new Date('2027-01-04T17:00:00.000Z'))).toBe('2027-01-05');
  });

  it('should read one minute before the WIB midnight as the earlier day', () => {
    expect(wibDateOf(new Date('2027-01-04T16:59:00.000Z'))).toBe('2027-01-04');
  });

  it('should cross a month boundary', () => {
    expect(wibDateOf(new Date('2026-12-31T17:00:00.000Z'))).toBe('2027-01-01');
  });

  it('should offset by exactly seven hours', () => {
    expect(WIB_OFFSET_MS).toBe(25_200_000);
  });
});
