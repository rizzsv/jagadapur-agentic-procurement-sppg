import { z } from 'zod';

import type { ToolSchemaDefinition } from './tool-declaration.js';

export const SearchCatalogArgsSchema = z.strictObject({
  query: z
    .string()
    .trim()
    .min(1)
    .max(64)
    .describe('Kata kunci: sebagian kode, nama, atau kategori bahan.'),
  category: z
    .string()
    .trim()
    .min(1)
    .max(64)
    .optional()
    .describe('Batasi ke satu kategori bahan, misalnya "beras".'),
});
export type SearchCatalogArgs = z.infer<typeof SearchCatalogArgsSchema>;

export const searchCatalogTool: ToolSchemaDefinition<typeof SearchCatalogArgsSchema> = {
  name: 'search_catalog',
  description:
    'Cari bahan di katalog dan lihat statusnya: wajib lewat portal (R9) atau dilarang (R4). Katalog ini belum memuat harga lokapasar — harga datang dari tool lain (get_reference_price, dan penawaran pemasok); jangan dipakai untuk menaksir harga.',
  argsSchema: SearchCatalogArgsSchema,
};
