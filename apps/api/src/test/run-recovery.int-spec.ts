/**
 * A run that outlives its process, through the application's own wiring.
 *
 * With request-based billing Cloud Run freezes the instance when the panel is
 * closed and may end it afterwards. What has to hold: opening the panel again
 * reaches the same G1, and nothing was asked for, sent or drafted twice.
 */

import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from '@jest/globals';
import type { INestApplicationContext } from '@nestjs/common';

import type { PrismaClient } from '../generated/prisma/client.js';
import { AgentRunService } from '../modules/agent/application/agent-run.service.js';
import { RunStreamService } from '../modules/agent/application/run-stream.service.js';
import { ApprovalService } from '../modules/approval/application/approval.service.js';
import { AuditService } from '../modules/audit/application/audit.service.js';
import { AuthRepository } from '../modules/auth/auth.repository.js';
import { seedAll } from '../../prisma/seed/index.js';

import { createDemoContext, DEMO_GOAL, runDemoGoal } from './demo-app.js';
import { createTestPrisma, ensureInitialRuleConfig, resetDatabase } from './integration-db.js';

const GOLDEN = { drafts: 15, totalRupiah: 25_776_112n };

describe('run yang prosesnya mati di tengah jalan', () => {
  let prisma: PrismaClient;
  let app: INestApplicationContext;

  beforeAll(() => {
    prisma = createTestPrisma();
  });

  afterAll(async () => {
    await prisma.$disconnect();
  });

  beforeEach(async () => {
    await resetDatabase(prisma);
    await ensureInitialRuleConfig(prisma);
    await seedAll(prisma);
    app = await createDemoContext();
  });

  afterEach(async () => {
    await app.close();
  });

  it('should reach the same G1 once the stream is opened on the next process', async () => {
    const runId = await startRun(app);
    await until(() => prisma.agentStep.count({ where: { agentRunId: runId } }), 3);
    await app.close();
    await until(() => countReleased(runId), 1);

    app = await createDemoContext();
    const panel = (await app.get(RunStreamService, { strict: false }).open(runId)).subscribe();
    await until(
      () => prisma.agentRun.count({ where: { id: runId, status: 'WAITING_APPROVAL' } }),
      1,
    );
    panel.unsubscribe();

    const drafts = await prisma.purchaseOrder.findMany({ where: { status: 'DRAFT' } });
    expect({
      drafts: drafts.length,
      totalRupiah: drafts.reduce((sum, draft) => sum + draft.totalRupiah, 0n),
    }).toEqual(GOLDEN);
    expect(await prisma.approval.count({ where: { runId } })).toBe(1);
    const steps = await prisma.agentStep.findMany({
      where: { agentRunId: runId, type: 'TOOL_CALL' },
    });
    // Each tool once: the second process continued, it did not start over.
    expect(new Set(steps.map((step) => step.toolName)).size).toBe(steps.length);
    expect(await app.get(AuditService, { strict: false }).verifyActive()).toMatchObject({
      valid: true,
    });
  });

  it('should leave a run alone that another process may still be working on', async () => {
    const runId = await startRun(app);
    await until(() => prisma.agentStep.count({ where: { agentRunId: runId } }), 2);
    await app.close();
    await until(() => countReleased(runId), 1);
    await prisma.agentRun.update({ where: { id: runId }, data: { updatedAt: new Date() } });
    const before = await prisma.agentStep.count({ where: { agentRunId: runId } });

    app = await createDemoContext();
    const panel = (await app.get(RunStreamService, { strict: false }).open(runId)).subscribe();
    await new Promise((resolve) => setTimeout(resolve, 1_000));
    panel.unsubscribe();

    expect(await prisma.agentStep.count({ where: { agentRunId: runId } })).toBe(before);
  });

  it('should finish, not shop again, when cut off after the orders went out', async () => {
    const runId = await runDemoGoal(app);
    const { id: approvalId, payloadHash } = await prisma.approval.findFirstOrThrow({
      where: { runId },
    });
    const head = await prisma.user.findFirstOrThrow({ where: { role: 'KEPALA_SPPG' } });
    await app.get(ApprovalService, { strict: false }).decide({
      approvalId,
      user: { userId: head.id, sppgId: head.sppgId, role: 'KEPALA_SPPG' },
      body: { decision: 'APPROVE', payloadHash },
    });
    const completed = () => prisma.agentRun.count({ where: { id: runId, status: 'COMPLETED' } });
    const streams = app.get(RunStreamService, { strict: false });
    const first = (await streams.open(runId)).subscribe();
    await until(completed, 1);
    first.unsubscribe();
    await app.close();

    // As if the process had died after its closing words and before closing the run.
    // By then the approval is used up, which must still count as approved.
    await prisma.agentRun.update({
      where: { id: runId },
      data: { status: 'RUNNING', finishedAt: null, updatedAt: new Date(0) },
    });
    const steps = await prisma.agentStep.count({ where: { agentRunId: runId } });

    app = await createDemoContext();
    const again = app.get(RunStreamService, { strict: false });
    const second = (await again.open(runId)).subscribe();
    await until(completed, 1);
    second.unsubscribe();

    // Noted as cut off, told to go on, said its closing words again. No tool ran.
    expect(await prisma.agentStep.count({ where: { agentRunId: runId } })).toBe(steps + 3);
    expect(await prisma.approval.count({ where: { runId } })).toBe(1);
    expect(await prisma.outboxMessage.count()).toBe(GOLDEN.drafts);
  });

  async function countReleased(runId: string): Promise<number> {
    return prisma.agentRun.count({ where: { id: runId, updatedAt: new Date(0) } });
  }
});

async function startRun(app: INestApplicationContext): Promise<string> {
  const requester = await app.get(AuthRepository).findActiveUserByRole('PENGAWAS_KEUANGAN');
  if (requester === null) {
    throw new Error('Seed belum memuat PENGAWAS_KEUANGAN');
  }
  const { runId } = await app
    .get(AgentRunService)
    .start(
      { goal: DEMO_GOAL },
      { userId: requester.id, sppgId: requester.sppgId, role: requester.role },
    );
  return runId;
}

async function until(count: () => Promise<number>, atLeast: number): Promise<void> {
  const deadline = Date.now() + 15_000;
  while ((await count()) < atLeast) {
    if (Date.now() > deadline) {
      throw new Error(`Belum mencapai ${String(atLeast)} dalam 15 detik.`);
    }
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
}
