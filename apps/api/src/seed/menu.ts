/**
 * Ten service days for two portion groups (T-23, DATA.md §4).
 *
 * Grammage comes from DATA.md §4 **[Asumsi]**: rice 75 g, chicken 70 g, shallot
 * 5 g, garlic 3 g, chilli 2 g. The rest follows the same scale.
 *
 * Unit discipline (DATA.md §2): a KG commodity carries `gramsPerPortion`, and
 * anything else carries `unitsPerPortion` in its own unit — litres of oil,
 * litres of milk, pieces of lemongrass. `compute_requirements` rejects grams on
 * a non-KG line with `MENU_ITEM_CONVERSION_MISSING` rather than guessing a
 * density, so the two cannot be mixed up here either.
 *
 * Portions per group are written to `portionGroups` as data (R5 reads that) and
 * repeated in `notes` as prose (a human at a psql prompt reads that). Only the
 * first is ever computed from; see DATA.md §2.
 *
 * **No nutrition claim is made anywhere.** These are procurement quantities for
 * a demo, not a dietary plan, and nothing in the data set says otherwise.
 *
 * Cost per portion at reference prices stays well under each group's budget —
 * roughly Rp4.000 of Rp8.000 for group A and Rp7.000 of Rp10.000 for group B.
 * That is deliberate: R5 must only fail in the scenario that is meant to make
 * it fail, so a menu that sat at the budget edge would turn every ordinary
 * price movement into a rule violation and the demo would prove nothing.
 */

import { splitPortionsByShare, totalPortionsOf } from '@dapurjaga/shared';

import type { Prisma } from '../generated/prisma/client.js';

import { PORTIONS_GROUP_A, PORTIONS_GROUP_B, utcDate } from './periods.js';

/** The two per-portion budget groups, as `RuleConfig` spells them (R5). */
const GROUP_A = '8000';
const GROUP_B = '10000';

/** Portions per day: group A plus group B, and R10's ceiling exactly. */
export const PORTIONS_PER_DAY = Number(PORTIONS_GROUP_A + PORTIONS_GROUP_B);

interface MenuItemSeed {
  readonly ingredientCode: string;
  readonly dish: string;
  readonly portionGroupRupiah: string;
  readonly gramsPerPortion?: string;
  readonly unitsPerPortion?: string;
}

/** Seasoning every day of both groups shares, so it is written once. */
function seasoning(dish: string, group: string): readonly MenuItemSeed[] {
  return [
    { ingredientCode: 'BAWANG-MERAH', dish, portionGroupRupiah: group, gramsPerPortion: '5' },
    { ingredientCode: 'BAWANG-PUTIH', dish, portionGroupRupiah: group, gramsPerPortion: '3' },
    {
      ingredientCode: 'CABAI-MERAH-KERITING',
      dish,
      portionGroupRupiah: group,
      gramsPerPortion: '2',
    },
    { ingredientCode: 'GARAM-BERYODIUM', dish, portionGroupRupiah: group, gramsPerPortion: '1' },
    // LITER, so litres per portion. Ten millilitres, not "10 g of oil".
    { ingredientCode: 'MINYAK-GORENG', dish, portionGroupRupiah: group, unitsPerPortion: '0.010' },
  ];
}

interface DaySeed {
  /** Group A (Rp8.000): cheaper protein, no fruit. */
  readonly dishA: string;
  readonly proteinA: { readonly code: string; readonly grams: string };
  readonly vegetableA: { readonly code: string; readonly grams: string };
  /** Group B (Rp10.000): better protein, plus fruit. */
  readonly dishB: string;
  readonly proteinB: { readonly code: string; readonly grams: string };
  readonly vegetableB: { readonly code: string; readonly grams: string };
  readonly fruitB: { readonly code: string; readonly grams: string };
  /** Optional extras, e.g. the milk and lemongrass that exercise non-KG units. */
  readonly extras?: readonly MenuItemSeed[];
}

/**
 * Ten days, written out rather than rotated by an index: the reader can see
 * which commodities the demo actually touches, and a changed day is a changed
 * line here instead of a changed modulus.
 */
