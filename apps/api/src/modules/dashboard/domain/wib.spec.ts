import { describe, expect, it } from '@jest/globals';

import { middayWibAsUtc, wibDateOf, WIB_OFFSET_MS } from './wib.js';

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

describe('middayWibAsUtc', () => {
  it('should land inside the day it names', () => {
    const instant = middayWibAsUtc('2027-01-03');

    expect(wibDateOf(instant)).toBe('2027-01-03');
  });

  it('should be 05:00 UTC', () => {
    expect(middayWibAsUtc('2027-01-03').toISOString()).toBe('2027-01-03T05:00:00.000Z');
  });

  it('should round-trip every date it is given', () => {
    // Midday rather than midnight is the reason this holds: a boundary instant
    // would fall on the wrong side for one of the two conversions.
    for (const date of ['2027-01-01', '2027-01-04', '2027-06-30', '2027-12-31']) {
      expect(wibDateOf(middayWibAsUtc(date))).toBe(date);
    }
  });
});
