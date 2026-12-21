import { realAudit } from '../audit/test-doubles.js';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from '@jest/globals';

import type { PurchaseOrderLine } from '@dapurjaga/shared';

import type { PrismaClient } from '../../generated/prisma/client.js';
import type { PrismaService } from '../../prisma/prisma.service.js';
import {
  createTestPrisma,
  ensureInitialRuleConfig,
  resetDatabase,
  seedFixture,
  type IntegrationFixture,
} from '../../test/integration-db.js';
import { MockPriceService } from '../mock/mock-price.service.js';
import { MockRepository } from '../mock/mock.repository.js';
import { MockRuntime } from '../mock/mock-runtime.js';
import { MockStateStore } from '../mock/mock-state.store.js';
import { MockMarketplaceService } from '../mock/marketplace.service.js';
import { MockSupplierPortalService } from '../mock/supplier-portal.service.js';
import { RulesRepository } from '../rules/rules.repository.js';
import { RulesService } from '../rules/rules.service.js';

import { ComplianceRepository } from './compliance.repository.js';
import { ComplianceService } from './compliance.service.js';
import type { ToolContext } from './domain/context.js';
import { SourcingDataService } from './sourcing-data.service.js';

/**
 * `check_compliance` against a real Postgres (T-29, TESTING.md).
 *
 * What a fake cannot prove, and what this is here for: that the loader reads a
 * real `PurchaseOrder.lines` JSON column, a real `RuleConfig` row and a real
 * `ReferencePrice` effective date, and that the three agree. Everything about
 * the rules themselves is a unit test; this is about the wiring surviving
 * contact with the database.
 *
 * The lane requires `DATABASE_URL` and truncates, so it never points anywhere
 * but a throwaway container (TESTING.md §2).
 */

const NOW = new Date('2026-12-19T03:00:00.000Z');

/** One draft PO line, in the shape `PurchaseOrderLineSchema` validates. */
function line(overrides: Partial<PurchaseOrderLine> & { ingredientId: string }): PurchaseOrderLine {
  return {
    lineId: 'line-1',
    quantity: '10.000',
    unit: 'KG',
    unitPriceRupiah: '14500',
    lineTotalRupiah: '145000',
    channel: 'PORTAL_WAJIB',
    listingName: null,
    serviceDate: null,
    ...overrides,
  };
}

