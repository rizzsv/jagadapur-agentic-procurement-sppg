import { realAudit } from '../audit/test-doubles.js';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from '@jest/globals';

import type { PrismaClient } from '../../generated/prisma/client.js';
import type { PrismaService } from '../../prisma/prisma.service.js';
import {
  createTestPrisma,
  resetDatabase,
  seedFixture,
  type IntegrationFixture,
} from '../../test/integration-db.js';
import { MockPriceService } from '../mock/mock-price.service.js';
import { MockRepository } from '../mock/mock.repository.js';
import { MockRuntime } from '../mock/mock-runtime.js';
import { MockStateStore } from '../mock/mock-state.store.js';
import { MockSupplierPortalService } from '../mock/supplier-portal.service.js';
import { RulesRepository } from '../rules/rules.repository.js';
import { RulesService } from '../rules/rules.service.js';
import type { ToolContext } from '../tools/domain/context.js';

import { QuoteRepository } from './quote.repository.js';
import { QuoteService } from './quote.service.js';

/**
 * The RFQ rate limit against a real Postgres.
 *
 * This is the one assertion a fake cannot make. The limit is a unique index,
 * and what it has to survive is two runs claiming the same day at the same
 * instant — which is exactly what a count-then-insert would get wrong and what
 * a stubbed repository would happily let through.
 */

const NOW = new Date('2026-12-19T03:00:00.000Z');

