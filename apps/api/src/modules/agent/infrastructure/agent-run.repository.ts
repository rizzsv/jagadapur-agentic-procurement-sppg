import { Injectable } from '@nestjs/common';
import {
  InvoiceMatchResultSchema,
  type AgentPhase,
  type AgentPlan,
  type AgentRunStatus,
  type ToolName,
  type UserRole,
} from '@dapurjaga/shared';
import { z } from 'zod';

import { assertPeriodWritable } from '../../../common/period/period-lock.js';
import { AuditService } from '../../audit/application/audit.service.js';
import type { AuditRecordInput } from '../../audit/domain/event.js';
import { hashEntity } from '../../audit/domain/hash.js';
import { Prisma } from '../../../generated/prisma/client.js';
import type { ClaimOutcome } from '../domain/claim-run.js';
import type { MatchOutcome } from '../domain/match-run.js';
import type { PaymentOutcome } from '../domain/payment-run.js';
import {
  aliveSince,
  findAdmissionRefusal,
  RunNotAdmittedError,
  RunTakenOverError,
  windowStart,
  type RunAdmissionLimits,
} from '../domain/run-admission.js';
import { PrismaService } from '../../../prisma/prisma.service.js';

import type { RecordedStep, RecordingSource } from './recorded-llm.js';

/**
 * The run's rows (T-32, BACKEND.md §1).
 *
 * `AgentRun` and `AgentStep` are what makes a run explainable after the fact,
 * which is the whole of NFR-3: the goal, the prompt version, the model, the
 * rule version, the plan, and one row per turn with Gemini's own content kept
 * verbatim. Nothing in the API serves that content to a client — it exists for
 * the audit replay and for resuming a conversation (AI_AGENT.md §6).
 *
 * Every method that writes also writes its `AuditEvent`, in the same
 * transaction as the row it describes (T-34, BACKEND.md rule 7). `recordStep`
 * is still the single place a step is written, which is why the step and its
 * `AGENT_TOOL_CALLED` event could be made atomic by changing one function
 * rather than a dozen call sites.
 */

/** Who and what a run is for, before auth exists. */
export interface RunTargetRow {
  sppgId: string;
  sppgName: string;
  periodId: string;
  createdById: string;
}

export interface CreateRunInput {
  sppgId: string;
  /** The role on the token, recorded on the event so the trail is readable. */
  createdByRole: UserRole;
  periodId: string;
  /** The run's own clock, so the first event is dated by the run, not by now. */
  startedAt: Date;
  createdById: string;
  goal: string;
  /** The days the request named, kept so a resumed run rebuilds the same prompt. */
  serviceDates: readonly string[];
  promptVersion: string;
  model: string;
  ruleConfigVersion: number;
  mode: 'LIVE' | 'REPLAY' | 'MANUAL';
}

/** Everything `Orchestrator.resume` needs to rebuild a paused run (T-38). */
/** What `finishRun` needs to stop a run, and not a field more. */
export interface StopTargetRow {
  status: AgentRunStatus;
  phase: AgentPhase;
  toolCallCount: number;
  sppgId: string;
}

/** Where a run stands, and how it ended if it did. */
export interface StreamStateRow {
  status: AgentRunStatus;
  phase: AgentPhase;
  toolCallCount: number;
  stoppedReason: string | null;
  errorCode: string | null;
  finishedAt: Date | null;
}

