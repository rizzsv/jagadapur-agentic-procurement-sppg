/**
 * The dashboard's arithmetic (T-36), as a pure function.
 *
 * Pure because every figure on this screen is derived and none of it is stored,
 * which makes it exactly the kind of code that is wrong in a way nobody notices:
 * a remaining balance that is off by one service date still looks like money.
 * Here it is tested against the seeded numbers directly, with no database and
 * no clock of its own (BACKEND.md §2.2).
 *
 * Three decisions are worth stating because the screen reads differently if
 * they are reversed:
 *
 *  - **The budget is computed from the menu, not read off `Period`.**
 *    `Period.ingredientBudgetRupiah` exists and holds the same figure today,
 *    but it is a number somebody typed. Summing (group portions x budget per
 *    portion) over the service dates is the same arithmetic R5 judges each day
 *    by, so the dashboard and the rule can never disagree about what the
 *    kitchen is allowed to spend.
 *
 *  - **Drafts are shown beside committed money, never inside it.** A draft is
 *    the agent's proposal that no human has approved. Subtracting it from the
 *    remaining balance would report a kitchen as poorer than it is on the
 *    strength of a suggestion, and the one number a finance supervisor acts on
 *    would be the one that moved for a reason nobody authorised.
 *
 *  - **`remaining` may be negative and is reported as such.** Clamping it at
 *    zero would turn the single most important thing this screen can say into
 *    a number that reassures while being wrong.
 */

import {
  parsePortionGroups,
  PortionGroupsError,
  serializeRupiah,
  type AgentRunStatus,
  type PeriodDashboard,
  type PeriodStatus,
  type PortionGroupEntry,
} from '@dapurjaga/shared';

import { wibDateOf } from './wib.js';

/** The statuses that count as money the kitchen has committed. */
export const COMMITTED_PO_STATUSES = [
  'APPROVED',
  'SENT',
  'PARTIALLY_RECEIVED',
  'RECEIVED',
  'CLOSED_SHORT',
  'INVOICED',
  'MATCHED',
  'PAID',
] as const;

/**
 * Statuses in neither figure, listed so the gap is deliberate rather than
 * forgotten: `PENDING_APPROVAL` is awaiting a human and is not yet committed,
 * and `CANCELLED` was never spent. Nothing creates either today — approvals are
 * T-38 — so this is a decision recorded ahead of the code that needs it.
 */
export const UNCOUNTED_PO_STATUSES = ['PENDING_APPROVAL', 'CANCELLED'] as const;

export interface DashboardMenuDay {
  /** `YYYY-MM-DD`, as the service date is a calendar day and not an instant. */
  readonly serviceDate: string;
  readonly portions: number;
  /** `MenuPlan.portionGroups`, still unvalidated. */
  readonly portionGroups: unknown;
}

export interface DashboardPurchaseOrder {
  readonly status: string;
  readonly totalRupiah: bigint;
}

export interface DashboardPeriodRow {
  readonly id: string;
  readonly sequence: number;
  readonly status: PeriodStatus;
  readonly startDate: string;
  readonly endDate: string;
}

export interface DashboardLastRunRow {
  readonly runId: string;
  readonly status: AgentRunStatus;
  readonly goal: string;
  readonly startedAt: Date;
  readonly finishedAt: Date | null;
  readonly complianceVerdict: string | null;
}

export interface BuildDashboardInput {
  readonly period: DashboardPeriodRow;
  /** R10's ceiling, which the split of every day is checked against. */
  readonly maxPortionsPerDay: number;
  readonly menuDays: readonly DashboardMenuDay[];
  readonly purchaseOrders: readonly DashboardPurchaseOrder[];
  readonly budgetPerPortionRupiah: Readonly<Record<string, bigint>>;
  readonly lastRun: DashboardLastRunRow | null;
  readonly asOf: Date;
}

/**
 * One date's allowance, or null when its split cannot be read.
 *
 * Null rather than zero, and the caller leaves that date out of the period
 * total rather than adding nothing to it. The difference shows up the moment a
 * menu row predates `portionGroups`: a zero would quietly shrink the period's
 * budget by one day's worth, while leaving it out is at least an omission a
 * reader can notice against the service-date count.
 */
