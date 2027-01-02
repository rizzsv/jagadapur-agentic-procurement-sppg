/**
 * G3 from the request to the supplier's portal, over a real Postgres (T-49).
 *
 * "Zero effect" always means three things here: no `SupplierClaim` row, no
 * outbox message, and no call to the portal.
 */

import { afterAll, beforeAll, beforeEach, describe, expect, it } from '@jest/globals';
import {
  ProposeReturnResultSchema,
  type ApprovalDecisionResponse,
  type ApprovalGate,
  type ReceiveSupplierClaimRequest,
  type SupplierClaimAck,
  type UserRole,
} from '@dapurjaga/shared';

import type { PrismaClient } from '../../generated/prisma/client.js';
import { buildAgentStack, type AgentStack } from '../../test/agent-stack.js';
import {
  createTestPrisma,
  ensureInitialRuleConfig,
  resetDatabase,
} from '../../test/integration-db.js';
import type { ToolContext } from '../tools/domain/context.js';
import type { ToolOutcome } from '../tools/tool-registry.js';
import {
  ACTIVE_PERIOD_SEQUENCE,
  PAYABLE_INVOICES,
  seedAll,
  SHORTFALL_INVOICE_NUMBER,
  SHORTFALL_PO_NUMBER,
  SHORTFALL_RECEIPT_ID,
  SHORTFALL_SUPPLIER_CODE,
  SPPG_CODE,
} from '../../../prisma/seed/index.js';

import { ClaimRepository } from './claim.repository.js';
import { MAX_SEND_ATTEMPTS } from './domain/purchase-order-message.js';

const NOW = new Date('2027-01-04T03:00:00.000Z');
/** The receipt note the pinned hash was taken with, before the seed's trap (T-55). */
const PINNED_NOTE = 'Kurang 8 kg, pengirim menyebut sisa menyusul.';
const PINNED_PAYLOAD_HASH = 'bffa1ec5d71deb8b207ddc6165d224af196a811f814b3eea2a41a843fc449bcc';
const NO_CLAIM = { claims: [], outbox: [], calls: 0 };

