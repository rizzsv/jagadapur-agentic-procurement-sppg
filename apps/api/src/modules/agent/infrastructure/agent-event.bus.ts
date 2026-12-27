import { Injectable, Optional } from '@nestjs/common';
import { ReplaySubject, type Observable } from 'rxjs';
import { AgentEventSchema, isTerminalAgentEvent, type AgentEvent } from '@dapurjaga/shared';

/**
 * The run's event stream (T-32, BACKEND.md §4).
 *
 * A `ReplaySubject` per run, not a plain one, because of the order things
 * actually happen in: `POST /agent-runs` answers immediately and the run starts
 * in the background, so the panel opens the stream a moment *later*. With a
 * plain subject the plan — the one event that must arrive before any tool
 * result — would already have gone past. Replaying what happened so far is what
 * makes "the plan is shown before the first tool" true for a client that was
 * not there yet.
 *
 * In-process only. One Cloud Run instance serves the demo, and a client that
 * reconnects to another instance would get the history from
 * `GET /agent-runs/:id` instead (ADR-004 is still open; Redis is not a
 * dependency of this).
 */

/** Events kept per run for a late subscriber. Comfortably over 40 calls × 2. */
const REPLAY_BUFFER = 200;

/** How long a finished run's stream stays available to reconnect to. */
const RETENTION_MS = 10 * 60 * 1_000;

@Injectable()
export class AgentEventBus {
  private readonly streams = new Map<string, ReplaySubject<AgentEvent>>();
  /** When each stream last had something to say, or else when it was opened. */
  private readonly activeAt = new Map<string, number>();

  // `@Optional()`: a constructor parameter with a default value is still in
  // the decorator's `design:paramtypes`, so without this Nest tries to resolve
  // a provider of type `Function` and refuses to build the module.
  public constructor(@Optional() private readonly clearTimer: ClearTimer = defaultClearTimer) {}

  /**
   * Publishes one event, validating it first.
   *
   * Validated on the way out because the only consumer is somebody else's code
   * (T-35): a field renamed here should fail a test in this repository, not a
   * panel in a demo.
   */
  public emit(event: AgentEvent): void {
    const checked = AgentEventSchema.parse(event);
    const stream = this.streamFor(checked.runId);
    this.activeAt.set(checked.runId, Date.now());
    stream.next(checked);

    if (isTerminalAgentEvent(checked)) {
      // Completed, and still reconnectable for a while. Closing the subject at
      // once would drop the final event for a panel that was reopening.
      stream.complete();
      this.clearTimer(() => {
        this.streams.delete(checked.runId);
        this.activeAt.delete(checked.runId);
      }, RETENTION_MS);
    }
  }

  /** Everything so far, then everything that follows, until the run ends. */
  public stream(runId: string): Observable<AgentEvent> {
    return this.streamFor(runId).asObservable();
  }

  /** How long this run has had nothing to say, across every panel watching it. */
  public quietMs(runId: string): number {
    return Date.now() - (this.activeAt.get(runId) ?? Date.now());
  }

  private streamFor(runId: string): ReplaySubject<AgentEvent> {
    const existing = this.streams.get(runId);
    if (existing !== undefined) {
      return existing;
    }
    const created = new ReplaySubject<AgentEvent>(REPLAY_BUFFER);
    this.streams.set(runId, created);
    this.activeAt.set(runId, Date.now());
    return created;
  }
}

/** Injected so a test does not hold the process open for ten minutes. */
export type ClearTimer = (callback: () => void, ms: number) => void;

function defaultClearTimer(callback: () => void, ms: number): void {
  setTimeout(callback, ms).unref();
}
