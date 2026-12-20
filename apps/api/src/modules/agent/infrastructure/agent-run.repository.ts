import { Injectable } from '@nestjs/common';
import type { AgentPlan, AgentRunStatus, AgentPhase, ToolName } from '@dapurjaga/shared';

import { Prisma } from '../../../generated/prisma/client.js';
import { PrismaService } from '../../../prisma/prisma.service.js';

/**
 * The run's rows (T-32, BACKEND.md §1).
 *
 * `AgentRun` and `AgentStep` are what makes a run explainable after the fact,
 * which is the whole of NFR-3: the goal, the prompt version, the model, the
 * rule version, the plan, and one row per turn with Gemini's own content kept
 * verbatim. Nothing in the API serves that content to a client — it exists for
 * the audit replay and for resuming a conversation (AI_AGENT.md §6).
 *
 * The chained hashes and the full history endpoint are T-34. `recordStep` is
 * the single place a step is written, so that task has one function to extend
 * rather than a dozen call sites to find.
 */

/** Who and what a run is for, before auth exists. */
export interface RunTargetRow {
  sppgId: string;
  sppgName: string;
  periodId: string;
  createdById: string;
}

export interface CreateRunInput {
  periodId: string;
  createdById: string;
  goal: string;
  promptVersion: string;
  model: string;
  ruleConfigVersion: number;
  mode: 'LIVE' | 'REPLAY' | 'MANUAL';
}

export interface RecordStepInput {
  agentRunId: string;
  sequence: number;
  type: 'PLAN' | 'MODEL_MESSAGE' | 'TOOL_CALL' | 'OBSERVATION' | 'APPROVAL_WAIT';
  toolName: ToolName | null;
  args: unknown;
  /** The summary kept for the panel and the history, never a table dump. */
  result: unknown;
  /** Gemini's response content, verbatim. Never served over the API. */
  modelContent: unknown;
  isError: boolean;
  errorCode: string | null;
  errorMessage: string | null;
  durationMs: number;
}

export interface FinishRunInput {
  runId: string;
  status: AgentRunStatus;
  phase: AgentPhase;
  toolCallCount: number;
  stoppedReason: string | null;
  errorCode: string | null;
  errorMessage: string | null;
  finishedAt: Date;
}

@Injectable()
export class AgentRunRepository {
  public constructor(private readonly prisma: PrismaService) {}

  /**
   * The kitchen, period and requester a run belongs to.
   *
   * There is no authentication yet, so a run targets the one `ACTIVE` period of
   * the one kitchen in the data set, and the requester is its Pengawas
   * Keuangan (recorded as an assumption in the PR). Kept as its own query so
   * that when `POST /agent-runs` grows a JWT, only this method changes: the
   * period then comes from the caller's kitchen and the user from the token.
   *
   * A locked period is excluded. G5 makes every write to a period a 409
   * (BACKEND.md §2.9), and an agent that planned a shopping list it could not
   * save would be worse than one that refused to start.
   */
  public async findActiveTarget(): Promise<RunTargetRow | null> {
    const period = await this.prisma.period.findFirst({
      where: { status: 'ACTIVE', lockedAt: null },
      orderBy: [{ sequence: 'desc' }],
      select: {
        id: true,
        sppg: {
          select: {
            id: true,
            name: true,
            users: {
              where: { role: 'PENGAWAS_KEUANGAN' },
              orderBy: { createdAt: 'asc' },
              take: 1,
              select: { id: true },
            },
          },
        },
      },
    });

    const requesterId = period?.sppg.users[0]?.id;
    if (period === null || requesterId === undefined) {
      return null;
    }
    return {
      sppgId: period.sppg.id,
      sppgName: period.sppg.name,
      periodId: period.id,
      createdById: requesterId,
    };
  }

  public async createRun(input: CreateRunInput): Promise<{ id: string }> {
    return this.prisma.agentRun.create({
      data: {
        periodId: input.periodId,
        createdById: input.createdById,
        goal: input.goal,
        status: 'PLANNING',
        phase: 'PLAN',
        mode: input.mode,
        promptVersion: input.promptVersion,
        model: input.model,
        ruleConfigVersion: input.ruleConfigVersion,
      },
      select: { id: true },
    });
  }