function budgetForDay(
  day: DashboardMenuDay,
  budgetPerPortionRupiah: Readonly<Record<string, bigint>>,
  maxPortionsPerDay: number,
): { groups: readonly PortionGroupEntry[]; budgetRupiah: bigint } | null {
  let groups: readonly PortionGroupEntry[];
  try {
    groups = parsePortionGroups(day.portionGroups, {
      portions: day.portions,
      maxPortionsPerDay,
    });
  } catch (error) {
    if (error instanceof PortionGroupsError) {
      return null;
    }
    throw error;
  }

  let budgetRupiah = 0n;
  for (const group of groups) {
    const perPortion = budgetPerPortionRupiah[group.groupCode];
    if (perPortion === undefined) {
      // A group the active RuleConfig does not price. Refusing the whole day is
      // the honest answer: pricing the rest would report an allowance that
      // silently excludes some of the children being fed.
      return null;
    }
    budgetRupiah += perPortion * BigInt(group.portions);
  }
  return { groups, budgetRupiah };
}

/**
 * What the menu allows a period to spend on ingredients.
 *
 * Exported for the period report (T-51), so the figure signed at G5 is the one
 * this screen showed.
 */
export function periodBudgetRupiah(
  input: Pick<BuildDashboardInput, 'menuDays' | 'budgetPerPortionRupiah' | 'maxPortionsPerDay'>,
): bigint {
  const { menuDays, budgetPerPortionRupiah, maxPortionsPerDay } = input;
  return menuDays.reduce(
    (total, day) =>
      total + (budgetForDay(day, budgetPerPortionRupiah, maxPortionsPerDay)?.budgetRupiah ?? 0n),
    0n,
  );
}

/**
 * The first service date strictly after `asOf`.
 *
 * Strictly after, so a dashboard opened on the morning of a service day points
 * at tomorrow: by then today's order has been placed, and the screen's job is
 * to say what still needs doing.
 *
 * The comparison is between calendar days in **WIB**, which is what a service
 * date is. Slicing the UTC instant instead would be wrong for seven hours of
 * every Indonesian day: at 06:00 Jakarta time the UTC date is still yesterday,
 * so a dashboard opened over breakfast on a service day would offer that same
 * day as "next". String comparison of `YYYY-MM-DD` is exact once both sides are
 * the same calendar.
 */
export function findNextServiceDate(
  menuDays: readonly DashboardMenuDay[],
  asOf: Date,
): DashboardMenuDay | null {
  const today = wibDateOf(asOf);
  const upcoming = menuDays
    .filter((day) => day.serviceDate > today)
    .sort((left, right) => left.serviceDate.localeCompare(right.serviceDate));
  return upcoming[0] ?? null;
}

export function buildPeriodDashboard(input: BuildDashboardInput): PeriodDashboard {
  const {
    period,
    menuDays,
    purchaseOrders,
    budgetPerPortionRupiah,
    maxPortionsPerDay,
    lastRun,
    asOf,
  } = input;

  const budgetTotalRupiah = periodBudgetRupiah(input);

  const committed = new Set<string>(COMMITTED_PO_STATUSES);
  let committedRupiah = 0n;
  let draftedRupiah = 0n;
  for (const order of purchaseOrders) {
    if (committed.has(order.status)) {
      committedRupiah += order.totalRupiah;
    } else if (order.status === 'DRAFT') {
      draftedRupiah += order.totalRupiah;
    }
  }

  const nextDay = findNextServiceDate(menuDays, asOf);
  const nextBudget =
    nextDay === null ? null : budgetForDay(nextDay, budgetPerPortionRupiah, maxPortionsPerDay);

  return {
    periodId: period.id,
    sequence: period.sequence,
    status: period.status,
    startDate: period.startDate,
    endDate: period.endDate,
    asOf: asOf.toISOString(),
    nextServiceDate:
      nextDay === null || nextBudget === null
        ? null
        : {
            serviceDate: nextDay.serviceDate,
            portionsTotal: nextDay.portions,
            groups: nextBudget.groups.map((group) => ({
              groupCode: group.groupCode,
              portions: group.portions,
              budgetPerPortionRupiah: serializeRupiah(
                budgetPerPortionRupiah[group.groupCode] ?? 0n,
              ),
            })),
            budgetRupiah: serializeRupiah(nextBudget.budgetRupiah),
          },
    budget: {
      budgetTotalRupiah: serializeRupiah(budgetTotalRupiah),
      committedRupiah: serializeRupiah(committedRupiah),
      draftedRupiah: serializeRupiah(draftedRupiah),
      // Not clamped. A kitchen that has over-committed must see that.
      remainingRupiah: (budgetTotalRupiah - committedRupiah).toString(),
    },
    lastRun:
      lastRun === null
        ? null
        : {
            runId: lastRun.runId,
            status: lastRun.status,
            goal: lastRun.goal,
            startedAt: lastRun.startedAt.toISOString(),
            finishedAt: lastRun.finishedAt?.toISOString() ?? null,
            complianceVerdict: lastRun.complianceVerdict,
          },
  };
}
