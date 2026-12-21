import { describe, expect, it } from '@jest/globals';

import { LlmError } from '../domain/llm-port.js';

import {
  buildHarness,
  callTurn,
  CTX,
  emitTo,
  eventNames,
  historyOf,
  invalidArgs,
  ok,
  resultOf,
  RUN_ID,
  textTurn,
  VALID_PLAN,
} from './__fixtures__/harness.js';

/**
 * The loop (T-32), driven by a model whose answers are written by hand.
 *
 * No network, no key, no cost. What is being tested is the sequencing and the
 * refusals, and a real model would make all of it slower and none of it truer.
 */

const MENU = ok({ serviceDate: '2027-01-04', portions: 3000 });
const COMPLIANCE = ok({ verdict: 'PASS', findings: [] });

describe('orkestrator: rencana dulu', () => {
  it('menyimpan dan mengirim rencana sebelum tool pertama jalan', async () => {
    const harness = buildHarness({
      turns: [textTurn(VALID_PLAN), callTurn('get_menu_plan'), textTurn('Selesai.')],
      tools: { get_menu_plan: MENU },
    });

    await harness.orchestrator.run(harness.input, emitTo(harness));

    // The ordering promise the whole panel rests on: a plan that only appears
    // after the tools have run is a report, not a decomposition.
    expect(eventNames(harness)[0]).toBe('plan.created');
    expect(harness.savedPlan).not.toBeNull();
    const firstToolEvent = harness.events.findIndex((event) => event.event === 'step.started');
    expect(firstToolEvent).toBeGreaterThan(0);
    expect(harness.toolCalls).toHaveLength(1);
  });

  it('mencatat rencana sebagai AgentStep pertama', async () => {
    const harness = buildHarness({
      turns: [textTurn(VALID_PLAN), textTurn('Selesai.')],
    });

    await harness.orchestrator.run(harness.input, emitTo(harness));

    expect(harness.steps[0]?.type).toBe('PLAN');
    expect(harness.steps[0]?.sequence).toBe(0);
    expect(harness.steps[0]?.isError).toBe(false);
  });

  it('meminta rencana ulang saat JSON-nya rusak, lalu lanjut', async () => {
    const harness = buildHarness({
      turns: [
        textTurn('Tentu, ini rencananya: pertama saya lihat menu.'),
        textTurn(VALID_PLAN),
        textTurn('Selesai.'),
      ],
    });

    const outcome = await harness.orchestrator.run(harness.input, emitTo(harness));

    expect(outcome.status).toBe('COMPLETED');
    expect(harness.steps[0]?.errorCode).toBe('BUKAN_JSON');
    // The retry says what was wrong with the previous answer, not the whole
    // instruction again.
    const retryText = JSON.stringify(historyOf(harness, 1).at(-1));
    expect(retryText).toContain('Rencana sebelumnya tidak bisa dibaca');
  });

  it('gagal dengan alasan setelah tiga rencana tidak sah berturut-turut', async () => {
    const harness = buildHarness({
      turns: [textTurn('bukan json'), textTurn('masih bukan json'), textTurn('{"langkah":[]}')],
    });

    const outcome = await harness.orchestrator.run(harness.input, emitTo(harness));

    expect(outcome.status).toBe('FAILED');
    expect(harness.finished?.status).toBe('FAILED');
    expect(harness.finished?.errorCode).toBe('INVALID_REQUEST');
    expect(eventNames(harness)).toEqual(['run.failed']);
    // No plan, so no tool may have run.
    expect(harness.toolCalls).toHaveLength(0);
    expect(harness.llm.callCount).toBe(3);
  });
});

