/**
 * The two procurement periods (T-23).
 *
 * Two are needed, not one. The changed-bank-account scenario (G4) compares the
 * hash snapshotted on a `Payment` with the supplier's hash now, so there has to
 * be a period that already paid somebody; and the 8 kg chicken shortfall (G3,
 * R7) needs a receipt and an invoice that already exist. Neither can sit in the
 * period the agent is about to plan.
 *
 * The active period holds no *draft* purchase orders: drafting those is
 * `create_po_drafts` (T-31/T-32), and a seed that pre-empted it would make the
 * demo prove nothing. It does hold three delivered ones for G4 to pay (T-43), and
 * eight whose bills are still to be matched (T-50).
 */

import type { PeriodStatus, Prisma } from '../generated/prisma/client.js';

/**
 * Rp8.000 for 40% of portions and Rp10.000 for the other 60% (DATA.md §4), at
 * 3.000 portions over 10 service days:
 *   (1.200 x 8.000) + (1.800 x 10.000) = 27.600.000 per day
 *   27.600.000 x 10                    = 276.000.000 per period
 *
 * Computed here as bigint rupiah rather than written as a literal, so the
 * arithmetic is visible and a changed portion split cannot silently disagree
 * with the budget.
 */
export const PORTIONS_GROUP_A = 1200n;
export const PORTIONS_GROUP_B = 1800n;
export const SERVICE_DAYS = 10n;
const BUDGET_GROUP_A = 8000n;
const BUDGET_GROUP_B = 10000n;

export const INGREDIENT_BUDGET_RUPIAH =
  (PORTIONS_GROUP_A * BUDGET_GROUP_A + PORTIONS_GROUP_B * BUDGET_GROUP_B) * SERVICE_DAYS;

/** Service dates of the active period: two working weeks from 4 Jan 2027. */
export const ACTIVE_SERVICE_DATES: readonly string[] = [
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

/** Service dates of the period before it: two working weeks from 14 Dec 2026. */
export const PREVIOUS_SERVICE_DATES: readonly string[] = [
  '2026-12-14',
  '2026-12-15',
  '2026-12-16',
  '2026-12-17',
  '2026-12-18',
  '2026-12-21',
  '2026-12-22',
  '2026-12-23',
  '2026-12-24',
  '2026-12-25',
];

interface PeriodSeed {
  readonly sequence: number;
  readonly startDate: string;
  readonly endDate: string;
  readonly status: PeriodStatus;
  readonly ingredientBudgetRupiah: bigint;
  readonly carryInRupiah: bigint;
}

/** Sequence is the natural key, together with the kitchen. */
export const PREVIOUS_PERIOD_SEQUENCE = 3;
export const ACTIVE_PERIOD_SEQUENCE = 4;

const PERIODS: readonly PeriodSeed[] = [
  {
    sequence: PREVIOUS_PERIOD_SEQUENCE,
    startDate: '2026-12-14',
    endDate: '2026-12-25',
    // Over but still open, because G5 is what closes it (T-51). The active period
    // is the latest one, so a new run still works on the one after.
    status: 'ACTIVE',
    ingredientBudgetRupiah: INGREDIENT_BUDGET_RUPIAH,
    carryInRupiah: 0n,
  },
  {
    sequence: ACTIVE_PERIOD_SEQUENCE,
    startDate: '2027-01-04',
    endDate: '2027-01-15',
    status: 'ACTIVE',
    // What the period before did not spend. A round figure on purpose: the
    // carry-over arithmetic of R8 is tested against its own fixtures, and a
    // seeded remainder that happened to equal the budget would hide a sign
    // error rather than expose one.
    carryInRupiah: 4_000_000n,
    ingredientBudgetRupiah: INGREDIENT_BUDGET_RUPIAH,
  },
];

/** Midnight UTC of a calendar date, which is how `@db.Date` columns are read. */
export function utcDate(isoDate: string): Date {
  return new Date(`${isoDate}T00:00:00.000Z`);
}

export interface SeededPeriods {
  readonly previousPeriodId: string;
  readonly activePeriodId: string;
}

export async function seedPeriods(
  prisma: Prisma.TransactionClient,
  sppgId: string,
): Promise<SeededPeriods> {
  const idBySequence = new Map<number, string>();
  for (const period of PERIODS) {
    const data = {
      startDate: utcDate(period.startDate),
      endDate: utcDate(period.endDate),
      status: period.status,
      ingredientBudgetRupiah: period.ingredientBudgetRupiah,
      carryInRupiah: period.carryInRupiah,
      // Written out so a reset also reopens a period that G5 has locked.
      carryOutRupiah: 0n,
      lockedAt: null,
      lockedById: null,
    };
    const row = await prisma.period.upsert({
      where: { sppgId_sequence: { sppgId, sequence: period.sequence } },
      create: { sppgId, sequence: period.sequence, ...data },
      update: data,
      select: { id: true },
    });
    idBySequence.set(period.sequence, row.id);
  }

  const previousPeriodId = idBySequence.get(PREVIOUS_PERIOD_SEQUENCE);
  const activePeriodId = idBySequence.get(ACTIVE_PERIOD_SEQUENCE);
  if (previousPeriodId === undefined || activePeriodId === undefined) {
    throw new Error('Period seed tidak lengkap');
  }
  return { previousPeriodId, activePeriodId };
}
