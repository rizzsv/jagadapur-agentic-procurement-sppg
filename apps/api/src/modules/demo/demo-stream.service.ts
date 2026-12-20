/**
 * Replaying the golden run's event stream (KAN-23, BACKEND.md §4).
 *
 * The panel (T-35) needs a stream to render long before there is a Gemini key,
 * a seeded database or the patience to wait minutes for a real run. This reads
 * the committed fixture and emits it one frame at a time, with a small gap, so
 * a spinner, an ordering bug or a row that renders twice shows up the way it
 * would in a real run rather than all at once at the end.
 *
 * It is not a simulation of the agent: nothing is planned, no tool is called,
 * and no `AuditEvent` is written. It plays back a recording, and the route that
 * serves it is named `/demo/...` so nobody can mistake it for the real thing.
 */

import { Injectable, Logger, type OnModuleInit } from '@nestjs/common';
import { parseGoldenRunFixture, type GoldenRunFrame } from '@dapurjaga/shared';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { concatMap, delay, from, of, type Observable } from 'rxjs';

/** Slow enough to watch a row appear, fast enough that nobody waits. */
export const REPLAY_GAP_MS = 400;

@Injectable()
export class DemoStreamService implements OnModuleInit {
  private readonly logger = new Logger(DemoStreamService.name);
  private frames: readonly GoldenRunFrame[] = [];

  /**
   * Loaded once at boot, and validated.
   *
   * At boot rather than per request so a broken fixture fails while somebody is
   * watching the logs, not in front of a judge. Validated for the same reason
   * the file exists at all: the fixture is a contract, and serving a frame that
   * does not match the event schema would teach the panel the wrong shape.
   */
  public onModuleInit(): void {
    const require = createRequire(import.meta.url);
    const path = require.resolve('@dapurjaga/shared/fixtures/agent-run-golden.events.json');
    this.frames = parseGoldenRunFixture(JSON.parse(readFileSync(path, 'utf8')) as unknown);
    this.logger.log(
      `Fixture stream demo dimuat: ${String(this.frames.length)} event dari golden run 4 Jan 2027.`,
    );
  }

  /**
   * The frames, spaced out.
   *
   * `concatMap` rather than a timer per frame, so the gaps are sequential and
   * the order is the fixture's order no matter how the scheduler behaves. A
   * panel built against events that can arrive out of order is a panel built
   * against something the real stream never does.
   */
  public replay(): Observable<GoldenRunFrame> {
    return from(this.frames).pipe(concatMap((frame) => of(frame).pipe(delay(REPLAY_GAP_MS))));
  }
}
