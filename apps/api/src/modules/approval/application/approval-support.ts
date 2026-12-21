import { Inject, Injectable, Optional } from '@nestjs/common';

import { AgentEventBus } from '../../agent/infrastructure/agent-event.bus.js';

import { ApprovalPayloadRegistry } from './payload-builder.js';

/** Injected so every deadline in this module is testable in microseconds. */
export const APPROVAL_CLOCK = Symbol('APPROVAL_CLOCK');
export type ApprovalClock = () => Date;

/**
 * What the approval service needs besides its repositories: the payload
 * builders, the run's event stream, and a clock.
 *
 * Bundled for the same two reasons as `AgentRunSupport`: the service keeps
 * three constructor parameters, and the clock is one of them on purpose. The
 * twelve-hour expiry is the rule most worth testing here, and a test of twelve
 * hours that waited twelve hours would never be run.
 */
@Injectable()
export class ApprovalSupport {
  public constructor(
    public readonly payloads: ApprovalPayloadRegistry,
    public readonly events: AgentEventBus,
    // `@Optional()` for the reason noted in `AgentEventBus`: a default value
    // does not keep the parameter out of the metadata Nest reads.
    @Optional() @Inject(APPROVAL_CLOCK) public readonly clock: ApprovalClock = () => new Date(),
  ) {}
}
