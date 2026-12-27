import { Injectable, Logger, NotFoundException } from '@nestjs/common';
import { RunStopCodeSchema, type AgentEvent } from '@dapurjaga/shared';
import { Observable, type Subscriber } from 'rxjs';

import { AgentEventBus } from '../infrastructure/agent-event.bus.js';
import { AgentRunRepository, type StreamStateRow } from '../infrastructure/agent-run.repository.js';

import { AgentResumeService } from './agent-resume.service.js';

/** How often an open stream looks at the run behind it. */
const LOOK_MS = 5_000;

/**
 * How long a stream stays open for a run that waits on a person.
 *
 * An open stream is an open request, and an open request is what Cloud Run bills
 * for: one forgotten tab would keep the server running until its token expires,
 * twelve hours later. Counted from the run's last event and not from when the
 * stream was opened, so a client that reconnects does not start it afresh.
 */
export const WAITING_STREAM_MS = 5 * 60_000;

/**
 * The run's stream, and when it ends (BACKEND.md §4).
 *
 * The bus only knows what happened in this process. The row knows the rest: a run
 * that ended before a restart, one whose gate was decided from another tab, one
 * nobody is working on any more.
 */
@Injectable()
export class RunStreamService {
  private readonly logger = new Logger(RunStreamService.name);

  public constructor(
    private readonly runs: AgentRunRepository,
    private readonly events: AgentEventBus,
    private readonly resume: AgentResumeService,
  ) {}

  public async open(runId: string): Promise<Observable<AgentEvent>> {
    const state = await this.look(runId);
    if (state === null) {
      throw new NotFoundException({
        error: { code: 'AGENT_RUN_NOT_FOUND', message: `Run ${runId} tidak ada`, details: {} },
      });
    }

    return new Observable<AgentEvent>((panel) => {
      const subscription = this.events.stream(runId).subscribe(panel);
      this.settle(runId, state, panel);
      const timer = setInterval(() => {
        void this.look(runId).then(
          (now) => {
            if (now !== null) {
              this.settle(runId, now, panel);
            }
          },
          (error: unknown) => {
            this.logger.warn(`Stream run ${runId} gagal membaca status: ${String(error)}`);
          },
        );
      }, LOOK_MS);
      return () => {
        clearInterval(timer);
        subscription.unsubscribe();
      };
    });
  }

  /** Carries the run on if it is waiting for that, then reads where it stands. */
  private async look(runId: string): Promise<StreamStateRow | null> {
    await this.resume.ensureResumed(runId);
    return this.runs.findStreamState(runId);
  }

  /** Ends the stream when nothing more can come, or nothing is worth waiting for. */
  private settle(runId: string, state: StreamStateRow, panel: Subscriber<AgentEvent>): void {
    const ending = this.resume.isDriving(runId) ? null : toEnding(runId, state);
    if (ending !== null && !panel.closed) {
      panel.next(ending);
      panel.complete();
      return;
    }
    if (state.status === 'WAITING_APPROVAL' && this.events.quietMs(runId) >= WAITING_STREAM_MS) {
      panel.complete();
    }
  }
}

/** The closing event of a run that ended where this process could not see it. */
function toEnding(runId: string, state: StreamStateRow): AgentEvent | null {
  const base = {
    runId,
    at: (state.finishedAt ?? new Date()).toISOString(),
    toolCallCount: state.toolCallCount,
  };
  switch (state.status) {
    case 'COMPLETED':
      return {
        ...base,
        event: 'run.completed',
        status: state.status,
        phase: state.phase,
        summary: 'Run sudah selesai. Rinciannya ada di riwayat langkah.',
      };
    case 'FAILED':
      return {
        ...base,
        event: 'run.failed',
        errorCode: state.errorCode ?? 'RUN_FAILED',
        // The stored message can quote the provider, which the feed never does.
        errorMessage: 'Run sudah gagal. Rinciannya ada di riwayat run.',
      };
    case 'STOPPED':
      return {
        ...base,
        event: 'run.stopped',
        reason: state.stoppedReason ?? 'Run sudah dihentikan.',
        reasonCode: RunStopCodeSchema.safeParse(state.errorCode).data ?? null,
      };
    case 'EXPIRED':
      return {
        ...base,
        event: 'run.stopped',
        reason: 'Permintaan persetujuan kedaluwarsa sebelum diputuskan.',
        reasonCode: null,
      };
    default:
      return null;
  }
}
