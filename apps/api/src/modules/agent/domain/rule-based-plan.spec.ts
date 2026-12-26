import { describe, expect, it } from '@jest/globals';
import { parseAgentPlan } from '@dapurjaga/shared';

import type { RunView } from './llm-port.js';
import { buildTemplatePlan, decideNextMove, readGoalDates } from './rule-based-plan.js';
import {
  INITIAL_SOURCING_PROGRESS,
  observeSourcing,
  type SourcingProgress,
} from './sourcing-progress.js';

const CODES = Array.from({ length: 25 }, (_value, index) => `BAHAN-${String(index)}`);

function view(overrides: Partial<RunView> = {}): RunView {
  return {
    runId: 'run-1',
    sppgId: 'sppg-1',
    goal: 'Siapkan belanja.',
    serviceDates: ['2027-01-04'],
    turnIndex: 1,
    acting: true,
    gate: 'NONE',
    approvalId: null,
    lastCall: null,
    sourcing: INITIAL_SOURCING_PROGRESS,
    model: '',
    ...overrides,
  };
}

/** The answers the tools give, by name, for a day that goes well. */
const ANSWERS: Record<string, unknown> = {
  get_menu_plan: { days: [] },
  compute_requirements: {
    truncated: false,
    lines: [
      ...CODES.map((ingredientCode) => ({ ingredientCode, shortfall: '2.000' })),
      { ingredientCode: 'BERAS', shortfall: '0.000' },
    ],
  },
  get_inventory: { items: [] },
  request_quotes: {},
  collect_quotes: {},
  allocate_suppliers: { status: 'OK' },
  check_compliance: { verdict: 'PASS_WITH_WARNINGS', findings: [], truncated: false },
};

/** Plays the planner against those answers and lists what it called. */
function play(answers = ANSWERS): { calls: { name: string; args: unknown }[]; end: unknown } {
  const calls: { name: string; args: unknown }[] = [];
  let sourcing: SourcingProgress = INITIAL_SOURCING_PROGRESS;
  for (let turn = 0; turn < 20; turn += 1) {
    const move = decideNextMove(view({ sourcing }));
    if (move.kind !== 'call') {
      return { calls, end: move };
    }
    calls.push({ name: move.name, args: move.args });
    if (move.name === 'request_approval') {
      return { calls, end: null };
    }
    sourcing = observeSourcing(sourcing, {
      toolName: move.name,
      args: move.args,
      data: answers[move.name],
    });
  }
  throw new Error('Planner tidak pernah selesai.');
}

