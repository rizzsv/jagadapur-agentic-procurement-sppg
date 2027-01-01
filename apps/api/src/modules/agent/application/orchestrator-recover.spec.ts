import { describe, expect, it } from '@jest/globals';

import { MAX_RECOVERIES } from '../domain/limits.js';
import { LlmError } from '../domain/llm-port.js';
import { RunTakenOverError } from '../domain/run-admission.js';

import {
  buildHarness,
  callTurn,
  emitTo,
  eventNames,
  GIVE_UP,
  historyOf,
  ok,
  textTurn,
  VALID_PLAN,
} from './__fixtures__/harness.js';

/**
 * A run whose process was frozen or killed under it.
 *
 * On Cloud Run with request-based billing that is what closing the panel does:
 * the CPU goes at once and the instance some minutes later.
 */

const MENU = ok({ serviceDate: '2027-01-04', portions: 3000 });
const FROZEN_MS = 600_000;

describe('orkestrator: run yang terputus', () => {
  it('melepas run tanpa menutupnya saat proses sempat dibekukan', async () => {
    const harness = buildHarness({
      turns: [textTurn(VALID_PLAN), callTurn('get_menu_plan'), ...GIVE_UP],
      tools: {
        get_menu_plan: () => {
          harness.lostMs = FROZEN_MS;
          return MENU();
        },
      },
      limits: { maxToolCalls: 40, maxRunMs: 300_000 },
    });

    const outcome = await harness.orchestrator.run(harness.input, emitTo(harness));

    expect(outcome.status).toBe('INTERRUPTED');
    expect(harness.released).toBe(true);
    // No ending of any kind: the run is neither failed nor out of time.
    expect(harness.finished).toBeNull();
    expect(eventNames(harness)).toEqual(['plan.created', 'step.started', 'step.completed']);
    expect(harness.orchestrator.isDriving(harness.input.runId)).toBe(false);
  });

  it('tidak menggagalkan run atas error yang datang dari pembekuan itu', async () => {
    const harness = buildHarness({ turns: [] });
    const frozen = buildHarness({
      turns: [],
      llm: {
        generate: () => {
          frozen.lostMs = FROZEN_MS;
          return Promise.reject(new LlmError('SERVER_ERROR', 'Model tidak menjawab.'));
        },
      },
    });

    const outcome = await frozen.orchestrator.run(harness.input, emitTo(frozen));

    expect(outcome.status).toBe('INTERRUPTED');
    expect(frozen.finished).toBeNull();
  });

  it('melanjutkan dari langkah tersimpan tanpa mengulang tool yang sudah selesai', async () => {
    const harness = buildHarness({
      turns: [
        textTurn(VALID_PLAN),
        callTurn('get_menu_plan'),
        callTurn('check_compliance'),
        ...GIVE_UP,
      ],
      tools: {
        get_menu_plan: () => {
          harness.lostMs = FROZEN_MS;
          return MENU();
        },
        check_compliance: ok({ verdict: 'PASS' }),
      },
    });
    await harness.orchestrator.run(harness.input, emitTo(harness));

    const outcome = await harness.orchestrator.recover(
      { ...harness.input, status: 'RUNNING', approval: null },
      emitTo(harness),
    );

    expect(outcome.status).not.toBe('INTERRUPTED');
    expect(harness.toolCalls.map((call) => call.name)).toEqual([
      'get_menu_plan',
      'check_compliance',
    ]);
    // The conversation it resumed is the one that was cut off, plan and all.
    expect(JSON.stringify(historyOf(harness, 2))).toContain('get_menu_plan');
    const sequences = harness.steps.map((step) => step.sequence);
    expect(sequences).toEqual(sequences.map((_, index) => index));
  });

  it('menyusun rencana lagi kalau terputus sebelum rencananya diterima', async () => {
    const harness = buildHarness({
      turns: [textTurn('bukan json'), textTurn(VALID_PLAN), ...GIVE_UP],
    });
    harness.steps.push({
      sequence: 0,
      type: 'PLAN',
      toolName: null,
      args: null,
      result: null,
      modelContent: null,
      isError: true,
      errorCode: 'BUKAN_JSON',
      model: null,
      startedAt: null,
      modelDurationMs: null,
      quotaWaitMs: null,
      audit: null,
      alsoAudit: [],
    });

    await harness.orchestrator.recover(
      { ...harness.input, status: 'PLANNING', approval: null },
      emitTo(harness),
    );

    expect(harness.savedPlan).not.toBeNull();
    expect(harness.steps.map((step) => step.sequence).slice(0, 3)).toEqual([0, 1, 2]);
  });

  it.each(['PLANNING', 'RUNNING'] as const)(
    'berhenti melanjutkan run %s yang terus diputus, tanpa memanggil model lagi',
    async (status) => {
      const harness = buildHarness({
        turns: [],
        llm: {
          generate: () => {
            turns += 1;
            harness.lostMs += FROZEN_MS;
            return Promise.reject(new LlmError('SERVER_ERROR', 'Koneksi terputus.'));
          },
        },
      });
      let turns = 0;
      const input = { ...harness.input, status, approval: null };

      for (let cut = 0; cut < MAX_RECOVERIES; cut += 1) {
        const { status: outcome } = await harness.orchestrator.recover(input, emitTo(harness));
        expect(outcome).toBe('INTERRUPTED');
      }
      const last = await harness.orchestrator.recover(input, emitTo(harness));

      expect(last.status).toBe('STOPPED');
      expect(turns).toBe(MAX_RECOVERIES);
    },
  );

  const G1_USED = {
    gate: 'G1',
    approvalId: 'approval-1',
    approved: true,
    reason: null,
    rejectionCount: 0,
    usedPayload: {
      gate: 'G1' as const,
      periodId: 'period-1',
      runId: 'run-test-1',
      ruleConfigVersion: 1,
      orderCount: 15,
      grandTotalRupiah: '25776112',
      complianceVerdict: 'PASS' as const,
      failedRuleCodes: [],
      orders: [],
    },
  };

  it('menutup COMPLETED tanpa model kalau persetujuannya sudah terpakai, walau sering terputus', async () => {
    const harness = buildHarness({ turns: [] });
    for (let cut = 0; cut <= MAX_RECOVERIES; cut += 1) {
      harness.steps.push({
        sequence: cut,
        type: 'OBSERVATION',
        toolName: null,
        args: null,
        result: { jenis: 'DILANJUTKAN' },
        modelContent: null,
        isError: false,
        errorCode: null,
        model: null,
        startedAt: null,
        modelDurationMs: null,
        quotaWaitMs: null,
        audit: null,
        alsoAudit: [],
      });
    }

    const outcome = await harness.orchestrator.recover(
      { ...harness.input, status: 'RUNNING', approval: G1_USED },
      emitTo(harness),
    );

    expect(outcome.status).toBe('COMPLETED');
    expect(outcome.summary).toContain('15 PO masuk antrean kirim ke pemasok, total Rp25.776.112');
    expect(harness.finished).toMatchObject({ status: 'COMPLETED', phase: 'EXECUTE' });
    expect(harness.llm.requests).toHaveLength(0);
    expect(harness.toolCalls).toHaveLength(0);
  });

  it('tidak menggagalkan run yang PO-nya sudah diantrekan saat model tidak menjawab lagi', async () => {
    const harness = buildHarness({
      turns: [textTurn(VALID_PLAN), callTurn('send_purchase_orders')],
      declared: ['send_purchase_orders'],
      tools: {
        send_purchase_orders: ok({
          queuedCount: 1,
          totalRupiah: '1000',
          orders: [{ poId: 'po-1', number: 'PO-1', supplierCode: 'SUP-1', totalRupiah: '1000' }],
        }),
      },
    });

    // The script is empty after the call, which the fake model answers with an error.
    const outcome = await harness.orchestrator.run(harness.input, emitTo(harness));

    expect(outcome.status).toBe('COMPLETED');
    expect(outcome.summary).toContain('1 PO masuk antrean kirim ke pemasok');
    expect(eventNames(harness)).not.toContain('run.failed');
  });

  it('meninggalkan run yang sudah dilanjutkan proses lain, tanpa menutup atau melepasnya', async () => {
    const harness = buildHarness({ turns: [textTurn(VALID_PLAN)] });
    const { runs } = harness.orchestrator as unknown as { runs: { recordStep: unknown } };
    runs.recordStep = () => Promise.reject(new RunTakenOverError(harness.input.runId));

    const outcome = await harness.orchestrator.run(harness.input, emitTo(harness));

    expect(outcome.status).toBe('INTERRUPTED');
    expect(harness.finished).toBeNull();
    expect(harness.released).toBe(false);
  });

  it('memberi tahu keputusan yang belum sempat disampaikan, dan hanya sekali', async () => {
    const approval = {
      gate: 'G1',
      approvalId: 'approval-1',
      approved: false,
      reason: 'Terlalu mahal',
      rejectionCount: 1,
    };
    const harness = buildHarness({ turns: [textTurn(VALID_PLAN), ...GIVE_UP, ...GIVE_UP] });
    const input = { ...harness.input, status: 'RUNNING' as const, approval };

    await harness.orchestrator.recover(input, emitTo(harness));
    await harness.orchestrator.recover(input, emitTo(harness));

    const told = harness.steps.filter((step) =>
      JSON.stringify(step.modelContent).includes('G1 ditolak'),
    );
    expect(told).toHaveLength(1);
  });
});
