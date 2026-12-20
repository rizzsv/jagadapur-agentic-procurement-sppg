import { afterAll, beforeAll, describe, expect, it } from '@jest/globals';

import type { PrismaClient } from '../generated/prisma/client.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import { MockPriceService } from '../modules/mock/mock-price.service.js';
import { MockRepository } from '../modules/mock/mock.repository.js';
import { MockRuntime } from '../modules/mock/mock-runtime.js';
import { MockStateStore } from '../modules/mock/mock-state.store.js';
import { MockMarketplaceService } from '../modules/mock/marketplace.service.js';
import { MockSupplierPortalService } from '../modules/mock/supplier-portal.service.js';
import { RulesRepository } from '../modules/rules/rules.repository.js';
import { RulesService } from '../modules/rules/rules.service.js';
import type { ToolContext } from '../modules/tools/domain/context.js';
import { ReadToolsService } from '../modules/tools/read-tools.service.js';
import { SourcingDataService } from '../modules/tools/sourcing-data.service.js';
import { SourcingToolsService } from '../modules/tools/sourcing-tools.service.js';
import type { ToolOutcome } from '../modules/tools/tool-registry.js';
import { ToolRegistryService } from '../modules/tools/tool-registry.service.js';
import { ToolsRepository } from '../modules/tools/tools.repository.js';
import { QuoteRepository } from '../modules/quote/quote.repository.js';
import { QuoteService } from '../modules/quote/quote.service.js';
import { realAudit } from '../modules/audit/test-doubles.js';
import { createTestPrisma, ensureInitialRuleConfig, resetDatabase } from './integration-db.js';

import {
  ACTIVE_PERIOD_SEQUENCE,
  ACTIVE_SERVICE_DATES,
  SPPG_CODE,
  seedAll,
} from '../../prisma/seed/index.js';

/**
 * How many suppliers answer one RFQ round, on every service date (T-23/KAN-12).
 *
 * The demo risk this exists to catch. A supplier's answer is decided per
 * calendar day (`decideRfqOutcome`): about 12% of the ordinary ones refuse and
 * another 15% say nothing, so one round reaches roughly 73% of them. With
 * fifteen ordinary suppliers that came to fourteen answers on 4 January — one
 * under R2's floor of fifteen — and the one-day allocation was `INFEASIBLE`
 * every single time, on a plan that was otherwise sound.
 *
 * The golden run proves 4 January. It cannot prove the other nine dates, and
 * the mock's answer is a function of the date, so "it works on the fourth" is
 * not the same claim as "it works in the demo". This test is the other nine:
 * one round per service date of the active period, each asserting the floor.
 *
 * The floor asserted here is R2's fifteen, not the sixteen the seed aims for.
 * The seed targets one above the floor so an unlucky date has somewhere to
 * fall; the test fails when the thing that actually matters breaks, which is
 * the floor itself. The per-date figures go to the CI log either way, so the
 * margin is visible without being a thing the build trips over.
 *
 * Needs `DATABASE_URL` and truncates, so it only ever points at a throwaway
 * container (TESTING.md §2).
 */

/** R2's floor: the drafts must come from at least this many suppliers. */
const MIN_SUPPLIERS = 15;

/** Most commodities one RFQ may ask about, and one supplier's limit per day. */
const RFQ_INGREDIENT_LIMIT = 20;

function payloadOf(outcome: ToolOutcome): unknown {
  if (!outcome.ok) {
    throw new Error(`Tool gagal: ${outcome.error.code} — ${outcome.error.message}`);
  }
  return outcome.data;
}

