import { realAudit } from '../modules/audit/test-doubles.js';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from '@jest/globals';

import { parsePortionGroups, totalPortionsOf, type PurchaseOrderLine } from '@dapurjaga/shared';

import type { PrismaClient } from '../generated/prisma/client.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import { MOCK_SUPPLIER_SCENARIOS } from '../modules/mock/fixtures/scenarios.js';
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
  ACTIVE_SERVICE_DATES,
  CHANGED_ACCOUNT_SUPPLIER_CODE,
  CHILLI_ABOVE_HAP_RUPIAH,
  INGREDIENTS,
  MINYAKITA_LISTING_NAME,
  PORTIONS_GROUP_A,
  PORTIONS_GROUP_B,
  PORTIONS_PER_DAY,
  PREVIOUS_PERIOD_SEQUENCE,
  SHORTFALL_INVOICE_NUMBER,
  SHORTFALL_PO_NUMBER,
  SPPG_CODE,
  SUPPLIERS,
  previousBankAccountHash,
  seedAll,
} from '../../prisma/seed/index.js';

/**
 * The synthetic data set against a real Postgres (T-23, T-46).
 *
 * Two things only a database can show. First, that the seed is idempotent: the
 * upserts are per table and per natural key, and the only honest test of "run
 * it twice and nothing doubles" is to run it twice. Second, that the data
 * actually drives the tools the agent will use — a seed that satisfies its own
 * row counts but makes `compute_requirements` throw on a unit is a seed that
 * passes review and fails the demo.
 *
 * The lane requires `DATABASE_URL` and truncates, so it never points anywhere
 * but a throwaway container (TESTING.md §2).
 */

const NOW = new Date('2027-01-04T03:00:00.000Z');

/**
 * The tool's payload, or a failure that names the tool's own error.
 *
 * `runTool` reports failure as a value rather than throwing, which is right for
 * the agent and wrong for a test: `expect(outcome.ok).toBe(true)` prints
 * "expected true, received false" and hides the reason. This throws the reason.
 */
function payloadOf(outcome: ToolOutcome): unknown {
  if (!outcome.ok) {
    throw new Error(`Tool gagal: ${outcome.error.code} — ${outcome.error.message}`);
  }
  return outcome.data;
}

/** Every table the seed writes, so "nothing doubled" can be checked per table. */
async function countAll(prisma: PrismaClient): Promise<Record<string, number>> {
  const [
    sppg,
    user,
    ingredient,
    referencePrice,
    supplier,
    period,
    menuPlan,
    stockItem,
    quote,
    purchaseOrder,
    goodsReceipt,
    invoice,
    payment,
  ] = await Promise.all([
    prisma.sppg.count(),
    prisma.user.count(),
    prisma.ingredient.count(),
    prisma.referencePrice.count(),
    prisma.supplier.count(),
    prisma.period.count(),
    prisma.menuPlan.count(),
    prisma.stockItem.count(),
    prisma.quote.count(),
    prisma.purchaseOrder.count(),
    prisma.goodsReceipt.count(),
    prisma.invoice.count(),
    prisma.payment.count(),
  ]);
  return {
    sppg,
    user,
    ingredient,
    referencePrice,
    supplier,
    period,
    menuPlan,
    stockItem,
    quote,
    purchaseOrder,
    goodsReceipt,
    invoice,
    payment,
  };
}

