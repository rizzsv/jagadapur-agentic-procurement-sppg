import { afterAll, beforeAll, beforeEach, describe, expect, it } from '@jest/globals';

import type { PrismaClient } from '../generated/prisma/client.js';
import { seedIfEmpty } from '../seed/seed-if-empty.js';

import { createTestPrisma, resetDatabase } from './integration-db.js';

/** The seed step of `deploy.yml`, which runs against the demo database each time. */
describe('seedIfEmpty', () => {
  let prisma: PrismaClient;

  beforeAll(() => {
    prisma = createTestPrisma();
  });

  afterAll(async () => {
    await prisma.$disconnect();
  });

  beforeEach(async () => {
    await resetDatabase(prisma);
  });

  it('should fill an empty database', async () => {
    expect(await seedIfEmpty(prisma)).toBe('seeded');

    expect(await prisma.user.count()).toBe(3);
    expect(await prisma.period.count({ where: { status: 'ACTIVE' } })).toBe(1);
  });

  it('should change nothing in a database that has data', async () => {
    await seedIfEmpty(prisma);
    // What a visitor's payment leaves behind, and `prisma db seed` would undo.
    await prisma.payment.updateMany({ data: { status: 'SENT' } });
    const before = await snapshot();

    expect(await seedIfEmpty(prisma)).toBe('skipped');

    expect(await snapshot()).toEqual(before);
  });

  async function snapshot(): Promise<unknown> {
    return {
      payments: await prisma.payment.findMany({ orderBy: { id: 'asc' } }),
      orders: await prisma.purchaseOrder.findMany({ orderBy: { id: 'asc' } }),
      invoices: await prisma.invoice.findMany({ orderBy: { id: 'asc' } }),
      suppliers: await prisma.supplier.findMany({ orderBy: { id: 'asc' } }),
    };
  }
});
