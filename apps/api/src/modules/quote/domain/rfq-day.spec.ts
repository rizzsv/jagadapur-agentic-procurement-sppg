import { describe, expect, it } from '@jest/globals';

import { jakartaCalendarDate, toDispatchDate } from './rfq-day.js';

describe('jakartaCalendarDate', () => {
  it('should read a UTC instant as its Jakarta calendar day', () => {
    // 2026-12-19 00:00 UTC is already 07:00 on the 19th in Jakarta.
    expect(jakartaCalendarDate(new Date('2026-12-19T00:00:00.000Z'))).toBe('2026-12-19');
  });

  it('should put the late-evening UTC hours on the next Jakarta day', () => {
    // 23:00 UTC on the 18th is 06:00 on the 19th in Jakarta: the same supplier
    // asked at both instants must count as one day, not two.
    expect(jakartaCalendarDate(new Date('2026-12-18T23:00:00.000Z'))).toBe('2026-12-19');
    expect(jakartaCalendarDate(new Date('2026-12-19T06:59:00.000Z'))).toBe('2026-12-19');
  });

  it('should roll over at 17:00 UTC, which is midnight in Jakarta', () => {
    expect(jakartaCalendarDate(new Date('2026-12-19T16:59:59.999Z'))).toBe('2026-12-19');
    expect(jakartaCalendarDate(new Date('2026-12-19T17:00:00.000Z'))).toBe('2026-12-20');
  });
});

describe('toDispatchDate', () => {
  it('should store the calendar day itself, not the instant it began', () => {
    expect(toDispatchDate('2026-12-19').toISOString()).toBe('2026-12-19T00:00:00.000Z');
  });
});
