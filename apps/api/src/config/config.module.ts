import { Global, Module, type DynamicModule } from '@nestjs/common';

import { ConfigService } from './config.service.js';
import type { Env } from './env.schema.js';

/**
 * Holds the already-validated environment.
 *
 * Parsing happens in main.ts before Nest is constructed, not here. A failure
 * inside module construction is buffered by Nest's logger and surfaces as a
 * hung process with no output, which on Cloud Run is a revision that never
 * becomes ready and explains nothing. Validating first makes the failure loud
 * and immediate (INFRA.md §2).
 */
@Global()
@Module({})
export class ConfigModule {
  public static forRoot(env: Env): DynamicModule {
    return {
      module: ConfigModule,
      providers: [
        {
          provide: ConfigService,
          useValue: new ConfigService(env),
        },
      ],
      exports: [ConfigService],
    };
  }
}
