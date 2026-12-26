/** Keys remembered at once. A caller with endless addresses must not fill the heap. */
const MAX_KEYS = 10_000;

interface Window {
  startedAt: number;
  count: number;
}

/**
 * At most `limit` calls per key in each window.
 *
 * In memory, because the API runs on one instance (INFRA.md §1) and what this
 * protects is cheap: a restart that forgets the counts costs nothing. What costs
 * money is counted in the database instead (`run-admission.ts`).
 */
export class FixedWindowLimiter {
  /** In the order the windows opened, so the first entry is always the oldest. */
  private readonly windows = new Map<string, Window>();

  public constructor(
    private readonly limit: number,
    private readonly windowMs: number,
    private readonly now: () => number,
  ) {}

  /** Counts one call. Null when it may pass, else how long until it may. */
  public take(key: string): number | null {
    const now = this.now();
    const current = this.windows.get(key);
    if (current === undefined || now >= current.startedAt + this.windowMs) {
      this.open(key, now);
      return null;
    }
    if (current.count >= this.limit) {
      return current.startedAt + this.windowMs - now;
    }
    current.count += 1;
    return null;
  }

  /** Uncounts one call that `take` let through and that came to nothing. */
  public giveBack(key: string): void {
    const current = this.windows.get(key);
    if (current !== undefined && current.count > 0) {
      current.count -= 1;
    }
  }

  private open(key: string, now: number): void {
    this.windows.delete(key);
    const oldest = this.windows.keys().next();
    if (this.windows.size >= MAX_KEYS && oldest.done !== true) {
      this.windows.delete(oldest.value);
    }
    this.windows.set(key, { startedAt: now, count: 1 });
  }
}
