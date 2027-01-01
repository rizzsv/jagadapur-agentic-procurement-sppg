import { Injectable } from '@nestjs/common';
import { G1ApprovalPayloadSchema, type G1ApprovalPayload } from '@dapurjaga/shared';
import { z } from 'zod';

import { assertOrdersWritable } from '../../common/period/period-lock.js';
import type { Prisma } from '../../generated/prisma/client.js';
import { PrismaService } from '../../prisma/prisma.service.js';
import { AuditService } from '../audit/application/audit.service.js';

import { SUPPLIER_CLAIM_MESSAGE } from './domain/claim-message.js';
import { PAYMENT_MESSAGE } from './domain/payment-message.js';
import {
  PURCHASE_ORDER_MESSAGE,
  purchaseOrderKey,
  PurchaseOrderMessageSchema,
} from './domain/purchase-order-message.js';

export type OutboxTx = Prisma.TransactionClient;

/** What any message is about: an order, a bill or a claim. */
const SubjectSchema = z.looseObject({
  request: z.looseObject({
    poId: z.string().optional(),
    invoiceId: z.string().optional(),
    claimId: z.string().optional(),
  }),
});

/** A message this transaction holds the lock on. */
export interface ClaimedMessage {
  id: string;
  type: string;
  idempotencyKey: string;
  payload: unknown;
  attempts: number;
  approvalId: string | null;
  approval: { sppgId: string; runId: string } | null;
}

/**
 * The rows behind sending purchase orders (T-39, ADR-004).
 *
 * Postgres is the only record of what still has to be sent. Whatever triggers a
 * dispatch may be lost; a `PENDING` row is found again by the next sweep.
 */
@Injectable()
export class OutboxRepository {
  public constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  // ---------------------------------------------- inside the gate's transaction

  /** What the human signed, which is exactly what gets sent. */
  public async findSignedPayload(tx: OutboxTx, approvalId: string): Promise<G1ApprovalPayload> {
    const approval = await tx.approval.findUniqueOrThrow({
      where: { id: approvalId },
      select: { payload: true },
    });
    return G1ApprovalPayloadSchema.parse(approval.payload);
  }

  /**
   * Moves the signed orders to `APPROVED` and queues one message for each.
   *
   * False when an order is no longer a draft, in which case the caller has to
   * roll the transaction back.
   */
  public async queueOrders(
    tx: OutboxTx,
    request: { sppgId: string; approvalId: string; signed: G1ApprovalPayload },
  ): Promise<boolean> {
    const { approvalId, signed } = request;
    const ids = signed.orders.map((order) => order.poDraftId);
    await assertOrdersWritable(tx, { id: { in: ids } });
    const moved = await tx.purchaseOrder.updateMany({
      where: { id: { in: ids }, status: 'DRAFT' },
      data: { status: 'APPROVED' },
    });
    if (moved.count !== ids.length) {
      return false;
    }

    // The payload names a supplier by code; the portal is asked by id.
    const rows = await tx.purchaseOrder.findMany({
      where: { id: { in: ids } },
      select: { id: true, supplierId: true },
    });
    const supplierOf = new Map(rows.map((row) => [row.id, row.supplierId]));
    await tx.outboxMessage.createMany({
      data: signed.orders.map((order) => ({
        type: PURCHASE_ORDER_MESSAGE,
        idempotencyKey: purchaseOrderKey(approvalId, order.poDraftId),
        approvalId,
        // Parsed here so an order the supplier could never accept fails before
        // the approval is spent, not in the queue afterwards.
        payload: PurchaseOrderMessageSchema.parse({
          number: order.number,
          request: {
            poId: order.poDraftId,
            supplierId: supplierOf.get(order.poDraftId) ?? '',
            lines: order.lines.map(({ ingredientCode, quantity, unitPriceRupiah }) => ({
              ingredientCode,
              quantity,
              unitPriceRupiah,
            })),
          },
        }),
      })),
    });

    await this.audit.record(tx, {
      sppgId: request.sppgId,
      occurredAt: this.audit.now(),
      actorType: 'AGENT',
      actorId: null,
      actorRole: null,
      action: 'PO_QUEUED',
      entityType: 'Approval',
      entityId: approvalId,
      runId: signed.runId,
      stepId: null,
      beforeHash: null,
      afterHash: null,
      data: {
        orderCount: signed.orderCount,
        totalRupiah: signed.grandTotalRupiah,
        orders: signed.orders.map((order) => ({ id: order.poDraftId, number: order.number })),
      },
    });
    return true;
  }

  // ------------------------------------------------------------- dispatching