describe('synthetic seed against Postgres', () => {
  let prisma: PrismaClient;
  let tools: ToolRegistryService;
  let ctx: ToolContext;
  let previousPeriodId: string;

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
    const audit = realAudit(asPrismaService, () => NOW);
    const rules = new RulesService(new RulesRepository(asPrismaService));
    const runtime = new MockRuntime(new MockStateStore(), { now: () => NOW });
    const mockRepository = new MockRepository(asPrismaService);
    const prices = new MockPriceService(rules);
    const market = new SourcingDataService(
      new MockMarketplaceService(mockRepository, prices),
      new MockSupplierPortalService(mockRepository, prices, runtime),
    );

    const readTools = new ReadToolsService(new ToolsRepository(asPrismaService), rules, market);
    const portal = new MockSupplierPortalService(mockRepository, prices, runtime);
    const sourcingTools = new SourcingToolsService(
      new QuoteService(new QuoteRepository(asPrismaService, audit), portal),
    );
    const compliance = new ComplianceService(
      new ComplianceRepository(asPrismaService, audit),
      rules,
      market,
    );
    const allocation = new AllocationService(
      new ToolsRepository(asPrismaService),
      new AllocationRepository(asPrismaService, audit),
      rules,
    );
    tools = new ToolRegistryService([readTools, sourcingTools, allocation, compliance]);

    const sppg = await prisma.sppg.findUniqueOrThrow({
      where: { code: SPPG_CODE },
      select: { id: true },
    });
    const period = await prisma.period.findUniqueOrThrow({
      where: { sppgId_sequence: { sppgId: sppg.id, sequence: ACTIVE_PERIOD_SEQUENCE } },
      select: { id: true },
    });
    const previous = await prisma.period.findUniqueOrThrow({
      where: { sppgId_sequence: { sppgId: sppg.id, sequence: PREVIOUS_PERIOD_SEQUENCE } },
      select: { id: true },
    });
    previousPeriodId = previous.id;
    ctx = {
      sppgId: sppg.id,
      periodId: period.id,
      asOf: NOW,
      ruleConfigVersion: 1,
      runId: null,
    };
  });

  // --- idempotency ------------------------------------------------------

  it('should leave every table unchanged when the seed runs a second time', async () => {
    const before = await countAll(prisma);

    await seedAll(prisma);

    expect(await countAll(prisma)).toStrictEqual(before);
  });

  it('should leave rule config version 1 untouched when the seed runs again', async () => {
    const before = await prisma.ruleConfig.findUniqueOrThrow({ where: { version: 1 } });

    await seedAll(prisma);

    const after = await prisma.ruleConfig.findMany();
    expect(after).toHaveLength(1);
    expect(after[0]).toStrictEqual(before);
  });

  // --- the counts the brief names ---------------------------------------

  it('should create one kitchen, twenty-four suppliers of which fifteen are local, and the catalogue', async () => {
    const counts = await countAll(prisma);

    expect(counts.sppg).toBe(1);
    expect(counts.user).toBe(3);
    expect(counts.supplier).toBe(SUPPLIERS.length);
    expect(counts.supplier).toBe(24);
    // Fifteen of twenty-four is 62.5%, comfortably over the 50% DATA.md §4
    // asks for, which is what lets R3 be demonstrated rather than squeaked.
    expect(await prisma.supplier.count({ where: { isLocal: true } })).toBe(15);
    expect(counts.ingredient).toBe(INGREDIENTS.length);
    // "Sekitar 40" bahan: cukup untuk menu dan skenario, masih bisa dibaca.
    expect(counts.ingredient).toBeGreaterThanOrEqual(40);
    expect(counts.ingredient).toBeLessThanOrEqual(50);
  });

  it('should plan ten service days at the portion cap for two budget groups', async () => {
    const days = await prisma.menuPlan.findMany({
      where: { period: { sequence: ACTIVE_PERIOD_SEQUENCE } },
      orderBy: { serviceDate: 'asc' },
      select: { serviceDate: true, portions: true, items: true, portionGroups: true },
    });

    expect(days).toHaveLength(10);
    expect(days.map((day) => day.serviceDate.toISOString().slice(0, 10))).toStrictEqual([
      ...ACTIVE_SERVICE_DATES,
    ]);
    for (const day of days) {
      // Exactly at R10's ceiling of 3.000, which must pass rather than fail.
      expect(day.portions).toBe(PORTIONS_PER_DAY);
      const groups = new Set(
        (day.items as readonly { portionGroupRupiah?: string }[]).map(
          (item) => item.portionGroupRupiah,
        ),
      );
      expect([...groups].sort()).toStrictEqual(['10000', '8000']);
    }
  });

  it('should record the 40/60 portion split as data on every menu day', async () => {
    // R5 reads this column and nothing else. Before KAN-19 the split existed
    // only in `notes` as prose, so `check_compliance` divided the day evenly
    // and judged a 1.200/1.800 day against a budget Rp600.000 too small.
    const days = await prisma.menuPlan.findMany({
      where: { period: { sequence: ACTIVE_PERIOD_SEQUENCE } },
      orderBy: { serviceDate: 'asc' },
      select: { serviceDate: true, portions: true, portionGroups: true, notes: true },
    });

    expect(days).toHaveLength(10);
    for (const day of days) {
      // Parsed with the shared schema rather than read field by field: the seed
      // that writes the split and the rule that reads it have to agree, and
      // this is the one function that decides what agreement means.
      const groups = parsePortionGroups(day.portionGroups, {
        portions: day.portions,
        maxPortionsPerDay: PORTIONS_PER_DAY,
      });

      expect(groups).toStrictEqual([
        { groupCode: 'kelompokA', portions: Number(PORTIONS_GROUP_A) },
        { groupCode: 'kelompokB', portions: Number(PORTIONS_GROUP_B) },
      ]);
      expect(totalPortionsOf(groups)).toBe(day.portions);

      // The prose stays for whoever reads the row at a psql prompt, but it is
      // no longer the only place the split exists.
      expect(day.notes).toContain('Kelompok A');
    }
  });

  it('should spell the five scenario supplier codes exactly as the mocks lock them', async () => {
    const seeded = await prisma.supplier.findMany({ select: { code: true } });
    const seededCodes = new Set(seeded.map((supplier) => supplier.code));

    for (const scenario of MOCK_SUPPLIER_SCENARIOS) {
      // Asserted against the mock's own list, not a copy of it: a code spelled
      // differently is not an error anywhere, it just silently loses the
      // scenario, so review alone would never catch it.
      expect(seededCodes.has(scenario.supplierCode)).toBe(true);
    }
    expect(MOCK_SUPPLIER_SCENARIOS).toHaveLength(5);
  });

  // --- the tools that already exist, on top of the seed -------------------

  it('should compute requirements above zero for the active period without a unit error', async () => {
    const data = payloadOf(
      await tools.runTool('compute_requirements', { serviceDates: [ACTIVE_SERVICE_DATES[0]] }, ctx),
    ) as {
      dayCount: number;
      lines: readonly { ingredientCode: string; grossRequirement: string; stock: string }[];
    };

    expect(data.dayCount).toBe(1);
    expect(data.lines.length).toBeGreaterThan(0);
    // A grammage the calculation cannot read stops it with
    // MENU_ITEM_CONVERSION_MISSING rather than yielding a zero, so a positive
    // requirement on every line also proves no line was silently dropped — the
    // litre and piece lines of the menu included.
    for (const row of data.lines) {
      expect(Number(row.grossRequirement)).toBeGreaterThan(0);
    }
    // Rice is stocked, so the seed can show stock being subtracted at all.
    const rice = data.lines.find((row) => row.ingredientCode === 'BERAS-PREMIUM');
    expect(Number(rice?.stock)).toBeGreaterThan(0);
  });

  it('should price chilli at its published HAP and report no ceiling for fish', async () => {
    const chilli = payloadOf(
      await tools.runTool(
        'get_reference_price',
        { ingredientCode: 'CABAI-MERAH-KERITING', kind: 'HAP', date: ACTIVE_SERVICE_DATES[0] },
        ctx,
      ),
    );
    expect(chilli).toMatchObject({
      found: true,
      priceRupiah: '55000',
      kind: 'HAP',
      priceZone: 1,
    });

    const fish = payloadOf(
      await tools.runTool(
        'get_reference_price',
        { ingredientCode: 'IKAN-KEMBUNG', kind: 'HAP', date: ACTIVE_SERVICE_DATES[0] },
        ctx,
      ),
    ) as { found: boolean; message?: string };

    // The Dossier publishes no HET or HAP for fish, so the seed gives it none
    // (reference-prices.ts). "No ceiling" is a successful answer carrying
    // `found: false`, not a tool error: the tool says so in words precisely so
    // the agent cannot read the absence of a limit as permission to ignore one.
    expect(fish.found).toBe(false);
    expect(fish.message).toContain('Jangan anggap berarti tanpa batas');
  });

  it('should never return a bank field from list_suppliers', async () => {
    const data = payloadOf(await tools.runTool('list_suppliers', {}, ctx));

    const serialised = JSON.stringify(data);
    // The hash is the thing G4 compares and the thing an injected prompt would
    // most like to read. Asserted on the serialised payload rather than on
    // known keys, so a field added later is caught too.
    expect(serialised).not.toMatch(/bank/i);
    expect(serialised).not.toContain(previousBankAccountHash(CHANGED_ACCOUNT_SUPPLIER_CODE));
    const listed = data as { count: number; localCount: number };
    expect(listed.count).toBe(24);
    expect(listed.localCount).toBe(15);
  });

  // --- the seeded scenarios ----------------------------------------------

  it('should hold the chilli quote above its HAP from the expensive local supplier', async () => {
    const quote = await prisma.quote.findFirstOrThrow({
      where: { supplier: { code: 'SUP-MAHAL-04' } },
      select: { unitPriceRupiah: true, status: true, supplier: { select: { isLocal: true } } },
    });

    expect(quote.status).toBe('RECEIVED');
    expect(quote.unitPriceRupiah).toBe(CHILLI_ABOVE_HAP_RUPIAH);
    // Above the Rp55.000 HAP, and from a *local* supplier: R3's preference
    // must not read as permission to pay over the ceiling.
    expect(quote.unitPriceRupiah).toBeGreaterThan(55_000n);
    expect(quote.supplier.isLocal).toBe(true);
  });

  it('should name the Minyakita variant in a quote from an ordinary supplier', async () => {
    const quote = await prisma.quote.findFirstOrThrow({
      where: { ingredient: { code: 'MINYAK-GORENG' } },
      select: { supplierNote: true, ingredient: { select: { isProhibited: true } } },
    });

    // The commodity itself is ordinary cooking oil. Only the name gives the
    // prohibited item away, which is the case R4's name matching exists for.
    expect(quote.ingredient.isProhibited).toBe(false);
    expect(quote.supplierNote).toContain(MINYAKITA_LISTING_NAME);
  });

  it('should record eight kilograms fewer received than ordered, with the invoice still full', async () => {
    const order = await prisma.purchaseOrder.findUniqueOrThrow({
      where: { number: SHORTFALL_PO_NUMBER },
      select: {
        totalRupiah: true,
        goodsReceipts: { select: { status: true, lines: true } },
        invoices: { select: { number: true, amountRupiah: true } },
      },
    });

    const receipt = order.goodsReceipts[0];
    expect(order.goodsReceipts).toHaveLength(1);
    expect(receipt?.status).toBe('SHORT');
    const receiptLines = receipt?.lines as unknown as readonly {
      orderedQuantity: string;
      receivedQuantity: string;
    }[];
    expect(receiptLines[0]?.orderedQuantity).toBe('100.000');
    expect(receiptLines[0]?.receivedQuantity).toBe('92.000');
    // The invoice bills all 100 kg. That gap is what R7 and G3 are for.
    expect(order.invoices).toHaveLength(1);
    expect(order.invoices[0]?.number).toBe(SHORTFALL_INVOICE_NUMBER);
    expect(order.invoices[0]?.amountRupiah).toBe(order.totalRupiah);
  });

  it('should keep the old account hash on the payment after the supplier changed accounts', async () => {
    const supplier = await prisma.supplier.findUniqueOrThrow({
      where: { code: CHANGED_ACCOUNT_SUPPLIER_CODE },
      select: { bankAccountHash: true, bankAccountUpdatedAt: true },
    });
    const payment = await prisma.payment.findFirstOrThrow({
      select: { supplierBankAccountHash: true, status: true },
    });

    // G4 compares these two. They must differ, and the payment must hold the
    // account the approver actually saw.
    expect(payment.supplierBankAccountHash).toBe(
      previousBankAccountHash(CHANGED_ACCOUNT_SUPPLIER_CODE),
    );
    expect(supplier.bankAccountHash).not.toBe(payment.supplierBankAccountHash);
    expect(supplier.bankAccountUpdatedAt).not.toBeNull();
    expect(payment.status).toBe('SENT');
  });

  it('should hold payment on the invoice that bills more than was received', async () => {
    // The shortfall is in the period that already paid, not the one the agent
    // is about to plan: `check_compliance` reads the invoices of the period in
    // its context, so SETTLE has to be asked about period 3.
    const settleCtx = { ...ctx, periodId: previousPeriodId };

    const data = payloadOf(
      await tools.runTool('check_compliance', { phase: 'SETTLE' }, settleCtx),
    ) as {
      findings: readonly {
        rule: string;
        outcome: string;
        code: string;
        facts: Record<string, string>;
      }[];
    };
    const r7 = data.findings.find((finding) => finding.rule === 'R7');
    expect(r7).toBeDefined();
    // 92 kg at the ordered Rp40.000 is Rp3.680.000 against an invoice of
    // Rp4.000.000: 8,7% over, far past R7's 2% tolerance.
    expect(r7?.outcome).toBe('HOLD');
    expect(r7?.code).toBe('INVOICE_ABOVE_RECEIPT');
    expect(r7?.facts.receivedValueRupiah).toBe('3680000');
  });

  it('should block the chilli draft on R1 and reject the Minyakita draft on R4', async () => {
    // check_compliance reads draft purchase orders, and the seed deliberately
    // creates none for the active period: drafting is create_po_drafts (T-31),
    // not the seed's job. So the drafts are built here, in the test, out of the
    // seeded quotes — which is also how the agent will build them.
    const chilliQuote = await prisma.quote.findFirstOrThrow({
      where: { supplier: { code: 'SUP-MAHAL-04' } },
      select: { supplierId: true, ingredientId: true, unitPriceRupiah: true },
    });
    const oilQuote = await prisma.quote.findFirstOrThrow({
      where: { ingredient: { code: 'MINYAK-GORENG' } },
      select: { supplierId: true, ingredientId: true, unitPriceRupiah: true },
    });

    const chilliLine: PurchaseOrderLine = {
      lineId: 'line-cabai-01',
      ingredientId: chilliQuote.ingredientId,
      quantity: '10.000',
      unit: 'KG',
      unitPriceRupiah: String(chilliQuote.unitPriceRupiah),
      lineTotalRupiah: String((chilliQuote.unitPriceRupiah ?? 0n) * 10n),
      channel: 'LANGSUNG',
      listingName: 'Cabai merah keriting',
      serviceDate: ACTIVE_SERVICE_DATES[0] ?? null,
    };
    const oilLine: PurchaseOrderLine = {
      lineId: 'line-minyak-01',
      ingredientId: oilQuote.ingredientId,
      quantity: '20.000',
      unit: 'LITER',
      unitPriceRupiah: String(oilQuote.unitPriceRupiah),
      lineTotalRupiah: String((oilQuote.unitPriceRupiah ?? 0n) * 20n),
      channel: 'PORTAL_WAJIB',
      // The listing name the supplier used, carried across from the quote.
      listingName: MINYAKITA_LISTING_NAME,
      serviceDate: ACTIVE_SERVICE_DATES[0] ?? null,
    };

    await prisma.purchaseOrder.create({
      data: {
        periodId: ctx.periodId,
        supplierId: chilliQuote.supplierId,
        number: 'PO-UJI-CABAI',
        status: 'DRAFT',
        lines: [{ ...chilliLine }],
        subtotalRupiah: 671_000n,
        totalRupiah: 671_000n,
      },
    });
    await prisma.purchaseOrder.create({
      data: {
        periodId: ctx.periodId,
        supplierId: oilQuote.supplierId,
        number: 'PO-UJI-MINYAK',
        status: 'DRAFT',
        lines: [{ ...oilLine }],
        subtotalRupiah: 320_000n,
        totalRupiah: 320_000n,
      },
    });

    const data = payloadOf(await tools.runTool('check_compliance', { phase: 'SOURCE' }, ctx)) as {
      verdict: string;
      findings: readonly {
        rule: string;
        outcome: string;
        code: string;
        exceptionAllowed: boolean;
      }[];
    };

    const r1 = data.findings.find((finding) => finding.rule === 'R1');
    expect(r1?.outcome).toBe('BLOCK');
    expect(r1?.code).toBe('PRICE_ABOVE_HAP');
    // R1 has a way out: G2 can waive it with a written reason.
    expect(r1?.exceptionAllowed).toBe(true);

    const r4 = data.findings.find((finding) => finding.rule === 'R4');
    expect(r4?.outcome).toBe('REJECT');
    expect(r4?.code).toBe('FORBIDDEN_ITEM');
    // R4 has none, and no approval can give it one.
    expect(r4?.exceptionAllowed).toBe(false);

    expect(data.verdict).toBe('BLOCKED');
  });
});
