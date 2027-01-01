import { Injectable, NotFoundException } from '@nestjs/common';
import { PeriodReportViewSchema, type PeriodReportView } from '@dapurjaga/shared';

import { DemoClock } from '../../../config/demo-clock.js';
import { RulesService } from '../../rules/rules.service.js';
import { PeriodReportRepository } from '../infrastructure/period-report.repository.js';

/**
 * `GET /reports/:periodId` (T-51).
 *
 * An open period is computed on every read. A locked one is the snapshot that
 * was signed, so what is printed is what the Kepala SPPG approved.
 */
@Injectable()
export class ReportService {
  public constructor(
    private readonly reports: PeriodReportRepository,
    private readonly rules: RulesService,
    private readonly clock: DemoClock,
  ) {}

  public async find(sppgId: string, periodId: string): Promise<PeriodReportView> {
    const lock = await this.reports.findLock(sppgId, periodId);
    const signed =
      lock === null || lock.lockedAt === null ? null : await this.reports.findSigned(periodId);
    const report = signed ?? (await this.compute(sppgId, periodId));
    if (lock === null || report === null) {
      throw new NotFoundException({
        error: { code: 'PERIOD_NOT_FOUND', message: `Periode ${periodId} tidak ada`, details: {} },
      });
    }
    return PeriodReportViewSchema.parse({
      ...report,
      lockedAt: lock.lockedAt?.toISOString() ?? null,
      lockedBy: lock.lockedBy,
    });
  }

  private async compute(
    sppgId: string,
    periodId: string,
  ): ReturnType<PeriodReportRepository['read']> {
    const { version } = await this.rules.getActive(this.clock.now());
    return this.reports.read({ sppgId, periodId, ruleConfigVersion: version });
  }
}
