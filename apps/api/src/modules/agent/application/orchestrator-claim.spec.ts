import { describe, expect, it, jest } from '@jest/globals';

import type { ToolOutcome } from '../../tools/tool-registry.js';
import type { ClaimOutcome } from '../domain/claim-run.js';
import { RuleBasedPlanner } from '../infrastructure/rule-based-planner.js';
import type { ScriptedTurn } from '../infrastructure/scripted-llm.js';

import {
  buildHarness,
  callTurn,
  emitTo,
  ok,
  textTurn,
  type Harness,
} from './__fixtures__/harness.js';

/** A claim run with a model in the seat, which may do as it likes (T-49). */

const PO = 'PO-2026-12-0007';
const PLAN = textTurn(
  JSON.stringify({ steps: [{ id: 's1', tujuan: 'Minta G3', tool: 'request_approval' }] }),
);
const askG3 = (targetIds: unknown = [PO]): ScriptedTurn =>
  callTurn('request_approval', { gate: 'G3', targetIds, reason: 'Ayam kurang dari pesanan.' });
const PROPOSE = callTurn('propose_return', { approvalId: 'apr-1' });
const GIVE_UP = textTurn('Klaim sudah dikirim.');

const OPENED = {
  approvalId: 'apr-1',
  gate: 'G3',
  status: 'WAITING_APPROVAL',
  summary: 'G3 · Potong tagihan SUP-PROTEIN-11 Rp320.000, daging ayam kurang 8 kg',
  payloadHash: 'a'.repeat(64),
  expiresAt: '2027-01-04T15:00:00.000Z',
  requiredRoles: ['KEPALA_SPPG'],
};
const QUEUED = {
  claimId: 'klaim-1',
  kind: 'CREDIT_NOTE',
  totalClaimRupiah: '320000',
  status: 'QUEUED',
};
const SENT: ClaimOutcome = { poNumber: PO, status: 'SENT', failureReason: null };

function harnessWith(
  turns: readonly ScriptedTurn[],
  options: { outcome?: ClaimOutcome; goal?: string; manual?: boolean } = {},
): Harness {
  const tools: Record<string, () => ToolOutcome> = {
    request_approval: ok(OPENED),
    propose_return: ok(QUEUED),
    schedule_payment: ok({}),
    allocate_suppliers: ok({}),
  };
  const harness = buildHarness({
    turns,
    // What SETTLE holds: paying shares the phase with claiming.
    declared: ['request_approval', 'propose_return', 'schedule_payment'],
    tools,
    ...(options.manual === true ? { llm: new RuleBasedPlanner() } : {}),
  });
  harness.input = {
    ...harness.input,
    serviceDates: [],
    goal: options.goal ?? `Tindak lanjuti barang kurang ${PO}.`,
  };
  const { runs } = harness.orchestrator as unknown as { runs: Record<string, unknown> };
  runs.findClaimOutcome = jest.fn(() => Promise.resolve(options.outcome ?? SENT));
  return harness;
}

const run = (harness: Harness) => harness.orchestrator.run(harness.input, emitTo(harness));
const resume = (harness: Harness, approved = true) =>
  harness.orchestrator.resume(
    {
      ...harness.input,
      approval: {
        gate: 'G3',
        approvalId: 'apr-1',
        approved,
        reason: approved ? null : 'Timbang ulang dulu.',
        rejectionCount: approved ? 0 : 1,
      },
    },
    emitTo(harness),
  );
const promptOf = (harness: Harness) => harness.llm.requests[0]?.systemInstruction ?? '';

