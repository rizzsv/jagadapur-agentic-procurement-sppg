import { describe, expect, it } from '@jest/globals';

import { AgentModule } from './agent.module.js';
import { AgentRunSupport } from './application/agent-run-support.js';
import { AgentRunService } from './application/agent-run.service.js';
import { Orchestrator } from './application/orchestrator.js';
import { AgentEventBus } from './infrastructure/agent-event.bus.js';
import { AgentRunRepository } from './infrastructure/agent-run.repository.js';
import { AgentRuntime } from './infrastructure/agent-runtime.js';
import { GeminiLlmAdapter } from './infrastructure/gemini-llm.adapter.js';

/**
 * That the module can be loaded at all.
 *
 * Cheap, and it earns its place: a provider declared *below* its consumer in
 * the same file is still in the temporal dead zone when Nest reads the
 * decorator's metadata, which failed with `Cannot access 'AgentRunSupport'
 * before initialization` — at import time, before a single test of the loop
 * could run. Nothing here needs a database or a key, so the failure surfaces in
 * the unit lane instead of in CI's integration lane.
 */
describe('AgentModule', () => {
  it('bisa diimpor tanpa kelas yang belum terinisialisasi', () => {
    expect(AgentModule).toBeDefined();
    for (const provider of [
      AgentRunRepository,
      AgentEventBus,
      GeminiLlmAdapter,
      AgentRuntime,
      AgentRunSupport,
      Orchestrator,
      AgentRunService,
    ]) {
      expect(typeof provider).toBe('function');
    }
  });
});
