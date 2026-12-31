import { Inject, Injectable, Logger } from '@nestjs/common';
import type { SupplierClaimAck } from '@dapurjaga/shared';

import { SUPPLIER_PORTAL_PORT, type SupplierPortalPort } from '../mock/domain/ports.js';

import { ClaimRepository } from './claim.repository.js';
import { ClaimMessageSchema } from './domain/claim-message.js';
import { withDeadline } from './domain/deadline.js';
import { MAX_SEND_ATTEMPTS } from './domain/purchase-order-message.js';
import type { ClaimedMessage, OutboxTx } from './outbox.repository.js';

const ERROR_LIMIT = 300;

/** Sends one queued claim to the supplier's portal (T-49). */
@Injectable()
export class ClaimSender {
  private readonly logger = new Logger(ClaimSender.name);

  public constructor(
    private readonly claims: ClaimRepository,
    @Inject(SUPPLIER_PORTAL_PORT) private readonly portal: SupplierPortalPort,
  ) {}

  public async send(tx: OutboxTx, claimed: ClaimedMessage, deadlineMs: number): Promise<void> {
    const message = ClaimMessageSchema.parse(claimed.payload);
    const { claimId, poNumber } = message.request;
    const status = await this.claims.findStatus(tx, claimId);
    if (status !== 'QUEUED') {
      await this.claims.closeMessage(tx, claimed, status);
      this.logger.warn(`Klaim ${poNumber} tidak dikirim: statusnya ${status ?? 'tidak ada'}.`);
      return;
    }

    let ack: SupplierClaimAck;
    try {
      ack = await withDeadline(
        this.portal.receiveClaim({ ...message.request, idempotencyKey: claimed.idempotencyKey }),
        { deadlineMs, who: 'Portal pemasok' },
      );
    } catch (error) {
      const reason = error instanceof Error ? error.message : 'sebab tidak diketahui';
      await this.claims.recordFailure(tx, claimed, {
        message,
        error: reason.slice(0, ERROR_LIMIT),
        isLast: claimed.attempts + 1 >= MAX_SEND_ATTEMPTS,
      });
      this.logger.warn(
        `Klaim ${poNumber} gagal dikirim, percobaan ${String(claimed.attempts + 1)} dari ${String(MAX_SEND_ATTEMPTS)}.`,
      );
      return;
    }
    await this.claims.recordSent(tx, claimed, { message, ack });
  }
}
