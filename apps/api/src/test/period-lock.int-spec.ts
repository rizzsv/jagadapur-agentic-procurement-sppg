/**
 * Every way to write to a period, tried on a locked one (T-51, PRD.md US-5).
 *
 * Each case prepares a write that would succeed, locks the period behind its
 * back, and expects `PERIOD_LOCKED` with not one row changed.
 */

import { afterAll, beforeAll, beforeEach, describe, expect, it } from '@jest/globals';
import type { ToolName, UserRole } from '@dapurjaga/shared';

import type { PrismaClient } from '../generated/prisma/client.js';
import { Prisma } from '../generated/prisma/client.js';
import type { ToolContext } from '../modules/tools/domain/context.js';
import type { ToolOutcome } from '../modules/tools/tool-registry.js';
import {
  ACTIVE_PERIOD_SEQUENCE,
  PAYABLE_INVOICES,
  PREVIOUS_PERIOD_SEQUENCE,
  seedAll,
  SHORTFALL_INVOICE_NUMBER,
  SHORTFALL_PO_NUMBER,
  SHORTFALL_RECEIPT_ID,
  SPPG_CODE,
} from '../../prisma/seed/index.js';

import { buildAgentStack, type AgentStack } from './agent-stack.js';
import { createTestPrisma, ensureInitialRuleConfig, resetDatabase } from './integration-db.js';

const NOW = new Date('2027-01-04T03:00:00.000Z');
/** Everything a write to a period could touch, the trail aside. */
const TABLES = [
  'PurchaseOrder',
  'GoodsReceipt',
  'Invoice',
  'Payment',
  'SupplierClaim',
  'Quote',
  'RfqDispatch',
  'Approval',
  'ApprovalDecision',
  'OutboxMessage',
  'AgentRun',
  'Period',
];

