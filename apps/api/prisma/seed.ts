/**
 * Seed skeleton.
 *
 * The synthetic data set itself is T-23, not phase 1: 1 fictional SPPG, 3 demo
 * users, ~40 ingredients, 20 suppliers, a 10-day menu, and the five disruption
 * scenarios (DATA.md §4). This file exists so the entry point, the connection
 * handling and the deterministic-ordering rule are settled before that work
 * starts.
 *
 * Two rules apply when it is filled in (DATA.md §5):
 *  - every value is synthetic; no real person, kitchen or beneficiary
 *  - the random seed is fixed, so a demo and a test can be repeated exactly
 */

import { PrismaPg } from '@prisma/adapter-pg';

import { PrismaClient } from '../src/generated/prisma/client.js';

const databaseUrl = process.env.DIRECT_DATABASE_URL ?? process.env.DATABASE_URL;

if (databaseUrl === undefined || databaseUrl === '') {
  throw new Error('DATABASE_URL atau DIRECT_DATABASE_URL harus diisi untuk menjalankan seed');
}

const prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString: databaseUrl }) });

async function seed(): Promise<void> {
  // TODO(KAN-23): insert the synthetic data set described in DATA.md §4.
  const sppgCount = await prisma.sppg.count();
  process.stdout.write(`Seed skeleton ran. SPPG rows present: ${String(sppgCount)}\n`);
}

try {
  await seed();
} finally {
  await prisma.$disconnect();
}
