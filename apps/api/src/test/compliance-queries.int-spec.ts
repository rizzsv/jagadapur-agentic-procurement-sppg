import { afterAll, beforeAll, beforeEach, describe, expect, it } from '@jest/globals';
import { PrismaPg } from '@prisma/adapter-pg';

import { PrismaClient } from '../generated/prisma/client.js';
import type { ToolContext } from '../modules/tools/domain/context.js';
import { ACTIVE_PERIOD_SEQUENCE, SPPG_CODE, seedAll } from '../../prisma/seed/index.js';

import { buildAgentStack, type AgentStack } from './agent-stack.js';
import { ensureInitialRuleConfig, requireDatabaseUrl, resetDatabase } from './integration-db.js';

/**
 * What one `check_compliance` costs in queries (KAN-43 decision 5).
 *
 * It took 47 seconds against Neon because it asked one question per draft line
 * and, for R3, priced every supplier's whole catalogue per commodity: 3.332
 * queries for one day, 13.308 for a period. On a local Postgres nobody notices,
 * so what is asserted is the count and not the clock.
 */

const NOW = new Date('2027-01-04T03:00:00.000Z');
const LINE_COUNT = 40;
/** Room for the audit event's own transaction, and nothing like a loop. */
const MAX_QUERIES = 25;

function countedPrisma() {
  return new PrismaClient({
    adapter: new PrismaPg({ connectionString: requireDatabaseUrl() }),
    log: [{ emit: 'event', level: 'query' }],
  });
}

describe('jumlah query check_compliance', () => {
  let prisma: ReturnType<typeof countedPrisma>;
  let stack: AgentStack;
  let ctx: ToolContext;
  let queries = 0;

  beforeAll(() => {
    prisma = countedPrisma();
    prisma.$on('query', () => {
      queries += 1;
    });
  });

  afterAll(async () => {
    await prisma.$disconnect();
  });

  beforeEach(async () => {
    await resetDatabase(prisma);
    await ensureInitialRuleConfig(prisma);
    await seedAll(prisma);
    stack = buildAgentStack(prisma, NOW);

    const sppg = await prisma.sppg.findUniqueOrThrow({ where: { code: SPPG_CODE } });
    const period = await prisma.period.findUniqueOrThrow({
      where: { sppgId_sequence: { sppgId: sppg.id, sequence: ACTIVE_PERIOD_SEQUENCE } },
    });
    ctx = {
      sppgId: sppg.id,
      periodId: period.id,
      asOf: NOW,
      ruleConfigVersion: 1,
      runId: null,
    };
  });

  /** One draft carrying the first `lineCount` commodities of the catalogue. */
  async function draftWith(lineCount: number): Promise<void> {
    const ingredients = await prisma.ingredient.findMany({
      orderBy: { code: 'asc' },
      take: lineCount,
    });
    const supplier = await prisma.supplier.findFirstOrThrow({ where: { isActive: true } });
    await prisma.purchaseOrder.deleteMany({ where: { periodId: ctx.periodId, status: 'DRAFT' } });
    await prisma.purchaseOrder.create({
      data: {
        periodId: ctx.periodId,
        supplierId: supplier.id,
        number: `PO-UJI-${String(lineCount)}`,
        status: 'DRAFT',
        subtotalRupiah: 1_000n * BigInt(ingredients.length),
        totalRupiah: 1_000n * BigInt(ingredients.length),
        lines: ingredients.map((ingredient, index) => ({
          lineId: `line-${String(index)}`,
          ingredientId: ingredient.id,
          quantity: '1.000',
          unit: ingredient.unit,
          unitPriceRupiah: '1000',
          lineTotalRupiah: '1000',
          channel: 'PORTAL_WAJIB',
          listingName: null,
          // Two dates, so a price lookup per date would show up as well.
          serviceDate: index % 2 === 0 ? '2027-01-04' : '2027-01-05',
        })),
      },
    });
  }

  async function queriesOfOneCheck(): Promise<number> {
    const before = queries;
    const outcome = await stack.tools.runTool('check_compliance', { phase: 'SOURCE' }, ctx);
    expect(outcome.ok).toBe(true);
    return queries - before;
  }

  it('tidak bertambah dengan jumlah baris PO', async () => {
    await draftWith(1);
    const forOneLine = await queriesOfOneCheck();
    await draftWith(LINE_COUNT);
    const forManyLines = await queriesOfOneCheck();

    process.stdout.write(
      `COMPLIANCE_QUERIES${JSON.stringify({ forOneLine, forManyLines })}COMPLIANCE_QUERIES_END\n`,
    );
    expect(forManyLines).toBe(forOneLine);
    expect(forManyLines).toBeLessThanOrEqual(MAX_QUERIES);
  });
});
