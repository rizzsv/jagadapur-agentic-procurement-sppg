import { Injectable } from '@nestjs/common';
import {
  G3ApprovalPayloadSchema,
  type G3ApprovalPayload,
  type SupplierClaimAck,
  type SupplierClaimStatus,
} from '@dapurjaga/shared';

import { assertOrdersWritable } from '../../common/period/period-lock.js';
import type { SupplierClaim } from '../../generated/prisma/client.js';
import { AuditService } from '../audit/application/audit.service.js';
import type { AuditData } from '../audit/domain/event.js';

import {
  claimKey,
  ClaimMessageSchema,
  SUPPLIER_CLAIM_MESSAGE,
  type ClaimMessage,
} from './domain/claim-message.js';
import type { ClaimedMessage, OutboxTx } from './outbox.repository.js';

/** The rows behind claiming a delivery back from its supplier (T-49). */
@Injectable()
export class ClaimRepository {
  public constructor(private readonly audit: AuditService) {}

  /**
   * The claim that stands for a delivery, or null when none does.
   *
   * What matching a bill has to subtract (T-50). A `FAILED` claim does not
   * count: the supplier was never known to have it.
   */
  public async findActiveClaimForReceipt(
    client: Pick<OutboxTx, 'supplierClaim'>,
    { sppgId, goodsReceiptId }: { sppgId: string; goodsReceiptId: string },
  ): Promise<SupplierClaim | null> {
    return client.supplierClaim.findFirst({
      where: { sppgId, goodsReceiptId, status: { not: 'FAILED' } },
    });
  }

  // ---------------------------------------------- inside the gate's transaction

  public async findSignedPayload(tx: OutboxTx, approvalId: string): Promise<G3ApprovalPayload> {
    const approval = await tx.approval.findUniqueOrThrow({
      where: { id: approvalId },
      select: { payload: true },
    });
    return G3ApprovalPayloadSchema.parse(approval.payload);
  }

  /**
   * One claim and one message for the signed delivery.
   *
   * Called after the gate rebuilt the payload with the delivery and its order
   * locked, so what is copied here is what is true now.
   */
  public async queueClaim(
    tx: OutboxTx,
    request: {
      sppgId: string;
      runId: string | null;
      approvalId: string;
      signed: G3ApprovalPayload;
    },
  ): Promise<string> {
    const { sppgId, runId, approvalId, signed } = request;
    const { goodsReceiptId, poNumber, invoiceNumber, kind, totalClaimRupiah } = signed;
    await assertOrdersWritable(tx, { goodsReceipts: { some: { id: goodsReceiptId } } });
    const { purchaseOrder } = await tx.goodsReceipt.findUniqueOrThrow({
      where: { id: goodsReceiptId },
      select: {
        purchaseOrder: {
          select: {
            id: true,
            supplierId: true,
            invoices: { where: { number: invoiceNumber ?? '' }, select: { id: true } },
          },
        },
      },
    });

    const { id: claimId } = await tx.supplierClaim.create({
      data: {
        sppgId,
        purchaseOrderId: purchaseOrder.id,
        goodsReceiptId,
        invoiceId: purchaseOrder.invoices[0]?.id ?? null,
        kind,
        lines: signed.lines,
        amountRupiah: BigInt(totalClaimRupiah),
        approvalId,
        agentRunId: runId,
      },
      select: { id: true },
    });
    await tx.outboxMessage.create({
      data: {
        type: SUPPLIER_CLAIM_MESSAGE,
        idempotencyKey: claimKey(approvalId, goodsReceiptId),
        approvalId,
        // Without the receiver's notes: they are the kitchen's own remarks.
        payload: ClaimMessageSchema.parse({
          request: {
            claimId,
            supplierId: purchaseOrder.supplierId,
            poNumber,
            invoiceNumber,
            kind,
            totalClaimRupiah,
            lines: signed.lines.map((line) => ({
              ingredientCode: line.ingredientCode,
              quantity: line.shortQuantity,
              unitPriceRupiah: line.unitPriceRupiah,
              claimRupiah: line.claimRupiah,
              reason: line.reason,
            })),
          },
        }),
      },
    });

    await this.audit.record(tx, {
      sppgId,
      occurredAt: this.audit.now(),
      actorType: 'AGENT',
      actorId: null,
      actorRole: null,
      action: 'SUPPLIER_CLAIM_QUEUED',
      entityType: 'SupplierClaim',
      entityId: claimId,
      runId,
      stepId: null,
      beforeHash: null,
      afterHash: null,
      data: { approvalId, goodsReceiptId, poNumber, kind, totalClaimRupiah },
    });
    return claimId;
  }

