import { jest } from '@jest/globals';
import type { AgentEvent, ToolName } from '@dapurjaga/shared';

import { ToolError } from '../../../tools/domain/errors.js';
import { toolFailure, type ToolOutcome } from '../../../tools/tool-registry.js';
import type { ToolRegistryService } from '../../../tools/tool-registry.service.js';
import type { ToolContext } from '../../../tools/domain/context.js';
import { MAX_REPAIR_ROUNDS } from '../../domain/limits.js';
import type { LlmContent, LlmFunctionCall, LlmPort, LlmTurnResult } from '../../domain/llm-port.js';
import type { AgentRunRepository } from '../../infrastructure/agent-run.repository.js';
import type { AgentRuntime } from '../../infrastructure/agent-runtime.js';
import { ScriptedLlm, type ScriptedTurn } from '../../infrastructure/scripted-llm.js';
import type { StoredStep } from '../../domain/resume.js';
import { Orchestrator, type RunInput } from '../orchestrator.js';

/**
 * The orchestrator under test, with everything around it faked.
 *
 * The database is a recorder, the clock is a counter, and the model answers
 * from a script. What is left is the loop itself, which is the only part these
 * tests are about.
 */

export const RUN_ID = 'run-test-1';

export const CTX: ToolContext = {
  sppgId: 'sppg-1',
  periodId: 'period-1',
  asOf: new Date('2027-01-03T03:00:00.000Z'),
  ruleConfigVersion: 1,
  runId: RUN_ID,
};

/** A model turn that calls one tool and says nothing. */
export function callTurn(name: ToolName, args: unknown = {}): ScriptedTurn {
  const call: LlmFunctionCall = { name, args, planStepId: null };
  return {
    kind: 'result',
    result: {
      // A real Gemini part carries a thought signature next to the call. Kept
      // here so the "sent back verbatim" test has something to lose.
      content: {
        role: 'model',
        parts: [{ functionCall: { name, args }, thoughtSignature: `sig-${name}` }],
      },
      text: null,
      functionCalls: [call],
      model: 'gemini-3.8-flash',
      usage: null,
    },
  };
}

/** A model turn that is plain text: a plan, or the closing summary. */
export function textTurn(text: string, model = 'gemini-3.8-flash'): ScriptedTurn {
  return {
    kind: 'result',
    result: {
      content: { role: 'model', parts: [{ text }, { thoughtSignature: 'sig-text' }] },
      text,
      functionCalls: [],
      model,
      usage: null,
    },
  };
}

/**
 * A model that keeps closing the run, whatever it is told.
 *
 * Three texts: the loop answers the first two with a reminder and stops the run
 * on the third (KAN-28). For the tests that are about something earlier in the
 * run and only need it to end.
 */
export const GIVE_UP: readonly ScriptedTurn[] = [
  textTurn('Selesai.'),
  textTurn('Selesai.'),
  textTurn('Selesai.'),
];

export const VALID_PLAN = JSON.stringify({
  steps: [
    { id: 's1', tujuan: 'Lihat menu hari itu', tool: 'get_menu_plan' },
    { id: 's2', tujuan: 'Periksa aturan atas draf', tool: 'check_compliance' },
  ],
});

/** Every step the fake repository was asked to write. */
export interface RecordedStep {
  sequence: number;
  type: string;
  toolName: string | null;
  args: unknown;
  result: unknown;
  modelContent: unknown;
  isError: boolean;
  errorCode: string | null;
  model: string | null;
  startedAt: Date | null;
  modelDurationMs: number | null;
  quotaWaitMs: number | null;
  /** The audit event the step carried, if any (T-34). */
  audit: Record<string, unknown> | null;
  /** What else went on the trail with it, such as a flagged text (T-55). */
  alsoAudit: readonly Record<string, unknown>[];
}

export interface Harness {
  orchestrator: Orchestrator;
  llm: ScriptedLlm;
  events: AgentEvent[];
  steps: RecordedStep[];
  toolCalls: { name: string; args: unknown }[];
  /** The phase the tools were declared for, once per stretch of the loop. */
  phases: string[];
  finished: {
    status: string;
    phase: string;
    stoppedReason: string | null;
    errorCode: string | null;
    errorMessage: string | null;
  } | null;
  savedPlan: unknown;
  input: RunInput;
  /** Milliseconds the fake clock advances per reading. */
  tickMs: number;
  /** What the process reports as lost; raise it to freeze the run (`ProcessPulse`). */
  lostMs: number;
  /** Whether the run was let go of for another process to carry on. */
  released: boolean;
}

export interface HarnessOptions {
  turns: readonly ScriptedTurn[];
  /** Another planner in the model's seat, in place of the script. */
  llm?: LlmPort;
  /** Answers per tool name; a missing tool behaves as unknown. */
  tools?: Partial<Record<ToolName, () => ToolOutcome>>;
  /** Tools declared in each phase. Defaults to the two the plan uses. */
  declared?: readonly ToolName[];
  limits?: { maxToolCalls: number; maxRunMs: number };
  tickMs?: number;
  /** The real registry, for the tests about which tools a run is given. */
  registry?: ToolRegistryService;
  /** Zero is what `AGENT_MODE=manual` runs with. */
  maxRepairRounds?: number;
}

/**
 * Builds the harness.
 *
 * The clock advances a fixed amount on every reading rather than following real
 * time, so a test about the five-minute limit finishes immediately and a test
 * about anything else is not affected by how slow the machine is.
 */
