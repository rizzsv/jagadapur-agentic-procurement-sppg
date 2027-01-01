import { Module, type DynamicModule } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { LoggerModule } from 'nestjs-pino';

import { buildLoggerOptions } from './common/logger/logger.options.js';
import { ConfigModule } from './config/config.module.js';
import type { Env } from './config/env.schema.js';
import { JwtAuthGuard } from './common/guards/jwt-auth.guard.js';
import { RolesGuard } from './common/guards/roles.guard.js';
import { AgentModule } from './modules/agent/agent.module.js';
import { ApprovalModule } from './modules/approval/approval.module.js';
import { AuditModule } from './modules/audit/audit.module.js';
import { AuthModule } from './modules/auth/auth.module.js';
import { DashboardModule } from './modules/dashboard/dashboard.module.js';
import { DemoModule } from './modules/demo/demo.module.js';
import { HealthModule } from './modules/health/health.module.js';
import { InvoiceModule } from './modules/invoice/invoice.module.js';
import { MockHttpModule } from './modules/mock/mock-http.module.js';
import { MockModule } from './modules/mock/mock.module.js';
import { ReportModule } from './modules/report/report.module.js';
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
        AuthModule,
        AuditModule,
        DashboardModule,
        RulesModule,
        MockModule,
        ApprovalModule,
        InvoiceModule,
        ReportModule,
        ToolsModule,
        AgentModule,
        // The mock services themselves are always registered: a tool calls
        // their ports in process. What DEMO_MODE gates is their HTTP skin, and
        // gating it by not importing the module is what makes /mock/* a plain
        // 404 instead of a route that answers 403 and confirms it exists
        // (BACKEND.md §2.10).
        ...(env.DEMO_MODE ? [MockHttpModule] : []),
        // Same reasoning as MockHttpModule above, for a different switch: the
        // replayed run stream is a route that pretends to be a live agent, so
        // it is absent rather than forbidden when it is off (BACKEND.md §4).
        ...(env.DEMO_ENDPOINTS ? [DemoModule] : []),
      ],
      providers: [
        // Order matters and is the reason these are listed rather than applied
        // with `app.useGlobalGuards`: Nest runs APP_GUARD providers in the
        // order declared, so authentication establishes who the caller is
        // before the role check reads it. Reversed, every @Roles() route would
        // answer 403 to a caller who simply had not signed in yet.
        { provide: APP_GUARD, useClass: JwtAuthGuard },
        { provide: APP_GUARD, useClass: RolesGuard },
      ],
    };
  }
}
