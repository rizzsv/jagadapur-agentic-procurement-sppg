/**
 * `propose_return` — claiming a short or damaged delivery back (T-49).
 *
 * Class `external`, gated by G3. What the model may say is which approval. The
 * delivery, the lines and the amounts come from the payload the Kepala SPPG
 * signed; the optional argument can only repeat it.
 *
 * Pure module: Zod only.
 */

import { z } from 'zod';

import { SupplierClaimKindSchema } from '../enums.js';

import type { ToolSchemaDefinition } from './tool-declaration.js';

export const ProposeReturnArgsSchema = z.strictObject({
  approvalId: z
    .string()
    .trim()
    .min(1)
    .describe('Id persetujuan G3 yang sudah disetujui Kepala SPPG. Tanpa ini gerbang menolak.'),
  goodsReceiptId: z
    .string()
    .trim()
    .min(1)
    .optional()
    .describe(
      'Biasanya dikosongkan: yang diklaim selalu penerimaan yang disetujui di G3. Kalau diisi, harus persis sama.',
    ),
});
export type ProposeReturnArgs = z.infer<typeof ProposeReturnArgsSchema>;

export const proposeReturnTool: ToolSchemaDefinition<typeof ProposeReturnArgsSchema> = {
  name: 'propose_return',
  description:
    'Ajukan retur atau potong tagihan ke pemasok sesuai yang disetujui di G3. Butuh approvalId G3 yang sudah disetujui Kepala SPPG. Hasilnya berarti klaim diantrekan, belum diterima pemasok. Jangan mengulang setelah persetujuan terpakai.',
  argsSchema: ProposeReturnArgsSchema,
};

/** What is true when the tool answers: the claim is queued, nothing more. */
export const ProposeReturnResultSchema = z.strictObject({
  claimId: z.string().min(1),
  kind: SupplierClaimKindSchema,
  totalClaimRupiah: z.string().regex(/^\d+$/),
  status: z.literal('QUEUED'),
});
export type ProposeReturnResult = z.infer<typeof ProposeReturnResultSchema>;
