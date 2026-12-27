/**
 * What was sent to one model in the last minute (KAN-24).
 *
 * The free tier counts input tokens and requests per minute and per model. A 429 says the
 * count is already spent; this is what notices beforehand, so the turn waits
 * for room instead of being refused.
 *
 * Pure module: the caller passes the time, so a minute costs a test nothing.
 */

/** How long a request counts against the quota. */
export const TOKEN_WINDOW_MS = 60_000;

/** One request, at the size it was estimated or reported to have. */
export interface TokenSpend {
  readonly at: number;
  tokens: number;
}

export class TokenWindow {
  private spends: TokenSpend[] = [];

  /**
   * How long until a request of this size fits the budget, zero when it does.
   *
   * A request larger than the whole budget waits for an empty window and then
   * goes: no wait would ever make it fit.
   */
  public waitForRoomMs(nextTokens: number, budget: number, now: number): number {
    const live = this.liveAt(now);
    let total = live.reduce((sum, spend) => sum + spend.tokens, nextTokens);
    let wait = 0;
    for (const spend of live) {
      if (total <= budget) {
        break;
      }
      total -= spend.tokens;
      wait = spend.at + TOKEN_WINDOW_MS - now;
    }
    return wait;
  }

  /** How long until one more request stays within this many a minute. */
  public waitForSlotMs(maxRequests: number, now: number): number {
    const live = this.liveAt(now);
    const leaving = live[live.length - maxRequests];
    return leaving === undefined ? 0 : leaving.at + TOKEN_WINDOW_MS - now;
  }

  /** How long until nothing sent so far counts any more. */
  public waitUntilEmptyMs(now: number): number {
    const last = this.liveAt(now).at(-1);
    return last === undefined ? 0 : last.at + TOKEN_WINDOW_MS - now;
  }

  /** Counts a request as it is sent, before anybody knows how it ends. */
  public add(tokens: number, now: number): TokenSpend {
    const spend = { at: now, tokens };
    this.spends = [...this.liveAt(now), spend];
    return spend;
  }

  /** Takes back a request the provider refused. */
  public remove(spend: TokenSpend): void {
    this.spends = this.spends.filter((other) => other !== spend);
  }

  private liveAt(now: number): TokenSpend[] {
    return this.spends.filter((spend) => spend.at + TOKEN_WINDOW_MS > now);
  }
}
