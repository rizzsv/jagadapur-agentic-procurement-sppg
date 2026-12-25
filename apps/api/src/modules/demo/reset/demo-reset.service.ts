import { Injectable, Logger } from '@nestjs/common';

import { ConfigService } from '../../../config/config.service.js';
import { PrismaService } from '../../../prisma/prisma.service.js';
import { MockStateStore } from '../../mock/mock-state.store.js';

import { ResetCooldown } from './reset-cooldown.js';
import { resetDemo, type DemoResetResult } from './reset-demo.js';

/** The same reset as `pnpm demo:reset`, plus what only this process can clear. */
@Injectable()
export class DemoResetService {
  private readonly logger = new Logger(DemoResetService.name);
  // Real, monotonic time: a cooldown on the demo clock would end with the day.
  private readonly cooldown = new ResetCooldown(() => performance.now());

  public constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService,
    private readonly mockState: MockStateStore,
  ) {}

  public async reset(): Promise<DemoResetResult> {
    this.cooldown.claim();
    const result = await resetDemo({
      prisma: this.prisma,
      databaseUrl: this.config.env.DATABASE_URL,
      mockState: this.mockState,
    });
    this.logger.log(`Demo direset di host ${result.host} dalam ${String(result.durationMs)} ms.`);
    return result;
  }
}
