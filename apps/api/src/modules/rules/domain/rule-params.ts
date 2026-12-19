/**
 * The rule parameters of R1-R10, as data (T-26, ADR-008).
 *
 * "A rule change is a data change, not a code change": every number the rule
 * engine (T-29) and the supplier solver (T-31) compare against lives in a
 * `RuleConfig` row, and this schema is the contract for that row's `params`.
 * It is validated on every read. A missing field, a percentage above 1 or a
 * negative rupiah stops the read with `RULE_PARAMS_INVALID`; nothing falls back
 * to a default, because a silent default is a rule nobody approved.
 *
 * Money is a bigint string, never a JSON number: `8000` survives a round trip,
 * `100000000000000000000` does not (DATA.md §1, BACKEND.md §2.4). Percentages
 * are decimals in [0, 1]: 0.20 is twenty percent.
 *
 * Pure module: no Nest, no Prisma, no clock (ARCHITECTURE.md §3).
 */

import { z } from 'zod';

import { RuleConfigError } from './errors.js';

/**
 * Rupiah as it is stored in JSON. A string of digits only, so a negative amount
 * and a float both fail here rather than deeper in a PO total. The transform
 * hands the rest of the code a `bigint`.
 */
const rupiahSchema = z
  .string()
  .regex(/^\d+$/, 'Nominal rupiah harus berupa string angka bulat tanpa tanda minus')
  .transform((value) => BigInt(value));

/** One basis point, the finest share the money helpers compare against. */
const BASIS_POINT_SCALE = 10_000;
const BASIS_POINT_EPSILON = 1e-6;

/**
 * A share or tolerance as a decimal: 0.20 means 20%.
 *
 * Capped at four decimals because every comparison downstream happens in basis
 * points (`exceedsShareCap`). A finer figure would be rounded on the way in,
 * which is a rule quietly changing itself; it is rejected instead.
 */
const shareSchema = z
  .number()
  .min(0, 'Persentase tidak boleh negatif')
  .max(1, 'Persentase harus desimal antara 0 dan 1, bukan angka persen')
  .refine(
    (value) =>
      Math.abs(value * BASIS_POINT_SCALE - Math.round(value * BASIS_POINT_SCALE)) <
      BASIS_POINT_EPSILON,
    'Persentase maksimal 4 angka desimal (presisi 1 basis poin)',
  );

/** A non-empty list of commodity labels, compared case-insensitively by R4/R9. */
const itemListSchema = z.array(z.string().trim().min(1)).min(1);

export const RuleParamsSchema = z.strictObject({
  /** R2: the tender needs at least this many suppliers. */
  minSuppliers: z.number().int().min(1),
  /** R2: share cap for a single supplier. **[Asumsi]** pending OD-5. */
  maxSupplierShare: shareSchema,
  /** R3: share of spend that should go to local suppliers. **[Asumsi]** pending OD-5. */
  localSupplierTarget: shareSchema,
  /** R7: accepted variance between invoice and receipt. **[Asumsi]** pending OD-5. */
  invoiceTolerance: shareSchema,
  /** R10: hard ceiling on portions served in one day. */
  maxPortionsPerDay: z.number().int().min(1),
  /** R5: ingredient budget per portion, per portion group, in rupiah. */
  ingredientBudgetPerPortion: z.strictObject({
    kelompokA: rupiahSchema,
    kelompokB: rupiahSchema,
  }),
  /** R6: operational cost ceiling per portion, in rupiah. */
  maxOperationalPerPortion: rupiahSchema,
  /** R4: prohibited outright, never waivable. */
  forbiddenItems: itemListSchema,
  /** R9: must be bought through the mandated portal. */
  mandatoryPortalItems: itemListSchema,
});

/** Validated parameters, with money as `bigint` and shares as decimals. */
export type RuleParams = z.infer<typeof RuleParamsSchema>;

/** The same parameters as they are stored in JSON and returned by the API. */
export type RuleParamsJson = z.input<typeof RuleParamsSchema>;

/**
 * Validates a `RuleConfig.params` value.
 *
 * Throws `RULE_PARAMS_INVALID` listing every problem at once, the way
 * `parseEnv` does: a half-configured rule set is found in one read, not one
 * deploy at a time.
 */
export function parseRuleParams(value: unknown, version?: number): RuleParams {
  const result = RuleParamsSchema.safeParse(value);
  if (result.success) {
    return result.data;
  }

  const problems = result.error.issues
    .map((issue) => `  - ${issue.path.join('.') || '(root)'}: ${issue.message}`)
    .join('\n');
  const subject =
    version === undefined ? 'Parameter aturan' : `Parameter aturan versi ${String(version)}`;
  throw new RuleConfigError('RULE_PARAMS_INVALID', `${subject} tidak sah:\n${problems}`);
}

/** Renders parameters back to JSON, money as a string (BACKEND.md §2.4). */
export function serializeRuleParams(params: RuleParams): RuleParamsJson {
  return {
    minSuppliers: params.minSuppliers,
    maxSupplierShare: params.maxSupplierShare,
    localSupplierTarget: params.localSupplierTarget,
    invoiceTolerance: params.invoiceTolerance,
    maxPortionsPerDay: params.maxPortionsPerDay,
    ingredientBudgetPerPortion: {
      kelompokA: params.ingredientBudgetPerPortion.kelompokA.toString(),
      kelompokB: params.ingredientBudgetPerPortion.kelompokB.toString(),
    },
    maxOperationalPerPortion: params.maxOperationalPerPortion.toString(),
    forbiddenItems: [...params.forbiddenItems],
    mandatoryPortalItems: [...params.mandatoryPortalItems],
  };
}
