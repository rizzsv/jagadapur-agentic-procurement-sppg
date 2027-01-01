import { Injectable } from '@nestjs/common';
import { type PurchaseOrderLine } from '@dapurjaga/shared';

import { AuditService } from '../audit/application/audit.service.js';
import { hashEntity } from '../audit/domain/hash.js';
import { assertPeriodWritable } from '../../common/period/period-lock.js';
import type { Prisma } from '../../generated/prisma/client.js';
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
  sppgId: string;
  periodId: string;
  /** The run that planned this, or null when a script did. */
  runId: string | null;
  orders: readonly DraftOrderInput[];
  /** Counts recorded on the audit event, so the trail says what changed. */
  metadata: Readonly<Record<string, string>>;
}

@Injectable()
export class AllocationRepository {
  public constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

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
   * The `PO_DRAFTS_CREATED` event is written in the same transaction
   * (BACKEND.md rule 7), with a hash per draft rather than the drafts
   * themselves, so the trail can later prove an order was not edited without
   * holding a second copy of it.
   */
  public async replaceDraftPurchaseOrders(request: ReplaceDraftsRequest): Promise<string[]> {
    return this.prisma.$transaction(async (tx) => {
      await assertPeriodWritable(tx, request.periodId);
      await tx.purchaseOrder.deleteMany({
        where: { periodId: request.periodId, status: 'DRAFT' },
      });

      const orders = await withFreeNumbers(tx, request.orders);
      const ids: string[] = [];
      for (const order of orders) {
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

      await this.audit.record(tx, {
        sppgId: request.sppgId,
        occurredAt: this.audit.now(),
        actorType: 'AGENT',
        // Null on purpose: a tool call has no user of its own, and naming the
        // run's owner here would record an approval nobody gave. The run that
        // made the change is named by `runId`.
        actorId: null,
        actorRole: null,
        action: 'PO_DRAFTS_CREATED',
        entityType: 'Period',
        entityId: request.periodId,
        runId: request.runId,
        stepId: null,
        beforeHash: null,
        afterHash: null,
        data: {
          ...request.metadata,
          // One hash per draft, not the drafts themselves. A line carries the
          // supplier's own words in `listingName` (R4 needs them), and raw
          // supplier text may not enter the trail — but its hash proves the
          // order has not been edited since (DATA.md §1).
          drafts: orders.map((order, index) => ({
            id: ids[index] ?? '',
            number: order.number,
            afterHash: hashEntity({
              supplierId: order.supplierId,
              number: order.number,
              totalRupiah: order.totalRupiah,
              lines: order.lines,
            }),
          })),
        },
      });

      return ids;
    });
  }
}

/**
 * The same orders, numbered around those that already left `DRAFT`.
 *
 * A draft's number is made of its period and supplier, and `number` is unique.
 * Once a supplier's first order is approved, buying from it again in the same
 * period needs another number: `…-2`, `…-3`. The approved order keeps its own,
 * because that number is inside the payload a human signed (T-39).
 */
async function withFreeNumbers(
  tx: Prisma.TransactionClient,
  orders: readonly DraftOrderInput[],
): Promise<DraftOrderInput[]> {
  const rows = await tx.purchaseOrder.findMany({
    where: { OR: orders.map((order) => ({ number: { startsWith: order.number } })) },
    select: { number: true },
  });
  const taken = new Set(rows.map((row) => row.number));

  return orders.map((order) => {
    let { number } = order;
    for (let next = 2; taken.has(number); next += 1) {
      number = `${order.number}-${String(next)}`;
    }
    taken.add(number);
    return { ...order, number };
  });
}
