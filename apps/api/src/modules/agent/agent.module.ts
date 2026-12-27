import { Module } from '@nestjs/common';

import { ConfigService } from '../../config/config.service.js';
import { ApprovalModule } from '../approval/approval.module.js';
import { AuditModule } from '../audit/audit.module.js';
import { AuthModule } from '../auth/auth.module.js';
import { RulesModule } from '../rules/rules.module.js';
import { ToolsModule } from '../tools/tools.module.js';

import { ActiveUserGuard } from '../../common/guards/active-user.guard.js';

import { AgentEventsModule } from './agent-events.module.js';
import { AgentHistoryReader } from './application/agent-history.reader.js';
import { AgentResumeService, AgentResumeSupport } from './application/agent-resume.service.js';
import { AgentRunSupport } from './application/agent-run-support.js';
import { AgentRunService } from './application/agent-run.service.js';
import { Orchestrator } from './application/orchestrator.js';
import { RunContexts } from './application/run-contexts.js';
import { RunStreamService } from './application/run-stream.service.js';
import { AgentRunRepository } from './infrastructure/agent-run.repository.js';
import { AgentRuntime, LLM_PORT } from './infrastructure/agent-runtime.js';
import { createLlm } from './infrastructure/create-llm.js';
import { AgentRunController } from './presentation/agent-run.controller.js';

/**
 * The agent run (T-32, T-33, T-34).
 *
 * The model is bound to `LLM_PORT` rather than injected as a class, which is
 * the whole reason the loop can be tested: every test in this module binds
 * `ScriptedLlm` to the same token and drives the orchestrator with answers
 * written by hand, so no test needs a key, a network, or money.
 *
 * Tools come from `ToolsModule`'s registry — this module adds no handler of its
 * own. An orchestrator that could run a tool the registry does not know would
 * be an orchestrator that bypasses argument validation and the phase check
 * (BACKEND.md §5).
 */
@Module({
  // ConfigModule is global (it holds the environment parsed before Nest was
  // built), so it is not imported here.
  imports: [AgentEventsModule, ApprovalModule, AuditModule, AuthModule, RulesModule, ToolsModule],
  controllers: [AgentRunController],
  providers: [
    AgentRunRepository,
    { provide: LLM_PORT, inject: [ConfigService, AgentRunRepository], useFactory: createLlm },
    AgentRuntime,
    RunContexts,
    AgentRunSupport,
    AgentHistoryReader,
    Orchestrator,
    AgentResumeSupport,
    AgentResumeService,
    AgentRunService,
    RunStreamService,
    ActiveUserGuard,
  ],
  exports: [AgentRunService, Orchestrator, AgentEventsModule],
})
export class AgentModule {}
