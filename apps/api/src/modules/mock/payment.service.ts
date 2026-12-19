import { Injectable } from '@nestjs/common';

import {
  CreatePaymentRequestSchema,
  PaymentResultSchema,
  type CreatePaymentRequest,
  type PaymentResult,
} from '@dapurjaga/shared';

import { ConfigService } from '../../config/config.service.js';

import { decidePaymentOutcome } from './domain/payment-decision.js';
import type { PaymentPort } from './domain/ports.js';
import { findScenario } from './fixtures/scenarios.js';
import { MockRuntime } from './mock-runtime.js';
import { MockRepository } from './mock.repository.js';

/**
 * The mock payment rail (PRD.md F4).
 *
 * No account number goes in and none comes out. Whether the supplier's account
 * changed is G4's question, answered against `Supplier.bankAccountHash` before
 * anything reaches here (BACKEND.md §6); a rail that also held an account
 * would be a second place it could leak from, for nothing.
 *
 * Idempotent by key, and strictly so: the first answer for a key is the answer
 * forever, failure included. A retry that could flip a failure into a success
 * would make "retry the failed payment" mean "roll again", which is not what a
 * payment rail does.
 */
@Injectable()
export class MockPaymentService implements PaymentPort {
  public constructor(
    private readonly repository: MockRepository,
    private readonly runtime: MockRuntime,
    private readonly config: ConfigService,
  ) {}

  public async createPayment(request: CreatePaymentRequest): Promise<PaymentResult> {
    const parsed = CreatePaymentRequestSchema.parse(request);

    const remembered = this.runtime.state.findPayment(parsed.idempotencyKey);
    if (remembered !== undefined) {
      return remembered;
    }

    const supplier = await this.repository.findActiveSupplierById(parsed.supplierId);
    const decision = decidePaymentOutcome({
      idempotencyKey: parsed.idempotencyKey,
      supplierId: parsed.supplierId,
      scenarioFailureReason:
        supplier === null ? null : (findScenario(supplier.code)?.paymentFailureReason ?? null),
      failureRateBasisPoints: this.config.mockPaymentFailureRateBasisPoints,
    });

    return this.runtime.state.rememberPayment(
      PaymentResultSchema.parse({
        idempotencyKey: parsed.idempotencyKey,
        invoiceId: parsed.invoiceId,
        supplierId: parsed.supplierId,
        amountRupiah: parsed.amountRupiah,
        status: decision.status,
        failureReason: decision.failureReason,
        reference:
          decision.status === 'SUCCESS'
            ? `MOCKPAY-${String(this.runtime.state.nextSequence()).padStart(6, '0')}`
            : null,
        processedAt: this.runtime.now().toISOString(),
      }),
    );
  }
}
