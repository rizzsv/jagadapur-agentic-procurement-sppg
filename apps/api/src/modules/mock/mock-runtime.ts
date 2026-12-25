import { Inject, Injectable } from '@nestjs/common';

import { MOCK_CLOCK_PORT, type MockClockPort } from './domain/ports.js';
import { MockStateStore } from './mock-state.store.js';

/**
 * The two facilities every mock service needs to produce a repeatable answer:
 * the clock it stamps an answer with, and what it remembers between calls.
 *
 * They travel together because they are used together — an acknowledgement is
 * remembered *with* its timestamp, and a replay has to return both unchanged —
 * and because a mock service that also had to be handed each separately would
 * carry four constructor arguments for two ideas.
 */
@Injectable()
export class MockRuntime {
  public constructor(
    public readonly state: MockStateStore,
    @Inject(MOCK_CLOCK_PORT) private readonly clock: MockClockPort,
  ) {}

  /** The demo's clock, never `Date.now()` directly: a replay has to match. */
  public now(): Date {
    return this.clock.now();
  }
}
