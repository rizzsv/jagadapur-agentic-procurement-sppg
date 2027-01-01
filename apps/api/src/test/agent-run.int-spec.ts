import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { afterAll, beforeAll, beforeEach, describe, expect, it } from '@jest/globals';

import {
  normaliseGoldenEvents,
  parseGoldenRunFixture,
  parsePortionGroups,
  parseRupiah,
  PurchaseOrderLinesSchema,
  type AgentEvent,
  type AllocateSuppliersSummary,
  type GoldenRunFrame,
  type ToolName,
} from '@dapurjaga/shared';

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
import { ApprovalService } from '../modules/approval/application/approval.service.js';
import { ApprovalSupport } from '../modules/approval/application/approval-support.js';
import { ApprovalToolsService } from '../modules/approval/application/approval-tools.service.js';
import {
  ApprovalPayloadRegistry,
  G1PayloadBuilder,
} from '../modules/approval/application/payload-builder.js';
import { ApprovalRepository } from '../modules/approval/infrastructure/approval.repository.js';
import { ApprovalSourceRepository } from '../modules/approval/infrastructure/approval-source.repository.js';
import { AgentHistoryReader } from '../modules/agent/application/agent-history.reader.js';
import { Orchestrator } from '../modules/agent/application/orchestrator.js';
import type { AuditService } from '../modules/audit/application/audit.service.js';
import { realAudit } from '../modules/audit/test-doubles.js';
import { AgentEventBus } from '../modules/agent/infrastructure/agent-event.bus.js';
import { rebuildConversation } from '../modules/agent/domain/resume.js';
import {
  estimateRequestTokens,
  MAX_ESTIMATED_TURN_TOKENS,
} from '../modules/agent/domain/token-estimate.js';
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

/**
 * The committed stream fixture, read off disk.
 *
 * Read rather than imported so a missing or malformed file fails inside the
 * test with the path in the message, instead of at module load before any test
 * name has been printed.
 */
function readGoldenRunFixture(): GoldenRunFrame[] {
  const path = fileURLToPath(
    new URL('../../../../packages/shared/fixtures/agent-run-golden.events.json', import.meta.url),
  );
  return parseGoldenRunFixture(JSON.parse(readFileSync(path, 'utf8')) as unknown);
}
const RUN_CLOCK = new Date('2027-01-04T03:00:00.000Z');
const GOAL = 'Siapkan belanja untuk 4 Januari 2027.';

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

/** Prints the estimated size of every turn, and hands it back to assert on. */
function reportTurnTokens(label: string, llm: ScriptedLlm): number[] {
  const tokens = llm.requests.map((request) => estimateRequestTokens(request));
  process.stdout.write(`TURN_TOKENS ${label} ${JSON.stringify(tokens)}\n`);
  return tokens;
}

/** A model that keeps closing the run: two reminders, then the loop stops it. */
const GIVE_UP: readonly ScriptedTurn[] = [
  textTurn('Selesai.'),
  textTurn('Selesai.'),
  textTurn('Selesai.'),
];

const PLAN = JSON.stringify({
  steps: [
    { id: 's1', tujuan: 'Lihat menu 4 Januari 2027', tool: 'get_menu_plan' },
    { id: 's2', tujuan: 'Hitung kebutuhan bahan hari itu', tool: 'compute_requirements' },
    { id: 's3', tujuan: 'Kurangi dengan stok yang ada', tool: 'get_inventory' },
    { id: 's4', tujuan: 'Minta penawaran untuk bahan yang kurang', tool: 'request_quotes' },
    { id: 's5', tujuan: 'Baca penawaran yang masuk', tool: 'collect_quotes' },
    { id: 's6', tujuan: 'Bagi kebutuhan ke pemasok', tool: 'allocate_suppliers' },
    { id: 's7', tujuan: 'Periksa aturan atas draf', tool: 'check_compliance' },
    { id: 's8', tujuan: 'Minta persetujuan G1 sebelum PO dikirim', tool: 'request_approval' },
  ],
});

