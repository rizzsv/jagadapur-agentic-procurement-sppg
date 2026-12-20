import { Controller, Get, Param } from '@nestjs/common';
import type { PeriodDashboard } from '@dapurjaga/shared';

import { CurrentUser } from '../../../common/decorators/auth.decorators.js';
import type { AuthenticatedUser } from '../../../common/guards/authenticated-user.js';
import { DashboardService } from '../dashboard.service.js';

/**
 * The landing screen's data (T-36, BACKEND.md §4).
 *
 * No `@Roles()`: all three roles may read. A Mitra cannot start a run, but
 * hiding from them what the kitchen is allowed to spend would make the figures
 * a thing only the people who set them can check.
 *
 * `active` is declared before `:id` because Nest matches in declaration order
 * and `active` would otherwise be swallowed as a period id — producing a 404
 * for the route the panel calls on first paint, which is the kind of bug that
 * looks like a database problem.
 */
@Controller({ path: 'periods', version: '1' })
export class DashboardController {
  public constructor(private readonly dashboard: DashboardService) {}

  @Get('active/dashboard')
  public async active(@CurrentUser() user: AuthenticatedUser): Promise<PeriodDashboard> {
    return this.dashboard.activePeriod(user.sppgId);
  }

  @Get(':id/dashboard')
  public async byId(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
  ): Promise<PeriodDashboard> {
    return this.dashboard.byId(user.sppgId, id);
  }
}
