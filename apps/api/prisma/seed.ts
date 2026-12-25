/**
 * Seed entry point.
 *
 * The data set itself lives in `src/seed/` (T-23, T-46), one file per group, and
 * is reachable from code as `seedAll(prisma)` so the demo reset (KAN-45) calls
 * the same thing the CLI does. This file owns only the connection and what is
 * printed.
 *
 * Two rules hold throughout (DATA.md §5):
 *  - every value is synthetic; no real person, kitchen or beneficiary
 *  - nothing is random: the data is written out, so a demo and a test can be
 *    repeated exactly
 */

import { PrismaPg } from '@prisma/adapter-pg';

import { PrismaClient } from '../src/generated/prisma/client.js';
import { INITIAL_RULE_CONFIG_VERSION } from '../src/modules/rules/domain/initial-rule-config.js';
import { ensureInitialRuleConfig, seedAll } from '../src/seed/index.js';

const databaseUrl = process.env.DIRECT_DATABASE_URL ?? process.env.DATABASE_URL;

if (databaseUrl === undefined || databaseUrl === '') {
  throw new Error('DATABASE_URL atau DIRECT_DATABASE_URL harus diisi untuk menjalankan seed');
}

const prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString: databaseUrl }) });

async function seed(): Promise<void> {
  const created = await ensureInitialRuleConfig(prisma);
  process.stdout.write(
    `RuleConfig versi ${String(INITIAL_RULE_CONFIG_VERSION)} ${
      created ? 'dibuat' : 'sudah ada, dibiarkan apa adanya'
    }\n`,
  );
  const summary = await seedAll(prisma);

  // What a successful run must print, and what the README tells the operator to
  // look for. Counts rather than ids: a count that moved on a second run is the
  // symptom of a broken upsert, and that is the thing worth seeing.
  const [menuDays, quotes, purchaseOrders] = await Promise.all([
    prisma.menuPlan.count({ where: { periodId: summary.activePeriodId } }),
    prisma.quote.count({ where: { periodId: summary.activePeriodId } }),
    prisma.purchaseOrder.count(),
  ]);
  process.stdout.write(
    [
      'Seed T-23 selesai:',
      `  SPPG            : ${String(await prisma.sppg.count())}`,
      `  Pengguna        : ${String(await prisma.user.count())}`,
      `  Bahan           : ${String(summary.ingredientCount)}`,
      `  Harga acuan     : ${String(await prisma.referencePrice.count())}`,
      `  Pemasok         : ${String(summary.supplierCount)} (lokal: ${String(
        await prisma.supplier.count({ where: { isLocal: true } }),
      )})`,
      `  Periode         : ${String(await prisma.period.count())}`,
      `  Hari menu aktif : ${String(menuDays)}`,
      `  Stok awal       : ${String(await prisma.stockItem.count())}`,
      `  Penawaran aktif : ${String(quotes)}`,
      `  PO skenario     : ${String(purchaseOrders)}`,
      '',
    ].join('\n'),
  );
}

try {
  await seed();
} finally {
  await prisma.$disconnect();
}
