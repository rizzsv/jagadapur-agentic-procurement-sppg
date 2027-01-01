import { describe, expect, it } from '@jest/globals';

import type { LlmTurnRequest, RunView } from '../domain/llm-port.js';
import { INITIAL_SOURCING_PROGRESS } from '../domain/sourcing-progress.js';

import { RecordedLlm, type RecordingSource } from './recorded-llm.js';

const SOURCE = 'run-rekaman';

function turn(type: string, toolName: string | null, over: Record<string, unknown> = {}) {
  const part =
    toolName === null ? { text: 'teks' } : { functionCall: { name: toolName, args: {} } };
  return {
    sequence: 0,
    type,
    toolName,
    args: toolName === null ? null : { dari: 'rekaman' },
    isError: false,
    errorCode: null,
    modelContent: { role: 'model', parts: [part, { thoughtSignature: 'tanda' }] },
    ...over,
  };
}

const RECORDING = [
  turn('PLAN', null),
  turn('TOOL_CALL', 'get_menu_plan'),
  turn('MODEL_MESSAGE', null),
  turn('OBSERVATION', null, { modelContent: { role: 'user', parts: [{ text: 'pengingat' }] } }),
  turn('TOOL_CALL', 'allocate_suppliers', { isError: true, errorCode: 'QUOTES_INCOMPLETE' }),
  turn('TOOL_CALL', 'request_approval'),
  turn('MODEL_MESSAGE', null),
].map((step, sequence) => ({ ...step, sequence }));

function llmWith(
  options: { found?: string | null; steps?: typeof RECORDING; envId?: string } = {},
): { llm: RecordedLlm; asked: unknown[] } {
  const asked: unknown[] = [];
  const source: RecordingSource = {
    findRecordedRun: (query) => {
      asked.push(query);
      const found = options.found === undefined ? SOURCE : options.found;
      return Promise.resolve(found === null ? null : { id: found, goal: 'Belanja.' });
    },
    findRecordedSteps: () => Promise.resolve(options.steps ?? RECORDING),
  };
  return { llm: new RecordedLlm(source, options.envId), asked };
}

function request(run: Partial<RunView>): LlmTurnRequest {
  return {
    systemInstruction: '',
    contents: [],
    tools: [],
    budgetMs: null,
    run: {
      runId: 'run-baru',
      sppgId: 'sppg-1',
      goal: 'Belanja.',
      serviceDates: [],
      turnIndex: 0,
      acting: false,
      gate: 'NONE',
      approvalId: null,
      lastCall: null,
      sourcing: INITIAL_SOURCING_PROGRESS,
      model: '',
      ...run,
    },
  };
}

const PINNED = `replay:${SOURCE}`;

