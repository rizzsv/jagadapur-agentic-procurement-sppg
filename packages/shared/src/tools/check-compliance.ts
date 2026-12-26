import { z } from 'zod';

import type { ToolSchemaDefinition } from './tool-declaration.js';

/**
 * Which rules run (AI_AGENT.md §3, PRD.md §7).
 *
 * The phase is an argument rather than read from the run's context, unlike
 * `sppgId` or `asOf`: a run in SOURCE may legitimately re-check settlement
 * rules for a period it is closing, and the phase decides which *rules* run,
 * not which *data* is readable. The blast radius is therefore "a different
 * subset of this run's own rules", which is not a widening.
 */
export const CompliancePhaseSchema = z.enum(['SOURCE', 'SETTLE']);
export type CompliancePhase = z.infer<typeof CompliancePhaseSchema>;

const ID_LIST_LIMIT = 50;

export const CheckComplianceArgsSchema = z.strictObject({
  phase: CompliancePhaseSchema.describe(
    'Wajib, dan hanya boleh "SOURCE" atau "SETTLE", persis seperti itu. "SOURCE" menilai draf PO, menu dan porsi (R1-R6, R9, R10); "SETTLE" menilai nota dan penerimaan (R7, R8). Contoh sebelum meminta G1: {"phase":"SOURCE"}.',
  ),
  poDraftIds: z
    .array(z.string().trim().min(1))
    .max(ID_LIST_LIMIT)
    .optional()
    .describe(
      'Batasi ke draf PO tertentu. Kosongkan untuk menilai semua draf PO periode ini (biasanya yang Anda mau).',
    ),
  invoiceIds: z
    .array(z.string().trim().min(1))
    .max(ID_LIST_LIMIT)
    .optional()
    .describe('Fase SETTLE: batasi ke nota tertentu. Kosongkan untuk semua nota periode ini.'),
});
export type CheckComplianceArgs = z.infer<typeof CheckComplianceArgsSchema>;

export const checkComplianceTool: ToolSchemaDefinition<typeof CheckComplianceArgsSchema> = {
  name: 'check_compliance',
  description:
    'Nilai draf PO (fase SOURCE) atau nota dan penerimaan (fase SETTLE) terhadap aturan R1-R10 dan kembalikan verdict beserta daftar pelanggaran. Wajib dipanggil sebelum request_approval; jangan menilai kepatuhan sendiri dari angka tool lain.',
  argsSchema: CheckComplianceArgsSchema,
};
