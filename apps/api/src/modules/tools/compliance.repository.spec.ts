/**
 * The mapping half of `ComplianceRepository` (T-29).
 *
 * What is tested here is what the repository does with the rows, not the
 * queries it builds: the JSON columns are validated rather than cast, `pagu` is
 * the budget plus the carry-in, and an unreadable `failedRules` payload waives
 * nothing. Whether the `where` clauses select the right rows is the integration
 * test's job, against a real Postgres — a fake cannot prove a query.
 */

import { describe, expect, it } from '@jest/globals';

import type { PrismaService } from '../../prisma/prisma.service.js';

import { recordingAudit } from '../audit/test-doubles.js';
import { ComplianceRepository } from './compliance.repository.js';

const LINE = {
  lineId: 'line-1',
  ingredientId: 'ing-1',
  quantity: '10.000',
  unit: 'KG',
  unitPriceRupiah: '35000',
  lineTotalRupiah: '350000',
  channel: 'LANGSUNG',
  listingName: null,
  serviceDate: null,
};

/** A Prisma stand-in: every delegate the repository touches, returning rows. */
function fakePrisma(rows: Record<string, unknown>): PrismaService {
  return {
    purchaseOrder: { findMany: () => Promise.resolve(rows.purchaseOrders ?? []) },
    menuPlan: { findMany: () => Promise.resolve(rows.menuPlans ?? []) },
    invoice: {
      findMany: () => Promise.resolve(rows.invoices ?? []),
      aggregate: () => Promise.resolve(rows.invoiceSum ?? { _sum: { amountRupiah: null } }),
    },
    period: { findUnique: () => Promise.resolve(rows.period ?? null) },
    ingredient: { findMany: () => Promise.resolve(rows.ingredients ?? []) },
    sppg: { findUnique: () => Promise.resolve(rows.sppg ?? null) },
    supplier: { findMany: () => Promise.resolve(rows.suppliers ?? []) },
    approval: { findMany: () => Promise.resolve(rows.approvals ?? []) },
  } as unknown as PrismaService;
}

/**
 * The repository under test.
 *
 * The audit double is here rather than at every call site: these tests are
 * about what the queries read, and `recordChecked` has its own test beside the
 * service that calls it (T-34).
 */
function buildRepository(prisma: PrismaService): ComplianceRepository {
  return new ComplianceRepository(prisma, recordingAudit().service);
}

