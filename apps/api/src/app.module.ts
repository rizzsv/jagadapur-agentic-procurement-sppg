import { Module, type DynamicModule } from '@nestjs/common';
import { LoggerModule } from 'nestjs-pino';

import { buildLoggerOptions } from './common/logger/logger.options.js';
import { ConfigModule } from './config/config.module.js';
import type { Env } from './config/env.schema.js';
import { HealthModule } from './modules/health/health.module.js';
import { PrismaModule } from './prisma/prisma.module.js';

/**
 * Root module. Feature modules arrive per phase (BACKEND.md §1); the
 * foundation carries configuration, logging, Prisma and health.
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
      ],
    };
  }
}