export interface ResumeTargetRow {
  runId: string;
  status: AgentRunStatus;
  goal: string;
  serviceDates: string[];
  sppgId: string;
  sppgName: string;
  periodId: string;
  ruleConfigVersion: number;
  /** The run's own clock, so a resumed run reads the same day it planned for. */
  startedAt: Date;
  /** When somebody last wrote the row, which tells a live run from an orphan. */
  updatedAt: Date;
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
  /** When the turn began. Null when nothing timed it, which a fake clock can. */
  startedAt: Date | null;
  durationMs: number;
  /** Which model answered this turn; null on a step no model produced. */
  model: string | null;
  promptTokens: number | null;
  responseTokens: number | null;
  /** Tokens spent thinking, when the model reported them (KAN-21). */
  thoughtTokens: number | null;
  /** How long the model turn behind this step took, quota waits included. */
  modelDurationMs: number | null;
  /** How much of that was spent waiting for a per-minute quota (KAN-43). */
  quotaWaitMs: number | null;
  /**
   * The event this step is, minus the step id it cannot know yet.
   *
   * The orchestrator decides which action a step amounts to (a tool call, a
   * plan) and this method ties it to the row it just wrote, so neither the
   * event nor the step can exist without the other.
   */
  audit: Omit<AuditRecordInput, 'stepId'> | null;
  /** What else this step put on the trail, such as a suspicious text it read. */
  alsoAudit?: readonly Omit<AuditRecordInput, 'stepId'>[];
}

export interface SavePlanInput {
  sppgId: string;
  runId: string;
  plan: AgentPlan;
  promptVersion: string;
  occurredAt: Date;
}

export interface FinishRunInput {
  sppgId: string;
  runId: string;
  status: AgentRunStatus;
  phase: AgentPhase;
  toolCallCount: number;
  stoppedReason: string | null;
  /** What the trail says instead, when the reason quotes a person. */
  auditedReason?: string | undefined;
  errorCode: string | null;
  errorMessage: string | null;
  finishedAt: Date;
  /**
   * How many steps the loop knows of. More than that in the database means
   * another process carried the run on, and the ending is no longer this one's.
   */
  knownSteps?: number;
}

@Injectable()
export class AgentRunRepository implements RecordingSource {
  public constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  /**
   * The kitchen, period and requester a run belongs to.
   *
   * The requester is the signed-in user and the kitchen is theirs, both from
   * the token (KAN-31). Before authentication existed this method guessed: the
   * one `ACTIVE` period in the data set, requested by its Pengawas Keuangan.
   * That guess was isolated here on purpose so that landing the JWT changed one
   * query and nothing else, which is what happened.
   *
   * `sppgId` as an argument and never a filter the caller can widen: a run that
   * took its kitchen from anywhere but the token would let a signed-in user set
   * the agent loose on somebody else's period.
   *
   * A locked period is excluded. G5 makes every write to a period a 409
   * (BACKEND.md §2.9), and an agent that planned a shopping list it could not
   * save would be worse than one that refused to start.
   */
  public async findActiveTarget(requester: {
    userId: string;
    sppgId: string;
  }): Promise<RunTargetRow | null> {
    const period = await this.prisma.period.findFirst({
      where: { sppgId: requester.sppgId, status: 'ACTIVE', lockedAt: null },
      orderBy: [{ sequence: 'desc' }],
      select: { id: true, sppg: { select: { id: true, name: true } } },
    });
    if (period === null) {
      return null;
    }

    return {
      sppgId: period.sppg.id,
      sppgName: period.sppg.name,
      periodId: period.id,
      createdById: requester.userId,
    };
  }

  /**
   * The period a closing goal is about (T-51), or null when there is none.
   *
   * By its number, locked or not, so the caller can say which it is. Without a
   * number, the latest one that has ended and is still open.
   */
  public async findClosingTarget(
    requester: { userId: string; sppgId: string },
    goal: { sequence: number | null; today: string },
  ): Promise<(RunTargetRow & { sequence: number; isLocked: boolean }) | null> {
    const period = await this.prisma.period.findFirst({
      where: {
        sppgId: requester.sppgId,
        ...(goal.sequence === null
          ? { lockedAt: null, endDate: { lt: new Date(`${goal.today}T00:00:00.000Z`) } }
          : { sequence: goal.sequence }),
      },
      orderBy: [{ sequence: 'desc' }],
      select: {
        id: true,
        sequence: true,
        lockedAt: true,
        sppg: { select: { id: true, name: true } },
      },
    });
    return period === null
      ? null
      : {
          sppgId: period.sppg.id,
          sppgName: period.sppg.name,
          periodId: period.id,
          createdById: requester.userId,
          sequence: period.sequence,
          isLocked: period.lockedAt !== null,
        };
  }

