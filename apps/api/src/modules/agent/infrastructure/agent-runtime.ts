import { Inject, Injectable, Optional } from '@nestjs/common';
import type { AgentMode } from '@dapurjaga/shared';

import { ConfigService } from '../../../config/config.service.js';
import { LlmError, type LlmPort } from '../domain/llm-port.js';
import type { RunLimits } from '../domain/limits.js';

/** The port's injection token, so a test can bind `ScriptedLlm` to it. */
export const LLM_PORT = Symbol('LLM_PORT');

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

  public get model(): string {
    return this.config.env.GEMINI_MODEL;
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

  /**
   * Refuses a mode that has no implementation yet.
   *
   * `replay` and `manual` are real plans with a real purpose — they are the
   * demo's fallback when the model is unreachable (AI_AGENT.md §8) — and they
   * arrive with T-54. Until then the honest answer is a named refusal, not a
   * silent fall through to `live`, which would call a paid API because an
   * environment variable was misspelled.
   */
  public assertModeSupported(): void {
    if (this.mode === 'live') {
      return;
    }
    throw new LlmError(
      'NOT_CONFIGURED',
      `AGENT_MODE=${this.mode} belum tersedia (T-54). Jalankan dengan AGENT_MODE=live.`,
    );
  }
}
