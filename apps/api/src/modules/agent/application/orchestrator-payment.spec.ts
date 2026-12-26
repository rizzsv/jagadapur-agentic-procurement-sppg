import { describe, expect, it, jest } from '@jest/globals';

import { ToolError } from '../../tools/domain/errors.js';
import { toolFailure, type ToolOutcome } from '../../tools/tool-registry.js';
import type { PaymentOutcome } from '../domain/payment-run.js';
import type { ScriptedTurn } from '../infrastructure/scripted-llm.js';

import {
  buildHarness,
  callTurn,
  emitTo,
  ok,
  textTurn,
  type Harness,
} from './__fixtures__/harness.js';

/** A payment run with a model in the seat, which may do as it likes (T-43). */

const NUMBER = 'INV-SUP-BUAH-10-0021';
const PLAN = textTurn(
  JSON.stringify({ steps: [{ id: 's1', tujuan: 'Minta G4', tool: 'request_approval' }] }),
);
const askG4 = (targetIds: unknown = [NUMBER]): ScriptedTurn =>
  callTurn('request_approval', { gate: 'G4', targetIds, reason: 'Tagihan sudah cocok.' });
const SCHEDULE = callTurn('schedule_payment', { approvalId: 'apr-1' });

const OPENED = {
  approvalId: 'apr-1',
  gate: 'G4',
  status: 'WAITING_APPROVAL',
  summary: 'G4 · Bayar 1 tagihan, total Rp900.000',
  payloadHash: 'a'.repeat(64),
  expiresAt: '2027-01-04T15:00:00.000Z',
  requiredRoles: ['KEPALA_SPPG', 'MITRA'],
};
const QUEUED = {
  queuedCount: 1,
  totalRupiah: '900000',
  scheduledFor: '2027-01-04',
  payments: [
    {
      invoiceId: 'inv-1',
      invoiceNumber: NUMBER,
      supplierCode: 'SUP-BUAH-10',
      amountRupiah: '900000',
    },
  ],
};

function harnessWith(
  turns: readonly ScriptedTurn[],
  options: {
    outcome?: PaymentOutcome;
    tools?: Record<string, () => ToolOutcome>;
    goal?: string;
  } = {},
): Harness {
  const harness = buildHarness({
    turns,
    declared: ['request_approval', 'schedule_payment'],
    tools: { request_approval: ok(OPENED), schedule_payment: ok(QUEUED), ...options.tools },
  });
  harness.input = { ...harness.input, goal: options.goal ?? `Bayar tagihan ${NUMBER}.` };
  const { runs } = harness.orchestrator as unknown as { runs: Record<string, unknown> };
  runs.findPaymentOutcomes = jest.fn(() =>
    Promise.resolve([
      options.outcome ?? { invoiceNumber: NUMBER, status: 'SENT', failureReason: null },
    ]),
  );
  return harness;
}

const run = (harness: Harness) => harness.orchestrator.run(harness.input, emitTo(harness));
const resume = (harness: Harness, approved = true) =>
  harness.orchestrator.resume(
    {
      ...harness.input,
      approval: {
        gate: 'G4',
        approvalId: 'apr-1',
        approved,
        reason: approved ? null : 'Cek dulu.',
        rejectionCount: approved ? 0 : 1,
      },
    },
    emitTo(harness),
  );
const systemPrompt = (harness: Harness) => harness.llm.requests[0]?.systemInstruction ?? '';

describe('run pembayaran', () => {
  it('bekerja di SETTLE dari G4 sampai pembayaran diantrekan', async () => {
    const harness = harnessWith([PLAN, askG4(), SCHEDULE, textTurn('Tagihan diantrekan.')]);

    expect((await run(harness)).status).toBe('WAITING_APPROVAL');
    const outcome = await resume(harness);

    expect(outcome.status).toBe('COMPLETED');
    expect(outcome.summary).toContain('Tagihan diantrekan.');
    expect(outcome.summary).toContain(`${NUMBER}: diterima simulator pembayaran.`);
    expect(harness.phases).toEqual(['PLAN', 'SETTLE', 'SETTLE']);
    expect(JSON.stringify(harness.steps)).toContain('schedule_payment dengan approvalId apr-1');
    expect(systemPrompt(harness)).toContain(NUMBER);
    expect(systemPrompt(harness)).not.toContain('allocate_suppliers');
  });

  it('membuang klaim model bahwa tagihan sudah dibayar kalau simulator menolak', async () => {
    const harness = harnessWith([PLAN, askG4(), SCHEDULE, textTurn('Tagihan berhasil dibayar.')], {
      outcome: {
        invoiceNumber: NUMBER,
        status: 'FAILED',
        failureReason: 'Transfer ditolak oleh bank penerima',
      },
    });
    await run(harness);

    const { summary } = await resume(harness);

    expect(summary).not.toContain('berhasil dibayar');
    expect(summary).toContain(`${NUMBER}: GAGAL. Transfer ditolak oleh bank penerima`);
  });

  it.each([
    ['tagihan di luar tujuan', askG4(['INV-LAIN-1'])],
    ['tanpa target', askG4([])],
    ['gerbang lain', callTurn('request_approval', { gate: 'G1', reason: 'Kirim PO sekarang.' })],
  ])('menolak permintaan untuk %s sebelum sampai ke tool', async (_name, attempt) => {
    const harness = harnessWith([PLAN, attempt, askG4()]);

    expect((await run(harness)).status).toBe('WAITING_APPROVAL');
    expect(harness.toolCalls).toHaveLength(1);
  });

  it('langsung berhenti saat rekening berubah, tanpa giliran model lagi', async () => {
    const harness = harnessWith([PLAN, askG4()], {
      tools: {
        request_approval: () =>
          toolFailure('request_approval', new ToolError('BANK_ACCOUNT_CHANGED', 'Ditahan.')),
      },
    });

    expect((await run(harness)).status).toBe('STOPPED');
    expect(harness.finished).toMatchObject({
      errorCode: 'BANK_ACCOUNT_CHANGED',
      stoppedReason: 'Ditahan.',
    });
  });

  it('mengingatkan model yang menutup sebelum menjadwalkan, lalu STOPPED', async () => {
    const giveUp = textTurn('Sudah dibayar.');
    const harness = harnessWith([PLAN, askG4(), giveUp, giveUp, giveUp]);
    await run(harness);

    expect((await resume(harness)).status).toBe('STOPPED');
    expect(harness.finished).toMatchObject({ errorCode: 'PAYMENT_NOT_SCHEDULED' });
  });

  it('berhenti setelah satu penolakan', async () => {
    const harness = harnessWith([PLAN, askG4()]);
    await run(harness);

    expect((await resume(harness, false)).status).toBe('STOPPED');
    expect(harness.finished).toMatchObject({ errorCode: 'APPROVAL_REJECTED' });
  });

  it('berhenti sebelum memanggil model kalau tidak ada nomor tagihan', async () => {
    const harness = harnessWith([PLAN], { goal: 'Bayar semua tagihan pemasok.' });

    expect((await run(harness)).status).toBe('STOPPED');
    expect(harness.llm.requests).toHaveLength(0);
  });

  it('tidak membiarkan run belanja meminta G4', async () => {
    const giveUp = textTurn('Selesai.');
    const harness = harnessWith([PLAN, askG4(), giveUp, giveUp, giveUp], {
      goal: 'Siapkan belanja untuk 4 Januari 2027.',
    });

    expect((await run(harness)).status).toBe('STOPPED');
    expect(harness.toolCalls).toEqual([]);
  });
});