describe('golden run agen di atas Postgres', () => {
  let prisma: PrismaClient;
  let rules: RulesService;
  let tools: ToolRegistryService;
  let runs: AgentRunRepository;
  let ctx: ToolContext;
  let periodId: string;
  let sppgId: string;
  let createdById: string;
  let audit: AuditService;
  let history: AgentHistoryReader;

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
    audit = realAudit(asPrismaService, () => RUN_CLOCK);
    rules = new RulesService(new RulesRepository(asPrismaService));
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
      new SourcingToolsService(
        new QuoteService(new QuoteRepository(asPrismaService, audit), portal),
      ),
      new AllocationService(
        new ToolsRepository(asPrismaService),
        new AllocationRepository(asPrismaService, audit),
        rules,
      ),
      new ComplianceService(new ComplianceRepository(asPrismaService, audit), rules, market),
      // The gate's own tool, wired exactly as `ToolsModule` wires it: the
      // golden run ends by asking for G1, so `request_approval` has to be in
      // the registry the run is given (T-38).
      approvalTools(asPrismaService, audit),
    ]);
    runs = new AgentRunRepository(asPrismaService, audit);
    history = new AgentHistoryReader(runs, audit);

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
   * The approval module, assembled by hand for this run.
   *
   * No Nest container here: the golden run builds its collaborators directly,
   * and the gate is no different. The clock is the run's clock, so the
   * approval's twelve hours are counted from 4 January and not from today.
   */
  function approvalTools(
    asPrismaService: PrismaService,
    auditService: AuditService,
  ): ApprovalToolsService {
    const approvalRepo = new ApprovalRepository(asPrismaService, auditService);
    const source = new ApprovalSourceRepository(asPrismaService);
    const payloads = new ApprovalPayloadRegistry({ G1: new G1PayloadBuilder(source) });
    const support = new ApprovalSupport(
      payloads,
      new AgentEventBus(() => undefined),
      () => RUN_CLOCK,
    );
    return new ApprovalToolsService(new ApprovalService(approvalRepo, source, support));
  }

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
      maxRepairRounds: 2,
      pulse: { lostMs: () => 0 },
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
      createdByRole: 'PENGAWAS_KEUANGAN',
      goal: `Siapkan belanja untuk ${SERVICE_DATE}.`,
      serviceDates: [SERVICE_DATE],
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
    const { orchestrator, bus, llm } = buildRun([
      textTurn(PLAN),
      callTurn('get_menu_plan', { startDate: SERVICE_DATE, endDate: SERVICE_DATE }),
      callTurn('compute_requirements', { serviceDates: [SERVICE_DATE] }),
      callTurn('get_inventory', {}),
      callTurn('request_quotes', { ingredientCodes: codes }),
      callTurn('collect_quotes', {}),
      callTurn('allocate_suppliers', { serviceDates: [SERVICE_DATE] }),
      callTurn('check_compliance', { phase: 'SOURCE' }),
      // Where the golden run now ends (T-38). The agent does not get to send
      // anything: it asks, the run pauses at `WAITING_APPROVAL`, and a human
      // decides. A script with a closing summary after this would be testing a
      // loop that keeps talking past its own gate.
      callTurn('request_approval', {
        gate: 'G1',
        reason: 'Draf PO 4 Januari sudah lolos pemeriksaan aturan dan siap dikirim.',
      }),
    ]);

    // Every event the stream would have sent, in order. Collected here rather
    // than read back from the database because the stream is the contract the
    // panel is built on, and the bus is where it is decided (KAN-23).
    const streamed: AgentEvent[] = [];

    const outcome = await orchestrator.run(
      {
        runId,
        goal: `Siapkan belanja untuk ${SERVICE_DATE}.`,
        serviceDates: [SERVICE_DATE],
        sppgName: 'SPPG Melati',
        ctx,
      },
      (event) => {
        streamed.push(event);
        bus.emit(event);
      },
    );

    // The fixture Jonathan builds T-35 against (KAN-23), locked.
    //
    // Printed before it is compared, so a mismatch hands over the new file in
    // the CI log instead of only reporting that two long arrays differ.
    // Regenerating is then a copy, and the diff is what somebody has to explain.
    //
    // Compared without the flag on the trap quote: the fixture is the panel's
    // recording of the shopping, and the flag has a test of its own (T-55).
    const flags = streamed.filter((event) => event.event === 'untrusted.flagged');
    const goldenFrames = normaliseGoldenEvents(
      streamed.filter((event) => event.event !== 'untrusted.flagged'),
    );
    process.stdout.write(
      `AGENT_GOLDEN_RUN_EVENTS${JSON.stringify(goldenFrames, null, 2)}AGENT_GOLDEN_RUN_EVENTS_END\n`,
    );
    expect(goldenFrames).toStrictEqual(readGoldenRunFixture());
    expect(flags).toMatchObject([{ source: 'SUP-JEBAKAN-01', kind: 'supplier_note' }]);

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

    const auditEvents = await prisma.auditEvent.findMany({
      where: { sppgId },
      orderBy: { seq: 'asc' },
      select: { seq: true, action: true, runId: true, data: true },
    });
    const verification = await audit.verifyActive();

    const allocationStep = run.steps.find((step) => step.toolName === 'allocate_suppliers');
    const allocation = payloadOf(
      await tools.runTool('allocate_suppliers', { serviceDates: [SERVICE_DATE] }, ctx),
    ) as AllocateSuppliersSummary;

    // R5's own arithmetic, for the CI log (KAN-19).
    //
    // The run's `check_compliance` happened inside the orchestrator and only
    // its verdict reaches the trail, so the facts behind R5 — portions per
    // group, the budget, the spend compared — are invisible from outside. The
    // rule is a pure function of drafts that no longer change, so asking again
    // here gets the same answer the run got, with the facts attached.
    const r5Findings = (
      payloadOf(await tools.runTool('check_compliance', { phase: 'SOURCE' }, ctx)) as {
        findings: readonly { rule: string; outcome: string; code: string; facts: unknown }[];
      }
    ).findings.filter((finding) => finding.rule === 'R5');

    // The same arithmetic from the data R5 reads, which is the part that has to
    // appear in the log whether R5 passes or fails.
    //
    // `check_compliance` returns only the non-PASS results by design (a hundred
    // lines of "within budget" is the table dump AI_AGENT.md §4 forbids), so
    // `r5Findings` above is empty exactly when R5 passes — and a report that
    // goes quiet on success cannot show that the fix worked. These figures come
    // from the menu row and the draft lines directly, so they are printed
    // either way and can be checked against the rule's own facts when there is
    // a finding.
    const menuDay = await prisma.menuPlan.findFirstOrThrow({
      where: { serviceDate: new Date(`${SERVICE_DATE}T00:00:00.000Z`) },
      select: { portions: true, portionGroups: true },
    });
    const r5Groups = parsePortionGroups(menuDay.portionGroups, {
      portions: menuDay.portions,
      maxPortionsPerDay: menuDay.portions,
    });
    // From `RuleConfig`, not from two literals here: the budget per portion is
    // versioned data (ADR-008), and a copy in the test would keep reporting
    // Rp8.000 after somebody published a version that says otherwise.
    const r5Params = await rules.getByVersion(ctx.ruleConfigVersion);
    const r5BudgetRupiah = r5Groups.reduce(
      (sum, group) =>
        sum + r5Params.params.ingredientBudgetPerPortion[group.groupCode] * BigInt(group.portions),
      0n,
    );
    const r5SpendRupiah = (
      await prisma.purchaseOrder.findMany({
        where: { periodId, status: 'DRAFT' },
        select: { lines: true },
      })
    )
      .flatMap((draft) => PurchaseOrderLinesSchema.parse(draft.lines))
      .filter((line) => line.serviceDate === SERVICE_DATE)
      .reduce((sum, line) => sum + parseRupiah(line.lineTotalRupiah), 0n);

    const complianceData =
      (auditEvents.find((event) => event.action === 'COMPLIANCE_CHECKED')?.data as {
        verdict?: string;
        failedRules?: readonly string[];
        resultCount?: number;
      } | null) ?? null;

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
        // Read back off the trail rather than from the tool: the run's own
        // `check_compliance` happened inside the orchestrator, and the verdict
        // the trail recorded is the one that actually governed the run.
        kepatuhan: complianceData,
        r5: {
          porsiPerKelompok: Object.fromEntries(
            r5Groups.map((group) => [group.groupCode, group.portions]),
          ),
          paguRupiah: r5BudgetRupiah.toString(),
          belanjaBahanRupiah: r5SpendRupiah.toString(),
          selisihRupiah: (r5BudgetRupiah - r5SpendRupiah).toString(),
          status: r5Findings[0]?.outcome ?? 'PASS',
          temuan: r5Findings,
        },
        jejakAudit: {
          auditEventCount: auditEvents.length,
          agentStepCount: run.steps.length,
          verify: {
            valid: verification.valid,
            eventCount: verification.eventCount,
            lastSeq: verification.lastSeq,
            brokenAtSeq: verification.brokenAtSeq,
          },
          actions: auditEvents.map((event) => event.action),
        },
      })}AGENT_GOLDEN_RUN_METRICS_END\n`,
    );

    // Every request the run made, measured against Gemini's own rules.
    //
    // Printed before it is asserted: the first time this ran it listed the
    // violations that killed the live run, and a log that only says "expected
    // 0, got 2" would have sent somebody back to reproduce it by hand.
    process.stdout.write(
      `TURN_SEQUENCE${JSON.stringify(llm.violations, null, 2)}TURN_SEQUENCE_END\n`,
    );
    expect(llm.violations).toEqual([]);

    // What each turn would have cost, since every turn resends the whole
    // conversation and the quota is counted per minute (KAN-43 decision 2).
    expect(Math.max(...reportTurnTokens('hari', llm))).toBeLessThanOrEqual(
      MAX_ESTIMATED_TURN_TOKENS,
    );

    expect(outcome.status).toBe('WAITING_APPROVAL');
    expect(run.status).toBe('WAITING_APPROVAL');
    expect(run.phase).toBe('SOURCE');
    // Not finished: a paused run has not ended, and stamping `finishedAt` here
    // would make every "how long did the agent take" figure include however
    // long a human took to read the card.
    expect(run.finishedAt).toBeNull();
    expect(run.promptVersion).toBe(PROMPT_VERSION);

    // The plan is on the row, so the history endpoint and an audit six weeks
    // from now can both read what the agent said it would do.
    expect(run.plan).toMatchObject({ steps: expect.any(Array) as unknown as unknown[] });

    // One step per turn: the plan and eight tool calls. No closing message —
    // the run stopped at the gate rather than summing itself up.
    expect(run.steps.map((step) => step.type)).toEqual([
      'PLAN',
      ...Array.from({ length: 8 }, () => 'TOOL_CALL'),
    ]);
    expect(run.steps.every((step) => !step.isError)).toBe(true);
    expect(run.toolCallCount).toBe(8);
    expect(allocationStep).toBeDefined();

    // Gemini's own turn is kept verbatim, which is what lets a resumed
    // conversation keep its thought signatures (AI_AGENT.md §6). Every turn,
    // not only the plan: a run that pauses on an approval is replayed from
    // these rows, and a tool call rebuilt from its arguments is rejected with a
    // 400 on exactly that path (T-38).
    expect(run.steps.every((step) => step.modelContent !== null)).toBe(true);

    // One RFQ round reached every active supplier of those commodities.
    expect(quotes.length).toBeGreaterThan(0);

    // --- KAN-12: the demo has to work from ONE round ---------------------
    //
    // These four were a report before they were an assertion, and that is
    // exactly how the demo risk survived as long as it did: the run printed
    // `INFEASIBLE` into the CI log every time and nothing failed. A target
    // nobody asserts is a target nobody keeps.
    //
    // Sixteen rather than R2's fifteen: the floor is what the rule needs, one
    // above it is what a single unlucky refusal needs. Per-date coverage over
    // the whole period lives in `rfq-coverage.int-spec.ts`; this is the one
    // date the whole run is narrated from.
    expect(answered.size).toBeGreaterThanOrEqual(16);
    expect(allocation.status).not.toBe('INFEASIBLE');
    expect(allocation.metrics.supplierCount).toBeGreaterThanOrEqual(15);
    expect(Number(allocation.metrics.maxShareBasisPoints)).toBeLessThanOrEqual(2_000);

    // The allocation wrote drafts a human can look at, one per supplier.
    expect(drafts.length).toBe(new Set(drafts.map((draft) => draft.supplierId)).size);
    expect(drafts.length).toBeGreaterThan(0);

    // --- T-34: the trail the run left behind ---------------------------

    const actions = auditEvents.map((event) => event.action);

    // Every action the run is required to record (decision 7). Asserted by
    // membership and relative order rather than as an exact list, because the
    // RFQ round writes one event per supplier and that count is the mock's
    // business, not this test's.
    expect(actions[0]).toBe('AGENT_RUN_STARTED');
    expect(actions[1]).toBe('AGENT_PLAN_CREATED');
    // The gate is opened *inside* the tool handler, and the orchestrator writes
    // the step's own `AGENT_TOOL_CALLED` after the tool returns — so the trail
    // ends with the request and then the call that made it, in that order. No
    // closing action at all: the run has not finished, it is waiting.
    expect(actions.at(-1)).toBe('AGENT_TOOL_CALLED');
    expect(actions.at(-2)).toBe('APPROVAL_REQUESTED');
    expect(actions).not.toContain('AGENT_RUN_COMPLETED');
    for (const action of ['RFQ_DISPATCHED', 'PO_DRAFTS_CREATED', 'COMPLIANCE_CHECKED'] as const) {
      expect(actions).toContain(action);
    }

    // One `AGENT_TOOL_CALLED` per tool call, no more and no fewer.
    expect(actions.filter((action) => action === 'AGENT_TOOL_CALLED')).toHaveLength(
      run.toolCallCount,
    );

    // A tool's own write is recorded before the step that made it, because the
    // step row is written once the tool has answered. The order is the truth
    // about when each thing happened, so it is asserted as it is.
    const rfqAt = actions.indexOf('RFQ_DISPATCHED');
    const draftsAt = actions.indexOf('PO_DRAFTS_CREATED');
    expect(rfqAt).toBeGreaterThan(actions.indexOf('AGENT_PLAN_CREATED'));
    expect(draftsAt).toBeGreaterThan(rfqAt);
    expect(actions.indexOf('COMPLIANCE_CHECKED')).toBeGreaterThan(draftsAt);

    // Every event of this run names it, which is what the history endpoint
    // filters on.
    expect(auditEvents.every((event) => event.runId === runId)).toBe(true);

    // The numbers are 1..N with no gap, and the chain holds.
    expect(auditEvents.map((event) => event.seq)).toEqual(
      Array.from({ length: auditEvents.length }, (_value, index) => index + 1),
    );
    expect(verification.valid).toBe(true);
    expect(verification.eventCount).toBe(auditEvents.length);
    expect(verification.brokenAtSeq).toBeNull();

    // Nothing that must never reach the trail reached it (decision 6).
    const payloads = JSON.stringify(auditEvents.map((event) => event.data));
    for (const forbidden of [
      'rekening',
      'bankAccount',
      // Google API keys all start this way; a leaked one would be visible here.
      'AIza',
      'thoughtSignature',
      'supplierNote',
    ]) {
      expect(payloads).not.toContain(forbidden);
    }

    // No run of eight or more digits anywhere, which is what a bank account
    // number looks like. Three things the trail legitimately holds are that
    // long, so each is taken out first and checked by name: a sha256 digest, a
    // rupiah total written as a string (BACKEND.md §2.4), and a cuid.
    //
    // The cuid is the one that was missing, and it made this assertion flaky
    // rather than wrong: ids are generated per run, and roughly one run in a
    // handful produced one like `cmxvjtgo70021952v2f7m2bl6`, whose `70021952`
    // is eight consecutive digits. A green build then depended on the random
    // ids landing kindly. A cuid is not an account number — it starts with a
    // letter and is mostly letters — so stripping cuid-shaped tokens narrows
    // the search to what it was always meant to catch: a bare run of digits.
    const withoutKnownLongValues = payloads
      .replace(/[0-9a-f]{64}/g, '')
      .replace(/"totalRupiah":"\d+"/g, '')
      .replace(/\b[a-z][a-z0-9]{20,}\b/g, '');
    expect(withoutKnownLongValues).not.toMatch(/\d{8,}/);

    // The supplier's own words stay out, Minyakita scenario included.
    expect(payloads.toLowerCase()).not.toContain('minyakita');
  });

  it('memutar ulang golden run dari fixture tanpa giliran di atas batas token', async () => {
    const frames = readGoldenRunFixture().map((frame) => frame.data);
    const plan = frames.flatMap((event) => (event.event === 'plan.created' ? [event.plan] : []));
    const byDate = { serviceDates: [SERVICE_DATE] };
    // The fixture records which tools ran, in order; the arguments are the ones
    // a model sends for one day.
    const args: Partial<Record<ToolName, unknown>> = {
      get_menu_plan: { startDate: SERVICE_DATE, endDate: SERVICE_DATE },
      compute_requirements: byDate,
      request_quotes: { ingredientCodes: await shortfallCodes() },
      allocate_suppliers: byDate,
      check_compliance: { phase: 'SOURCE' },
      request_approval: { gate: 'G1', reason: 'Draf PO sudah lolos aturan.' },
    };
    const calls = frames.flatMap((event) =>
      event.event === 'step.started' ? [callTurn(event.toolName, args[event.toolName] ?? {})] : [],
    );
    expect(calls).toHaveLength(8);
    const runId = await startRun();
    const { orchestrator, llm } = buildRun([textTurn(JSON.stringify(plan[0])), ...calls]);

    const outcome = await orchestrator.run(
      // No dates in the request, as `agent:smoke` starts it.
      { runId, goal: GOAL, serviceDates: [], sppgName: 'SPPG Melati', ctx },
      () => undefined,
    );

    expect(outcome.status).toBe('WAITING_APPROVAL');
    const drafts = await prisma.purchaseOrder.findMany({ where: { periodId, status: 'DRAFT' } });
    expect(drafts).toHaveLength(15);
    expect(drafts.reduce((sum, draft) => sum + draft.totalRupiah, 0n)).toBe(25_776_112n);

    const tokens = reportTurnTokens('fixture', llm);
    expect(tokens).toHaveLength(9);
    expect(Math.max(...tokens)).toBeLessThanOrEqual(MAX_ESTIMATED_TURN_TOKENS);

    // The row still holds everything the digest left out.
    const menu = (await runs.findStepsForResume(runId)).find(
      (step) => step.toolName === 'get_menu_plan',
    );
    expect(JSON.stringify(menu?.result)).toContain('gramsPerPortion');
    expect(JSON.stringify(llm.requests.at(-1)?.contents)).not.toContain('gramsPerPortion');
  });

  it('tetap satu hari sampai G1 walau model mengosongkan tanggal, seperti run live 26 Desember', async () => {
    // Run cmy3ygm5s00006qt20l9c7j60, call for call: the day is right until
    // `allocate_suppliers {}`, and then the menu and the requirements are read
    // again without a date. It bought ten days for Rp531.969.126 and stopped at
    // R1 on BERAS-PREMIUM.
    const codes = await shortfallCodes();
    const runId = await startRun();
    const { orchestrator, llm } = buildRun([
      textTurn(PLAN),
      callTurn('get_menu_plan', { startDate: SERVICE_DATE, endDate: SERVICE_DATE }),
      callTurn('compute_requirements', { serviceDates: [SERVICE_DATE] }),
      callTurn('get_inventory', {}),
      callTurn('request_quotes', { ingredientCodes: codes }),
      callTurn('collect_quotes', {}),
      callTurn('allocate_suppliers', {}),
      callTurn('get_menu_plan', {}),
      callTurn('compute_requirements', {}),
      callTurn('allocate_suppliers', {}),
      callTurn('check_compliance', { phase: 'SOURCE' }),
      callTurn('request_approval', { gate: 'G1', reason: 'Draf PO sudah lolos aturan.' }),
    ]);

    const outcome = await orchestrator.run(
      // No dates in the request, as `agent:smoke` starts it.
      { runId, goal: GOAL, serviceDates: [], sppgName: 'SPPG Melati', ctx },
      () => undefined,
    );

    expect(outcome.status).toBe('WAITING_APPROVAL');
    const drafts = await prisma.purchaseOrder.findMany({ where: { periodId, status: 'DRAFT' } });
    expect(drafts).toHaveLength(15);
    expect(drafts.reduce((sum, draft) => sum + draft.totalRupiah, 0n)).toBe(25_776_112n);
    const lines = drafts.flatMap((draft) => PurchaseOrderLinesSchema.parse(draft.lines));
    expect(new Set(lines.map((line) => line.serviceDate))).toEqual(new Set([SERVICE_DATE]));
    expect(llm.violations).toEqual([]);

    const steps = await prisma.agentStep.findMany({
      where: { agentRunId: runId, type: 'TOOL_CALL' },
      orderBy: { sequence: 'asc' },
      select: { toolName: true, args: true, isError: true, result: true },
    });
    expect(steps.every((step) => !step.isError)).toBe(true);
    const argsOf = (tool: ToolName): unknown[] =>
      steps.filter((step) => step.toolName === tool).map((step) => step.args);
    const byDate = { serviceDates: [SERVICE_DATE] };
    const range = { startDate: SERVICE_DATE, endDate: SERVICE_DATE };
    expect(argsOf('get_menu_plan')).toEqual([range, range]);
    expect(argsOf('compute_requirements')).toEqual([byDate, byDate]);
    expect(argsOf('allocate_suppliers')).toEqual([byDate, byDate]);
    // The second look at the requirements answers for the same day.
    const [first, second] = steps.filter((step) => step.toolName === 'compute_requirements');
    expect(second?.result).toEqual(first?.result);
  });

  it('menjaga ukuran giliran walau belanjanya satu periode penuh', async () => {
    // The live run of 25 December: no service date given, so every tool answers
    // for ten days, and the rules fail so the model goes round once more. It
    // reached 55.026 input tokens a turn and died on the per-minute quota.
    const requirements = payloadOf(await tools.runTool('compute_requirements', {}, ctx)) as {
      lines: readonly { ingredientCode: string; shortfall: string }[];
    };
    const codes = requirements.lines
      .filter((line) => Number(line.shortfall) > 0)
      .map((line) => line.ingredientCode);
    const runId = await startRun();
    const { orchestrator, llm } = buildRun([
      textTurn(PLAN),
      callTurn('get_menu_plan', {}),
      callTurn('compute_requirements', {}),
      callTurn('get_inventory', {}),
      callTurn('request_quotes', { ingredientCodes: codes.slice(0, RFQ_INGREDIENT_LIMIT) }),
      callTurn('request_quotes', { ingredientCodes: codes.slice(RFQ_INGREDIENT_LIMIT) }),
      callTurn('collect_quotes', {}),
      callTurn('allocate_suppliers', {}),
      callTurn('check_compliance', { phase: 'SOURCE' }),
      callTurn('search_catalog', { query: 'a' }),
      callTurn('list_suppliers', {}),
      callTurn('collect_quotes', {}),
      callTurn('allocate_suppliers', {}),
      callTurn('check_compliance', { phase: 'SOURCE' }),
      ...GIVE_UP,
    ]);

    await orchestrator.run(
      {
        runId,
        goal: 'Siapkan belanja satu periode.',
        serviceDates: [],
        sppgName: 'SPPG Melati',
        ctx,
      },
      () => undefined,
    );

    expect(llm.violations).toEqual([]);
    expect(Math.max(...reportTurnTokens('periode', llm))).toBeLessThanOrEqual(
      MAX_ESTIMATED_TURN_TOKENS,
    );

    // Only the conversation is shortened: the row keeps the tool's whole answer.
    const stored = await runs.findStepsForResume(runId);
    const checked = stored.find((step) => step.toolName === 'compute_requirements');
    expect(checked?.result).toMatchObject({ ok: true, hasil: { lines: requirements.lines } });

    // And a resume, reading those rows back through jsonb, rebuilds exactly the
    // conversation the model took part in.
    const lastSeen = llm.requests.at(-1)?.contents ?? [];
    const { history: replayed } = rebuildConversation(stored);
    expect(replayed.slice(0, lastSeen.length)).toEqual(lastSeen);
  });

  it('melayani /agent-runs/:id/steps dan /agent-runs/:id/audit sesuai skema', async () => {
    const codes = await shortfallCodes();
    const runId = await startRun();
    const { orchestrator, bus } = buildRun([
      textTurn(PLAN),
      callTurn('get_menu_plan', { startDate: SERVICE_DATE, endDate: SERVICE_DATE }),
      callTurn('request_quotes', { ingredientCodes: codes }),
      callTurn('allocate_suppliers', { serviceDates: [SERVICE_DATE] }),
      callTurn('check_compliance', { phase: 'SOURCE' }),
      ...GIVE_UP,
    ]);

    await orchestrator.run(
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

    // Both calls parse their response against the shared Zod schema, so a
    // schema drift is a failure here rather than a surprise in the web app.
    const steps = await history.findSteps(runId);
    const trail = await history.findAudit(runId);

    expect(steps.runId).toBe(runId);
    expect(steps.steps.map((step) => step.sequence)).toEqual(
      Array.from({ length: steps.steps.length }, (_value, index) => index),
    );
    const requestQuotesStep = steps.steps.find((step) => step.toolName === 'request_quotes');
    expect(requestQuotesStep?.args).toMatchObject({ ingredientCodes: expect.any(Array) });
    expect(requestQuotesStep?.model).toBe('scripted');

    // The replay endpoint must never serve Gemini's own turn.
    expect(JSON.stringify(steps)).not.toContain('thoughtSignature');

    expect(trail.runId).toBe(runId);
    expect(trail.events.map((event) => event.action)).toContain('AGENT_TOOL_CALLED');
    expect(trail.events.every((event) => event.hash.length === 64)).toBe(true);
    // The chain runs through this run's events in the order they were written.
    expect(trail.events.map((event) => event.seq)).toEqual(
      [...trail.events.map((event) => event.seq)].sort((left, right) => left - right),
    );

    const verification = await audit.verifyActive();
    expect(verification.valid).toBe(true);
  });

  it('tidak melayani riwayat untuk run yang tidak ada', async () => {
    // Asserted on the error body rather than on `message`: Nest's own message
    // for an exception built from an object is the generic "Not Found
    // Exception", and the code is what a client actually reads.
    for (const read of [
      async () => history.findSteps('run-yang-tidak-ada'),
      async () => history.findAudit('run-yang-tidak-ada'),
    ]) {
      await expect(read()).rejects.toMatchObject({
        status: 404,
        response: { error: { code: 'AGENT_RUN_NOT_FOUND' } },
      });
    }
  });

  it('mengirim rencana sebelum event tool pertama', async () => {
    const codes = await shortfallCodes();
    const runId = await startRun();
    const { orchestrator, bus } = buildRun([
      textTurn(PLAN),
      callTurn('get_menu_plan', { startDate: SERVICE_DATE, endDate: SERVICE_DATE }),
      callTurn('request_quotes', { ingredientCodes: codes }),
      ...GIVE_UP,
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
    expect(names.at(-1)).toBe('run.stopped');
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
      ...GIVE_UP,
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

    expect(outcome.status).toBe('STOPPED');
    const failed = steps.filter((step) => step.isError);
    // Either the day was refused or it came back empty; both are honest answers
    // and neither may end the run. What matters is that the run continued and
    // the step was recorded as it happened.
    expect(steps.filter((step) => step.type === 'TOOL_CALL')).toHaveLength(2);
    expect(failed.length).toBeLessThanOrEqual(1);
  });

  it('berhenti RULE_FAILED dengan aturan dan bahan dari check_compliance yang asli', async () => {
    const codes = await shortfallCodes();
    const runId = await startRun();
    payloadOf(await tools.runTool('request_quotes', { ingredientCodes: codes }, ctx));
    // Every offer far above its reference price: no reallocation can repair it.
    await prisma.$executeRaw`UPDATE "Quote" SET "unitPriceRupiah" = "unitPriceRupiah" * 10`;
    const repair = [
      callTurn('allocate_suppliers', { serviceDates: [SERVICE_DATE] }),
      callTurn('check_compliance', { phase: 'SOURCE' }),
    ];
    const { orchestrator, llm } = buildRun([textTurn(PLAN), ...repair, ...repair, ...repair]);
    const events: AgentEvent[] = [];

    const outcome = await orchestrator.run(
      {
        runId,
        goal: `Siapkan belanja untuk ${SERVICE_DATE}.`,
        serviceDates: [SERVICE_DATE],
        sppgName: 'SPPG Melati',
        ctx,
      },
      (event) => {
        events.push(event);
      },
    );

    expect(llm.violations).toEqual([]);
    expect(outcome.status).toBe('STOPPED');
    expect(outcome.summary).toMatch(/R1 di \d+ bahan: [A-Z-]+/u);
    expect(events.at(-1)).toMatchObject({
      event: 'run.stopped',
      reasonCode: 'RULE_FAILED',
      reason: outcome.summary,
    });
    expect(await prisma.agentRun.findUniqueOrThrow({ where: { id: runId } })).toMatchObject({
      status: 'STOPPED',
      errorCode: 'RULE_FAILED',
      stoppedReason: outcome.summary,
    });
  });
});
