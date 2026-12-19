import { z } from 'zod';

import { MENU_DAY_LIMIT, ServiceDateSchema } from './common.js';
import type { ToolSchemaDefinition } from './tool-declaration.js';

export const ComputeRequirementsArgsSchema = z.strictObject({
  serviceDates: z
    .array(ServiceDateSchema)
    .min(1)
    .max(MENU_DAY_LIMIT)
    .optional()
    .describe('Daftar tanggal layanan (YYYY-MM-DD). Kosongkan untuk seluruh periode.'),
});
export type ComputeRequirementsArgs = z.infer<typeof ComputeRequirementsArgsSchema>;

export const computeRequirementsTool: ToolSchemaDefinition<typeof ComputeRequirementsArgsSchema> = {
  name: 'compute_requirements',
  description:
    'Hitung kebutuhan bahan dari menu: gram per porsi x porsi, ditambah susut, dikurangi stok terakhir. Pakai ini untuk menentukan jumlah yang perlu dibeli; jangan hitung sendiri dan jangan dipakai untuk menaksir biaya.',
  argsSchema: ComputeRequirementsArgsSchema,
};
