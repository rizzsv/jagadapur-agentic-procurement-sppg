/**
 * Approved purchase orders reaching the supplier, over a real Postgres (T-39).
 *
 * The claims here are about transactions: nothing is queued without a valid G1,
 * two executions queue one set, two dispatchers call the supplier once, and a
 * process that dies between the commit and the sending loses nothing.
 */

import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from '@jest/globals';
import {
  G1ApprovalPayloadSchema,
  SendPurchaseOrdersResultSchema,
  type G1ApprovalPayload,
  type ReceivePurchaseOrderRequest,
} from '@dapurjaga/shared';

import { ConfigService } from '../../config/config.service.js';
import { parseEnv } from '../../config/env.schema.js';
import type { PrismaClient } from '../../generated/prisma/client.js';
import type { PrismaService } from '../../prisma/prisma.service.js';
import { buildAgentStack, type AgentStack } from '../../test/agent-stack.js';
import {
  createTestPrisma,
  ensureInitialRuleConfig,
  resetDatabase,
} from '../../test/integration-db.js';
import { Orchestrator } from '../agent/application/orchestrator.js';
import { AgentRuntime } from '../agent/infrastructure/agent-runtime.js';
import { RuleBasedPlanner } from '../agent/infrastructure/rule-based-planner.js';
import type { ToolContext } from '../tools/domain/context.js';
import type { ToolOutcome } from '../tools/tool-registry.js';
import { ACTIVE_PERIOD_SEQUENCE, SPPG_CODE, seedAll } from '../../../prisma/seed/index.js';

import { MAX_SEND_ATTEMPTS } from './domain/purchase-order-message.js';
import { OutboxDispatcher } from './outbox.dispatcher.js';
import { OutboxRepository } from './outbox.repository.js';

const NOW = new Date('2027-01-04T03:00:00.000Z');
const TOOL = 'send_purchase_orders';

