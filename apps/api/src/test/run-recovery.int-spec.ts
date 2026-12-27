/**
 * A run that outlives its process, through the application's own wiring.
 *
 * With request-based billing Cloud Run freezes the instance when the panel is
 * closed and may end it afterwards. What has to hold: opening the panel again
 * reaches the same G1, and nothing was asked for, sent or drafted twice.
 */

import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from '@jest/globals';
import type { INestApplicationContext } from '@nestjs/common';
import type { AgentEvent, ToolName, UserRole } from '@dapurjaga/shared';
import { Subscription } from 'rxjs';

import type { PrismaClient } from '../generated/prisma/client.js';
import { AgentRunService } from '../modules/agent/application/agent-run.service.js';
import { RunStreamService } from '../modules/agent/application/run-stream.service.js';
import { AgentRunRepository } from '../modules/agent/infrastructure/agent-run.repository.js';
import { ApprovalService } from '../modules/approval/application/approval.service.js';
import { AuditService } from '../modules/audit/application/audit.service.js';
import { AuthRepository } from '../modules/auth/auth.repository.js';
import { OutboxWorker } from '../modules/outbox/outbox.worker.js';
import { PAYABLE_INVOICES, seedAll } from '../../prisma/seed/index.js';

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

    // Noted as cut off and closed. No tool ran, and no model was asked.
    expect(await prisma.agentStep.count({ where: { agentRunId: runId } })).toBe(steps + 1);
    expect(await prisma.approval.count({ where: { runId } })).toBe(1);
    expect(await prisma.outboxMessage.count()).toBe(GOLDEN.drafts);
  });

  it.each([
    {
      gate: 'G4',
      goal: `Bayar tagihan ${PAYABLE_INVOICES.matching.number}.`,
      signers: ['KEPALA_SPPG', 'MITRA'],
      tool: 'schedule_payment',
      sentAction: 'PAYMENT_SENT',
      messages: 1,
      summary: `${PAYABLE_INVOICES.matching.number}: diterima simulator pembayaran.`,
    },
    {
      gate: 'G1',
      goal: DEMO_GOAL,
      signers: ['KEPALA_SPPG'],
      tool: 'send_purchase_orders',
      sentAction: 'PO_SENT',
      messages: GOLDEN.drafts,
      summary: '15 PO masuk antrean kirim ke pemasok, total Rp25.776.112',
    },
  ] as const)(
    'should end COMPLETED when killed right after $tool committed ($gate)',
    async ({ goal, signers, tool, sentAction, messages, summary }) => {
      const runId = await openGate(app, goal);
      await sign(app, runId, signers);
      await dieAfterCommitOf(app, tool);
      const doomed = (await app.get(RunStreamService, { strict: false }).open(runId)).subscribe();
      await until(() => prisma.outboxMessage.count({ where: { status: 'PENDING' } }), messages);
      expect(await prisma.approval.findFirst({ where: { runId } })).toMatchObject({
        status: 'CONSUMED',
      });
      doomed.unsubscribe();
      await prisma.agentRun.update({ where: { id: runId }, data: { updatedAt: new Date(0) } });

      const next = await createDemoContext();
      try {
        const events = await followToEnd(next, runId);

        expect(events.at(-1)).toMatchObject({ event: 'run.completed' });
        expect(JSON.stringify(events.at(-1))).toContain(summary);
        expect(await prisma.agentRun.findUnique({ where: { id: runId } })).toMatchObject({
          status: 'COMPLETED',
          stoppedReason: null,
          errorCode: null,
        });
        await until(() => prisma.outboxMessage.count({ where: { status: 'SENT' } }), messages);
        expect(await prisma.outboxMessage.count()).toBe(messages);
        const sent = await prisma.auditEvent.findMany({ where: { action: sentAction } });
        expect(sent).toHaveLength(messages);
        expect(new Set(sent.map((event) => event.entityId)).size).toBe(messages);
        expect(await prisma.approval.count({ where: { runId } })).toBe(1);
      } finally {
        await next.close();
      }
    },
  );

  it('should let one of two processes have a RESUMABLE run', async () => {
    const runId = await openGate(app, DEMO_GOAL);
    await sign(app, runId, ['KEPALA_SPPG']);
    const other = await createDemoContext();
    try {
      await Promise.all([followToEnd(app, runId), followToEnd(other, runId)]);

      const steps = await prisma.agentStep.findMany({ where: { agentRunId: runId } });
      expect(steps.filter((step) => step.toolName === 'send_purchase_orders')).toHaveLength(1);
      expect(
        steps.filter((step) => JSON.stringify(step.result).includes('KEPUTUSAN_APPROVAL')),
      ).toHaveLength(1);
      expect(await prisma.outboxMessage.count()).toBe(GOLDEN.drafts);
    } finally {
      await other.close();
    }
  });

  it('should not offer a RESUMABLE run again once it is claimed', async () => {
    const runId = await openGate(app, DEMO_GOAL);
    await sign(app, runId, ['KEPALA_SPPG']);
    const runs = app.get(AgentRunRepository, { strict: false });
    const seen = await runs.findResumeTarget(runId);
    if (seen?.status !== 'RESUMABLE') {
      throw new Error(`Run masih ${String(seen?.status)}.`);
    }

    expect(await runs.claimRun(seen)).toBe(true);

    // Before the winner has written anything, the next process looks.
    expect((await runs.findResumeTarget(runId))?.status).toBe('RUNNING');
  });

  it('should keep a frozen process from ending or releasing a run that moved on', async () => {
    const runId = await openGate(app, DEMO_GOAL);
    const runs = app.get(AgentRunRepository, { strict: false });
    const stored = await prisma.agentStep.count({ where: { agentRunId: runId } });
    await prisma.agentRun.update({ where: { id: runId }, data: { status: 'RUNNING' } });
    const known = stored - 1;
    const { period } = await prisma.agentRun.findUniqueOrThrow({
      where: { id: runId },
      select: { period: true },
    });

    await runs.releaseRun(runId, known);
    expect(await countReleased(runId)).toBe(0);
    await expect(
      runs.finishRun({
        sppgId: period.sppgId,
        runId,
        status: 'FAILED',
        phase: 'SOURCE',
        toolCallCount: 1,
        stoppedReason: null,
        errorCode: 'RUN_FAILED',
        errorMessage: 'basi',
        finishedAt: new Date(),
        knownSteps: known,
      }),
    ).rejects.toThrow('sudah dilanjutkan proses lain');
    expect(await prisma.agentRun.count({ where: { id: runId, status: 'RUNNING' } })).toBe(1);

    // The one that knows every step still may.
    await runs.releaseRun(runId, stored);
    expect(await countReleased(runId)).toBe(1);
    // And a heartbeat that was already on its way does not take it back.
    await runs.renewRun(runId);
    expect(await countReleased(runId)).toBe(1);
  });

  async function openGate(context: INestApplicationContext, goal: string): Promise<string> {
    const runId = await startRun(context, goal);
    await until(
      // The step is the loop's last write: the gate itself is open a moment earlier.
      () => prisma.agentStep.count({ where: { agentRunId: runId, toolName: 'request_approval' } }),
      1,
    );
    return runId;
  }

  async function sign(
    context: INestApplicationContext,
    runId: string,
    roles: readonly UserRole[],
  ): Promise<void> {
    const { id, payloadHash } = await prisma.approval.findFirstOrThrow({ where: { runId } });
    for (const role of roles) {
      const user = await prisma.user.findFirstOrThrow({ where: { role } });
      await context.get(ApprovalService, { strict: false }).decide({
        approvalId: id,
        user: { userId: user.id, sppgId: user.sppgId, role },
        body: { decision: 'APPROVE', payloadHash },
      });
    }
  }

  async function countReleased(runId: string): Promise<number> {
    return prisma.agentRun.count({ where: { id: runId, updatedAt: new Date(0) } });
  }
});

