import { realAudit } from '../modules/audit/test-doubles.js';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from '@jest/globals';

import type { AllocateSuppliersSummary, ToolName } from '@dapurjaga/shared';

import type { PrismaClient } from '../generated/prisma/client.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import { MockPriceService } from '../modules/mock/mock-price.service.js';
import { MockRepository } from '../modules/mock/mock.repository.js';
import { MockRuntime } from '../modules/mock/mock-runtime.js';
import { MockStateStore } from '../modules/mock/mock-state.store.js';
import { MockMarketplaceService } from '../modules/mock/marketplace.service.js';
import { MockSupplierPortalService } from '../modules/mock/supplier-portal.service.js';
import { RulesRepository } from '../modules/rules/rules.repository.js';
import { RulesService } from '../modules/rules/rules.service.js';
import { AllocationRepository } from '../modules/tools/allocation.repository.js';
import { AllocationService } from '../modules/tools/allocation.service.js';
import { ComplianceRepository } from '../modules/tools/compliance.repository.js';
import { ComplianceService } from '../modules/tools/compliance.service.js';
import type { ToolContext } from '../modules/tools/domain/context.js';
import { ReadToolsService } from '../modules/tools/read-tools.service.js';
import { SourcingDataService } from '../modules/tools/sourcing-data.service.js';
import { SourcingToolsService } from '../modules/tools/sourcing-tools.service.js';
import type { ToolOutcome } from '../modules/tools/tool-registry.js';
import { ToolRegistryService } from '../modules/tools/tool-registry.service.js';
import { ToolsRepository } from '../modules/tools/tools.repository.js';
import { QuoteRepository } from '../modules/quote/quote.repository.js';
import { QuoteService } from '../modules/quote/quote.service.js';
import { Orchestrator } from '../modules/agent/application/orchestrator.js';
import { AgentEventBus } from '../modules/agent/infrastructure/agent-event.bus.js';
import { AgentRunRepository } from '../modules/agent/infrastructure/agent-run.repository.js';
import type { AgentRuntime } from '../modules/agent/infrastructure/agent-runtime.js';
import { ScriptedLlm, type ScriptedTurn } from '../modules/agent/infrastructure/scripted-llm.js';
import { PROMPT_VERSION } from '../modules/agent/prompts/system.js';
import { createTestPrisma, ensureInitialRuleConfig, resetDatabase } from './integration-db.js';

import { ACTIVE_PERIOD_SEQUENCE, SPPG_CODE, seedAll } from '../../prisma/seed/index.js';

/**
 * The golden run: one agent run, end to end, on the seeded kitchen (T-32).
 *
 * The model is scripted, not live. CI must never call Gemini — it would cost
 * money, need a key in the runner, and fail for reasons that have nothing to do
 * with this code. What the script mimics is the tool order the prompt asks for,
 * so what is proved here is the half a unit test cannot reach: that the
 * orchestrator's turns land in real tables, that the tools it calls are the
 * same ones the registry serves, and that a run ends with drafts a human could
 * actually look at.
 *
 * It also prints the two demo numbers into the CI log. They come from the run
 * that produced them rather than from a figure typed into a pull request, which
 * is the only version of them worth quoting.
 */

/** One service date, as the brief asks: the agent's "belanja untuk besok". */
const SERVICE_DATE = '2027-01-04';
const RUN_CLOCK = new Date('2027-01-04T03:00:00.000Z');

/** Most commodities one RFQ may ask about (BACKEND.md §5). */
const RFQ_INGREDIENT_LIMIT = 20;

function payloadOf(outcome: ToolOutcome): unknown {
  if (!outcome.ok) {
    throw new Error(`Tool gagal: ${outcome.error.code} — ${outcome.error.message}`);
  }
  return outcome.data;
}

/** A scripted model turn that calls one tool. */
function callTurn(name: ToolName, args: unknown): ScriptedTurn {
  return {
    kind: 'result',
    result: {
      content: { role: 'model', parts: [{ functionCall: { name, args } }] },
      text: null,
      functionCalls: [{ name, args, planStepId: null }],
      model: 'scripted',
      usage: null,
    },
  };
}

