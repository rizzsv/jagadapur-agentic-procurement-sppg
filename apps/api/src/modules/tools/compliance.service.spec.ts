/**
 * The `check_compliance` loader (T-29).
 *
 * What is under test is the wiring, not the rules: that the parameters come
 * from the run's own version, that a missing reference price becomes a null
 * rather than a thrown error, that an empty period answers `NOTHING_TO_CHECK`,
 * and that bad arguments come back as a structured result. The rules
 * themselves are covered by the JSON cases.
 */

import { describe, expect, it, jest } from '@jest/globals';
import type { PurchaseOrderLine } from '@dapurjaga/shared';

import { INITIAL_RULE_PARAMS } from '../rules/domain/initial-rule-config.js';
import { RuleConfigError } from '../rules/domain/errors.js';
import { parseRuleParams } from '../rules/domain/rule-params.js';
import type { RuleConfigRecord } from '../rules/domain/rule-config.js';
import type { ReferencePriceRow } from '../rules/domain/reference-price.js';
import type { RulesService } from '../rules/rules.service.js';

import type { ComplianceRepository } from './compliance.repository.js';
import { ComplianceService } from './compliance.service.js';
import type { ToolContext } from './domain/context.js';
import { ToolError } from './domain/errors.js';
import type { SourcingDataService } from './sourcing-data.service.js';

const CTX: ToolContext = {
  sppgId: 'sppg-1',
  periodId: 'period-1',
  asOf: new Date('2026-12-19T03:00:00.000Z'),
  ruleConfigVersion: 1,
  runId: null,
};

function referencePrice(priceRupiah: bigint): ReferencePriceRow {
  return {
    kind: 'HAP',
    priceZone: 1,
    priceRupiah,
    effectiveFrom: new Date('2026-12-01T00:00:00.000Z'),
    source: 'Fixture uji',
    sourceNote: null,
  };
}

function ruleConfig(version: number, overrides: Record<string, unknown> = {}): RuleConfigRecord {
  return {
    version,
    effectiveFrom: new Date('2026-12-01T00:00:00.000Z'),
    note: null,
    params: parseRuleParams({ ...INITIAL_RULE_PARAMS, ...overrides }),
  };
}

function poLine(overrides: Partial<PurchaseOrderLine> = {}): PurchaseOrderLine {
  return {
    lineId: 'line-1',
    ingredientId: 'ing-1',
    quantity: '10.000',
    unit: 'KG',
    unitPriceRupiah: '35000',
    lineTotalRupiah: '350000',
    channel: 'LANGSUNG',
    listingName: null,
    serviceDate: null,
    ...overrides,
  };
}

interface FakeData {
  drafts?: {
    id: string;
    supplierId: string;
    supplierIsLocal: boolean;
    totalRupiah: bigint;
    lines: PurchaseOrderLine[];
  }[];
  menuDays?: { serviceDate: Date; portions: number; items: unknown; portionGroups?: unknown }[];
  invoices?: {
    id: string;
    purchaseOrderId: string;
    supplierId: string;
    amountRupiah: bigint;
    orderedLines: PurchaseOrderLine[];
    receiptLines: {
      ingredientId: string;
      orderedQuantity: string;
      receivedQuantity: string;
      unit: 'KG';
      note: string | null;
    }[];
  }[];
  budget?: { paguRupiah: bigint; realisasiRupiah: bigint } | null;
  priceZone?: number | null;
}