  /** Whether a period is locked now, and with how much left (T-51). */
  public async findLock(periodId: string): Promise<{ isLocked: boolean; carryOutRupiah: string }> {
    const { lockedAt, carryOutRupiah } = await this.prisma.period.findUniqueOrThrow({
      where: { id: periodId },
      select: { lockedAt: true, carryOutRupiah: true },
    });
    return { isLocked: lockedAt !== null, carryOutRupiah: carryOutRupiah.toString() };
  }

  /**
   * The run's row and its `AGENT_RUN_STARTED` event, in one transaction.
   *
   * The goal is recorded in the event as its length and nothing else. It is the
   * user's own prose, it is already on `AgentRun.goal`, and copying it into the
   * trail would put free text — the one field an attacker controls — inside a
   * hash that the audit page then renders.
   *
   * With `limits`, the run is counted against everybody's before its row is
   * written, and `RunNotAdmittedError` leaves nothing behind. `POST /agent-runs`
   * always passes them.
   */
  public async createRun(
    input: CreateRunInput,
    limits?: RunAdmissionLimits,
  ): Promise<{ id: string }> {
    return this.prisma.$transaction(async (tx) => {
      await assertPeriodWritable(tx, input.periodId);
      if (limits !== undefined) {
        await assertAdmitted(tx, limits, input.startedAt);
      }
      const run = await tx.agentRun.create({
        data: {
          periodId: input.periodId,
          createdById: input.createdById,
          goal: input.goal,
          serviceDates: [...input.serviceDates],
          status: 'PLANNING',
          phase: 'PLAN',
          mode: input.mode,
          promptVersion: input.promptVersion,
          model: input.model,
          ruleConfigVersion: input.ruleConfigVersion,
        },
        select: { id: true },
      });

      // `USER`, not `AGENT`: a person pressed the button, and the rest of the
      // run is what the agent did on their behalf. Recording the start as the
      // agent's own act would make the trail unable to answer the first
      // question anybody asks of it — who set this going (SECURITY.md).
      await this.audit.record(tx, {
        sppgId: input.sppgId,
        occurredAt: input.startedAt,
        actorType: 'USER',
        actorId: input.createdById,
        actorRole: input.createdByRole,
        action: 'AGENT_RUN_STARTED',
        entityType: 'AgentRun',
        entityId: run.id,
        runId: run.id,
        stepId: null,
        beforeHash: null,
        afterHash: null,
        data: {
          goalLength: input.goal.length,
          promptVersion: input.promptVersion,
          model: input.model,
          ruleConfigVersion: input.ruleConfigVersion,
          mode: input.mode,
          periodId: input.periodId,
        },
      });

      return run;
    });
  }

  /**
   * The plan, stored before the first tool runs (AI_AGENT.md §2), with its
   * event.
   *
   * The event carries the number of steps and a hash of the plan, not the plan
   * itself: the plan is on the run's own row, and the hash is what proves the
   * row still holds the plan the agent actually announced.
   */
  public async savePlan(input: SavePlanInput): Promise<void> {
    await this.prisma.$transaction(async (tx) => {
      await tx.agentRun.update({
        where: { id: input.runId },
        data: { plan: { steps: [...input.plan.steps] } },
      });

      await this.audit.record(tx, {
        sppgId: input.sppgId,
        occurredAt: input.occurredAt,
        actorType: 'AGENT',
        actorId: null,
        actorRole: null,
        action: 'AGENT_PLAN_CREATED',
        entityType: 'AgentRun',
        entityId: input.runId,
        runId: input.runId,
        stepId: null,
        beforeHash: null,
        afterHash: hashEntity({ steps: input.plan.steps }),
        data: { stepCount: input.plan.steps.length, promptVersion: input.promptVersion },
      });
    });
  }

