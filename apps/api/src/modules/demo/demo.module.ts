import { Module } from '@nestjs/common';

import { DemoStreamService } from './demo-stream.service.js';
import { DemoStreamController } from './presentation/demo-stream.controller.js';

/**
 * The demo fixtures (KAN-23).
 *
 * Registered only when `DEMO_ENDPOINTS=true` (see `app.module.ts`). Gating by
 * not importing the module is what makes the route a plain 404 when it is off,
 * instead of one that answers 403 and thereby confirms it exists.
 */
@Module({
  controllers: [DemoStreamController],
  providers: [DemoStreamService],
})
export class DemoModule {}
