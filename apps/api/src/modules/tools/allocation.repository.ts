import { Injectable } from '@nestjs/common';
import { type PurchaseOrderLine } from '@dapurjaga/shared';

import { PrismaService } from '../../prisma/prisma.service.js';

/**
 * The writes behind `allocate_suppliers` (T-31 decision 5, BACKEND.md §1).
 *
 * This is the one place in T-31 that writes anything, and it is deliberately
 * not `ToolsRepository`: that class promises every one of its queries is a
 * read, and a write method parked there would falsify the promise quietly.
 *
 * Re-running the tool **replaces** the period's drafts rather than adding to
 * them. An agent that re-plans after a rejection (US-2 allows two re-plans)
 * would otherwise leave the period holding two sets of drafts, and
 * `check_compliance` reads every DRAFT of the period — so the second run would
 * be judged against the first run's orders as well as its own, and R2's
 * supplier spread would be computed over a draft set nobody intends to send.
 *
 * A purchase order that is no longer `DRAFT` is never touched. Those have been
 * through G1; replanning is not a reason to rewrite history.
 *
 * Prisma types stop here: rupiah arrive and leave as `bigint`, lines as the
 * shared schema's objects (BACKEND.md §2.4).
 */

export interface DraftOrderInput {
  supplierId: string;
  /** `PurchaseOrder.number`, unique across the table. */
  number: string;
  lines: readonly PurchaseOrderLine[];
  totalRupiah: bigint;
  /** Why this supplier got this share, shown to the user (F2). */
  allocationReason: string;
}

export interface DraftPeriodRow {
  id: string;
  sequence: number;
  lockedAt: Date | null;
}

export interface ReplaceDraftsRequest {
  periodId: string;
  orders: readonly DraftOrderInput[];
  /** Counts recorded on the audit event, so the trail says what changed. */
  metadata: Readonly<Record<string, string>>;
}

@Injectable()
export class AllocationRepository {
  public constructor(private readonly prisma: PrismaService) {}

  /** The period the drafts belong to, with the G5 lock that forbids writing. */
  public async findPeriod(periodId: string): Promise<DraftPeriodRow | null> {
    return this.prisma.period.findUnique({
      where: { id: periodId },
      select: { id: true, sequence: true, lockedAt: true },
    });
  }

  /**
   * Replaces the period's draft purchase orders with these, in one transaction.
   *
   * One transaction because a delete that committed without its inserts would
   * leave the period with no drafts at all and the agent reporting success
   * (BACKEND.md §2.6). The orders are created one at a time rather than with
   * `createMany` because the ids are the useful half of the tool's answer, and
   * `createMany` does not return them; twenty inserts in one transaction is not
   * a performance problem at this size.
   *
   * An `AuditEvent` is written in the same transaction (BACKEND.md §2.7). The
   * actor is null on purpose: a tool call has no user of its own, and naming
   * the run's owner here would record an approval nobody gave. The run that
   * made the change is named in the metadata instead.
   */
  public async replaceDraftPurchaseOrders(request: ReplaceDraftsRequest): Promise<string[]> {
    return this.prisma.$transaction(async (tx) => {
      await tx.purchaseOrder.deleteMany({
        where: { periodId: request.periodId, status: 'DRAFT' },
      });

      const ids: string[] = [];
      for (const order of request.orders) {
        const created = await tx.purchaseOrder.create({
          data: {
            periodId: request.periodId,
            supplierId: order.supplierId,
            number: order.number,
            status: 'DRAFT',
            lines: [...order.lines],
            subtotalRupiah: order.totalRupiah,
            totalRupiah: order.totalRupiah,
            allocationReason: order.allocationReason,
          },
          select: { id: true },
        });
        ids.push(created.id);
      }

      await tx.auditEvent.create({
        data: {
          actorRole: 'AGENT',
          action: 'ALLOCATION_DRAFTS_REPLACED',
          entityType: 'Period',
          entityId: request.periodId,
          metadata: { ...request.metadata },
        },
      });

      return ids;
    });
  }
}
