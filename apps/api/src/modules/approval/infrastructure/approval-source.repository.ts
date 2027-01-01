import { Injectable } from '@nestjs/common';
import {
  G2PriceComparisonRecordSchema,
  GoodsReceiptLinesSchema,
  PurchaseOrderLinesSchema,
  RuleCodeSchema,
  RuleResultSchema,
  ComplianceVerdictSchema,
  type ComplianceVerdict,
  type G2PriceComparisonRecord,
  type G3ApprovalViewPayload,
  type RuleCode,
  type RuleResult,
} from '@dapurjaga/shared';
import { z } from 'zod';

import { assertOrdersWritable, assertPeriodWritable } from '../../../common/period/period-lock.js';
import { Prisma } from '../../../generated/prisma/client.js';
import { PrismaService } from '../../../prisma/prisma.service.js';
import type { ApprovalTx } from './approval.repository.js';
import type { G1DraftOrder } from '../domain/g1-payload.js';
import type { G3Receipt } from '../domain/g3-payload.js';
import type { G4Invoice } from '../domain/g4-payload.js';
import { shareToBasisPoints } from '../../rules/domain/rule-checks.js';
import { parseRuleParams } from '../../rules/domain/rule-params.js';

/**
 * What a payload is built *from* (T-38 decision 3).
 *
 * Reads only. It is separate from `ApprovalRepository` for the same reason
 * `ToolsRepository` is separate from `AllocationRepository`: this class's
 * promise is that nothing in it writes, and a write method parked here would
 * falsify that quietly. It is also what the executor calls to rebuild the
 * payload at execution time, so "the snapshot the approver signed" and "the
 * orders as they stand now" come from one query and not two that could read
 * different columns.
 */

/** The findings of the last rule check over a run (decision 4). */
export interface ComplianceSnapshot {
  verdict: ComplianceVerdict | null;
  failedRuleCodes: RuleCode[];
  checkedAt: Date | null;
  /** The findings behind `failedRuleCodes`, for a gate whose payload lists them. */
  findings: RuleResult[];
  /** The prices behind the R1 findings. Empty on checks that predate them. */
  priceComparisons: G2PriceComparisonRecord[];
  /** The audit sequence number of the check, for a payload built against it. */
  seq: number | null;
  draftHash?: string | undefined;
}

/**
 * `AuditEvent.data` as `COMPLIANCE_CHECKED` writes it (BACKEND.md §4).
 *
 * `looseObject`, because the event may legitimately grow fields and this reader
 * wants two of them. A payload that does not parse yields no snapshot at all,
 * which is the safe direction: G1 then refuses with `COMPLIANCE_REQUIRED`
 * rather than approving a shopping list whose verdict nobody could read.
 */
const ComplianceEventDataSchema = z.looseObject({
  phase: z.string(),
  draftHash: z.string().optional(),
  verdict: ComplianceVerdictSchema,
  failedRules: z.array(RuleCodeSchema).default([]),
  /**
   * The findings as the engine produced them (T-42).
   *
   * Absent on events written before this field existed, and that absence is
   * honest: a G2 payload needs the findings themselves, so a run with no stored
   * findings is a run that cannot ask for a waiver — `APPROVAL_TARGET_EMPTY`
   * rather than a card built from a guess.
   */
  findings: z.array(RuleResultSchema).default([]),
  priceComparisons: z.array(G2PriceComparisonRecordSchema).default([]),
});

@Injectable()
export class ApprovalSourceRepository {
  public constructor(private readonly prisma: PrismaService) {}

  /**
   * The client a read should go through: the caller's transaction, or none.
   *
   * The gate rebuilds the payload *inside* the transaction it is about to run
   * the handler in, so the rows it hashes are the rows the handler will act on.
   * Reading through the ambient client there would read a different snapshot,
   * and the hash check would be a statement about a moment that has passed.
   */
  private client(tx?: ApprovalTx): ApprovalTx | PrismaService {
    return tx ?? this.prisma;
  }