  // ------------------------------------------------------------- dispatching

  public async findStatus(tx: OutboxTx, claimId: string): Promise<SupplierClaimStatus | null> {
    const claim = await tx.supplierClaim.findUnique({
      where: { id: claimId },
      select: { status: true },
    });
    return claim?.status ?? null;
  }

  /** Ends a message whose claim is already settled, without sending it again. */
  public async closeMessage(
    tx: OutboxTx,
    claimed: ClaimedMessage,
    status: SupplierClaimStatus | null,
  ): Promise<void> {
    await tx.outboxMessage.update({
      where: { id: claimed.id },
      data:
        status === 'SENT'
          ? { status: 'SENT', sentAt: this.audit.now(), lastError: null }
          : { status: 'FAILED', lastError: 'Klaim sudah tidak berstatus QUEUED.' },
    });
  }

  /** The portal has it: message, claim and trail in one commit. */
  public async recordSent(
    tx: OutboxTx,
    claimed: ClaimedMessage,
    sent: { message: ClaimMessage; ack: SupplierClaimAck },
  ): Promise<void> {
    const { message, ack } = sent;
    const sentAt = this.audit.now();
    const attempts = claimed.attempts + 1;
    await tx.outboxMessage.update({
      where: { id: claimed.id },
      data: { status: 'SENT', sentAt, attempts, lastError: null },
    });
    await tx.supplierClaim.update({
      where: { id: message.request.claimId },
      data: { status: 'SENT', sentAt, failureReason: null },
    });
    await this.recordOutcome(tx, claimed, {
      action: 'SUPPLIER_CLAIM_SENT',
      message,
      data: { claimNumber: ack.claimNumber, attempts },
    });
  }

  /** An attempt the portal did not answer; `isLast` ends the claim `FAILED`. */
  public async recordFailure(
    tx: OutboxTx,
    claimed: ClaimedMessage,
    failed: { message: ClaimMessage; error: string; isLast: boolean },
  ): Promise<void> {
    const { message, error, isLast } = failed;
    const attempts = claimed.attempts + 1;
    await tx.outboxMessage.update({
      where: { id: claimed.id },
      data: { attempts, lastError: error, ...(isLast ? { status: 'FAILED' as const } : {}) },
    });
    if (!isLast) {
      return;
    }
    await tx.supplierClaim.update({
      where: { id: message.request.claimId },
      data: {
        status: 'FAILED',
        failureReason: `Portal pemasok tidak menjawab setelah ${String(attempts)} percobaan. Hasilnya belum pasti; periksa ke pemasok sebelum mengajukan lagi.`,
      },
    });
    await this.recordOutcome(tx, claimed, {
      action: 'SUPPLIER_CLAIM_FAILED',
      message,
      data: { reasonCode: 'NO_ANSWER', attempts },
    });
  }

  private async recordOutcome(
    tx: OutboxTx,
    claimed: ClaimedMessage,
    outcome: {
      action: 'SUPPLIER_CLAIM_SENT' | 'SUPPLIER_CLAIM_FAILED';
      message: ClaimMessage;
      data: AuditData;
    },
  ): Promise<void> {
    if (claimed.approval === null) {
      throw new Error(`Pesan outbox ${claimed.id} tidak punya approval.`);
    }
    const { claimId, poNumber, kind, totalClaimRupiah } = outcome.message.request;
    await this.audit.record(tx, {
      sppgId: claimed.approval.sppgId,
      occurredAt: this.audit.now(),
      actorType: 'SYSTEM',
      actorId: null,
      actorRole: null,
      action: outcome.action,
      entityType: 'SupplierClaim',
      entityId: claimId,
      runId: claimed.approval.runId,
      stepId: null,
      beforeHash: null,
      afterHash: null,
      data: {
        ...outcome.data,
        poNumber,
        kind,
        totalClaimRupiah,
        approvalId: claimed.approvalId,
        outboxId: claimed.id,
      },
    });
  }
}
