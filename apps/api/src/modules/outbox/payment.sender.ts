import { Inject, Injectable, Logger } from '@nestjs/common';
import type { PaymentResult } from '@dapurjaga/shared';

import { PAYMENT_PORT, type PaymentPort } from '../mock/domain/ports.js';

import { withDeadline } from './domain/deadline.js';
import { PaymentMessageSchema } from './domain/payment-message.js';
import { MAX_SEND_ATTEMPTS } from './domain/purchase-order-message.js';
import type { ClaimedMessage, OutboxTx } from './outbox.repository.js';
import { PaymentRepository } from './payment.repository.js';

const ERROR_LIMIT = 300;

/**
 * Makes one queued payment (T-43).
 *
 * A refusal by the rail is an answer and ends the payment: the rail gives the
 * same answer to the same key for ever. Only silence is tried again.
 */
@Injectable()
export class PaymentSender {
  private readonly logger = new Logger(PaymentSender.name);

  public constructor(
    private readonly payments: PaymentRepository,
    @Inject(PAYMENT_PORT) private readonly rail: PaymentPort,
  ) {}

  public async send(tx: OutboxTx, claimed: ClaimedMessage, deadlineMs: number): Promise<void> {
    const message = PaymentMessageSchema.parse(claimed.payload);
    const hold = await this.payments.findHold(tx, message);
    if (hold !== null) {
      await this.payments.recordHold(tx, claimed, { message, hold });
      this.logger.warn(`Pembayaran ${message.invoiceNumber} ditahan: ${hold}.`);
      return;
    }

    let result: PaymentResult;
    try {
      result = await withDeadline(
        this.rail.createPayment({ ...message.request, idempotencyKey: claimed.idempotencyKey }),
        { deadlineMs, who: 'Jalur pembayaran' },
      );
    } catch (error) {
      const reason = error instanceof Error ? error.message : 'sebab tidak diketahui';
      await this.payments.recordFailure(tx, claimed, {
        message,
        failure: { reasonCode: 'NO_ANSWER', reason: reason.slice(0, ERROR_LIMIT) },
        isLast: claimed.attempts + 1 >= MAX_SEND_ATTEMPTS,
      });
      this.logger.warn(
        `Pembayaran ${message.invoiceNumber} tidak terjawab, percobaan ${String(claimed.attempts + 1)} dari ${String(MAX_SEND_ATTEMPTS)}.`,
      );
      return;
    }

    if (result.status === 'SUCCESS') {
      await this.payments.recordSent(tx, claimed, { message, result });
      return;
    }
    await this.payments.recordFailure(tx, claimed, {
      message,
      failure: {
        reasonCode: 'REJECTED_BY_RAIL',
        reason: result.failureReason ?? 'Ditolak jalur pembayaran tanpa alasan.',
      },
      isLast: true,
    });
    this.logger.warn(`Pembayaran ${message.invoiceNumber} ditolak jalur pembayaran.`);
  }
}
