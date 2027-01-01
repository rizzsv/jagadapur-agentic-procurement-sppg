import { Injectable } from '@nestjs/common';
import {
  G4ApprovalPayloadSchema,
  payableRupiahOf,
  type G4ApprovalPayload,
  type PaymentResult,
} from '@dapurjaga/shared';

import { assertOrdersWritable } from '../../common/period/period-lock.js';
import { judgeAccount } from '../approval/domain/supplier-account.js';
import { findLastPaidHashes } from '../approval/infrastructure/approval-source.repository.js';
import { AuditService } from '../audit/application/audit.service.js';
import type { AuditData } from '../audit/domain/event.js';

import {
  PAYMENT_MESSAGE,
  paymentKey,
  PaymentMessageSchema,
  type PaymentMessage,
} from './domain/payment-message.js';
import type { ClaimedMessage, OutboxTx } from './outbox.repository.js';

/** Why this system will not make a queued payment. */
export type PaymentHold = 'BANK_ACCOUNT_CHANGED' | 'INVOICE_CHANGED' | 'PAYMENT_NOT_SCHEDULED';

const HOLD_REASON: Readonly<Record<PaymentHold, string>> = {
  BANK_ACCOUNT_CHANGED: 'Rekening pemasok berubah setelah pembayaran disetujui.',
  INVOICE_CHANGED: 'Tagihan berubah setelah pembayaran disetujui.',
  PAYMENT_NOT_SCHEDULED: 'Pembayaran sudah tidak berstatus terjadwal.',
};

/** How an attempt ended without the rail accepting the payment. */
export interface PaymentFailure {
  reasonCode: 'REJECTED_BY_RAIL' | 'NO_ANSWER';
  /** For the row, never for the trail: it can quote the rail. */
  reason: string;
}

/** The rows behind paying a supplier (T-43). */
@Injectable()
export class PaymentRepository {
  public constructor(private readonly audit: AuditService) {}

  // ---------------------------------------------- inside the gate's transaction

  public async findSignedPayload(tx: OutboxTx, approvalId: string): Promise<G4ApprovalPayload> {
    const approval = await tx.approval.findUniqueOrThrow({
      where: { id: approvalId },
      select: { payload: true },
    });
    return G4ApprovalPayloadSchema.parse(approval.payload);
  }

  /**
   * One `Payment` and one message per signed invoice.
   *
   * Called after the gate rebuilt the payload with the invoices and suppliers
   * locked, so what is copied here is what is true now. The account snapshot is
   * written once and never touched again. `Payment.approvalId` stays empty: it
   * is unique and one G4 may cover several invoices, so the message carries the
   * link, as it does for a purchase order.
   */
  public async queuePayments(
    tx: OutboxTx,
    request: { sppgId: string; approvalId: string; signed: G4ApprovalPayload },
  ): Promise<void> {
    const { approvalId, signed } = request;
    const invoiceIds = signed.invoices.map(({ invoiceId }) => invoiceId);
    await assertOrdersWritable(tx, { invoices: { some: { id: { in: invoiceIds } } } });
    const queued: { id: string; number: string }[] = [];
    for (const invoice of signed.invoices) {
      const { id: paymentId, invoice: row } = await tx.payment.create({
        data: {
          invoiceId: invoice.invoiceId,
          status: 'SCHEDULED',
          amountRupiah: BigInt(invoice.amountRupiah),
          supplierBankAccountHash: invoice.bankAccountHash,
          supplierBankAccountLast4: invoice.bankAccountLast4,
          scheduledFor: new Date(`${signed.scheduledFor}T00:00:00.000Z`),
        },
        select: {
          id: true,
          invoice: { select: { purchaseOrder: { select: { supplierId: true } } } },
        },
      });
      await tx.outboxMessage.create({
        data: {
          type: PAYMENT_MESSAGE,
          idempotencyKey: paymentKey(approvalId, invoice.invoiceId),
          approvalId,
          payload: PaymentMessageSchema.parse({
            paymentId,
            invoiceNumber: invoice.number,
            request: {
              invoiceId: invoice.invoiceId,
              supplierId: row.purchaseOrder.supplierId,
              amountRupiah: invoice.amountRupiah,
            },
          }),
        },
      });
      queued.push({ id: paymentId, number: invoice.number });
    }

    await this.audit.record(tx, {
      sppgId: request.sppgId,
      occurredAt: this.audit.now(),
      actorType: 'AGENT',
      actorId: null,
      actorRole: null,
      action: 'PAYMENT_QUEUED',
      entityType: 'Approval',
      entityId: approvalId,
      runId: signed.runId,
      stepId: null,
      beforeHash: null,
      afterHash: null,
      data: {
        invoiceCount: signed.invoiceCount,
        totalRupiah: signed.totalRupiah,
        payments: queued,
      },
    });
  }

  // ------------------------------------------------------------- dispatching

