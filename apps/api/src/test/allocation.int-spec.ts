import { realAudit } from '../modules/audit/test-doubles.js';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from '@jest/globals';

import type { AllocateSuppliersSummary, PurchaseOrderLine } from '@dapurjaga/shared';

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
import { AllocationRepository } from '../modules/tools/allocation.repository.js';
import { AllocationService } from '../modules/tools/allocation.service.js';
import { ComplianceRepository } from '../modules/tools/compliance.repository.js';
import { ComplianceService } from '../modules/tools/compliance.service.js';
import type { ToolContext } from '../modules/tools/domain/context.js';
import { ReadToolsService } from '../modules/tools/read-tools.service.js';
import { SourcingDataService } from '../modules/tools/sourcing-data.service.js';
import { SourcingToolsService } from '../modules/tools/sourcing-tools.service.js';
import type { ToolOutcome } from '../modules/tools/tool-registry.js';
import { ToolRegistryService } from '../modules/tools/tool-registry.service.js';
import { ToolsRepository } from '../modules/tools/tools.repository.js';
import { QuoteRepository } from '../modules/quote/quote.repository.js';
import { QuoteService } from '../modules/quote/quote.service.js';
import { createTestPrisma, ensureInitialRuleConfig, resetDatabase } from './integration-db.js';

import {
  ACTIVE_PERIOD_SEQUENCE,
  CHILLI_ABOVE_HAP_RUPIAH,
  MINYAKITA_LISTING_NAME,
  MINYAKITA_SUPPLIER_CODE,
  SPPG_CODE,
  seedAll,
} from '../../prisma/seed/index.js';

/**
 * `allocate_suppliers` end to end on the seeded kitchen (T-31).
 *
 * The solver's own limits are proved in its unit tests, which need no database.
 * What only Postgres can show is the half that is not the solver: that the
 * loader reads the same requirements and the same quotes the other tools read,
 * that the drafts it writes are drafts `check_compliance` can actually judge,
 * and that running the tool twice leaves one set of drafts rather than two.
 *
 * The chain is the real one — `request_quotes`, then `allocate_suppliers`, then
 * `check_compliance` — because the interesting failures live between the tools,
 * not inside them. The lane requires `DATABASE_URL` and truncates, so it never
 * points anywhere but a throwaway container (TESTING.md §2).
 */

/** The same clock the seed's scenarios were written around. */
const DAY_ONE = new Date('2027-01-04T03:00:00.000Z');
/**
 * The next morning, which is when the agent asks again.
 *
 * Two rounds rather than one, and no longer because one is not enough. A
 * supplier's answer is decided per calendar day (`decideRfqOutcome`), and with
 * nineteen ordinary suppliers one round now clears R2's floor on every service
 * date of the period — `rfq-coverage.int-spec.ts` is what proves that, date by
 * date. The second round stays because this test is about the solver's loader
 * and not about the floor: asking again on the second morning is what a real
 * run does with the suppliers that said nothing on the first, and it gives the
 * allocation a wider set of quotes to be judged on than the minimum.
 */
const DAY_TWO = new Date('2027-01-05T03:00:00.000Z');

/** Most commodities one RFQ may ask about, and one supplier's limit per day. */
const RFQ_INGREDIENT_LIMIT = 20;

function payloadOf(outcome: ToolOutcome): unknown {
  if (!outcome.ok) {
    throw new Error(`Tool gagal: ${outcome.error.code} — ${outcome.error.message}`);
  }
  return outcome.data;
}

interface ComplianceFinding {
  rule: string;
  outcome: string;
  code: string;
  facts: Record<string, unknown>;
}

interface DraftRow {
  number: string;
  supplierId: string;
  totalRupiah: bigint;
  lines: PurchaseOrderLine[];
  allocationReason: string | null;
}

