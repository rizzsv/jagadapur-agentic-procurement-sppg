import { Module } from '@nestjs/common';

import { ActiveUserGuard } from '../../common/guards/active-user.guard.js';
import { AuthModule } from '../auth/auth.module.js';
import { MockModule } from '../mock/mock.module.js';

import { DemoStreamService } from './demo-stream.service.js';
import { DemoResetController } from './presentation/demo-reset.controller.js';
import { DemoStreamController } from './presentation/demo-stream.controller.js';
import { DemoResetService } from './reset/demo-reset.service.js';

/**
 * The demo fixtures (KAN-23) and the demo reset (KAN-45).
 *
 * Registered only when `DEMO_ENDPOINTS=true` (see `app.module.ts`). Gating by
 * not importing the module is what makes the routes a plain 404 when it is off,
 * instead of ones that answer 403 and thereby confirm they exist.
 */
@Module({
  imports: [AuthModule, MockModule],
  controllers: [DemoStreamController, DemoResetController],
  providers: [DemoStreamService, DemoResetService, ActiveUserGuard],
})
export class DemoModule {}
