/**
 * `draft_period_report`: what the period cost and what is still open (T-51).
 *
 * No arguments. The period was chosen by the server when the run started, and
 * an argument naming one would let the model report on another.
 *
 * Pure module: Zod only.
 */

import { z } from 'zod';

import { PeriodOpenItemSchema } from '../report/period-report.js';

import type { ToolSchemaDefinition } from './tool-declaration.js';

export const DraftPeriodReportArgsSchema = z.strictObject({});
export type DraftPeriodReportArgs = z.infer<typeof DraftPeriodReportArgsSchema>;

export const draftPeriodReportTool: ToolSchemaDefinition<typeof DraftPeriodReportArgsSchema> = {
  name: 'draft_period_report',
  description:
    'Susun laporan periode yang sedang ditutup: pagu, realisasi, sisa dana, pengecualian, dan pekerjaan yang masih terbuka. Periode ditentukan server. Tidak mengunci apa pun. Jangan menghitung angkanya sendiri, dan jangan meminta G5 selama openItems belum kosong.',
  argsSchema: DraftPeriodReportArgsSchema,
};

const RupiahSchema = z.string().regex(/^\d+$/);

/** Counts and figures only: what people wrote stays in the report itself. */
export const DraftPeriodReportResultSchema = z.strictObject({
  periodSequence: z.int().positive(),
  startDate: z.iso.date(),
  endDate: z.iso.date(),
  paguRupiah: RupiahSchema,
  committedRupiah: RupiahSchema,
  invoicedRupiah: RupiahSchema,
  claimedRupiah: RupiahSchema,
  realisasiRupiah: RupiahSchema,
  carryOutRupiah: RupiahSchema,
  overspendRupiah: RupiahSchema,
  exceptionCount: z.int().nonnegative(),
  openItems: z.array(PeriodOpenItemSchema),
  reportHash: z.string().length(64),
});
export type DraftPeriodReportResult = z.infer<typeof DraftPeriodReportResultSchema>;
