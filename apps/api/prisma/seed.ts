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

import {
  INITIAL_RULE_CONFIG_EFFECTIVE_FROM,
  INITIAL_RULE_CONFIG_NOTE,
  INITIAL_RULE_CONFIG_VERSION,
  INITIAL_RULE_PARAMS,
} from '../src/modules/rules/domain/initial-rule-config.js';
import { parseRuleParams } from '../src/modules/rules/domain/rule-params.js';
import { PrismaClient } from '../src/generated/prisma/client.js';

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
  // TODO(KAN-23): insert the synthetic data set described in DATA.md §4.
  await seedRuleConfig();
  const sppgCount = await prisma.sppg.count();
  process.stdout.write(`Seed skeleton ran. SPPG rows present: ${String(sppgCount)}\n`);
}

try {
  await seed();
} finally {
  await prisma.$disconnect();
}
