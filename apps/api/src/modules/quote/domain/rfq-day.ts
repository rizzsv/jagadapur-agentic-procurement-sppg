/**
 * The calendar day the RFQ limit is counted in (BACKEND.md §5).
 *
 * "One RFQ per supplier per day" means a day in Asia/Jakarta, not a UTC day.
 * The difference is not academic: a run at 07:00 WIB is 00:00 UTC, so a UTC day
 * would let the same supplier be asked twice between 00:00 and 07:00 local
 * time, and a demo at breakfast would send duplicate RFQs.
 *
 * WIB is UTC+7 all year with no daylight saving, so this is a fixed offset
 * rather than a timezone database lookup. If Indonesia ever changes that, this
 * is the one function to fix.
 *
 * Pure module (ARCHITECTURE.md §3).
 */

/** Offset of WIB from UTC, in milliseconds. */
const WIB_OFFSET_MS = 7 * 60 * 60 * 1_000;

/** The `YYYY-MM-DD` of the Jakarta calendar day that contains `at`. */
export function jakartaCalendarDate(at: Date): string {
  return new Date(at.getTime() + WIB_OFFSET_MS).toISOString().slice(0, 10);
}

/**
 * That day as the `DATE` column stores it: midnight UTC of the same calendar
 * day. Postgres `DATE` has no zone, so the value written must be the day
 * itself, not the instant the day began in Jakarta.
 */
export function toDispatchDate(calendarDate: string): Date {
  return new Date(`${calendarDate}T00:00:00.000Z`);
}
