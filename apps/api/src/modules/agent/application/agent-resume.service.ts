import { Injectable, Logger } from '@nestjs/common';
import type { AgentEvent } from '@dapurjaga/shared';

import { ApprovalService } from '../../approval/application/approval.service.js';
import { aliveSince } from '../domain/run-admission.js';
import {
  AgentRunRepository,
  type ResumeTargetRow,
} from '../infrastructure/agent-run.repository.js';

import { AgentRunSupport } from './agent-run-support.js';
import { Orchestrator } from './orchestrator.js';

/**
 * What a resume needs that is not the loop itself.
 *
 * A bundle rather than more constructor parameters, because `max-params: 3` is
 * a real limit here. Same shape as `ApprovalSupport`, for the same reason.
 */
@Injectable()
export class AgentResumeSupport {
  public constructor(
    public readonly runs: AgentRunRepository,
    public readonly run: AgentRunSupport,
  ) {}
}

/**
 * Picking a paused run back up (T-38 decision 6).
 *
 * The trigger is the stream being opened, which is the honest place for it: a
 * decision arrives through a completely different request — Dimas's phone, not
 * Rina's browser — and the agent has to carry on in the background some time
 * after that. Resuming inside `POST /approvals/:id/decision` would make the
 * approver's request wait on a minute of model turns, and resuming on a timer
 * would need a process that Cloud Run does not keep awake (ADR-004).
 *
 * So: a client opens `GET /agent-runs/:id/stream`, and if the run is
 * `RESUMABLE` the loop starts again behind the response. The panel is already
 * watching the stream by then, so the events land where somebody is looking.
 *
 * The same trigger carries on a run whose process is gone. Cloud Run takes the
 * CPU away when no request is open and may end the instance after that, so a
 * panel closed mid-run leaves a row that says `RUNNING` with nobody behind it.
 */
@Injectable()
export class AgentResumeService {
  private readonly logger = new Logger(AgentResumeService.name);

  /** Runs being looked at right now, so two streams opened together ask once. */
  private readonly checking = new Set<string>();

  public constructor(
    private readonly support: AgentResumeSupport,
    private readonly orchestrator: Orchestrator,
    private readonly approvals: ApprovalService,
  ) {}

  /**
   * Starts the loop again if this run is waiting to be continued.
   *
   * Resolves once that is decided; the work itself goes on in the background and
   * never rejects, because the orchestrator turns a failure into a `FAILED` row.
   */
  public async ensureResumed(runId: string): Promise<void> {
    if (this.checking.has(runId) || this.orchestrator.isDriving(runId)) {
      return;
    }
    this.checking.add(runId);
    try {
      await this.tryResume(runId);
    } catch (error) {
      this.logger.error(`Run ${runId} gagal dilanjutkan: ${describe(error)}`);
    } finally {
      this.checking.delete(runId);
    }
  }

  /** Whether this process is working on the run. */
  public isDriving(runId: string): boolean {
    return this.orchestrator.isDriving(runId);
  }

  private async tryResume(runId: string): Promise<void> {
    const target = await this.support.runs.findResumeTarget(runId);
    if (target === null || !this.isWaitingForUs(target)) {
      return;
    }
    const approval = await this.approvals.findResumeDecision(runId);
    if (target.status === 'RESUMABLE' && approval === null) {
      // Should not happen: the status is only written with a decision. Logged
      // rather than thrown, because leaving the run alone is harmless.
      this.logger.warn(`Run ${runId} RESUMABLE tapi tidak punya approval yang sudah diputuskan.`);
      return;
    }
    if (!(await this.support.runs.claimRun(target))) {
      return;
    }

    const input = {
      runId,
      goal: target.goal,
      serviceDates: target.serviceDates,
      sppgName: target.sppgName,
      ctx: this.support.run.contexts.reopen({ ...target, runId }),
    };
    const emit = (event: AgentEvent): void => {
      this.support.run.events.emit(event);
    };
    this.logger.log(`Melanjutkan run ${runId} dari ${target.status}.`);
    const work =
      target.status === 'PLANNING' || target.status === 'RUNNING'
        ? this.orchestrator.recover({ ...input, status: target.status, approval }, emit)
        : approval === null
          ? null
          : this.orchestrator.resume({ ...input, approval }, emit);
    void work?.catch((error: unknown) => {
      this.logger.error(`Run ${runId} berhenti di luar loop: ${describe(error)}`);
    });
  }

  /** `RESUMABLE`, or marked as working for longer than any run is allowed to. */
  private isWaitingForUs({ status, updatedAt }: ResumeTargetRow): boolean {
    if (status === 'RESUMABLE') {
      return true;
    }
    const working = status === 'PLANNING' || status === 'RUNNING';
    return working && updatedAt <= aliveSince(new Date(), this.support.run.runtime.admission);
  }
}

function describe(error: unknown): string {
  return error instanceof Error ? error.message : 'sebab tidak diketahui';
}
