/**
 * Turning a menu into a shopping requirement (F1, tool `compute_requirements`).
 *
 * requirement = grammage x portions, summed per commodity, plus the expected
 * trim and spoilage loss, minus the stock already counted, never below zero.
 *
 * All of it in `bigint` thousandths of a unit: no `number` touches a quantity,
 * so a 3.000 kg line is exact rather than 2.9999999999 (BACKEND.md §2.4). The
 * model never does this arithmetic — that is the whole point of the tool.
 *
 * Pure module: no Nest, no Prisma, no clock (ARCHITECTURE.md §3).
 */

import {
  basisPointsOfQuantity,
  convertGramsToKilograms,
  parseQuantity,
  serializeQuantity,
  subtractQuantityFloorZero,
  type Unit,
} from '@dapurjaga/shared';

import { ToolError } from './errors.js';
import { MenuItemsSchema, type MenuItem } from './menu-item.js';

/** One service day of the menu, with its `items` still as stored JSON. */
export interface RequirementMenuDay {
  serviceDate: Date;
  portions: number;
  items: unknown;
}

/** What the calculation needs to know about a commodity. */
export interface RequirementIngredient {
  id: string;
  code: string;
  name: string;
  unit: Unit;
  /** Expected trim and spoilage loss, in basis points (DATA.md §2). */
  shrinkageBasisPoints: number;
}

/** Stock already counted, in thousandths of the commodity's unit. */
export interface RequirementStock {
  ingredientId: string;
  quantityMilli: bigint;
}

/** One line of the answer: what is needed, what is held, what is missing. */
export interface RequirementLine {
  ingredientId: string;
  ingredientCode: string;
  name: string;
  unit: Unit;
  /** Need including shrinkage, as a 3-decimal string. */
  grossRequirement: string;
  /** Stock on hand, as a 3-decimal string. */
  stock: string;
  /** What still has to be bought, never negative. */
  shortfall: string;
}

/** Units this calculation can convert a grammage into. */
const KILOGRAM: Unit = 'KG';
const SUPPORTED_UNITS: readonly Unit[] = ['KG', 'LITER', 'BUTIR', 'PCS'];

/**
 * Per-portion amount of one menu line, in thousandths of the commodity's unit.
 *
 * `unitsPerPortion` wins when both are present: it is already stated in the
 * commodity's own unit, so it needs no conversion and no assumption. A grammage
 * on anything but a KG commodity is refused rather than converted by a guessed
 * density — a wrong litre of oil is a wrong purchase order.
 */
function perPortionMilli(item: MenuItem, ingredient: RequirementIngredient): bigint {
  if (item.unitsPerPortion !== undefined) {
    return parseQuantity(item.unitsPerPortion);
  }

  if (ingredient.unit !== KILOGRAM) {
    throw new ToolError(
      'MENU_ITEM_CONVERSION_MISSING',
      `Bahan ${ingredient.code} dihitung dalam ${ingredient.unit}, tetapi item menu hanya memberi gramsPerPortion. Isi unitsPerPortion (jumlah per porsi dalam ${ingredient.unit}) di menu.`,
      { ingredientCode: ingredient.code, unit: ingredient.unit },
    );
  }

  // Grams only become kilograms after the multiplication by portions, so the
  // rounding happens once per day instead of once per portion.
  return parseQuantity(item.gramsPerPortion ?? '0');
}

function parseItems(day: RequirementMenuDay): MenuItem[] {
  const parsed = MenuItemsSchema.safeParse(day.items);
  if (parsed.success) {
    return parsed.data;
  }

  const problems = parsed.error.issues
    .map((issue) => `${issue.path.join('.') || '(akar)'}: ${issue.message}`)
    .join('; ');
  throw new ToolError(
    'MENU_ITEM_INVALID',
    `Item menu tanggal ${day.serviceDate.toISOString().slice(0, 10)} tidak sah: ${problems}`,
  );
}

function requireIngredient(
  ingredientsById: ReadonlyMap<string, RequirementIngredient>,
  ingredientId: string,
): RequirementIngredient {
  const ingredient = ingredientsById.get(ingredientId);
  if (ingredient === undefined) {
    throw new ToolError(
      'INGREDIENT_NOT_FOUND',
      `Menu memakai bahan yang tidak ada di katalog: ${ingredientId}`,
      { ingredientId },
    );
  }
  if (!SUPPORTED_UNITS.includes(ingredient.unit)) {
    throw new ToolError(
      'MENU_ITEM_UNIT_UNSUPPORTED',
      `Satuan ${ingredient.unit} pada bahan ${ingredient.code} belum bisa dihitung`,
      { ingredientCode: ingredient.code, unit: ingredient.unit },
    );
  }
  return ingredient;
}

/**
 * The amount one menu line contributes, in thousandths of the commodity's unit.
 * Grams are multiplied by the portions first, then converted to kilograms.
 */
function lineAmountMilli(
  item: MenuItem,
  ingredient: RequirementIngredient,
  portions: number,
): bigint {
  const perPortion = perPortionMilli(item, ingredient);
  const total = perPortion * BigInt(portions);

  const statedInGrams = item.unitsPerPortion === undefined;
  return statedInGrams ? convertGramsToKilograms(total) : total;
}

/**
 * Requirements per commodity for the days given.
 *
 * Days with no portions still count as days: a zero-portion day contributes
 * nothing rather than being an error, which is what a cancelled service day
 * looks like in the data.
 */
export function computeRequirements(
  days: readonly RequirementMenuDay[],
  ingredients: readonly RequirementIngredient[],
  stocks: readonly RequirementStock[],
): RequirementLine[] {
  const ingredientsById = new Map(ingredients.map((ingredient) => [ingredient.id, ingredient]));
  const stockByIngredient = new Map(
    stocks.map((stock) => [stock.ingredientId, stock.quantityMilli]),
  );
  const baseByIngredient = new Map<string, bigint>();

  for (const day of days) {
    if (day.portions < 0) {
      throw new ToolError(
        'MENU_ITEM_INVALID',
        `Porsi tidak boleh negatif pada tanggal ${day.serviceDate.toISOString().slice(0, 10)}`,
      );
    }
    for (const item of parseItems(day)) {
      const ingredient = requireIngredient(ingredientsById, item.ingredientId);
      const amount = lineAmountMilli(item, ingredient, day.portions);
      baseByIngredient.set(ingredient.id, (baseByIngredient.get(ingredient.id) ?? 0n) + amount);
    }
  }

  const lines: RequirementLine[] = [];
  for (const [ingredientId, baseMilli] of baseByIngredient) {
    const ingredient = requireIngredient(ingredientsById, ingredientId);
    const shrinkage = basisPointsOfQuantity(baseMilli, BigInt(ingredient.shrinkageBasisPoints));
    const grossMilli = baseMilli + shrinkage;
    const stockMilli = stockByIngredient.get(ingredientId) ?? 0n;

    lines.push({
      ingredientId,
      ingredientCode: ingredient.code,
      name: ingredient.name,
      unit: ingredient.unit,
      grossRequirement: serializeQuantity(grossMilli),
      stock: serializeQuantity(stockMilli),
      shortfall: serializeQuantity(subtractQuantityFloorZero(grossMilli, stockMilli)),
    });
  }

  // Sorted by code so two runs over the same data read the same way.
  return lines.sort((left, right) => left.ingredientCode.localeCompare(right.ingredientCode));
}