  /**
   * Locks the drafts the gate is about to hash, for the rest of the transaction.
   *
   * Without this the hash check is still a statement about a moment that has
   * passed: under `READ COMMITTED` another transaction can commit a new price
   * between the comparison and the handler's own read, and the purchase orders
   * would go out at a figure nobody signed. `FOR UPDATE` makes the rows the
   * gate verified the rows nothing else can change until the action is done or
   * rolled back.
   *
   * Ordered by `id`, so two gates locking overlapping sets take them in the
   * same sequence and cannot deadlock against each other. Raw SQL because
   * Prisma has no row-lock option on `findMany`; parameterised, never
   * interpolated.
   */
  private async lockDrafts(
    tx: ApprovalTx,
    periodId: string,
    targetIds: readonly string[] | undefined,
  ): Promise<void> {
    if (targetIds === undefined || targetIds.length === 0) {
      await tx.$queryRaw`SELECT id FROM "PurchaseOrder" WHERE "periodId" = ${periodId} AND status = 'DRAFT'::"PurchaseOrderStatus" ORDER BY id FOR UPDATE`;
      return;
    }
    await tx.$queryRaw`SELECT id FROM "PurchaseOrder" WHERE "periodId" = ${periodId} AND status = 'DRAFT'::"PurchaseOrderStatus" AND id IN (${Prisma.join([...targetIds])}) ORDER BY id FOR UPDATE`;
  }

  /**
   * The period's draft purchase orders, or just the ones named.
   *
   * Ordered by number so two reads return the same sequence; the payload
   * builder sorts again, because an order from the database is not a promise.
   *
   * Only `DRAFT`. An order that has already been through G1 is not part of the
   * next G1: including it would let a second approval re-authorise an order
   * that was already sent.
   */
  public async findG1Drafts(request: {
    tx: ApprovalTx | undefined;
    periodId: string;
    targetIds: readonly string[] | undefined;
  }): Promise<(G1DraftOrder & { supplierId: string; supplierIsLocal: boolean })[]> {
    await assertPeriodWritable(this.client(request.tx), request.periodId);
    if (request.tx !== undefined) {
      await this.lockDrafts(request.tx, request.periodId, request.targetIds);
    }
    const rows = await this.client(request.tx).purchaseOrder.findMany({
      where: {
        periodId: request.periodId,
        status: 'DRAFT',
        ...(request.targetIds === undefined || request.targetIds.length === 0
          ? {}
          : { id: { in: [...request.targetIds] } }),
      },
      orderBy: [{ number: 'asc' }],
      select: {
        id: true,
        number: true,
        totalRupiah: true,
        lines: true,
        supplierId: true,
        supplier: { select: { isLocal: true, code: true, name: true } },
      },
    });

    return rows.map((row) => ({
      id: row.id,
      number: row.number,
      supplierId: row.supplierId,
      supplierIsLocal: row.supplier.isLocal,
      supplierCode: row.supplier.code,
      supplierName: row.supplier.name,
      totalRupiah: row.totalRupiah,
      // Validated on every read, like `MenuPlan.items`: a draft whose lines do
      // not parse stops the approval rather than being hashed as whatever
      // shape happens to be in the column (DATA.md §2).
      lines: PurchaseOrderLinesSchema.parse(row.lines),
    }));
  }

  /**
   * The kitchen's named invoices, with what G4 has to judge (T-43).
   *
   * Of any period, as a claim is (T-49), but refused when that one is locked: a bill settled by a
   * credit note is often paid in the period after its goods arrived (T-50).
   *
   * By id or by number: a person asks for an invoice by its number. Inside a
   * transaction the invoices and their suppliers are locked first, in that
   * order everywhere, so an account cannot change between check and commit.
   */
  public async findG4Invoices(request: {
    tx: ApprovalTx | undefined;
    sppgId: string;
    targets: readonly string[];
    /** For reading a card later: a locked period takes no new payment. */
    includeLocked?: boolean;
  }): Promise<G4Invoice[]> {
    const { tx, targets } = request;
    if (targets.length === 0) {
      return [];
    }
    const where: Prisma.InvoiceWhereInput = {
      OR: [{ id: { in: [...targets] } }, { number: { in: [...targets] } }],
      purchaseOrder: {
        period: { sppgId: request.sppgId },
        supplier: { sppgId: request.sppgId },
      },
    };
    const client = this.client(tx);
    if (request.includeLocked !== true) {
      await assertOrdersWritable(client, { invoices: { some: where } });
    }
    if (tx !== undefined) {
      const found = await tx.invoice.findMany({
        where,
        select: { id: true, purchaseOrder: { select: { supplierId: true } } },
      });
      if (found.length > 0) {
        const suppliers = [...new Set(found.map((row) => row.purchaseOrder.supplierId))];
        await tx.$queryRaw`SELECT id FROM "Invoice" WHERE id IN (${Prisma.join(found.map((row) => row.id))}) ORDER BY id FOR UPDATE`;
        await tx.$queryRaw`SELECT id FROM "Supplier" WHERE id IN (${Prisma.join(suppliers)}) ORDER BY id FOR UPDATE`;
      }
    }

    const rows = await client.invoice.findMany({
      where,
      orderBy: { id: 'asc' },
      select: {
        id: true,
        number: true,
        status: true,
        amountRupiah: true,
        matchResult: true,
        lines: true,
        payment: { select: { status: true, failureReason: true, sentAt: true } },
        purchaseOrder: {
          select: {
            number: true,
            supplier: {
              select: {
                id: true,
                code: true,
                name: true,
                bankAccountHash: true,
                bankAccountLast4: true,
                bankAccountUpdatedAt: true,
              },
            },
          },
        },
      },
    });
    const lastPaid = await findLastPaidHashes(
      client,
      rows.map((row) => row.purchaseOrder.supplier.id),
    );
    return rows.map(({ purchaseOrder: { number: poNumber, supplier }, ...row }) => ({
      ...row,
      poNumber,
      supplierCode: supplier.code,
      supplierName: supplier.name,
      account: {
        currentHash: supplier.bankAccountHash,
        updatedAt: supplier.bankAccountUpdatedAt,
        lastPaidHash: lastPaid.get(supplier.id) ?? null,
        last4: supplier.bankAccountLast4,
      },
    }));
  }