describe('run klaim', () => {
  it('bekerja di SETTLE dari G3 sampai klaim diantrekan', async () => {
    const harness = harnessWith([PLAN, askG3(), PROPOSE, textTurn('Klaim ayam diantrekan.')]);

    expect((await run(harness)).status).toBe('WAITING_APPROVAL');
    const outcome = await resume(harness);

    expect(outcome.status).toBe('COMPLETED');
    expect(outcome.summary).toContain('Klaim ayam diantrekan.');
    expect(outcome.summary).toContain(
      `Klaim ${PO}: potong tagihan Rp320.000 diterima portal pemasok.`,
    );
    expect(harness.phases).toEqual(['PLAN', 'SETTLE', 'SETTLE']);
    expect(JSON.stringify(harness.steps)).toContain('propose_return dengan approvalId apr-1');
    expect(promptOf(harness)).toContain(PO);
    expect(promptOf(harness)).not.toContain('allocate_suppliers');
    expect(promptOf(harness)).not.toContain('schedule_payment');
  });

  it('jalan tanpa model lewat planner aturan', async () => {
    const harness = harnessWith([], { manual: true });

    expect((await run(harness)).status).toBe('WAITING_APPROVAL');
    expect((await resume(harness)).status).toBe('COMPLETED');
    expect(harness.toolCalls.map(({ name }) => name)).toEqual([
      'request_approval',
      'propose_return',
    ]);
    expect(harness.toolCalls[0]?.args).toMatchObject({ gate: 'G3', targetIds: [PO] });
    expect(harness.toolCalls[1]?.args).toEqual({ approvalId: 'apr-1' });
  });

  it('membuang kata model bahwa klaim terkirim kalau barisnya bilang gagal', async () => {
    const harness = harnessWith([PLAN, askG3(), PROPOSE, GIVE_UP], {
      outcome: { poNumber: PO, status: 'FAILED', failureReason: 'Portal tidak menjawab.' },
    });
    await run(harness);

    const { summary } = await resume(harness);

    expect(summary).not.toContain('sudah dikirim');
    expect(summary).toContain('GAGAL dikirim. Portal tidak menjawab.');
  });

  it.each([
    ['PO di luar tujuan', askG3(['PO-2026-12-0001'])],
    ['tanpa target', askG3([])],
    ['G4', callTurn('request_approval', { gate: 'G4', targetIds: [PO], reason: 'Bayar saja.' })],
  ])('menolak permintaan untuk %s sebelum sampai ke tool', async (_name, attempt) => {
    const harness = harnessWith([PLAN, attempt, askG3()]);

    expect((await run(harness)).status).toBe('WAITING_APPROVAL');
    expect(harness.toolCalls).toHaveLength(1);
  });

  it.each(['allocate_suppliers', 'send_purchase_orders', 'schedule_payment'] as const)(
    'menjawab TOOL_NOT_ALLOWED untuk %s',
    async (tool) => {
      const harness = harnessWith([PLAN, callTurn(tool, {}), askG3()]);

      expect((await run(harness)).status).toBe('WAITING_APPROVAL');
      expect(harness.steps.find((step) => step.toolName === tool)?.errorCode).toBe(
        'TOOL_NOT_ALLOWED',
      );
      expect(harness.toolCalls.map(({ name }) => name)).toEqual(['request_approval']);
    },
  );

  it('tidak menawarkan propose_return ke run pembayaran', async () => {
    const harness = harnessWith([PLAN, PROPOSE, GIVE_UP, GIVE_UP, GIVE_UP], {
      goal: 'Bayar tagihan INV-SUP-BUAH-10-0021.',
    });

    await run(harness);

    expect(harness.toolCalls).toEqual([]);
  });

  it('tidak selesai sebelum G3 diminta', async () => {
    const harness = harnessWith([PLAN, GIVE_UP, GIVE_UP, GIVE_UP]);

    expect((await run(harness)).status).toBe('STOPPED');
    expect(harness.finished).toMatchObject({ errorCode: 'APPROVAL_NOT_REQUESTED' });
  });

  it('tidak selesai sebelum klaim yang disetujui diantrekan', async () => {
    const harness = harnessWith([PLAN, askG3(), GIVE_UP, GIVE_UP, GIVE_UP]);
    await run(harness);

    expect((await resume(harness)).status).toBe('STOPPED');
    expect(harness.finished).toMatchObject({ errorCode: 'CLAIM_NOT_QUEUED' });
  });

  it('berhenti dengan alasan penolak, tanpa giliran model lagi', async () => {
    const harness = harnessWith([PLAN, askG3()]);
    await run(harness);
    const turns = harness.llm.requests.length;

    expect((await resume(harness, false)).status).toBe('STOPPED');

    expect(harness.finished).toMatchObject({ errorCode: 'APPROVAL_REJECTED' });
    expect(harness.finished?.stoppedReason).toContain('Timbang ulang dulu.');
    expect(harness.llm.requests).toHaveLength(turns);
    expect(harness.toolCalls).toHaveLength(1);
  });

  it.each([
    ['tanpa nomor PO', 'Tindak lanjuti barang kurang dari pemasok.'],
    ['klaim dan bayar sekaligus', `Klaim ${PO} dan bayar tagihan INV-SUP-PROTEIN-11-0007.`],
  ])('berhenti sebelum memanggil model: %s', async (_name, goal) => {
    const harness = harnessWith([PLAN], { goal });

    expect((await run(harness)).status).toBe('STOPPED');
    expect(harness.llm.requests).toHaveLength(0);
  });

  it('tidak membiarkan run belanja meminta G3', async () => {
    const harness = harnessWith([PLAN, askG3(), GIVE_UP, GIVE_UP, GIVE_UP], {
      goal: 'Siapkan belanja untuk 4 Januari 2027.',
    });

    expect((await run(harness)).status).toBe('STOPPED');
    expect(harness.toolCalls).toEqual([]);
  });
});
