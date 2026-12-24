import { z } from 'zod';

import { MENU_DAY_LIMIT, ServiceDateSchema } from './common.js';
import type { ToolSchemaDefinition } from './tool-declaration.js';

/**
 * `allocate_suppliers` (AI_AGENT.md §3, tool 9).
 *
 * One optional argument, and deliberately only one. Everything the solver
 * decides on — the kitchen, the period, the rule-parameter version, the clock —
 * comes from the run's `ToolContext`, so no prompt and no supplier note inside
 * one can widen what it plans or which limits it plans against (AI_AGENT.md §4).
 *
 * In particular the model sends no price, no quantity and no supplier list. It
 * asks for an allocation; the solver reads the requirements and the quotes that
 * are already in the database and answers with one. A tool that accepted a
 * price from the model would be a tool that lets a model invent one.
 */
export const AllocateSuppliersArgsSchema = z.strictObject({
  serviceDates: z
    .array(ServiceDateSchema)
    .min(1)
    .max(MENU_DAY_LIMIT)
    .optional()
    .describe(
      'Batasi kebutuhan ke tanggal layanan tertentu. Kosongkan untuk seluruh periode berjalan, yang biasanya yang Anda mau.',
    ),
});
export type AllocateSuppliersArgs = z.infer<typeof AllocateSuppliersArgsSchema>;

export const allocateSuppliersTool: ToolSchemaDefinition<typeof AllocateSuppliersArgsSchema> = {
  name: 'allocate_suppliers',
  description:
    'Bagi kebutuhan periode ke pemasok dari penawaran yang sudah masuk, lalu tulis hasilnya sebagai draf PO per pemasok. Pakai setelah request_quotes dan collect_quotes mencakup SEMUA bahan yang kurang; kalau masih ada yang belum ditanyakan, tool ini menolak dengan QUOTES_INCOMPLETE dan menyebut kodenya. Penawaran barang terlarang (R4) dibuang sebelum pembagian; jangan dipakai untuk membaca harga, dan jangan menyusun pembagian pemasok sendiri. Jalan ulang menggantikan draf PO periode ini, bukan menumpuknya.',
  argsSchema: AllocateSuppliersArgsSchema,
};

// ------------------------------------------------------------- the result

/** Most reasons one result carries before it reports itself truncated. */
export const ALLOCATION_REASON_LIMIT = 20;

/**
 * How the plan came out, which is what decides the agent's next step
 * (AI_AGENT.md §3).
 *
 *  - `OK` — plan complete, every limit respected. Go on to `check_compliance`.
 *  - `OK_WITH_EXCEPTIONS` — complete, but at least one line is over the HET/HAP
 *    ceiling because nothing cheaper was on offer. Run `check_compliance`, then
 *    ask for G2 with a written reason.
 *  - `INFEASIBLE` — a limit cannot be met from the offers in hand. Ask for more
 *    quotes or report it to a human; no approval can fix it.
 */
export const AllocateSuppliersStatusSchema = z.enum(['OK', 'OK_WITH_EXCEPTIONS', 'INFEASIBLE']);
export type AllocateSuppliersStatus = z.infer<typeof AllocateSuppliersStatusSchema>;

const RupiahStringSchema = z.string().regex(/^\d+$/);
const QuantityStringSchema = z.string().regex(/^\d+(\.\d{1,3})?$/);
/** A share in basis points, as a string: 2000 is 20,00% (BACKEND.md §2.4). */
const BasisPointStringSchema = z.string().regex(/^\d+$/);

/** The figures R2 and R3 will be judged on, so the agent need not count. */
export const AllocationMetricsSummarySchema = z.strictObject({
  supplierCount: z.int().nonnegative(),
  maxShareBasisPoints: BasisPointStringSchema,
  localShareBasisPoints: BasisPointStringSchema,
  totalAmountRupiah: RupiahStringSchema,
  lineCount: z.int().nonnegative(),
});

export const AllocationReasonSummarySchema = z.strictObject({
  code: z.string().min(1),
  message: z.string().min(1),
  ingredientCode: z.string().min(1).nullable(),
  supplierCode: z.string().min(1).nullable(),
});

/**
 * What `allocate_suppliers` hands back: a summary and the ids, never the lines
 * (AI_AGENT.md §4). The lines are in the draft purchase orders the tool just
 * wrote, and `check_compliance` is what judges them — dumping four hundred of
 * them into the context would cost tokens and invite the model to add them up.
 */
export const AllocateSuppliersSummarySchema = z.strictObject({
  status: AllocateSuppliersStatusSchema,
  metrics: AllocationMetricsSummarySchema,
  /** Draft purchase orders written, one per supplier. */
  poDraftCount: z.int().nonnegative(),
  poDraftIds: z.array(z.string().min(1)),
  /** Lines that will need a G2 waiver on price (R1). */
  needsExceptionCount: z.int().nonnegative(),
  unmet: z.array(
    z.strictObject({ ingredientCode: z.string().min(1), qtyShort: QuantityStringSchema }),
  ),
  /**
   * Offers dropped before planning because R4 bans what they offer.
   *
   * Counted by the tool so the agent can report it without counting anything
   * (KAN-28 decision 2).
   */
  forbiddenOfferCount: z.int().nonnegative(),
  /**
   * Commodities left with no offer that may be planned: every supplier refused
   * or stayed silent, or what they offered is prohibited.
   */
  noValidOfferIngredients: z.array(z.string().min(1)),
  reasons: z.array(AllocationReasonSummarySchema).max(ALLOCATION_REASON_LIMIT),
  truncated: z.boolean(),
});
export type AllocateSuppliersSummary = z.infer<typeof AllocateSuppliersSummarySchema>;
