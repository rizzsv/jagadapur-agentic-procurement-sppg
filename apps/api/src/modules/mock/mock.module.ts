import { Module } from '@nestjs/common';

import { DemoClock } from '../../config/demo-clock.js';
import { RulesModule } from '../rules/rules.module.js';

import {
  MARKETPLACE_PORT,
  MOCK_CLOCK_PORT,
  PAYMENT_PORT,
  SUPPLIER_PORTAL_PORT,
} from './domain/ports.js';
import { MockMarketplaceService } from './marketplace.service.js';
import { MockPriceService } from './mock-price.service.js';
import { MockRuntime } from './mock-runtime.js';
import { MockPaymentService } from './payment.service.js';
import { MockStateStore } from './mock-state.store.js';
import { MockRepository } from './mock.repository.js';
import { MockSupplierPortalService } from './supplier-portal.service.js';

/**
 * The three mock services (T-28).
 *
 * Registered whatever `DEMO_MODE` says, because a tool calls these ports in
 * process and a test must be able to call them too. What `DEMO_MODE` gates is
 * `MockHttpModule`, the HTTP skin over the same implementations
 * (BACKEND.md §2.10).
 */
@Module({
  imports: [RulesModule],
  providers: [
    MockRepository,
    MockStateStore,
    MockRuntime,
    MockPriceService,
    MockMarketplaceService,
    MockSupplierPortalService,
    MockPaymentService,
    // The day the pretend world is on, shared with the dashboard (KAN-45).
    { provide: MOCK_CLOCK_PORT, useExisting: DemoClock },
    { provide: MARKETPLACE_PORT, useExisting: MockMarketplaceService },
    { provide: SUPPLIER_PORTAL_PORT, useExisting: MockSupplierPortalService },
    { provide: PAYMENT_PORT, useExisting: MockPaymentService },
  ],
  exports: [MARKETPLACE_PORT, SUPPLIER_PORTAL_PORT, PAYMENT_PORT, MOCK_CLOCK_PORT, MockStateStore],
})
export class MockModule {}
