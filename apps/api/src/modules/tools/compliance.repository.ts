import { Injectable } from '@nestjs/common';
import {
  GoodsReceiptLinesSchema,
  PurchaseOrderLinesSchema,
  RuleCodeSchema,
  RuleSubjectSchema,
  type ApprovedException,
  type GoodsReceiptLine,
  type PurchaseOrderLine,
} from '@dapurjaga/shared';
import { z } from 'zod';

import { PrismaService } from '../../prisma/prisma.service.js';

/**
 * Every database read `check_compliance` makes (T-29, BACKEND.md §1).
 *
 * Read only, like the read tools' repository: a tool that evaluates rules must
 * not be able to change what it is judging.
 *
 * Prisma types stop here. `BigInt` stays a `bigint`, `Decimal` is parsed into
 * thousandths by the caller, and the two JSON columns are validated against the
 * shared schemas rather than cast — a malformed line has to fail where it is
 * read, not inside a rule (BACKEND.md §2.4).
 */

export interface CompliancePurchaseOrderRow {
  id: string;
  supplierId: string;
  supplierIsLocal: boolean;
  totalRupiah: bigint;
  lines: PurchaseOrderLine[];
}

export interface ComplianceMenuDayRow {
  serviceDate: Date;
  portions: number;
  items: unknown;
}

export interface ComplianceInvoiceRow {
  id: string;
  purchaseOrderId: string;
  supplierId: string;
  amountRupiah: bigint;
  /** The ordered unit price per commodity, for valuing what arrived (R7). */
  orderedLines: PurchaseOrderLine[];
  receiptLines: GoodsReceiptLine[];
}

export interface CompliancePeriodBudgetRow {
  paguRupiah: bigint;
  realisasiRupiah: bigint;
}

/**
 * `Approval.failedRules` as a G2 card writes it: the findings the approver was
 * shown. Only the rule and the subject are read back — the outcome and the
 * facts were true when the card was rendered and are not re-used as fact now.
 */
const FailedRuleSchema = z.looseObject({
  rule: RuleCodeSchema,
  subject: RuleSubjectSchema,
});

@Injectable()
export class ComplianceRepository {
  public constructor(private readonly prisma: PrismaService) {}

  /**
   * Draft purchase orders of a period, oldest first and then by id, so two
   * reads return the same order even when two drafts share a timestamp.
   */
  public async findDraftPurchaseOrders(
    periodId: string,
    poDraftIds: readonly string[] | undefined,
  ): Promise<CompliancePurchaseOrderRow[]> {
    const rows = await this.prisma.purchaseOrder.findMany({
      where: {
        periodId,
        status: 'DRAFT',
        ...(poDraftIds === undefined ? {} : { id: { in: [...poDraftIds] } }),
      },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      select: {
        id: true,
        supplierId: true,
        totalRupiah: true,
        lines: true,
        supplier: { select: { isLocal: true } },
      },
    });

    return rows.map((row) => ({
      id: row.id,
      supplierId: row.supplierId,
      supplierIsLocal: row.supplier.isLocal,
      totalRupiah: row.totalRupiah,
      lines: PurchaseOrderLinesSchema.parse(row.lines),
    }));
  }

  /** The period's menu days, for R5, R6 and R10. */
  public async findMenuDays(periodId: string): Promise<ComplianceMenuDayRow[]> {
    return this.prisma.menuPlan.findMany({
      where: { periodId },
      orderBy: { serviceDate: 'asc' },
      select: { serviceDate: true, portions: true, items: true },
    });
  }

