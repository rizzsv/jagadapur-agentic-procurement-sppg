import {
  BadRequestException,
  HttpException,
  HttpStatus,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import {
  AgentPlanSchema,
  AgentRunDetailSchema,
  type AgentEvent,
  type AgentRunDetail,
  type AgentStepSummary,
  type StartAgentRunRequest,
  type StartAgentRunResponse,
  type ToolName,
} from '@dapurjaga/shared';
import type { Observable } from 'rxjs';

import { PeriodLockedError } from '../../../common/period/period-lock.js';
import type { AuthenticatedUser } from '../../../common/guards/authenticated-user.js';

import {
  AgentRunRepository,
  type AgentRunRow,
  type CreateRunInput,
  type RunTargetRow,
} from '../infrastructure/agent-run.repository.js';
import { jakartaCalendarDate } from '../../quote/domain/rfq-day.js';
import { readClosingGoal } from '../domain/close-run.js';
import { findGoalRefusal } from '../domain/run-kind.js';
import { RunNotAdmittedError } from '../domain/run-admission.js';
import { canTransition } from '../domain/run-state.js';
import { PROMPT_VERSION } from '../prompts/system.js';

import { AgentRunSupport } from './agent-run-support.js';
import { Orchestrator } from './orchestrator.js';

/**
 * Starting, reading and streaming a run (T-32, BACKEND.md §4).
 *
 * `start` answers as soon as the row exists and lets the loop run in the
 * background. That is not an optimisation: a run takes minutes, and an HTTP
 * request that waited for it would time out at the load balancer long before
 * the agent finished, with no way to tell the user what had already happened.
 * The stream is how the work is followed, and `GET /agent-runs/:id` is how it
 * is read afterwards.
 */

@Injectable()
export class AgentRunService {
  private readonly logger = new Logger(AgentRunService.name);

  public constructor(
    private readonly runs: AgentRunRepository,
    private readonly orchestrator: Orchestrator,
    private readonly support: AgentRunSupport,
  ) {}

  /**
   * Creates the run and sets it going.
   *
   * The rule config version is resolved *here*, once, and handed to the run:
   * from this moment the run is judged against that version even if a newer one
   * becomes effective while it is working (ADR-008). A run that re-read "the
   * active version" per tool call could allocate under one set of numbers and
   * be checked under another.
   */
  public async start(
    request: StartAgentRunRequest,
    requester: AuthenticatedUser,
  ): Promise<StartAgentRunResponse> {
    // Before the row: a run that stops before its first model turn costs nothing,
    // and must not use up one of the runs all visitors share.
    const refusal = findGoalRefusal(request.goal);
    if (refusal !== null) {
      throw new BadRequestException(refusal);
    }

    const startedAt = this.support.runtime.clock();
    const closing = readClosingGoal(request.goal);
    const target =
      closing === null
        ? await this.resolveTarget(requester)
        : await this.resolveClosingTarget(requester, closing.sequence, startedAt);
    const context = await this.support.contexts.open(target, startedAt);
    const serviceDates = request.serviceDates ?? [];

    const created = await this.createAdmitted({
      sppgId: target.sppgId,
      periodId: target.periodId,
      startedAt,
      createdById: target.createdById,
      createdByRole: requester.role,
      goal: request.goal,
      // Stored, not just passed to the loop: a run that pauses on an approval
      // is resumed hours later in another process, and it has to rebuild the
      // same system prompt it planned with (T-38).
      serviceDates,
      promptVersion: PROMPT_VERSION,
      model: this.support.runtime.model,
      ruleConfigVersion: context.ruleConfigVersion,
      mode: this.support.runtime.runMode,
    });

    void this.execute({
      runId: created.id,
      goal: request.goal,
      serviceDates,
      sppgName: target.sppgName,
      ctx: { ...context, runId: created.id },
    });

    return { runId: created.id, status: 'PLANNING' };
  }

  /** The run's row, or a 429 that says which limit is full and when to return. */
  private async createAdmitted(input: CreateRunInput): Promise<{ id: string }> {
    try {
      return await this.runs.createRun(input, this.support.runtime.admission);
    } catch (error) {
      if (error instanceof RunNotAdmittedError) {
        throw new HttpException(error.message, HttpStatus.TOO_MANY_REQUESTS);
      }
      throw error;
    }
  }

  /**
   * The background run.
   *
   * Nothing awaits this, so it must never reject: the orchestrator already
   * turns a failure into a `FAILED` row and a `run.failed` event, and this
   * catch is the last fence in case something outside the loop throws. An
   * unhandled rejection here would take the whole process down in Node.
   */
  private async execute(input: Parameters<Orchestrator['run']>[0]): Promise<void> {
    try {
      await this.orchestrator.run(input, (event: AgentEvent) => {
        this.support.events.emit(event);
      });
    } catch (error) {
      this.logger.error(
        `Run ${input.runId} berhenti di luar loop: ${error instanceof Error ? error.message : 'sebab tidak diketahui'}`,
      );
    }
  }

  /** The run and its steps, without a byte of Gemini's raw content. */
  public async findOne(runId: string): Promise<AgentRunDetail> {
    const row = await this.runs.findRunWithSteps(runId);
    if (row === null) {
      throw new NotFoundException({
        error: { code: 'AGENT_RUN_NOT_FOUND', message: `Run ${runId} tidak ada`, details: {} },
      });
    }
    return AgentRunDetailSchema.parse(toDetail(row));
  }

  public stream(runId: string): Observable<AgentEvent> {
    return this.support.events.stream(runId);
  }

  /**
   * Stops a run that is still going, from outside the loop (KAN-21 decision 5).
   *
   * For the one caller that has no other way to end one: the live smoke script,
   * whose watch can time out while the orchestrator is still awaiting a model
   * in the background. Closing the process then left the row `RUNNING` for
   * ever, which is a lie about a run nobody is driving any more.
   *
   * A no-op on a run that has already finished, so a race with the loop's own
   * ending is a shrug rather than a state-machine error. It does not interrupt
   * the loop: the orchestrator discovers the row changed when it next writes.
   */
  public async stop(runId: string, reason: string): Promise<boolean> {
    const run = await this.runs.findStopTarget(runId);
    if (run === null) {
      throw new NotFoundException({
        error: { code: 'AGENT_RUN_NOT_FOUND', message: `Run ${runId} tidak ada`, details: {} },
      });
    }
    if (!canTransition(run.status, 'STOPPED')) {
      return false;
    }

    await this.runs.finishRun({
      sppgId: run.sppgId,
      runId,
      status: 'STOPPED',
      phase: run.phase,
      toolCallCount: run.toolCallCount,
      stoppedReason: reason,
      errorCode: null,
      errorMessage: null,
      finishedAt: new Date(),
    });
    this.support.events.emit({
      event: 'run.stopped',
      runId,
      at: new Date().toISOString(),
      reason,
      reasonCode: null,
      toolCallCount: run.toolCallCount,
    });
    return true;
  }

  /**
   * The period a closing run is about: the server's choice, never the model's.
   *
   * It becomes `AgentRun.periodId`, which every tool of the run reads. One that
   * has not ended yet still gets its run, which then stops and says so.
   */
  private async resolveClosingTarget(
    requester: AuthenticatedUser,
    sequence: number | null,
    startedAt: Date,
  ): Promise<RunTargetRow> {
    const target = await this.runs.findClosingTarget(
      { userId: requester.userId, sppgId: requester.sppgId },
      { sequence, today: jakartaCalendarDate(this.support.contexts.dayOf(startedAt)) },
    );
    if (target === null) {
      throw sequence === null
        ? new HttpException(
            {
              error: {
                code: 'PERIOD_NOT_CLOSABLE',
                message: 'Tidak ada periode yang sudah berakhir dan belum dikunci.',
                details: {},
              },
            },
            HttpStatus.UNPROCESSABLE_ENTITY,
          )
        : new NotFoundException({
            error: {
              code: 'PERIOD_NOT_FOUND',
              message: `Periode ${String(sequence)} tidak ada.`,
              details: {},
            },
          });
    }
    if (target.isLocked) {
      throw new PeriodLockedError(target.sequence);
    }
    return target;
  }

  /**
   * The period this user's run belongs to.
   *
   * Their own kitchen's, from the token. The 404 says "no active period", not
   * "no active period for you": a caller cannot tell from it whether somebody
   * else's kitchen has one, which is the only thing they could learn here.
   */
  private async resolveTarget(requester: AuthenticatedUser): Promise<RunTargetRow> {
    const target = await this.runs.findActiveTarget({
      userId: requester.userId,
      sppgId: requester.sppgId,
    });
    if (target === null) {
      throw new NotFoundException({
        error: {
          code: 'ACTIVE_PERIOD_NOT_FOUND',
          message: 'Tidak ada periode aktif yang bisa dijalankan agen.',
          details: {},
        },
      });
    }
    return target;
  }
}

function toDetail(row: AgentRunRow): unknown {
  const plan = AgentPlanSchema.safeParse(row.plan);
  return {
    runId: row.id,
    periodId: row.periodId,
    goal: row.goal,
    status: row.status,
    phase: row.phase,
    mode: row.mode.toLowerCase(),
    promptVersion: row.promptVersion,
    model: row.model,
    ruleConfigVersion: row.ruleConfigVersion,
    plan: plan.success ? plan.data : null,
    toolCallCount: row.toolCallCount,
    stoppedReason: row.stoppedReason,
    errorCode: row.errorCode,
    errorMessage: row.errorMessage,
    startedAt: row.startedAt.toISOString(),
    finishedAt: row.finishedAt?.toISOString() ?? null,
    steps: row.steps.map((step) => toStep(step)),
  };
}

function toStep(step: AgentRunRow['steps'][number]): AgentStepSummary {
  return {
    sequence: step.sequence,
    type: step.type as AgentStepSummary['type'],
    toolName: (step.toolName as ToolName | null) ?? null,
    ok: !step.isError,
    errorCode: step.errorCode,
    durationMs: step.durationMs,
    at: step.createdAt.toISOString(),
    summary: describeStep(step),
  };
}

/**
 * One line per step for the history view.
 *
 * Derived here rather than stored, because what a step's result *means* is a
 * presentation decision and the row should stay the raw answer the tool gave.
 */
export function describeStep(step: {
  type: string;
  toolName: string | null;
  isError: boolean;
  errorCode: string | null;
}): string {
  if (step.type === 'PLAN') {
    return step.isError ? 'Rencana ditolak' : 'Rencana tersusun';
  }
  if (step.type === 'MODEL_MESSAGE') {
    return 'Pesan dari model';
  }
  if (step.type === 'OBSERVATION') {
    return 'Pemberitahuan orkestrator ke model';
  }
  if (step.toolName === null) {
    return step.isError ? 'Langkah gagal' : 'Langkah selesai';
  }
  return step.isError
    ? `${step.toolName} ditolak: ${step.errorCode ?? 'tanpa kode'}`
    : `${step.toolName} selesai`;
}
