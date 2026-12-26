import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { afterAll, beforeAll, beforeEach, describe, expect, it } from '@jest/globals';
import { parseGoldenRunFixture, type AgentEvent, type ToolName } from '@dapurjaga/shared';

import { ConfigService } from '../config/config.service.js';
import { parseEnv } from '../config/env.schema.js';
import type { PrismaClient } from '../generated/prisma/client.js';
import { Orchestrator, type RunInput } from '../modules/agent/application/orchestrator.js';
import type { LlmPort } from '../modules/agent/domain/llm-port.js';
import { AgentRuntime } from '../modules/agent/infrastructure/agent-runtime.js';
import { createLlm } from '../modules/agent/infrastructure/create-llm.js';
import { ScriptedLlm, type ScriptedTurn } from '../modules/agent/infrastructure/scripted-llm.js';
import { PROMPT_VERSION } from '../modules/agent/prompts/system.js';
import { ACTIVE_PERIOD_SEQUENCE, SPPG_CODE, seedAll } from '../../prisma/seed/index.js';

import { buildAgentStack, type AgentStack } from './agent-stack.js';
import { createTestPrisma, ensureInitialRuleConfig, resetDatabase } from './integration-db.js';

/**
 * The two modes that work without Gemini, on the seeded kitchen (KAN-43).
 *
 * Built through `createLlm` with no key in the environment, which is how the
 * application builds them: a mode that reached for Gemini would fail here with
 * `NOT_CONFIGURED` rather than quietly succeed on somebody's machine.
 */

const NOW = new Date('2027-01-04T03:00:00.000Z');
const SERVICE_DATE = '2027-01-04';
const GOAL = 'Siapkan belanja untuk 4 Januari 2027.';
const GOLDEN = { drafts: 15, totalRupiah: 25_776_112n };

type Mode = 'live' | 'manual' | 'replay';

function golden() {
  const path = new URL(
    '../../../../packages/shared/fixtures/agent-run-golden.events.json',
    import.meta.url,
  );
  return parseGoldenRunFixture(JSON.parse(readFileSync(fileURLToPath(path), 'utf8')) as unknown);
}

/** What the panel draws from: which event, and which tool it is about. */
function shapeOf(events: readonly AgentEvent[]): string[] {
  return events.map((event) =>
    'toolName' in event ? `${event.event} ${event.toolName}` : event.event,
  );
}

