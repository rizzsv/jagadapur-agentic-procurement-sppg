/**
 * `schedule_payment` — the second tool that leaves the building (T-43).
 *
 * Class `external`, gated by G4. Two approvers, because a payment is the one
 * action with money leaving: the Kepala SPPG and the Mitra both have to say
 * yes (`REQUIRED_ROLES_BY_GATE` in `approval/gate.ts`).
 *
 * What the model may say is which approval. The invoices, the amounts, the day
 * and the account all come from the payload both approvers signed; the optional
 * arguments can only repeat it. A changed account breaks the approval rather
 * than silently redirecting the money (BACKEND.md §6).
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
    .describe('Id persetujuan G4 yang sudah disetujui kedua penyetuju. Tanpa ini gerbang menolak.'),
  invoiceIds: z
    .array(z.string().trim().min(1))
    .max(SCHEDULE_PAYMENT_LIMIT)
    .optional()
    .describe(
      'Biasanya dikosongkan: yang dijadwalkan selalu semua invoice yang disetujui di G4. Kalau diisi, harus persis sama dengan daftar itu.',
    ),
  scheduledFor: z.iso
    .date()
    .optional()
    .describe('Biasanya dikosongkan. Kalau diisi, harus sama dengan tanggal yang disetujui di G4.'),
});
export type SchedulePaymentArgs = z.infer<typeof SchedulePaymentArgsSchema>;

export const schedulePaymentTool: ToolSchemaDefinition<typeof SchedulePaymentArgsSchema> = {
  name: 'schedule_payment',
  description:
    'Masukkan pembayaran invoice yang disetujui di G4 ke antrean. Butuh approvalId G4 yang sudah disetujui Kepala SPPG dan Mitra. Hasilnya berarti pembayaran diantrekan, belum dibayar. Kalau rekening pemasok berubah, gerbang menolak dan pembayaran ditahan. Jangan mengulang setelah persetujuan terpakai.',
  argsSchema: SchedulePaymentArgsSchema,
};

/** One approved payment, now waiting in the outbox. */
export const QueuedPaymentSchema = z.strictObject({
  invoiceId: z.string().min(1),
  invoiceNumber: z.string().min(1),
  supplierCode: z.string().min(1),
  amountRupiah: z.string().regex(/^\d+$/),
});
export type QueuedPayment = z.infer<typeof QueuedPaymentSchema>;

/**
 * What is true when the tool answers: these payments are queued.
 *
 * The payment rail has not been asked yet, so nothing here may read as paid.
 * The outcome arrives later on the `Payment` row and in the audit trail.
 */
export const SchedulePaymentResultSchema = z.strictObject({
  queuedCount: z.int().positive(),
  totalRupiah: z.string().regex(/^\d+$/),
  scheduledFor: z.iso.date(),
  payments: z.array(QueuedPaymentSchema).min(1),
});
export type SchedulePaymentResult = z.infer<typeof SchedulePaymentResultSchema>;