describe('jumlah pemasok yang menjawab satu putaran RFQ, per tanggal layanan', () => {
  let prisma: PrismaClient;
  let tools: ToolRegistryService;
  let baseCtx: ToolContext;
  /** The mock's clock. Each round is run on the date it asks about. */
  let now: Date;

  beforeAll(async () => {
    prisma = createTestPrisma();
    await resetDatabase(prisma);
    await ensureInitialRuleConfig(prisma);
    await seedAll(prisma);

    const asPrismaService = prisma as unknown as PrismaService;
    now = new Date(`${ACTIVE_SERVICE_DATES[0] ?? '2027-01-04'}T03:00:00.000Z`);
    const audit = realAudit(asPrismaService, () => now);
    const rules = new RulesService(new RulesRepository(asPrismaService));
    const runtime = new MockRuntime(new MockStateStore(), { now: () => now });
    const mockRepository = new MockRepository(asPrismaService);
    const prices = new MockPriceService(rules);
    const portal = new MockSupplierPortalService(mockRepository, prices, runtime);
    const market = new SourcingDataService(
      new MockMarketplaceService(mockRepository, prices),
      portal,
    );

    tools = new ToolRegistryService([
      new ReadToolsService(new ToolsRepository(asPrismaService), rules, market),
      new SourcingToolsService(
        new QuoteService(new QuoteRepository(asPrismaService, audit), portal),
      ),
    ]);

    const sppg = await prisma.sppg.findUniqueOrThrow({
      where: { code: SPPG_CODE },
      select: { id: true },
    });
    const period = await prisma.period.findUniqueOrThrow({
      where: { sppgId_sequence: { sppgId: sppg.id, sequence: ACTIVE_PERIOD_SEQUENCE } },
      select: { id: true },
    });
    baseCtx = {
      sppgId: sppg.id,
      periodId: period.id,
      asOf: now,
      ruleConfigVersion: 1,
      runId: null,
    };
  }, 120_000);

  afterAll(async () => {
    await prisma.$disconnect();
  });

  /**
   * One round for one date, exactly as the agent would ask for it.
   *
   * The clock moves to the date being asked about, which is both what a real
   * run does and what keeps the one-RFQ-per-supplier-per-day limit out of the
   * way: ten rounds on ten different calendar days claim ten different days,
   * so nothing comes back `RATE_LIMITED`.
   */
  async function roundFor(serviceDate: string): Promise<{ responded: number; contacted: number }> {
    now = new Date(`${serviceDate}T03:00:00.000Z`);
    const ctx: ToolContext = { ...baseCtx, asOf: now };

    const requirements = payloadOf(
      await tools.runTool('compute_requirements', { serviceDates: [serviceDate] }, ctx),
    ) as { lines: readonly { ingredientCode: string; shortfall: string }[] };
    const codes = requirements.lines
      .filter((line) => Number(line.shortfall) > 0)
      .map((line) => line.ingredientCode)
      .slice(0, RFQ_INGREDIENT_LIMIT);

    const summary = payloadOf(
      await tools.runTool('request_quotes', { ingredientCodes: codes }, ctx),
    ) as { respondedCount: number; contactedCount: number };

    return { responded: summary.respondedCount, contacted: summary.contactedCount };
  }

  it('mencapai lantai R2 di setiap tanggal layanan periode aktif', async () => {
    const perDate: { serviceDate: string; responded: number; contacted: number }[] = [];

    // Sequential on purpose: each round claims a day for every supplier it
    // reaches, and the claim is the thing being exercised.
    for (const serviceDate of ACTIVE_SERVICE_DATES) {
      perDate.push({ serviceDate, ...(await roundFor(serviceDate)) });
    }

    // Printed before the assertion, so a failing date still reports every
    // date's figure rather than only the first one that broke.
    process.stdout.write(
      `RFQ_COVERAGE_METRICS${JSON.stringify({
        minSuppliers: MIN_SUPPLIERS,
        perDate,
        worstDate: perDate.reduce((worst, row) => (row.responded < worst.responded ? row : worst)),
      })}RFQ_COVERAGE_METRICS_END\n`,
    );

    for (const row of perDate) {
      expect({ serviceDate: row.serviceDate, atLeast: row.responded >= MIN_SUPPLIERS }).toEqual({
        serviceDate: row.serviceDate,
        atLeast: true,
      });
    }
    expect(perDate).toHaveLength(ACTIVE_SERVICE_DATES.length);
  }, 300_000);
});
