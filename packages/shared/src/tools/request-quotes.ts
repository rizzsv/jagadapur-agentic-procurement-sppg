import { z } from 'zod';

import { IngredientCodeSchema } from './common.js';
import type { ToolSchemaDefinition } from './tool-declaration.js';

/** Most commodities one RFQ may ask about (BACKEND.md §5). */
export const REQUEST_QUOTES_INGREDIENT_LIMIT = 20;

export const RequestQuotesArgsSchema = z.strictObject({
  ingredientCodes: z
    .array(IngredientCodeSchema)
    .min(1)
    .max(REQUEST_QUOTES_INGREDIENT_LIMIT)
    .describe(
      'Kode bahan yang kurang menurut compute_requirements, maksimal 20 per panggilan. Semua kode harus tercakup, lewat beberapa panggilan kalau perlu.',
    ),
  supplierIds: z
    .array(z.string().trim().min(1).max(64))
    .min(1)
    .max(50)
    .optional()
    .describe(
      'Batasi ke pemasok tertentu. Kosongkan untuk semua pemasok aktif yang menjual bahan itu.',
    ),
});
export type RequestQuotesArgs = z.infer<typeof RequestQuotesArgsSchema>;

/**
 * The one tool of T-28 that leaves the process. It opens no gate — an RFQ
 * commits nobody to anything — but it is rate limited to one RFQ per supplier
 * per day, so an agent in a loop cannot spam twenty suppliers twenty times
 * (AI_AGENT.md §3, BACKEND.md §5).
 *
 * One RFQ, which may take several calls to write: a kitchen short of more than
 * twenty commodities has to split them, and the later parts continue the same
 * RFQ of the same run. A supplier is still asked about a commodity once
 * (KAN-28 decision 1).
 */
export const requestQuotesTool: ToolSchemaDefinition<typeof RequestQuotesArgsSchema> = {
  name: 'request_quotes',
  description:
    'Kirim RFQ ke pemasok untuk bahan yang disebut, lalu catat balasannya. Maksimal 20 bahan per panggilan: kalau bahannya lebih banyak, bagi ke beberapa panggilan sampai semua bahan ditanyakan, SEBELUM allocate_suppliers. Panggilan berikutnya di run yang sama menyambung RFQ hari itu untuk bahan yang belum ditanyakan. Pemasok yang sudah ditanyai tentang bahan yang sama, atau sudah dikirimi RFQ oleh run lain hari ini, dilaporkan RATE_LIMITED, bukan error. Jangan pakai tool ini untuk membaca harga: hasilnya hanya ringkasan siapa yang dihubungi dan siapa yang menjawab, dan harga dibaca lewat collect_quotes setelahnya.',
  argsSchema: RequestQuotesArgsSchema,
};
