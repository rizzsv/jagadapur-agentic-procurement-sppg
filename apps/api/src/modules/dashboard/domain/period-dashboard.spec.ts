import { describe, expect, it } from '@jest/globals';

import {
  buildPeriodDashboard,
  findNextServiceDate,
  type BuildDashboardInput,
  type DashboardMenuDay,
} from './period-dashboard.js';

/** The seeded split: 40% at Rp8.000, 60% at Rp10.000 (DATA.md §2). */
const SEEDED_GROUPS = [
  { groupCode: 'kelompokA', portions: 1_200 },
  { groupCode: 'kelompokB', portions: 1_800 },
];

/** The ten service dates of the active period (`prisma/seed/periods.ts`). */
const SERVICE_DATES = [
  '2027-01-04',
  '2027-01-05',
  '2027-01-06',
  '2027-01-07',
  '2027-01-08',
  '2027-01-11',
  '2027-01-12',
  '2027-01-13',
  '2027-01-14',
  '2027-01-15',
];

const BUDGET_PER_PORTION = { kelompokA: 8_000n, kelompokB: 10_000n };

function menuDay(serviceDate: string, overrides: Partial<DashboardMenuDay> = {}): DashboardMenuDay {
  return { serviceDate, portions: 3_000, portionGroups: SEEDED_GROUPS, ...overrides };
}

function input(overrides: Partial<BuildDashboardInput> = {}): BuildDashboardInput {
  return {
    period: {
      id: 'periode-4',
      sequence: 4,
      status: 'ACTIVE',
      startDate: '2027-01-04',
      endDate: '2027-01-15',
    },
    menuDays: SERVICE_DATES.map((date) => menuDay(date)),
    purchaseOrders: [],
    budgetPerPortionRupiah: BUDGET_PER_PORTION,
    maxPortionsPerDay: 3_000,
    lastRun: null,
    // Midday WIB on 3 January, which is 05:00 UTC: the demo's `DEMO_AS_OF`.
    asOf: new Date('2027-01-03T05:00:00.000Z'),
    ...overrides,
  };
}

describe('buildPeriodDashboard, pagu', () => {
  it('should budget one service date at Rp27.600.000', () => {
    // 1.200 x 8.000 + 1.800 x 10.000. The same arithmetic R5 judges the day by,
    // which is why it is computed from the menu and not read off `Period`.
    const dashboard = buildPeriodDashboard(input({ menuDays: [menuDay('2027-01-04')] }));

    expect(dashboard.budget.budgetTotalRupiah).toBe('27600000');
  });

  it('should budget the whole period at ten times that', () => {
    const dashboard = buildPeriodDashboard(input());

    expect(dashboard.budget.budgetTotalRupiah).toBe('276000000');
  });

  it('should budget from the split, not from an even division of the portions', () => {
    // An even 1.500/1.500 would give Rp27.000.000. The whole point of KAN-19 is
    // that the dashboard and R5 read the same recorded split.
    const dashboard = buildPeriodDashboard(
      input({
        menuDays: [
          menuDay('2027-01-04', {
            portionGroups: [
              { groupCode: 'kelompokA', portions: 1_500 },
              { groupCode: 'kelompokB', portions: 1_500 },
            ],
          }),
        ],
      }),
    );

    expect(dashboard.budget.budgetTotalRupiah).toBe('27000000');
  });

  it('should leave out a day whose split cannot be read', () => {
    // A row written before `portionGroups` existed. Adding zero for it would
    // quietly shrink the period's budget by a day's worth and look like a
    // smaller budget rather than a missing one.
    const dashboard = buildPeriodDashboard(
      input({
        menuDays: [menuDay('2027-01-04'), menuDay('2027-01-05', { portionGroups: null })],
      }),
    );

    expect(dashboard.budget.budgetTotalRupiah).toBe('27600000');
  });

  it('should leave out a day whose split does not add up to its portions', () => {
    const dashboard = buildPeriodDashboard(
      input({
        menuDays: [
          menuDay('2027-01-04', {
            portionGroups: [{ groupCode: 'kelompokA', portions: 1_200 }],
          }),
        ],
      }),
    );

    expect(dashboard.budget.budgetTotalRupiah).toBe('0');
  });

  it('should leave out a day with a group the rule config does not price', () => {
    // Pricing the rest would report an allowance that silently excludes some of
    // the children being fed.
    const dashboard = buildPeriodDashboard(
      input({
        menuDays: [
          menuDay('2027-01-04', {
            portionGroups: [
              { groupCode: 'kelompokA', portions: 1_200 },
              { groupCode: 'kelompokC', portions: 1_800 },
            ],
          }),
        ],
      }),
    );

    expect(dashboard.budget.budgetTotalRupiah).toBe('0');
  });
});

