/**
 * `lock_period`: closes the period its G5 was signed for (T-51).
 *
 * Gated like the tools that leave the building, although it writes only here:
 * nothing can be recorded in a period after it, and nothing reopens one.
 *
 * Pure module: Zod only.
 */

import { z } from 'zod';

import type { ToolSchemaDefinition } from './tool-declaration.js';

export const LockPeriodArgsSchema = z.strictObject({
  approvalId: z
    .string()
    .trim()
    .min(1)
    .describe('Id persetujuan G5 yang sudah disetujui Kepala SPPG. Tanpa ini gerbang menolak.'),
});
export type LockPeriodArgs = z.infer<typeof LockPeriodArgsSchema>;

export const lockPeriodTool: ToolSchemaDefinition<typeof LockPeriodArgsSchema> = {
  name: 'lock_period',
  description:
    'Kunci periode yang laporannya disetujui di G5. Butuh approvalId G5 yang sudah disetujui. Sesudah ini semua perubahan ke periode itu ditolak. Kalau datanya berubah sejak disetujui, gerbang menolak dan periode tetap terbuka. Jangan mengulang setelah persetujuan terpakai.',
  argsSchema: LockPeriodArgsSchema,
};

const RupiahSchema = z.string().regex(/^\d+$/);

export const LockPeriodResultSchema = z.strictObject({
  status: z.literal('LOCKED'),
  periodSequence: z.int().positive(),
  lockedAt: z.iso.datetime(),
  realisasiRupiah: RupiahSchema,
  carryOutRupiah: RupiahSchema,
  exceptionCount: z.int().nonnegative(),
  reportHash: z.string().length(64),
});
export type LockPeriodResult = z.infer<typeof LockPeriodResultSchema>;