describe('ComplianceRepository', () => {
  describe('findDraftPurchaseOrders', () => {
    it('should flatten the supplier relation and validate the lines JSON', async () => {
      const repository = buildRepository(
        fakePrisma({
          purchaseOrders: [
            {
              id: 'po-1',
              supplierId: 'sup-1',
              totalRupiah: 350_000n,
              lines: [LINE],
              supplier: { code: 'SUP-1', name: 'Pemasok satu', isLocal: true },
            },
          ],
        }),
      );

      const drafts = await repository.findDraftPurchaseOrders('period-1', undefined);

      expect(drafts).toStrictEqual([
        {
          id: 'po-1',
          supplierId: 'sup-1',
          supplierCode: 'SUP-1',
          supplierName: 'Pemasok satu',
          supplierIsLocal: true,
          totalRupiah: 350_000n,
          lines: [LINE],
        },
      ]);
    });

    it('should refuse a line whose channel is not one of the three', async () => {
      const repository = buildRepository(
        fakePrisma({
          purchaseOrders: [
            {
              id: 'po-1',
              supplierId: 'sup-1',
              totalRupiah: 0n,
              lines: [{ ...LINE, channel: 'KIRIM-SENDIRI' }],
              supplier: { isLocal: false },
            },
          ],
        }),
      );

      await expect(repository.findDraftPurchaseOrders('period-1', undefined)).rejects.toThrow();
    });

    it('should refuse a line whose price is a JSON number rather than a string', async () => {
      const repository = buildRepository(
        fakePrisma({
          purchaseOrders: [
            {
              id: 'po-1',
              supplierId: 'sup-1',
              totalRupiah: 0n,
              lines: [{ ...LINE, unitPriceRupiah: 35_000 }],
              supplier: { isLocal: false },
            },
          ],
        }),
      );

      await expect(repository.findDraftPurchaseOrders('period-1', undefined)).rejects.toThrow();
    });
  });

  describe('findMenuDays', () => {
    it('should hand the items back unvalidated, for the loader to read leniently', async () => {
      const menuPlans = [
        { serviceDate: new Date('2026-12-16T00:00:00.000Z'), portions: 1000, items: [] },
      ];
      const repository = buildRepository(fakePrisma({ menuPlans }));

      await expect(repository.findMenuDays('period-1')).resolves.toStrictEqual(menuPlans);
    });
  });

  describe('findInvoices', () => {
    it('should gather the order lines and every receipt line of one invoice', async () => {
      const repository = buildRepository(
        fakePrisma({
          invoices: [
            {
              id: 'inv-1',
              purchaseOrderId: 'po-1',
              amountRupiah: 350_000n,
              purchaseOrder: {
                supplierId: 'sup-1',
                lines: [LINE],
                goodsReceipts: [
                  {
                    lines: [
                      {
                        ingredientId: 'ing-1',
                        orderedQuantity: '10.000',
                        receivedQuantity: '6.000',
                        unit: 'KG',
                        note: null,
                      },
                    ],
                  },
                  {
                    lines: [
                      {
                        ingredientId: 'ing-1',
                        orderedQuantity: '10.000',
                        receivedQuantity: '2.000',
                        unit: 'KG',
                        note: 'susulan',
                      },
                    ],
                  },
                ],
              },
            },
          ],
        }),
      );

      const [invoice] = await repository.findInvoices('period-1', undefined);

      expect(invoice?.supplierId).toBe('sup-1');
      expect(invoice?.orderedLines).toHaveLength(1);
      // Two receipts for one order: both count towards what arrived.
      expect(invoice?.receiptLines.map((line) => line.receivedQuantity)).toStrictEqual([
        '6.000',
        '2.000',
      ]);
    });
  });

  describe('findPeriodBudget', () => {
    it('should add the carry-in to the budget when computing pagu', async () => {
      const repository = buildRepository(
        fakePrisma({
          period: { ingredientBudgetRupiah: 300_000_000n, carryInRupiah: 12_500_000n },
          invoiceSum: { _sum: { amountRupiah: 271_500_000n } },
        }),
      );

      await expect(repository.findPeriodBudget('period-1')).resolves.toStrictEqual({
        paguRupiah: 312_500_000n,
        realisasiRupiah: 271_500_000n,
      });
    });

    it('should report nothing spent when the period has no invoices yet', async () => {
      const repository = buildRepository(
        fakePrisma({ period: { ingredientBudgetRupiah: 300_000_000n, carryInRupiah: 0n } }),
      );

      await expect(repository.findPeriodBudget('period-1')).resolves.toStrictEqual({
        paguRupiah: 300_000_000n,
        realisasiRupiah: 0n,
      });
    });

    it('should return null when the period does not exist', async () => {
      const repository = buildRepository(fakePrisma({}));

      await expect(repository.findPeriodBudget('tidak-ada')).resolves.toBeNull();
    });
  });

  describe('findIngredientCodes', () => {
    it('should key the codes by id', async () => {
      const repository = buildRepository(
        fakePrisma({
          ingredients: [
            { id: 'ing-1', code: 'BERAS-PREMIUM' },
            { id: 'ing-2', code: 'BAWANG-MERAH' },
          ],
        }),
      );

      const codes = await repository.findIngredientCodes(['ing-1', 'ing-2']);

      expect(codes.get('ing-1')).toBe('BERAS-PREMIUM');
      expect(codes.size).toBe(2);
    });
  });

  describe('findPriceZone', () => {
    it('should return the zone when the kitchen exists', async () => {
      const repository = buildRepository(fakePrisma({ sppg: { priceZone: 3 } }));

      await expect(repository.findPriceZone('sppg-1')).resolves.toBe(3);
    });

    it('should return null when the kitchen does not exist', async () => {
      const repository = buildRepository(fakePrisma({}));

      await expect(repository.findPriceZone('tidak-ada')).resolves.toBeNull();
    });
  });

  describe('findLocalSupplierIds', () => {
    it('should return the ids alone, never a bank field', async () => {
      const repository = buildRepository(
        fakePrisma({ suppliers: [{ id: 'sup-1' }, { id: 'sup-2' }] }),
      );

      await expect(repository.findLocalSupplierIds('sppg-1')).resolves.toStrictEqual([
        'sup-1',
        'sup-2',
      ]);
    });
  });

  describe('findApprovedExceptions', () => {
    it('should turn every failed rule on an approval into one exception', async () => {
      const repository = buildRepository(
        fakePrisma({
          approvals: [
            {
              id: 'approval-1',
              failedRules: [
                { rule: 'R1', subject: { poDraftId: 'po-1', lineId: 'line-1' }, outcome: 'BLOCK' },
                { rule: 'R5', subject: { serviceDate: '2026-12-16' } },
              ],
            },
          ],
        }),
      );

      await expect(repository.findApprovedExceptions('period-1')).resolves.toStrictEqual([
        {
          rule: 'R1',
          subject: { poDraftId: 'po-1', lineId: 'line-1' },
          approvalId: 'approval-1',
        },
        { rule: 'R5', subject: { serviceDate: '2026-12-16' }, approvalId: 'approval-1' },
      ]);
    });

    it('should waive nothing when failedRules does not parse', async () => {
      const repository = buildRepository(
        fakePrisma({
          approvals: [
            { id: 'approval-1', failedRules: { rule: 'R1' } },
            { id: 'approval-2', failedRules: null },
            { id: 'approval-3', failedRules: [{ rule: 'R99', subject: {} }] },
          ],
        }),
      );

      // Failing closed: an unreadable waiver leaves the finding standing.
      await expect(repository.findApprovedExceptions('period-1')).resolves.toStrictEqual([]);
    });
  });
});
