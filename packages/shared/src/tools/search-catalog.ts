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
    'Cari bahan di katalog beserta harga lokapasar termurah pada tanggal run dan statusnya: wajib lewat portal (R9) atau dilarang (R4). Harga lokapasar hanya indikatif untuk menyaring kandidat; jangan dipakai sebagai batas kepatuhan — batas HET/HAP dibaca lewat get_reference_price dan harga yang mengikat datang dari penawaran pemasok.',
  argsSchema: SearchCatalogArgsSchema,
};
