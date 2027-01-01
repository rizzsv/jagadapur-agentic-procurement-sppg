import { Injectable } from '@nestjs/common';

import { DemoClock } from '../../../config/demo-clock.js';
import { RulesService } from '../../rules/rules.service.js';
import type { ToolContext } from '../../tools/domain/context.js';

/** Which kitchen and period a run works on. */
interface RunScope {
  sppgId: string;
  periodId: string;
}

/**
 * The day a run works on, decided in one place (KAN-45).
 *
 * `asOf` is the day in the demo's world: which day the RFQ goes out on, and so
 * what the suppliers answer. Without `DEMO_AS_OF` it is the moment the run
 * started. It is not when the work happens: audit events read the real clock.
 */
@Injectable()
export class RunContexts {
  public constructor(
    private readonly rules: RulesService,
    private readonly demoClock: DemoClock,
  ) {}

  /** The day in the demo's world that a run started at this instant works on. */
  public dayOf(startedAt: Date): Date {
    return this.demoClock.at(startedAt);
  }

  /** The context of a new run, locked to the rule version in force (ADR-008). */
  public async open(scope: RunScope, startedAt: Date): Promise<Omit<ToolContext, 'runId'>> {
    const asOf = this.demoClock.at(startedAt);
    const { version } = await this.rules.getActive(asOf);
    return {
      sppgId: scope.sppgId,
      periodId: scope.periodId,
      asOf,
      ruleConfigVersion: version,
    };
  }

  /** The same context again, for a run picked back up after an approval. */
  public reopen(
    run: RunScope & { runId: string; startedAt: Date; ruleConfigVersion: number },
  ): ToolContext {
    return {
      sppgId: run.sppgId,
      periodId: run.periodId,
      asOf: this.demoClock.at(run.startedAt),
      ruleConfigVersion: run.ruleConfigVersion,
      runId: run.runId,
    };
  }
}
