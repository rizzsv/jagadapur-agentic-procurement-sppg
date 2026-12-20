import { Module, type DynamicModule } from '@nestjs/common';
import { LoggerModule } from 'nestjs-pino';

import { buildLoggerOptions } from './common/logger/logger.options.js';
import { ConfigModule } from './config/config.module.js';
import type { Env } from './config/env.schema.js';
import { AgentModule } from './modules/agent/agent.module.js';
import { AuditModule } from './modules/audit/audit.module.js';
import { HealthModule } from './modules/health/health.module.js';
import { MockHttpModule } from './modules/mock/mock-http.module.js';
import { MockModule } from './modules/mock/mock.module.js';
import { RulesModule } from './modules/rules/rules.module.js';
import { ToolsModule } from './modules/tools/tools.module.js';
import { PrismaModule } from './prisma/prisma.module.js';

/**
 * Root module. Feature modules arrive per phase (BACKEND.md §1); the
 * foundation carries configuration, logging, Prisma, health, the rule
 * parameters every later module reads its numbers from (T-26), the mock
 * services the sourcing tools call (T-28), and the agent run that drives the
 * tools (T-32).
 *
 * Takes the validated environment as an argument so configuration cannot fail
 * halfway through Nest's construction.
 */
@Module({})
export class AppModule {
  public static forRoot(env: Env): DynamicModule {
    return {
      module: AppModule,
      imports: [
        ConfigModule.forRoot(env),
        LoggerModule.forRoot(buildLoggerOptions(env.LOG_LEVEL, env.NODE_ENV === 'production')),
        PrismaModule,
        HealthModule,
        AuditModule,
        RulesModule,
        MockModule,
        ToolsModule,
        AgentModule,
        // The mock services themselves are always registered: a tool calls
        // their ports in process. What DEMO_MODE gates is their HTTP skin, and
        // gating it by not importing the module is what makes /mock/* a plain
        // 404 instead of a route that answers 403 and confirms it exists
        // (BACKEND.md §2.10).
        ...(env.DEMO_MODE ? [MockHttpModule] : []),
      ],
    };
  }
}
