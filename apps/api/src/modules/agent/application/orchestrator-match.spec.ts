import { describe, expect, it, jest } from '@jest/globals';

import type { ToolErrorCode } from '../../tools/domain/errors.js';
import { ToolError } from '../../tools/domain/errors.js';
import { toolFailure, type ToolOutcome } from '../../tools/tool-registry.js';
import type { MatchOutcome } from '../domain/match-run.js';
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

/** A run that matches bills, and a paying run that has to match first (T-50). */

const INV = 'INV-SUP-PROTEIN-11-0007';
const PLAN = textTurn(
  JSON.stringify({ steps: [{ id: 's1', tujuan: 'Cocokkan', tool: 'match_invoice' }] }),
);
const MATCH = callTurn('match_invoice', {});
const DONE = textTurn('Pencocokan selesai.');
const RESULT = {
  matched: 1,
  disputed: 0,
  waiting: 0,
  lineCount: 1,
  okLineCount: 0,
  autoMatchedBasisPoints: 0,
  remainingCount: 0,
  invoices: [
    {
      invoiceId: 'inv-ayam',
      number: INV,
      poNumber: 'PO-2026-12-0007',
      verdict: 'MATCHED',
      amountRupiah: '4000000',
      creditRupiah: '320000',
      payableRupiah: '3680000',
      reason: '',
    },
  ],
};
const OPENED = {
  approvalId: 'apr-1',
  gate: 'G4',
  status: 'WAITING_APPROVAL',
  summary: 'G4 · Bayar 1 tagihan, total Rp3.680.000',
  payloadHash: 'a'.repeat(64),
  expiresAt: '2027-01-04T15:00:00.000Z',
  requiredRoles: ['KEPALA_SPPG', 'MITRA'],
};
const refused = (code: ToolErrorCode) => (): ToolOutcome =>
  toolFailure('request_approval', new ToolError(code, `${INV} belum cocok (RECEIVED).`));

/** Answers in turn, repeating the last one. */
function inTurn(...answers: (() => ToolOutcome)[]): () => ToolOutcome {
  let next = 0;
  return () => {
    const answer = answers[Math.min(next, answers.length - 1)];
    next += 1;
    if (answer === undefined) {
      throw new Error('Tidak ada jawaban.');
    }
    return answer();
  };
}

function harnessWith(
  turns: readonly ScriptedTurn[],
  options: { goal?: string; manual?: boolean; approval?: () => ToolOutcome } = {},
): Harness {
  const harness = buildHarness({
    turns,
    declared: ['request_approval', 'propose_return', 'match_invoice', 'schedule_payment'],
    tools: {
      match_invoice: ok(RESULT),
      request_approval: options.approval ?? ok(OPENED),
      schedule_payment: ok({}),
    },
    ...(options.manual === true ? { llm: new RuleBasedPlanner() } : {}),
  });
  harness.input = {
    ...harness.input,
    serviceDates: [],
    goal: options.goal ?? 'Cocokkan semua tagihan.',
  };
  const { runs } = harness.orchestrator as unknown as { runs: Record<string, unknown> };
  runs.findMatchOutcomes = jest.fn((): Promise<MatchOutcome[]> =>
    Promise.resolve([
      {
        invoiceNumber: INV,
        status: 'MATCHED',
        match: {
          verdict: 'MATCHED',
          lines: [],
          payableRupiah: '3680000',
          creditRupiah: '320000',
          reasons: [],
        },
      },
    ]),
  );
  return harness;
}

const run = (harness: Harness) => harness.orchestrator.run(harness.input, emitTo(harness));
const namesOf = (harness: Harness) => harness.toolCalls.map(({ name }) => name);

