/**
 * The period dashboard (T-36, BACKEND.md §4).
 *
 * The service fetches and the domain computes. Everything the screen shows is
 * derived, so the arithmetic lives in `domain/period-dashboard.ts` where it is
 * unit-tested against the seeded figures without a database (BACKEND.md §2.2);
 * what is left here is which rows to read and which kitchen to read them for.
 *
 * The kitchen always comes from the token. `GET /periods/:id/dashboard` filters
 * on it in the query rather than checking it afterwards, so "not yours" and
 * "does not exist" are the same 404 and neither confirms the other.
 */

import { Injectable, NotFoundException } from '@nestjs/common';
import { PeriodDashboardSchema, type PeriodDashboard } from '@dapurjaga/shared';

import { RulesService } from '../rules/rules.service.js';

import { DashboardClock } from './dashboard.clock.js';
import { DashboardRepository } from './dashboard.repository.js';
import { buildPeriodDashboard, type DashboardPeriodRow } from './domain/period-dashboard.js';

@Injectable()
export class DashboardService {
  public constructor(
    private readonly repository: DashboardRepository,
    private readonly rules: RulesService,
    private readonly clock: DashboardClock,
  ) {}

  public async activePeriod(sppgId: string): Promise<PeriodDashboard> {
    const period = await this.repository.findActivePeriod(sppgId);
    if (period === null) {
      throw new NotFoundException({
        error: {
          code: 'ACTIVE_PERIOD_NOT_FOUND',
          message: 'Tidak ada periode aktif untuk dapur ini',
          details: {},
        },
      });
    }
    return this.build(sppgId, period);
  }

  public async byId(sppgId: string, periodId: string): Promise<PeriodDashboard> {
    const period = await this.repository.findPeriodById(sppgId, periodId);
    if (period === null) {
      throw new NotFoundException({
        error: { code: 'PERIOD_NOT_FOUND', message: `Periode ${periodId} tidak ada`, details: {} },
      });
    }
    return this.build(sppgId, period);
  }

  private async build(sppgId: string, period: DashboardPeriodRow): Promise<PeriodDashboard> {
    const asOf = this.clock.now();

    // The rule config is resolved at `asOf` like everything else, so a
    // dashboard rendered with `DEMO_AS_OF` set is judged by the version that
    // was in force on that day rather than today's (ADR-008).
    const [rules, menuDays, purchaseOrders, lastRun] = await Promise.all([
      this.rules.getActive(asOf),
      this.repository.findMenuDays(period.id),
      this.repository.findPurchaseOrders(period.id),
      this.repository.findLastRun(sppgId, period.id),
    ]);

    return PeriodDashboardSchema.parse(
      buildPeriodDashboard({
        period,
        menuDays,
        purchaseOrders,
        budgetPerPortionRupiah: rules.params.ingredientBudgetPerPortion,
        maxPortionsPerDay: rules.params.maxPortionsPerDay,
        lastRun,
        asOf,
      }),
    );
  }
}