/** The process as a kill leaves it: the tool committed, nothing after that happened. */
async function dieAfterCommitOf(app: INestApplicationContext, tool: ToolName): Promise<void> {
  await app.get(OutboxWorker, { strict: false }).onModuleDestroy();
  const runs = app.get(AgentRunRepository, { strict: false });
  const record = runs.recordStep.bind(runs);
  runs.recordStep = (step) =>
    step.toolName === tool ? new Promise<void>(() => undefined) : record(step);
}

/** Opens the panel and reads until the server ends the stream. */
async function followToEnd(app: INestApplicationContext, runId: string): Promise<AgentEvent[]> {
  const stream = await app.get(RunStreamService, { strict: false }).open(runId);
  const events: AgentEvent[] = [];
  const panel = new Subscription();
  await new Promise<void>((resolve, reject) => {
    panel.add(
      stream.subscribe({
        next: (event) => {
          events.push(event);
          if (/^run\.(completed|failed|stopped)$/u.test(event.event)) {
            resolve();
          }
        },
        complete: resolve,
        error: reject,
      }),
    );
  });
  panel.unsubscribe();
  return events;
}

async function startRun(app: INestApplicationContext, goal = DEMO_GOAL): Promise<string> {
  const requester = await app.get(AuthRepository).findActiveUserByRole('PENGAWAS_KEUANGAN');
  if (requester === null) {
    throw new Error('Seed belum memuat PENGAWAS_KEUANGAN');
  }
  const { runId } = await app
    .get(AgentRunService)
    .start({ goal }, { userId: requester.id, sppgId: requester.sppgId, role: requester.role });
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