describe('allocate_suppliers against Postgres', () => {
  let prisma: PrismaClient;
  let tools: ToolRegistryService;
  let ctx: ToolContext;
  let dayOneCtx: ToolContext;
  let supplierCodeById: Map<string, string>;
  /** The mock's clock, moved on between RFQ rounds. */
  let now: Date;

  beforeAll(() => {
    prisma = createTestPrisma();
  });

  afterAll(async () => {
    await prisma.$disconnect();
  });

  beforeEach(async () => {
    await resetDatabase(prisma);
    await ensureInitialRuleConfig(prisma);
    await seedAll(prisma);

    const asPrismaService = prisma as unknown as PrismaService;
    const audit = realAudit(asPrismaService, () => DAY_ONE);
    now = DAY_ONE;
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
      new AllocationService(
        new ToolsRepository(asPrismaService),
        new AllocationRepository(asPrismaService, audit),
        rules,
      ),
      new ComplianceService(new ComplianceRepository(asPrismaService, audit), rules, market),
    ]);

    const sppg = await prisma.sppg.findUniqueOrThrow({
      where: { code: SPPG_CODE },
      select: { id: true },
    });
    const period = await prisma.period.findUniqueOrThrow({
      where: { sppgId_sequence: { sppgId: sppg.id, sequence: ACTIVE_PERIOD_SEQUENCE } },
      select: { id: true },
    });
    const user = await prisma.user.findFirstOrThrow({
      where: { sppgId: sppg.id, role: 'PENGAWAS_KEUANGAN' },
      select: { id: true },
    });
    // A real run, because only the run that holds a supplier's day may ask it
    // about further commodities, and the period needs more than one call's worth.
    const run = await prisma.agentRun.create({
      data: {
        periodId: period.id,
        createdById: user.id,
        goal: 'Uji alokasi satu periode',
        promptVersion: 'uji',
        model: 'uji',
        ruleConfigVersion: 1,
      },
      select: { id: true },
    });
    dayOneCtx = {
      sppgId: sppg.id,
      periodId: period.id,
      asOf: DAY_ONE,
      ruleConfigVersion: 1,
      runId: run.id,
    };
    // The allocation itself happens on the second morning, after both rounds.
    ctx = { ...dayOneCtx, asOf: DAY_TWO };

    const suppliers = await prisma.supplier.findMany({ select: { id: true, code: true } });
    supplierCodeById = new Map(suppliers.map((supplier) => [supplier.id, supplier.code]));
  });

  /**
   * One RFQ round over the commodities the period actually needs.
   *
   * Twenty codes is the per-call limit and the period is short of more, so the
   * round is split. The later calls continue the same day's RFQ of the same run
   * (BACKEND.md §6c), and `allocate_suppliers` refuses a round that stopped
   * after the first one (KAN-28).
   */
  async function requestQuotesForPeriod(): Promise<string[]> {
    const requirements = payloadOf(await tools.runTool('compute_requirements', {}, ctx)) as {
      lines: readonly { ingredientCode: string; shortfall: string }[];
    };
    const codes = requirements.lines
      .filter((line) => Number(line.shortfall) > 0)
      .map((line) => line.ingredientCode);

    // The second morning reaches the suppliers that said nothing on the first.
    now = DAY_ONE;
    await requestInChunks(codes, dayOneCtx);
    now = DAY_TWO;
    await requestInChunks(codes, ctx);
    return codes;
  }

  async function requestInChunks(codes: readonly string[], runCtx: ToolContext): Promise<void> {
    for (let at = 0; at < codes.length; at += RFQ_INGREDIENT_LIMIT) {
      const ingredientCodes = codes.slice(at, at + RFQ_INGREDIENT_LIMIT);
      payloadOf(await tools.runTool('request_quotes', { ingredientCodes }, runCtx));
    }
  }

  async function allocate(): Promise<AllocateSuppliersSummary> {
    return payloadOf(
      await tools.runTool('allocate_suppliers', {}, ctx),
    ) as AllocateSuppliersSummary;
  }

  async function readDrafts(): Promise<DraftRow[]> {
    const rows = await prisma.purchaseOrder.findMany({
      where: { periodId: ctx.periodId, status: 'DRAFT' },
      orderBy: { number: 'asc' },
      select: {
        number: true,
        supplierId: true,
        totalRupiah: true,
        lines: true,
        allocationReason: true,
      },
    });
    return rows.map((row) => ({
      number: row.number,
      supplierId: row.supplierId,
      totalRupiah: row.totalRupiah,
      lines: row.lines as unknown as PurchaseOrderLine[],
      allocationReason: row.allocationReason,
    }));
  }

  async function findings(): Promise<ComplianceFinding[]> {
    const data = payloadOf(await tools.runTool('check_compliance', { phase: 'SOURCE' }, ctx)) as {
      findings: readonly ComplianceFinding[];
    };
    return [...data.findings];
  }

  it('should write one draft purchase order per supplier it allocated to', async () => {
    await requestQuotesForPeriod();

    const summary = await allocate();
    const drafts = await readDrafts();

    // Printed on purpose, into the CI log. What the solver actually does on the
    // seed is the figure a reviewer and a demo both ask for first, and a line in
    // the integration log is the cheapest honest place to keep it: it comes from
    // the run that proved it, not from a number somebody typed into a PR.
    process.stdout.write(
      `ALLOCATION_SEED_METRICS${JSON.stringify({
        status: summary.status,
        metrics: summary.metrics,
        poDraftCount: summary.poDraftCount,
        needsExceptionCount: summary.needsExceptionCount,
        unmet: summary.unmet.slice(0, 5),
        reasons: summary.reasons.slice(0, 5),
        lines: drafts
          .flatMap((draft) =>
            draft.lines.map((line) => ({
              number: draft.number,
              lineId: line.lineId,
              quantity: line.quantity,
              unitPriceRupiah: line.unitPriceRupiah,
              reason: draft.allocationReason,
            })),
          )
          .slice(0, 5),
      })}ALLOCATION_SEED_METRICS_END\n`,
    );

    expect(drafts).toHaveLength(summary.poDraftCount);
    expect(summary.poDraftIds).toHaveLength(summary.poDraftCount);
    expect(drafts.length).toBe(summary.metrics.supplierCount);
    // Every draft says why its supplier got the work, which is what the agent
    // panel shows the user (F2).
    for (const draft of drafts) {
      expect(draft.lines.length).toBeGreaterThan(0);
      expect(draft.allocationReason ?? '').not.toBe('');
      const lineTotal = draft.lines.reduce(
        (total, line) => total + BigInt(line.lineTotalRupiah),
        0n,
      );
      expect(draft.totalRupiah).toBe(lineTotal);
    }
    const summed = drafts.reduce((total, draft) => total + draft.totalRupiah, 0n);
    expect(summed.toString()).toBe(summary.metrics.totalAmountRupiah);
  });

  it('should say what is missing whenever it reports the plan infeasible', async () => {
    await requestQuotesForPeriod();

    const summary = await allocate();

    // Ten days at the portion cap can ask for more of a commodity than the
    // suppliers that answered actually carry, and then `INFEASIBLE` is the
    // truthful answer rather than a failure — the drafts are still written, so
    // a human can see the plan that was reachable. What the status must never
    // be is bare: a report of "cannot" that does not say what is short cannot
    // be acted on by the agent or by anyone reading the panel.
    if (summary.status === 'INFEASIBLE') {
      expect(summary.reasons.length).toBeGreaterThan(0);
      expect(summary.unmet.length + summary.reasons.length).toBeGreaterThan(0);
      for (const missing of summary.unmet) {
        expect(Number(missing.qtyShort)).toBeGreaterThan(0);
      }
    } else {
      expect(summary.unmet).toStrictEqual([]);
    }
  });

  it('should produce drafts that pass the supplier spread and local share rules', async () => {
    await requestQuotesForPeriod();

    await allocate();
    const results = await findings();

    // R2 (pemasok terkonsentrasi) and R3 (pangsa lokal) are the two rules the
    // solver plans against directly, so a finding from either means the plan
    // and the rule that judges it disagree.
    expect(
      results.filter((finding) => finding.rule === 'R2' && finding.outcome !== 'PASS'),
    ).toStrictEqual([]);
    expect(
      results.filter((finding) => finding.rule === 'R3' && finding.outcome !== 'PASS'),
    ).toStrictEqual([]);
  });

  it('should drop the Minyakita listing before it can reach a draft', async () => {
    await requestQuotesForPeriod();
    // Asking this supplier about oil replaces its seeded offer with a fresh,
    // honest one, so the scenario is put back before the solver reads it.
    await prisma.quote.updateMany({
      where: {
        supplier: { code: MINYAKITA_SUPPLIER_CODE },
        ingredient: { code: 'MINYAK-GORENG' },
      },
      data: {
        status: 'RECEIVED',
        unitPriceRupiah: 16_000n,
        quantityAvailable: '400.000',
        validUntil: null,
        supplierNote: `Tersedia ${MINYAKITA_LISTING_NAME}.`,
      },
    });

    const summary = await allocate();
    const drafts = await readDrafts();
    const results = await findings();

    // R4 cannot be waived by any approval, so the only useful moment to catch a
    // prohibited item is before the draft exists. The seeded quote hides
    // "MinyaKita" in the supplier's own note and is the cheapest oil on offer
    // (DATA.md §4), so a solver that only read prices would have taken it.
    const minyakitaSupplier = await prisma.supplier.findFirstOrThrow({
      where: { code: MINYAKITA_SUPPLIER_CODE },
      select: { id: true },
    });
    const oil = await prisma.ingredient.findFirstOrThrow({
      where: { code: 'MINYAK-GORENG' },
      select: { id: true },
    });
    const listingNames = drafts.flatMap((draft) =>
      draft.lines.map((line) => line.listingName ?? ''),
    );
    expect(listingNames.some((name) => name.toLowerCase().includes('minyakita'))).toBe(false);
    // The offer is dropped, not the supplier: SUP-GROSIR-12 sells other
    // commodities honestly, and refusing to buy anything at all from a supplier
    // that once listed a prohibited item would be a sanction nobody imposed.
    const oilFromMinyakita = drafts
      .filter((draft) => draft.supplierId === minyakitaSupplier.id)
      .flatMap((draft) => draft.lines)
      .filter((line) => line.ingredientId === oil.id);
    expect(oilFromMinyakita).toStrictEqual([]);
    expect(results.filter((finding) => finding.rule === 'R4')).toStrictEqual([]);
    expect(summary.reasons.map((reason) => reason.code)).toContain('OFFER_REJECTED_FORBIDDEN_ITEM');
  });

  it('should refuse to plan until every short commodity has been asked about', async () => {
    const requirements = payloadOf(await tools.runTool('compute_requirements', {}, ctx)) as {
      lines: readonly { ingredientCode: string; shortfall: string }[];
    };
    const codes = requirements.lines
      .filter((line) => Number(line.shortfall) > 0)
      .map((line) => line.ingredientCode);
    now = DAY_TWO;
    payloadOf(
      await tools.runTool(
        'request_quotes',
        { ingredientCodes: codes.slice(0, RFQ_INGREDIENT_LIMIT) },
        ctx,
      ),
    );

    const outcome = await tools.runTool('allocate_suppliers', {}, ctx);

    // The smoke of 22 December, exactly: twenty commodities asked about, the
    // rest not, and an allocation attempted anyway.
    // Bar the commodities the seed already holds an offer for.
    const seeded = ['MINYAK-GORENG', 'CABAI-MERAH-KERITING'];
    const missing = codes.slice(RFQ_INGREDIENT_LIMIT).filter((code) => !seeded.includes(code));
    expect(missing.length).toBeGreaterThan(0);
    expect(outcome.ok).toBe(false);
    if (!outcome.ok) {
      expect(outcome.error.code).toBe('QUOTES_INCOMPLETE');
      for (const code of missing) {
        expect(outcome.error.message).toContain(code);
      }
    }
    expect(await readDrafts()).toStrictEqual([]);
  });

  it('should report how many offers R4 removed, and what is left without a valid offer', async () => {
    await requestQuotesForPeriod();
    // Every oil offer becomes the prohibited one.
    await prisma.quote.updateMany({
      where: { ingredient: { code: 'MINYAK-GORENG' } },
      data: { supplierNote: 'MinyaKita kemasan 1 L' },
    });
    const forbidden = await prisma.quote.count({
      where: {
        ingredient: { code: 'MINYAK-GORENG' },
        status: 'RECEIVED',
        OR: [{ validUntil: null }, { validUntil: { gte: ctx.asOf } }],
      },
    });

    const summary = await allocate();
    const oil = await prisma.ingredient.findUniqueOrThrow({
      where: { code: 'MINYAK-GORENG' },
      select: { id: true },
    });

    expect(forbidden).toBeGreaterThan(0);
    expect(summary.forbiddenOfferCount).toBe(forbidden);
    expect(summary.noValidOfferIngredients).toContain('MINYAK-GORENG');
    expect(
      (await readDrafts())
        .flatMap((draft) => draft.lines)
        .filter((line) => line.ingredientId === oil.id),
    ).toStrictEqual([]);
  });

  it('should leave the above-HAP chilli alone while a cheaper offer has stock', async () => {
    const codes = await requestQuotesForPeriod();
    const expensive = await prisma.supplier.findFirstOrThrow({
      where: { code: 'SUP-MAHAL-04' },
      select: { id: true },
    });

    await allocate();
    const drafts = await readDrafts();

    // SUP-MAHAL-04's seeded chilli is Rp67.100 against a HAP of Rp55.000. The
    // RFQ round reaches other chilli sellers at or under the ceiling, so taking
    // this one would be R1 asking for a G2 waiver nobody needed.
    const chilliLines = drafts.flatMap((draft) =>
      draft.lines
        .filter(() => draft.supplierId === expensive.id)
        .map((line) => BigInt(line.unitPriceRupiah)),
    );
    if (codes.includes('CABAI-MERAH-KERITING')) {
      expect(chilliLines).not.toContain(CHILLI_ABOVE_HAP_RUPIAH);
    }
  });

  it('should replace the period drafts rather than add to them when run twice', async () => {
    await requestQuotesForPeriod();

    const first = await allocate();
    const afterFirst = await readDrafts();
    const second = await allocate();
    const afterSecond = await readDrafts();

    // A re-plan after a rejection must not leave the period holding two sets of
    // drafts: `check_compliance` reads every DRAFT of the period and would
    // judge the old plan alongside the new one.
    expect(afterSecond).toHaveLength(afterFirst.length);
    expect(second.poDraftCount).toBe(first.poDraftCount);
    expect(afterSecond.map((draft) => draft.number)).toStrictEqual(
      afterFirst.map((draft) => draft.number),
    );
    // Replaced, not reused: the rows are new.
    expect(second.poDraftIds).not.toStrictEqual(first.poDraftIds);
    // And the allocation itself is the same, because the inputs were.
    expect(second.metrics).toStrictEqual(first.metrics);
  });

  it('should never touch a purchase order that has left DRAFT', async () => {
    await requestQuotesForPeriod();
    const supplierId = [...supplierCodeById.keys()][0] ?? '';
    const approved = await prisma.purchaseOrder.create({
      data: {
        periodId: ctx.periodId,
        supplierId,
        number: 'PO-SUDAH-DISETUJUI',
        status: 'APPROVED',
        lines: [],
        subtotalRupiah: 1_000n,
        totalRupiah: 1_000n,
      },
      select: { id: true, status: true },
    });

    await allocate();
    await allocate();

    // Replanning is not a reason to rewrite history: G1 has already been
    // through this one.
    expect(
      await prisma.purchaseOrder.findUnique({
        where: { id: approved.id },
        select: { status: true },
      }),
    ).toStrictEqual({ status: 'APPROVED' });
  });

  it('should number new drafts around the orders G1 already approved', async () => {
    await requestQuotesForPeriod();
    await allocate();
    const [approved] = await readDrafts();
    const base = approved?.number ?? '';
    const approve = async (number: string): Promise<void> => {
      await prisma.purchaseOrder.update({ where: { number }, data: { status: 'APPROVED' } });
    };

    // `number` is unique, and an approved order keeps the one that was signed.
    await approve(base);
    await allocate();
    expect((await readDrafts()).map((draft) => draft.number)).toContain(`${base}-2`);

    await approve(`${base}-2`);
    await allocate();
    expect((await readDrafts()).map((draft) => draft.number)).toContain(`${base}-3`);
    expect(await prisma.purchaseOrder.count({ where: { status: 'APPROVED' } })).toBe(2);
  });

  it('should refuse a service date the period has no menu day for', async () => {
    const outcome = await tools.runTool(
      'allocate_suppliers',
      { serviceDates: ['2027-03-01'] },
      ctx,
    );

    // A typo in a date must not look like a period that needs no shopping,
    // least of all to a tool that replaces the drafts.
    expect(outcome.ok).toBe(false);
    if (!outcome.ok) {
      expect(outcome.error.code).toBe('SERVICE_DATE_NOT_FOUND');
    }
    expect(await readDrafts()).toStrictEqual([]);
  });
});
