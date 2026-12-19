import { describe, expect, it } from '@jest/globals';

import { ConfigService } from '../../../config/config.service.js';
import type { Env } from '../../../config/env.schema.js';
import { LlmError, type LlmPort } from '../domain/llm-port.js';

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

  it('mengizinkan mode live', () => {
    expect(() => {
      runtimeWith({ AGENT_MODE: 'live' }).assertModeSupported();
    }).not.toThrow();
  });

  it.each(['replay', 'manual'] as const)('menolak mode %s dengan sebutan tugasnya', (mode) => {
    // A named refusal, not a silent fall through to `live`: that would call a
    // paid API because an environment variable was misspelled.
    const runtime = runtimeWith({ AGENT_MODE: mode });
    expect(() => {
      runtime.assertModeSupported();
    }).toThrow(LlmError);
    expect(() => {
      runtime.assertModeSupported();
    }).toThrow(/T-54/u);
  });
});
