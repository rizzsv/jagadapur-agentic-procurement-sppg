import { Injectable, Logger, type OnModuleDestroy, type OnModuleInit } from '@nestjs/common';
import { PrismaPg } from '@prisma/adapter-pg';

import { PrismaClient } from '../generated/prisma/client.js';

/** How long the optional warm-up connect may take before it is abandoned. */
const WARMUP_TIMEOUT_MS = 5_000;

/**
 * Prisma access for the whole API.
 *
 * Connects through @prisma/adapter-pg over Neon's pooled connection (DATA.md).
 * Migrations use the direct connection from the deploy pipeline instead, never
 * from here and never at container start (DATA.md §6).
 */
@Injectable()
export class PrismaService extends PrismaClient implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(PrismaService.name);

  public constructor(databaseUrl: string) {
    super({ adapter: new PrismaPg({ connectionString: databaseUrl }) });
  }

  /**
   * Warms the connection without blocking startup.
   *
   * Awaiting $connect here would hold the process in bootstrap whenever the
   * database is unreachable, and Neon's free tier autosuspends after five
   * minutes (INFRA.md §1). The app must still come up and let /health report
   * the database as down, which is more useful than a container that never
   * becomes ready. Prisma connects lazily on first query regardless.
   */
  public onModuleInit(): void {
    const warmup = Promise.race([
      this.$connect(),
      new Promise<never>((_resolve, reject) => {
        setTimeout(() => {
          reject(new Error('warm-up connect timed out'));
        }, WARMUP_TIMEOUT_MS).unref();
      }),
    ]);

    void warmup.then(
      () => {
        this.logger.log('Prisma connected');
      },
      (error: unknown) => {
        this.logger.warn(
          `Prisma warm-up connect failed, continuing: ${
            error instanceof Error ? error.message : String(error)
          }`,
        );
      },
    );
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
      this.logger.error(
        `Database ping failed: ${error instanceof Error ? error.message : String(error)}`,
      );
      return null;
    }
  }
}