  /**
   * The last check that can still stop the money, or null when it may go.
   *
   * Locks the invoice and the supplier for the rest of the transaction, which
   * includes the call: the account cannot change between this answer and the
   * payment.
   */
  public async findHold(tx: OutboxTx, message: PaymentMessage): Promise<PaymentHold | null> {
    const { invoiceId, supplierId, amountRupiah } = message.request;
    await tx.$queryRaw`SELECT id FROM "Invoice" WHERE id = ${invoiceId} FOR UPDATE`;
    await tx.$queryRaw`SELECT id FROM "Supplier" WHERE id = ${supplierId} FOR UPDATE`;

    const payment = await tx.payment.findUnique({
      where: { id: message.paymentId },
      select: {
        status: true,
        amountRupiah: true,
        supplierBankAccountHash: true,
        invoice: {
          select: {
            status: true,
            amountRupiah: true,
            matchResult: true,
            purchaseOrder: { select: { supplier: true } },
          },
        },
      },
    });
    if (payment?.status !== 'SCHEDULED') {
      return 'PAYMENT_NOT_SCHEDULED';
    }
    const { invoice } = payment;
    const { supplier } = invoice.purchaseOrder;
    const payable = payableRupiahOf(invoice);
    if (
      invoice.status !== 'MATCHED' ||
      supplier.id !== supplierId ||
      payable.toString() !== amountRupiah ||
      payment.amountRupiah !== payable
    ) {
      return 'INVOICE_CHANGED';
    }
    const lastPaid = await findLastPaidHashes(tx, [supplierId]);
    const verdict = judgeAccount(
      {
        currentHash: supplier.bankAccountHash,
        updatedAt: supplier.bankAccountUpdatedAt,
        lastPaidHash: lastPaid.get(supplierId) ?? null,
      },
      payment.supplierBankAccountHash,
    );
    return verdict === 'MATCHES' ? null : 'BANK_ACCOUNT_CHANGED';
  }

  /**
   * Holds a queued payment: the rail is not called.
   *
   * `CANCELLED` is said only when the rail was never asked. After an attempt
   * whose answer was lost nobody here knows whether the money left.
   */
  public async recordHold(
    tx: OutboxTx,
    claimed: ClaimedMessage,
    held: { message: PaymentMessage; hold: PaymentHold },
  ): Promise<void> {
    const { message, hold } = held;
    const neverAsked = claimed.attempts === 0;
    await tx.outboxMessage.update({
      where: { id: claimed.id },
      data: { status: 'FAILED', lastError: hold },
    });
    await tx.payment.updateMany({
      where: { id: message.paymentId, status: 'SCHEDULED' },
      data: {
        status: neverAsked ? 'CANCELLED' : 'FAILED',
        failureReason: neverAsked
          ? HOLD_REASON[hold]
          : `${HOLD_REASON[hold]} Hasil percobaan sebelumnya belum pasti; periksa ke jalur pembayaran.`,
      },
    });
    await this.recordOutcome(tx, claimed, {
      action: 'PAYMENT_BLOCKED',
      message,
      data: { stage: 'DISPATCH', reasonCode: hold, attempts: claimed.attempts },
    });
  }

  /** The rail accepted it: message, payment, invoice and trail in one commit. */
  public async recordSent(
    tx: OutboxTx,
    claimed: ClaimedMessage,
    sent: { message: PaymentMessage; result: PaymentResult },
  ): Promise<void> {
    const { message, result } = sent;
    const sentAt = this.audit.now();
    const attempts = claimed.attempts + 1;
    await tx.outboxMessage.update({
      where: { id: claimed.id },
      data: { status: 'SENT', sentAt, attempts, lastError: null },
    });
    await tx.payment.update({
      where: { id: message.paymentId },
      data: { status: 'SENT', sentAt, failureReason: null },
    });
    await tx.invoice.update({
      where: { id: message.request.invoiceId },
      data: { status: 'PAID' },
    });
    await this.recordOutcome(tx, claimed, {
      action: 'PAYMENT_SENT',
      message,
      data: {
        amountRupiah: message.request.amountRupiah,
        reference: result.reference ?? '',
        attempts,
      },
    });
  }

  /** An attempt the rail did not accept; `isLast` ends the payment `FAILED`. */
  public async recordFailure(
    tx: OutboxTx,
    claimed: ClaimedMessage,
    failed: { message: PaymentMessage; failure: PaymentFailure; isLast: boolean },
  ): Promise<void> {
    const { message, failure, isLast } = failed;
    const attempts = claimed.attempts + 1;
    await tx.outboxMessage.update({
      where: { id: claimed.id },
      data: {
        attempts,
        lastError: failure.reason,
        ...(isLast ? { status: 'FAILED' as const } : {}),
      },
    });
    if (!isLast) {
      return;
    }
    await tx.payment.update({
      where: { id: message.paymentId },
      data: {
        status: 'FAILED',
        failureReason:
          failure.reasonCode === 'NO_ANSWER'
            ? `Jalur pembayaran tidak menjawab setelah ${String(attempts)} percobaan. Hasilnya belum pasti; periksa ke jalur pembayaran.`
            : failure.reason,
      },
    });
    await this.recordOutcome(tx, claimed, {
      action: 'PAYMENT_FAILED',
      message,
      data: { reasonCode: failure.reasonCode, attempts },
    });
  }

  private async recordOutcome(
    tx: OutboxTx,
    claimed: ClaimedMessage,
    outcome: {
      action: 'PAYMENT_SENT' | 'PAYMENT_FAILED' | 'PAYMENT_BLOCKED';
      message: PaymentMessage;
      data: AuditData;
    },
  ): Promise<void> {
    if (claimed.approval === null) {
      throw new Error(`Pesan outbox ${claimed.id} tidak punya approval.`);
    }
    await this.audit.record(tx, {
      sppgId: claimed.approval.sppgId,
      occurredAt: this.audit.now(),
      actorType: 'SYSTEM',
      actorId: null,
      actorRole: null,
      action: outcome.action,
      entityType: 'Payment',
      entityId: outcome.message.paymentId,
      runId: claimed.approval.runId,
      stepId: null,
      beforeHash: null,
      afterHash: null,
      data: {
        ...outcome.data,
        invoiceNumber: outcome.message.invoiceNumber,
        approvalId: claimed.approvalId,
        outboxId: claimed.id,
      },
    });
  }
}
