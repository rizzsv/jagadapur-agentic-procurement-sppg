import type { INestApplicationContext } from '@nestjs/common';
import { Test } from '@nestjs/testing';

import { AppModule } from '../app.module.js';
import { parseEnv } from '../config/env.schema.js';
import { AgentRunService } from '../modules/agent/application/agent-run.service.js';
import { AuthRepository } from '../modules/auth/auth.repository.js';

import { requireDatabaseUrl } from './integration-db.js';

export const DEMO_GOAL = 'Siapkan belanja untuk 4 Januari 2027.';
/** The day the demo is locked to (INFRA.md §2). */
export const DEMO_AS_OF = '2027-01-04';

/** The application as the demo runs it: its own wiring, no clock replaced. */
export async function createDemoContext(demoAsOf = DEMO_AS_OF): Promise<INestApplicationContext> {
  const env = parseEnv({
    NODE_ENV: 'test',
    LOG_LEVEL: 'error',
    DATABASE_URL: requireDatabaseUrl(),
    AGENT_MODE: 'manual',
    DEMO_AS_OF: demoAsOf,
  });
  const moduleRef = await Test.createTestingModule({
    imports: [AppModule.forRoot(env)],
  }).compile();
  return moduleRef.init();
}

/** Starts the demo's run the way `agent:smoke` does, and waits for it to stop. */
export async function runDemoGoal(app: INestApplicationContext): Promise<string> {
  const requester = await app.get(AuthRepository).findActiveUserByRole('PENGAWAS_KEUANGAN');
  if (requester === null) {
    throw new Error('Seed belum memuat PENGAWAS_KEUANGAN');
  }
  const runs = app.get(AgentRunService);
  const { runId } = await runs.start(
    { goal: DEMO_GOAL },
    { userId: requester.id, sppgId: requester.sppgId, role: requester.role },
  );
  for (;;) {
    const { status } = await runs.findOne(runId);
    if (status !== 'PLANNING' && status !== 'RUNNING') {
      return runId;
    }
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
}
