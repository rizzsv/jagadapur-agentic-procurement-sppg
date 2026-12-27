import type { PrismaClient } from '../generated/prisma/client.js';

import { ensureInitialRuleConfig, seedAll } from './index.js';

/** Generous: about 125 round trips, from a CI runner an ocean away from Neon. */
const SEED_TIMEOUT_MS = 180_000;
const MAX_WAIT_MS = 30_000;

/**
 * Seeds a database that has no kitchen yet, and leaves every other one alone.
 *
 * The deploy runs this each time. `prisma db seed` empties nothing either, but
 * its upserts would put the demo's orders, invoices and payments back to their
 * starting status underneath approvals that have already used them.
 *
 * One transaction, so a seed cut off halfway leaves the database empty and the
 * next deploy tries again, instead of finding a kitchen and skipping the rest.
 */
export async function seedIfEmpty(prisma: PrismaClient): Promise<'seeded' | 'skipped'> {
  return prisma.$transaction(
    async (tx) => {
      if ((await tx.sppg.count()) > 0) {
        return 'skipped';
      }
      await ensureInitialRuleConfig(tx);
      await seedAll(tx);
      return 'seeded';
    },
    { maxWait: MAX_WAIT_MS, timeout: SEED_TIMEOUT_MS },
  );
}