describe('mode agen tanpa Gemini', () => {
  let prisma: PrismaClient;
  let stack: AgentStack;
  let target: { sppgId: string; periodId: string; createdById: string };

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
    stack = buildAgentStack(prisma, NOW);

    const sppg = await prisma.sppg.findUniqueOrThrow({ where: { code: SPPG_CODE } });
    const period = await prisma.period.findUniqueOrThrow({
      where: { sppgId_sequence: { sppgId: sppg.id, sequence: ACTIVE_PERIOD_SEQUENCE } },
    });
    const user = await prisma.user.findFirstOrThrow({
      where: { sppgId: sppg.id, role: 'PENGAWAS_KEUANGAN' },
    });
    target = { sppgId: sppg.id, periodId: period.id, createdById: user.id };
  });

  /** One run in a mode, from its row to where it stops. */
  async function runIn(mode: Mode, options: { goal?: string; llm?: LlmPort } = {}) {
    const goal = options.goal ?? GOAL;
    const config = new ConfigService(
      parseEnv({ DATABASE_URL: 'postgresql://uji', AGENT_MODE: mode }),
    );
    const llm = options.llm ?? createLlm(config, stack.runs);
    const runtime = new AgentRuntime(config, llm, () => NOW);
    const orchestrator = new Orchestrator(stack.runs, stack.tools, runtime);

    const { id: runId } = await stack.runs.createRun({
      ...target,
      startedAt: NOW,
      createdByRole: 'PENGAWAS_KEUANGAN',
      goal,
      serviceDates: [],
      promptVersion: PROMPT_VERSION,
      model: runtime.model,
      ruleConfigVersion: 1,
      mode: runtime.runMode,
    });
    const input: RunInput = {
      runId,
      goal,
      serviceDates: [],
      sppgName: 'SPPG Melati',
      ctx: {
        sppgId: target.sppgId,
        periodId: target.periodId,
        asOf: NOW,
        ruleConfigVersion: 1,
        runId,
      },
    };
    const events: AgentEvent[] = [];
    const outcome = await orchestrator.run(input, (event) => events.push(event));
    return { runId, input, orchestrator, events, outcome };
  }

  /** The live run a replay is made from, with the model's side written by hand. */
  async function recordLiveRun() {
    const requirements = await stack.tools.runTool(
      'compute_requirements',
      { serviceDates: [SERVICE_DATE] },
      { ...target, asOf: NOW, ruleConfigVersion: 1, runId: null },
    );
    const { lines } = (requirements.ok ? requirements.data : { lines: [] }) as {
      lines: { ingredientCode: string; shortfall: string }[];
    };
    const ingredientCodes = lines
      .filter((line) => Number(line.shortfall) > 0)
      .map((line) => line.ingredientCode);
    const recorded = await runIn('live', {
      llm: new ScriptedLlm([
        textTurn('{"steps":[{"id":"s1","tujuan":"Lihat menu","tool":"get_menu_plan"}]}'),
        callTurn('get_menu_plan', { startDate: SERVICE_DATE, endDate: SERVICE_DATE }),
        callTurn('compute_requirements', { serviceDates: [SERVICE_DATE] }),
        // Closes too early, is reminded, and carries on: the replay has to
        // walk through the orchestrator's own turns as well.
        textTurn('Kebutuhan sudah dihitung.'),
        callTurn('request_quotes', { ingredientCodes }),
        callTurn('collect_quotes', {}),
        callTurn('allocate_suppliers', { serviceDates: [SERVICE_DATE] }),
        callTurn('check_compliance', { phase: 'SOURCE' }),
        callTurn('request_approval', { gate: 'G1', reason: 'Draf PO sudah lolos aturan.' }),
      ]),
    });
    expect(recorded.outcome.status).toBe('WAITING_APPROVAL');
    return recorded;
  }

  async function draftsOnTheTable() {
    const drafts = await prisma.purchaseOrder.findMany({
      where: { periodId: target.periodId, status: 'DRAFT' },
    });
    return {
      drafts: drafts.length,
      totalRupiah: drafts.reduce((sum, draft) => sum + draft.totalRupiah, 0n),
    };
  }

  describe('manual', () => {
    it('mencapai G1 dengan belanja yang sama persis dengan golden run', async () => {
      const { runId, outcome, events } = await runIn('manual');

      expect(outcome).toMatchObject({ status: 'WAITING_APPROVAL', toolCallCount: 8 });
      expect(await draftsOnTheTable()).toEqual(GOLDEN);
      // The panel cannot tell the difference: same events, same tools, in order.
      expect(shapeOf(events)).toEqual(shapeOf(golden().map((frame) => frame.data)));

      const run = await prisma.agentRun.findUniqueOrThrow({
        where: { id: runId },
        include: { steps: true },
      });
      expect(run).toMatchObject({ mode: 'MANUAL', model: 'manual', status: 'WAITING_APPROVAL' });
      expect(new Set(run.steps.map((step) => step.model))).toEqual(new Set(['manual']));
      expect(await stack.audit.verifyActive()).toMatchObject({ valid: true });
    });

    it('berhenti RULE_FAILED tanpa putaran perbaikan', async () => {
      // A whole period cannot pass: one rice is above its ceiling on every
      // offer, which is an exception (G2) and not something to allocate around.
      const { runId, outcome } = await runIn('manual', { goal: 'Siapkan belanja satu periode.' });

      expect(outcome.status).toBe('STOPPED');
      expect(outcome.summary).toContain('BERAS-PREMIUM');
      const run = await prisma.agentRun.findUniqueOrThrow({
        where: { id: runId },
        include: { steps: { where: { toolName: 'allocate_suppliers' } } },
      });
      expect(run.errorCode).toBe('RULE_FAILED');
      expect(run.steps).toHaveLength(1);
    });

    it('menutup run yang dilanjutkan sesudah G1 disetujui', async () => {
      const { orchestrator, input } = await runIn('manual');

      const outcome = await orchestrator.resume(
        {
          ...input,
          approval: {
            gate: 'G1',
            approvalId: 'apr-1',
            approved: true,
            reason: null,
            rejectionCount: 0,
          },
        },
        () => undefined,
      );

      expect(outcome.status).toBe('COMPLETED');
    });
  });

  describe('replay', () => {
    it('memutar ulang run live terakhir sampai G1, dengan tool sungguhan', async () => {
      const source = await recordLiveRun();

      const { runId, outcome, events } = await runIn('replay');

      expect(outcome.status).toBe('WAITING_APPROVAL');
      expect(shapeOf(events)).toEqual(shapeOf(source.events));
      expect(await draftsOnTheTable()).toEqual(GOLDEN);
      const run = await prisma.agentRun.findUniqueOrThrow({
        where: { id: runId },
        include: { steps: { orderBy: { sequence: 'asc' } } },
      });
      expect(run).toMatchObject({ mode: 'REPLAY', model: `replay:${source.runId}` });
      expect(new Set(run.steps.map((step) => step.model))).toEqual(
        // The reminder is the orchestrator's own turn and has no model.
        new Set([`replay:${source.runId}`, null]),
      );
    });

    it('berhenti REPLAY_DIVERGED di langkah yang hasilnya berbeda', async () => {
      await recordLiveRun();
      // The stock that covered part of the day is gone, so the day is short of
      // a commodity the recorded RFQ never asked about.
      await prisma.stockItem.updateMany({ data: { quantity: 0 } });

      const { runId, outcome, events } = await runIn('replay');

      expect(outcome.status).toBe('STOPPED');
      expect(outcome.summary).toMatch(/langkah #\d+ \(allocate_suppliers\).*QUOTES_INCOMPLETE/u);
      expect(events.at(-1)).toMatchObject({
        event: 'run.stopped',
        reasonCode: 'REPLAY_DIVERGED',
      });
      const run = await prisma.agentRun.findUniqueOrThrow({ where: { id: runId } });
      expect(run).toMatchObject({ status: 'STOPPED', errorCode: 'REPLAY_DIVERGED' });
    });

    it('berhenti kalau rekamannya untuk hari di luar tujuan run ini', async () => {
      await recordLiveRun();

      const { outcome, events } = await runIn('replay', {
        goal: 'Siapkan belanja untuk 5 Januari 2027.',
      });

      expect(outcome.status).toBe('STOPPED');
      expect(outcome.summary).toMatch(/langkah #1 \(get_menu_plan\).*SERVICE_DATE_OUT_OF_SCOPE/u);
      expect(events.at(-1)).toMatchObject({ reasonCode: 'REPLAY_DIVERGED' });
    });

    it('gagal dengan petunjuk kalau belum ada rekaman', async () => {
      const { outcome } = await runIn('replay');

      expect(outcome.status).toBe('FAILED');
      expect(outcome.summary).toContain('AGENT_MODE=manual');
    });
  });
});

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