describe('RecordedLlm', () => {
  it('memutar giliran model berurutan, melewati giliran orkestrator', async () => {
    const { llm } = llmWith();

    const plan = await llm.generate(request({}));
    const first = await llm.generate(request({ turnIndex: 1, model: PINNED }));
    const text = await llm.generate(request({ turnIndex: 2, model: PINNED }));
    const third = await llm.generate(request({ turnIndex: 3, model: PINNED }));

    expect(plan).toMatchObject({ text: 'teks', functionCalls: [], model: PINNED, usage: null });
    expect(first.functionCalls).toEqual([
      { name: 'get_menu_plan', args: { dari: 'rekaman' }, planStepId: null },
    ]);
    // Verbatim, signature included: a run that later goes live again needs it.
    expect(first.content).toEqual(RECORDING[1]?.modelContent);
    expect(text.text).toBe('teks');
    expect(third.functionCalls[0]?.name).toBe('allocate_suppliers');
  });

  it('memilih run dari env, dan menempel ke run itu sepanjang run', async () => {
    const { llm, asked } = llmWith({ envId: 'run-pilihan' });

    await llm.generate(request({}));
    await llm.generate(request({ turnIndex: 1, model: PINNED }));

    expect(asked).toEqual([
      { sppgId: 'sppg-1', runId: 'run-pilihan' },
      // Pinned by the run itself: a newer recording must not take over midway.
      { sppgId: 'sppg-1', runId: SOURCE },
    ]);
  });

  it.each([
    'Bayar tagihan INV-SUP-BUAH-10-0021.',
    'Tindak lanjuti barang kurang PO-2026-12-0007.',
    'Cocokkan semua tagihan.',
    'Tutup periode 3.',
  ])('tidak memutar rekaman belanja untuk: %s', async (goal) => {
    const { llm, asked } = llmWith();

    await expect(llm.generate(request({ goal }))).rejects.toMatchObject({
      message: expect.stringContaining('AGENT_MODE=manual') as unknown,
    });
    expect(asked).toEqual([]);
  });

  it('gagal dengan alasan kalau tidak ada rekaman', async () => {
    const { llm } = llmWith({ found: null });

    await expect(llm.generate(request({}))).rejects.toMatchObject({
      code: 'NOT_CONFIGURED',
      message: expect.stringContaining('REPLAY_SOURCE_RUN_ID') as unknown as string,
    });
  });

  it('berhenti REPLAY_DIVERGED kalau tool yang dulu berhasil sekarang gagal', async () => {
    const { llm } = llmWith();
    const lastCall = {
      sequence: 1,
      toolName: 'get_menu_plan',
      errorCode: 'QUOTES_INCOMPLETE',
      errorMessage: 'Kurang: AYAM.',
    } as const;

    await expect(
      llm.generate(request({ turnIndex: 2, model: PINNED, lastCall })),
    ).rejects.toMatchObject({
      code: 'REPLAY_DIVERGED',
      message: expect.stringMatching(
        /langkah #1 \(get_menu_plan\).*QUOTES_INCOMPLETE/u,
      ) as unknown as string,
    });
  });

  it('melanjutkan kalau tool gagal dengan kode yang sama seperti di rekaman', async () => {
    const { llm } = llmWith();
    const lastCall = {
      sequence: 4,
      toolName: 'allocate_suppliers',
      errorCode: 'QUOTES_INCOMPLETE',
      errorMessage: 'Kurang.',
    } as const;

    const next = await llm.generate(request({ turnIndex: 4, model: PINNED, lastCall }));

    expect(next.functionCalls[0]?.name).toBe('request_approval');
  });

  it('berhenti REPLAY_DIVERGED kalau rekaman habis sebelum G1 terbuka', async () => {
    const { llm } = llmWith();

    // The recording ends at the call that opened G1; what the source run said
    // after its approval is not part of it.
    await expect(llm.generate(request({ turnIndex: 5, model: PINNED }))).rejects.toMatchObject({
      code: 'REPLAY_DIVERGED',
    });
  });

  it('mengirim PO sesudah G1 disetujui tanpa membaca rekaman', async () => {
    const { llm, asked } = llmWith();

    const sending = await llm.generate(
      request({ turnIndex: 5, model: PINNED, gate: 'APPROVED', approvalId: 'apr-1' }),
    );

    expect(sending.functionCalls).toEqual([
      { name: 'send_purchase_orders', args: { approvalId: 'apr-1' }, planStepId: null },
    ]);
    expect(sending.model).toBe(PINNED);
    expect(asked).toEqual([]);
  });
});

it('membaca langkah pemeriksaan sesudah G2 dalam rekaman', async () => {
  const steps = [
    turn('TOOL_CALL', 'request_approval', { args: { gate: 'G2' } }),
    turn('TOOL_CALL', 'check_compliance'),
  ].map((step, sequence) => ({ ...step, sequence }));
  const { llm } = llmWith({ steps });
  expect(
    (await llm.generate(request({ turnIndex: 1, model: PINNED }))).functionCalls[0]?.name,
  ).toBe('check_compliance');
});
