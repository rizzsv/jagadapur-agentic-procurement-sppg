/**
 * Calendar days in Western Indonesian Time, as pure functions.
 *
 * Its own file, and free of Nest, because the dashboard's domain depends on it
 * and BACKEND.md §2.2 keeps domain code importable without a container. A
 * timezone helper that lived beside the injectable clock would have dragged
 * Nest into the one module that is meant to be testable without it.
 *
 * A service date is a *day*, not an instant. Everything here exists to keep
 * that distinction, because the bug it prevents is quiet: slicing a UTC
 * timestamp to get "today" is wrong for the first seven hours of every
 * Indonesian day, so a dashboard opened over breakfast on a service day would
 * offer that same day as the next one.
 */

/** Jakarta is UTC+7 all year; Indonesia keeps no daylight saving. */
export const WIB_OFFSET_MS = 7 * 3_600_000;

/** The WIB calendar day an instant falls on, as `YYYY-MM-DD`. */
export function wibDateOf(instant: Date): string {
  return new Date(instant.getTime() + WIB_OFFSET_MS).toISOString().slice(0, 10);
}

/**
 * Midday WIB on the given date, as a UTC instant.
 *
 * Midday rather than midnight so the instant is unambiguously *inside* the day
 * it names, whichever direction anything downstream shifts it. `DEMO_AS_OF` is
 * a calendar day — it answers "which day is it" — and pinning it to a boundary
 * would make the answer depend on an hour the question does not have.
 */
export function middayWibAsUtc(isoDate: string): Date {
  return new Date(Date.parse(`${isoDate}T12:00:00.000Z`) - WIB_OFFSET_MS);
}