  /**
   * The deliveries a claim could be about: one by id, or all of one order (T-49).
   *
   * Anywhere in the kitchen and not only the run's own period: goods that arrived
   * short last period are still owed. One of a locked period is refused. Inside a transaction the
   * deliveries and their orders are locked first, in that order, so two claims
   * for one delivery see each other.
   */
  public async findG3Receipts(request: {
    tx: ApprovalTx | undefined;
    sppgId: string;
    targets: readonly string[];
  }): Promise<G3Receipt[]> {
    const { tx, sppgId, targets } = request;
    if (targets.length === 0) {
      return [];
    }
    const where: Prisma.GoodsReceiptWhereInput = {
      OR: [{ id: { in: [...targets] } }, { purchaseOrder: { number: { in: [...targets] } } }],
      purchaseOrder: { period: { sppgId }, supplier: { sppgId } },
    };
    await assertOrdersWritable(this.client(tx), { goodsReceipts: { some: where } });
    if (tx !== undefined) {
      const found = await tx.goodsReceipt.findMany({
        where,
        select: { id: true, purchaseOrderId: true },
      });
      if (found.length > 0) {
        const orders = [...new Set(found.map((row) => row.purchaseOrderId))];
        await tx.$queryRaw`SELECT id FROM "GoodsReceipt" WHERE id IN (${Prisma.join(found.map((row) => row.id))}) ORDER BY id FOR UPDATE`;
        await tx.$queryRaw`SELECT id FROM "PurchaseOrder" WHERE id IN (${Prisma.join(orders)}) ORDER BY id FOR UPDATE`;
      }
    }

    const rows = await this.client(tx).goodsReceipt.findMany({
      where,
      orderBy: { id: 'asc' },
      select: {
        id: true,
        status: true,
        receivedAt: true,
        lines: true,
        supplierClaims: { where: { status: { not: 'FAILED' } }, select: { status: true } },
        purchaseOrder: {
          select: {
            number: true,
            lines: true,
            supplier: { select: { code: true, name: true } },
            invoices: FIRST_INVOICE,
          },
        },
      },
    });
    return rows.map(({ purchaseOrder, supplierClaims, lines, ...row }) => ({
      ...row,
      lines: GoodsReceiptLinesSchema.parse(lines),
      poNumber: purchaseOrder.number,
      orderLines: PurchaseOrderLinesSchema.parse(purchaseOrder.lines),
      supplierCode: purchaseOrder.supplier.code,
      supplierName: purchaseOrder.supplier.name,
      invoiceNumber: purchaseOrder.invoices[0]?.number ?? null,
      activeClaimStatus: supplierClaims[0]?.status ?? null,
    }));
  }

  /** What became of an approved claim, or null while it is not queued (T-49). */
  public async findClaimOutcome(approvalId: string): Promise<G3ApprovalViewPayload['claim']> {
    const claim = await this.prisma.supplierClaim.findUnique({
      where: { approvalId },
      select: { id: true, status: true, failureReason: true, sentAt: true },
    });
    return claim === null
      ? null
      : {
          claimId: claim.id,
          status: claim.status,
          failureReason: claim.failureReason,
          sentAt: claim.sentAt?.toISOString() ?? null,
        };
  }

