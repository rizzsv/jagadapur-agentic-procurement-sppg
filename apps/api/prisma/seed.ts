/**
 * Seed entry point.
 *
 * The data set itself lives in `prisma/seed/` (T-23, T-46), one file per group,
 * and is reachable from code as `seedAll(prisma)` so `/demo/reset` (T-56) can
 * call the same thing the CLI does. This file owns only the connection and the
 * append-only rule-parameter row.
 *
 * Two rules hold throughout (DATA.md §5):
 *  - every value is synthetic; no real person, kitchen or beneficiary
 *  - nothing is random: the data is written out, so a demo and a test can be
 *    repeated exactly
 */

import { PrismaPg } from '@prisma/adapter-pg';

import {
  INITIAL_RULE_CONFIG_EFFECTIVE_FROM,
  INITIAL_RULE_CONFIG_NOTE,
  INITIAL_RULE_CONFIG_VERSION,
  INITIAL_RULE_PARAMS,
} from '../src/modules/rules/domain/initial-rule-config.js';
import { parseRuleParams } from '../src/modules/rules/domain/rule-params.js';
import { PrismaClient } from '../src/generated/prisma/client.js';
import { seedAll } from './seed/index.js';

const databaseUrl = process.env.DIRECT_DATABASE_URL ?? process.env.DATABASE_URL;

if (databaseUrl === undefined || databaseUrl === '') {
  throw new Error('DATABASE_URL atau DIRECT_DATABASE_URL harus diisi untuk menjalankan seed');
}

const prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString: databaseUrl }) });

/**
 * Rule parameters version 1 (T-26 §7).
 *
 * `create` rather than `upsert`: `RuleConfig` is append only, so a version that
 * already exists must not be rewritten by a re-run. A changed parameter is a
 * new version row, which is what `AgentRun.ruleConfigVersion` depends on.
 *
 * The figures are validated here before they are written, with the same schema
 * that validates them on every read: a typo in the seed fails at seed time
 * instead of at the first agent run.
 */
async function seedRuleConfig(): Promise<void> {
  parseRuleParams(INITIAL_RULE_PARAMS, INITIAL_RULE_CONFIG_VERSION);

  const existing = await prisma.ruleConfig.findUnique({
    where: { version: INITIAL_RULE_CONFIG_VERSION },
    select: { version: true },
  });
  if (existing !== null) {
    process.stdout.write(
      `RuleConfig versi ${String(INITIAL_RULE_CONFIG_VERSION)} sudah ada, dibiarkan apa adanya\n`,
    );
    return;
  }

  await prisma.ruleConfig.create({
    data: {
      version: INITIAL_RULE_CONFIG_VERSION,
      effectiveFrom: INITIAL_RULE_CONFIG_EFFECTIVE_FROM,
      note: INITIAL_RULE_CONFIG_NOTE,
      params: INITIAL_RULE_PARAMS,
    },
  });
  process.stdout.write(`RuleConfig versi ${String(INITIAL_RULE_CONFIG_VERSION)} dibuat\n`);
}

async function seed(): Promise<void> {
  await seedRuleConfig();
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
