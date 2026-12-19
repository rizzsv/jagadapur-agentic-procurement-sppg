import { z } from 'zod';

import { IngredientCodeSchema, TOOL_ROW_LIMIT } from './common.js';
import type { ToolSchemaDefinition } from './tool-declaration.js';

export const GetInventoryArgsSchema = z.strictObject({
  ingredientCodes: z
    .array(IngredientCodeSchema)
    .min(1)
    .max(TOOL_ROW_LIMIT)
    .optional()
    .describe('Kode bahan yang ingin dilihat. Kosongkan untuk semua bahan yang ada stoknya.'),
});
export type GetInventoryArgs = z.infer<typeof GetInventoryArgsSchema>;

export const getInventoryTool: ToolSchemaDefinition<typeof GetInventoryArgsSchema> = {
  name: 'get_inventory',
  description:
    'Baca stok terakhir dapur per bahan, memakai hasil penghitungan stok paling baru. Pakai ini sebelum memutuskan jumlah pembelian; jangan dipakai untuk mencatat atau mengubah stok.',
  argsSchema: GetInventoryArgsSchema,
};