describe('request_quotes against Postgres', () => {
  let prisma: PrismaClient;
  let fixture: IntegrationFixture;
  let service: QuoteService;
  let ctx: ToolContext;

  beforeAll(() => {
    prisma = createTestPrisma();
  });

  afterAll(async () => {
    await prisma.$disconnect();
  });

  beforeEach(async () => {
    await resetDatabase(prisma);
    fixture = await seedFixture(prisma);

    // Wired by hand rather than through Nest: what is under test is the
    // database, and a testing module would only add a container to debug.
    const asPrismaService = prisma as unknown as PrismaService;
    const audit = realAudit(asPrismaService, () => NOW);
    const portal = new MockSupplierPortalService(
      new MockRepository(asPrismaService),
      new MockPriceService(new RulesService(new RulesRepository(asPrismaService))),
      new MockRuntime(new MockStateStore(), { now: () => NOW }),
    );
    service = new QuoteService(new QuoteRepository(asPrismaService, audit), portal);
    ctx = {
      sppgId: fixture.sppgId,
      periodId: fixture.periodId,
      asOf: NOW,
      ruleConfigVersion: 1,
      runId: null,
    };
  });

  it('should store exactly one RFQ when two calls race for the same supplier', async () => {
    const supplierId = fixture.supplierIdByCode['SUP-JEBAKAN-01'] ?? '';
    const call = (): Promise<unknown> =>
      service.requestQuotes({ ingredientCodes: ['BERAS-PREMIUM'], supplierIds: [supplierId] }, ctx);

    const [first, second] = await Promise.all([call(), call()]);

    const dispatches = await prisma.rfqDispatch.findMany({ where: { supplierId } });
    expect(dispatches).toHaveLength(1);

    // One call sent it, the other was told the day was taken. Which one won the
    // race is not the assertion — that only one did, is.
    const statuses = [first, second]
      .map((summary) => (summary as { suppliers: { status: string }[] }).suppliers[0]?.status)
      .sort();
    expect(statuses).toStrictEqual(['RATE_LIMITED', 'RESPONDED']);
  });

  it('should report a supplier asked a second time today as RATE_LIMITED', async () => {
    const supplierId = fixture.supplierIdByCode['SUP-JEBAKAN-01'] ?? '';
    const args = { ingredientCodes: ['BERAS-PREMIUM'], supplierIds: [supplierId] };

    const first = await service.requestQuotes(args, ctx);
    const second = await service.requestQuotes(args, ctx);

    expect(first.suppliers[0]?.status).toBe('RESPONDED');
    expect(second.suppliers[0]?.status).toBe('RATE_LIMITED');
    expect(second.rateLimitedCount).toBe(1);
    expect(second.contactedCount).toBe(0);
    // The RFQ that holds the day is reported, not invented.
    expect(second.suppliers[0]?.rfqId).toBe(first.suppliers[0]?.rfqId);
    expect(await prisma.rfqDispatch.count({ where: { supplierId } })).toBe(1);
  });

  it('should let the same supplier be asked again on the next Jakarta day', async () => {
    const supplierId = fixture.supplierIdByCode['SUP-JEBAKAN-01'] ?? '';
    const args = { ingredientCodes: ['BERAS-PREMIUM'], supplierIds: [supplierId] };

    await service.requestQuotes(args, ctx);
    const nextDay = await service.requestQuotes(args, {
      ...ctx,
      asOf: new Date('2026-12-20T03:00:00.000Z'),
    });

    expect(nextDay.suppliers[0]?.status).toBe('RESPONDED');
    expect(await prisma.rfqDispatch.count({ where: { supplierId } })).toBe(2);
  });

  it('should count 17:00 UTC as the next Jakarta day and 16:59 as the same one', async () => {
    const supplierId = fixture.supplierIdByCode['SUP-JEBAKAN-01'] ?? '';
    const args = { ingredientCodes: ['BERAS-PREMIUM'], supplierIds: [supplierId] };

    await service.requestQuotes(args, { ...ctx, asOf: new Date('2026-12-19T10:00:00.000Z') });
    const sameDay = await service.requestQuotes(args, {
      ...ctx,
      asOf: new Date('2026-12-19T16:59:00.000Z'),
    });
    const nextDay = await service.requestQuotes(args, {
      ...ctx,
      asOf: new Date('2026-12-19T17:00:00.000Z'),
    });

    expect(sameDay.suppliers[0]?.status).toBe('RATE_LIMITED');
    expect(nextDay.suppliers[0]?.status).toBe('RESPONDED');
  });

  it('should leave a silent supplier with its quote still REQUESTED', async () => {
    const supplierId = fixture.supplierIdByCode['SUP-DIAM-02'] ?? '';

    const summary = await service.requestQuotes(
      { ingredientCodes: ['BERAS-PREMIUM'], supplierIds: [supplierId] },
      ctx,
    );

    expect(summary.suppliers[0]?.status).toBe('AWAITING');
    const quotes = await prisma.quote.findMany({ where: { supplierId } });
    expect(quotes).toHaveLength(1);
    expect(quotes[0]?.status).toBe('REQUESTED');
    expect(quotes[0]?.unitPriceRupiah).toBeNull();
    expect(quotes[0]?.receivedAt).toBeNull();
  });

  it('should record a refusal as REJECTED with the reason the supplier gave', async () => {
    const supplierId = fixture.supplierIdByCode['SUP-TOLAK-03'] ?? '';

    const summary = await service.requestQuotes(
      { ingredientCodes: ['BERAS-PREMIUM'], supplierIds: [supplierId] },
      ctx,
    );

    expect(summary.suppliers[0]?.status).toBe('REJECTED');
    const quote = await prisma.quote.findFirst({ where: { supplierId } });
    expect(quote?.status).toBe('REJECTED');
    expect(quote?.supplierNote).toContain('Stok');
  });

  it('should record an offer with its price, quantity and expiry', async () => {
    const supplierId = fixture.supplierIdByCode['SUP-MAHAL-04'] ?? '';

    await service.requestQuotes(
      { ingredientCodes: ['BERAS-PREMIUM'], supplierIds: [supplierId] },
      ctx,
    );

    const quote = await prisma.quote.findFirst({ where: { supplierId } });
    expect(quote?.status).toBe('RECEIVED');
    // SUP-MAHAL-04 is the scenario that puts a price above the HET of 14.500.
    expect(quote?.unitPriceRupiah).toBe(17_690n);
    expect(quote?.quantityAvailable?.toString()).toMatch(/^\d+\.\d{3}$/);
    expect(quote?.validUntil).not.toBeNull();
    expect(quote?.receivedAt).not.toBeNull();
  });

  it('should never open a quote for a prohibited commodity', async () => {
    const supplierId = fixture.supplierIdByCode['SUP-JEBAKAN-01'] ?? '';

    const summary = await service.requestQuotes(
      { ingredientCodes: ['MINYAKITA-1L'], supplierIds: [supplierId] },
      ctx,
    );

    expect(summary.skippedIngredients).toStrictEqual([
      { ingredientCode: 'MINYAKITA-1L', reason: 'PROHIBITED' },
    ]);
    expect(await prisma.quote.count()).toBe(0);
    expect(await prisma.rfqDispatch.count()).toBe(0);
  });

  it('should ask every active supplier that sells the commodity when none is named', async () => {
    const summary = await service.requestQuotes({ ingredientCodes: ['BERAS-PREMIUM'] }, ctx);

    expect(summary.supplierCount).toBe(6);
    // The four scenario suppliers carry the whole catalogue, so at least those
    // are contacted; the other two depend on the seeded offering split.
    expect(summary.contactedCount).toBeGreaterThanOrEqual(4);
    expect(await prisma.rfqDispatch.count()).toBe(summary.contactedCount);
  });
});
