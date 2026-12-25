import { Injectable } from '@nestjs/common';

/** Where the demo day begins, and the last instant that still belongs to it. */
const DAY_START_WIB = 'T10:00:00.000+07:00';
const DAY_END_WIB = 'T23:59:59.999+07:00';

/**
 * What day it is in the demo's world (KAN-45).
 *
 * The demo data cooks in January 2027, and the mock suppliers answer according
 * to the day they are asked. On the wall clock the same goal therefore costs a
 * different amount every day, and on some days does not reach G1 at all. With
 * `DEMO_AS_OF` set, the day is fixed: 10.00 WIB on that date, plus whatever
 * time has passed since the process started, so that steps still follow each
 * other. It stops at the end of the day, because an instance kept warm
 * overnight must not wake up in a different demo.
 *
 * Only the pretend world reads this clock: the dashboard, the mock suppliers
 * and payments, and `ToolContext.asOf`, which is the day an RFQ is sent on and
 * a quote is still valid on. Everything that measures or proves something real
 * keeps the real clock: the run's five-minute limit, `startedAt`, `createdAt`,
 * an approval's expiry, tokens, and the audit trail. A trail dated by a
 * pretend clock would be evidence of nothing, and a time limit on one would
 * stop protecting anybody.
 *
 * The date comes from the deployment and is never written in the code.
 */
@Injectable()
export class DemoClock {
  private readonly processStartedAt: number;

  public constructor(
    private readonly demoAsOf: string | undefined,
    private readonly realNow: () => Date = () => new Date(),
  ) {
    this.processStartedAt = realNow().getTime();
  }

  public now(): Date {
    return this.at(this.realNow());
  }

  /** Where a real instant falls in the demo's world. */
  public at(instant: Date): Date {
    if (this.demoAsOf === undefined) {
      return instant;
    }
    const start = Date.parse(`${this.demoAsOf}${DAY_START_WIB}`);
    const end = Date.parse(`${this.demoAsOf}${DAY_END_WIB}`);
    const elapsed = Math.max(0, instant.getTime() - this.processStartedAt);
    return new Date(Math.min(start + elapsed, end));
  }

  /** One line for a log, so nobody has to guess which day produced a figure. */
  public describe(): string {
    return `Jam demo: ${this.demoAsOf === undefined ? 'asli' : `${this.demoAsOf} (DEMO_AS_OF)`}`;
  }
}
