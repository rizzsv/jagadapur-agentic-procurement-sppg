import { Injectable, Logger, type OnModuleDestroy, type OnModuleInit } from '@nestjs/common';
import { PrismaPg } from '@prisma/adapter-pg';

import { PrismaClient } from '../generated/prisma/client.js';

/**
 * Prisma access for the whole API.
 *
 * Connects through @prisma/adapter-pg (DATA.md) over Neon's pooled connection.
 * Migrations use the direct connection from the deploy pipeline instead, never
 * from here and never at container start (DATA.md §6).
 */
@Injectable()
export class PrismaService extends PrismaClient implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(PrismaService.name);

  public constructor(databaseUrl: string) {
    super({ adapter: new PrismaPg({ connectionString: databaseUrl }) });
  }

  public async onModuleInit(): Promise<void> {
    await this.$connect();
    this.logger.log('Prisma connected');
  }

  public async onModuleDestroy(): Promise<void> {
    await this.$disconnect();
  }

  /**
   * Cheapest possible liveness probe for /health. Returns the round trip in
   * milliseconds, or null when the query fails, so the caller decides what a
   * failure means rather than this method throwing into a health check.
   */
  public async ping(now: () => number): Promise<number | null> {
    const startedAt = now();
    try {
      await this.$queryRaw`SELECT 1`;
      return now() - startedAt;
    } catch (error) {
      this.logger.error('Database ping failed', error instanceof Error ? error.stack : undefined);
      return null;
    }
  }
}