describe('orkestrator: tool', () => {
  it('mengembalikan error argumen sebagai observation, lalu menerima panggilan yang benar', async () => {
    const harness = buildHarness({
      turns: [
        textTurn(VALID_PLAN),
        callTurn('get_menu_plan', { tanggal: 'besok' }),
        callTurn('get_menu_plan', { serviceDate: '2027-01-04' }),
        textTurn('Selesai.'),
      ],
      tools: {
        get_menu_plan: (() => {
          let first = true;
          return () => {
            if (first) {
              first = false;
              return invalidArgs()();
            }
            return MENU();
          };
        })(),
      },
    });

    const outcome = await harness.orchestrator.run(harness.input, emitTo(harness));

    expect(outcome.status).toBe('COMPLETED');
    // The failure went back as data the model could read and correct, not as a
    // dead run.
    const observation = JSON.stringify(historyOf(harness, 2).at(-1));
    expect(observation).toContain('INVALID_ARGUMENTS');
    expect(observation).toContain('serviceDate wajib diisi');
    expect(harness.toolCalls).toHaveLength(2);
    expect(harness.steps.filter((step) => step.isError)).toHaveLength(1);
  });

  it('berhenti menjalankan tool yang gagal tiga kali berturut-turut', async () => {
    const harness = buildHarness({
      turns: [
        textTurn(VALID_PLAN),
        callTurn('get_menu_plan', { salah: 1 }),
        callTurn('get_menu_plan', { salah: 2 }),
        callTurn('get_menu_plan', { salah: 3 }),
        callTurn('get_menu_plan', { salah: 4 }),
        textTurn('Menyerah, ini ringkasannya.'),
      ],
      tools: { get_menu_plan: invalidArgs() },
    });

    await harness.orchestrator.run(harness.input, emitTo(harness));

    // Three attempts reached the tool; the fourth was refused without running
    // it, so a model stuck in a loop cannot spend the whole budget on one step.
    expect(harness.toolCalls).toHaveLength(3);
    const refusal = JSON.stringify(historyOf(harness, 5).at(-1));
    expect(refusal).toContain('TOOL_RETRY_EXHAUSTED');
  });

  it('hanya mendeklarasikan tool fase ini dan menolak tool di luarnya', async () => {
    const harness = buildHarness({
      turns: [
        textTurn(VALID_PLAN),
        callTurn('send_purchase_orders' as 'get_menu_plan'),
        textTurn('Baik, saya hentikan.'),
      ],
      declared: ['get_menu_plan', 'check_compliance'],
      tools: { get_menu_plan: MENU },
    });

    await harness.orchestrator.run(harness.input, emitTo(harness));

    // Declared: only this phase's tools, so the model is not even shown the
    // ones it may not call.
    const declaredNames = (harness.llm.requests[1]?.tools ?? []).map((tool) => tool.name);
    expect(declaredNames).toEqual(['get_menu_plan', 'check_compliance']);
    // Called anyway: refused before reaching a handler.
    expect(harness.toolCalls).toHaveLength(0);
    const refusal = JSON.stringify(historyOf(harness, 2).at(-1));
    expect(refusal).toContain('TOOL_NOT_ALLOWED');
  });

  it('mengirim balik content model persis seperti yang diterima', async () => {
    const planTurn = textTurn(VALID_PLAN);
    const toolTurn = callTurn('get_menu_plan');
    const harness = buildHarness({
      turns: [planTurn, toolTurn, textTurn('Selesai.')],
      tools: { get_menu_plan: MENU },
    });

    await harness.orchestrator.run(harness.input, emitTo(harness));

    // The thought signature lives inside these parts. A history rebuilt from
    // text would be rejected by Gemini with a 400 (AI_AGENT.md §6), so the
    // object must arrive back byte for byte.
    const secondRequest = historyOf(harness, 1);
    expect(secondRequest).toContain(resultOf(planTurn).content);
    // Second from the end, not last: the plan turn is followed by the user
    // turn that accepts it. This assertion used to demand that the request end
    // with the model's own turn, which is the shape Gemini answers with a 400
    // — the test was holding the bug in place (KAN-21).
    expect(secondRequest.at(-2)).toStrictEqual(resultOf(planTurn).content);
    expect(secondRequest.at(-1)?.role).toBe('user');

    const thirdRequest = historyOf(harness, 2);
    expect(thirdRequest.some((content) => content === resultOf(toolTurn).content)).toBe(true);
    expect(JSON.stringify(thirdRequest)).toContain('sig-get_menu_plan');
  });

  it('menyimpan content model utuh di AgentStep', async () => {
    const planTurn = textTurn(VALID_PLAN);
    const harness = buildHarness({ turns: [planTurn, textTurn('Selesai.')] });

    await harness.orchestrator.run(harness.input, emitTo(harness));

    expect(harness.steps[0]?.modelContent).toStrictEqual(resultOf(planTurn).content);
  });
});

