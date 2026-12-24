import { describe, expect, it } from '@jest/globals';

import { ConfigService } from '../../../config/config.service.js';
import type { Env } from '../../../config/env.schema.js';
import type { LlmPort } from '../domain/llm-port.js';

import { AgentRuntime } from './agent-runtime.js';

/** A port that would fail the test if it were ever called. */
const NEVER: LlmPort = {
  generate: () => Promise.reject(new Error('Model tidak boleh dipanggil di test ini.')),
};

function runtimeWith(overrides: Partial<Env>): AgentRuntime {
  const config = new ConfigService({
    AGENT_MODE: 'live',
    GEMINI_MODEL: 'model-utama',
    GEMINI_FALLBACK_MODEL: 'model-cadangan',
    AGENT_MAX_TOOL_CALLS: 40,
    AGENT_MAX_RUN_SECONDS: 300,
    ...overrides,
  } as Env);
  return new AgentRuntime(config, NEVER);
}

describe('AgentRuntime', () => {
  it('membaca batas run dari konfigurasi, dalam milidetik', () => {
    const runtime = runtimeWith({ AGENT_MAX_TOOL_CALLS: 12, AGENT_MAX_RUN_SECONDS: 90 });
    expect(runtime.limits).toEqual({ maxToolCalls: 12, maxRunMs: 90_000 });
  });

  it.each([
    ['live', 'model-utama', 2, 'LIVE'],
    ['manual', 'manual', 0, 'MANUAL'],
    ['replay', 'replay', 2, 'REPLAY'],
  ] as const)('mode %s: model, putaran perbaikan, dan mode run', (mode, model, rounds, runMode) => {
    // Manual has nobody to think of a repair, so a failed rule ends the run.
    const runtime = runtimeWith({ AGENT_MODE: mode });
    expect(runtime.model).toBe(model);
    expect(runtime.maxRepairRounds).toBe(rounds);
    expect(runtime.runMode).toBe(runMode);
  });
});
