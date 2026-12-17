import { Injectable } from '@nestjs/common';
import type { HealthResponse } from '@dapurjaga/shared';

import { ConfigService } from '../../config/config.service.js';
import { PrismaService } from '../../prisma/prisma.service.js';

/**
 * Reports process and database state (INFRA.md §7).
 *
 * A database that cannot be reached makes the service `degraded`, not `ok`, but
 * the endpoint still answers 200: a health check that fails to respond tells an
 * operator nothing about why.
 */
@Injectable()
export class HealthService {
  public constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService,
  ) {}

  public async check(): Promise<HealthResponse> {
    const latencyMs = await this.prisma.ping(() => performance.now());
    const databaseUp = latencyMs !== null;

    return {
      status: databaseUp ? 'ok' : 'degraded',
      version: this.config.env.COMMIT_SHA,
      uptimeSeconds: Math.floor(process.uptime()),
      checkedAt: new Date().toISOString(),
      dependencies: {
        database: {
          status: databaseUp ? 'up' : 'down',
          latencyMs: latencyMs === null ? null : Math.round(latencyMs),
        },
      },
    };
  }
}
