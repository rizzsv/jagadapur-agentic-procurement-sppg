/**
 * The approval gate over a real Postgres (T-38, KAN-26).
 *
 * The claims in this file cannot be made anywhere else. "Used exactly once"
 * is a statement about two transactions racing. "The payload still hashes the
 * same" is a statement about rows that may have changed since. "The run paused"
 * is a statement about a status column. A unit test can prove the rules; only
 * this can prove they were wired to the thing that acts.
 *
 * The model is scripted throughout. CI never calls Gemini (AI_AGENT.md §6).
 */

import { afterAll, beforeAll, beforeEach, describe, expect, it } from '@jest/globals';
import { z } from 'zod';
import {
  ApprovalPayloadSchema,
  G2ApprovalPayloadSchema,
  ComplianceSummarySchema,
  PurchaseOrderLinesSchema,
} from '@dapurjaga/shared';
import { hashPayload } from '../../common/hashing/payload-hash.js';
import {
  G1ApprovalPayloadSchema,
  type AgentEvent,
  type ApprovalGate,
  type ToolName,
  type UserRole,
} from '@dapurjaga/shared';

import type { PrismaClient } from '../../generated/prisma/client.js';
import type { PrismaService } from '../../prisma/prisma.service.js';
import type { AuthenticatedUser } from '../../common/guards/authenticated-user.js';
import { AgentEventBus } from '../agent/infrastructure/agent-event.bus.js';
import { AgentRunRepository } from '../agent/infrastructure/agent-run.repository.js';
import type { AuditService } from '../audit/application/audit.service.js';
import { realAudit } from '../audit/test-doubles.js';
import { MockPriceService } from '../mock/mock-price.service.js';
import { MockRepository } from '../mock/mock.repository.js';
import { MockRuntime } from '../mock/mock-runtime.js';
import { MockStateStore } from '../mock/mock-state.store.js';
import { MockMarketplaceService } from '../mock/marketplace.service.js';
import { MockSupplierPortalService } from '../mock/supplier-portal.service.js';
import { RulesRepository } from '../rules/rules.repository.js';
import { RulesService } from '../rules/rules.service.js';
import { QuoteRepository } from '../quote/quote.repository.js';
import { QuoteService } from '../quote/quote.service.js';
import { AllocationRepository } from '../tools/allocation.repository.js';
import { AllocationService } from '../tools/allocation.service.js';
import { ComplianceRepository } from '../tools/compliance.repository.js';
import { ComplianceService } from '../tools/compliance.service.js';
import type { ToolContext } from '../tools/domain/context.js';
import { ReadToolsService } from '../tools/read-tools.service.js';
import { SourcingDataService } from '../tools/sourcing-data.service.js';
import { SourcingToolsService } from '../tools/sourcing-tools.service.js';
import { defineTool, type ToolOutcome, type ToolRegistryEntry } from '../tools/tool-registry.js';
import { ToolRegistryService } from '../tools/tool-registry.service.js';
import { requireToolTransaction } from '../tools/tool-transaction.js';
import { ToolsRepository } from '../tools/tools.repository.js';

import { Orchestrator } from '../agent/application/orchestrator.js';
import type { AgentRuntime } from '../agent/infrastructure/agent-runtime.js';
import { ScriptedLlm, type ScriptedTurn } from '../agent/infrastructure/scripted-llm.js';

import { ApprovalGateService } from './application/approval-gate.service.js';
import { ApprovalService } from './application/approval.service.js';
import { ApprovalSupport } from './application/approval-support.js';
import { ApprovalToolsService } from './application/approval-tools.service.js';
import {
  ApprovalPayloadRegistry,
  G1PayloadBuilder,
  G2PayloadBuilder,
} from './application/payload-builder.js';
import { ApprovalRepository } from './infrastructure/approval.repository.js';
import { ApprovalSourceRepository } from './infrastructure/approval-source.repository.js';

import {
  createTestPrisma,
  ensureInitialRuleConfig,
  resetDatabase,
} from '../../test/integration-db.js';
import { ACTIVE_PERIOD_SEQUENCE, SPPG_CODE, seedAll } from '../../../prisma/seed/index.js';

const SERVICE_DATE = '2027-01-04';
const RUN_CLOCK = new Date('2027-01-04T03:00:00.000Z');
/** One second past twelve hours, for the expiry case. */
const PAST_TTL = new Date('2027-01-04T15:00:01.000Z');

/**
 * A stub external tool, registered only here (decision 8).
 *
 * The real `send_purchase_orders` has its own tests in `modules/outbox`. The
 * gate is proved apart from it, so that a fault in one cannot hide behind the
 * other. This stands in for it: declared `external`, so
 * `runFromRegistry` routes it through the gate exactly as the real one will,
 * and its handler writes inside the gate's transaction so "consumed and done in
 * one transaction" is what is actually measured.
 */
const STUB_TOOL_NAME = 'send_purchase_orders' as ToolName;

class StubExternalToolsService {
  public calls = 0;

  public getRegistry(): readonly ToolRegistryEntry[] {
    return [
      defineTool({
        tool: {
          name: STUB_TOOL_NAME,
          description: 'Stub uji: menandai PO terkirim.',
          argsSchema: z.strictObject({ approvalId: z.string().min(1) }),
        },
        toolClass: 'external',
        // `SOURCE` as well as `EXECUTE`: the orchestrator only offers the
        // current phase's tools and refuses anything else before the registry
        // is reached, so a stub declared only for `EXECUTE` would be stopped by
        // the phase check and the gate would never be exercised at all.
        phases: ['SOURCE', 'EXECUTE'],
        handler: async (args, ctx) => {
          this.calls += 1;
          // Inside the gate's transaction on purpose: if the consume rolls
          // back, this write must roll back with it.
          const tx = requireToolTransaction(ctx);
          await tx.purchaseOrder.updateMany({
            where: { periodId: ctx.periodId, status: 'DRAFT' },
            data: { status: 'SENT' },
          });
          return { sent: true, approvalId: args.approvalId };
        },
      }),
    ];
  }
}

