import { Injectable } from '@nestjs/common';
import {
  GoodsReceiptLinesSchema,
  G2ApprovalPayloadSchema,
  PurchaseOrderLinesSchema,
  RuleCodeSchema,
  RuleSubjectSchema,
  type ApprovedException,
  type G2PriceComparisonRecord,
  type GoodsReceiptLine,
  type PurchaseOrderLine,
} from '@dapurjaga/shared';
import { z } from 'zod';

import type { RuleResult } from '@dapurjaga/shared';

import { hashPayload } from '../../common/hashing/payload-hash.js';
import { ApprovalSourceRepository } from '../approval/infrastructure/approval-source.repository.js';
import { buildG2Payload } from '../approval/domain/g2-payload.js';
import type { ToolContext } from './domain/context.js';
import { AuditService } from '../audit/application/audit.service.js';
import type { AuditDataValue } from '../audit/domain/event.js';
import type { PriceComparisonInput } from './domain/price-comparison.js';
import { ToolsRepository } from './tools.repository.js';
import { PrismaService } from '../../prisma/prisma.service.js';

/**
 * Every database read `check_compliance` makes (T-29, BACKEND.md §1).
 *
 * Read only, like the read tools' repository: a tool that evaluates rules must
 * not be able to change what it is judging. The one row it writes is its own
 * audit event (T-34) — a verdict a human may be asked to act on is a thing the
 * trail has to hold, and recording that a check happened changes nothing about
 * what was checked.
 *
 * Prisma types stop here. `BigInt` stays a `bigint`, `Decimal` is parsed into
 * thousandths by the caller, and the two JSON columns are validated against the
 * shared schemas rather than cast — a malformed line has to fail where it is
 * read, not inside a rule (BACKEND.md §2.4).
 */

/** What the trail records about one run of the rules. */
export interface ComplianceAuditInput {
  sppgId: string;
  periodId: string;
  runId: string | null;
  phase: string;
  draftHash?: string;
  verdict: string;
  resultCount: number;
  /** The distinct rule codes that did not pass, sorted. */
  failedRules: readonly string[];
  ruleConfigVersion: number;
  /**
   * The non-PASS findings themselves, as the engine produced them.
   *
   * Stored so a G2 payload can be **rebuilt** at execution time from the same
   * bytes the approver saw. `failedRules` alone names a rule but carries no
   * subject and no numbers, and a builder that had to re-run the engine would
   * hash today's answer against yesterday's signature — the check would fail
   * for a reason nobody could explain, or worse, pass for a different finding.
   */
  findings: readonly RuleResult[];
  /** The prices behind the R1 findings a G2 may waive, for its card. */
  priceComparisons: readonly G2PriceComparisonRecord[];
}

export interface CompliancePurchaseOrderRow {
  id: string;
  supplierId: string;
  supplierCode: string;
  supplierName: string;
  supplierIsLocal: boolean;
  totalRupiah: bigint;
  lines: PurchaseOrderLine[];
}

