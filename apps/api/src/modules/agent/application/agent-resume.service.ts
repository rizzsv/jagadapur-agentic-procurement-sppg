import { Injectable, Logger } from '@nestjs/common';

import { ApprovalService } from '../../approval/application/approval.service.js';
import { AgentEventBus } from '../infrastructure/agent-event.bus.js';
import { AgentRunRepository } from '../infrastructure/agent-run.repository.js';

import { Orchestrator } from './orchestrator.js';

/**
 * The two collaborators a resume needs that are not the loop itself.
 *
 * A bundle rather than two constructor parameters, because `max-params: 3` is
 * a real limit here and the alternative is a service that reaches for a global.
 * Same shape as `ApprovalSupport`, for the same reason.
 */
@Injectable()
export class AgentResumeSupport {
  public constructor(
    public readonly runs: AgentRunRepository,
    public readonly events: AgentEventBus,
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
 */
@Injectable()
export class AgentResumeService {
  private readonly logger = new Logger(AgentResumeService.name);

  /**
   * Runs this process has already started resuming.
   *
   * The status change to `RUNNING` is the real guard — a second attempt finds
   * the run no longer `RESUMABLE` — but it is written inside the loop, and two
   * stream opens in the same millisecond would both get past the read. This set
   * closes that window without a lock, which is proportionate: the cost of
   * losing the race is a duplicated conversation, not a duplicated purchase
   * order, and the gate is what stands behind the latter.
   */
  private readonly resuming = new Set<string>();

  public constructor(
    private readonly support: AgentResumeSupport,
    private readonly orchestrator: Orchestrator,
    private readonly approvals: ApprovalService,
  ) {}

  /**
   * Starts the loop again if this run is waiting to be continued.
   *
   * Returns at once; nothing awaits the run. Like `AgentRunService.start`, the
   * background work must never reject — the orchestrator already turns a
   * failure into a `FAILED` row and a `run.failed` event, and an unhandled
   * rejection here would take the process down.
   */
  public ensureResumed(runId: string): void {
    if (this.resuming.has(runId)) {
      return;
    }
    this.resuming.add(runId);
    void this.tryResume(runId).finally(() => {
      this.resuming.delete(runId);
    });
  }

  private async tryResume(runId: string): Promise<void> {
    try {
      const target = await this.support.runs.findResumeTarget(runId);
      if (target?.status !== 'RESUMABLE') {
        return;
      }
      const decision = await this.approvals.findResumeDecision(runId);
      if (decision === null) {
        // `RESUMABLE` with no decided approval should not happen: the status is
        // only written in the same transaction as a decision. Logged rather
        // than thrown, because leaving the run alone is the harmless outcome
        // and a 500 on somebody's stream is not.
        this.logger.warn(`Run ${runId} RESUMABLE tapi tidak punya approval yang sudah diputuskan.`);
        return;
      }

      this.logger.log(`Melanjutkan run ${runId} setelah ${decision.gate}.`);
      await this.orchestrator.resume(
        {
          runId,
          goal: target.goal,
          serviceDates: target.serviceDates,
          sppgName: target.sppgName,
          ctx: {
            sppgId: target.sppgId,
            periodId: target.periodId,
            asOf: target.startedAt,
            ruleConfigVersion: target.ruleConfigVersion,
            runId,
          },
          approval: decision,
        },
        (event) => {
          this.support.events.emit(event);
        },
      );
    } catch (error) {
      this.logger.error(
        `Run ${runId} gagal dilanjutkan: ${error instanceof Error ? error.message : 'sebab tidak diketahui'}`,
      );
    }
  }
}