  /** R7's tolerance in the rule version a run is held to, in basis points. */
  public async findInvoiceTolerance(version: number, tx?: ApprovalTx): Promise<bigint> {
    const { params } = await this.client(tx).ruleConfig.findUniqueOrThrow({
      where: { version },
      select: { params: true },
    });
    return shareToBasisPoints(parseRuleParams(params, version).invoiceTolerance);
  }

  /** Code and name per ingredient id, for a gate whose summary names the goods. */
  public async findIngredientNames(
    ingredientIds: readonly string[],
    tx?: ApprovalTx,
  ): Promise<Record<string, { code: string; name: string }>> {
    const rows = await this.client(tx).ingredient.findMany({
      where: { id: { in: [...new Set(ingredientIds)] } },
      select: { id: true, code: true, name: true },
    });
    return Object.fromEntries(rows.map(({ id, ...row }) => [id, row]));
  }

  /**
   * Commodity code per ingredient id, for the ids the drafts mention.
   *
   * One query for the set rather than one per line: a fifteen-order draft set
   * mentions a few dozen commodities and a few hundred lines.
   */
  public async findIngredientCodes(
    ingredientIds: readonly string[],
    tx?: ApprovalTx,
  ): Promise<Record<string, string>> {
    if (ingredientIds.length === 0) {
      return {};
    }
    const rows = await this.client(tx).ingredient.findMany({
      where: { id: { in: [...new Set(ingredientIds)] } },
      select: { id: true, code: true },
    });
    return Object.fromEntries(rows.map((row) => [row.id, row.code]));
  }

  /**
   * The verdict that governed this run, read from its trail (decision 4).
   *
   * From `AuditEvent` rather than by running the rules again, for the reason
   * the dashboard reads it the same way: what has to appear on the card is the
   * verdict the run actually acted on, not the verdict today's rule parameters
   * would produce (ADR-008).
   *
   * The most recent `SOURCE` check wins. An agent that reallocated after a
   * `BLOCKED` ran the rules twice, and the second answer is the one about the
   * drafts that exist now.
   */
  public async findLastComplianceCheck(
    runId: string,
    phase: 'SOURCE' | 'SETTLE' = 'SOURCE',
    options: { tx?: ApprovalTx | undefined; checkedSeq?: number | undefined } = {},
  ): Promise<ComplianceSnapshot> {
    const rows = await this.client(options.tx).auditEvent.findMany({
      where: {
        runId,
        action: 'COMPLIANCE_CHECKED',
        ...(options.checkedSeq === undefined ? {} : { seq: options.checkedSeq }),
      },
      orderBy: { seq: 'desc' },
      select: { data: true, occurredAt: true, seq: true },
    });

    for (const row of rows) {
      const parsed = ComplianceEventDataSchema.safeParse(row.data);
      if (parsed.success && parsed.data.phase === phase) {
        return {
          verdict: parsed.data.verdict,
          failedRuleCodes: parsed.data.failedRules,
          checkedAt: row.occurredAt,
          findings: parsed.data.findings,
          priceComparisons: parsed.data.priceComparisons,
          seq: row.seq,
          draftHash: parsed.data.draftHash,
        };
      }
    }

    return {
      verdict: null,
      failedRuleCodes: [],
      checkedAt: null,
      findings: [],
      priceComparisons: [],
      seq: null,
    };
  }
}

/** The bill a claim is about: the first one, so every read names the same. */
export const FIRST_INVOICE = {
  orderBy: [{ issuedAt: 'asc' }, { id: 'asc' }],
  take: 1,
  select: { id: true, number: true },
} satisfies Prisma.PurchaseOrder$invoicesArgs;

/** The account each supplier's last accepted payment went to. */
export async function findLastPaidHashes(
  client: Pick<ApprovalTx, 'payment'>,
  supplierIds: readonly string[],
): Promise<Map<string, string>> {
  const hashes = new Map<string, string>();
  for (const supplierId of new Set(supplierIds)) {
    const paid = await client.payment.findFirst({
      where: { status: 'SENT', sentAt: { not: null }, invoice: { purchaseOrder: { supplierId } } },
      orderBy: [{ sentAt: 'desc' }, { id: 'desc' }],
      select: { supplierBankAccountHash: true },
    });
    if (paid !== null) {
      hashes.set(supplierId, paid.supplierBankAccountHash);
    }
  }
  return hashes;
}