const DAYS: readonly DaySeed[] = [
  {
    dishA: 'nasi telur balado',
    proteinA: { code: 'TELUR-AYAM', grams: '55' },
    vegetableA: { code: 'KANGKUNG', grams: '40' },
    dishB: 'nasi ayam kecap',
    proteinB: { code: 'AYAM-KARKAS', grams: '70' },
    vegetableB: { code: 'BAYAM', grams: '40' },
    fruitB: { code: 'PISANG-AMBON', grams: '80' },
    extras: [
      {
        ingredientCode: 'KECAP-MANIS',
        dish: 'nasi ayam kecap',
        portionGroupRupiah: GROUP_B,
        unitsPerPortion: '0.005',
      },
    ],
  },
  {
    dishA: 'nasi tempe orek',
    proteinA: { code: 'TEMPE', grams: '50' },
    vegetableA: { code: 'KOL', grams: '40' },
    dishB: 'nasi ikan kembung goreng',
    proteinB: { code: 'IKAN-KEMBUNG', grams: '60' },
    vegetableB: { code: 'BUNCIS', grams: '40' },
    fruitB: { code: 'JERUK-SIAM', grams: '80' },
  },
  {
    dishA: 'nasi tahu bumbu kuning',
    proteinA: { code: 'TAHU-PUTIH', grams: '60' },
    vegetableA: { code: 'WORTEL', grams: '40' },
    dishB: 'nasi ayam suwir',
    proteinB: { code: 'AYAM-KARKAS', grams: '70' },
    vegetableB: { code: 'LABU-SIAM', grams: '40' },
    fruitB: { code: 'SEMANGKA', grams: '90' },
    extras: [
      {
        ingredientCode: 'KUNYIT',
        dish: 'nasi tahu bumbu kuning',
        portionGroupRupiah: GROUP_A,
        gramsPerPortion: '1',
      },
      // LITER again: a glass of milk is 0,2 litre, and there is no gram form.
      {
        ingredientCode: 'SUSU-UHT',
        dish: 'susu',
        portionGroupRupiah: GROUP_B,
        unitsPerPortion: '0.200',
      },
    ],
  },
  {
    dishA: 'nasi ikan lele goreng',
    proteinA: { code: 'IKAN-LELE', grams: '60' },
    vegetableA: { code: 'KANGKUNG', grams: '40' },
    dishB: 'nasi semur daging',
    proteinB: { code: 'DAGING-SAPI', grams: '30' },
    vegetableB: { code: 'KENTANG', grams: '50' },
    fruitB: { code: 'PEPAYA', grams: '90' },
    extras: [
      {
        ingredientCode: 'DAUN-SALAM',
        dish: 'nasi semur daging',
        portionGroupRupiah: GROUP_B,
        unitsPerPortion: '1',
      },
    ],
  },
  {
    dishA: 'nasi telur dadar',
    proteinA: { code: 'TELUR-AYAM', grams: '55' },
    vegetableA: { code: 'BAYAM', grams: '40' },
    dishB: 'nasi ayam kari',
    proteinB: { code: 'AYAM-KARKAS', grams: '70' },
    vegetableB: { code: 'WORTEL', grams: '40' },
    fruitB: { code: 'PISANG-AMBON', grams: '80' },
    extras: [
      {
        ingredientCode: 'SEREH',
        dish: 'nasi ayam kari',
        portionGroupRupiah: GROUP_B,
        unitsPerPortion: '1',
      },
    ],
  },
  {
    dishA: 'nasi tempe bacem',
    proteinA: { code: 'TEMPE', grams: '50' },
    vegetableA: { code: 'BUNCIS', grams: '40' },
    dishB: 'nasi ikan kembung bumbu tomat',
    proteinB: { code: 'IKAN-KEMBUNG', grams: '60' },
    vegetableB: { code: 'TOMAT', grams: '40' },
    fruitB: { code: 'JERUK-SIAM', grams: '80' },
    extras: [
      {
        ingredientCode: 'GULA-KONSUMSI',
        dish: 'nasi tempe bacem',
        portionGroupRupiah: GROUP_A,
        gramsPerPortion: '5',
      },
    ],
  },
  {
    dishA: 'nasi tahu goreng tepung',
    proteinA: { code: 'TAHU-PUTIH', grams: '60' },
    vegetableA: { code: 'KOL', grams: '40' },
    dishB: 'nasi ayam bumbu kemiri',
    proteinB: { code: 'AYAM-KARKAS', grams: '70' },
    vegetableB: { code: 'KANGKUNG', grams: '40' },
    fruitB: { code: 'SEMANGKA', grams: '90' },
    extras: [
      {
        ingredientCode: 'TEPUNG-TERIGU',
        dish: 'nasi tahu goreng tepung',
        portionGroupRupiah: GROUP_A,
        gramsPerPortion: '10',
      },
      {
        ingredientCode: 'KEMIRI',
        dish: 'nasi ayam bumbu kemiri',
        portionGroupRupiah: GROUP_B,
        gramsPerPortion: '2',
      },
    ],
  },
  {
    dishA: 'nasi telur balado',
    proteinA: { code: 'TELUR-AYAM', grams: '55' },
    vegetableA: { code: 'LABU-SIAM', grams: '40' },
    dishB: 'nasi ikan lele sambal',
    proteinB: { code: 'IKAN-LELE', grams: '70' },
    vegetableB: { code: 'BAYAM', grams: '40' },
    fruitB: { code: 'PEPAYA', grams: '90' },
    extras: [
      {
        ingredientCode: 'CABAI-RAWIT-MERAH',
        dish: 'nasi ikan lele sambal',
        portionGroupRupiah: GROUP_B,
        gramsPerPortion: '2',
      },
    ],
  },
  {
    dishA: 'nasi tempe kacang',
    proteinA: { code: 'TEMPE', grams: '50' },
    vegetableA: { code: 'WORTEL', grams: '40' },
    dishB: 'nasi ayam opor',
    proteinB: { code: 'AYAM-KARKAS', grams: '70' },
    vegetableB: { code: 'KENTANG', grams: '50' },
    fruitB: { code: 'PISANG-AMBON', grams: '80' },
    extras: [
      {
        ingredientCode: 'KACANG-TANAH',
        dish: 'nasi tempe kacang',
        portionGroupRupiah: GROUP_A,
        gramsPerPortion: '10',
      },
      {
        ingredientCode: 'KETUMBAR-BUBUK',
        dish: 'nasi ayam opor',
        portionGroupRupiah: GROUP_B,
        gramsPerPortion: '1',
      },
    ],
  },
  {
    dishA: 'nasi tahu tumis',
    proteinA: { code: 'TAHU-PUTIH', grams: '60' },
    vegetableA: { code: 'BUNCIS', grams: '40' },
    dishB: 'nasi ikan kembung kuah kuning',
    proteinB: { code: 'IKAN-KEMBUNG', grams: '60' },
    vegetableB: { code: 'TOMAT', grams: '40' },
    fruitB: { code: 'JERUK-SIAM', grams: '80' },
    extras: [
      {
        ingredientCode: 'JAHE',
        dish: 'nasi ikan kembung kuah kuning',
        portionGroupRupiah: GROUP_B,
        gramsPerPortion: '2',
      },
      {
        ingredientCode: 'MERICA-BUBUK',
        dish: 'nasi tahu tumis',
        portionGroupRupiah: GROUP_A,
        gramsPerPortion: '1',
      },
    ],
  },
];