describe('periode terkunci menolak semua write (T-51)', () => {
  let prisma: PrismaClient;
  let stack: AgentStack;
  let shopping: ToolContext;
  let closing: ToolContext;
  /** Calls that reached a supplier or the payment rail. */
  let calls: number;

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
    await stack.worker.onModuleDestroy();
    calls = 0;
    const claim = stack.portal.receiveClaim.bind(stack.portal);
    stack.portal.receiveClaim = (request) => {
      calls += 1;
      return claim(request);
    };
    const pay = stack.payments.createPayment.bind(stack.payments);
    stack.payments.createPayment = (request) => {
      calls += 1;
      return pay(request);
    };
    shopping = await contextOf(ACTIVE_PERIOD_SEQUENCE, 'Siapkan belanja untuk 4 Januari 2027.');
    closing = await contextOf(PREVIOUS_PERIOD_SEQUENCE, 'Tutup periode 3');
  });

  async function contextOf(sequence: number, goal: string): Promise<ToolContext> {
    const sppg = await prisma.sppg.findUniqueOrThrow({ where: { code: SPPG_CODE } });
    const period = await prisma.period.findUniqueOrThrow({
      where: { sppgId_sequence: { sppgId: sppg.id, sequence } },
    });
    const base = { sppgId: sppg.id, periodId: period.id, asOf: NOW, ruleConfigVersion: 1 };
    return { ...base, runId: await createRun(base, goal) };
  }

  async function createRun(target: { sppgId: string; periodId: string }, goal: string) {
    const { id } = await stack.runs.createRun({
      sppgId: target.sppgId,
      periodId: target.periodId,
      createdById: (await userOf('PENGAWAS_KEUANGAN')).userId,
      startedAt: NOW,
      createdByRole: 'PENGAWAS_KEUANGAN',
      goal,
      serviceDates: [],
      promptVersion: 'uji',
      model: 'manual',
      ruleConfigVersion: 1,
      mode: 'MANUAL',
    });
    await stack.runs.setStatus(id, 'RUNNING', 'SETTLE');
    return id;
  }

  async function userOf(role: UserRole) {
    const user = await prisma.user.findFirstOrThrow({ where: { role }, orderBy: { email: 'asc' } });
    return { userId: user.id, sppgId: user.sppgId, role };
  }

  const tool = (name: ToolName, args: object, ctx = shopping) =>
    stack.tools.runTool(name, args, ctx);

  const ask = (gate: string, targetIds: string[], ctx = shopping) =>
    tool('request_approval', { gate, targetIds, reason: 'Uji penjaga periode.' }, ctx);

  async function open(gate: string, ...targetIds: string[]): Promise<string> {
    return (dataOf(await ask(gate, targetIds)) as { approvalId: string }).approvalId;
  }

  async function decide(approvalId: string, role: UserRole): Promise<void> {
    const { payloadHash } = await prisma.approval.findUniqueOrThrow({ where: { id: approvalId } });
    await stack.approvals.decide({
      approvalId,
      user: await userOf(role),
      body: { decision: 'APPROVE', payloadHash },
    });
  }

  async function signedClaim(): Promise<string> {
    const approvalId = await open('G3', SHORTFALL_PO_NUMBER);
    await decide(approvalId, 'KEPALA_SPPG');
    return approvalId;
  }

  async function signedPayment(): Promise<string> {
    const approvalId = await open('G4', PAYABLE_INVOICES.matching.number);
    await decide(approvalId, 'KEPALA_SPPG');
    await decide(approvalId, 'MITRA');
    return approvalId;
  }

  const lockAll = () => prisma.period.updateMany({ data: { lockedAt: NOW, status: 'LOCKED' } });

  async function rows(): Promise<Record<string, unknown>> {
    const entries: [string, unknown][] = [];
    for (const table of TABLES) {
      entries.push([
        table,
        await prisma.$queryRaw`SELECT * FROM ${Prisma.raw(`"${table}"`)} ORDER BY "id"`,
      ]);
    }
    return Object.fromEntries(entries);
  }

  it.each<[string, () => Promise<() => Promise<unknown>>]>([
    [
      'RFQ ke pemasok (request_quotes)',
      ready(() => tool('request_quotes', { ingredientCodes: ['BERAS-MEDIUM'] })),
    ],
    [
      'draf PO (allocate_suppliers)',
      async () => {
        await tool('request_quotes', { ingredientCodes: ['BERAS-MEDIUM'] });
        return () => tool('allocate_suppliers', {});
      },
    ],
    [
      'pencocokan tagihan (match_invoice)',
      ready(() => tool('match_invoice', { invoiceIds: [SHORTFALL_INVOICE_NUMBER] })),
    ],
    ['permintaan G3', ready(() => ask('G3', [SHORTFALL_PO_NUMBER]))],
    ['permintaan G4', ready(() => ask('G4', [PAYABLE_INVOICES.matching.number]))],
    ['permintaan G5', ready(() => ask('G5', [], closing))],
    ['draf laporan', ready(() => tool('draft_period_report', {}, closing))],
    [
      'keputusan G3',
      async () => {
        const approvalId = await open('G3', SHORTFALL_PO_NUMBER);
        return () => decide(approvalId, 'KEPALA_SPPG');
      },
    ],
    [
      'keputusan G4',
      async () => {
        const approvalId = await open('G4', PAYABLE_INVOICES.matching.number);
        return () => decide(approvalId, 'MITRA');
      },
    ],
    [
      'klaim ke pemasok (propose_return)',
      async () => {
        const approvalId = await signedClaim();
        return () => tool('propose_return', { approvalId });
      },
    ],
    [
      'jadwal pembayaran (schedule_payment)',
      async () => {
        const approvalId = await signedPayment();
        return () => tool('schedule_payment', { approvalId });
      },
    ],
    ['run baru', ready(() => createRun(closing, 'Siapkan belanja untuk 14 Desember 2026.'))],
  ])('menolak %s dengan PERIOD_LOCKED', async (_name, prepare) => {
    const attempt = await prepare();
    await lockAll();
    const before = await rows();

    expect(await codeOf(attempt)).toBe('PERIOD_LOCKED');

    expect(await rows()).toEqual(before);
    expect(calls).toBe(0);
  });

  it.each<[string, () => Promise<unknown>]>([
    ['klaim', async () => tool('propose_return', { approvalId: await signedClaim() })],
    ['pembayaran', async () => tool('schedule_payment', { approvalId: await signedPayment() })],
  ])('tidak mengirim %s yang sudah antre', async (_name, queue) => {
    await queue();
    expect(await prisma.outboxMessage.count({ where: { status: 'PENDING' } })).toBe(1);
    await lockAll();
    const before = await rows();

    await stack.dispatcher.dispatchPending();

    expect(await rows()).toEqual(before);
    expect(calls).toBe(0);
  });

  it('mengunci menurut periode barangnya, bukan periode run', async () => {
    await prisma.period.update({ where: { id: closing.periodId }, data: { lockedAt: NOW } });

    // The chicken is the locked period's, the vegetables are the open one's.
    expect(await codeOf(() => ask('G3', [SHORTFALL_RECEIPT_ID]))).toBe('PERIOD_LOCKED');
    expect(await codeOf(() => ask('G4', [PAYABLE_INVOICES.matching.number]))).toBeNull();
  });

  it('melewati tagihan periode terkunci saat mencocokkan semuanya', async () => {
    await prisma.period.update({ where: { id: closing.periodId }, data: { lockedAt: NOW } });

    dataOf(await tool('match_invoice', {}));

    expect(
      await prisma.invoice.findFirstOrThrow({ where: { number: SHORTFALL_INVOICE_NUMBER } }),
    ).toMatchObject({ status: 'RECEIVED', matchResult: null });
  });

  it('menunggu write yang sedang berjalan sebelum mengunci', async () => {
    let release = (): void => undefined;
    const held = new Promise<void>((resolve) => (release = resolve));
    let started = (): void => undefined;
    const isHolding = new Promise<void>((resolve) => (started = resolve));
    const writer = prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT 1 FROM "Period" WHERE "id" = ${closing.periodId} FOR SHARE`;
      started();
      await held;
    });
    await isHolding;

    await expect(
      prisma.$transaction(
        (tx) =>
          tx.$queryRaw`SELECT 1 FROM "Period" WHERE "id" = ${closing.periodId} FOR UPDATE NOWAIT`,
      ),
    ).rejects.toThrow();
    release();
    await writer;
  });
});

/** A write that needs nothing prepared. */
function ready(attempt: () => Promise<unknown>): () => Promise<() => Promise<unknown>> {
  return () => Promise.resolve(attempt);
}

function dataOf(outcome: ToolOutcome): unknown {
  if (!outcome.ok) {
    throw new Error(`${outcome.error.code}: ${outcome.error.message}`);
  }
  return outcome.data;
}

/** The code of a refusal, from a tool's answer or from an HTTP error. */
async function codeOf(attempt: () => Promise<unknown>): Promise<string | null> {
  try {
    const outcome = (await attempt()) as Partial<ToolOutcome> | undefined;
    return outcome !== undefined && 'error' in outcome ? outcome.error.code : null;
  } catch (error) {
    const thrown = error as {
      code?: string;
      getStatus?: () => number;
      getResponse?: () => unknown;
    };
    if (thrown.getStatus !== undefined) {
      expect(thrown.getStatus()).toBe(409);
      return (thrown.getResponse?.() as { error: { code: string } }).error.code;
    }
    return thrown.code ?? String(error);
  }
}
