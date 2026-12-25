import { HttpException, HttpStatus } from '@nestjs/common';

export const RESET_COOLDOWN_MS = 30_000;

/**
 * One reset every thirty seconds, whoever asks (KAN-45).
 *
 * In memory, because the demo runs on one instance and a second reset costs
 * time rather than data. The window opens when a reset starts, so two presses
 * of the same button never queue up behind each other's table locks.
 */
export class ResetCooldown {
  private lastStartedAt: number | null = null;

  public constructor(private readonly now: () => number) {}

  /** Takes the window, or answers 429 with how long is left of it. */
  public claim(): void {
    const now = this.now();
    const openAt = (this.lastStartedAt ?? -Infinity) + RESET_COOLDOWN_MS;
    if (now < openAt) {
      const seconds = String(Math.ceil((openAt - now) / 1_000));
      throw new HttpException(
        `Demo baru saja direset. Coba lagi dalam ${seconds} detik.`,
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }
    this.lastStartedAt = now;
  }
}
