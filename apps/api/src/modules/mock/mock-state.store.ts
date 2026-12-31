import { Injectable } from '@nestjs/common';

import type {
  PaymentResult,
  PurchaseOrderAck,
  RfqResponse,
  SupplierClaimAck,
} from '@dapurjaga/shared';

/**
 * What the mocks remember between calls (BACKEND.md §4).
 *
 * In the process, in a Map, and gone when the process restarts. That is a
 * deliberate limit, not an oversight: the state here exists so a replayed
 * purchase order gets the same acknowledgement and a replayed payment is not
 * sent twice, and the demo runs on one Cloud Run instance. Nothing real is
 * recorded here — real records live in Postgres — so losing it loses nothing.
 * A second instance would have a second copy of this store and could acknowledge
 * the same PO twice; that is listed as an assumption on the PR.
 *
 * `reset()` is what `/demo/reset` (KAN-45) calls, so a demo can be run twice
 * in a row without a redeploy.
 */
@Injectable()
export class MockStateStore {
  private readonly purchaseOrderAcks = new Map<string, PurchaseOrderAck>();
  private readonly payments = new Map<string, PaymentResult>();
  private readonly rfqResponses = new Map<string, RfqResponse>();
  private readonly supplierClaimAcks = new Map<string, SupplierClaimAck>();
  private sequence = 0;

  public findPurchaseOrderAck(idempotencyKey: string): PurchaseOrderAck | undefined {
    return this.purchaseOrderAcks.get(idempotencyKey);
  }

  public rememberPurchaseOrderAck(ack: PurchaseOrderAck): PurchaseOrderAck {
    this.purchaseOrderAcks.set(ack.idempotencyKey, ack);
    return ack;
  }

  public findPayment(idempotencyKey: string): PaymentResult | undefined {
    return this.payments.get(idempotencyKey);
  }

  public rememberPayment(result: PaymentResult): PaymentResult {
    this.payments.set(result.idempotencyKey, result);
    return result;
  }

  public findRfqResponse(rfqId: string): RfqResponse | undefined {
    return this.rfqResponses.get(rfqId);
  }

  public rememberRfqResponse(response: RfqResponse): RfqResponse {
    this.rfqResponses.set(response.rfqId, response);
    return response;
  }

  public findSupplierClaimAck(idempotencyKey: string): SupplierClaimAck | undefined {
    return this.supplierClaimAcks.get(idempotencyKey);
  }

  public rememberSupplierClaimAck(ack: SupplierClaimAck): SupplierClaimAck {
    this.supplierClaimAcks.set(ack.idempotencyKey, ack);
    return ack;
  }

  /**
   * A counter for reference numbers. Deliberately not derived from a hash: two
   * different purchase orders must not share a confirmation number, and a
   * counter is the only thing that guarantees that.
   */
  public nextSequence(): number {
    this.sequence += 1;
    return this.sequence;
  }

  /** How much is held, so `/demo/reset` can report what it cleared. */
  public size(): {
    purchaseOrderAcks: number;
    payments: number;
    rfqResponses: number;
    supplierClaimAcks: number;
  } {
    return {
      purchaseOrderAcks: this.purchaseOrderAcks.size,
      payments: this.payments.size,
      rfqResponses: this.rfqResponses.size,
      supplierClaimAcks: this.supplierClaimAcks.size,
    };
  }

  public reset(): void {
    this.purchaseOrderAcks.clear();
    this.payments.clear();
    this.rfqResponses.clear();
    this.supplierClaimAcks.clear();
    this.sequence = 0;
  }
}