  /** Messages still to be sent, oldest first. */
  public async findPendingIds(limit: number): Promise<string[]> {
    const rows = await this.prisma.outboxMessage.findMany({
      where: {
        type: { in: [PURCHASE_ORDER_MESSAGE, PAYMENT_MESSAGE, SUPPLIER_CLAIM_MESSAGE] },
        status: 'PENDING',
      },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      take: limit,
      select: { id: true },
    });
    return rows.map((row) => row.id);
  }

  /**
   * Runs `work` while holding one pending message.
   *
   * There is no "sending" status, so the row lock is the claim: a second
   * dispatcher skips the locked row, and one that arrives after the commit no
   * longer finds it `PENDING`. A process that dies holding it releases the lock
   * and leaves the message to be sent again under the same key.
   *
   * `timeoutMs` is the caller's, because only the caller knows how long `work`
   * may wait for somebody outside.
   */
  public async withClaimed(
    { id, timeoutMs }: { id: string; timeoutMs: number },
    work: (tx: OutboxTx, message: ClaimedMessage) => Promise<void>,
  ): Promise<void> {
    await this.prisma.$transaction(
      async (tx) => {
        const claimed = await tx.$queryRaw<{ id: string }[]>`
          SELECT "id" FROM "OutboxMessage"
          WHERE "id" = ${id} AND "status" = 'PENDING'
          FOR UPDATE SKIP LOCKED`;
        if (claimed.length === 0) {
          return;
        }
        const message = await tx.outboxMessage.findUniqueOrThrow({
          where: { id },
          select: {
            id: true,
            type: true,
            idempotencyKey: true,
            payload: true,
            attempts: true,
            approvalId: true,
            approval: { select: { sppgId: true, runId: true } },
          },
        });
        await work(tx, message);
      },
      { timeout: timeoutMs },
    );
  }

  /**
   * Refuses to send anything about a locked period, before anyone is called.
   *
   * G5 refuses to lock while a message is pending, so this is the second lock on
   * the door. It also holds the period open until this dispatch has committed.
   */
  public async assertWritable(tx: OutboxTx, message: ClaimedMessage): Promise<void> {
    const { request } = SubjectSchema.parse(message.payload);
    await assertOrdersWritable(tx, {
      OR: [
        { id: request.poId ?? '' },
        { invoices: { some: { id: request.invoiceId ?? '' } } },
        { supplierClaims: { some: { id: request.claimId ?? '' } } },
      ],
    });
  }

  /** The supplier has the order: message, order and trail in one commit. */
  public async recordSent(
    tx: OutboxTx,
    message: ClaimedMessage,
    sent: { poId: string; number: string; confirmationNumber: string },
  ): Promise<void> {
    const sentAt = this.audit.now();
    const attempts = message.attempts + 1;
    await tx.outboxMessage.update({
      where: { id: message.id },
      data: { status: 'SENT', sentAt, attempts, lastError: null },
    });
    await tx.purchaseOrder.updateMany({
      where: { id: sent.poId, status: 'APPROVED' },
      data: { status: 'SENT', sentAt },
    });
    await this.recordOutcome(tx, message, {
      action: 'PO_SENT',
      poId: sent.poId,
      data: { number: sent.number, confirmationNumber: sent.confirmationNumber, attempts },
    });
  }

  /** One failed attempt; the last one allowed ends the message. */
  public async recordFailure(
    tx: OutboxTx,
    message: ClaimedMessage,
    failure: { poId: string; error: string; isLast: boolean },
  ): Promise<void> {
    const attempts = message.attempts + 1;
    await tx.outboxMessage.update({
      where: { id: message.id },
      data: {
        attempts,
        lastError: failure.error,
        ...(failure.isLast ? { status: 'FAILED' as const } : {}),
      },
    });
    if (failure.isLast) {
      // The error text stays on the row: it can quote the supplier, and
      // supplier text may not enter the trail (DATA.md §1).
      await this.recordOutcome(tx, message, {
        action: 'PO_SEND_FAILED',
        poId: failure.poId,
        data: { attempts },
      });
    }
  }

  private async recordOutcome(
    tx: OutboxTx,
    message: ClaimedMessage,
    outcome: {
      action: 'PO_SENT' | 'PO_SEND_FAILED';
      poId: string;
      data: Readonly<Record<string, string | number>>;
    },
  ): Promise<void> {
    if (message.approval === null) {
      throw new Error(`Pesan outbox ${message.id} tidak punya approval.`);
    }
    await this.audit.record(tx, {
      sppgId: message.approval.sppgId,
      occurredAt: this.audit.now(),
      actorType: 'SYSTEM',
      actorId: null,
      actorRole: null,
      action: outcome.action,
      entityType: 'PurchaseOrder',
      entityId: outcome.poId,
      runId: message.approval.runId,
      stepId: null,
      beforeHash: null,
      afterHash: null,
      data: { ...outcome.data, approvalId: message.approvalId, outboxId: message.id },
    });
  }
}