function fakeRepository(data: FakeData): ComplianceRepository {
  return {
    findDraftPurchaseOrders: () => Promise.resolve(data.drafts ?? []),
    findMenuDays: () => Promise.resolve(data.menuDays ?? []),
    findInvoices: () => Promise.resolve(data.invoices ?? []),
    findPeriodBudget: () =>
      Promise.resolve(
        data.budget === undefined ? { paguRupiah: 1_000n, realisasiRupiah: 0n } : data.budget,
      ),
    findIngredientCodes: (ids: readonly string[]) =>
      Promise.resolve(new Map(ids.map((id) => [id, id.replace('ing-', 'KODE-')]))),
    findPriceZone: () => Promise.resolve(data.priceZone === undefined ? 1 : data.priceZone),
    findLocalSupplierIds: () => Promise.resolve(['sup-lokal-1']),
    findOfferStock: () => Promise.resolve({ quotes: [], orderedLines: [] }),
    findSourceExceptions: () => Promise.resolve([]),
    findApprovedExceptions: () => Promise.resolve([]),
    // The trail is recorded by the repository (T-34); whether the event is
    // right has its own test, and these are about what the rules read.
    recordChecked: () => Promise.resolve(),
  } as unknown as ComplianceRepository;
}

function fakeMarket(): SourcingDataService {
  return {
    sellersByIngredient: (supplierIds: readonly string[], codes: readonly string[]) =>
      Promise.resolve(new Map(codes.map((code) => [code, new Set(supplierIds)]))),
  } as unknown as SourcingDataService;
}

