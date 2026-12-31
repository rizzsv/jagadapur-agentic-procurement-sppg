/**
 * The three ports the rest of the application talks to (ARCHITECTURE.md §3).
 *
 * A tool and, later, the executor call these in process. They never make an
 * HTTP request to this same service: a backend calling its own route would add
 * a network hop, a second failure mode and a serialisation round trip to buy
 * nothing. The `/mock/*` controllers wrap these same implementations so a judge
 * can poke them with curl (BACKEND.md §4).
 *
 * Interfaces only. The implementations live in the module beside this file, and
 * a test can satisfy a port with an object literal.
 */

import type {
  CreatePaymentRequest,
  GetOfferingsResult,
  PaymentResult,
  PurchaseOrderAck,
  ReceivePurchaseOrderRequest,
  ReceiveSupplierClaimRequest,
  RfqRequest,
  RfqResponse,
  SearchListingsRequest,
  SearchListingsResult,
  SupplierClaimAck,
} from '@dapurjaga/shared';

/** The mock marketplace: what a commodity costs on the open market today. */
export interface MarketplacePort {
  searchListings(request: SearchListingsRequest): Promise<SearchListingsResult>;
}

export interface SellersRequest {
  supplierIds: readonly string[];
  ingredientCodes: readonly string[];
}

/** The mock supplier portal: offerings, RFQ answers, orders and claims taken in. */
export interface SupplierPortalPort {
  getOfferings(supplierId: string): Promise<GetOfferingsResult>;
  /** Which of these suppliers sell each of these commodities, without prices. */
  findSellers(request: SellersRequest): Promise<Map<string, string[]>>;
  receiveRfq(request: RfqRequest): Promise<RfqResponse>;
  receivePurchaseOrder(request: ReceivePurchaseOrderRequest): Promise<PurchaseOrderAck>;
  receiveClaim(request: ReceiveSupplierClaimRequest): Promise<SupplierClaimAck>;
}

/** The mock payment rail. No bank account crosses this boundary. */
export interface PaymentPort {
  createPayment(request: CreatePaymentRequest): Promise<PaymentResult>;
}

/**
 * The clock the mocks stamp their answers with.
 *
 * Injected rather than read, so a determinism test can pin it: `acknowledgedAt`
 * and `processedAt` are part of the answer, and an answer that differs by a
 * millisecond is a different answer (AI_AGENT.md §8).
 */
export interface MockClockPort {
  now(): Date;
}

/**
 * Injection tokens. Strings rather than classes: the whole point of a port is
 * that the consumer does not name the implementation.
 */
export const MARKETPLACE_PORT = 'MARKETPLACE_PORT';
export const SUPPLIER_PORTAL_PORT = 'SUPPLIER_PORTAL_PORT';
export const PAYMENT_PORT = 'PAYMENT_PORT';
export const MOCK_CLOCK_PORT = 'MOCK_CLOCK_PORT';
