import { z } from 'zod';

import { ServiceDateSchema } from './common.js';
import type { ToolSchemaDefinition } from './tool-declaration.js';

export const GetMenuPlanArgsSchema = z.strictObject({
  startDate: ServiceDateSchema.optional().describe(
    'Tanggal awal rentang (YYYY-MM-DD). Kosongkan untuk mulai dari awal periode.',
  ),
  endDate: ServiceDateSchema.optional().describe(
    'Tanggal akhir rentang (YYYY-MM-DD). Kosongkan untuk sampai akhir periode.',
  ),
});
export type GetMenuPlanArgs = z.infer<typeof GetMenuPlanArgsSchema>;

export const getMenuPlanTool: ToolSchemaDefinition<typeof GetMenuPlanArgsSchema> = {
  name: 'get_menu_plan',
  description:
    'Baca menu dan jumlah porsi per hari untuk periode yang sedang berjalan, maksimal 10 hari. Pakai ini sebagai langkah pertama sebelum menghitung kebutuhan; jangan dipakai untuk mengubah menu atau untuk mencari harga.',
  argsSchema: GetMenuPlanArgsSchema,
};
