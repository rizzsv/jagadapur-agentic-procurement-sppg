import { Injectable } from '@nestjs/common';

import { RulesService } from '../../rules/rules.service.js';
import { AgentEventBus } from '../infrastructure/agent-event.bus.js';
import { AgentRuntime } from '../infrastructure/agent-runtime.js';

/**
 * Where a run gets its context from: the rule parameters, the model and clock,
 * and the stream its events go to.
 *
 * Bundled so `AgentRunService` keeps three constructor parameters, and in its
 * own file rather than beside that service: Nest reads the class in the
 * decorator's metadata when the module is loaded, so a class declared *below*
 * its consumer in the same file is still in the temporal dead zone at that
 * moment. That failed as `Cannot access 'AgentRunSupport' before
 * initialization` — at import time, before any test could run.
 */
@Injectable()
export class AgentRunSupport {
  public constructor(
    public readonly rules: RulesService,
    public readonly runtime: AgentRuntime,
    public readonly events: AgentEventBus,
  ) {}
}