describe('orkestrator: batas', () => {
  it('berhenti dengan alasan saat batas panggilan tool tercapai', async () => {
    const harness = buildHarness({
      turns: [
        textTurn(VALID_PLAN),
        callTurn('get_menu_plan'),
        callTurn('get_menu_plan'),
        callTurn('get_menu_plan'),
      ],
      tools: { get_menu_plan: MENU },
      limits: { maxToolCalls: 2, maxRunMs: 300_000 },
    });

    const outcome = await harness.orchestrator.run(harness.input, emitTo(harness));

    expect(outcome.status).toBe('STOPPED');
    expect(harness.toolCalls).toHaveLength(2);
    expect(harness.finished?.stoppedReason).toContain('2 pemanggilan tool');
    expect(eventNames(harness).at(-1)).toBe('run.stopped');
  });

  it('berhenti dengan alasan saat batas waktu tercapai', async () => {
    const harness = buildHarness({
      turns: [textTurn(VALID_PLAN), callTurn('get_menu_plan'), callTurn('get_menu_plan')],
      tools: { get_menu_plan: MENU },
      limits: { maxToolCalls: 40, maxRunMs: 1_000 },
      // The injected clock jumps 400 ms per reading, so "five minutes" is a few
      // microseconds of test time.
      tickMs: 400,
    });

    const outcome = await harness.orchestrator.run(harness.input, emitTo(harness));

    expect(outcome.status).toBe('STOPPED');
    expect(harness.finished?.stoppedReason).toContain('detik');
  });

  it('memberi tahu model berapa sisa waktu run, dan sisanya menyusut', async () => {
    // The adapter cannot see the run's clock, so the run's remaining time is
    // handed to it per turn. Without this the five-minute limit was only ever
    // checked *between* turns, and the second live run spent three minutes in
    // a single turn with nobody able to interrupt it (KAN-21 decision 3).
    const harness = buildHarness({
      turns: [textTurn(VALID_PLAN), callTurn('get_menu_plan'), textTurn('Selesai.')],
      tools: { get_menu_plan: MENU },
      limits: { maxToolCalls: 40, maxRunMs: 300_000 },
      tickMs: 1_000,
    });

    await harness.orchestrator.run(harness.input, emitTo(harness));

    const budgets = harness.llm.requests.map((request) => request.budgetMs);
    expect(budgets.every((budget) => budget !== null && budget > 0)).toBe(true);
    expect(budgets[0]).toBeGreaterThan(budgets[1] ?? Number.POSITIVE_INFINITY);
  });

  it('menghentikan, bukan menggagalkan, run yang kehabisan waktu di tengah giliran', async () => {
    // What a turn abandoned by its deadline looks like from up here: a
    // `SERVER_ERROR` the ladder has already given up on. Calling that a failed
    // run would put the blame on the model for a run whose real problem is that
    // its time is up — and it is the reason the user is shown.
    const harness = buildHarness({
      turns: [
        {
          kind: 'error',
          error: new LlmError(
            'SERVER_ERROR',
            'Model model-utama tidak menjawab sebelum batas waktu.',
            {
              model: 'model-utama',
            },
          ),
        },
      ],
      limits: { maxToolCalls: 40, maxRunMs: 1_000 },
      tickMs: 600,
    });

    const outcome = await harness.orchestrator.run(harness.input, emitTo(harness));

    expect(outcome.status).toBe('STOPPED');
    expect(harness.finished?.status).toBe('STOPPED');
    expect(harness.finished?.stoppedReason).toContain('detik');
    expect(harness.finished?.errorCode).toBeNull();
    expect(eventNames(harness).at(-1)).toBe('run.stopped');
  });
});

describe('orkestrator: kegagalan model', () => {
  // The retry ladder itself — two 429s then success, 429 forever then the
  // fallback model — belongs to the adapter and is tested there, against a
  // scripted SDK. What the loop owes is the ending: a model that keeps
  // refusing ends the run with a reason, and no tool runs on the way.

  it('gagal dengan alasan saat model terus menolak', async () => {
    const harness = buildHarness({
      turns: [
        {
          kind: 'error',
          error: new LlmError('RATE_LIMITED', 'Model membatasi laju.', { model: 'cadangan' }),
        },
      ],
    });

    const outcome = await harness.orchestrator.run(harness.input, emitTo(harness));

    expect(outcome.status).toBe('FAILED');
    expect(harness.finished?.errorCode).toBe('RATE_LIMITED');
    expect(harness.finished?.errorMessage ?? outcome.summary).toContain('membatasi laju');
    expect(harness.toolCalls).toHaveLength(0);
  });

  it('menolak mode yang belum tersedia tanpa memanggil model sama sekali', async () => {
    const harness = buildHarness({
      turns: [textTurn(VALID_PLAN)],
      modeError: new LlmError('NOT_CONFIGURED', 'AGENT_MODE=replay belum tersedia (T-54).'),
    });

    const outcome = await harness.orchestrator.run(harness.input, emitTo(harness));

    expect(outcome.status).toBe('FAILED');
    expect(harness.finished?.errorCode).toBe('NOT_CONFIGURED');
    expect(harness.finished?.errorMessage).toContain('T-54');
    // Not one model call: a mode nobody implemented must not silently fall
    // through to the paid one.
    expect(harness.llm.callCount).toBe(0);
  });
});

