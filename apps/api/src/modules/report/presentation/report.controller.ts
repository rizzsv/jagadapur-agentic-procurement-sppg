import { Controller, Get, Param } from '@nestjs/common';
import type { PeriodReportView } from '@dapurjaga/shared';

import { CurrentUser } from '../../../common/decorators/auth.decorators.js';
import type { AuthenticatedUser } from '../../../common/guards/authenticated-user.js';
import { ReportService } from '../application/report.service.js';

/** The period report (T-51). All three roles may read it, like the dashboard. */
@Controller({ path: 'reports', version: '1' })
export class ReportController {
  public constructor(private readonly reports: ReportService) {}

  @Get(':periodId')
  public async find(
    @CurrentUser() user: AuthenticatedUser,
    @Param('periodId') periodId: string,
  ): Promise<PeriodReportView> {
    return this.reports.find(user.sppgId, periodId);
  }
}