describe('ComplianceService', () => {
  it('should answer NOTHING_TO_CHECK when the period has no draft purchase orders', async () => {
    const rules = {
      getByVersion: () => Promise.resolve(ruleConfig(1)),
      getReferencePrices: () => Promise.resolve(() => null),
    } as unknown as RulesService;
    const service = new ComplianceService(fakeRepository({}), rules, fakeMarket());

    const summary = await service.check({ phase: 'SOURCE' }, CTX);

    expect(summary.verdict).toBe('NOTHING_TO_CHECK');
    expect(summary.resultCount).toBe(0);
  });

  it('should read the rule parameters of the version in the context, not the latest', async () => {
    const getByVersion = jest.fn((version: number) => Promise.resolve(ruleConfig(version)));
    const getActive = jest.fn(() => Promise.resolve(ruleConfig(9)));
    const rules = {
      getByVersion,
      getActive,
      getReferencePrices: () => Promise.resolve(() => null),
    } as unknown as RulesService;
    const service = new ComplianceService(fakeRepository({}), rules, fakeMarket());

    await service.check({ phase: 'SOURCE' }, { ...CTX, ruleConfigVersion: 3 });

    expect(getByVersion).toHaveBeenCalledWith(3);
    expect(getActive).not.toHaveBeenCalled();
  });

  it('should judge against the version in the context when two versions disagree', async () => {
    // Version 1 caps a day at 3.000 portions; this run locked onto a version
    // that caps it at 2.000, and the menu serves 2.400.
    const rules = {
      getByVersion: () => Promise.resolve(ruleConfig(2, { maxPortionsPerDay: 2000 })),
      getReferencePrices: () => Promise.resolve(() => null),
    } as unknown as RulesService;
    const service = new ComplianceService(
      fakeRepository({
        drafts: [
          {
            id: 'po-1',
            supplierId: 'sup-1',
            supplierIsLocal: true,
            totalRupiah: 350_000n,
            lines: [poLine()],
          },
        ],
        menuDays: [
          { serviceDate: new Date('2026-12-16T00:00:00.000Z'), portions: 2400, items: [] },
        ],
      }),
      rules,
      fakeMarket(),
    );

    const summary = await service.check({ phase: 'SOURCE' }, { ...CTX, ruleConfigVersion: 2 });

    expect(summary.verdict).toBe('BLOCKED');
    expect(summary.findings.some((finding) => finding.code === 'PORTIONS_ABOVE_CAP')).toBe(true);
  });

  it('should report a missing reference price as a warning rather than failing the read', async () => {
    const rules = {
      getByVersion: () => Promise.resolve(ruleConfig(1)),
      getReferencePrices: () => Promise.resolve(() => null),
    } as unknown as RulesService;
    const service = new ComplianceService(
      fakeRepository({
        drafts: [
          {
            id: 'po-1',
            supplierId: 'sup-1',
            supplierIsLocal: true,
            totalRupiah: 350_000n,
            lines: [poLine()],
          },
        ],
      }),
      rules,
      fakeMarket(),
    );

    const summary = await service.check({ phase: 'SOURCE' }, CTX);

    expect(summary.findings.some((finding) => finding.code === 'NO_REFERENCE_PRICE')).toBe(true);
  });

  it('should use the resolved ceiling when a reference price exists', async () => {
    const rules = {
      getByVersion: () => Promise.resolve(ruleConfig(1)),
      getReferencePrices: () => Promise.resolve(() => referencePrice(32_000n)),
    } as unknown as RulesService;
    const service = new ComplianceService(
      fakeRepository({
        drafts: [
          {
            id: 'po-1',
            supplierId: 'sup-1',
            supplierIsLocal: true,
            totalRupiah: 350_000n,
            lines: [poLine({ unitPriceRupiah: '35000' })],
          },
        ],
      }),
      rules,
      fakeMarket(),
    );

    const summary = await service.check({ phase: 'SOURCE' }, CTX);
    const r1 = summary.findings.find((finding) => finding.rule === 'R1');

    expect(r1?.code).toBe('PRICE_ABOVE_HAP');
    expect(r1?.facts.excessRupiah).toBe('3000');
  });

  it('should let an unexpected reference-price error escape rather than swallow it', async () => {
    const rules = {
      getByVersion: () => Promise.resolve(ruleConfig(1)),
      getReferencePrices: () =>
        Promise.reject(new RuleConfigError('RULE_PARAMS_INVALID', 'baris parameter rusak')),
    } as unknown as RulesService;
    const service = new ComplianceService(
      fakeRepository({
        drafts: [
          {
            id: 'po-1',
            supplierId: 'sup-1',
            supplierIsLocal: true,
            totalRupiah: 350_000n,
            lines: [poLine()],
          },
        ],
      }),
      rules,
      fakeMarket(),
    );

    await expect(service.check({ phase: 'SOURCE' }, CTX)).rejects.toThrow(RuleConfigError);
  });

  it('should refuse a SOURCE check when the kitchen does not exist', async () => {
    const rules = { getByVersion: () => Promise.resolve(ruleConfig(1)) } as unknown as RulesService;
    const service = new ComplianceService(fakeRepository({ priceZone: null }), rules, fakeMarket());

    await expect(service.check({ phase: 'SOURCE' }, CTX)).rejects.toThrow(ToolError);
  });

  it('should refuse a SETTLE check when the period does not exist', async () => {
    const rules = { getByVersion: () => Promise.resolve(ruleConfig(1)) } as unknown as RulesService;
    const service = new ComplianceService(fakeRepository({ budget: null }), rules, fakeMarket());

    await expect(service.check({ phase: 'SETTLE' }, CTX)).rejects.toThrow(ToolError);
  });

  it('should value what arrived at the ordered price when SETTLE compares an invoice', async () => {
    const rules = { getByVersion: () => Promise.resolve(ruleConfig(1)) } as unknown as RulesService;
    const service = new ComplianceService(
      fakeRepository({
        budget: { paguRupiah: 1_000_000n, realisasiRupiah: 350_000n },
        invoices: [
          {
            id: 'inv-1',
            purchaseOrderId: 'po-1',
            supplierId: 'sup-1',
            // Billed for ten kilos, two of which never arrived.
            amountRupiah: 350_000n,
            orderedLines: [poLine()],
            receiptLines: [
              {
                ingredientId: 'ing-1',
                orderedQuantity: '10.000',
                receivedQuantity: '8.000',
                unit: 'KG',
                note: null,
              },
            ],
          },
        ],
      }),
      rules,
      fakeMarket(),
    );

    const summary = await service.check({ phase: 'SETTLE' }, CTX);
    const r7 = summary.findings.find((finding) => finding.rule === 'R7');

    expect(r7?.code).toBe('INVOICE_ABOVE_RECEIPT');
    expect(r7?.facts.receivedValueRupiah).toBe('280000');
    expect(r7?.facts.differenceRupiah).toBe('70000');
  });

  it('should ignore a received commodity that no order line prices', async () => {
    const rules = { getByVersion: () => Promise.resolve(ruleConfig(1)) } as unknown as RulesService;
    const service = new ComplianceService(
      fakeRepository({
        budget: { paguRupiah: 1_000_000n, realisasiRupiah: 0n },
        invoices: [
          {
            id: 'inv-1',
            purchaseOrderId: 'po-1',
            supplierId: 'sup-1',
            amountRupiah: 10_000n,
            orderedLines: [poLine()],
            receiptLines: [
              {
                ingredientId: 'ing-tidak-dipesan',
                orderedQuantity: '1.000',
                receivedQuantity: '1.000',
                unit: 'KG',
                note: null,
              },
            ],
          },
        ],
      }),
      rules,
      fakeMarket(),
    );

    const summary = await service.check({ phase: 'SETTLE' }, CTX);
    const r7 = summary.findings.find((finding) => finding.rule === 'R7');

    expect(r7?.facts.receivedValueRupiah).toBe('0');
    expect(r7?.code).toBe('INVOICE_ABOVE_RECEIPT');
  });

  it("should budget a day from the menu's recorded portion split", async () => {
    const rules = {
      getByVersion: () => Promise.resolve(ruleConfig(1)),
      getReferencePrices: () => Promise.resolve(() => null),
    } as unknown as RulesService;
    const service = new ComplianceService(
      fakeRepository({
        drafts: [
          {
            id: 'po-1',
            supplierId: 'sup-1',
            supplierIsLocal: true,
            totalRupiah: 9_000_000n,
            lines: [
              poLine({
                lineId: 'line-1',
                ingredientId: 'ing-1',
                lineTotalRupiah: '9000000',
                serviceDate: '2026-12-16',
              }),
            ],
          },
        ],
        menuDays: [
          {
            serviceDate: new Date('2026-12-16T00:00:00.000Z'),
            portions: 1000,
            items: [
              { ingredientId: 'ing-1', gramsPerPortion: '75.000', portionGroupRupiah: '8000' },
            ],
            portionGroups: [
              { groupCode: 'kelompokA', portions: 600 },
              { groupCode: 'kelompokB', portions: 400 },
            ],
          },
        ],
      }),
      rules,
      fakeMarket(),
    );

    const summary = await service.check({ phase: 'SOURCE' }, CTX);
    const r5 = summary.findings.find((finding) => finding.rule === 'R5');

    // 600 x Rp8.000 + 400 x Rp10.000 = Rp8.800.000 allowed; Rp9.000.000 spent.
    // The split is the menu's, not an even division of 1.000 — which would
    // have allowed Rp9.000.000 and passed this day (KAN-19).
    expect(r5?.code).toBe('INGREDIENT_COST_ABOVE_BUDGET');
    expect(r5?.facts.portionGroups).toBe('kelompokA=600+kelompokB=400');
    expect(r5?.facts.budgetRupiah).toBe('8800000');
    expect(r5?.facts.excessRupiah).toBe('200000');
  });

  it('should refuse to judge a day whose menu records no portion split', async () => {
    const rules = {
      getByVersion: () => Promise.resolve(ruleConfig(1)),
      getReferencePrices: () => Promise.resolve(() => null),
    } as unknown as RulesService;
    const service = new ComplianceService(
      fakeRepository({
        drafts: [
          {
            id: 'po-1',
            supplierId: 'sup-1',
            supplierIsLocal: true,
            totalRupiah: 9_000_000n,
            lines: [
              poLine({
                lineId: 'line-1',
                ingredientId: 'ing-1',
                lineTotalRupiah: '9000000',
                serviceDate: '2026-12-16',
              }),
            ],
          },
        ],
        menuDays: [
          {
            serviceDate: new Date('2026-12-16T00:00:00.000Z'),
            portions: 1000,
            items: [
              { ingredientId: 'ing-1', gramsPerPortion: '75.000', portionGroupRupiah: '8000' },
            ],
            portionGroups: null,
          },
        ],
      }),
      rules,
      fakeMarket(),
    );

    const summary = await service.check({ phase: 'SOURCE' }, CTX);
    const r5 = summary.findings.find((finding) => finding.rule === 'R5');

    // Not a pass, and not an even split: without the split there is no budget,
    // and a rule that invents one reports a verdict it did not measure.
    expect(r5?.code).toBe('PORTION_SPLIT_UNAVAILABLE');
    expect(r5?.outcome).toBe('BLOCK');
    expect(r5?.facts.reason).toContain('Pembagian porsi tidak tersedia');
  });

  it('should refuse to judge a day whose split does not add up to its portions', async () => {
    const rules = {
      getByVersion: () => Promise.resolve(ruleConfig(1)),
      getReferencePrices: () => Promise.resolve(() => null),
    } as unknown as RulesService;
    const service = new ComplianceService(
      fakeRepository({
        drafts: [
          {
            id: 'po-1',
            supplierId: 'sup-1',
            supplierIsLocal: true,
            totalRupiah: 1_000_000n,
            lines: [
              poLine({
                lineId: 'line-1',
                ingredientId: 'ing-1',
                lineTotalRupiah: '1000000',
                serviceDate: '2026-12-16',
              }),
            ],
          },
        ],
        menuDays: [
          {
            serviceDate: new Date('2026-12-16T00:00:00.000Z'),
            portions: 1000,
            items: [
              { ingredientId: 'ing-1', gramsPerPortion: '75.000', portionGroupRupiah: '8000' },
            ],
            // 600 + 300 is not 1.000: a split that does not add up is a budget
            // nobody agreed to, so it is refused rather than summed anyway.
            portionGroups: [
              { groupCode: 'kelompokA', portions: 600 },
              { groupCode: 'kelompokB', portions: 300 },
            ],
          },
        ],
      }),
      rules,
      fakeMarket(),
    );

    const summary = await service.check({ phase: 'SOURCE' }, CTX);

    expect(summary.findings.find((finding) => finding.rule === 'R5')?.code).toBe(
      'PORTION_SPLIT_UNAVAILABLE',
    );
  });

  it('should produce no R5 finding when the drafts carry no service date', async () => {
    const rules = {
      getByVersion: () => Promise.resolve(ruleConfig(1)),
      getReferencePrices: () => Promise.resolve(() => null),
    } as unknown as RulesService;
    const service = new ComplianceService(
      fakeRepository({
        drafts: [
          {
            id: 'po-1',
            supplierId: 'sup-1',
            supplierIsLocal: true,
            totalRupiah: 9_000_000n,
            lines: [poLine({ lineTotalRupiah: '9000000', serviceDate: null })],
          },
        ],
        menuDays: [
          {
            serviceDate: new Date('2026-12-16T00:00:00.000Z'),
            portions: 1000,
            items: [
              { ingredientId: 'ing-1', gramsPerPortion: '75.000', portionGroupRupiah: '8000' },
            ],
          },
        ],
      }),
      rules,
      fakeMarket(),
    );

    const summary = await service.check({ phase: 'SOURCE' }, CTX);

    // Reporting "within budget" for a cost nobody attributed would be worse.
    expect(summary.findings.some((finding) => finding.rule === 'R5')).toBe(false);
  });

  it('should ignore a menu day whose items are malformed rather than stop the check', async () => {
    const rules = {
      getByVersion: () => Promise.resolve(ruleConfig(1)),
      getReferencePrices: () => Promise.resolve(() => null),
    } as unknown as RulesService;
    const service = new ComplianceService(
      fakeRepository({
        menuDays: [
          { serviceDate: new Date('2026-12-16T00:00:00.000Z'), portions: 3500, items: 'rusak' },
        ],
      }),
      rules,
      fakeMarket(),
    );

    const summary = await service.check({ phase: 'SOURCE' }, CTX);

    // R10 reads only the portion count, so it still fires.
    expect(summary.findings.map((finding) => finding.code)).toStrictEqual(['PORTIONS_ABOVE_CAP']);
  });
});
