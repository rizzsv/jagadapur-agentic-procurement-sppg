import { Body, Controller, Inject, Post } from '@nestjs/common';

import { CreatePaymentRequestSchema, type PaymentResult } from '@dapurjaga/shared';

import { parseRequest } from '../../../common/validation/parse-request.js';
import { PAYMENT_PORT, type PaymentPort } from '../domain/ports.js';

import { Public } from '../../../common/decorators/auth.decorators.js';

/**
 * HTTP skin over `PaymentPort` (BACKEND.md §4). Only when `DEMO_MODE=true`.
 *
 * Takes an amount and three ids. No account number, in or out: that is G4's
 * business, against `Supplier.bankAccountHash` (SECURITY.md §1).
 */
/**
 * Public, and only in the sense that a simulated outside party has no DapurJaga
 * login (SECURITY.md). The real gate is `DEMO_MODE`: without it this controller
 * is not registered at all, so the route is a plain 404 in production rather
 * than a 401 that confirms it exists.
 */
@Public()
@Controller({ path: 'mock/payments', version: '1' })
export class MockPaymentsController {
  public constructor(@Inject(PAYMENT_PORT) private readonly payments: PaymentPort) {}

  @Post()
  public async create(@Body() body: unknown): Promise<PaymentResult> {
    return this.payments.createPayment(parseRequest(CreatePaymentRequestSchema, body));
  }
}