describe('buildPeriodDashboard, committed vs drafted', () => {
  it('should count approved, sent and paid orders as committed', () => {
    const dashboard = buildPeriodDashboard(
      input({
        purchaseOrders: [
          { status: 'APPROVED', totalRupiah: 10_000_000n },
          { status: 'SENT', totalRupiah: 5_000_000n },
          { status: 'PAID', totalRupiah: 1_000_000n },
        ],
      }),
    );

    expect(dashboard.budget.committedRupiah).toBe('16000000');
    expect(dashboard.budget.draftedRupiah).toBe('0');
  });

  it('should keep drafts out of committed and out of remaining', () => {
    // A draft is the agent's proposal that no human approved. Subtracting it
    // would report the kitchen as poorer on the strength of a suggestion.
    const dashboard = buildPeriodDashboard(
      input({ purchaseOrders: [{ status: 'DRAFT', totalRupiah: 25_000_000n }] }),
    );

    expect(dashboard.budget.committedRupiah).toBe('0');
    expect(dashboard.budget.draftedRupiah).toBe('25000000');
    expect(dashboard.budget.remainingRupiah).toBe('276000000');
  });

  it('should count neither cancelled nor pending-approval orders', () => {
    const dashboard = buildPeriodDashboard(
      input({
        purchaseOrders: [
          { status: 'CANCELLED', totalRupiah: 9_000_000n },
          { status: 'PENDING_APPROVAL', totalRupiah: 7_000_000n },
        ],
      }),
    );

    expect(dashboard.budget.committedRupiah).toBe('0');
    expect(dashboard.budget.draftedRupiah).toBe('0');
  });

  it('should subtract only committed money from the budget', () => {
    const dashboard = buildPeriodDashboard(
      input({
        purchaseOrders: [
          { status: 'SENT', totalRupiah: 100_000_000n },
          { status: 'DRAFT', totalRupiah: 50_000_000n },
        ],
      }),
    );

    expect(dashboard.budget.remainingRupiah).toBe('176000000');
  });

  it('should report a negative remaining balance rather than clamping it', () => {
    // The single most important thing this screen can say. A zero here is a
    // number that reassures while being wrong.
    const dashboard = buildPeriodDashboard(
      input({ purchaseOrders: [{ status: 'PAID', totalRupiah: 300_000_000n }] }),
    );

    expect(dashboard.budget.remainingRupiah).toBe('-24000000');
  });

  it('should hold a total far past the float limit exactly', () => {
    // Rupiah are bigint everywhere (BACKEND.md §2.4). This figure is past
    // 2^53, so a `number` anywhere in the path would show up here.
    const dashboard = buildPeriodDashboard(
      input({ purchaseOrders: [{ status: 'PAID', totalRupiah: 9_007_199_254_740_993n }] }),
    );

    expect(dashboard.budget.committedRupiah).toBe('9007199254740993');
  });
});