export interface ComplianceMenuDayRow {
  serviceDate: Date;
  portions: number;
  items: unknown;
  /** `[{ groupCode, portions }]`, or null on a row written before KAN-19. */
  portionGroups: unknown;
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
  public constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  /**
   * Records that the rules were run and what they said (decision 7).
   *
   * In a transaction of its own, because there is no data write to join: the
   * check reads. The failing rule codes go in because "which rule" is the first
   * thing anyone asks of a `BLOCKED`, and they are this system's own codes, not
   * anybody's free text.
   */
  public async recordChecked(input: ComplianceAuditInput): Promise<void> {
    await this.audit.recordAlone({
      sppgId: input.sppgId,
      occurredAt: this.audit.now(),
      actorType: 'AGENT',
      actorId: null,
      actorRole: null,
      action: 'COMPLIANCE_CHECKED',
      entityType: 'Period',
      entityId: input.periodId,
      runId: input.runId,
      stepId: null,
      beforeHash: null,
      afterHash: null,
      data: {
        phase: input.phase,
        ...(input.draftHash ? { draftHash: input.draftHash } : {}),
        verdict: input.verdict,
        resultCount: input.resultCount,
        failedRules: [...input.failedRules],
        ruleConfigVersion: input.ruleConfigVersion,
        findings: input.findings as unknown as AuditDataValue[],
        ...(input.priceComparisons.length === 0
          ? {}
          : { priceComparisons: input.priceComparisons as unknown as AuditDataValue[] }),
      },
    });
  }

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
        supplier: { select: { code: true, name: true, isLocal: true } },
      },
    });

    return rows.map((row) => ({
      id: row.id,
      supplierId: row.supplierId,
      supplierCode: row.supplier.code,
      supplierName: row.supplier.name,
      supplierIsLocal: row.supplier.isLocal,
      totalRupiah: row.totalRupiah,
      lines: PurchaseOrderLinesSchema.parse(row.lines),
    }));
  }

  /**
   * The period's quotes, and what its orders already take from each supplier.
   *
   * Every order but a cancelled one counts, so an offer is never said to have
   * more left than the supplier can still deliver.
   */
  public async findOfferStock(
    periodId: string,
  ): Promise<Pick<PriceComparisonInput, 'quotes' | 'orderedLines'>> {
    const [quotes, orders] = await Promise.all([
      new ToolsRepository(this.prisma).findQuotes(periodId, undefined),
      this.prisma.purchaseOrder.findMany({
        where: { periodId, status: { not: 'CANCELLED' } },
        select: { supplierId: true, lines: true },
      }),
    ]);
    return {
      quotes,
      orderedLines: orders.flatMap(({ supplierId, lines }) =>
        PurchaseOrderLinesSchema.parse(lines).map(({ ingredientId, quantity }) => ({
          supplierId,
          ingredientId,
          quantity,
        })),
      ),
    };
  }

  /** The period's menu days, for R5, R6 and R10. */
  public async findMenuDays(periodId: string): Promise<ComplianceMenuDayRow[]> {
    return this.prisma.menuPlan.findMany({
      where: { periodId },
      orderBy: { serviceDate: 'asc' },
      select: { serviceDate: true, portions: true, items: true, portionGroups: true },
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

  /** SOURCE uses only signed findings from this run and this exact set of drafts. */
  public async findSourceExceptions(ctx: ToolContext, currentHash: string) {
    const { runId, sppgId, periodId, ruleConfigVersion } = ctx;
    if (runId === null) return [];
    const rows = await this.prisma.approval.findMany({
      where: {
        runId,
        sppgId,
        gate: 'G2',
        status: 'APPROVED',
        agentRun: { periodId, ruleConfigVersion },
      },
      select: {
        id: true,
        payload: true,
        payloadHash: true,
        decisions: {
          where: { role: 'KEPALA_SPPG', decision: 'APPROVE' },
          select: { payloadHashSeen: true },
        },
      },
    });
    const source = new ApprovalSourceRepository(this.prisma);
    const exceptions: (ApprovedException & { finding: RuleResult })[] = [];
    for (const row of rows) {
      const parsed = G2ApprovalPayloadSchema.safeParse(row.payload);
      if (
        !parsed.success ||
        hashPayload(parsed.data) !== row.payloadHash ||
        !row.decisions.some((d) => d.payloadHashSeen === row.payloadHash)
      )
        continue;
      const { checkedSeq } = parsed.data;
      const check = await source.findLastComplianceCheck(runId, 'SOURCE', { checkedSeq });
      if (check.draftHash !== currentHash || check.verdict === null) continue;
      const { payload } = buildG2Payload({
        runId,
        periodId,
        ruleConfigVersion,
        checkedSeq,
        verdict: check.verdict,
        reason: parsed.data.exceptions[0]?.requestedReason ?? '',
        findings: check.findings.filter((f) => !f.excepted),
        priceComparisons: check.priceComparisons,
      });
      if (hashPayload(payload) !== row.payloadHash) continue;
      for (const { rule, subject, finding } of payload.exceptions)
        exceptions.push({ rule, subject, finding, approvalId: row.id });
    }
    return exceptions;
  }

  /**
   * SETTLE only. G2 exceptions this period already has (decision 4).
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
