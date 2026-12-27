/**
 * Whether one more run may start (SECURITY.md §1).
 *
 * Every visitor signs in as the same demo accounts, so a limit per account would
 * lock everybody out together, and one per address (`RunStartRateInterceptor`)
 * does not hold somebody with many addresses. These two count every run in the
 * database, whoever asked, and are what caps the bill. They count rows and not a
 * number in memory, so a restarted instance does not hand out a fresh quota.
 *
 * Only starting a run is limited. Carrying one on after an approval is not: the
 * run was already admitted, and refusing it would strand an approved purchase.
 *
 * Pure module: the caller brings the clock and the rows.
 */

export interface RunAdmissionLimits {
  /** Runs that may be working at the same moment. */
  maxConcurrentRuns: number;
  /** Runs that may start within any one window. */
  maxNewRuns: number;
  newRunsWindowMs: number;
  /** The longest one run may work, which is what tells a live row from a dead one. */
  maxRunMs: number;
}

/** What is left to a run past its time limit: one last tool call and its rows. */
export const DEAD_RUN_GRACE_MS = 60_000;

/**
 * Before this instant, a run still marked as working is not.
 *
 * A process that is killed leaves its rows `PLANNING` or `RUNNING` for ever.
 * Counted as they stand, two of them would close the demo until somebody edited
 * the database. A live run writes its row when it starts and when it is resumed,
 * and stops itself `maxRunMs` later, so a row older than that has nobody on it.
 */
export function aliveSince(now: Date, limits: RunAdmissionLimits): Date {
  return new Date(now.getTime() - limits.maxRunMs - DEAD_RUN_GRACE_MS);
}

export function windowStart(now: Date, limits: RunAdmissionLimits): Date {
  return new Date(now.getTime() - limits.newRunsWindowMs);
}

export interface RunLoad {
  activeRuns: number;
  /** When the runs inside the window started, newest first, `maxNewRuns` at most. */
  recentStarts: readonly Date[];
}

/** Why the run may not start, in words for the visitor, or null when it may. */
export function findAdmissionRefusal(
  load: RunLoad,
  limits: RunAdmissionLimits,
  now: Date,
): string | null {
  if (load.activeRuns >= limits.maxConcurrentRuns) {
    return `Agen sedang mengerjakan ${String(load.activeRuns)} run, batas untuk semua pengunjung demo. Tunggu sampai salah satunya selesai atau meminta persetujuan, lalu coba lagi.`;
  }

  // The run whose leaving the window frees a place.
  const oldest = load.recentStarts[limits.maxNewRuns - 1];
  if (oldest !== undefined) {
    const waitMs = oldest.getTime() + limits.newRunsWindowMs - now.getTime();
    return `Batas ${String(limits.maxNewRuns)} run baru per ${describeMinutes(limits.newRunsWindowMs)} untuk semua pengunjung demo sudah tercapai. Coba lagi dalam ${describeMinutes(waitMs)}.`;
  }
  return null;
}

export function describeMinutes(ms: number): string {
  const total = Math.max(1, Math.ceil(ms / 60_000));
  const hours = Math.floor(total / 60);
  const minutes = total % 60;
  return [
    ...(hours > 0 ? [`${String(hours)} jam`] : []),
    ...(minutes > 0 ? [`${String(minutes)} menit`] : []),
  ].join(' ');
}

/** Raised inside the transaction that would have written the run. */
export class RunNotAdmittedError extends Error {
  public constructor(message: string) {
    super(message);
    this.name = 'RunNotAdmittedError';
  }
}