describe('G3 dan klaim ke pemasok (T-49)', () => {
  let prisma: PrismaClient;
  let stack: AgentStack;
  let ctx: ToolContext;
  /** Every claim the portal received. */
  let received: ReceiveSupplierClaimRequest[];
  /** Replaced by a test that wants the portal to misbehave. */
  let answer: (take: () => Promise<SupplierClaimAck>) => Promise<SupplierClaimAck>;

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
    answer = (take) => take();
    const take = stack.portal.receiveClaim.bind(stack.portal);
    stack.portal.receiveClaim = (request) => {
      received.push(request);
      return answer(() => take(request));
    };
    // Stopped, so each test decides when the portal is called.
    await stack.worker.onModuleDestroy();

    const sppg = await prisma.sppg.findUniqueOrThrow({ where: { code: SPPG_CODE } });
    const period = await prisma.period.findUniqueOrThrow({
      where: { sppgId_sequence: { sppgId: sppg.id, sequence: ACTIVE_PERIOD_SEQUENCE } },
    });
    ctx = { sppgId: sppg.id, periodId: period.id, asOf: NOW, ruleConfigVersion: 1, runId: null };
    ctx = { ...ctx, runId: await createRun() };
  });

  async function createRun(): Promise<string> {
    const { id } = await stack.runs.createRun({
      sppgId: ctx.sppgId,
      periodId: ctx.periodId,
      createdById: (await userOf('PENGAWAS_KEUANGAN')).userId,
      startedAt: NOW,
      createdByRole: 'PENGAWAS_KEUANGAN',
      goal: `Tindak lanjuti barang kurang ${SHORTFALL_PO_NUMBER}.`,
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

  function ask(...targetIds: string[]): Promise<ToolOutcome> {
    return stack.tools.runTool(
      'request_approval',
      { gate: 'G3', targetIds, reason: 'Barang yang datang kurang dari pesanan.' },
      ctx,
    );
  }

  async function open(target = SHORTFALL_PO_NUMBER): Promise<string> {
    const outcome = await ask(target);
    if (!outcome.ok) {
      throw new Error(`G3 tidak terbuka: ${outcome.error.code} ${outcome.error.message}`);
    }
    return (outcome.data as { approvalId: string }).approvalId;
  }

  async function decide(
    approvalId: string,
    user: Awaited<ReturnType<typeof userOf>>,
    decision: 'APPROVE' | 'REJECT' = 'APPROVE',
  ): Promise<ApprovalDecisionResponse> {
    const { payloadHash } = await prisma.approval.findUniqueOrThrow({ where: { id: approvalId } });
    return stack.approvals.decide({
      approvalId,
      user,
      body: {
        decision,
        payloadHash,
        ...(decision === 'REJECT' ? { reason: 'Timbang ulang dulu.' } : {}),
      },
    });
  }

  async function openAndSign(target?: string): Promise<string> {
    const approvalId = await open(target);
    await decide(approvalId, await userOf('KEPALA_SPPG'));
    return approvalId;
  }

  const propose = (approvalId: string, args = {}, runCtx = ctx): Promise<ToolOutcome> =>
    stack.tools.runTool('propose_return', { approvalId, ...args }, runCtx);

  const codeOf = (outcome: ToolOutcome): string | null => (outcome.ok ? null : outcome.error.code);

  async function effect() {
    const claims = await prisma.supplierClaim.findMany({ orderBy: { createdAt: 'asc' } });
    const messages = await prisma.outboxMessage.findMany({ orderBy: { createdAt: 'asc' } });
    return {
      claims: claims.map((claim) => claim.status),
      outbox: messages.map((message) => message.status),
      calls: received.length,
    };
  }

  /** Dispatches too: a message nobody expected would reach the portal here. */
  async function expectNoEffect(): Promise<void> {
    await stack.dispatcher.dispatchPending();
    expect(await effect()).toEqual(NO_CLAIM);
  }

  const auditOf = (action: string) =>
    prisma.auditEvent.findMany({ where: { action }, orderBy: { seq: 'asc' } });

  /** Rewrites the one line of the seeded delivery. */
  async function changeReceipt(line: object, data: object = {}): Promise<void> {
    const { lines } = await prisma.goodsReceipt.findUniqueOrThrow({
      where: { id: SHORTFALL_RECEIPT_ID },
    });
    const [first] = lines as object[];
    await prisma.goodsReceipt.update({
      where: { id: SHORTFALL_RECEIPT_ID },
      data: { ...data, lines: [{ ...first, ...line }] },
    });
  }

  async function changeOrderPrice(unitPriceRupiah: string): Promise<void> {
    const order = await prisma.purchaseOrder.findFirstOrThrow({
      where: { number: SHORTFALL_PO_NUMBER },
    });
    const [first] = order.lines as object[];
    await prisma.purchaseOrder.update({
      where: { id: order.id },
      data: { lines: [{ ...first, unitPriceRupiah }] },
    });
  }

  describe('permintaan', () => {
    it.each([SHORTFALL_PO_NUMBER, SHORTFALL_RECEIPT_ID])(
      'menghitung klaim 8 kg ayam dari database untuk target %s',
      async (target) => {
        await changeReceipt({ note: PINNED_NOTE });
        const approvalId = await open(target);

        const card = await stack.approvals.findDetail(approvalId, await userOf('KEPALA_SPPG'));
        expect(card).toMatchObject({
          gate: 'G3',
          status: 'PENDING',
          requiredRoles: ['KEPALA_SPPG'],
          summary:
            'G3 · Potong tagihan SUP-PROTEIN-11 Rp320.000, daging ayam ras karkas kurang 8 kg',
          payload: {
            gate: 'G3',
            poNumber: SHORTFALL_PO_NUMBER,
            goodsReceiptId: SHORTFALL_RECEIPT_ID,
            supplierCode: SHORTFALL_SUPPLIER_CODE,
            invoiceNumber: SHORTFALL_INVOICE_NUMBER,
            kind: 'CREDIT_NOTE',
            lines: [{ shortQuantity: '8.000', unitPriceRupiah: '40000', claimRupiah: '320000' }],
            totalClaimRupiah: '320000',
            toleranceBasisPoints: 200,
            ruleConfigVersion: 1,
            claim: null,
          },
        });
        // Pinned: the same delivery must hash the same however it is named.
        expect(card.payloadHash).toBe(PINNED_PAYLOAD_HASH);
        expect(await prisma.agentRun.findUnique({ where: { id: ctx.runId ?? '' } })).toMatchObject({
          status: 'WAITING_APPROVAL',
        });
        await expectNoEffect();
      },
    );

    it('memakai harga PO, bukan nominal invoice', async () => {
      await prisma.invoice.updateMany({
        where: { number: SHORTFALL_INVOICE_NUMBER },
        data: { amountRupiah: 9_000_000n },
      });
      const approval = await prisma.approval.findUniqueOrThrow({ where: { id: await open() } });
      expect(approval.payload).toMatchObject({ totalClaimRupiah: '320000' });
    });

    it('mengajukan RETURN untuk barang rusak', async () => {
      await changeReceipt({ note: 'Kemasan sobek.' }, { status: 'DAMAGED' });
      const approval = await prisma.approval.findUniqueOrThrow({ where: { id: await open() } });
      expect(approval.payload).toMatchObject({ kind: 'RETURN', lines: [{ reason: 'RUSAK' }] });
    });

    it.each<[string, string, () => Promise<unknown>]>([
      [
        'selisih persis di toleransi',
        SHORTFALL_PO_NUMBER,
        () => changeReceipt({ receivedQuantity: '98.000' }),
      ],
      ['PO yang tidak ada', 'PO-2026-12-9999', () => Promise.resolve()],
      [
        'PO dapur lain',
        SHORTFALL_PO_NUMBER,
        async () => {
          const other = await prisma.sppg.create({
            data: { code: 'SPPG-LAIN', name: 'Lain', district: 'X', province: 'Y', priceZone: 1 },
          });
          const { periodId } = await prisma.purchaseOrder.findFirstOrThrow({
            where: { number: SHORTFALL_PO_NUMBER },
          });
          return prisma.period.update({ where: { id: periodId }, data: { sppgId: other.id } });
        },
      ],
    ])('tidak membuka G3 untuk %s', async (_name, target, change) => {
      await change();
      expect(codeOf(await ask(target))).toBe('APPROVAL_TARGET_EMPTY');
      expect(await prisma.approval.count()).toBe(0);
    });
  });

  describe('keputusan', () => {
    it('menolak pembuat run, Mitra, dan dapur lain', async () => {
      const approvalId = await open();

      await expect(decide(approvalId, await userOf('PENGAWAS_KEUANGAN'))).rejects.toMatchObject({
        code: 'SELF_APPROVAL_FORBIDDEN',
        status: 403,
      });
      await expect(decide(approvalId, await userOf('MITRA'))).rejects.toMatchObject({
        code: 'APPROVAL_ROLE_FORBIDDEN',
        status: 403,
      });
      const stranger = { ...(await userOf('KEPALA_SPPG')), sppgId: 'sppg-lain' };
      await expect(decide(approvalId, stranger)).rejects.toMatchObject({ status: 404 });
      await expect(stack.approvals.findDetail(approvalId, stranger)).rejects.toMatchObject({
        status: 404,
      });

      expect(codeOf(await propose(approvalId))).toBe('APPROVAL_REQUIRED');
      await expectNoEffect();
    });

    it('tidak mengantrekan apa pun setelah ditolak', async () => {
      const approvalId = await open();
      await decide(approvalId, await userOf('KEPALA_SPPG'), 'REJECT');

      expect(codeOf(await propose(approvalId))).toBe('APPROVAL_REQUIRED');
      await expectNoEffect();
    });
  });

  describe('satu efek', () => {
    it('mengantrekan lalu mengirim tepat sekali', async () => {
      const approvalId = await openAndSign();

      const outcome = await propose(approvalId);
      const result = ProposeReturnResultSchema.parse(outcome.ok ? outcome.data : null);
      expect(result).toMatchObject({
        kind: 'CREDIT_NOTE',
        totalClaimRupiah: '320000',
        status: 'QUEUED',
      });
      expect(await effect()).toEqual({ claims: ['QUEUED'], outbox: ['PENDING'], calls: 0 });

      await stack.dispatcher.dispatchPending();
      await stack.dispatcher.dispatchPending();

      expect(await effect()).toEqual({ claims: ['SENT'], outbox: ['SENT'], calls: 1 });
      const invoice = await prisma.invoice.findFirstOrThrow({
        where: { number: SHORTFALL_INVOICE_NUMBER },
      });
      const claim = await prisma.supplierClaim.findUniqueOrThrow({ where: { approvalId } });
      expect(claim).toMatchObject({
        id: result.claimId,
        goodsReceiptId: SHORTFALL_RECEIPT_ID,
        invoiceId: invoice.id,
        amountRupiah: 320_000n,
        agentRunId: ctx.runId,
        failureReason: null,
      });
      expect(claim.sentAt).not.toBeNull();
      expect(invoice.status).toBe('RECEIVED');
      expect(received[0]).toMatchObject({
        idempotencyKey: `${approvalId}:propose_return:${SHORTFALL_RECEIPT_ID}`,
        claimId: claim.id,
        poNumber: SHORTFALL_PO_NUMBER,
        totalClaimRupiah: '320000',
      });
      // What the receiver wrote down stays in the kitchen.
      expect(JSON.stringify(received)).not.toContain('note');

      expect(await auditOf('SUPPLIER_CLAIM_QUEUED')).toMatchObject([
        { actorType: 'AGENT', entityId: claim.id, runId: ctx.runId },
      ]);
      expect(await auditOf('SUPPLIER_CLAIM_SENT')).toMatchObject([
        {
          actorType: 'SYSTEM',
          entityType: 'SupplierClaim',
          entityId: claim.id,
          runId: ctx.runId,
          data: { kind: 'CREDIT_NOTE', totalClaimRupiah: '320000', attempts: 1 },
        },
      ]);
      expect(await stack.audit.verifyActive()).toMatchObject({ valid: true });
      const card = await stack.approvals.findDetail(approvalId, await userOf('KEPALA_SPPG'));
      expect(card.payload).toMatchObject({ claim: { claimId: claim.id, status: 'SENT' } });
    });

    it('meloloskan satu dari dua eksekusi paralel, dan menolak yang berikutnya', async () => {
      const approvalId = await openAndSign();

      const outcomes = await Promise.all([propose(approvalId), propose(approvalId)]);
      expect(outcomes.map(codeOf).sort()).toEqual(['APPROVAL_CONSUMED', null]);
      expect(codeOf(await propose(approvalId))).toBe('APPROVAL_CONSUMED');

      await Promise.all([stack.dispatcher.dispatchPending(), stack.dispatcher.dispatchPending()]);
      expect(await effect()).toEqual({ claims: ['SENT'], outbox: ['SENT'], calls: 1 });
    });

    it('tidak mengklaim penerimaan yang sama lewat dua G3', async () => {
      const first = await openAndSign();
      const second = await openAndSign();

      const outcomes = await Promise.all([propose(first), propose(second)]);

      expect(outcomes.map(codeOf).sort()).toEqual(['APPROVAL_HASH_MISMATCH', null]);
      expect(await effect()).toEqual({ claims: ['QUEUED'], outbox: ['PENDING'], calls: 0 });
      const again = await ask(SHORTFALL_PO_NUMBER);
      expect(codeOf(again)).toBe('APPROVAL_TARGET_EMPTY');
      expect(again.ok ? '' : again.error.message).toContain('sudah punya klaim');
    });

    it('menjaga satu klaim aktif per penerimaan di database juga', async () => {
      const approvalId = await openAndSign();
      await propose(approvalId);
      const {
        id: _id,
        lines,
        ...claim
      } = await prisma.supplierClaim.findUniqueOrThrow({
        where: { approvalId },
      });
      const other = await prisma.approval.create({
        data: { ...(await copyOf(approvalId)), gate: 'G3' },
      });

      await expect(
        prisma.supplierClaim.create({
          data: { ...claim, lines: lines as object[], approvalId: other.id },
        }),
      ).rejects.toMatchObject({ code: 'P2002' });
    });
  });

  describe('isi yang ditandatangani', () => {
    it.each<[string, () => Promise<unknown>]>([
      ['jumlah diterima', () => changeReceipt({ receivedQuantity: '91.000' })],
      ['barang ternyata lengkap', () => changeReceipt({ receivedQuantity: '100.000' })],
      ['harga baris PO', () => changeOrderPrice('45000')],
    ])('menolak kalau %s berubah setelah disetujui', async (_name, change) => {
      const approvalId = await openAndSign();
      await change();

      expect(codeOf(await propose(approvalId))).toBe('APPROVAL_HASH_MISMATCH');
      await expectNoEffect();
      expect(await prisma.approval.findUnique({ where: { id: approvalId } })).toMatchObject({
        consumedAt: null,
      });
      expect((await auditOf('APPROVAL_GATE_REJECTED')).at(-1)?.data).toMatchObject({
        errorCode: 'APPROVAL_HASH_MISMATCH',
      });
    });

    it('menolak penerimaan lain, dan persetujuannya masih bisa dipakai', async () => {
      const approvalId = await openAndSign();

      expect(codeOf(await propose(approvalId, { goodsReceiptId: 'gr-lain' }))).toBe(
        'TOOL_STATE_INVALID',
      );
      await expectNoEffect();
      const same = await propose(approvalId, { goodsReceiptId: SHORTFALL_RECEIPT_ID });
      expect(codeOf(same)).toBeNull();
    });

    it('menolak approval milik run lain', async () => {
      const approvalId = await openAndSign();
      const outcome = await propose(approvalId, {}, { ...ctx, runId: await createRun() });
      expect(codeOf(outcome)).toBe('APPROVAL_REQUIRED');
      await expectNoEffect();
    });
  });

  describe('gerbang yang salah', () => {
    it.each(['schedule_payment', 'send_purchase_orders'] as const)(
      'menolak approval G3 untuk %s',
      async (tool) => {
        const approvalId = await openAndSign();
        const outcome = await stack.tools.runTool(tool, { approvalId }, ctx);
        expect(codeOf(outcome)).toBe('APPROVAL_REQUIRED');
        await expectNoEffect();
      },
    );

    it.each<ApprovalGate>(['G1', 'G4'])(
      'menolak approval %s untuk propose_return',
      async (gate) => {
        const signed = await openAndSign();
        const { id } = await prisma.approval.create({ data: { ...(await copyOf(signed)), gate } });

        expect(codeOf(await propose(id))).toBe('APPROVAL_REQUIRED');
        await expectNoEffect();
      },
    );

    it('menolak approval G4 sungguhan untuk propose_return', async () => {
      const outcome = await stack.tools.runTool(
        'request_approval',
        { gate: 'G4', targetIds: [PAYABLE_INVOICES.matching.number], reason: 'Sudah cocok.' },
        ctx,
      );
      const { approvalId } = (outcome.ok ? outcome.data : {}) as { approvalId: string };
      await decide(approvalId, await userOf('KEPALA_SPPG'));
      await decide(approvalId, await userOf('MITRA'));

      expect(codeOf(await propose(approvalId))).toBe('APPROVAL_REQUIRED');
      await expectNoEffect();
    });
  });

  describe('portal pemasok gagal', () => {
    it('mengulang dengan key yang sama kalau jawaban pertama hilang', async () => {
      await propose(await openAndSign());
      const acks: SupplierClaimAck[] = [];
      answer = async (take) => {
        const ack = await take();
        acks.push(ack);
        if (acks.length === 1) {
          throw new Error('koneksi terputus');
        }
        return ack;
      };

      await stack.dispatcher.dispatchPending();
      expect(await effect()).toEqual({ claims: ['QUEUED'], outbox: ['PENDING'], calls: 1 });
      await stack.dispatcher.dispatchPending();

      expect(await effect()).toEqual({ claims: ['SENT'], outbox: ['SENT'], calls: 2 });
      expect(new Set(received.map((request) => request.idempotencyKey)).size).toBe(1);
      expect(acks[1]).toEqual(acks[0]);
      expect(await auditOf('SUPPLIER_CLAIM_SENT')).toHaveLength(1);
    });

    it('menyerah setelah percobaan terakhir, dan membuka jalan klaim baru', async () => {
      const approvalId = await openAndSign();
      await propose(approvalId);
      answer = () => Promise.reject(new Error('koneksi terputus'));

      for (let attempt = 0; attempt <= MAX_SEND_ATTEMPTS; attempt += 1) {
        await stack.dispatcher.dispatchPending();
      }

      expect(await effect()).toEqual({
        claims: ['FAILED'],
        outbox: ['FAILED'],
        calls: MAX_SEND_ATTEMPTS,
      });
      const claim = await prisma.supplierClaim.findUniqueOrThrow({ where: { approvalId } });
      expect(claim.sentAt).toBeNull();
      expect(claim.failureReason).toContain('belum pasti');
      expect(await auditOf('SUPPLIER_CLAIM_FAILED')).toMatchObject([
        { entityId: claim.id, data: { reasonCode: 'NO_ANSWER', attempts: MAX_SEND_ATTEMPTS } },
      ]);
      expect(await auditOf('SUPPLIER_CLAIM_SENT')).toEqual([]);

      answer = (take) => take();
      await propose(await openAndSign());
      await stack.dispatcher.dispatchPending();
      expect((await effect()).claims).toEqual(['FAILED', 'SENT']);
    });

    it('tidak mengirim ulang klaim yang sudah SENT', async () => {
      await propose(await openAndSign());
      await stack.dispatcher.dispatchPending();
      await prisma.outboxMessage.updateMany({ data: { status: 'PENDING', sentAt: null } });

      await stack.dispatcher.dispatchPending();

      expect(await effect()).toEqual({ claims: ['SENT'], outbox: ['SENT'], calls: 1 });
      expect(await auditOf('SUPPLIER_CLAIM_SENT')).toHaveLength(1);
    });
  });

  it('memberi T-50 klaim aktif per penerimaan, dan null kalau gagal atau dapur lain', async () => {
    const claims = new ClaimRepository(stack.audit);
    const find = (sppgId = ctx.sppgId) =>
      claims.findActiveClaimForReceipt(prisma, { sppgId, goodsReceiptId: SHORTFALL_RECEIPT_ID });
    expect(await find()).toBeNull();

    await propose(await openAndSign());

    expect(await find()).toMatchObject({ status: 'QUEUED', amountRupiah: 320_000n });
    expect(await find('sppg-lain')).toBeNull();
    await prisma.supplierClaim.updateMany({ data: { status: 'FAILED' } });
    expect(await find()).toBeNull();
  });

  /** A signed approval's columns, to forge one the application would not write. */
  async function copyOf(approvalId: string) {
    const {
      id: _id,
      failedRules: _rules,
      payload,
      ...row
    } = await prisma.approval.findUniqueOrThrow({
      where: { id: approvalId },
    });
    return { ...row, payload: payload as object, status: 'APPROVED' as const, consumedAt: null };
  }
});
