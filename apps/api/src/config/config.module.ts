import { Global, Module, type DynamicModule } from '@nestjs/common';

import { ConfigService } from './config.service.js';
import { DemoClock } from './demo-clock.js';
import type { Env } from './env.schema.js';

/**
 * Holds the already-validated environment, and the one demo clock.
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
        // Built here, with the process, because "since the process started" is
        // part of what it answers.
        {
          provide: DemoClock,
          useValue: new DemoClock(env.DEMO_AS_OF),
        },
      ],
      exports: [ConfigService, DemoClock],
    };
  }
}
