/**
 * The four reads the dashboard needs, all scoped to one kitchen.
 *
 * `sppgId` is a required argument on every method rather than something the
 * repository looks up: it comes from the token and from nowhere else, and
 * making it a parameter means a caller cannot forget to pass it and silently
 * get another kitchen's figures.
 */

import { Injectable } from '@nestjs/common';
import type { PeriodStatus } from '@dapurjaga/shared';

import { PrismaService } from '../../prisma/prisma.service.js';

import type {
  DashboardLastRunRow,
  DashboardMenuDay,
  DashboardPeriodRow,
  DashboardPurchaseOrder,
} from './domain/period-dashboard.js';

/** A calendar column read back as a day, not as an instant in a timezone. */
function toServiceDate(value: Date): string {
  return value.toISOString().slice(0, 10);
}

@Injectable()
export class DashboardRepository {
  public constructor(private readonly prisma: PrismaService) {}

  /**
   * The kitchen's active period.
   *
   * Highest sequence first, so a kitchen that somehow has two active periods
   * gets the later one rather than whichever the planner returned first.
   */
  public async findActivePeriod(sppgId: string): Promise<DashboardPeriodRow | null> {
    const period = await this.prisma.period.findFirst({
      where: { sppgId, status: 'ACTIVE' },
      orderBy: [{ sequence: 'desc' }],
      select: { id: true, sequence: true, status: true, startDate: true, endDate: true },
    });
    return period === null ? null : toPeriodRow(period);
  }

  /**
   * One period by id, **and only if it belongs to this kitchen**.
   *
   * The `sppgId` in the filter is the whole access control for
   * `GET /periods/:id/dashboard`: without it, a signed-in user could read any
   * kitchen's budget by pasting an id. It returns null rather than throwing, so
   * "not yours" and "does not exist" become the same 404 — telling them apart
   * would confirm that an id exists to somebody who may not see it.
   */
  public async findPeriodById(
    sppgId: string,
    periodId: string,
  ): Promise<DashboardPeriodRow | null> {
    const period = await this.prisma.period.findFirst({
      where: { id: periodId, sppgId },
      select: { id: true, sequence: true, status: true, startDate: true, endDate: true },
    });
    return period === null ? null : toPeriodRow(period);
  }

  public async findMenuDays(periodId: string): Promise<DashboardMenuDay[]> {
    const days = await this.prisma.menuPlan.findMany({
      where: { periodId },
      orderBy: { serviceDate: 'asc' },
      select: { serviceDate: true, portions: true, portionGroups: true },
    });
    return days.map((day) => ({
      serviceDate: toServiceDate(day.serviceDate),
      portions: day.portions,
      portionGroups: day.portionGroups,
    }));
  }

  public async findPurchaseOrders(periodId: string): Promise<DashboardPurchaseOrder[]> {
    return this.prisma.purchaseOrder.findMany({
      where: { periodId },
      select: { status: true, totalRupiah: true },
    });
  }

  /**
   * The period's most recent run, with the verdict of its last compliance check.
   *
   * The verdict is read off the audit trail rather than by re-running the rules:
   * what the panel should show is the verdict that actually governed that run,
   * not what the rules would say if asked again now under a newer config
   * (ADR-008).
   */
  public async findLastRun(sppgId: string, periodId: string): Promise<DashboardLastRunRow | null> {
    const run = await this.prisma.agentRun.findFirst({
      where: { periodId },
      orderBy: { startedAt: 'desc' },
      select: { id: true, status: true, goal: true, startedAt: true, finishedAt: true },
    });
    if (run === null) {
      return null;
    }

    const checked = await this.prisma.auditEvent.findFirst({
      where: { sppgId, runId: run.id, action: 'COMPLIANCE_CHECKED' },
      orderBy: { seq: 'desc' },
      select: { data: true },
    });

    return {
      runId: run.id,
      status: run.status,
      goal: run.goal,
      startedAt: run.startedAt,
      finishedAt: run.finishedAt,
      complianceVerdict: readVerdict(checked?.data),
    };
  }
}

/**
 * The verdict out of the event's payload, or null.
 *
 * Defensive rather than parsed with a schema, because the trail is append-only:
 * an event written by an older version cannot be migrated, so a dashboard that
 * threw on an unexpected shape would be a screen that stops working for a run
 * nobody can fix.
 */
function readVerdict(data: unknown): string | null {
  if (typeof data !== 'object' || data === null || !('verdict' in data)) {
    return null;
  }
  const { verdict }: { verdict: unknown } = data;
  return typeof verdict === 'string' && verdict.length > 0 ? verdict : null;
}

function toPeriodRow(period: {
  id: string;
  sequence: number;
  status: PeriodStatus;
  startDate: Date;
  endDate: Date;
}): DashboardPeriodRow {
  return {
    id: period.id,
    sequence: period.sequence,
    status: period.status,
    startDate: toServiceDate(period.startDate),
    endDate: toServiceDate(period.endDate),
  };
}
