import { z } from 'zod';

import { ReferencePriceKindSchema } from '../enums.js';

import { IngredientCodeSchema, ServiceDateSchema } from './common.js';
import type { ToolSchemaDefinition } from './tool-declaration.js';

export const GetReferencePriceArgsSchema = z.strictObject({
  ingredientCode: IngredientCodeSchema,
  kind: ReferencePriceKindSchema.describe('HET untuk beras, HAP untuk komoditas lain.'),
  date: ServiceDateSchema.optional().describe(
    'Tanggal layanan yang harga acuannya dibaca (YYYY-MM-DD); server mengisinya kalau kosong.',
  ),
});
export type GetReferencePriceArgs = z.infer<typeof GetReferencePriceArgsSchema>;

export const getReferencePriceTool: ToolSchemaDefinition<typeof GetReferencePriceArgsSchema> = {
  name: 'get_reference_price',
  description:
    'Baca harga acuan pemerintah (HET beras atau HAP komoditas lain) yang berlaku pada satu tanggal, untuk zona harga dapur ini. Pakai ini sebelum menilai kewajaran harga penawaran (R1); jangan menebak plafon harga sendiri.',
  argsSchema: GetReferencePriceArgsSchema,
};