describe('findNextServiceDate', () => {
  it('should point at 4 January when today is 3 January', () => {
    expect(
      findNextServiceDate(
        SERVICE_DATES.map((date) => menuDay(date)),
        new Date('2027-01-03T05:00:00.000Z'),
      )?.serviceDate,
    ).toBe('2027-01-04');
  });

  it('should skip today and point at the next date', () => {
    // Strictly after: by the morning of a service day its order has been
    // placed, and the screen's job is to say what still needs doing.
    expect(
      findNextServiceDate(
        SERVICE_DATES.map((date) => menuDay(date)),
        new Date('2027-01-04T05:00:00.000Z'),
      )?.serviceDate,
    ).toBe('2027-01-05');
  });

  it('should jump the weekend', () => {
    expect(
      findNextServiceDate(
        SERVICE_DATES.map((date) => menuDay(date)),
        new Date('2027-01-08T05:00:00.000Z'),
      )?.serviceDate,
    ).toBe('2027-01-11');
  });

  it('should return null after the last service date', () => {
    expect(
      findNextServiceDate(
        SERVICE_DATES.map((date) => menuDay(date)),
        new Date('2027-01-16T05:00:00.000Z'),
      ),
    ).toBeNull();
  });

  it('should read today as a WIB day, not as a UTC one', () => {
    // 2027-01-05T00:30 WIB is 2027-01-04T17:30 UTC. Slicing the UTC instant
    // would call today the 4th and offer the 5th — the day already under way.
    expect(
      findNextServiceDate(
        SERVICE_DATES.map((date) => menuDay(date)),
        new Date('2027-01-04T17:30:00.000Z'),
      )?.serviceDate,
    ).toBe('2027-01-06');
  });

  it('should not depend on the order the days arrive in', () => {
    expect(
      findNextServiceDate(
        [...SERVICE_DATES].reverse().map((date) => menuDay(date)),
        new Date('2027-01-03T05:00:00.000Z'),
      )?.serviceDate,
    ).toBe('2027-01-04');
  });
});

describe('buildPeriodDashboard, hari layanan berikutnya', () => {
  it('should report the next date with its split and its own budget', () => {
    const dashboard = buildPeriodDashboard(input());

    expect(dashboard.nextServiceDate).toStrictEqual({
      serviceDate: '2027-01-04',
      portionsTotal: 3_000,
      groups: [
        { groupCode: 'kelompokA', portions: 1_200, budgetPerPortionRupiah: '8000' },
        { groupCode: 'kelompokB', portions: 1_800, budgetPerPortionRupiah: '10000' },
      ],
      budgetRupiah: '27600000',
    });
  });

  it('should report null once the period is cooked out', () => {
    const dashboard = buildPeriodDashboard(input({ asOf: new Date('2027-01-20T05:00:00.000Z') }));

    expect(dashboard.nextServiceDate).toBeNull();
  });

  it('should echo asOf so the panel can say which today produced the figures', () => {
    const dashboard = buildPeriodDashboard(input());

    expect(dashboard.asOf).toBe('2027-01-03T05:00:00.000Z');
  });
});

describe('buildPeriodDashboard, run terakhir', () => {
  it('should report null when the period has never had a run', () => {
    expect(buildPeriodDashboard(input()).lastRun).toBeNull();
  });

  it('should carry the run with the verdict read off the trail', () => {
    const dashboard = buildPeriodDashboard(
      input({
        lastRun: {
          runId: 'run-1',
          status: 'COMPLETED',
          goal: 'Siapkan belanja untuk 2027-01-04.',
          startedAt: new Date('2027-01-03T06:00:00.000Z'),
          finishedAt: new Date('2027-01-03T06:02:00.000Z'),
          complianceVerdict: 'PASS_WITH_WARNINGS',
        },
      }),
    );

    expect(dashboard.lastRun).toStrictEqual({
      runId: 'run-1',
      status: 'COMPLETED',
      goal: 'Siapkan belanja untuk 2027-01-04.',
      startedAt: '2027-01-03T06:00:00.000Z',
      finishedAt: '2027-01-03T06:02:00.000Z',
      complianceVerdict: 'PASS_WITH_WARNINGS',
    });
  });

  it('should report a run still going as unfinished rather than guessing', () => {
    const dashboard = buildPeriodDashboard(
      input({
        lastRun: {
          runId: 'run-2',
          status: 'RUNNING',
          goal: 'Siapkan belanja.',
          startedAt: new Date('2027-01-03T06:00:00.000Z'),
          finishedAt: null,
          complianceVerdict: null,
        },
      }),
    );

    expect(dashboard.lastRun?.finishedAt).toBeNull();
    expect(dashboard.lastRun?.complianceVerdict).toBeNull();
  });
});