export function buildHarness(options: HarnessOptions): Harness {
  const events: AgentEvent[] = [];
  const steps: RecordedStep[] = [];
  const toolCalls: { name: string; args: unknown }[] = [];
  const phases: string[] = [];
  const declared = options.declared ?? (['get_menu_plan', 'check_compliance'] as const);

  const harness: Harness = {
    orchestrator: undefined as unknown as Orchestrator,
    llm: new ScriptedLlm(options.turns),
    events,
    steps,
    toolCalls,
    phases,
    finished: null,
    savedPlan: null,
    tickMs: options.tickMs ?? 0,
    lostMs: 0,
    released: false,
    input: {
      runId: RUN_ID,
      goal: 'Siapkan belanja untuk 4 Januari 2027.',
      serviceDates: ['2027-01-04'],
      sppgName: 'SPPG Melati',
      ctx: CTX,
    },
  };

  let now = CTX.asOf.getTime();
  const clock = (): Date => {
    const current = new Date(now);
    now += harness.tickMs;
    return current;
  };

  const runs = {
    savePlan: jest.fn(async (input: { plan: unknown }) => {
      harness.savedPlan = input.plan;
      return Promise.resolve();
    }),
    // A resume reads back what this same run wrote, as it would from Postgres.
    findStepsForResume: jest.fn(async (): Promise<StoredStep[]> => Promise.resolve([...steps])),
    setStatus: jest.fn(async () => Promise.resolve()),
    setModel: jest.fn(async () => Promise.resolve()),
    releaseRun: jest.fn(async () => {
      harness.released = true;
      return Promise.resolve();
    }),
    finishRun: jest.fn(async (input: Record<string, unknown>) => {
      harness.finished = {
        status: String(input.status),
        phase: String(input.phase),
        stoppedReason: (input.stoppedReason as string | null) ?? null,
        errorCode: (input.errorCode as string | null) ?? null,
        errorMessage: (input.errorMessage as string | null) ?? null,
      };
      return Promise.resolve();
    }),
    recordStep: jest.fn(async (input: Record<string, unknown>) => {
      steps.push({
        sequence: Number(input.sequence),
        type: String(input.type),
        toolName: (input.toolName as string | null) ?? null,
        args: input.args,
        result: input.result,
        modelContent: input.modelContent,
        isError: Boolean(input.isError),
        errorCode: (input.errorCode as string | null) ?? null,
        model: (input.model as string | null) ?? null,
        startedAt: (input.startedAt as Date | null) ?? null,
        modelDurationMs: (input.modelDurationMs as number | null) ?? null,
        quotaWaitMs: (input.quotaWaitMs as number | null) ?? null,
        audit: (input.audit as Record<string, unknown> | null) ?? null,
        alsoAudit: (input.alsoAudit as Record<string, unknown>[] | undefined) ?? [],
      });
      return Promise.resolve();
    }),
  } as unknown as AgentRunRepository;

  const registry = {
    getDeclarations: (phase: string) => {
      phases.push(phase);
      return declared.map((name) => ({
        name,
        description: `tool ${name}`,
        parameters: { type: 'object', properties: {} },
      }));
    },
    runTool: async (name: string, rawArgs: unknown): Promise<ToolOutcome> => {
      toolCalls.push({ name, args: rawArgs });
      const answer = options.tools?.[name as ToolName];
      if (answer === undefined) {
        return Promise.resolve(
          toolFailure(name, new ToolError('TOOL_NOT_FOUND', `Tool ${name} tidak ada.`)),
        );
      }
      return Promise.resolve(answer());
    },
  } as unknown as ToolRegistryService;

  const runtime = {
    llm: options.llm ?? harness.llm,
    clock,
    mode: 'live',
    model: 'gemini-3.8-flash',
    fallbackModel: 'gemini-3.5-flash-lite',
    limits: options.limits ?? { maxToolCalls: 40, maxRunMs: 300_000 },
    maxRepairRounds: options.maxRepairRounds ?? MAX_REPAIR_ROUNDS,
    pulse: { lostMs: () => harness.lostMs },
  } as unknown as AgentRuntime;

  harness.orchestrator = new Orchestrator(runs, options.registry ?? registry, runtime);
  return harness;
}

/** A tool answer that succeeded, with whatever summary the test needs. */
export function ok(data: unknown): () => ToolOutcome {
  return () => ({ ok: true, tool: 'get_menu_plan', data });
}

/** A tool answer that refused its arguments, as the registry would. */
export function invalidArgs(message = 'serviceDate wajib diisi.'): () => ToolOutcome {
  return () => toolFailure('get_menu_plan', new ToolError('INVALID_ARGUMENTS', message));
}

/** The model turns the harness collected, for the verbatim-history tests. */
export function historyOf(harness: Harness, turnIndex: number): readonly LlmContent[] {
  return harness.llm.requests[turnIndex]?.contents ?? [];
}

export function resultOf(turn: ScriptedTurn): LlmTurnResult {
  if (turn.kind !== 'result') {
    throw new Error('Giliran ini bukan hasil.');
  }
  return turn.result;
}

export function eventNames(harness: Harness): string[] {
  return harness.events.map((event) => event.event);
}

export function emitTo(harness: Harness): (event: AgentEvent) => void {
  return (event) => {
    harness.events.push(event);
  };
}
