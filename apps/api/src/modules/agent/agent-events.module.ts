import { Module } from '@nestjs/common';

import { AgentEventBus } from './infrastructure/agent-event.bus.js';

/**
 * The run's event stream, on its own.
 *
 * Split out of `AgentModule` because two modules publish to it and the
 * dependency between them only goes one way: the approval service announces
 * `approval.decided` when a human decides (T-38), and `AgentModule` imports
 * `ToolsModule` which imports `ApprovalModule`. Leaving the bus in `AgentModule`
 * would have made that a cycle, and the usual way out — injecting the bus by a
 * token that nobody provides — is how a demo ends up with a panel that silently
 * receives no events.
 *
 * Nothing else lives here. A module that grew a second provider would be a
 * module that reintroduces the cycle it exists to avoid.
 */
@Module({
  providers: [AgentEventBus],
  exports: [AgentEventBus],
})
export class AgentEventsModule {}
