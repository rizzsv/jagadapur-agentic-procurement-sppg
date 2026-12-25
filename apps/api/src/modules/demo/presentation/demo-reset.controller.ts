import { Controller, HttpCode, HttpStatus, Post, UseGuards } from '@nestjs/common';

import { Roles } from '../../../common/decorators/auth.decorators.js';
import { ActiveUserGuard } from '../../../common/guards/active-user.guard.js';
import { DemoResetService } from '../reset/demo-reset.service.js';
import type { DemoResetResult } from '../reset/reset-demo.js';

/**
 * `POST /demo/reset` (KAN-45, BACKEND.md §4).
 *
 * For `KEPALA_SPPG`, the role that already answers for the kitchen: ADR-006 has
 * three demo accounts and none of them is an administrator. That is a small
 * fence, since anybody may sign in as any of the three. The real one is that
 * the route does not exist unless `DEMO_ENDPOINTS=true` (SECURITY.md).
 */
@Controller({ path: 'demo', version: '1' })
export class DemoResetController {
  public constructor(private readonly demo: DemoResetService) {}

  @Roles('KEPALA_SPPG')
  @UseGuards(ActiveUserGuard)
  @HttpCode(HttpStatus.OK)
  @Post('reset')
  public async reset(): Promise<DemoResetResult> {
    return this.demo.reset();
  }
}