describe('run pencocokan', () => {
  it('selesai sesudah match_invoice, dengan ringkasan dari database', async () => {
    const harness = harnessWith([PLAN, MATCH, DONE]);

    const outcome = await run(harness);

    expect(outcome.status).toBe('COMPLETED');
    expect(outcome.summary).toContain('1 cocok');
    expect(outcome.summary).toContain('Rp3.680.000');
    expect(harness.finished?.phase).toBe('SETTLE');
    const prompt = harness.llm.requests[0]?.systemInstruction ?? '';
    expect(prompt).toContain('match_invoice');
    for (const tool of ['request_approval', 'schedule_payment', 'propose_return']) {
      expect(prompt).not.toContain(tool);
    }
  });

  it.each([
    [undefined, {}],
    [`Cocokkan tagihan ${INV}`, { invoiceIds: [INV] }],
  ])('jalan tanpa model lewat planner aturan (%s)', async (goal, args) => {
    const harness = harnessWith([], { manual: true, ...(goal === undefined ? {} : { goal }) });

    expect((await run(harness)).status).toBe('COMPLETED');
    expect(harness.toolCalls).toEqual([{ name: 'match_invoice', args }]);
  });

  it.each([
    'request_approval',
    'schedule_payment',
    'propose_return',
    'send_purchase_orders',
  ] as const)('menjawab TOOL_NOT_ALLOWED untuk %s', async (tool) => {
    const harness = harnessWith([PLAN, callTurn(tool, { gate: 'G4' }), MATCH, DONE]);

    expect((await run(harness)).status).toBe('COMPLETED');
    expect(harness.steps.find((step) => step.toolName === tool)?.errorCode).toBe(
      'TOOL_NOT_ALLOWED',
    );
    expect(namesOf(harness)).toEqual(['match_invoice']);
  });

  it('tidak selesai sebelum mencocokkan', async () => {
    const harness = harnessWith([PLAN, DONE, DONE, DONE]);

    expect((await run(harness)).status).toBe('STOPPED');
    expect(harness.finished).toMatchObject({ errorCode: 'INVOICES_NOT_MATCHED' });
  });

  it('membuang kata model bahwa tagihan sudah dibayar', async () => {
    const harness = harnessWith([PLAN, MATCH, textTurn('Semua tagihan sudah dibayar.')]);

    expect((await run(harness)).summary).not.toContain('sudah dibayar');
  });
});

describe('run pembayaran untuk tagihan yang belum dicocokkan', () => {
  const goal = `Bayar tagihan ${INV}.`;

  it('boleh mencocokkan dulu, lalu meminta G4', async () => {
    const harness = harnessWith(
      [
        PLAN,
        callTurn('match_invoice', { invoiceIds: [INV] }),
        callTurn('request_approval', { gate: 'G4', targetIds: [INV], reason: 'Sudah cocok.' }),
      ],
      { goal },
    );

    expect((await run(harness)).status).toBe('WAITING_APPROVAL');
    expect(namesOf(harness)).toEqual(['match_invoice', 'request_approval']);
  });

  it('tidak boleh mencocokkan tagihan lain', async () => {
    const harness = harnessWith([PLAN, MATCH, DONE, DONE, DONE], { goal });

    await run(harness);

    expect(harness.toolCalls).toEqual([]);
  });

  it('mencocokkan bukan akhir run pembayaran', async () => {
    const harness = harnessWith(
      [PLAN, callTurn('match_invoice', { invoiceIds: [INV] }), DONE, DONE, DONE],
      { goal },
    );

    expect((await run(harness)).status).toBe('STOPPED');
    expect(harness.finished).toMatchObject({ errorCode: 'APPROVAL_NOT_REQUESTED' });
  });

  it('tanpa model: G4 ditolak, cocokkan sekali, lalu minta lagi', async () => {
    const harness = harnessWith([], {
      goal,
      manual: true,
      approval: inTurn(refused('APPROVAL_TARGET_EMPTY'), ok(OPENED)),
    });

    expect((await run(harness)).status).toBe('WAITING_APPROVAL');
    expect(namesOf(harness)).toEqual(['request_approval', 'match_invoice', 'request_approval']);
  });

  it('tanpa model: berhenti kalau sesudah dicocokkan tetap tidak bisa dibayar', async () => {
    const harness = harnessWith([], {
      goal,
      manual: true,
      approval: refused('APPROVAL_TARGET_EMPTY'),
    });

    expect((await run(harness)).status).toBe('STOPPED');
    expect(namesOf(harness)).toEqual(['request_approval', 'match_invoice', 'request_approval']);
  });
});
