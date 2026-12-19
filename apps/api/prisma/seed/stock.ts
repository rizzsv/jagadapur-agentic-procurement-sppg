/**
 * Opening stock for the dry goods (T-23).
 *
 * `compute_requirements` subtracts stock on hand before anything is ordered
 * (F1), so without a few stocked commodities the demo can never show that
 * subtraction happening — every requirement would equal the full menu and the
 * step would look like dead code.
 *
 * Only non-perishables are stocked. Opening stock of fresh chilli or spinach
 * would be fiction of a different kind: those are bought for the day.
 *
 * Quantities are decimal strings with three decimals, which is what the
 * `Decimal(12,3)` column holds, and never JavaScript numbers (DATA.md §1).
 */

import type { PrismaClient, Unit } from '../../src/generated/prisma/client.js';

/**
 * Counted before the active period opens. It is part of the unique key
 * `(sppgId, ingredientId, countedAt)`, so a fixed instant is what makes a
 * second run update the same row instead of adding another count.
 */
export const STOCK_COUNTED_AT = new Date('2027-01-03T02:00:00.000Z');

interface StockSeed {
  readonly ingredientCode: string;
  readonly quantity: string;
  readonly unit: Unit;
}

export const STOCK_ITEMS: readonly StockSeed[] = [
  { ingredientCode: 'BERAS-PREMIUM', quantity: '250.000', unit: 'KG' },
  { ingredientCode: 'BERAS-MEDIUM', quantity: '150.000', unit: 'KG' },
  { ingredientCode: 'MINYAK-GORENG', quantity: '60.000', unit: 'LITER' },
  { ingredientCode: 'GULA-KONSUMSI', quantity: '40.000', unit: 'KG' },
  { ingredientCode: 'GARAM-BERYODIUM', quantity: '25.000', unit: 'KG' },
  { ingredientCode: 'TEPUNG-TERIGU', quantity: '30.000', unit: 'KG' },
  { ingredientCode: 'KACANG-HIJAU', quantity: '20.000', unit: 'KG' },
  { ingredientCode: 'KECAP-MANIS', quantity: '15.000', unit: 'LITER' },
];

export async function seedStock(
  prisma: PrismaClient,
  options: {
    readonly sppgId: string;
    readonly ingredientIdByCode: ReadonlyMap<string, string>;
  },
): Promise<void> {
  for (const item of STOCK_ITEMS) {
    const ingredientId = options.ingredientIdByCode.get(item.ingredientCode);
    if (ingredientId === undefined) {
      throw new Error(`Stok menunjuk bahan yang tidak ada: ${item.ingredientCode}`);
    }
    const data = { quantity: item.quantity, unit: item.unit };
    await prisma.stockItem.upsert({
      where: {
        sppgId_ingredientId_countedAt: {
          sppgId: options.sppgId,
          ingredientId,
          countedAt: STOCK_COUNTED_AT,
        },
      },
      create: {
        sppgId: options.sppgId,
        ingredientId,
        countedAt: STOCK_COUNTED_AT,
        ...data,
      },
      update: data,
    });
  }
}