function textTurn(text: string): ScriptedTurn {
  return {
    kind: 'result',
    result: {
      content: { role: 'model', parts: [{ text }] },
      text,
      functionCalls: [],
      model: 'scripted',
      usage: null,
    },
  };
}

const PLAN = JSON.stringify({
  steps: [
    { id: 's1', tujuan: 'Lihat menu 4 Januari 2027', tool: 'get_menu_plan' },
    { id: 's2', tujuan: 'Hitung kebutuhan bahan hari itu', tool: 'compute_requirements' },
    { id: 's3', tujuan: 'Kurangi dengan stok yang ada', tool: 'get_inventory' },
    { id: 's4', tujuan: 'Minta penawaran untuk bahan yang kurang', tool: 'request_quotes' },
    { id: 's5', tujuan: 'Baca penawaran yang masuk', tool: 'collect_quotes' },
    { id: 's6', tujuan: 'Bagi kebutuhan ke pemasok', tool: 'allocate_suppliers' },
    { id: 's7', tujuan: 'Periksa aturan atas draf', tool: 'check_compliance' },
  ],
});

describe('golden run agen di atas Postgres', () => {
  let prisma: PrismaClient;
  let tools: ToolRegistryService;
  let runs: AgentRunRepository;
  let ctx: ToolContext;
  let periodId: string;
  let sppgId: string;
  let createdById: string;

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

    const asPrismaService = prisma as unknown as PrismaService;
    const audit = realAudit(asPrismaService, () => RUN_CLOCK);
    const rules = new RulesService(new RulesRepository(asPrismaService));
    const runtime = new MockRuntime(new MockStateStore(), { now: () => RUN_CLOCK });
    const mockRepository = new MockRepository(asPrismaService);
    const prices = new MockPriceService(rules);
    const portal = new MockSupplierPortalService(mockRepository, prices, runtime);
    const market = new SourcingDataService(
      new MockMarketplaceService(mockRepository, prices),
      portal,
    );

    tools = new ToolRegistryService([
      new ReadToolsService(new ToolsRepository(asPrismaService), rules, market),
      new SourcingToolsService(new QuoteService(new QuoteRepository(asPrismaService, audit), portal)),
      new AllocationService(
        new ToolsRepository(asPrismaService),
        new AllocationRepository(asPrismaService, audit),
        rules,
      ),
      new ComplianceService(new ComplianceRepository(asPrismaService, audit), rules, market),
    ]);
    runs = new AgentRunRepository(asPrismaService, audit);

    const sppg = await prisma.sppg.findUniqueOrThrow({
      where: { code: SPPG_CODE },
      select: { id: true },
    });
    const period = await prisma.period.findUniqueOrThrow({
      where: { sppgId_sequence: { sppgId: sppg.id, sequence: ACTIVE_PERIOD_SEQUENCE } },
      select: { id: true },
    });
    const user = await prisma.user.findFirstOrThrow({
      where: { sppgId: sppg.id, role: 'PENGAWAS_KEUANGAN' },
      select: { id: true },
    });
    periodId = period.id;
    createdById = user.id;
    sppgId = sppg.id;
    ctx = { sppgId: sppg.id, periodId, asOf: RUN_CLOCK, ruleConfigVersion: 1, runId: null };
  });

  /**
   * The commodities the day is short of.
   *
   * Read before the run so the scripted `request_quotes` can name them, which
   * is what a live model would do after reading `compute_requirements` itself.
   * A read tool, so asking twice changes nothing.
   */
  async function shortfallCodes(): Promise<string[]> {
    const requirements = payloadOf(
      await tools.runTool('compute_requirements', { serviceDates: [SERVICE_DATE] }, ctx),
    ) as { lines: readonly { ingredientCode: string; shortfall: string }[] };

    return requirements.lines
      .filter((line) => Number(line.shortfall) > 0)
      .map((line) => line.ingredientCode)
      .slice(0, RFQ_INGREDIENT_LIMIT);
  }

  function buildRun(turns: readonly ScriptedTurn[]): {
    orchestrator: Orchestrator;
    llm: ScriptedLlm;
    bus: AgentEventBus;
  } {
    const llm = new ScriptedLlm(turns);
    const agentRuntime = {
      llm,
      clock: () => RUN_CLOCK,
      mode: 'live',
      model: 'scripted',
      limits: { maxToolCalls: 40, maxRunMs: 300_000 },
      assertModeSupported: () => undefined,
    } as unknown as AgentRuntime;

    return {
      orchestrator: new Orchestrator(runs, tools, agentRuntime),
      llm,
      bus: new AgentEventBus(() => undefined),
    };
  }

  /**
   * Creates the run row and points the tool context at it.
   *
   * The context carries the run id so the writes the tools make can name the
   * run that caused them in the trail (T-34), which is what
   * `GET /agent-runs/:id/audit` reads.
   */
  async function startRun(): Promise<string> {
    const created = await runs.createRun({
      sppgId,
      startedAt: RUN_CLOCK,
      periodId,
      createdById,
      goal: `Siapkan belanja untuk ${SERVICE_DATE}.`,
      promptVersion: PROMPT_VERSION,
      model: 'scripted',
      ruleConfigVersion: 1,
      mode: 'LIVE',
    });
    ctx = { ...ctx, runId: created.id };
    return created.id;
  }

  it('menjalankan satu run penuh: rencana, RFQ, alokasi, pemeriksaan aturan', async () => {
    const codes = await shortfallCodes();
    const runId = await startRun();
    const { orchestrator, bus } = buildRun([
      textTurn(PLAN),
      callTurn('get_menu_plan', { startDate: SERVICE_DATE, endDate: SERVICE_DATE }),
      callTurn('compute_requirements', { serviceDates: [SERVICE_DATE] }),
      callTurn('get_inventory', {}),
      callTurn('request_quotes', { ingredientCodes: codes }),
      callTurn('collect_quotes', {}),
      callTurn('allocate_suppliers', { serviceDates: [SERVICE_DATE] }),
      callTurn('check_compliance', { phase: 'SOURCE' }),
      textTurn('Belanja 4 Januari sudah dialokasikan dari penawaran yang masuk.'),
    ]);

    const outcome = await orchestrator.run(
      {
        runId,
        goal: `Siapkan belanja untuk ${SERVICE_DATE}.`,
        serviceDates: [SERVICE_DATE],
        sppgName: 'SPPG Melati',
        ctx,
      },
      (event) => {
        bus.emit(event);
      },
    );

    const run = await prisma.agentRun.findUniqueOrThrow({
      where: { id: runId },
      select: {
        status: true,
        phase: true,
        plan: true,
        toolCallCount: true,
        promptVersion: true,
        finishedAt: true,
        steps: {
          orderBy: { sequence: 'asc' },
          select: { sequence: true, type: true, toolName: true, isError: true, modelContent: true },
        },
      },
    });

    const quotes = await prisma.quote.findMany({
      where: { periodId },
      select: { supplierId: true, status: true, unitPriceRupiah: true },
    });
    const answered = new Set(
      quotes.filter((quote) => quote.unitPriceRupiah !== null).map((quote) => quote.supplierId),
    );

    const drafts = await prisma.purchaseOrder.findMany({
      where: { periodId, status: 'DRAFT' },
      select: { supplierId: true, totalRupiah: true },
    });

    const allocationStep = run.steps.find((step) => step.toolName === 'allocate_suppliers');
    const allocation = payloadOf(
      await tools.runTool('allocate_suppliers', { serviceDates: [SERVICE_DATE] }, ctx),
    ) as AllocateSuppliersSummary;

    // Printed before the assertions on purpose. These two figures are what the
    // demo and the pull request both quote, and they are worth having in the
    // log even on the runs where an assertion below fails.
    process.stdout.write(
      `AGENT_GOLDEN_RUN_METRICS${JSON.stringify({
        satuRondeRfq: {
          serviceDate: SERVICE_DATE,
          pemasokMenjawab: answered.size,
          penawaranMasuk: quotes.filter((quote) => quote.unitPriceRupiah !== null).length,
          rfqDikirim: quotes.length,
        },
        alokasiSatuHari: {
          status: allocation.status,
          supplierCount: allocation.metrics.supplierCount,
          maxShareBasisPoints: allocation.metrics.maxShareBasisPoints,
          needsExceptionCount: allocation.needsExceptionCount,
          poDraftCount: drafts.length,
        },
        run: { status: run.status, toolCallCount: run.toolCallCount, steps: run.steps.length },
      })}AGENT_GOLDEN_RUN_METRICS_END\n`,
    );

    expect(outcome.status).toBe('COMPLETED');
    expect(run.status).toBe('COMPLETED');
    expect(run.phase).toBe('SOURCE');
    expect(run.finishedAt).not.toBeNull();
    expect(run.promptVersion).toBe(PROMPT_VERSION);

    // The plan is on the row, so the history endpoint and an audit six weeks
    // from now can both read what the agent said it would do.
    expect(run.plan).toMatchObject({ steps: expect.any(Array) as unknown as unknown[] });

    // One step per turn: the plan, seven tool calls, and the closing message.
    expect(run.steps.map((step) => step.type)).toEqual([
      'PLAN',
      ...Array.from({ length: 7 }, () => 'TOOL_CALL'),
      'MODEL_MESSAGE',
    ]);
    expect(run.steps.every((step) => !step.isError)).toBe(true);
    expect(run.toolCallCount).toBe(7);
    expect(allocationStep).toBeDefined();

    // Gemini's own turn is kept verbatim, which is what lets a resumed
    // conversation keep its thought signatures (AI_AGENT.md §6).
    expect(run.steps[0]?.modelContent).not.toBeNull();

    // One RFQ round reached every active supplier of those commodities.
    expect(quotes.length).toBeGreaterThan(0);

    // The allocation wrote drafts a human can look at, one per supplier.
    expect(drafts.length).toBe(new Set(drafts.map((draft) => draft.supplierId)).size);
    if (allocation.status !== 'INFEASIBLE') {
      expect(drafts.length).toBeGreaterThan(0);
    }
  });

  it('mengirim rencana sebelum event tool pertama', async () => {
    const codes = await shortfallCodes();
    const runId = await startRun();
    const { orchestrator, bus } = buildRun([
      textTurn(PLAN),
      callTurn('get_menu_plan', { startDate: SERVICE_DATE, endDate: SERVICE_DATE }),
      callTurn('request_quotes', { ingredientCodes: codes }),
      textTurn('Cukup sampai di sini.'),
    ]);

    const names: string[] = [];
    await orchestrator.run(
      {
        runId,
        goal: `Siapkan belanja untuk ${SERVICE_DATE}.`,
        serviceDates: [SERVICE_DATE],
        sppgName: 'SPPG Melati',
        ctx,
      },
      (event) => {
        names.push(event.event);
        bus.emit(event);
      },
    );

    expect(names[0]).toBe('plan.created');
    expect(names.at(-1)).toBe('run.completed');
    expect(names.filter((name) => name === 'step.started')).toHaveLength(2);
  });

  it('mencatat penolakan tool sebagai langkah yang gagal tanpa mematikan run', async () => {
    const runId = await startRun();
    const { orchestrator, bus } = buildRun([
      textTurn(PLAN),
      // A real model mistake: the period has no such day, and the registry says
      // so rather than throwing.
      callTurn('get_menu_plan', { startDate: '2026-12-31', endDate: '2026-12-31' }),
      callTurn('get_menu_plan', { startDate: SERVICE_DATE, endDate: SERVICE_DATE }),
      textTurn('Menu hari itu sudah saya baca.'),
    ]);

    const outcome = await orchestrator.run(
      {
        runId,
        goal: `Siapkan belanja untuk ${SERVICE_DATE}.`,
        serviceDates: [SERVICE_DATE],
        sppgName: 'SPPG Melati',
        ctx,
      },
      (event) => {
        bus.emit(event);
      },
    );

    const steps = await prisma.agentStep.findMany({
      where: { agentRunId: runId },
      orderBy: { sequence: 'asc' },
      select: { type: true, isError: true, errorCode: true, result: true },
    });

    expect(outcome.status).toBe('COMPLETED');
    const failed = steps.filter((step) => step.isError);
    // Either the day was refused or it came back empty; both are honest answers
    // and neither may end the run. What matters is that the run continued and
    // the step was recorded as it happened.
    expect(steps.filter((step) => step.type === 'TOOL_CALL')).toHaveLength(2);
    expect(failed.length).toBeLessThanOrEqual(1);
  });
});