describe('orkestrator: penutup', () => {
  it('menutup run dengan angka dari tool, bukan dari model', async () => {
    const harness = buildHarness({
      turns: [
        textTurn(VALID_PLAN),
        callTurn('check_compliance'),
        textTurn('Belanja sudah beres semua.'),
      ],
      tools: { check_compliance: ok({ verdict: 'NEEDS_EXCEPTION', findings: ['R6'] }) },
    });

    const outcome = await harness.orchestrator.run(harness.input, emitTo(harness));

    expect(outcome.status).toBe('COMPLETED');
    // The model said "beres semua". The verdict says otherwise, and the summary
    // carries the verdict and the missing gate — because there is no approval
    // tool yet and a run that implies the PO is ready would be lying.
    expect(outcome.summary).toContain('NEEDS_EXCEPTION');
    expect(outcome.summary).toContain('T-38');
  });

  it('meminta ringkasan sekali kalau model berhenti tanpa berkata apa-apa', async () => {
    const harness = buildHarness({
      turns: [
        textTurn(VALID_PLAN),
        callTurn('check_compliance'),
        { kind: 'result', result: { ...resultOf(textTurn('')), text: null } },
        textTurn('Pemeriksaan aturan lolos.'),
      ],
      tools: { check_compliance: COMPLIANCE },
    });

    const outcome = await harness.orchestrator.run(harness.input, emitTo(harness));

    expect(outcome.status).toBe('COMPLETED');
    expect(outcome.summary).toContain('Pemeriksaan aturan lolos');
    expect(outcome.summary).toContain('PASS');
  });
});

/**
 * What the loop hands the trail (T-34 decision 7 and 8).
 *
 * The orchestrator decides which audit event a step amounts to; the repository
 * writes the step and the event in one transaction. These tests are about the
 * decision, which is where a tool call could quietly stop being recorded.
 */
describe('orkestrator: jejak audit', () => {
  it('mencatat AGENT_TOOL_CALLED untuk tiap panggilan tool', async () => {
    const harness = buildHarness({
      turns: [textTurn(VALID_PLAN), callTurn('get_menu_plan'), textTurn('Selesai.')],
      tools: { get_menu_plan: ok({ days: [] }) },
    });

    await harness.orchestrator.run(harness.input, emitTo(harness));

    const toolStep = harness.steps.find((step) => step.type === 'TOOL_CALL');
    expect(toolStep?.audit).toMatchObject({
      action: 'AGENT_TOOL_CALLED',
      actorType: 'AGENT',
      sppgId: CTX.sppgId,
      runId: RUN_ID,
      entityType: 'AgentRun',
    });
  });

  it('tidak memasukkan argumen atau hasil tool ke dalam data event', async () => {
    const harness = buildHarness({
      turns: [
        textTurn(VALID_PLAN),
        callTurn('get_menu_plan', { startDate: '2027-01-04' }),
        textTurn('Selesai.'),
      ],
      tools: { get_menu_plan: ok({ catatanPemasok: 'MinyaKita 1L' }) },
    });

    await harness.orchestrator.run(harness.input, emitTo(harness));

    const toolStep = harness.steps.find((step) => step.type === 'TOOL_CALL');
    const data = JSON.stringify(toolStep?.audit);
    expect(data).not.toContain('2027-01-04');
    expect(data).not.toContain('MinyaKita');
    expect(data).toContain('get_menu_plan');
  });

  it('mencatat tool yang ditolak sebagai status kodenya, bukan sebagai sukses', async () => {
    const harness = buildHarness({
      turns: [textTurn(VALID_PLAN), callTurn('request_quotes'), textTurn('Selesai.')],
      declared: ['get_menu_plan'],
    });

    await harness.orchestrator.run(harness.input, emitTo(harness));

    const toolStep = harness.steps.find((step) => step.type === 'TOOL_CALL');
    expect(toolStep?.audit?.data).toMatchObject({ status: 'TOOL_NOT_ALLOWED' });
  });

  it('tidak mencatat event untuk langkah rencana atau pesan penutup', async () => {
    const harness = buildHarness({
      turns: [textTurn(VALID_PLAN), textTurn('Tidak ada yang perlu dibeli.')],
    });

    await harness.orchestrator.run(harness.input, emitTo(harness));

    const withoutTools = harness.steps.filter((step) => step.type !== 'TOOL_CALL');
    expect(withoutTools.every((step) => step.audit === null)).toBe(true);
  });

  it('mencatat model dan waktu mulai pada tiap langkah model', async () => {
    const harness = buildHarness({
      turns: [textTurn(VALID_PLAN), textTurn('Selesai.')],
      tickMs: 1_000,
    });

    await harness.orchestrator.run(harness.input, emitTo(harness));

    const planStep = harness.steps.find((step) => step.type === 'PLAN');
    expect(planStep?.model).toBe('gemini-3.8-flash');
    expect(planStep?.startedAt).toBeInstanceOf(Date);
  });
});