  /** The plan, stored before the first tool runs (AI_AGENT.md §2). */
  public async savePlan(runId: string, plan: AgentPlan): Promise<void> {
    await this.prisma.agentRun.update({
      where: { id: runId },
      data: { plan: { steps: [...plan.steps] } },
    });
  }

  public async setStatus(runId: string, status: AgentRunStatus, phase: AgentPhase): Promise<void> {
    await this.prisma.agentRun.update({ where: { id: runId }, data: { status, phase } });
  }

  public async setModel(runId: string, model: string): Promise<void> {
    await this.prisma.agentRun.update({ where: { id: runId }, data: { model } });
  }

  public async finishRun(input: FinishRunInput): Promise<void> {
    await this.prisma.agentRun.update({
      where: { id: input.runId },
      data: {
        status: input.status,
        phase: input.phase,
        toolCallCount: input.toolCallCount,
        stoppedReason: input.stoppedReason,
        errorCode: input.errorCode,
        errorMessage: input.errorMessage,
        finishedAt: input.finishedAt,
      },
    });
  }

  /**
   * One turn of the run.
   *
   * The single write point for `AgentStep`, named so T-34 can hang the audit
   * chain here: that task adds a `beforeHash`/`afterHash` pair and an
   * `AuditEvent`, and it should be one function to change and not a search
   * through the orchestrator.
   */
  public async recordStep(input: RecordStepInput): Promise<void> {
    await this.prisma.agentStep.create({
      data: {
        agentRunId: input.agentRunId,
        sequence: input.sequence,
        type: input.type,
        toolName: input.toolName,
        args: toJson(input.args),
        result: toJson(input.result),
        modelContent: toJson(input.modelContent),
        isError: input.isError,
        errorCode: input.errorCode,
        errorMessage: input.errorMessage,
        durationMs: input.durationMs,
      },
    });
  }

  public async findRunWithSteps(runId: string): Promise<AgentRunRow | null> {
    return this.prisma.agentRun.findUnique({
      where: { id: runId },
      select: {
        id: true,
        periodId: true,
        goal: true,
        status: true,
        phase: true,
        mode: true,
        promptVersion: true,
        model: true,
        ruleConfigVersion: true,
        plan: true,
        toolCallCount: true,
        stoppedReason: true,
        errorCode: true,
        errorMessage: true,
        startedAt: true,
        finishedAt: true,
        steps: {
          orderBy: { sequence: 'asc' },
          // `modelContent` is deliberately not selected: the raw Gemini turn
          // never leaves the database (BACKEND.md §8).
          select: {
            sequence: true,
            type: true,
            toolName: true,
            result: true,
            isError: true,
            errorCode: true,
            durationMs: true,
            createdAt: true,
          },
        },
      },
    });
  }
}

/**
 * Prisma's nullable Json column takes a value or its own null marker.
 *
 * `undefined` would mean "leave the column alone", which is wrong on an insert:
 * a step with no arguments has no arguments, and saying so is the honest row.
 */
function toJson(value: unknown): Prisma.InputJsonValue | typeof Prisma.DbNull {
  return value ?? Prisma.DbNull;
}

export interface AgentRunStepRow {
  sequence: number;
  type: string;
  toolName: string | null;
  result: unknown;
  isError: boolean;
  errorCode: string | null;
  durationMs: number | null;
  createdAt: Date;
}

export interface AgentRunRow {
  id: string;
  periodId: string;
  goal: string;
  status: string;
  phase: string;
  mode: string;
  promptVersion: string;
  model: string;
  ruleConfigVersion: number;
  plan: unknown;
  toolCallCount: number;
  stoppedReason: string | null;
  errorCode: string | null;
  errorMessage: string | null;
  startedAt: Date;
  finishedAt: Date | null;
  steps: AgentRunStepRow[];
}
