import { Module } from '@nestjs/common';

import { PrismaModule } from '../../prisma/prisma.module.js';
import { AuditModule } from '../audit/audit.module.js';
import { RulesModule } from '../rules/rules.module.js';

import { ReportToolsService } from './application/report-tools.service.js';
import { ReportService } from './application/report.service.js';
import { PeriodReportRepository } from './infrastructure/period-report.repository.js';
import { ReportController } from './presentation/report.controller.js';

/**
 * The period report and its lock (T-51).
 *
 * `ApprovalModule` and `ToolsModule` import this one, never the other way round:
 * from both only plain files are taken.
 */
@Module({
  imports: [PrismaModule, AuditModule, RulesModule],
  controllers: [ReportController],
  providers: [PeriodReportRepository, ReportService, ReportToolsService],
  exports: [PeriodReportRepository, ReportToolsService],
})
export class ReportModule {}