describe('pengiriman PO lewat outbox (T-39)', () => {
  let prisma: PrismaClient;
  let stack: AgentStack;
  let ctx: ToolContext;
  let approvalId: string;
  let payload: G1ApprovalPayload;
  let createdById: string;
  /** Every request the supplier's side received. */
  let received: ReceivePurchaseOrderRequest[];
  /** Replaced by a test that wants the supplier to misbehave. */
  let beforeAck: (request: ReceivePurchaseOrderRequest) => Promise<void>;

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
    stack = buildAgentStack(prisma, NOW);
    received = [];
    beforeAck = () => Promise.resolve();
    const acknowledge = stack.portal.receivePurchaseOrder.bind(stack.portal);
    stack.portal.receivePurchaseOrder = async (request) => {
      received.push(request);
      await beforeAck(request);
      return acknowledge(request);
    };
    // Stopped, so each test decides when sending happens. The trigger has its
    // own test below.
    await stack.worker.onModuleDestroy();

    await reachG1();
  });

  afterEach(async () => {
    await stack.worker.onModuleDestroy();
  });

  /** A real run in manual mode, up to the G1 it asks for. */
  async function reachG1(): Promise<void> {
    const sppg = await prisma.sppg.findUniqueOrThrow({ where: { code: SPPG_CODE } });
    const period = await prisma.period.findUniqueOrThrow({
      where: { sppgId_sequence: { sppgId: sppg.id, sequence: ACTIVE_PERIOD_SEQUENCE } },
    });
    createdById = await userId('PENGAWAS_KEUANGAN');
    ctx = { sppgId: sppg.id, periodId: period.id, asOf: NOW, ruleConfigVersion: 1, runId: null };
    ctx = { ...ctx, runId: await createRun() };

    const config = new ConfigService(
      parseEnv({ DATABASE_URL: 'postgresql://uji', AGENT_MODE: 'manual' }),
    );
    const runtime = new AgentRuntime(config, new RuleBasedPlanner(), () => NOW);
    const outcome = await new Orchestrator(stack.runs, stack.tools, runtime).run(
      {
        runId: ctx.runId ?? '',
        goal: 'Siapkan belanja untuk 4 Januari 2027.',
        serviceDates: [],
        sppgName: sppg.name,
        ctx,
      },
      () => undefined,
    );
    expect(outcome.status).toBe('WAITING_APPROVAL');

    const approval = await prisma.approval.findFirstOrThrow({ where: { runId: ctx.runId ?? '' } });
    approvalId = approval.id;
    payload = G1ApprovalPayloadSchema.parse(approval.payload);
  }

  async function createRun(): Promise<string> {
    const { id } = await stack.runs.createRun({
      sppgId: ctx.sppgId,
      periodId: ctx.periodId,
      createdById,
      startedAt: NOW,
      createdByRole: 'PENGAWAS_KEUANGAN',
      goal: 'Siapkan belanja untuk 4 Januari 2027.',
      serviceDates: [],
      promptVersion: 'uji',
      model: 'manual',
      ruleConfigVersion: 1,
      mode: 'MANUAL',
    });
    return id;
  }

  async function userId(role: 'PENGAWAS_KEUANGAN' | 'KEPALA_SPPG'): Promise<string> {
    return (await prisma.user.findFirstOrThrow({ where: { role }, select: { id: true } })).id;
  }

  async function decide(decision: 'APPROVE' | 'REJECT' = 'APPROVE'): Promise<void> {
    const { payloadHash } = await prisma.approval.findUniqueOrThrow({ where: { id: approvalId } });
    await stack.approvals.decide({
      approvalId,
      user: { userId: await userId('KEPALA_SPPG'), sppgId: ctx.sppgId, role: 'KEPALA_SPPG' },
      body: { decision, payloadHash, ...(decision === 'REJECT' ? { reason: 'Mahal.' } : {}) },
    });
  }

  function send(args: Record<string, unknown> = {}, runCtx = ctx): Promise<ToolOutcome> {
    return stack.tools.runTool(TOOL, { approvalId, ...args }, runCtx);
  }

  function codeOf(outcome: ToolOutcome): string | null {
    return outcome.ok ? null : outcome.error.code;
  }

  const poIds = (): string[] => payload.orders.map((order) => order.poDraftId);

  /** How many of the approved orders are in each status, and the same of the outbox. */
  async function statuses(): Promise<{ orders: unknown; outbox: unknown }> {
    const orders = await prisma.purchaseOrder.findMany({ where: { id: { in: poIds() } } });
    const outbox = await prisma.outboxMessage.findMany();
    const count = (rows: readonly { status: string }[]): Record<string, number> =>
      rows.reduce<Record<string, number>>(
        (sum, { status }) => ({ ...sum, [status]: (sum[status] ?? 0) + 1 }),
        {},
      );
    return { orders: count(orders), outbox: count(outbox) };
  }

  async function auditOf(action: string) {
    return prisma.auditEvent.findMany({ where: { action }, orderBy: { seq: 'asc' } });
  }

  async function expectNothingQueued(): Promise<void> {
    expect(await statuses()).toEqual({ orders: { DRAFT: poIds().length }, outbox: {} });
    expect(received).toEqual([]);
  }

  describe('tanpa G1 yang sah', () => {
    it.each<[string, () => Promise<ToolOutcome>, string]>([
      [
        'approval tidak ada',
        async () => send({ approvalId: 'apr-tidak-ada' }),
        'APPROVAL_REQUIRED',
      ],
      ['masih pending', async () => send(), 'APPROVAL_REQUIRED'],
      [
        'ditolak',
        async () => {
          await decide('REJECT');
          return send();
        },
        'APPROVAL_REQUIRED',
      ],
      [
        'kedaluwarsa',
        async () => {
          await decide();
          await prisma.approval.update({
            where: { id: approvalId },
            data: { expiresAt: new Date(NOW.getTime() - 1_000) },
          });
          return send();
        },
        'APPROVAL_EXPIRED',
      ],
      [
        'milik run lain',
        async () => {
          await decide();
          return send({}, { ...ctx, runId: await createRun() });
        },
        'APPROVAL_REQUIRED',
      ],
      [
        'gerbang lain',
        async () => {
          await decide();
          await prisma.approval.update({ where: { id: approvalId }, data: { gate: 'G4' } });
          return send();
        },
        'APPROVAL_REQUIRED',
      ],
    ])('tidak mengantrekan apa pun: %s', async (_name, attempt, code) => {
      expect(codeOf(await attempt())).toBe(code);
      await expectNothingQueued();
    });

    it('menolak draf yang harganya berubah sesudah disetujui', async () => {
      await decide();
      const [id = ''] = poIds();
      await prisma.purchaseOrder.update({
        where: { id },
        data: { totalRupiah: { increment: 1_000n } },
      });

      expect(codeOf(await send())).toBe('APPROVAL_HASH_MISMATCH');
      await expectNothingQueued();
    });
  });

  describe('mengantrekan', () => {
    it('membuat satu pesan per PO, lalu semuanya terkirim', async () => {
      await decide();

      const outcome = await send();

      const result = SendPurchaseOrdersResultSchema.parse(outcome.ok ? outcome.data : null);
      expect(result).toMatchObject({ queuedCount: 15, totalRupiah: payload.grandTotalRupiah });
      expect(result.orders.map((order) => order.poId)).toEqual(poIds());
      // Queued and nothing more: no supplier has been asked yet.
      expect(await statuses()).toEqual({ orders: { APPROVED: 15 }, outbox: { PENDING: 15 } });
      expect(received).toEqual([]);
      const messages = await prisma.outboxMessage.findMany();
      expect(messages.map((message) => message.idempotencyKey).sort()).toEqual(
        poIds()
          .map((poId) => `${approvalId}:send_purchase_orders:${poId}`)
          .sort(),
      );
      expect(new Set(messages.map((message) => message.approvalId))).toEqual(new Set([approvalId]));

      await stack.dispatcher.dispatchPending();

      expect(await statuses()).toEqual({ orders: { SENT: 15 }, outbox: { SENT: 15 } });
      const sent = await prisma.purchaseOrder.findMany({ where: { id: { in: poIds() } } });
      expect(sent.every((order) => order.sentAt !== null)).toBe(true);
      // The supplier got what was signed, line for line.
      for (const order of payload.orders) {
        const request = received.find((entry) => entry.poId === order.poDraftId);
        expect(request?.lines).toEqual(
          order.lines.map(({ ingredientCode, quantity, unitPriceRupiah }) => ({
            ingredientCode,
            quantity,
            unitPriceRupiah,
          })),
        );
      }
    });

    it('mencatat PO yang diantrekan dan nomor konfirmasinya, tanpa teks pemasok', async () => {
      await decide();
      await send();
      await stack.dispatcher.dispatchPending();

      const [queued, ...rest] = await auditOf('PO_QUEUED');
      expect(rest).toEqual([]);
      expect(queued).toMatchObject({ entityId: approvalId, runId: ctx.runId, actorType: 'AGENT' });
      const sent = await auditOf('PO_SENT');
      expect(sent.map((event) => event.entityId).sort()).toEqual(poIds().sort());
      for (const event of sent) {
        expect(event).toMatchObject({ actorType: 'SYSTEM', runId: ctx.runId });
        expect(event.data).toMatchObject({
          confirmationNumber: expect.stringMatching(/^ACK-/u) as unknown as string,
        });
        expect(event.data).not.toHaveProperty('supplierNote');
      }
      expect(await stack.audit.verifyActive()).toMatchObject({ valid: true });
    });

    it('meloloskan tepat satu dari dua eksekusi paralel', async () => {
      await decide();

      const outcomes = await Promise.all([send(), send()]);

      expect(outcomes.map(codeOf).sort()).toEqual(['APPROVAL_CONSUMED', null]);
      expect(await statuses()).toEqual({ orders: { APPROVED: 15 }, outbox: { PENDING: 15 } });
    });

    it('menolak targetIds yang berbeda, dan persetujuannya masih bisa dipakai', async () => {
      await decide();
      const [first = '', ...others] = poIds();

      expect(codeOf(await send({ targetIds: [first] }))).toBe('TOOL_STATE_INVALID');
      expect(codeOf(await send({ targetIds: [...others, 'po-lain'] }))).toBe('TOOL_STATE_INVALID');
      await expectNothingQueued();

      // The same set in another order is the same set.
      expect(codeOf(await send({ targetIds: poIds().reverse() }))).toBeNull();
    });

    it('tidak mengantrekan apa pun di periode yang sudah dikunci', async () => {
      await decide();
      await prisma.period.update({ where: { id: ctx.periodId }, data: { lockedAt: NOW } });

      expect(codeOf(await send())).toBe('PERIOD_LOCKED');
      await expectNothingQueued();
    });

    it('tidak mengirim PO yang sudah antre kalau periodenya terlanjur dikunci', async () => {
      await decide();
      await send();
      await prisma.period.update({ where: { id: ctx.periodId }, data: { lockedAt: NOW } });

      await stack.dispatcher.dispatchPending();

      expect(received).toEqual([]);
      expect(await statuses()).toEqual({ orders: { APPROVED: 15 }, outbox: { PENDING: 15 } });
    });
  });

  describe('mengirim', () => {
    beforeEach(async () => {
      await decide();
      expect((await send()).ok).toBe(true);
    });

    it('memanggil pemasok sekali walau dua dispatcher berebut', async () => {
      // Slow enough that both dispatchers are inside the same message.
      beforeAck = () => new Promise((resolve) => setTimeout(resolve, 20));

      await Promise.all([stack.dispatcher.dispatchPending(), stack.dispatcher.dispatchPending()]);
      await stack.dispatcher.dispatchPending();

      expect(received).toHaveLength(15);
      expect(await statuses()).toEqual({ orders: { SENT: 15 }, outbox: { SENT: 15 } });
      expect(await auditOf('PO_SENT')).toHaveLength(15);
    });

    it('mengirim sisa antrean dari proses yang mati, saat proses baru mulai', async () => {
      // The first process committed and never sent. A second one starts with
      // nothing but the database.
      const restarted = buildAgentStack(prisma, NOW);

      restarted.worker.onApplicationBootstrap();
      await eventually(async () => {
        expect(await statuses()).toEqual({ orders: { SENT: 15 }, outbox: { SENT: 15 } });
      });
      await restarted.worker.onModuleDestroy();
    });

    it('tidak mengirim ulang pesan SENT sesudah pemasok lupa ACK-nya', async () => {
      await stack.dispatcher.dispatchPending();
      const before = await prisma.purchaseOrder.findMany({ where: { id: { in: poIds() } } });

      // A new portal has no memory of the acknowledgements.
      await buildAgentStack(prisma, NOW).dispatcher.dispatchPending();

      expect(await prisma.purchaseOrder.findMany({ where: { id: { in: poIds() } } })).toEqual(
        before,
      );
      expect(await auditOf('PO_SENT')).toHaveLength(15);
    });

    it('mencoba lagi sesudah pemasok pulih, dengan key yang sama', async () => {
      const [failing = ''] = poIds();
      beforeAck = failFor(failing);
      await stack.dispatcher.dispatchPending();

      expect(await statuses()).toEqual({
        orders: { SENT: 14, APPROVED: 1 },
        outbox: { SENT: 14, PENDING: 1 },
      });
      const message = await prisma.outboxMessage.findFirstOrThrow({ where: { status: 'PENDING' } });
      expect(message).toMatchObject({ attempts: 1, lastError: 'Portal mati.' });

      beforeAck = () => Promise.resolve();
      await stack.dispatcher.dispatchPending();

      expect(await statuses()).toEqual({ orders: { SENT: 15 }, outbox: { SENT: 15 } });
      const keys = received.filter(({ poId }) => poId === failing).map((r) => r.idempotencyKey);
      expect(keys).toHaveLength(2);
      expect(new Set(keys).size).toBe(1);
    });

    it('menyerah sebagai FAILED di batas percobaan, dan PO lain tetap terkirim', async () => {
      const [failing = ''] = poIds();
      beforeAck = failFor(failing);

      for (let attempt = 0; attempt < MAX_SEND_ATTEMPTS + 2; attempt += 1) {
        await stack.dispatcher.dispatchPending();
      }

      expect(await statuses()).toEqual({
        orders: { SENT: 14, APPROVED: 1 },
        outbox: { SENT: 14, FAILED: 1 },
      });
      expect(received.filter(({ poId }) => poId === failing)).toHaveLength(MAX_SEND_ATTEMPTS);
      const failed = await auditOf('PO_SEND_FAILED');
      expect(failed).toHaveLength(1);
      expect(failed[0]).toMatchObject({ entityId: failing, actorType: 'SYSTEM' });
      // The supplier's words stay on the message row, out of the trail.
      expect(JSON.stringify(failed[0]?.data)).not.toContain('Portal mati');
    });
  });

  describe('pemasok yang tidak pernah menjawab', () => {
    let silent: string;

    /** Leaves one order without an answer; the deadline is the test's own. */
    function dispatcherWaiting(deadlineMs: number): OutboxDispatcher {
      const outbox = new OutboxRepository(prisma as unknown as PrismaService, stack.audit);
      return new OutboxDispatcher(outbox, stack.channels, deadlineMs);
    }

    beforeEach(async () => {
      await decide();
      expect((await send()).ok).toBe(true);
      // The first in the queue, so every other order has to get past it.
      [silent = ''] = poIds();
      beforeAck = ({ poId }) =>
        poId === silent ? new Promise(() => undefined) : Promise.resolve();
    });

    it('dihitung sebagai percobaan gagal, tidak menahan PO lain, dan berakhir FAILED', async () => {
      const dispatcher = dispatcherWaiting(50);

      await dispatcher.dispatchPending();

      expect(await statuses()).toEqual({
        orders: { SENT: 14, APPROVED: 1 },
        outbox: { SENT: 14, PENDING: 1 },
      });
      const unanswered = { idempotencyKey: `${approvalId}:send_purchase_orders:${silent}` };
      const lastError = 'Pemasok tidak menjawab dalam 0.05 detik.';
      expect(await prisma.outboxMessage.findUnique({ where: unanswered })).toMatchObject({
        status: 'PENDING',
        attempts: 1,
        lastError,
      });

      for (let attempt = 1; attempt < MAX_SEND_ATTEMPTS; attempt += 1) {
        await dispatcher.dispatchPending();
      }

      expect(await prisma.outboxMessage.findUnique({ where: unanswered })).toMatchObject({
        status: 'FAILED',
        attempts: MAX_SEND_ATTEMPTS,
        lastError,
      });
      expect(await statuses()).toEqual({
        orders: { SENT: 14, APPROVED: 1 },
        outbox: { SENT: 14, FAILED: 1 },
      });
      expect(await auditOf('PO_SEND_FAILED')).toHaveLength(1);
    });

    it('tetap tercatat kalau tenggatnya melewati batas transaksi bawaan Prisma', async () => {
      // Prisma ends a transaction after five seconds unless told otherwise.
      const message = await prisma.outboxMessage.findUniqueOrThrow({
        where: { idempotencyKey: `${approvalId}:send_purchase_orders:${silent}` },
      });

      await dispatcherWaiting(5_500).dispatch(message.id);

      expect(
        await prisma.outboxMessage.findUniqueOrThrow({ where: { id: message.id } }),
      ).toMatchObject({ status: 'PENDING', attempts: 1 });
    });
  });

  it('memicu pengiriman sendiri sesudah transaksi gerbang selesai', async () => {
    const live = buildAgentStack(prisma, NOW);
    await decide();

    await live.tools.runTool(TOOL, { approvalId }, ctx);

    await eventually(async () => {
      expect(await statuses()).toEqual({ orders: { SENT: 15 }, outbox: { SENT: 15 } });
    });
    await live.worker.onModuleDestroy();
  });

  function failFor(failing: string) {
    return ({ poId }: ReceivePurchaseOrderRequest): Promise<void> =>
      poId === failing ? Promise.reject(new Error('Portal mati.')) : Promise.resolve();
  }
});

/** Retries an assertion while background work finishes. */
async function eventually(check: () => Promise<void>): Promise<void> {
  const deadline = Date.now() + 10_000;
  for (;;) {
    try {
      await check();
      return;
    } catch (error) {
      if (Date.now() > deadline) {
        throw error;
      }
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
  }
}
