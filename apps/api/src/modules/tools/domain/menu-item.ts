/**
 * The shape of one `MenuPlan.items` entry (DATA.md §2, "Format MenuPlan.items").
 *
 * The menu is written by hand in the seed (T-23), so this schema is the
 * contract between whoever writes it and the requirement calculation that reads
 * it. It is validated on every read: a menu line with no usable grammage must
 * stop the calculation, never be guessed at.
 *
 * Quantities and money are decimal strings, never JSON numbers
 * (BACKEND.md §2.4).
 *
 * Pure module (ARCHITECTURE.md §3).
 */

import { z } from 'zod';

/** A non-negative quantity with at most three decimals, as Prisma stores it. */
const QuantityStringSchema = z
  .string()
  .regex(/^\d+(\.\d{1,3})?$/, 'Jumlah harus angka positif dengan maksimal 3 desimal');

/** Rupiah as a bigint string (DATA.md §1). */
const RupiahStringSchema = z
  .string()
  .regex(/^\d+$/, 'Nominal rupiah harus string angka bulat tanpa desimal');

export const MenuItemSchema = z
  .strictObject({
    ingredientId: z.string().min(1),
    /** Free text for the UI, e.g. "nasi ayam kecap". */
    dish: z.string().min(1).optional(),
    /** Which per-portion budget group this line belongs to (R5). */
    portionGroupRupiah: RupiahStringSchema.optional(),
    /**
     * Grams per portion, for a commodity measured in KG. The usual case, and
     * the one DATA.md §4 states its grammage in.
     */
    gramsPerPortion: QuantityStringSchema.optional(),
    /**
     * Amount per portion in the commodity's own unit, for anything not
     * measured in KG: 1 butir of egg, 0.010 liter of oil. No density is ever
     * assumed, so this is the only way a LITER, BUTIR or PCS line can be
     * costed (see "Asumsi" in the T-27 pull request).
     */
    unitsPerPortion: QuantityStringSchema.optional(),
  })
  .refine(
    (item) => item.gramsPerPortion !== undefined || item.unitsPerPortion !== undefined,
    'Item menu harus punya gramsPerPortion atau unitsPerPortion',
  );

export type MenuItem = z.infer<typeof MenuItemSchema>;

export const MenuItemsSchema = z.array(MenuItemSchema);
