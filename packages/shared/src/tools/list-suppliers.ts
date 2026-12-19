import { z } from 'zod';

import { IngredientCodeSchema } from './common.js';
import type { ToolSchemaDefinition } from './tool-declaration.js';

export const ListSuppliersArgsSchema = z.strictObject({
  isLocal: z
    .boolean()
    .optional()
    .describe('true untuk pemasok lokal saja (R3), false untuk non-lokal, kosong untuk semua.'),
  ingredientCode: IngredientCodeSchema.optional().describe(
    'Batasi ke pemasok yang pernah menawar bahan ini pada periode berjalan.',
  ),
});
export type ListSuppliersArgs = z.infer<typeof ListSuppliersArgsSchema>;

export const listSuppliersTool: ToolSchemaDefinition<typeof ListSuppliersArgsSchema> = {
  name: 'list_suppliers',
  description:
    'Daftar pemasok aktif dapur ini, dengan status lokal untuk prioritas R3. Pakai ini untuk menyusun daftar calon pemasok; data rekening bank tidak pernah dikembalikan dan tidak boleh diminta.',
  argsSchema: ListSuppliersArgsSchema,
};