function itemsForDay(day: DaySeed): readonly MenuItemSeed[] {
  return [
    {
      ingredientCode: 'BERAS-MEDIUM',
      dish: day.dishA,
      portionGroupRupiah: GROUP_A,
      gramsPerPortion: '75',
    },
    {
      ingredientCode: day.proteinA.code,
      dish: day.dishA,
      portionGroupRupiah: GROUP_A,
      gramsPerPortion: day.proteinA.grams,
    },
    {
      ingredientCode: day.vegetableA.code,
      dish: day.dishA,
      portionGroupRupiah: GROUP_A,
      gramsPerPortion: day.vegetableA.grams,
    },
    ...seasoning(day.dishA, GROUP_A),
    {
      ingredientCode: 'BERAS-PREMIUM',
      dish: day.dishB,
      portionGroupRupiah: GROUP_B,
      gramsPerPortion: '75',
    },
    {
      ingredientCode: day.proteinB.code,
      dish: day.dishB,
      portionGroupRupiah: GROUP_B,
      gramsPerPortion: day.proteinB.grams,
    },
    {
      ingredientCode: day.vegetableB.code,
      dish: day.dishB,
      portionGroupRupiah: GROUP_B,
      gramsPerPortion: day.vegetableB.grams,
    },
    {
      ingredientCode: day.fruitB.code,
      dish: day.dishB,
      portionGroupRupiah: GROUP_B,
      gramsPerPortion: day.fruitB.grams,
    },
    ...seasoning(day.dishB, GROUP_B),
    ...(day.extras ?? []),
  ];
}

