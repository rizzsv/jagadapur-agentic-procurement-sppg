import { Injectable } from '@nestjs/common';
import {
  draftPeriodReportTool,
  lockPeriodTool,
  type DraftPeriodReportResult,
  type LockPeriodArgs,
  type LockPeriodResult,
} from '@dapurjaga/shared';

import { assertPeriodWritable } from '../../../common/period/period-lock.js';
import { AuditService } from '../../audit/application/audit.service.js';
import type { ToolContext } from '../../tools/domain/context.js';
import { ToolError } from '../../tools/domain/errors.js';
import { defineTool, type ToolRegistryEntry } from '../../tools/tool-registry.js';
import { requireToolTransaction } from '../../tools/tool-transaction.js';
import { describeOpenItems, isPeriodOver } from '../domain/period-report.js';
import { wrapReportTexts } from '../domain/report-texts.js';
import { PeriodReportRepository } from '../infrastructure/period-report.repository.js';

/**
 * `draft_period_report` and `lock_period` (T-51, AI_AGENT.md §3).
 *
 * Both are about the run's own period, which the server chose. The first writes
 * only the trail. The second is gated by G5 and runs in the gate's transaction.
 */
@Injectable()
export class ReportToolsService {
  public constructor(
    private readonly reports: PeriodReportRepository,
    private readonly audit: AuditService,
  ) {}

  public getRegistry(): readonly ToolRegistryEntry[] {
    return [
      defineTool({
        tool: draftPeriodReportTool,
        toolClass: 'internal',
        phases: ['CLOSE'],
        handler: async (_args, ctx) => this.draft(ctx),
      }),
      defineTool({
        tool: lockPeriodTool,
        toolClass: 'external',
        phases: ['CLOSE'],
        handler: async (args, ctx) => this.lock(args, ctx),
      }),
    ];
  }

  private async draft(ctx: ToolContext): Promise<DraftPeriodReportResult> {
    const { sppgId, periodId, ruleConfigVersion, runId } = ctx;
    return this.reports.inTransaction(async (tx) => {
      await assertPeriodWritable(tx, periodId);
      const report = await this.reports.read({ sppgId, periodId, ruleConfigVersion }, tx);
      if (report === null) {
        throw new ToolError('PERIOD_NOT_FOUND', 'Periode run ini tidak ada.');
      }
      if (!isPeriodOver(report.endDate, ctx.asOf)) {
        throw new ToolError(
          'PERIOD_NOT_CLOSABLE',
          `Periode ${String(report.periodSequence)} belum berakhir. Hari terakhirnya ${report.endDate}.`,
        );
      }
      const figures = {
        paguRupiah: report.paguRupiah,
        committedRupiah: report.committedRupiah,
        invoicedRupiah: report.invoicedRupiah,
        claimedRupiah: report.claimedRupiah,
        realisasiRupiah: report.realisasiRupiah,
        carryOutRupiah: report.carryOutRupiah,
        overspendRupiah: report.overspendRupiah,
        exceptionCount: report.exceptions.length,
      };
      await this.audit.record(tx, {
        ...agentEvent({ sppgId, periodId, runId }, this.audit.now()),
        action: 'PERIOD_REPORT_DRAFTED',
        afterHash: report.reportHash,
        data: {
          periodId,
          reportHash: report.reportHash,
          ...figures,
          openItemCount: report.openItems.length,
        },
      });
      return {
        periodSequence: report.periodSequence,
        startDate: report.startDate,
        endDate: report.endDate,
        ...figures,
        openItems: report.openItems,
        reportHash: report.reportHash,
        outsideTexts: wrapReportTexts(report),
      };
    });
  }

  /**
   * The gate has already locked the period's row, rebuilt the report and found
   * the hash that was signed, in this same transaction.
   */
  private async lock({ approvalId }: LockPeriodArgs, ctx: ToolContext): Promise<LockPeriodResult> {
    const tx = requireToolTransaction(ctx);
    const { report, approverId } = await this.reports.findApproved(tx, approvalId);
    if (report.openItems.length > 0) {
      throw new ToolError(
        'PERIOD_NOT_CLOSABLE',
        `Masih ada pekerjaan terbuka: ${describeOpenItems(report.openItems)}.`,
      );
    }
    if (approverId === null || report.periodId !== ctx.periodId) {
      throw new ToolError('APPROVAL_REQUIRED', 'Persetujuan G5 ini bukan untuk periode run ini.');
    }
    const lockedAt = this.audit.now();
    await this.reports.lock(tx, { report, approverId, lockedAt });
    await this.audit.record(tx, {
      ...agentEvent(ctx, lockedAt),
      action: 'PERIOD_LOCKED',
      afterHash: report.reportHash,
      data: {
        periodId: report.periodId,
        approvalId,
        lockedById: approverId,
        carryOutRupiah: report.carryOutRupiah,
        reportHash: report.reportHash,
      },
    });
    return {
      status: 'LOCKED',
      periodSequence: report.periodSequence,
      lockedAt: lockedAt.toISOString(),
      realisasiRupiah: report.realisasiRupiah,
      carryOutRupiah: report.carryOutRupiah,
      exceptionCount: report.exceptions.length,
      reportHash: report.reportHash,
    };
  }
}

function agentEvent(
  { sppgId, periodId, runId }: Pick<ToolContext, 'sppgId' | 'periodId' | 'runId'>,
  occurredAt: Date,
) {
  return {
    sppgId,
    occurredAt,
    actorType: 'AGENT' as const,
    actorId: null,
    actorRole: null,
    entityType: 'Period',
    entityId: periodId,
    runId,
    stepId: null,
    beforeHash: null,
  };
}
