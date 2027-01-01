import { Inject, Injectable, Logger, Optional } from '@nestjs/common';
import type { PurchaseOrderAck } from '@dapurjaga/shared';

import { SUPPLIER_PORTAL_PORT, type SupplierPortalPort } from '../mock/domain/ports.js';

import { ClaimSender } from './claim.sender.js';
import { SUPPLIER_CLAIM_MESSAGE } from './domain/claim-message.js';
import { withDeadline } from './domain/deadline.js';
import { PAYMENT_MESSAGE } from './domain/payment-message.js';
import { MAX_SEND_ATTEMPTS, PurchaseOrderMessageSchema } from './domain/purchase-order-message.js';
import { OutboxRepository, type ClaimedMessage, type OutboxTx } from './outbox.repository.js';
import { PaymentSender } from './payment.sender.js';

/** Most messages one pass takes; the next pass takes the rest. */
const PASS_LIMIT = 100;
/** How long a supplier may take before the attempt counts as failed. */
const SEND_DEADLINE_MS = 10_000;
/** What the transaction gets on top of that, to record how the attempt ended. */
const RECORD_MARGIN_MS = 10_000;
/** Overrides the deadline, so a test need not wait ten seconds. */
export const SEND_DEADLINE = Symbol('SEND_DEADLINE');
const ERROR_LIMIT = 300;

/** Everybody outside a message can go to, bundled because `max-params` is 3. */
@Injectable()
export class OutboxChannels {
  public constructor(
    @Inject(SUPPLIER_PORTAL_PORT) public readonly portal: SupplierPortalPort,
    public readonly payments: PaymentSender,
    public readonly claims: ClaimSender,
  ) {}
}

/**
 * Sends what the outbox holds (T-39, ADR-004).
 *
 * At least once towards the supplier, once in effect: a process that dies after
 * the acknowledgement and before the commit sends the order again, and the
 * supplier recognises the key.
 */
@Injectable()
export class OutboxDispatcher {
  private readonly logger = new Logger(OutboxDispatcher.name);

  public constructor(
    private readonly outbox: OutboxRepository,
    private readonly channels: OutboxChannels,
    @Optional() @Inject(SEND_DEADLINE) private readonly deadlineMs: number = SEND_DEADLINE_MS,
  ) {}

  /** One pass: every pending message is tried once, whatever the others do. */
  public async dispatchPending(signal?: AbortSignal): Promise<void> {
    for (const id of await this.outbox.findPendingIds(PASS_LIMIT)) {
      if (signal?.aborted === true) {
        return;
      }
      try {
        await this.dispatch(id);
      } catch (error) {
        this.logger.error(`Pesan outbox ${id} belum bisa diproses: ${messageOf(error)}`);
      }
    }
  }

  /**
   * Sends one message, unless somebody else holds it or it is done.
   *
   * The transaction must outlive the deadline. Were it the shorter of the two,
   * as Prisma's default of five seconds is, a silent supplier would roll back
   * its own failed attempt and be tried for ever without reaching `FAILED`.
   */
  public async dispatch(id: string): Promise<void> {
    await this.outbox.withClaimed(
      { id, timeoutMs: this.deadlineMs + RECORD_MARGIN_MS },
      async (tx, message) => {
        await this.outbox.assertWritable(tx, message);
        if (message.type === PAYMENT_MESSAGE) {
          await this.channels.payments.send(tx, message, this.deadlineMs);
          return;
        }
        if (message.type === SUPPLIER_CLAIM_MESSAGE) {
          await this.channels.claims.send(tx, message, this.deadlineMs);
          return;
        }
        await this.sendOrder(tx, message);
      },
    );
  }

  private async sendOrder(tx: OutboxTx, message: ClaimedMessage): Promise<void> {
    const { number, request } = PurchaseOrderMessageSchema.parse(message.payload);
    const { poId } = request;

    let ack: PurchaseOrderAck;
    try {
      ack = await withDeadline(
        this.channels.portal.receivePurchaseOrder({
          ...request,
          idempotencyKey: message.idempotencyKey,
        }),
        { deadlineMs: this.deadlineMs, who: 'Pemasok' },
      );
    } catch (error) {
      const isLast = message.attempts + 1 >= MAX_SEND_ATTEMPTS;
      await this.outbox.recordFailure(tx, message, { poId, error: messageOf(error), isLast });
      this.logger.warn(
        `PO ${number} gagal dikirim, percobaan ${String(message.attempts + 1)} dari ${String(MAX_SEND_ATTEMPTS)}.`,
      );
      return;
    }
    await this.outbox.recordSent(tx, message, {
      poId,
      number,
      confirmationNumber: ack.confirmationNumber,
    });
  }
}

function messageOf(error: unknown): string {
  return (error instanceof Error ? error.message : 'sebab tidak diketahui').slice(0, ERROR_LIMIT);
}
