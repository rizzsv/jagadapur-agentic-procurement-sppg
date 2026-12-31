import { Body, Controller, Get, Inject, Param, Post } from '@nestjs/common';

import {
  ReceivePurchaseOrderRequestSchema,
  ReceiveSupplierClaimRequestSchema,
  RfqRequestSchema,
  type GetOfferingsResult,
  type PurchaseOrderAck,
  type RfqResponse,
  type SupplierClaimAck,
} from '@dapurjaga/shared';

import { parseRequest } from '../../../common/validation/parse-request.js';
import { SUPPLIER_PORTAL_PORT, type SupplierPortalPort } from '../domain/ports.js';

import { Public } from '../../../common/decorators/auth.decorators.js';

/**
 * HTTP skin over `SupplierPortalPort` (BACKEND.md §4). Only when
 * `DEMO_MODE=true`; a 404 otherwise.
 */
/**
 * Public, and only in the sense that a simulated outside party has no DapurJaga
 * login (SECURITY.md). The real gate is `DEMO_MODE`: without it this controller
 * is not registered at all, so the route is a plain 404 in production rather
 * than a 401 that confirms it exists.
 */
@Public()
@Controller({ path: 'mock/supplier-portal', version: '1' })
export class MockSupplierPortalController {
  public constructor(@Inject(SUPPLIER_PORTAL_PORT) private readonly portal: SupplierPortalPort) {}

  @Get('suppliers/:supplierId/offerings')
  public async offerings(@Param('supplierId') supplierId: string): Promise<GetOfferingsResult> {
    return this.portal.getOfferings(supplierId);
  }

  @Post('rfq')
  public async rfq(@Body() body: unknown): Promise<RfqResponse> {
    return this.portal.receiveRfq(parseRequest(RfqRequestSchema, body));
  }

  @Post('purchase-orders')
  public async purchaseOrder(@Body() body: unknown): Promise<PurchaseOrderAck> {
    return this.portal.receivePurchaseOrder(parseRequest(ReceivePurchaseOrderRequestSchema, body));
  }

  @Post('claims')
  public async claim(@Body() body: unknown): Promise<SupplierClaimAck> {
    return this.portal.receiveClaim(parseRequest(ReceiveSupplierClaimRequestSchema, body));
  }
}