  /**
   * Invoices of a period with their order's lines and their receipts' lines.
   *
   * One query rather than three: R7 compares an invoice against what arrived
   * priced at what was ordered, so all three have to agree about which order
   * they belong to, and fetching them separately invites them not to.
   */
  public async findInvoices(
    periodId: string,
    invoiceIds: readonly string[] | undefined,
  ): Promise<ComplianceInvoiceRow[]> {
    const rows = await this.prisma.invoice.findMany({
      where: {
        purchaseOrder: { periodId },
        ...(invoiceIds === undefined ? {} : { id: { in: [...invoiceIds] } }),
      },
      orderBy: [{ receivedAt: 'asc' }, { id: 'asc' }],
      select: {
        id: true,
        purchaseOrderId: true,
        amountRupiah: true,
        purchaseOrder: {
          select: {
            supplierId: true,
            lines: true,
            goodsReceipts: { orderBy: { receivedAt: 'asc' }, select: { lines: true } },
          },
        },
      },
    });

    return rows.map((row) => ({
      id: row.id,
      purchaseOrderId: row.purchaseOrderId,
      supplierId: row.purchaseOrder.supplierId,
      amountRupiah: row.amountRupiah,
      orderedLines: PurchaseOrderLinesSchema.parse(row.purchaseOrder.lines),
      receiptLines: row.purchaseOrder.goodsReceipts.flatMap((receipt) =>
        GoodsReceiptLinesSchema.parse(receipt.lines),
      ),
    }));
  }

  /**
   * The period's allocation against its spend (R8).
   *
   * `pagu` is the ingredient budget plus whatever the previous period carried
   * in; `realisasi` is what the invoices of this period come to. Null when the
   * period does not exist, which the caller reports rather than defaulting.
   */
  public async findPeriodBudget(periodId: string): Promise<CompliancePeriodBudgetRow | null> {
    const period = await this.prisma.period.findUnique({
      where: { id: periodId },
      select: { ingredientBudgetRupiah: true, carryInRupiah: true },
    });
    if (period === null) {
      return null;
    }

    const spent = await this.prisma.invoice.aggregate({
      where: { purchaseOrder: { periodId } },
      _sum: { amountRupiah: true },
    });

    return {
      paguRupiah: period.ingredientBudgetRupiah + period.carryInRupiah,
      realisasiRupiah: spent._sum.amountRupiah ?? 0n,
    };
  }

  /** Commodity codes by id, for turning PO lines into something a rule reads. */
  public async findIngredientCodes(ids: readonly string[]): Promise<Map<string, string>> {
    const rows = await this.prisma.ingredient.findMany({
      where: { id: { in: [...ids] } },
      select: { id: true, code: true },
    });
    return new Map(rows.map((row) => [row.id, row.code]));
  }

  /** The kitchen's price zone, which is where HET/HAP is looked up (R1). */
  public async findPriceZone(sppgId: string): Promise<number | null> {
    const sppg = await this.prisma.sppg.findUnique({
      where: { id: sppgId },
      select: { priceZone: true },
    });
    return sppg?.priceZone ?? null;
  }

  /** Active local suppliers of one kitchen, for R3's suggestions. */
  public async findLocalSupplierIds(sppgId: string): Promise<string[]> {
    const rows = await this.prisma.supplier.findMany({
      where: { sppgId, isLocal: true, isActive: true },
      orderBy: { id: 'asc' },
      select: { id: true },
    });
    return rows.map((row) => row.id);
  }

  /**
   * G2 exceptions this period already has (decision 4).
   *
   * Only `APPROVED` approvals, and only gate G2 — a `PENDING` card waives
   * nothing and a consumed one has already been spent. The findings the
   * approver was shown are read back out of `failedRules`.
   *
   * A `failedRules` payload that does not parse contributes no exceptions. That
   * is the safe direction: an unreadable waiver leaves the finding standing,
   * where ignoring the parse failure would waive findings nobody can name.
   */
  public async findApprovedExceptions(periodId: string): Promise<ApprovedException[]> {
    const rows = await this.prisma.approval.findMany({
      where: { gate: 'G2', status: 'APPROVED', agentRun: { periodId } },
      orderBy: [{ decidedAt: 'asc' }, { id: 'asc' }],
      select: { id: true, failedRules: true },
    });

    return rows.flatMap((row) => {
      const parsed = z.array(FailedRuleSchema).safeParse(row.failedRules);
      if (!parsed.success) {
        return [];
      }
      return parsed.data.map((failed) => ({
        rule: failed.rule,
        subject: failed.subject,
        approvalId: row.id,
      }));
    });
  }
}