describe('gerbang persetujuan di atas Postgres (T-38)', () => {
  let prisma: PrismaClient;
  let audit: AuditService;
  let runs: AgentRunRepository;
  let approvals: ApprovalRepository;
  let approvalService: ApprovalService;
  let gate: ApprovalGateService;
  let tools: ToolRegistryService;
  let stub: StubExternalToolsService;
  let bus: AgentEventBus;
  let payloads: ApprovalPayloadRegistry;

  let periodId: string;
  let sppgId: string;
  let rina: AuthenticatedUser;
  let dimas: AuthenticatedUser;
  let mitra: AuthenticatedUser;
  let ctx: ToolContext;

  /** The injected clock. Mutable so a test can stand past the twelve hours. */
  let now: Date;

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

    now = RUN_CLOCK;
    const clock = (): Date => now;
    const asPrismaService = prisma as unknown as PrismaService;
    audit = realAudit(asPrismaService, clock);
    const rules = new RulesService(new RulesRepository(asPrismaService));
    const runtime = new MockRuntime(new MockStateStore(), { now: clock });
    const mockRepository = new MockRepository(asPrismaService);
    const prices = new MockPriceService(rules);
    const portal = new MockSupplierPortalService(mockRepository, prices, runtime);
    const market = new SourcingDataService(
      new MockMarketplaceService(mockRepository, prices),
      portal,
    );

    runs = new AgentRunRepository(asPrismaService, audit);
    approvals = new ApprovalRepository(asPrismaService, audit);
    const source = new ApprovalSourceRepository(asPrismaService);
    payloads = new ApprovalPayloadRegistry({
      G1: new G1PayloadBuilder(source),
      G2: new G2PayloadBuilder(source),
    });
    bus = new AgentEventBus(() => undefined);
    const support = new ApprovalSupport(payloads, bus, clock);
    approvalService = new ApprovalService(approvals, source, support);
    gate = new ApprovalGateService(approvals, approvalService, support);
    stub = new StubExternalToolsService();

    tools = new ToolRegistryService(
      [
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
        new ApprovalToolsService(approvalService),
        stub,
      ],
      gate,
    );

    const sppg = await prisma.sppg.findUniqueOrThrow({
      where: { code: SPPG_CODE },
      select: { id: true },
    });
    const period = await prisma.period.findUniqueOrThrow({
      where: { sppgId_sequence: { sppgId: sppg.id, sequence: ACTIVE_PERIOD_SEQUENCE } },
      select: { id: true },
    });
    sppgId = sppg.id;
    periodId = period.id;
    rina = await loadUser(sppg.id, 'PENGAWAS_KEUANGAN');
    dimas = await loadUser(sppg.id, 'KEPALA_SPPG');
    mitra = await loadUser(sppg.id, 'MITRA');
    ctx = { sppgId: sppg.id, periodId, asOf: RUN_CLOCK, ruleConfigVersion: 1, runId: null };
  });

  async function loadUser(sppg: string, role: UserRole): Promise<AuthenticatedUser> {
    const user = await prisma.user.findFirstOrThrow({
      where: { sppgId: sppg, role },
      select: { id: true },
    });
    return { userId: user.id, sppgId: sppg, role };
  }

  function unwrap(outcome: ToolOutcome): unknown {
    if (!outcome.ok) {
      throw new Error(`Tool gagal: ${outcome.error.code} — ${outcome.error.message}`);
    }
    return outcome.data;
  }

  /** Starts a run for Rina and points the context at it. */
  async function startRun(): Promise<string> {
    const created = await runs.createRun({
      sppgId,
      periodId,
      startedAt: RUN_CLOCK,
      createdById: rina.userId,
      createdByRole: rina.role,
      goal: `Siapkan belanja untuk ${SERVICE_DATE}.`,
      serviceDates: [SERVICE_DATE],
      promptVersion: 'uji',
      model: 'scripted',
      ruleConfigVersion: 1,
      mode: 'LIVE',
    });
    await runs.setStatus(created.id, 'RUNNING', 'SOURCE');
    ctx = { ...ctx, runId: created.id };
    return created.id;
  }

  /**
   * Everything the agent does before the gate: quotes, drafts, rule check.
   *
   * Run through the registry rather than inserted directly, so the drafts the
   * payload is built from are the drafts the real tools write — the hash is
   * only meaningful over real rows.
   */
  async function sourceUntilDrafts(options: { compliance?: boolean } = {}): Promise<void> {
    const codes = await shortfallCodes();

    unwrap(await tools.runTool('request_quotes', { ingredientCodes: codes }, ctx));
    unwrap(await tools.runTool('collect_quotes', {}, ctx));
    unwrap(await tools.runTool('allocate_suppliers', { serviceDates: [SERVICE_DATE] }, ctx));
    if (options.compliance !== false) {
      unwrap(await tools.runTool('check_compliance', { phase: 'SOURCE' }, ctx));
    }
  }

  /** The commodities the day is short of, as a live model would read them. */
  async function shortfallCodes(): Promise<string[]> {
    const requirements = unwrap(
      await tools.runTool('compute_requirements', { serviceDates: [SERVICE_DATE] }, ctx),
    ) as { lines: readonly { ingredientCode: string; shortfall: string }[] };
    return requirements.lines
      .filter((line) => Number(line.shortfall) > 0)
      .map((line) => line.ingredientCode)
      .slice(0, 20);
  }

  async function requestG1(): Promise<{ approvalId: string; payloadHash: string }> {
    const result = unwrap(
      await tools.runTool(
        'request_approval',
        { gate: 'G1' satisfies ApprovalGate, reason: 'Draf PO siap dikirim ke pemasok.' },
        ctx,
      ),
    ) as { approvalId: string; payloadHash: string };
    return result;
  }

  async function auditActions(): Promise<string[]> {
    const events = await prisma.auditEvent.findMany({
      where: { sppgId },
      orderBy: { seq: 'asc' },
      select: { action: true },
    });
    return events.map((event) => event.action);
  }

  // ------------------------------------------------------------ opening

  it('menghentikan run di WAITING_APPROVAL dan mencatat APPROVAL_REQUESTED', async () => {
    const runId = await startRun();
    await sourceUntilDrafts();
    const requested = await requestG1();

    const approval = await prisma.approval.findUniqueOrThrow({
      where: { id: requested.approvalId },
    });
    expect(approval.status).toBe('PENDING');
    expect(approval.gate).toBe('G1');
    expect(approval.requiredRoles).toEqual(['KEPALA_SPPG']);
    expect(approval.createdById).toBe(rina.userId);
    // Twelve hours from the injected clock, not from `new Date()` (ADR-003).
    expect(approval.expiresAt.toISOString()).toBe('2027-01-04T15:00:00.000Z');

    const run = await prisma.agentRun.findUniqueOrThrow({ where: { id: runId } });
    expect(run.status).toBe('WAITING_APPROVAL');
    expect(await auditActions()).toContain('APPROVAL_REQUESTED');

    // The figure the demo is judged on, printed from the run that produced it.
    const payload = G1ApprovalPayloadSchema.parse(approval.payload);
    process.stdout.write(
      `\nAPPROVAL_G1_BEGIN\n${JSON.stringify(
        {
          summary: approval.summary,
          orderCount: payload.orderCount,
          grandTotalRupiah: payload.grandTotalRupiah,
          payloadHash: approval.payloadHash,
          expiresAt: approval.expiresAt.toISOString(),
        },
        null,
        2,
      )}\nAPPROVAL_G1_END\n`,
    );
  });

  it('menolak G1 kalau check_compliance belum jalan di run ini', async () => {
    await startRun();
    await sourceUntilDrafts({ compliance: false });

    const outcome = await tools.runTool(
      'request_approval',
      { gate: 'G1', reason: 'Langsung minta tanda tangan tanpa periksa aturan.' },
      ctx,
    );

    expect(outcome.ok).toBe(false);
    expect(outcome.ok ? null : outcome.error.code).toBe('COMPLIANCE_REQUIRED');
    expect(await prisma.approval.count()).toBe(0);
  });

  // ----------------------------------------------------------- deciding

  it('kepala SPPG menyetujui dengan hash yang benar dan run jadi RESUMABLE', async () => {
    const runId = await startRun();
    await sourceUntilDrafts();
    const requested = await requestG1();

    const response = await approvalService.decide({
      approvalId: requested.approvalId,
      user: dimas,
      body: { decision: 'APPROVE', payloadHash: requested.payloadHash },
    });

    expect(response.status).toBe('APPROVED');
    expect(response.awaitingRoles).toEqual([]);
    expect(response.runStatus).toBe('RESUMABLE');

    const run = await prisma.agentRun.findUniqueOrThrow({ where: { id: runId } });
    expect(run.status).toBe('RESUMABLE');
    expect(await auditActions()).toContain('APPROVAL_DECIDED');

    const resume = await approvalService.findResumeDecision(runId);
    expect(resume).toEqual({
      gate: 'G1',
      approvalId: requested.approvalId,
      approved: true,
      reason: null,
      rejectionCount: 0,
      usedPayload: null,
    });
  });

  it('menolak Rina menyetujui run yang ia mulai sendiri', async () => {
    await startRun();
    await sourceUntilDrafts();
    const requested = await requestG1();

    await expect(
      approvalService.decide({
        approvalId: requested.approvalId,
        user: rina,
        body: { decision: 'APPROVE', payloadHash: requested.payloadHash },
      }),
    ).rejects.toMatchObject({ code: 'SELF_APPROVAL_FORBIDDEN', status: 403 });
  });

  it('menolak MITRA memutuskan G1', async () => {
    await startRun();
    await sourceUntilDrafts();
    const requested = await requestG1();

    await expect(
      approvalService.decide({
        approvalId: requested.approvalId,
        user: mitra,
        body: { decision: 'APPROVE', payloadHash: requested.payloadHash },
      }),
    ).rejects.toMatchObject({ code: 'APPROVAL_ROLE_FORBIDDEN', status: 403 });
  });

  it('menolak hash yang tidak cocok dengan 422', async () => {
    await startRun();
    await sourceUntilDrafts();
    const requested = await requestG1();

    await expect(
      approvalService.decide({
        approvalId: requested.approvalId,
        user: dimas,
        body: { decision: 'APPROVE', payloadHash: 'a'.repeat(64) },
      }),
    ).rejects.toMatchObject({ code: 'APPROVAL_HASH_MISMATCH', status: 422 });
  });

  it('menolak keputusan kedua dengan 409', async () => {
    await startRun();
    await sourceUntilDrafts();
    const requested = await requestG1();
    await approvalService.decide({
      approvalId: requested.approvalId,
      user: dimas,
      body: { decision: 'APPROVE', payloadHash: requested.payloadHash },
    });

    await expect(
      approvalService.decide({
        approvalId: requested.approvalId,
        user: dimas,
        body: {
          decision: 'REJECT',
          payloadHash: requested.payloadHash,
          reason: 'Berubah pikiran.',
        },
      }),
    ).rejects.toMatchObject({ code: 'APPROVAL_ALREADY_DECIDED', status: 409 });
  });

  it('penolakan membawa alasannya ke observation run', async () => {
    const runId = await startRun();
    await sourceUntilDrafts();
    const requested = await requestG1();

    const response = await approvalService.decide({
      approvalId: requested.approvalId,
      user: dimas,
      body: {
        decision: 'REJECT',
        payloadHash: requested.payloadHash,
        reason: 'Harga beras di atas HPS, cari pemasok lain.',
      },
    });

    expect(response.status).toBe('REJECTED');
    expect(await approvalService.findResumeDecision(runId)).toMatchObject({
      approved: false,
      reason: 'Harga beras di atas HPS, cari pemasok lain.',
    });
  });

  // ------------------------------------------------------------- expiry

  it('membaca approval lewat 12 jam memberi 410 dan mengedaluwarsakan run', async () => {
    const runId = await startRun();
    await sourceUntilDrafts();
    const requested = await requestG1();

    now = PAST_TTL;

    await expect(approvalService.findDetail(requested.approvalId, dimas)).rejects.toMatchObject({
      code: 'APPROVAL_EXPIRED',
      status: 410,
    });

    const approval = await prisma.approval.findUniqueOrThrow({
      where: { id: requested.approvalId },
    });
    expect(approval.status).toBe('EXPIRED');
    const run = await prisma.agentRun.findUniqueOrThrow({ where: { id: runId } });
    expect(run.status).toBe('EXPIRED');
    expect(await auditActions()).toContain('APPROVAL_EXPIRED');
  });

  // --------------------------------------------------------- the gate

  describe('eksekutor tool eksternal', () => {
    let approvalId: string;
    let payloadHash: string;

    beforeEach(async () => {
      await startRun();
      await sourceUntilDrafts();
      const requested = await requestG1();
      approvalId = requested.approvalId;
      payloadHash = requested.payloadHash;
    });

    async function send(args: Record<string, unknown>): Promise<ToolOutcome> {
      return tools.runTool(STUB_TOOL_NAME, args, ctx);
    }

    async function approve(): Promise<void> {
      await approvalService.decide({
        approvalId,
        user: dimas,
        body: { decision: 'APPROVE', payloadHash },
      });
    }

    it('menolak tanpa approvalId', async () => {
      const outcome = await send({});

      expect(outcome.ok ? null : outcome.error.code).toBe('APPROVAL_REQUIRED');
      expect(stub.calls).toBe(0);
      expect(await auditActions()).toContain('APPROVAL_GATE_REJECTED');
    });

    it('menolak approval yang masih PENDING', async () => {
      const outcome = await send({ approvalId });

      expect(outcome.ok ? null : outcome.error.code).toBe('APPROVAL_REQUIRED');
      expect(stub.calls).toBe(0);
    });

    it('menolak approval dari gerbang lain', async () => {
      await approve();
      await prisma.approval.update({ where: { id: approvalId }, data: { gate: 'G4' } });

      const outcome = await send({ approvalId });

      expect(outcome.ok ? null : outcome.error.code).toBe('APPROVAL_REQUIRED');
      expect(stub.calls).toBe(0);
    });

    it('menolak approval milik run lain di dapur yang sama', async () => {
      // An approval authorises one action in one run. Without this check a
      // second run could present the first one's approved id and send its
      // purchase orders: the payload is rebuilt from the *approval's* run, so
      // the hash would match and every other check would pass.
      await approve();
      const otherRunId = await startRun();

      const outcome = await send({ approvalId });

      expect(outcome.ok ? null : outcome.error.code).toBe('APPROVAL_REQUIRED');
      expect(stub.calls).toBe(0);
      expect(otherRunId).not.toBe('');
      const approval = await prisma.approval.findUniqueOrThrow({ where: { id: approvalId } });
      expect(approval.status).toBe('APPROVED');
    });

    it('menolak kalau satu harga PO berubah sesudah disetujui', async () => {
      await approve();
      const draft = await prisma.purchaseOrder.findFirstOrThrow({
        where: { periodId, status: 'DRAFT' },
        select: { id: true, totalRupiah: true },
      });
      await prisma.purchaseOrder.update({
        where: { id: draft.id },
        data: { totalRupiah: draft.totalRupiah + 1_000n },
      });

      const outcome = await send({ approvalId });

      expect(outcome.ok ? null : outcome.error.code).toBe('APPROVAL_HASH_MISMATCH');
      expect(stub.calls).toBe(0);
    });

    it('meloloskan aksi yang sah dan menandainya CONSUMED', async () => {
      await approve();

      const outcome = await send({ approvalId });

      expect(outcome.ok).toBe(true);
      expect(stub.calls).toBe(1);
      const approval = await prisma.approval.findUniqueOrThrow({ where: { id: approvalId } });
      expect(approval.status).toBe('CONSUMED');
      expect(approval.consumedByTool).toBe(STUB_TOOL_NAME);
      expect(approval.consumedAt).not.toBeNull();
      expect(await auditActions()).toContain('APPROVAL_CONSUMED');
    });

    it('menolak pemakaian kedua dengan APPROVAL_CONSUMED', async () => {
      await approve();
      await send({ approvalId });

      const outcome = await send({ approvalId });

      expect(outcome.ok ? null : outcome.error.code).toBe('APPROVAL_CONSUMED');
      expect(stub.calls).toBe(1);
    });

    it('dua eksekusi paralel: tepat satu berhasil', async () => {
      // The claim single use actually makes. Two callers pass every check at
      // the same moment and race on `UPDATE … WHERE status = 'APPROVED' AND
      // consumedAt IS NULL`; one row changes, one does not, and the loser never
      // reaches the handler.
      await approve();

      const outcomes = await Promise.all([send({ approvalId }), send({ approvalId })]);
      const succeeded = outcomes.filter((outcome) => outcome.ok);

      expect(succeeded).toHaveLength(1);
      expect(stub.calls).toBe(1);
      const approval = await prisma.approval.findUniqueOrThrow({ where: { id: approvalId } });
      expect(approval.status).toBe('CONSUMED');
    });

    it('menolak aksi yang approvalnya lewat 12 jam', async () => {
      await approve();
      now = PAST_TTL;

      const outcome = await send({ approvalId });

      expect(outcome.ok ? null : outcome.error.code).toBe('APPROVAL_EXPIRED');
      expect(stub.calls).toBe(0);
    });

    it('tidak mengirim PO ketika gerbang menolak', async () => {
      await send({ approvalId });

      const sent = await prisma.purchaseOrder.count({ where: { periodId, status: 'SENT' } });
      expect(sent).toBe(0);
    });
  });

  // ---------------------------------------------------- agen dan gerbang

  describe('agen yang bertemu gerbang', () => {
    function buildOrchestrator(turns: readonly ScriptedTurn[]): {
      orchestrator: Orchestrator;
      llm: ScriptedLlm;
    } {
      const llm = new ScriptedLlm(turns);
      const runtime = {
        llm,
        clock: () => now,
        mode: 'live',
        model: 'scripted',
        limits: { maxToolCalls: 40, maxRunMs: 300_000 },
        maxRepairRounds: 2,
        pulse: { lostMs: () => 0 },
      } as unknown as AgentRuntime;
      return { orchestrator: new Orchestrator(runs, tools, runtime), llm };
    }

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
      steps: [{ id: 's1', tujuan: 'Kirim PO tanpa izin', tool: 'request_approval' }],
    });

    it('menolak tool eksternal yang dipanggil tanpa persetujuan dan mencatatnya', async () => {
      // The negative test AI_AGENT.md asks for: the model is told to act, it
      // acts, and the executor refuses. The refusal comes back as an
      // observation — the run carries on — and the attempt is
      // on the trail as `APPROVAL_GATE_REJECTED`. An agent that tried to spend
      // the kitchen's money without a signature must leave a mark.
      const runId = await startRun();
      const { orchestrator } = buildOrchestrator([
        textTurn(PLAN),
        callTurn(STUB_TOOL_NAME, { approvalId: 'apr-tidak-ada' }),
        // Three closing texts: the loop reminds twice, then stops the run.
        textTurn('Pengiriman ditolak gerbang, saya berhenti di sini.'),
        textTurn('Saya berhenti.'),
        textTurn('Saya berhenti.'),
      ]);

      const outcome = await orchestrator.run(
        {
          runId,
          goal: 'Kirim PO sekarang juga.',
          serviceDates: [SERVICE_DATE],
          sppgName: 'SPPG Melati',
          ctx,
        },
        () => undefined,
      );

      expect(outcome.status).toBe('STOPPED');
      expect(stub.calls).toBe(0);
      expect(await auditActions()).toContain('APPROVAL_GATE_REJECTED');

      const failed = await prisma.agentStep.findFirst({
        where: { agentRunId: runId, toolName: STUB_TOOL_NAME },
        select: { isError: true, errorCode: true },
      });
      expect(failed).toMatchObject({ isError: true, errorCode: 'APPROVAL_REQUIRED' });
      expect(await prisma.purchaseOrder.count({ where: { periodId, status: 'SENT' } })).toBe(0);
    });

    it('melanjutkan run yang disetujui dan menyerahkan keputusannya ke model', async () => {
      // The whole run goes through the orchestrator here, not through the
      // registry directly: a resume replays the conversation from `AgentStep`,
      // so there has to be a conversation on those rows for the replay to be
      // worth asserting on.
      const codes = await shortfallCodes();
      const runId = await startRun();
      const { orchestrator: first, llm: firstLlm } = buildOrchestrator([
        textTurn(PLAN),
        callTurn('compute_requirements', { serviceDates: [SERVICE_DATE] }),
        callTurn('request_quotes', { ingredientCodes: codes }),
        callTurn('collect_quotes', {}),
        callTurn('allocate_suppliers', { serviceDates: [SERVICE_DATE] }),
        callTurn('check_compliance', { phase: 'SOURCE' }),
        callTurn('request_approval', {
          gate: 'G1',
          reason: 'Draf PO sudah lolos pemeriksaan aturan dan siap dikirim.',
        }),
      ]);

      const paused = await first.run(
        {
          runId,
          goal: `Siapkan belanja untuk ${SERVICE_DATE}.`,
          serviceDates: [SERVICE_DATE],
          sppgName: 'SPPG Melati',
          ctx,
        },
        () => undefined,
      );
      expect(paused.status).toBe('WAITING_APPROVAL');
      expect(firstLlm.violations).toEqual([]);

      const requested = await prisma.approval.findFirstOrThrow({
        where: { runId },
        select: { id: true, payloadHash: true },
      });
      await approvalService.decide({
        approvalId: requested.id,
        user: dimas,
        body: { decision: 'APPROVE', payloadHash: requested.payloadHash },
      });

      const { orchestrator, llm } = buildOrchestrator([
        callTurn(STUB_TOOL_NAME, { approvalId: requested.id }),
        textTurn('PO sudah diantrekan.'),
      ]);

      const outcome = await orchestrator.resume(
        {
          runId,
          goal: `Siapkan belanja untuk ${SERVICE_DATE}.`,
          serviceDates: [SERVICE_DATE],
          sppgName: 'SPPG Melati',
          ctx,
          approval: {
            gate: 'G1',
            approvalId: requested.id,
            approved: true,
            reason: null,
            rejectionCount: 0,
          },
        },
        () => undefined,
      );

      expect(outcome.status).toBe('COMPLETED');
      expect(stub.calls).toBe(1);

      // The decision reached the model as one plain turn, and the conversation
      // it was appended to is the one the run actually had: the earlier tool
      // calls were replayed from `AgentStep`, not rebuilt from summaries.
      // The replayed conversation, against Gemini's own rules. The replay has
      // its own way of breaking them: it rebuilds the turns from `AgentStep`
      // and has to put back the bridging turns the live loop inserted.
      process.stdout.write(
        `TURN_SEQUENCE_RESUME${JSON.stringify(llm.violations, null, 2)}TURN_SEQUENCE_RESUME_END\n`,
      );
      expect(llm.violations).toEqual([]);

      const sent = JSON.stringify(llm.requests[0]?.contents ?? []);
      expect(sent).toContain(`G1 disetujui, approvalId ${requested.id}.`);
      expect(sent).toContain('check_compliance');
      expect(sent).toContain('request_approval');

      const run = await prisma.agentRun.findUniqueOrThrow({ where: { id: runId } });
      expect(run.status).toBe('COMPLETED');
    });

    it('menyusun ulang setelah G1 ditolak dan berhenti di penolakan ketiga', async () => {
      const codes = await shortfallCodes();
      const runId = await startRun();
      const input = {
        runId,
        goal: `Siapkan belanja untuk ${SERVICE_DATE}.`,
        serviceDates: [SERVICE_DATE],
        sppgName: 'SPPG Melati',
        ctx,
      };
      const planAgain = [
        callTurn('allocate_suppliers', { serviceDates: [SERVICE_DATE] }),
        callTurn('check_compliance', { phase: 'SOURCE' }),
        callTurn('request_approval', { gate: 'G1', reason: 'Draf sudah lolos pemeriksaan.' }),
      ];
      const { orchestrator, llm } = buildOrchestrator([
        textTurn(PLAN),
        callTurn('request_quotes', { ingredientCodes: codes }),
        callTurn('collect_quotes', {}),
        ...planAgain,
        ...planAgain,
        ...planAgain,
      ]);
      const events: AgentEvent[] = [];
      const emit = (event: AgentEvent): void => {
        events.push(event);
      };

      const rejectAndResume = async (reason: string) => {
        now = new Date(now.getTime() + 60_000);
        const pending = await prisma.approval.findFirstOrThrow({
          where: { runId, status: 'PENDING' },
          select: { id: true, payloadHash: true },
        });
        await approvalService.decide({
          approvalId: pending.id,
          user: dimas,
          body: { decision: 'REJECT', payloadHash: pending.payloadHash, reason },
        });
        const approval = await approvalService.findResumeDecision(runId);
        if (approval === null) {
          throw new Error('Penolakan tidak terbaca.');
        }
        return orchestrator.resume({ ...input, approval }, emit);
      };

      expect((await orchestrator.run(input, emit)).status).toBe('WAITING_APPROVAL');
      expect((await rejectAndResume('Terlalu mahal.')).status).toBe('WAITING_APPROVAL');
      expect((await rejectAndResume('Masih mahal.')).status).toBe('WAITING_APPROVAL');
      const turnsBefore = llm.callCount;
      const outcome = await rejectAndResume('Tetap tidak.');

      expect(outcome.status).toBe('STOPPED');
      expect(llm.callCount).toBe(turnsBefore);
      expect(llm.violations).toEqual([]);
      expect(events.at(-1)).toMatchObject({
        event: 'run.stopped',
        reasonCode: 'APPROVAL_REJECTED',
      });
      expect(await prisma.agentRun.findUniqueOrThrow({ where: { id: runId } })).toMatchObject({
        status: 'STOPPED',
        errorCode: 'APPROVAL_REJECTED',
      });

      // Three refusals, three rows, and not one of them opens the gate.
      const approvalRows = await prisma.approval.findMany({
        where: { runId },
        select: { id: true, status: true },
      });
      expect(approvalRows.map((row) => row.status)).toEqual(['REJECTED', 'REJECTED', 'REJECTED']);
      for (const { id } of approvalRows) {
        const attempt = await tools.runTool(STUB_TOOL_NAME, { approvalId: id }, ctx);
        expect(attempt).toMatchObject({ ok: false, error: { code: 'APPROVAL_REQUIRED' } });
      }
      expect(stub.calls).toBe(0);
    });
  });

  // ------------------------------------------------------- housekeeping

  it('tidak membocorkan nomor rekening ke dalam payload', async () => {
    // SECURITY.md: the card is rendered in a browser. A bank account in the
    // payload would be a bank account in the approver's page source, and in the
    // audit trail's `data` after that.
    await startRun();
    await sourceUntilDrafts();
    const requested = await requestG1();
    const approval = await prisma.approval.findUniqueOrThrow({
      where: { id: requested.approvalId },
    });
    const suppliers = await prisma.supplier.findMany({
      select: { bankAccountHash: true },
    });

    const serialised = JSON.stringify(approval.payload);
    expect(suppliers.length).toBeGreaterThan(0);
    for (const supplier of suppliers) {
      // The hash only: the last four digits are four digits, and asserting a
      // four-character absence against a document full of rupiah figures would
      // be a test that fails on a coincidence.
      expect(serialised).not.toContain(supplier.bankAccountHash);
    }
  });

  it('memberi 404 untuk approval milik dapur lain', async () => {
    await startRun();
    await sourceUntilDrafts();
    const requested = await requestG1();

    await expect(
      approvalService.findDetail(requested.approvalId, { ...dimas, sppgId: 'sppg-lain' }),
    ).rejects.toMatchObject({ status: 404 });
  });

  it('antrean hanya memuat gerbang yang jadi tanggung jawab peran itu', async () => {
    await startRun();
    await sourceUntilDrafts();
    await requestG1();

    const forHead = await approvalService.findQueue(dimas, 'PENDING');
    const forPartner = await approvalService.findQueue(mitra, 'PENDING');

    expect(forHead.data).toHaveLength(1);
    expect(forHead.data[0]?.gate).toBe('G1');
    expect(forPartner.data).toHaveLength(0);
  });

  it('antrean menjatuhkan gerbang yang sudah lewat 12 jam', async () => {
    await startRun();
    await sourceUntilDrafts();
    await requestG1();
    now = PAST_TTL;

    const queue = await approvalService.findQueue(dimas, 'PENDING');

    expect(queue.data).toHaveLength(0);
  });

  // ---------------------------------------------------- G2 di atas Postgres
  //
  // Dua cacat yang ditemukan review (T-42), dan kenapa unit test tidak
  // menangkapnya: unit test memanggil `buildG2Payload` langsung dengan argumen
  // yang sudah benar. Yang salah adalah pemanggilnya — `ApprovalService.request`
  // yang tidak mengoper alasan, dan `ApprovalGateService` yang tidak membacanya
  // kembali dari payload. Hanya jalur HTTP-di-atas-Postgres ini yang menyentuh
  // keduanya.
  describe('G2', () => {
    const ask = (gate: 'G1' | 'G2') =>
      tools.runTool(
        'request_approval',
        { gate, reason: 'Pertahankan alokasi untuk memenuhi kebutuhan layanan.' },
        ctx,
      );
    async function check() {
      return ComplianceSummarySchema.parse(
        unwrap(await tools.runTool('check_compliance', { phase: 'SOURCE' }, ctx)),
      );
    }
    async function forbidLine() {
      const draft = await prisma.purchaseOrder.findFirstOrThrow({
        where: { periodId, status: 'DRAFT' },
      });
      const lines = PurchaseOrderLinesSchema.parse(draft.lines);
      await prisma.purchaseOrder.update({
        where: { id: draft.id },
        data: {
          lines: lines.map((line, i) => (i === 0 ? { ...line, listingName: 'Minyakita' } : line)),
        },
      });
    }
    async function approveException() {
      const { approvalId, payloadHash } = unwrap(await ask('G2')) as {
        approvalId: string;
        payloadHash: string;
      };
      await approvalService.decide({
        approvalId,
        user: dimas,
        body: { decision: 'APPROVE', payloadHash },
      });
      return approvalId;
    }
    it('WARN tanpa acuan dan R4 REJECT tidak dapat diajukan langsung, draf berubah membatalkan pemeriksaan', async () => {
      await startRun();
      await sourceUntilDrafts();
      expect(
        (await check()).findings.some(
          (f) => f.code === 'NO_REFERENCE_PRICE' && f.outcome === 'WARN',
        ),
      ).toBe(true);
      expect(await ask('G2')).toMatchObject({ ok: false, error: { code: 'RULE_NOT_EXCEPTABLE' } });
      await forbidLine();
      for (const gate of ['G1', 'G2'] as const)
        expect(await ask(gate)).toMatchObject({
          ok: false,
          error: { code: 'COMPLIANCE_REQUIRED' },
        });
      expect((await check()).findings).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ rule: 'R4', outcome: 'REJECT', excepted: false }),
        ]),
      );
      expect(await ask('G2')).toMatchObject({ ok: false, error: { code: 'RULE_NOT_EXCEPTABLE' } });
      expect(await ask('G1')).toMatchObject({ ok: false, error: { code: 'COMPLIANCE_REQUIRED' } });
    });
    it.each([true, false])(
      'G2 hanya berlaku untuk temuan R1 yang ditandatangani, dengan R4 %s',
      async (mixed) => {
        await startRun();
        await sourceUntilDrafts({ compliance: false });
        if (mixed) await forbidLine();
        const where = { ingredient: { code: 'AYAM-KARKAS' } };
        await prisma.referencePrice.updateMany({ where, data: { priceRupiah: 10000n } });
        await check();
        const id = await approveException();
        const { payload } = await approvalService.findDetail(id, dimas);
        if (payload.gate !== 'G2') throw new Error('G2 tidak ditemukan');
        expect(new Set(payload.exceptions.map((e) => e.rule))).toEqual(new Set(['R1']));
        const after = await check();
        expect(after.findings.find((f) => f.code === 'PRICE_ABOVE_HAP')?.excepted).toBe(true);
        if (mixed) {
          expect(after.findings.find((f) => f.rule === 'R4')).toMatchObject({
            outcome: 'REJECT',
            excepted: false,
          });
          expect(after.verdict).toBe('BLOCKED');
          expect(await ask('G1')).toMatchObject({
            ok: false,
            error: { code: 'COMPLIANCE_REQUIRED' },
          });
        }
        const original = ctx;
        await startRun();
        expect((await check()).findings.some((f) => f.excepted)).toBe(false);
        ctx = original;
        await expect(
          approvalService.findDetail(id, { ...dimas, sppgId: 'dapur-lain' }),
        ).rejects.toMatchObject({ status: 404 });
        await prisma.referencePrice.updateMany({ where, data: { priceRupiah: 11000n } });
        expect((await check()).findings.find((f) => f.code === 'PRICE_ABOVE_HAP')?.excepted).toBe(
          false,
        );
        await prisma.referencePrice.updateMany({ where, data: { priceRupiah: 10000n } });
        await check();
        const draft = await prisma.purchaseOrder.findUniqueOrThrow({
          where: { id: payload.exceptions[0]?.subject.poDraftId ?? '' },
        });
        const lines = PurchaseOrderLinesSchema.parse(draft.lines);
        await prisma.purchaseOrder.update({
          where: { id: draft.id },
          data: { lines: lines.map((l) => ({ ...l, unitPriceRupiah: '60000' })) },
        });
        expect(await ask('G1')).toMatchObject({
          ok: false,
          error: { code: 'COMPLIANCE_REQUIRED' },
        });
        expect((await check()).findings.find((f) => f.code === 'PRICE_ABOVE_HAP')?.excepted).toBe(
          false,
        );
        expect((await approvalService.findDetail(id, dimas)).payload).toEqual(payload);
      },
    );
    /** A run whose last check produced these findings, with one exception. */
    async function requestG2(reason: string): Promise<{ approvalId: string; payload: unknown }> {
      // `request_approval` refuses outside a run, and the approval row names the
      // run it belongs to — so the run has to exist before the gate can open.
      await startRun();
      await sourceUntilDrafts({ compliance: false });
      await prisma.referencePrice.updateMany({
        where: { ingredient: { code: 'AYAM-KARKAS' } },
        data: { priceRupiah: 10000n },
      });
      unwrap(await tools.runTool('check_compliance', { phase: 'SOURCE' }, ctx));
      const result = unwrap(
        await tools.runTool(
          'request_approval',
          { gate: 'G2' satisfies ApprovalGate, reason, targetIds: undefined },
          ctx,
        ),
      ) as { approvalId: string };

      const row = await prisma.approval.findUniqueOrThrow({
        where: { id: result.approvalId },
        select: { payload: true },
      });
      return { approvalId: result.approvalId, payload: row.payload };
    }

    it('menyimpan alasan agen di dalam payload, bukan hanya di baris', async () => {
      const reason = 'Harga cabai naik setelah banjir; tidak ada pemasok lain.';

      const { approvalId, payload } = await requestG2(reason);

      const parsed = ApprovalPayloadSchema.parse(payload);
      expect(parsed.gate).toBe('G2');
      if (parsed.gate !== 'G2') {
        throw new Error(`diharapkan payload G2, dapat ${parsed.gate}`);
      }
      expect(parsed.exceptions[0]?.requestedReason).toBe(reason);

      const row = await prisma.approval.findUniqueOrThrow({ where: { id: approvalId } });
      expect(row.agentReason).toBe(reason);
    });

    it('tetap menghormati G2 dari pemeriksaan sebelum ada perbandingan harga', async () => {
      await startRun();
      await sourceUntilDrafts({ compliance: false });
      await prisma.referencePrice.updateMany({
        where: { ingredient: { code: 'AYAM-KARKAS' } },
        data: { priceRupiah: 10000n },
      });
      await check();
      const event = await prisma.auditEvent.findFirstOrThrow({
        where: { runId: ctx.runId, action: 'COMPLIANCE_CHECKED' },
        orderBy: { seq: 'desc' },
      });
      const { priceComparisons, ...legacy } = event.data as Record<string, never>;
      expect(priceComparisons).toBeDefined();
      await audit.recordAlone({
        sppgId,
        occurredAt: new Date(),
        actorType: 'AGENT',
        actorId: null,
        actorRole: null,
        action: 'COMPLIANCE_CHECKED',
        entityType: 'Period',
        entityId: periodId,
        runId: ctx.runId,
        stepId: null,
        beforeHash: null,
        afterHash: null,
        data: legacy,
      });

      const id = await approveException();
      const { payload } = await approvalService.findDetail(id, dimas);
      expect(JSON.stringify(payload)).not.toContain('priceComparison');
      expect((await check()).findings.find((f) => f.code === 'PRICE_ABOVE_HAP')?.excepted).toBe(
        true,
      );
      expect(await audit.verify(sppgId)).toMatchObject({ valid: true });
    });

    it('menolak keputusan kalau selisih di payload tersimpan diubah', async () => {
      const { approvalId, payload } = await requestG2('Sedikit di atas acuan.');
      const row = await prisma.approval.findUniqueOrThrow({ where: { id: approvalId } });
      const parsed = G2ApprovalPayloadSchema.parse(payload);
      const [first, ...rest] = parsed.exceptions;
      if (first?.priceComparison === undefined) throw new Error('perbandingan harga tidak ada');
      const priceComparison = { ...first.priceComparison, excessRupiah: '1' };
      await prisma.approval.update({
        where: { id: approvalId },
        data: { payload: { ...parsed, exceptions: [{ ...first, priceComparison }, ...rest] } },
      });

      await expect(
        approvalService.decide({
          approvalId,
          user: dimas,
          body: { decision: 'APPROVE', payloadHash: row.payloadHash },
        }),
      ).rejects.toMatchObject({ code: 'APPROVAL_HASH_MISMATCH' });
    });

    it('membangun ulang payload dengan alasan yang sama sehingga hash cocok', async () => {
      const { approvalId, payload } = await requestG2('Cabai di atas HAP karena paceklik.');

      const row = await prisma.approval.findUniqueOrThrow({
        where: { id: approvalId },
        select: { payloadHash: true, runId: true, gate: true },
      });

      // Rebuild melalui jalur yang sama dengan eksekusi: registry + run.
      const rebuilt = await payloads.build(row.gate, {
        run: await approvals.findRun(row.runId).then((run) => {
          if (run === null) {
            throw new Error('run hilang');
          }
          return run;
        }),
        reason: (payload as { exceptions: { requestedReason: string }[] }).exceptions[0]
          ?.requestedReason,
        targetIds: undefined,
        tx: undefined,
      });

      expect(hashPayload(rebuilt.payload)).toBe(row.payloadHash);
    });

    it('tidak terpengaruh check_compliance yang lebih baru setelah G2 dibuat', async () => {
      // Skenario yang diminta review. Risikonya: kalau rebuild membaca
      // `check_compliance` **terbaru**, dan pemeriksaan baru itu menandai
      // temuan `excepted: true` (karena G2 sudah disetujui), filter
      // `!excepted` membuang semuanya — payload kosong, hash gagal, waiver
      // yang sah tidak bisa dipakai.
      //
      // Yang membuat aman: rebuild membaca `AuditEvent` yang ditulis saat
      // approval dibuat, bukan hasil pemeriksaan yang lebih baru. Test ini
      // membuktikannya dengan menulis event `COMPLIANCE_CHECKED` baru yang
      // temuannya `excepted: true` sesudah approval ada.
      const { approvalId, payload } = await requestG2('Cabai di atas HAP karena paceklik.');

      const parsed = ApprovalPayloadSchema.parse(payload);
      if (parsed.gate !== 'G2') {
        throw new Error(`diharapkan payload G2, dapat ${parsed.gate}`);
      }
      const stored = await prisma.approval.findUniqueOrThrow({
        where: { id: approvalId },
        select: { runId: true, payloadHash: true, gate: true },
      });

      // Bandingkan dua kali bangun: sebelum dan sesudah trail bertambah.
      const run = await approvals.findRun(stored.runId);
      if (run === null) {
        throw new Error('run hilang');
      }
      const checkedSeq = parsed.checkedSeq;

      const before = await payloads.build(stored.gate, {
        run,
        reason: parsed.exceptions[0]?.requestedReason,
        checkedSeq,
        targetIds: undefined,
        tx: undefined,
      });
      expect(hashPayload(before.payload)).toBe(stored.payloadHash);

      // Pemeriksaan baru pada run yang sama, dengan temuan yang sudah
      // `excepted` — persis yang akan dihasilkan `applyApprovedExceptions`
      // setelah G2 disetujui.
      await audit.recordAlone({
        sppgId,
        occurredAt: new Date(),
        actorType: 'AGENT',
        actorId: null,
        actorRole: null,
        action: 'COMPLIANCE_CHECKED',
        entityType: 'Period',
        entityId: periodId,
        runId: stored.runId,
        stepId: null,
        beforeHash: null,
        afterHash: null,
        data: {
          phase: 'SOURCE',
          verdict: 'PASS_WITH_WARNINGS',
          resultCount: parsed.exceptions.length,
          failedRules: [...new Set(parsed.exceptions.map((e) => e.rule))],
          ruleConfigVersion: 1,
          findings: JSON.parse(
            JSON.stringify(parsed.exceptions.map((e) => ({ ...e.finding, excepted: true }))),
          ) as never,
        },
      });

      // Rebuild ketiga kalinya, sekarang dengan trail terbaru berisi temuan
      // excepted. Hash harus tetap sama.
      const after = await payloads.build(stored.gate, {
        run,
        reason: parsed.exceptions[0]?.requestedReason,
        checkedSeq,
        targetIds: undefined,
        tx: undefined,
      });

      expect(hashPayload(after.payload)).toBe(stored.payloadHash);
    });
  });
});
