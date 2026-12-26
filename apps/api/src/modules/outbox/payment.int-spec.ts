/**
 * G4 from the request to the payment rail, over a real Postgres (T-43).
 *
 * "Zero effect" always means three things here: no `Payment` row or outbox
 * message for the invoice, no call to the rail, and the invoice still unpaid.
 */

import { afterAll, beforeAll, beforeEach, describe, expect, it } from '@jest/globals';
import {
  G4ApprovalPayloadSchema,
  SchedulePaymentResultSchema,
  type ApprovalDecisionResponse,
  type CreatePaymentRequest,
  type PaymentResult,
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
  CHANGED_ACCOUNT_SUPPLIER_CODE,
  PAYABLE_INVOICES,
  previousBankAccountHash,
  seedAll,
  SPPG_CODE,
} from '../../../prisma/seed/index.js';

import { MAX_SEND_ATTEMPTS } from './domain/purchase-order-message.js';

const NOW = new Date('2027-01-04T03:00:00.000Z');
const { matching, changedAccount, refusedByRail } = PAYABLE_INVOICES;
const NEW_ACCOUNT = { bankAccountHash: 'hash-rekening-baru', bankAccountUpdatedAt: NOW };

describe('G4 dan penjadwalan pembayaran (T-43)', () => {
  let prisma: PrismaClient;
  let stack: AgentStack;
  let ctx: ToolContext;
  /** Every request the payment rail received. */
  let received: CreatePaymentRequest[];
  /** Replaced by a test that wants the rail to misbehave. */
  let answer: (
    request: CreatePaymentRequest,
    pay: () => Promise<PaymentResult>,
  ) => Promise<PaymentResult>;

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
    useStack(NOW);
    // Stopped, so each test decides when the rail is called.
    await stack.worker.onModuleDestroy();

    const sppg = await prisma.sppg.findUniqueOrThrow({ where: { code: SPPG_CODE } });
    const period = await prisma.period.findUniqueOrThrow({
      where: { sppgId_sequence: { sppgId: sppg.id, sequence: ACTIVE_PERIOD_SEQUENCE } },
    });
    ctx = { sppgId: sppg.id, periodId: period.id, asOf: NOW, ruleConfigVersion: 1, runId: null };
    ctx = { ...ctx, runId: await createRun() };
  });

  function useStack(now: Date): void {
    stack = buildAgentStack(prisma, now);
    received = [];
    answer = (_request, pay) => pay();
    const pay = stack.payments.createPayment.bind(stack.payments);
    stack.payments.createPayment = (request) => {
      received.push(request);
      return answer(request, () => pay(request));
    };
  }

  async function createRun(): Promise<string> {
    const { id } = await stack.runs.createRun({
      sppgId: ctx.sppgId,
      periodId: ctx.periodId,
      createdById: (await userOf('PENGAWAS_KEUANGAN')).userId,
      startedAt: NOW,
      createdByRole: 'PENGAWAS_KEUANGAN',
      goal: `Bayar tagihan ${matching.number}.`,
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
      { gate: 'G4', targetIds, reason: 'Barang lengkap dan tagihan sudah cocok.' },
      ctx,
    );
  }

  async function open(...targetIds: string[]): Promise<string> {
    const outcome = await ask(...targetIds);
    if (!outcome.ok) {
      throw new Error(`G4 tidak terbuka: ${outcome.error.code} ${outcome.error.message}`);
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
        ...(decision === 'REJECT' ? { reason: 'Cek dulu notanya.' } : {}),
      },
    });
  }

  async function openAndSign(...targetIds: string[]): Promise<string> {
    const approvalId = await open(...targetIds);
    await decide(approvalId, await userOf('KEPALA_SPPG'));
    await decide(approvalId, await userOf('MITRA'));
    return approvalId;
  }

  function schedule(approvalId: string, args = {}, runCtx = ctx): Promise<ToolOutcome> {
    return stack.tools.runTool('schedule_payment', { approvalId, ...args }, runCtx);
  }

  const codeOf = (outcome: ToolOutcome): string | null => (outcome.ok ? null : outcome.error.code);

  const invoiceOf = (number: string) =>
    prisma.invoice.findFirstOrThrow({
      where: { number },
      include: { payment: true, purchaseOrder: { include: { supplier: true } } },
    });

  const changeAccount = (code: string, data: object = NEW_ACCOUNT) =>
    prisma.supplier.update({ where: { code }, data });

  /** Status of the payment, its invoice and its message, and the rail's calls. */
  async function effectOn(number: string) {
    const invoice = await invoiceOf(number);
    const messages = await prisma.outboxMessage.findMany({
      where: { idempotencyKey: { endsWith: `:${invoice.id}` } },
    });
    return {
      invoice: invoice.status,
      payment: invoice.payment?.status ?? null,
      outbox: messages.map((message) => message.status),
      calls: received.filter((request) => request.invoiceId === invoice.id).length,
    };
  }

  const UNTOUCHED = { invoice: 'MATCHED', payment: null, outbox: [], calls: 0 };

  /** Dispatches too: a message nobody expected would reach the rail here. */
  async function expectNoEffect(): Promise<void> {
    await stack.dispatcher.dispatchPending();
    for (const { number } of Object.values(PAYABLE_INVOICES)) {
      expect(await effectOn(number)).toEqual(UNTOUCHED);
    }
    expect(received).toEqual([]);
    expect(await prisma.outboxMessage.count()).toBe(0);
  }

  const auditOf = (action: string) =>
    prisma.auditEvent.findMany({ where: { action }, orderBy: { seq: 'asc' } });

  /** Nothing that leaves the database may carry an account. */
  async function expectNoAccountIn(...values: unknown[]): Promise<void> {
    const text = JSON.stringify(values);
    const suppliers = await prisma.supplier.findMany();
    for (const { bankAccountHash } of suppliers) {
      expect(text).not.toContain(bankAccountHash);
    }
    expect(text).not.toContain(previousBankAccountHash(CHANGED_ACCOUNT_SUPPLIER_CODE));
  }

  describe('dua penyetuju', () => {
    it('mencatat tanda tangan pertama, tetapi belum mengizinkan apa pun', async () => {
      const approvalId = await open(matching.number);
      const first = await decide(approvalId, await userOf('KEPALA_SPPG'));

      expect(first).toMatchObject({
        status: 'PENDING',
        awaitingRoles: ['MITRA'],
        runStatus: 'WAITING_APPROVAL',
      });
      expect((await auditOf('APPROVAL_DECIDED')).map((event) => event.actorRole)).toEqual([
        'KEPALA_SPPG',
      ]);
      expect(codeOf(await schedule(approvalId))).toBe('APPROVAL_REQUIRED');
      await expectNoEffect();
    });

    it.each<[UserRole, UserRole]>([
      ['KEPALA_SPPG', 'MITRA'],
      ['MITRA', 'KEPALA_SPPG'],
    ])('menjadwalkan tepat sekali setelah %s lalu %s', async (one, two) => {
      const approvalId = await open(matching.number);
      await decide(approvalId, await userOf(one));
      expect(await decide(approvalId, await userOf(two))).toMatchObject({
        status: 'APPROVED',
        awaitingRoles: [],
        runStatus: 'RESUMABLE',
      });
      // Approved is not paid.
      expect(await effectOn(matching.number)).toEqual(UNTOUCHED);

      const outcome = await schedule(approvalId);
      const result = SchedulePaymentResultSchema.parse(outcome.ok ? outcome.data : null);
      expect(result).toMatchObject({
        queuedCount: 1,
        totalRupiah: '900000',
        scheduledFor: '2027-01-04',
      });
      await expectNoAccountIn(outcome);
      expect(await effectOn(matching.number)).toEqual({
        invoice: 'MATCHED',
        payment: 'SCHEDULED',
        outbox: ['PENDING'],
        calls: 0,
      });

      await stack.dispatcher.dispatchPending();
      await stack.dispatcher.dispatchPending();

      expect(await effectOn(matching.number)).toEqual({
        invoice: 'PAID',
        payment: 'SENT',
        outbox: ['SENT'],
        calls: 1,
      });
      expect(received[0]).toMatchObject({ amountRupiah: '900000' });
      const { payment, purchaseOrder } = await invoiceOf(matching.number);
      expect(payment?.supplierBankAccountHash).toBe(purchaseOrder.supplier.bankAccountHash);
      const [sent] = await auditOf('PAYMENT_SENT');
      expect(sent).toMatchObject({ entityId: payment?.id, runId: ctx.runId, actorType: 'SYSTEM' });
      expect(await auditOf('PAYMENT_QUEUED')).toHaveLength(1);
      expect(await stack.audit.verifyActive()).toMatchObject({ valid: true });
      await expectNoAccountIn(await prisma.auditEvent.findMany({ select: { data: true } }));
    });

    it('menolak pembuat, orang yang sama dua kali, dan dapur lain', async () => {
      const approvalId = await open(matching.number);
      const head = await userOf('KEPALA_SPPG');

      await expect(decide(approvalId, await userOf('PENGAWAS_KEUANGAN'))).rejects.toMatchObject({
        code: 'SELF_APPROVAL_FORBIDDEN',
      });
      await decide(approvalId, head);
      await expect(decide(approvalId, head)).rejects.toMatchObject({
        code: 'APPROVAL_ALREADY_DECIDED',
      });
      await expect(
        decide(approvalId, { ...(await userOf('MITRA')), sppgId: 'sppg-lain' }),
      ).rejects.toMatchObject({ status: 404 });

      expect(codeOf(await schedule(approvalId))).toBe('APPROVAL_REQUIRED');
      await expectNoEffect();
    });

    it('tidak menghitung peran yang salah atau dua orang dengan satu peran', async () => {
      const approvalId = await open(matching.number);
      const { sppgId } = await userOf('KEPALA_SPPG');
      const newUser = async (role: UserRole, name: string) => {
        const user = await prisma.user.create({
          data: { sppgId, role, name, email: `${name}@melati.example` },
        });
        return { userId: user.id, sppgId, role };
      };

      await expect(
        decide(approvalId, await newUser('PENGAWAS_KEUANGAN', 'pengawas-kedua')),
      ).rejects.toMatchObject({ code: 'APPROVAL_ROLE_FORBIDDEN' });
      await decide(approvalId, await userOf('KEPALA_SPPG'));
      const second = await decide(approvalId, await newUser('KEPALA_SPPG', 'kepala-kedua'));

      expect(second).toMatchObject({ status: 'PENDING', awaitingRoles: ['MITRA'] });
      expect(codeOf(await schedule(approvalId))).toBe('APPROVAL_REQUIRED');
      await expectNoEffect();
    });

    it('tidak kehilangan keputusan saat keduanya menandatangani bersamaan', async () => {
      // Repeated, because a lost signature needs the two to overlap.
      for (let round = 0; round < 5; round += 1) {
        const approvalId = await open(matching.number);
        const [head, partner] = [await userOf('KEPALA_SPPG'), await userOf('MITRA')];
        await Promise.all([decide(approvalId, head), decide(approvalId, partner)]);

        const approval = await prisma.approval.findUniqueOrThrow({
          where: { id: approvalId },
          include: { decisions: true },
        });
        expect(approval.status).toBe('APPROVED');
        expect(approval.decisions.map((decision) => decision.role).sort()).toEqual([
          'KEPALA_SPPG',
          'MITRA',
        ]);
      }
    });

    it('membiarkan penolakan menang atas persetujuan yang datang bersamaan', async () => {
      const approvalId = await open(matching.number);
      const [head, partner] = [await userOf('KEPALA_SPPG'), await userOf('MITRA')];
      await Promise.allSettled([decide(approvalId, head), decide(approvalId, partner, 'REJECT')]);

      const { status } = await prisma.approval.findUniqueOrThrow({ where: { id: approvalId } });
      expect(status).toBe('REJECTED');
      expect(codeOf(await schedule(approvalId))).toBe('APPROVAL_REQUIRED');
      await expectNoEffect();
    });

    it('menghentikan pembayaran kalau yang kedua menolak', async () => {
      const approvalId = await open(matching.number);
      await decide(approvalId, await userOf('KEPALA_SPPG'));
      await decide(approvalId, await userOf('MITRA'), 'REJECT');

      expect(codeOf(await schedule(approvalId))).toBe('APPROVAL_REQUIRED');
      await expectNoEffect();
    });

    it('tidak bisa dipakai setelah lewat 12 jam, sebelum maupun sesudah lengkap', async () => {
      const half = await open(matching.number);
      await decide(half, await userOf('KEPALA_SPPG'));
      const full = await openAndSign(matching.number);

      useStack(new Date(NOW.getTime() + 12 * 3_600_000 + 1_000));
      await stack.worker.onModuleDestroy();

      await expect(decide(half, await userOf('MITRA'))).rejects.toMatchObject({
        code: 'APPROVAL_EXPIRED',
      });
      expect(codeOf(await schedule(full))).toBe('APPROVAL_EXPIRED');
      await expectNoEffect();
    });
  });

  describe('rekening pemasok', () => {
    it('menolak tagihan SUP-SEGAR-07 dan membiarkan snapshot periode 3 apa adanya', async () => {
      const before = await prisma.payment.findMany();

      const outcome = await ask(changedAccount.number);

      expect(codeOf(outcome)).toBe('BANK_ACCOUNT_CHANGED');
      expect(outcome.ok ? '' : outcome.error.message).toContain(changedAccount.number);
      await expectNoAccountIn(outcome);
      expect(await prisma.approval.count()).toBe(0);
      expect(await prisma.payment.findMany()).toEqual(before);
      const [blocked] = await auditOf('PAYMENT_BLOCKED');
      expect(blocked).toMatchObject({
        runId: ctx.runId,
        data: { stage: 'REQUEST', invoiceNumbers: changedAccount.number },
      });
      await expectNoAccountIn(blocked);
      await expectNoEffect();
    });

    it('menahan seluruh permintaan kalau satu rekening di dalamnya berubah', async () => {
      expect(codeOf(await ask(matching.number, changedAccount.number))).toBe(
        'BANK_ACCOUNT_CHANGED',
      );
      await expectNoEffect();
    });

    it('menahan rekening yang pernah berubah dan belum pernah dibayar', async () => {
      await changeAccount(matching.supplierCode, { bankAccountUpdatedAt: NOW });
      expect(codeOf(await ask(matching.number))).toBe('BANK_ACCOUNT_CHANGED');
      await expectNoEffect();
    });

    it('menolak tanda tangan kedua kalau rekening berubah di antaranya', async () => {
      const approvalId = await open(matching.number);
      await decide(approvalId, await userOf('KEPALA_SPPG'));
      await changeAccount(matching.supplierCode);
      const partner = await userOf('MITRA');

      await expect(decide(approvalId, partner)).rejects.toMatchObject({
        code: 'BANK_ACCOUNT_CHANGED',
        status: 422,
      });
      expect(await auditOf('PAYMENT_BLOCKED')).toMatchObject([
        { actorId: partner.userId, data: { stage: 'DECISION' } },
      ]);
      const card = await stack.approvals.findDetail(approvalId, partner);
      expect(card).toMatchObject({
        status: 'PENDING',
        payload: { invoices: [{ accountMatches: false }] },
      });
      await expectNoAccountIn(card);
      // Refusing is still possible, and is the way out.
      expect(await decide(approvalId, partner, 'REJECT')).toMatchObject({ status: 'REJECTED' });
      await expectNoEffect();
    });

    it.each([
      ['dengan tanggal perubahan', NEW_ACCOUNT],
      ['tanpa tanggal perubahan', { bankAccountHash: 'hash-rekening-baru' }],
    ])('menolak penjadwalan kalau rekening berubah setelah disetujui, %s', async (_name, data) => {
      const approvalId = await openAndSign(matching.number);
      await changeAccount(matching.supplierCode, data);

      expect(codeOf(await schedule(approvalId))).toBe('BANK_ACCOUNT_CHANGED');
      expect(await prisma.approval.findUniqueOrThrow({ where: { id: approvalId } })).toMatchObject({
        consumedAt: null,
      });
      expect((await auditOf('APPROVAL_GATE_REJECTED')).at(-1)?.data).toMatchObject({
        errorCode: 'BANK_ACCOUNT_CHANGED',
      });
      await expectNoEffect();
    });

    it('menahan pembayaran yang sudah diantrekan kalau rekening berubah sebelum dikirim', async () => {
      const approvalId = await openAndSign(matching.number);
      await schedule(approvalId);
      const { payment: queued } = await invoiceOf(matching.number);
      await changeAccount(matching.supplierCode);

      await stack.dispatcher.dispatchPending();
      await stack.dispatcher.dispatchPending();

      expect(await effectOn(matching.number)).toEqual({
        invoice: 'MATCHED',
        payment: 'CANCELLED',
        outbox: ['FAILED'],
        calls: 0,
      });
      const { payment } = await invoiceOf(matching.number);
      expect(payment?.supplierBankAccountHash).toBe(queued?.supplierBankAccountHash);
      expect(await auditOf('PAYMENT_BLOCKED')).toMatchObject([
        { entityId: payment?.id, data: { stage: 'DISPATCH', reasonCode: 'BANK_ACCOUNT_CHANGED' } },
      ]);
    });

    it('mengunci rekening selama jalur pembayaran dipanggil', async () => {
      await schedule(await openAndSign(matching.number));
      let change: Promise<unknown> = Promise.resolve();
      let changedDuringCall = false;
      answer = async (_request, pay) => {
        change = changeAccount(matching.supplierCode).then(() => {
          changedDuringCall = true;
        });
        await new Promise((resolve) => setTimeout(resolve, 200));
        expect(changedDuringCall).toBe(false);
        return pay();
      };

      await stack.dispatcher.dispatchPending();
      await change;

      expect(await effectOn(matching.number)).toMatchObject({ payment: 'SENT', calls: 1 });
    });
  });

  describe('isi yang ditandatangani', () => {
    it.each<[string, string, () => Promise<unknown>]>([
      [
        'nominal',
        'APPROVAL_HASH_MISMATCH',
        async () =>
          prisma.invoice.update({
            where: { id: (await invoiceOf(matching.number)).id },
            data: { amountRupiah: 1n },
          }),
      ],
      [
        'status tagihan',
        'APPROVAL_HASH_MISMATCH',
        async () =>
          prisma.invoice.update({
            where: { id: (await invoiceOf(matching.number)).id },
            data: { status: 'DISPUTED' },
          }),
      ],
      [
        'pemasok tujuan',
        // Another supplier is another account.
        'BANK_ACCOUNT_CHANGED',
        async () => {
          const { purchaseOrderId } = await invoiceOf(matching.number);
          const other = await prisma.supplier.findUniqueOrThrow({
            where: { code: refusedByRail.supplierCode },
          });
          return prisma.purchaseOrder.update({
            where: { id: purchaseOrderId },
            data: { supplierId: other.id },
          });
        },
      ],
    ])('menolak kalau %s berubah setelah disetujui', async (_name, code, change) => {
      const approvalId = await openAndSign(matching.number);
      await change();

      expect(codeOf(await schedule(approvalId))).toBe(code);
      await stack.dispatcher.dispatchPending();
      expect(received).toEqual([]);
      expect(await prisma.outboxMessage.count()).toBe(0);
      expect((await invoiceOf(matching.number)).payment).toBeNull();
    });

    it('menahan tagihan yang nominalnya berubah setelah diantrekan', async () => {
      await schedule(await openAndSign(matching.number));
      const { id } = await invoiceOf(matching.number);
      await prisma.invoice.update({ where: { id }, data: { amountRupiah: 1n } });

      await stack.dispatcher.dispatchPending();

      expect(await effectOn(matching.number)).toMatchObject({ payment: 'CANCELLED', calls: 0 });
    });

    it('menolak target atau tanggal pengganti, dan persetujuannya masih bisa dipakai', async () => {
      const approvalId = await openAndSign(matching.number);
      const [own, other] = [
        await invoiceOf(matching.number),
        await invoiceOf(refusedByRail.number),
      ];

      expect(codeOf(await schedule(approvalId, { invoiceIds: [other.id] }))).toBe(
        'TOOL_STATE_INVALID',
      );
      expect(codeOf(await schedule(approvalId, { scheduledFor: '2027-01-05' }))).toBe(
        'TOOL_STATE_INVALID',
      );
      await expectNoEffect();
      expect(codeOf(await schedule(approvalId, { invoiceIds: [own.id] }))).toBeNull();
    });

    it('menolak approval milik run lain', async () => {
      const approvalId = await openAndSign(matching.number);
      const outcome = await schedule(approvalId, {}, { ...ctx, runId: await createRun() });
      expect(codeOf(outcome)).toBe('APPROVAL_REQUIRED');
      await expectNoEffect();
    });

    it.each([
      ['tanpa target', () => []],
      ['tagihan yang tidak ada', () => ['INV-TIDAK-ADA']],
      ['tagihan periode lain yang sudah dibayar', () => ['INV-SUP-SEGAR-07-0011']],
    ])('tidak membuka G4 untuk %s', async (_name, targets) => {
      expect(codeOf(await ask(...targets()))).toBe('APPROVAL_TARGET_EMPTY');
      expect(await prisma.approval.count()).toBe(0);
    });
  });

  describe('satu efek', () => {
    it('meloloskan satu dari dua eksekusi paralel dan satu dari dua pengirim', async () => {
      const approvalId = await openAndSign(matching.number);
      const outcomes = await Promise.all([schedule(approvalId), schedule(approvalId)]);
      expect(outcomes.map(codeOf).sort()).toEqual(['APPROVAL_CONSUMED', null]);

      await Promise.all([stack.dispatcher.dispatchPending(), stack.dispatcher.dispatchPending()]);

      expect(await effectOn(matching.number)).toEqual({
        invoice: 'PAID',
        payment: 'SENT',
        outbox: ['SENT'],
        calls: 1,
      });
    });

    it('tidak membayar dua kali kalau dua G4 mencakup tagihan yang sama', async () => {
      const first = await openAndSign(matching.number);
      const second = await openAndSign(matching.number);

      const outcomes = await Promise.all([schedule(first), schedule(second)]);

      expect(outcomes.map(codeOf).sort()).toEqual(['APPROVAL_HASH_MISMATCH', null]);
      await stack.dispatcher.dispatchPending();
      expect(received).toHaveLength(1);
      expect(codeOf(await ask(matching.number))).toBe('APPROVAL_TARGET_EMPTY');
    });

    it('mengulang dengan key yang sama kalau jawaban pertama hilang', async () => {
      await schedule(await openAndSign(matching.number));
      const results: PaymentResult[] = [];
      answer = async (_request, pay) => {
        results.push(await pay());
        if (results.length === 1) {
          throw new Error('koneksi terputus');
        }
        return results[1]!;
      };

      await stack.dispatcher.dispatchPending();
      expect(await effectOn(matching.number)).toMatchObject({
        payment: 'SCHEDULED',
        outbox: ['PENDING'],
      });
      await stack.dispatcher.dispatchPending();

      expect(new Set(received.map((request) => request.idempotencyKey)).size).toBe(1);
      expect(results[1]?.reference).toBe(results[0]?.reference);
      expect(await effectOn(matching.number)).toMatchObject({ invoice: 'PAID', payment: 'SENT' });
    });

    it('tidak menyebut batal kalau hasil percobaan sebelumnya tidak diketahui', async () => {
      await schedule(await openAndSign(matching.number));
      answer = () => Promise.reject(new Error('koneksi terputus'));
      await stack.dispatcher.dispatchPending();
      await changeAccount(matching.supplierCode);

      await stack.dispatcher.dispatchPending();

      const { payment } = await invoiceOf(matching.number);
      expect(payment).toMatchObject({
        status: 'FAILED',
        failureReason: expect.stringContaining('belum pasti') as unknown as string,
      });
      expect(received).toHaveLength(1);
    });
  });

  describe('jalur pembayaran gagal', () => {
    it('mencatat penolakan SUP-BAYARGAGAL-05 sebagai gagal, tidak diulang', async () => {
      const approvalId = await openAndSign(refusedByRail.number);
      await schedule(approvalId);

      await stack.dispatcher.dispatchPending();
      await stack.dispatcher.dispatchPending();

      expect(await effectOn(refusedByRail.number)).toEqual({
        invoice: 'MATCHED',
        payment: 'FAILED',
        outbox: ['FAILED'],
        calls: 1,
      });
      expect(await auditOf('PAYMENT_SENT')).toEqual([]);
      expect(await auditOf('PAYMENT_FAILED')).toMatchObject([
        { data: { reasonCode: 'REJECTED_BY_RAIL', invoiceNumber: refusedByRail.number } },
      ]);
      const card = await stack.approvals.findDetail(approvalId, await userOf('MITRA'));
      expect(card).toMatchObject({
        status: 'CONSUMED',
        payload: {
          invoices: [
            {
              payment: {
                status: 'FAILED',
                failureReason: 'Transfer ditolak oleh bank penerima',
              },
            },
          ],
        },
      });
    });

    it('menyerah setelah percobaan terakhir, dan tagihan lain tetap dibayar', async () => {
      await schedule(await openAndSign(matching.number, refusedByRail.number));
      const { id } = await invoiceOf(refusedByRail.number);
      answer = (request, pay) =>
        request.invoiceId === id ? Promise.reject(new Error('koneksi terputus')) : pay();

      for (let attempt = 0; attempt <= MAX_SEND_ATTEMPTS; attempt += 1) {
        await stack.dispatcher.dispatchPending();
      }

      expect(await effectOn(refusedByRail.number)).toMatchObject({
        invoice: 'MATCHED',
        payment: 'FAILED',
        calls: MAX_SEND_ATTEMPTS,
      });
      expect(await effectOn(matching.number)).toMatchObject({ payment: 'SENT', calls: 1 });
      expect(await auditOf('PAYMENT_FAILED')).toMatchObject([
        { data: { reasonCode: 'NO_ANSWER' } },
      ]);
    });
  });

  it('menyimpan rekening di payload yang di-hash, tetapi tidak di kartu', async () => {
    const approvalId = await open(matching.number);
    const stored = await prisma.approval.findUniqueOrThrow({ where: { id: approvalId } });
    const { invoices } = G4ApprovalPayloadSchema.parse(stored.payload);
    const { purchaseOrder } = await invoiceOf(matching.number);
    expect(invoices[0]?.bankAccountHash).toBe(purchaseOrder.supplier.bankAccountHash);

    const card = await stack.approvals.findDetail(approvalId, await userOf('MITRA'));
    expect(card.payload).toMatchObject({ invoices: [{ accountMatches: true, payment: null }] });
    await expectNoAccountIn(card);
  });
});
