/** How often the pulse beats, and how late a beat may be before it counts. */
const BEAT_MS = 1_000;
const TOLERATED_GAP_MS = 2 * BEAT_MS;

/** Lost time after which the work in memory is better picked up from the database. */
export const INTERRUPTED_AFTER_MS = 5_000;

/**
 * How long this process has been denied the CPU while it thought it was working.
 *
 * Cloud Run with request-based billing takes the CPU away as soon as no request
 * is open, and gives it back minutes later or never. A run in progress sees none
 * of that: its clock jumped, its connections may be gone, and its five minutes
 * are up although it worked for one. Late beats are the only trace, so that is
 * what is counted.
 */
export class ProcessPulse {
  private lastBeatAt: number;
  private lost = 0;
  private readonly timer: ReturnType<typeof setInterval>;

  public constructor(private readonly now: () => number = Date.now) {
    this.lastBeatAt = now();
    this.timer = setInterval(() => {
      this.beat();
    }, BEAT_MS);
    this.timer.unref();
  }

  /** Total time lost so far. Only the difference between two readings matters. */
  public lostMs(): number {
    // Work that was waiting on the network can wake before the timer does.
    this.beat();
    return this.lost;
  }

  /** The process is going away: everything it is working on is interrupted. */
  public stop(): void {
    clearInterval(this.timer);
    this.lost = Number.POSITIVE_INFINITY;
  }

  private beat(): void {
    const now = this.now();
    this.lost += Math.max(0, now - this.lastBeatAt - TOLERATED_GAP_MS);
    this.lastBeatAt = now;
  }
}
