/**
 * How a service day's portions are split between budget groups (R5, DATA.md §2).
 *
 * R5 asks what the day's ingredient budget is, and that is
 * `sum(portions of a group x that group's budget per portion)` — Rp8.000 for
 * group A and Rp10.000 for group B. The split is therefore *data the rule
 * needs*, and until this schema existed it lived only in `MenuPlan.notes` as
 * Indonesian prose. Nothing could read it, so `check_compliance` split the
 * portions evenly between the groups and judged a 1.500/1.500 day against a
 * budget the kitchen never had: for SPPG Melati that understated the day's
 * allowance by Rp600.000 and failed R5 on a plan that was inside budget.
 *
 * Two rules decide the shape:
 *
 *  - **Whole portions only.** Half a portion is not a thing a kitchen serves,
 *    and a fractional split would put a rounding decision inside a budget
 *    comparison that has to be exact.
 *  - **The parts equal the whole.** A split that does not add up to the day's
 *    `portions` is not a split of that day; accepting one would let the budget
 *    be inflated or deflated by writing a number nobody serves.
 *
 * The group's budget per portion is deliberately NOT stored here. It lives in
 * `RuleConfig`, versioned, and a copy in the menu would be a second source of
 * truth that disagrees the first time the parameter changes (ADR-008).
 *
 * Pure module: no I/O, no clock.
 */

import { z } from 'zod';

/** The two budget groups, spelled as `RuleConfig` spells them (R5). */
export const PORTION_GROUP_CODES = ['kelompokA', 'kelompokB'] as const;

export const PortionGroupCodeSchema = z.enum(PORTION_GROUP_CODES);
export type PortionGroupCode = z.infer<typeof PortionGroupCodeSchema>;

export class PortionGroupsError extends Error {
  public readonly code: string;

  public constructor(code: string, message: string) {
    super(message);
    this.name = 'PortionGroupsError';
    this.code = code;
  }
}

export const PortionGroupEntrySchema = z.strictObject({
  groupCode: PortionGroupCodeSchema,
  /**
   * Portions in this group. A whole number, and never negative: `z.int()`
   * rejects `1200.5` and `"1200"` alike, so a menu written with a decimal or a
   * string stops the read instead of being coerced into something plausible.
   */
  portions: z.int().nonnegative(),
});
export type PortionGroupEntry = z.infer<typeof PortionGroupEntrySchema>;

/**
 * The split's own shape, before it is checked against the day it belongs to.
 *
 * Non-empty, and no group twice: two entries for `kelompokA` would make the
 * total ambiguous and the budget depend on which one a reader summed first.
 */
export const PortionGroupsSchema = z
  .array(PortionGroupEntrySchema)
  .min(1, 'Pembagian porsi tidak boleh kosong')
  .refine(
    (groups) => new Set(groups.map((group) => group.groupCode)).size === groups.length,
    'Satu kelompok porsi hanya boleh muncul sekali',
  );
export type PortionGroups = z.infer<typeof PortionGroupsSchema>;

/** Total portions a split accounts for. */
export function totalPortionsOf(groups: readonly PortionGroupEntry[]): number {
  return groups.reduce((sum, group) => sum + group.portions, 0);
}

export interface PortionGroupsContext {
  /** `MenuPlan.portions` for that day: the total the split must add up to. */
  portions: number;
  /** R10's ceiling from `RuleConfig`, which the total may not exceed. */
  maxPortionsPerDay: number;
}

/**
 * Reads a stored split and checks it against the day it belongs to.
 *
 * Throws rather than returning a default. A caller that cannot read the split
 * does not know the day's budget, and a rule that guesses a budget reports a
 * verdict it did not measure — which is the failure this whole module exists
 * to undo. R5 turns the throw into a finding a human can act on.
 */
export function parsePortionGroups(value: unknown, context: PortionGroupsContext): PortionGroups {
  const parsed = PortionGroupsSchema.safeParse(value);
  if (!parsed.success) {
    const problems = parsed.error.issues
      .map((issue) => `${issue.path.join('.') || '(root)'}: ${issue.message}`)
      .join('; ');
    throw new PortionGroupsError(
      'PORTION_GROUPS_INVALID',
      `Pembagian porsi tidak sah: ${problems}`,
    );
  }

  const total = totalPortionsOf(parsed.data);
  if (total !== context.portions) {
    throw new PortionGroupsError(
      'PORTION_GROUPS_TOTAL_MISMATCH',
      `Jumlah porsi kelompok (${String(total)}) tidak sama dengan porsi hari itu (${String(context.portions)})`,
    );
  }
  if (total > context.maxPortionsPerDay) {
    throw new PortionGroupsError(
      'PORTION_GROUPS_ABOVE_CAP',
      `Jumlah porsi kelompok (${String(total)}) melewati batas porsi harian (${String(context.maxPortionsPerDay)})`,
    );
  }

  return parsed.data;
}

/**
 * Splits `portions` by share, every group but the last rounded down.
 *
 * The seed's 40/60 comes from here rather than from two literals, so the parts
 * always add up to the whole: each group but the last takes the floor of its
 * share and the last takes whatever is left, which is the only arrangement
 * where a remainder cannot go missing (DATA.md §4).
 */
export function splitPortionsByShare(
  portions: number,
  shares: readonly { groupCode: PortionGroupCode; share: number }[],
): PortionGroups {
  if (shares.length === 0) {
    throw new PortionGroupsError(
      'PORTION_GROUPS_NO_SHARES',
      'Pembagian porsi butuh minimal satu kelompok',
    );
  }

  let remaining = portions;
  return shares.map((entry, index) => {
    const allotted = index === shares.length - 1 ? remaining : Math.floor(portions * entry.share);
    remaining -= allotted;
    return { groupCode: entry.groupCode, portions: allotted };
  });
}
