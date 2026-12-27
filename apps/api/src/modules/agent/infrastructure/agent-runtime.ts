import { Inject, Injectable, Optional } from '@nestjs/common';
import type { AgentMode } from '@dapurjaga/shared';

import { ConfigService } from '../../../config/config.service.js';
import type { LlmPort } from '../domain/llm-port.js';
import { MAX_REPAIR_ROUNDS, type RunLimits } from '../domain/limits.js';
import type { RunAdmissionLimits } from '../domain/run-admission.js';

import { ProcessPulse } from './process-pulse.js';

/** The port's injection token, so a test can bind `ScriptedLlm` to it. */
export const LLM_PORT = Symbol('LLM_PORT');

const RUN_MODES = { live: 'LIVE', replay: 'REPLAY', manual: 'MANUAL' } as const;

/**
 * What the orchestrator needs from the outside world besides the database and
 * the tools: a model, a clock, and the limits.
 *
 * Bundled into one injectable rather than four constructor parameters, and the
 * clock is one of them on purpose: the limit on a run is five minutes, and a
 * test of "five minutes" that waited five minutes would never be run.
 */
@Injectable()
export class AgentRuntime {
  /** Tells a run that the process was frozen under it, or is shutting down. */
  public readonly pulse = new ProcessPulse();

  public constructor(
    private readonly config: ConfigService,
    @Inject(LLM_PORT) public readonly llm: LlmPort,
    // `@Optional()` for the same reason as in `AgentEventBus`: a default value
    // does not keep the parameter out of the metadata Nest reads.
    @Optional() public readonly clock: () => Date = () => new Date(),
  ) {}

  public get mode(): AgentMode {
    return this.config.env.AGENT_MODE;
  }

  /** Who answers at the start of a run. A replay names its source on turn one. */
  public get model(): string {
    return this.mode === 'live' ? this.config.env.GEMINI_MODEL : this.mode;
  }

  public get fallbackModel(): string {
    return this.config.env.GEMINI_FALLBACK_MODEL;
  }

  public get limits(): RunLimits {
    return {
      maxToolCalls: this.config.env.AGENT_MAX_TOOL_CALLS,
      maxRunMs: this.config.env.AGENT_MAX_RUN_SECONDS * 1_000,
    };
  }

  /** How many runs may start, and work at once, for all visitors together. */
  public get admission(): RunAdmissionLimits {
    return {
      maxConcurrentRuns: this.config.env.AGENT_MAX_CONCURRENT_RUNS,
      maxNewRuns: this.config.env.AGENT_MAX_NEW_RUNS,
      newRunsWindowMs: this.config.env.AGENT_NEW_RUNS_WINDOW_MINUTES * 60_000,
      maxRunMs: this.limits.maxRunMs,
    };
  }

  /** How `AgentRun.mode` spells this mode. */
  public get runMode(): 'LIVE' | 'REPLAY' | 'MANUAL' {
    return RUN_MODES[this.mode];
  }

  /**
   * How often a failed check may be answered with a new plan.
   *
   * Never in `manual`: rules would only allocate the same quotes the same way
   * again (KAN-43 decision 6).
   */
  public get maxRepairRounds(): number {
    return this.mode === 'manual' ? 0 : MAX_REPAIR_ROUNDS;
  }
}
