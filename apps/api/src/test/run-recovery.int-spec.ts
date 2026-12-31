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
import { PAYABLE_INVOICES, seedAll, SHORTFALL_PO_NUMBER } from '../../prisma/seed/index.js';

import { createDemoContext, DEMO_GOAL, runDemoGoal } from './demo-app.js';
import { createTestPrisma, ensureInitialRuleConfig, resetDatabase } from './integration-db.js';

const GOLDEN = { drafts: 15, totalRupiah: 25_776_112n };
const NO_ORDERS = { orders: 0, suppliers: 0 };

/** The three tools that send something out, and what each leaves behind. */
const EFFECTS = [
  {
    gate: 'G3',
    goal: `Tindak lanjuti barang kurang ${SHORTFALL_PO_NUMBER}.`,
    signers: ['KEPALA_SPPG'],
    tool: 'propose_return',
    sentAction: 'SUPPLIER_CLAIM_SENT',
    messages: 1,
    summary: `Klaim ${SHORTFALL_PO_NUMBER}: potong tagihan Rp320.000 diterima portal pemasok.`,
  },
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
] as const;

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
    await acceptOutbox();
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

  it.each(EFFECTS)(
    'should end COMPLETED when killed right after $tool committed ($gate)',
    async ({ goal, signers, tool, sentAction, messages, summary }) => {
      const runId = await openGate(app, goal);
      await sign(app, runId, signers);
      await dieAfterCommitOf(app, tool);
      const doomed = (await app.get(RunStreamService, { strict: false }).open(runId)).subscribe();
      await until(() => prisma.outboxMessage.count({ where: { status: 'PENDING' } }), messages);
      // What the next process will find: spent, queued, and nothing sent yet.
      expect(await prisma.approval.findFirst({ where: { runId } })).toMatchObject({
        status: 'CONSUMED',
      });
      expect(await prisma.outboxMessage.count({ where: { status: { not: 'PENDING' } } })).toBe(0);
      expect(await prisma.auditEvent.count({ where: { action: sentAction } })).toBe(0);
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
        expect(await countOrderedSuppliers()).toEqual(
          tool === 'send_purchase_orders' ? { orders: messages, suppliers: messages } : NO_ORDERS,
        );
        expect(await prisma.approval.count({ where: { runId } })).toBe(1);
      } finally {
        await next.close();
      }
    },
  );

  it.each(EFFECTS)(
    'should undo $tool as a whole when the queue refuses it, and do it once on a new run ($gate)',
    async ({ gate, goal, signers, tool, sentAction, messages }) => {
      const runId = await openGate(app, goal);
      await sign(app, runId, signers);
      const before = await countWritten();
      await refuseOutbox();

      const events = await followToEnd(app, runId);

      // Ended, and not as if it had gone out.
      expect(events.map(({ event }) => event)).not.toContain('run.completed');
      const failed = await prisma.agentRun.findUniqueOrThrow({ where: { id: runId } });
      expect(failed).toMatchObject({ status: 'FAILED', errorCode: 'RUN_FAILED' });
      expect(failed.finishedAt).not.toBeNull();
      // The panel hears what to do, not what the database said.
      expect(events.at(-1)).toMatchObject({
        event: 'run.failed',
        errorMessage: 'Run gagal karena gangguan di server. Mulai run baru untuk mencoba lagi.',
      });
      expect(failed.errorMessage).toContain('antrean uji menolak');
      // Every write of the transaction is gone, the used approval included.
      expect(await prisma.approval.findFirst({ where: { runId } })).toMatchObject({
        status: 'APPROVED',
        consumedAt: null,
        consumedByTool: null,
      });
      expect(await countWritten()).toEqual(before);
      expect(await prisma.outboxMessage.count()).toBe(0);
      expect(
        await prisma.auditEvent.count({
          where: {
            action: {
              in: [
                'APPROVAL_CONSUMED',
                'PO_QUEUED',
                'PAYMENT_QUEUED',
                'SUPPLIER_CLAIM_QUEUED',
                sentAction,
                'AGENT_RUN_COMPLETED',
              ],
            },
          },
        }),
      ).toBe(0);

      // Once the database is well again the ended run stays ended, and a new run
      // with its own signature is the way through.
      await acceptOutbox();
      expect((await followToEnd(app, runId)).at(-1)).toMatchObject({ event: 'run.failed' });
      expect(await prisma.outboxMessage.count()).toBe(0);
      const retryId = await openGate(app, goal);
      await sign(app, retryId, signers);
      expect((await followToEnd(app, retryId)).at(-1)).toMatchObject({ event: 'run.completed' });
      await until(() => prisma.outboxMessage.count({ where: { status: 'SENT' } }), messages);
      expect(await prisma.outboxMessage.count()).toBe(messages);
      expect(await prisma.auditEvent.count({ where: { action: sentAction } })).toBe(messages);
      expect(await countOrderedSuppliers()).toEqual(
        tool === 'send_purchase_orders' ? { orders: messages, suppliers: messages } : NO_ORDERS,
      );
      expect(await prisma.approval.count({ where: { gate, status: 'CONSUMED' } })).toBe(1);
    },
  );

  /** Fails the queue's insert after the row is written, as late as it can fail. */
  async function refuseOutbox(): Promise<void> {
    await prisma.$executeRawUnsafe(
      `CREATE OR REPLACE FUNCTION uji_tolak_outbox() RETURNS trigger LANGUAGE plpgsql AS $$
       BEGIN RAISE EXCEPTION 'antrean uji menolak'; END $$`,
    );
    await prisma.$executeRawUnsafe(
      `CREATE TRIGGER uji_tolak_outbox AFTER INSERT ON "OutboxMessage"
       FOR EACH ROW EXECUTE FUNCTION uji_tolak_outbox()`,
    );
  }

  async function acceptOutbox(): Promise<void> {
    await prisma.$executeRawUnsafe('DROP TRIGGER IF EXISTS uji_tolak_outbox ON "OutboxMessage"');
    await prisma.$executeRawUnsafe('DROP FUNCTION IF EXISTS uji_tolak_outbox()');
  }

  /** The rows the three tools change before they queue. */
  async function countWritten() {
    return {
      drafts: await prisma.purchaseOrder.count({ where: { status: 'DRAFT' } }),
      payments: await prisma.payment.count(),
      claims: await prisma.supplierClaim.count(),
      paidInvoices: await prisma.invoice.count({ where: { status: 'PAID' } }),
    };
  }

  /** Orders that went out, and to how many different suppliers. */
  async function countOrderedSuppliers() {
    const sent = await prisma.auditEvent.findMany({
      where: { action: 'PO_SENT' },
      select: { entityId: true },
    });
    const orders = await prisma.purchaseOrder.findMany({
      where: { id: { in: sent.map(({ entityId }) => entityId) } },
      select: { supplierId: true },
    });
    return {
      orders: sent.length,
      suppliers: new Set(orders.map(({ supplierId }) => supplierId)).size,
    };
  }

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