/**
 * The 40/60 split lives in this note, not in a column.
 *
 * `MenuPlan` records portions for the day as one number, so there is nowhere to
 * say how many of them belong to each budget group. The compliance loader
 * therefore splits a day's portions evenly between the groups present (T-29
 * assumption 4), which means the 40/60 of DATA.md §4 is documentary until the
 * menu model records portions per group. It is written here so the figure is
 * not lost, and so the budget arithmetic in periods.ts can be checked against
 * it.
 */
const PORTION_SPLIT_NOTE =
  `Kelompok A (Rp8.000): ${String(PORTIONS_GROUP_A)} porsi. ` +
  `Kelompok B (Rp10.000): ${String(PORTIONS_GROUP_B)} porsi. ` +
  'Tanpa klaim gizi.';

/**
 * The same split, as the data R5 actually reads (`MenuPlan.portionGroups`).
 *
 * The note above stays, because a human reading the row in psql is a real
 * reader — but nothing computes from it any more. This is what computes.
 *
 * Derived rather than written as `[1200, 1800]`: `splitPortionsByShare` floors
 * every group but the last and gives the last the remainder, so the parts add
 * up to `PORTIONS_PER_DAY` by construction instead of by two literals that
 * happen to agree today. The assertion below is the belt to that braces — a
 * seed that writes a split the rule will refuse is worse than a seed that
 * refuses to run.
 */
const PORTION_GROUPS = splitPortionsByShare(PORTIONS_PER_DAY, [
  { groupCode: 'kelompokA', share: 0.4 },
  { groupCode: 'kelompokB', share: 0.6 },
]);

if (totalPortionsOf(PORTION_GROUPS) !== PORTIONS_PER_DAY) {
  throw new Error('Pembagian porsi seed tidak berjumlah sama dengan porsi harian');
}

export async function seedMenu(
  prisma: Prisma.TransactionClient,
  options: {
    readonly periodId: string;
    readonly serviceDates: readonly string[];
    readonly ingredientIdByCode: ReadonlyMap<string, string>;
  },
): Promise<void> {
  if (DAYS.length !== options.serviceDates.length) {
    throw new Error('Jumlah hari menu tidak sama dengan jumlah tanggal layanan');
  }

  for (const [index, serviceDate] of options.serviceDates.entries()) {
    const day = DAYS[index];
    if (day === undefined) {
      throw new Error(`Menu hari ke-${String(index + 1)} tidak ada`);
    }
    const items = itemsForDay(day).map((item) => {
      const ingredientId = options.ingredientIdByCode.get(item.ingredientCode);
      if (ingredientId === undefined) {
        throw new Error(`Menu menunjuk bahan yang tidak ada: ${item.ingredientCode}`);
      }
      return {
        ingredientId,
        dish: item.dish,
        portionGroupRupiah: item.portionGroupRupiah,
        ...(item.gramsPerPortion === undefined ? {} : { gramsPerPortion: item.gramsPerPortion }),
        ...(item.unitsPerPortion === undefined ? {} : { unitsPerPortion: item.unitsPerPortion }),
      };
    });

    const data = {
      portions: PORTIONS_PER_DAY,
      items,
      portionGroups: PORTION_GROUPS,
      notes: PORTION_SPLIT_NOTE,
    };
    await prisma.menuPlan.upsert({
      where: {
        periodId_serviceDate: { periodId: options.periodId, serviceDate: utcDate(serviceDate) },
      },
      create: { periodId: options.periodId, serviceDate: utcDate(serviceDate), ...data },
      update: data,
    });
  }
}
