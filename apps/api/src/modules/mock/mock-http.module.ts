import { Module } from '@nestjs/common';

import { MockMarketplaceController } from './http/marketplace.controller.js';
import { MockPaymentsController } from './http/payments.controller.js';
import { MockSupplierPortalController } from './http/supplier-portal.controller.js';
import { MockModule } from './mock.module.js';

/**
 * The `/mock/*` routes, and only them (BACKEND.md §2.10).
 *
 * `AppModule` imports this module only when `DEMO_MODE=true`. Not imported
 * means not registered, which means a plain 404 — rather than a guard that
 * answers 403 and thereby confirms the route exists. The ports themselves stay
 * registered either way, because the tools call them in process.
 */
@Module({
  imports: [MockModule],
  controllers: [MockMarketplaceController, MockSupplierPortalController, MockPaymentsController],
})
export class MockHttpModule {}
