import { describe, expect, it } from '@jest/globals';
import { Test } from '@nestjs/testing';

import { ConfigModule } from '../../config/config.module.js';
import { ConfigService } from '../../config/config.service.js';
import type { Env } from '../../config/env.schema.js';
import { PrismaModule } from '../../prisma/prisma.module.js';
import { PrismaService } from '../../prisma/prisma.service.js';

import { AgentModule } from './agent.module.js';
import { AgentRunService } from './application/agent-run.service.js';
import { Orchestrator } from './application/orchestrator.js';
import { AgentEventBus } from './infrastructure/agent-event.bus.js';
import { AgentRuntime, LLM_PORT } from './infrastructure/agent-runtime.js';
import { GeminiLlmAdapter } from './infrastructure/gemini-llm.adapter.js';
import { RecordedLlm } from './infrastructure/recorded-llm.js';
import { RuleBasedPlanner } from './infrastructure/rule-based-planner.js';

/**
 * That Nest can actually build this module.
 *
 * Cheap, and it earns its place twice over: both bugs CI caught in this branch
 * were module-construction bugs that no test of the loop could reach — a
 * provider declared below its consumer in one file (temporal dead zone), and a
 * constructor parameter with a default value that Nest still tries to resolve.
 * Neither needs a database or a key to surface, so they belong in the unit lane
 * rather than in CI's integration lane.
 *
 * `PrismaService` is replaced with an empty object: nothing here touches a
 * connection, and the point is the wiring.
 */

const ENV = {
  NODE_ENV: 'test',
  DATABASE_URL: 'postgresql://user:pass@localhost:5432/test',
  AGENT_MODE: 'live',
  GEMINI_MODEL: 'model-utama',
  GEMINI_FALLBACK_MODEL: 'model-cadangan',
  GEMINI_API_KEY: undefined,
  AGENT_MAX_TOOL_CALLS: 40,
  AGENT_MAX_RUN_SECONDS: 300,
  DEMO_MODE: false,
  LOG_LEVEL: 'silent',
} as unknown as Env;

describe('AgentModule', () => {
  it('bisa dibangun Nest dengan semua provider-nya', async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [ConfigModule.forRoot(ENV), PrismaModule, AgentModule],
    })
      .overrideProvider(PrismaService)
      .useValue({})
      .compile();

    expect(moduleRef.get(AgentRunService)).toBeInstanceOf(AgentRunService);
    expect(moduleRef.get(Orchestrator)).toBeInstanceOf(Orchestrator);
    expect(moduleRef.get(AgentEventBus)).toBeInstanceOf(AgentEventBus);

    // The defaults behind the optional parameters are still in place: the
    // runtime has a clock, and it reads the limits from configuration.
    const runtime = moduleRef.get(AgentRuntime);
    expect(runtime.clock()).toBeInstanceOf(Date);
    expect(runtime.limits).toEqual({ maxToolCalls: 40, maxRunMs: 300_000 });
    expect(moduleRef.get(ConfigService).env.AGENT_MODE).toBe('live');

    await moduleRef.close();
  });

  it.each([
    ['live', GeminiLlmAdapter],
    ['manual', RuleBasedPlanner],
    ['replay', RecordedLlm],
  ] as const)('mode %s memakai adapternya sendiri', async (mode, adapter) => {
    const moduleRef = await Test.createTestingModule({
      imports: [ConfigModule.forRoot({ ...ENV, AGENT_MODE: mode }), PrismaModule, AgentModule],
    })
      .overrideProvider(PrismaService)
      .useValue({})
      .compile();

    expect(moduleRef.get(LLM_PORT)).toBeInstanceOf(adapter);
    // Not merely unused outside `live`: Gemini's adapter is never built, so
    // nothing in the container could call it.
    expect(() => moduleRef.get(GeminiLlmAdapter)).toThrow();

    await moduleRef.close();
  });
});
