/**
 * `schedule_payment` — the second tool that leaves the building (T-43).
 *
 * Class `external`, gated by G4. Two approvers, because a payment is the one
 * action with money leaving: the Kepala SPPG and the Mitra both have to say
 * yes (`REQUIRED_ROLES_BY_GATE` in `approval/gate.ts`).
 *
 * What the model may say is *which* invoices and *when*. Never how much, never
 * to which account. The amount comes from the invoice rows and the account from
 * `Supplier` at the moment of payment — the payload G4 hashed carries the
 * account hash, which is what makes a changed account break the approval rather
 * than silently redirect the money (BACKEND.md §6).
 *
 * Pure module: Zod only.
 */

import { z } from 'zod';

import type { ToolSchemaDefinition } from './tool-declaration.js';

/** Most invoices one payment run may cover (APPROVAL_TARGET_LIMIT). */
export const SCHEDULE_PAYMENT_LIMIT = 50;

export const SchedulePaymentArgsSchema = z.strictObject({
  approvalId: z
    .string()
    .trim()
    .min(1)
    .describe(
      'Id persetujuan G4 yang sudah disetujui kedua penyetuju. Tanpa ini gerbang menolak.',
    ),
  invoiceIds: z
    .array(z.string().trim().min(1))
    .min(1)
    .max(SCHEDULE_PAYMENT_LIMIT)
    .describe('Invoice yang dibayar. Harus yang dicakup persetujuan, dan belum berstatus PAID.'),
  scheduledFor: z.iso
    .date()
    .describe('Tanggal pembayaran dijadwalkan, format YYYY-MM-DD. Tidak boleh di masa lalu.'),
});
export type SchedulePaymentArgs = z.infer<typeof SchedulePaymentArgsSchema>;

export const schedulePaymentTool: ToolSchemaDefinition<typeof SchedulePaymentArgsSchema> = {
  name: 'schedule_payment',
  description:
    'Jadwalkan pembayaran invoice. Butuh approvalId G4 yang sudah disetujui Kepala SPPG dan Mitra. Rekening pemasok tidak dikirim sebagai argumen: gerbang membandingkannya dengan rekening yang tercatat, dan menolak kalau berubah setelah disetujui. Jangan membayar invoice yang belum cocok dengan penerimaan barang, dan jangan mengulang untuk invoice yang sudah PAID.',
  argsSchema: SchedulePaymentArgsSchema,
};

/** One invoice's outcome, whether it succeeded or not. */
export const ScheduledPaymentOutcomeSchema = z.strictObject({
  invoiceId: z.string().min(1),
  invoiceNumber: z.string().min(1),
  amountRupiah: z.string().regex(/^\d+$/),
  status: z.enum(['SENT', 'FAILED']),
  reference: z.string().nullable(),
  failureReason: z.string().nullable(),
});
export type ScheduledPaymentOutcome = z.infer<typeof ScheduledPaymentOutcomeSchema>;

export const SchedulePaymentResultSchema = z.strictObject({
  invoiceCount: z.int().nonnegative(),
  sentCount: z.int().nonnegative(),
  failedCount: z.int().nonnegative(),
  totalRupiah: z.string().regex(/^\d+$/),
  payments: z.array(ScheduledPaymentOutcomeSchema),
});
export type SchedulePaymentResult = z.infer<typeof SchedulePaymentResultSchema>;
