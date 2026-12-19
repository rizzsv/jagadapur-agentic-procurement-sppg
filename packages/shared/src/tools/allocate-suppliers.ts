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
    'Bagi kebutuhan periode ke pemasok dari penawaran yang sudah masuk, lalu tulis hasilnya sebagai draf PO per pemasok. Pakai setelah collect_quotes menunjukkan penawaran yang cukup; jangan dipakai untuk membaca harga, dan jangan menyusun pembagian pemasok sendiri. Jalan ulang menggantikan draf PO periode ini, bukan menumpuknya.',
  argsSchema: AllocateSuppliersArgsSchema,
};
