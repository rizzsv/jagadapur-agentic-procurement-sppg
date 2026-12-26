import {
  Injectable,
  Logger,
  type OnApplicationBootstrap,
  type OnModuleDestroy,
} from '@nestjs/common';

import { OutboxDispatcher } from './outbox.dispatcher.js';

/** How often pending messages are looked for again; also the wait between tries. */
export const SWEEP_INTERVAL_MS = 30_000;

/**
 * When to dispatch, in this process (T-39).
 *
 * Triggered after a commit, at startup, and on a timer. The last two are what
 * send an order whose trigger died with its process.
 */
@Injectable()
export class OutboxWorker implements OnApplicationBootstrap, OnModuleDestroy {
  private readonly logger = new Logger(OutboxWorker.name);
  private readonly stopping = new AbortController();
  private timer: NodeJS.Timeout | undefined;
  private running: Promise<void> | null = null;
  private triggeredAgain = false;

  public constructor(private readonly dispatcher: OutboxDispatcher) {}

  /** Never awaited: the API must come up with the database down. */
  public onApplicationBootstrap(): void {
    this.trigger();
    this.timer = setInterval(() => {
      this.trigger();
    }, SWEEP_INTERVAL_MS);
    this.timer.unref();
  }

  /** Finishes the message in hand, leaves the rest `PENDING`. */
  public async onModuleDestroy(): Promise<void> {
    clearInterval(this.timer);
    this.stopping.abort();
    await this.running;
  }

  /** Starts a pass and returns at once. Call it only after the commit. */
  public trigger(): void {
    if (this.stopping.signal.aborted) {
      return;
    }
    if (this.running !== null) {
      // The pass under way listed its messages before this one was committed.
      this.triggeredAgain = true;
      return;
    }
    this.running = this.run();
  }

  private async run(): Promise<void> {
    do {
      this.triggeredAgain = false;
      try {
        await this.dispatcher.dispatchPending(this.stopping.signal);
      } catch (error) {
        this.logger.error(
          `Antrean kirim tidak bisa dibaca: ${error instanceof Error ? error.message : 'sebab tidak diketahui'}`,
        );
      }
    } while (this.isTriggeredAgain());
    this.running = null;
  }

  private isTriggeredAgain(): boolean {
    return this.triggeredAgain && !this.stopping.signal.aborted;
  }
}