describe('planner tanpa LLM', () => {
  it('menulis rencana yang sah dan menyebut hari yang akan dibelanjakan', () => {
    const parsed = parseAgentPlan(buildTemplatePlan(['2027-01-04']));

    expect(parsed.ok && parsed.plan.steps.map((step) => step.tool)).toEqual([
      'get_menu_plan',
      'compute_requirements',
      'get_inventory',
      'request_quotes',
      'collect_quotes',
      'allocate_suppliers',
      'check_compliance',
      'request_approval',
      'send_purchase_orders',
    ]);
    expect(buildTemplatePlan(['2027-01-04'])).toContain('2027-01-04');
    expect(buildTemplatePlan([])).toContain('seluruh periode aktif');
  });

  it('menjalankan urutan kerja dan membagi RFQ per 20 bahan yang kurang', () => {
    const { calls } = play();

    expect(calls.map((call) => call.name)).toEqual([
      'get_menu_plan',
      'compute_requirements',
      'get_inventory',
      'request_quotes',
      'request_quotes',
      'collect_quotes',
      'allocate_suppliers',
      'check_compliance',
      'request_approval',
    ]);
    expect(calls[0]?.args).toEqual({ startDate: '2027-01-04', endDate: '2027-01-04' });
    expect(calls[1]?.args).toEqual({ serviceDates: ['2027-01-04'] });
    expect(calls[3]?.args).toEqual({ ingredientCodes: CODES.slice(0, 20) });
    expect(calls[4]?.args).toEqual({ ingredientCodes: CODES.slice(20) });
    expect(calls[8]?.args).toMatchObject({ gate: 'G1' });
  });

  it.each([
    ['alokasi tidak mungkin', { allocate_suppliers: { status: 'INFEASIBLE' } }, /INFEASIBLE/u],
    [
      'tidak ada yang kurang',
      { compute_requirements: { truncated: false, lines: [] } },
      /tidak ada bahan yang kurang/iu,
    ],
    [
      'daftar kebutuhan terpotong',
      {
        compute_requirements: {
          truncated: true,
          lines: [{ ingredientCode: 'AYAM', shortfall: '1.000' }],
        },
      },
      /terpotong/u,
    ],
  ])('berhenti dengan alasan, bukan mengulang: %s', (_name, changed, reason) => {
    expect(play({ ...ANSWERS, ...changed }).end).toMatchObject({
      kind: 'stop',
      code: null,
      reason: expect.stringMatching(reason) as unknown as string,
    });
  });

  it('berhenti pada tool yang gagal dan menyebut kode serta pesannya', () => {
    const move = decideNextMove(
      view({
        lastCall: {
          sequence: 6,
          toolName: 'allocate_suppliers',
          errorCode: 'QUOTES_INCOMPLETE',
          errorMessage: 'Kurang: AYAM.',
        },
      }),
    );

    expect(move).toMatchObject({ kind: 'stop', code: null });
    expect(move.kind === 'stop' && move.reason).toMatch(
      /#6 allocate_suppliers.*QUOTES_INCOMPLETE.*Kurang: AYAM\./u,
    );
  });

  it('mengirim PO sesudah G1 disetujui, menutup sesudah diantrekan', () => {
    const approved = { gate: 'APPROVED', approvalId: 'apr-1' } as const;
    expect(decideNextMove(view(approved))).toEqual({
      kind: 'call',
      name: 'send_purchase_orders',
      args: { approvalId: 'apr-1' },
    });

    const sourcing = observeSourcing(INITIAL_SOURCING_PROGRESS, {
      toolName: 'send_purchase_orders',
      args: { approvalId: 'apr-1' },
      data: {},
    });
    const closing = decideNextMove(view({ ...approved, sourcing }));
    expect(closing.kind === 'text' && closing.text).toMatch(/antrean kirim/u);
    expect(closing.kind === 'text' && closing.text).not.toMatch(/terkirim/u);
  });

  it('berhenti kalau pengirimannya ditolak, bukan mengulang', () => {
    const move = decideNextMove(
      view({
        gate: 'APPROVED',
        approvalId: 'apr-1',
        lastCall: {
          sequence: 20,
          toolName: 'send_purchase_orders',
          errorCode: 'APPROVAL_HASH_MISMATCH',
          errorMessage: 'Isi berubah.',
        },
      }),
    );
    expect(move).toMatchObject({ kind: 'stop', code: 'ORDERS_NOT_SENT' });
    expect(move.kind === 'stop' && move.reason).toContain('APPROVAL_HASH_MISMATCH');
  });

  it('berhenti sesudah G1 ditolak', () => {
    expect(decideNextMove(view({ gate: 'REJECTED' }))).toMatchObject({
      kind: 'stop',
      code: 'APPROVAL_REJECTED',
    });
  });
});

describe('tanggal di tujuan', () => {
  it.each([
    ['Siapkan belanja untuk 4 Januari 2027.', ['2027-01-04']],
    ['Belanja 2027-01-05 dan 2027-01-04', ['2027-01-04', '2027-01-05']],
    ['Belanja 4 Januari 2027 dan 5 Januari 2027', ['2027-01-04', '2027-01-05']],
    ['Siapkan belanja satu periode.', []],
  ])('%s', (goal, dates) => {
    expect(readGoalDates(goal)).toEqual(dates);
  });

  it.each(['Belanja 4-6 Januari 2027', 'Belanja 4 dan 5 Januari 2027', 'Belanja 31 Februari 2027'])(
    'tidak menebak: %s',
    (goal) => {
      // Reading only "5 Januari" out of the second one would buy half of what
      // was asked for and call it done.
      expect(readGoalDates(goal)).toBeNull();
      expect(decideNextMove(view({ goal, serviceDates: [] }))).toMatchObject({ kind: 'stop' });
    },
  );
});