  public async setStatus(runId: string, status: AgentRunStatus, phase: AgentPhase): Promise<void> {
    await this.prisma.agentRun.update({ where: { id: runId }, data: { status, phase } });
  }

  public async setModel(runId: string, model: string): Promise<void> {
    await this.prisma.agentRun.update({ where: { id: runId }, data: { model } });
  }

  /**
   * The run's last row update and the event that closes its trail.
   *
   * `stoppedReason` and `errorMessage` are recorded, because "why did this run
   * stop" is the first question anyone asks of a finished run and both are
   * written by this system rather than by a model or a supplier.
   */
  public async finishRun(input: FinishRunInput): Promise<void> {
    await this.prisma.$transaction(async (tx) => {
      if (input.knownSteps !== undefined) {
        const newer = await tx.agentStep.count({
          where: { agentRunId: input.runId, sequence: { gte: input.knownSteps } },
        });
        if (newer > 0) {
          throw new RunTakenOverError(input.runId);
        }
      }
      await tx.agentRun.update({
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

      await this.audit.record(tx, {
        sppgId: input.sppgId,
        occurredAt: input.finishedAt,
        actorType: 'AGENT',
        actorId: null,
        actorRole: null,
        action: FINISH_ACTIONS[input.status] ?? 'AGENT_RUN_FAILED',
        entityType: 'AgentRun',
        entityId: input.runId,
        runId: input.runId,
        stepId: null,
        beforeHash: null,
        afterHash: null,
        data: {
          status: input.status,
          phase: input.phase,
          toolCallCount: input.toolCallCount,
          stoppedReason: input.auditedReason ?? input.stoppedReason,
          errorCode: input.errorCode,
          errorMessage: input.errorMessage,
        },
      });
    });
  }

  /**
   * One turn of the run.
   *
   * The single write point for `AgentStep`, named so T-34 can hang the audit
   * chain here: that task adds a `beforeHash`/`afterHash` pair and an
   * `AuditEvent`, and it should be one function to change and not a search
   * through the orchestrator.
   *
   * Throws `RunTakenOverError` when this turn is already there: another process
   * has carried the run on.
   */
  public async recordStep(input: RecordStepInput): Promise<void> {
    try {
      await this.writeStep(input);
    } catch (error) {
      const { agentRunId, sequence } = input;
      const taken = await this.prisma.agentStep
        .count({ where: { agentRunId, sequence } })
        .catch(() => 0);
      throw taken > 0 ? new RunTakenOverError(agentRunId) : error;
    }
  }

  private async writeStep(input: RecordStepInput): Promise<void> {
    await this.prisma.$transaction(async (tx) => {
      const step = await tx.agentStep.create({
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
          startedAt: input.startedAt,
          durationMs: input.durationMs,
          model: input.model,
          promptTokens: input.promptTokens,
          responseTokens: input.responseTokens,
          thoughtTokens: input.thoughtTokens,
          modelDurationMs: input.modelDurationMs,
          quotaWaitMs: input.quotaWaitMs,
        },
        select: { id: true },
      });

      if (input.type === 'TOOL_CALL') {
        // Counted as it happens, not only when the run finishes (T-38).
        //
        // A run that pauses on an approval never reaches `finishRun`, and
        // before this the column stayed at zero for as long as the gate was
        // open — so the panel read "0 tool call" for a run that had just made
        // eight. The orchestrator still writes the absolute figure when it
        // finishes, and the two agree because a resumed run restores its count
        // from these same rows.
        await tx.agentRun.update({
          where: { id: input.agentRunId },
          data: { toolCallCount: { increment: 1 } },
        });
      }

      for (const event of [input.audit, ...(input.alsoAudit ?? [])]) {
        if (event !== null) {
          await this.audit.record(tx, { ...event, stepId: step.id });
        }
      }
    });
  }

  /**
   * The paused run, as `resume` needs it (T-38 decision 6).
   *
   * `startedAt` comes back as the run's clock rather than `now`, so a run that
   * resumes twelve hours later still reads the service day it planned for and
   * the mock still answers the same way. A resumed run that silently moved to
   * today would be a different run wearing the same id (NFR-3).
   */
  /**
   * Just enough to end a run from outside the loop (KAN-21 decision 5).
   *
   * Its own read rather than `findRunWithSteps`, which carries every step and
   * no `sppgId` — the audit event needs the kitchen and nothing needs the
   * steps. A caller that only wants to stop a run should not pull its whole
   * history to do it.
   */
  public async findStopTarget(runId: string): Promise<StopTargetRow | null> {
    const run = await this.prisma.agentRun.findUnique({
      where: { id: runId },
      select: {
        status: true,
        phase: true,
        toolCallCount: true,
        period: { select: { sppgId: true } },
      },
    });
    if (run === null) {
      return null;
    }
    return {
      status: run.status,
      phase: run.phase,
      toolCallCount: run.toolCallCount,
      sppgId: run.period.sppgId,
    };
  }

  public async findResumeTarget(runId: string): Promise<ResumeTargetRow | null> {
    const run = await this.prisma.agentRun.findUnique({
      where: { id: runId },
      select: {
        id: true,
        status: true,
        goal: true,
        serviceDates: true,
        periodId: true,
        ruleConfigVersion: true,
        startedAt: true,
        updatedAt: true,
        period: { select: { sppgId: true, sppg: { select: { name: true } } } },
      },
    });
    if (run === null) {
      return null;
    }

    const dates = z.array(z.string()).safeParse(run.serviceDates);
    return {
      runId: run.id,
      status: run.status,
      goal: run.goal,
      serviceDates: dates.success ? dates.data : [],
      sppgId: run.period.sppgId,
      sppgName: run.period.sppg.name,
      periodId: run.periodId,
      ruleConfigVersion: run.ruleConfigVersion,
      startedAt: run.startedAt,
      updatedAt: run.updatedAt,
    };
  }

  /**
   * Takes a run to carry on, or says that somebody else just did.
   *
   * One conditional update, so of two processes that saw the same row only one
   * gets it. It also renews `updatedAt`, which is what marks the run as live, and
   * leaves `RESUMABLE` behind, or the next process to look would claim it again.
   */
  public async claimRun(seen: {
    runId: string;
    status: AgentRunStatus;
    updatedAt: Date;
  }): Promise<boolean> {
    const { count } = await this.prisma.agentRun.updateMany({
      where: { id: seen.runId, status: seen.status, updatedAt: seen.updatedAt },
      data: {
        updatedAt: new Date(),
        ...(seen.status === 'RESUMABLE' ? { status: 'RUNNING' as const } : {}),
      },
    });
    return count === 1;
  }

  /** The heartbeat of a run being worked on. A released run stays released. */
  public async renewRun(runId: string): Promise<void> {
    await this.prisma.agentRun.updateMany({
      where: {
        id: runId,
        status: { in: ['PLANNING', 'RUNNING'] },
        updatedAt: { gt: RELEASED_AT },
      },
      data: { updatedAt: new Date() },
    });
  }

  /**
   * Lets go of an interrupted run, so the next open stream may take it at once.
   *
   * Not when somebody already did: `knownSteps` is how far this process got.
   */
  public async releaseRun(runId: string, knownSteps: number): Promise<void> {
    await this.prisma.agentRun.updateMany({
      where: {
        id: runId,
        status: { in: ['PLANNING', 'RUNNING'] },
        steps: { none: { sequence: { gte: knownSteps } } },
      },
      data: { updatedAt: RELEASED_AT },
    });
  }

  /** What the stream needs to know when it opens, and every few seconds after. */
  public async findStreamState(runId: string): Promise<StreamStateRow | null> {
    return this.prisma.agentRun.findUnique({
      where: { id: runId },
      select: {
        status: true,
        phase: true,
        toolCallCount: true,
        stoppedReason: true,
        errorCode: true,
        finishedAt: true,
      },
    });
  }

  /**
   * Every turn of a run, with Gemini's own content, for a resume (T-38).
   *
   * The one read in this repository that selects `modelContent`, and it does
   * not serve it over the API: a paused run is continued by replaying those
   * turns verbatim, because a thought signature rebuilt from text is rejected
   * on exactly this path (AI_AGENT.md §6). It goes from the database into the
   * next request to Gemini and nowhere else.
   */
  public async findStepsForResume(runId: string): Promise<StoredStepRow[]> {
    return this.prisma.agentStep.findMany({
      where: { agentRunId: runId },
      orderBy: { sequence: 'asc' },
      select: {
        type: true,
        toolName: true,
        args: true,
        result: true,
        isError: true,
        modelContent: true,
        model: true,
      },
    });
  }

  /**
   * The run a replay takes its answers from (KAN-43 decision 7).
   *
   * Always one of the same kitchen that opened G1: a recording that never got
   * there cannot bring a replay there. Unnamed, it is the latest live run, so
   * that a replay is not made of replays.
   */
  public async findRecordedRun(query: {
    sppgId: string;
    runId: string | null;
  }): Promise<{ id: string; goal: string } | null> {
    return this.prisma.agentRun.findFirst({
      where: {
        ...(query.runId === null ? { mode: 'LIVE' } : { id: query.runId }),
        period: { sppgId: query.sppgId },
        approvals: { some: { gate: 'G1' } },
      },
      orderBy: { startedAt: 'desc' },
      select: { id: true, goal: true },
    });
  }

  /** The recorded steps, model turns verbatim. Like a resume, never served. */
  public async findRecordedSteps(runId: string): Promise<RecordedStep[]> {
    return this.prisma.agentStep.findMany({
      where: { agentRunId: runId },
      orderBy: { sequence: 'asc' },
      select: {
        sequence: true,
        type: true,
        toolName: true,
        args: true,
        isError: true,
        errorCode: true,
        modelContent: true,
      },
    });
  }

  /** Where these invoices' payments stand, for a payment run's summary (T-43). */
  public async findPaymentOutcomes(invoiceIds: readonly string[]): Promise<PaymentOutcome[]> {
    const rows = await this.prisma.payment.findMany({
      where: { invoiceId: { in: [...invoiceIds] } },
      orderBy: { invoiceId: 'asc' },
      select: { status: true, failureReason: true, invoice: { select: { number: true } } },
    });
    return rows.map(({ invoice, ...row }) => ({ ...row, invoiceNumber: invoice.number }));
  }

  /** Where the bills a run matched stand now, by number (T-50). */
  public async findMatchOutcomes(invoiceIds: readonly string[]): Promise<MatchOutcome[]> {
    const rows = await this.prisma.invoice.findMany({
      where: { id: { in: [...invoiceIds] } },
      orderBy: { number: 'asc' },
      select: { number: true, status: true, matchResult: true },
    });
    return rows.map(({ number, status, matchResult }) => ({
      invoiceNumber: number,
      status,
      match: matchResult === null ? null : InvoiceMatchResultSchema.parse(matchResult),
    }));
  }

  /** Where the claim an approval allowed stands now, or null when there is none. */
  public async findClaimOutcome(approvalId: string): Promise<ClaimOutcome | null> {
    const claim = await this.prisma.supplierClaim.findUnique({
      where: { approvalId },
      select: {
        status: true,
        failureReason: true,
        purchaseOrder: { select: { number: true } },
      },
    });
    return claim === null
      ? null
      : {
          poNumber: claim.purchaseOrder.number,
          status: claim.status,
          failureReason: claim.failureReason,
        };
  }

  /** Whether a run exists at all, for the endpoints that only list its rows. */
  public async exists(runId: string): Promise<boolean> {
    const row = await this.prisma.agentRun.findUnique({
      where: { id: runId },
      select: { id: true },
    });
    return row !== null;
  }

  /**
   * Every step of one run, in order, for replay (T-34 decision 9).
   *
   * `modelContent` is deliberately not selected, here as in `findRunWithSteps`:
   * Gemini's raw turn carries its thought signature and never leaves the
   * database (AI_AGENT.md §7). Everything else about a turn is served, because
   * replaying a run means seeing the arguments and the answer, not a gloss.
   */
  public async findSteps(runId: string): Promise<AgentStepRow[]> {
    return this.prisma.agentStep.findMany({
      where: { agentRunId: runId },
      orderBy: { sequence: 'asc' },
      select: {
        sequence: true,
        type: true,
        toolName: true,
        args: true,
        result: true,
        isError: true,
        errorCode: true,
        errorMessage: true,
        model: true,
        promptTokens: true,
        responseTokens: true,
        thoughtTokens: true,
        modelDurationMs: true,
        quotaWaitMs: true,
        startedAt: true,
        durationMs: true,
        createdAt: true,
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

/** The `updatedAt` of a run its process let go of. */
const RELEASED_AT = new Date(0);

/** `pg_advisory_xact_lock` key for starting a run. Any constant nobody else uses. */
const RUN_ADMISSION_LOCK = 7_270_104;

/**
 * Counts and refuses under a lock held until the new row commits.
 *
 * Without the lock, ten requests in the same millisecond would each count the
 * runs before any of the others had written one, and all ten would start.
 */
async function assertAdmitted(
  tx: Prisma.TransactionClient,
  limits: RunAdmissionLimits,
  now: Date,
): Promise<void> {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(${RUN_ADMISSION_LOCK}::bigint)`;
  const activeRuns = await tx.agentRun.count({
    where: {
      status: { in: ['PLANNING', 'RUNNING'] },
      updatedAt: { gt: aliveSince(now) },
    },
  });
  const recent = await tx.agentRun.findMany({
    where: { startedAt: { gt: windowStart(now, limits) } },
    orderBy: { startedAt: 'desc' },
    take: limits.maxNewRuns,
    select: { startedAt: true },
  });

  const refusal = findAdmissionRefusal(
    { activeRuns, recentStarts: recent.map((run) => run.startedAt) },
    limits,
    now,
  );
  if (refusal !== null) {
    throw new RunNotAdmittedError(refusal);
  }
}

/**
 * Which event closes a run, by the status it closed in (decision 7).
 *
 * A table rather than a chain of ifs, so adding `WAITING_APPROVAL` for T-38 is
 * one line. A status with no action of its own falls back to
 * `AGENT_RUN_FAILED`, because a run that ended in a state nobody mapped is a
 * failure of this system and should read as one in the trail.
 */
const FINISH_ACTIONS: Partial<Record<AgentRunStatus, AuditRecordInput['action']>> = {
  COMPLETED: 'AGENT_RUN_COMPLETED',
  FAILED: 'AGENT_RUN_FAILED',
  STOPPED: 'AGENT_RUN_STOPPED',
};

/**
 * Prisma's nullable Json column takes a value or its own null marker.
 *
 * `undefined` would mean "leave the column alone", which is wrong on an insert:
 * a step with no arguments has no arguments, and saying so is the honest row.
 */
function toJson(value: unknown): Prisma.InputJsonValue | typeof Prisma.DbNull {
  return value ?? Prisma.DbNull;
}

export interface StoredStepRow {
  type: string;
  toolName: string | null;
  args: unknown;
  result: unknown;
  isError: boolean;
  modelContent: unknown;
  model: string | null;
}

export interface AgentStepRow {
  sequence: number;
  type: string;
  toolName: string | null;
  args: unknown;
  result: unknown;
  isError: boolean;
  errorCode: string | null;
  errorMessage: string | null;
  model: string | null;
  promptTokens: number | null;
  responseTokens: number | null;
  thoughtTokens: number | null;
  modelDurationMs: number | null;
  quotaWaitMs: number | null;
  startedAt: Date | null;
  durationMs: number | null;
  createdAt: Date;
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