describe('check_compliance against Postgres', () => {
  let prisma: PrismaClient;
  let fixture: IntegrationFixture;
  let service: ComplianceService;
  let ctx: ToolContext;

  beforeAll(() => {
    prisma = createTestPrisma();
  });

  afterAll(async () => {
    await prisma.$disconnect();
  });

  beforeEach(async () => {
    await resetDatabase(prisma);
    await ensureInitialRuleConfig(prisma);
    fixture = await seedFixture(prisma);

    // Wired by hand rather than through Nest: what is under test is the
    // database, and a testing module would only add a container to debug.
    const asPrismaService = prisma as unknown as PrismaService;
    const audit = realAudit(asPrismaService, () => NOW);
    const rules = new RulesService(new RulesRepository(asPrismaService));
    const runtime = new MockRuntime(new MockStateStore(), { now: () => NOW });
    const repository = new MockRepository(asPrismaService);
    const prices = new MockPriceService(rules);
    const market = new SourcingDataService(
      new MockMarketplaceService(repository, prices),
      new MockSupplierPortalService(repository, prices, runtime),
    );
    service = new ComplianceService(
      new ComplianceRepository(asPrismaService, audit),
      rules,
      market,
    );
    ctx = {
      sppgId: fixture.sppgId,
      periodId: fixture.periodId,
      asOf: NOW,
      ruleConfigVersion: 1,
      runId: null,
    };
  });

  it('should answer NOTHING_TO_CHECK when the period has no draft purchase orders', async () => {
    // create_po_drafts does not exist yet, so this is the state the agent
    // actually finds today. It is a fact about the run, not an error.
    const summary = await service.check({ phase: 'SOURCE' }, ctx);

    expect(summary.verdict).toBe('NOTHING_TO_CHECK');
    expect(summary.resultCount).toBe(0);
  });

  it('should read a real draft, a real RuleConfig and a real HET when it blocks on price', async () => {
    // The fixture's HET for rice is Rp14.500, effective 1 Dec 2026.
    await prisma.purchaseOrder.create({
      data: {
        periodId: fixture.periodId,
        supplierId: fixture.supplierIdByCode['SUP-001'] ?? '',
        number: 'PO-UJI-001',
        status: 'DRAFT',
        lines: [
          line({
            lineId: 'line-1',
            ingredientId: fixture.ingredientIdByCode['BERAS-PREMIUM'] ?? '',
            unitPriceRupiah: '16000',
            lineTotalRupiah: '160000',
          }),
        ],
        subtotalRupiah: 160_000n,
        totalRupiah: 160_000n,
      },
    });

    const summary = await service.check({ phase: 'SOURCE' }, ctx);
    const r1 = summary.findings.find((finding) => finding.rule === 'R1');

    expect(r1?.code).toBe('PRICE_ABOVE_HET');
    expect(r1?.facts).toMatchObject({
      unitPriceRupiah: '16000',
      referencePriceRupiah: '14500',
      referencePriceKind: 'HET',
      excessRupiah: '1500',
    });
    // One supplier is far below the fifteen version 1 asks for, and R2 cannot
    // be waived, so the whole check is blocked.
    expect(summary.verdict).toBe('BLOCKED');
    expect(summary.findings.some((finding) => finding.code === 'TOO_FEW_SUPPLIERS')).toBe(true);
  });

  it('should reject a prohibited commodity read out of the lines JSON', async () => {
    await prisma.purchaseOrder.create({
      data: {
        periodId: fixture.periodId,
        supplierId: fixture.supplierIdByCode['SUP-001'] ?? '',
        number: 'PO-UJI-002',
        status: 'DRAFT',
        lines: [
          line({
            ingredientId: fixture.ingredientIdByCode['MINYAKITA-1L'] ?? '',
            listingName: 'minyak goreng minyakita 1 liter',
            channel: 'LOKAPASAR',
            unitPriceRupiah: '15700',
            lineTotalRupiah: '157000',
          }),
        ],
        subtotalRupiah: 157_000n,
        totalRupiah: 157_000n,
      },
    });

    const summary = await service.check({ phase: 'SOURCE' }, ctx);
    const r4 = summary.findings.find((finding) => finding.rule === 'R4');

    expect(r4?.outcome).toBe('REJECT');
    expect(r4?.excepted).toBe(false);
    expect(summary.verdict).toBe('BLOCKED');
  });

  it('should ignore a draft that is no longer DRAFT', async () => {
    await prisma.purchaseOrder.create({
      data: {
        periodId: fixture.periodId,
        supplierId: fixture.supplierIdByCode['SUP-001'] ?? '',
        number: 'PO-UJI-003',
        status: 'SENT',
        lines: [
          line({
            ingredientId: fixture.ingredientIdByCode['BERAS-PREMIUM'] ?? '',
            unitPriceRupiah: '99000',
            lineTotalRupiah: '990000',
          }),
        ],
        subtotalRupiah: 990_000n,
        totalRupiah: 990_000n,
      },
    });

    const summary = await service.check({ phase: 'SOURCE' }, ctx);

    // An order already sent is not the agent's to re-plan; R1 judged it before
    // it went out.
    expect(summary.verdict).toBe('NOTHING_TO_CHECK');
  });

  it('should refuse to read a rule-parameter version that does not exist', async () => {
    await expect(
      service.check({ phase: 'SOURCE' }, { ...ctx, ruleConfigVersion: 99 }),
    ).rejects.toThrow('99');
  });

  it('should hold payment when a real invoice exceeds what its receipt supports', async () => {
    const user = await prisma.user.create({
      data: {
        sppgId: fixture.sppgId,
        name: 'Rina (fiktif)',
        email: 'rina@contoh.invalid',
        role: 'KEPALA_SPPG',
      },
      select: { id: true },
    });
    const ingredientId = fixture.ingredientIdByCode['BERAS-PREMIUM'] ?? '';
    const order = await prisma.purchaseOrder.create({
      data: {
        periodId: fixture.periodId,
        supplierId: fixture.supplierIdByCode['SUP-001'] ?? '',
        number: 'PO-UJI-004',
        status: 'INVOICED',
        lines: [{ ...line({ ingredientId }) }],
        subtotalRupiah: 145_000n,
        totalRupiah: 145_000n,
      },
      select: { id: true },
    });
    await prisma.goodsReceipt.create({
      data: {
        purchaseOrderId: order.id,
        status: 'SHORT',
        // Eight kilos of the ten ordered arrived: Rp14.500 x 8 = Rp116.000.
        lines: [
          {
            ingredientId,
            orderedQuantity: '10.000',
            receivedQuantity: '8.000',
            unit: 'KG',
            note: null,
          },
        ],
        receivedAt: NOW,
        recordedById: user.id,
      },
    });
    await prisma.invoice.create({
      data: {
        purchaseOrderId: order.id,
        number: 'INV-UJI-004',
        amountRupiah: 145_000n,
        lines: [{ ...line({ ingredientId }) }],
        issuedAt: NOW,
      },
    });

    const summary = await service.check({ phase: 'SETTLE' }, ctx);
    const r7 = summary.findings.find((finding) => finding.rule === 'R7');

    expect(r7?.code).toBe('INVOICE_ABOVE_RECEIPT');
    expect(r7?.facts).toMatchObject({
      invoiceAmountRupiah: '145000',
      receivedValueRupiah: '116000',
      differenceRupiah: '29000',
    });
    expect(r7?.exceptionAllowed).toBe(true);
    expect(summary.verdict).toBe('NEEDS_EXCEPTION');
  });

  it('should mark the R7 finding excepted when a real APPROVED G2 names it', async () => {
    const user = await prisma.user.create({
      data: {
        sppgId: fixture.sppgId,
        name: 'Dimas (fiktif)',
        email: 'dimas@contoh.invalid',
        role: 'PENGAWAS_KEUANGAN',
      },
      select: { id: true },
    });
    const ingredientId = fixture.ingredientIdByCode['BERAS-PREMIUM'] ?? '';
    const order = await prisma.purchaseOrder.create({
      data: {
        periodId: fixture.periodId,
        supplierId: fixture.supplierIdByCode['SUP-001'] ?? '',
        number: 'PO-UJI-005',
        status: 'INVOICED',
        lines: [{ ...line({ ingredientId }) }],
        subtotalRupiah: 145_000n,
        totalRupiah: 145_000n,
      },
      select: { id: true, supplierId: true },
    });
    await prisma.goodsReceipt.create({
      data: {
        purchaseOrderId: order.id,
        status: 'SHORT',
        lines: [
          {
            ingredientId,
            orderedQuantity: '10.000',
            receivedQuantity: '8.000',
            unit: 'KG',
            note: null,
          },
        ],
        receivedAt: NOW,
        recordedById: user.id,
      },
    });
    const invoice = await prisma.invoice.create({
      data: {
        purchaseOrderId: order.id,
        number: 'INV-UJI-005',
        amountRupiah: 145_000n,
        lines: [{ ...line({ ingredientId }) }],
        issuedAt: NOW,
      },
      select: { id: true },
    });

    const run = await prisma.agentRun.create({
      data: {
        periodId: fixture.periodId,
        goal: 'uji pengecualian G2',
        promptVersion: 'uji',
        model: 'uji',
        ruleConfigVersion: 1,
        createdById: user.id,
      },
      select: { id: true },
    });
    await prisma.approval.create({
      data: {
        gate: 'G2',
        status: 'APPROVED',
        payloadHash: 'hash-uji',
        payload: {},
        summary: 'G2 · pengecualian R7 untuk satu nota',
        agentReason: 'Uji: selisih nota sudah dijelaskan pemasok.',
        requiredRoles: ['KEPALA_SPPG'],
        sppgId: fixture.sppgId,
        runId: run.id,
        createdById: user.id,
        expiresAt: new Date('2027-01-01T00:00:00.000Z'),
        failedRules: [
          {
            rule: 'R7',
            subject: {
              invoiceId: invoice.id,
              poDraftId: order.id,
              supplierId: order.supplierId,
            },
          },
        ],
      },
    });

    const summary = await service.check({ phase: 'SETTLE' }, ctx);
    const r7 = summary.findings.find((finding) => finding.rule === 'R7');

    // Still reported, so the audit trail can say what was waived (NFR-5).
    expect(r7?.outcome).toBe('HOLD');
    expect(r7?.excepted).toBe(true);
    expect(summary.verdict).toBe('PASS_WITH_WARNINGS');
  });
});
