/**
 * `request_approval` — tool 12 (AI_AGENT.md §3, T-38 decision 5).
 *
 * The argument list is the security decision in this file. The model sends a
 * gate, the ids it wants covered, and why — and nothing else. It does **not**
 * send the payload. The payload is built server-side from the database
 * (decision 3), because an approval whose content came from the model would be
 * an approval for whatever the model chose to describe, and the card would
 * faithfully render the description rather than the orders.
 *
 * Likewise no amount, no supplier list and no hash: every one of those is
 * derived from rows the model cannot write except through a tool that already
 * validated them.
 *
 * Pure module: Zod only.
 */

import { z } from 'zod';

import { ApprovalGateSchema, UserRoleSchema } from '../enums.js';

import { OutsideTextSchema } from '../untrusted/outside-text.js';

import type { ToolSchemaDefinition } from './tool-declaration.js';

/** Most drafts, invoices or payments one approval may cover. */
export const APPROVAL_TARGET_LIMIT = 50;

/** Shortest reason the agent may give. Short enough to be one sentence. */
export const APPROVAL_REASON_MIN_LENGTH = 10;

export const RequestApprovalArgsSchema = z.strictObject({
  gate: ApprovalGateSchema.describe(
    'G1 untuk mengirim draf PO, G2 untuk pengecualian aturan, G3 untuk retur atau potong tagihan, G4 pembayaran, G5 kunci laporan.',
  ),
  targetIds: z
    .array(z.string().trim().min(1))
    .max(APPROVAL_TARGET_LIMIT)
    .optional()
    .describe(
      'Id yang diminta disetujui. Untuk G1 kosongkan: semua draf PO periode ini ikut. Untuk G3 wajib: satu nomor PO yang disebut di tujuan. Untuk G4 wajib: nomor tagihan yang disebut di tujuan. Untuk G5 kosongkan: periodenya ditentukan server.',
    ),
  reason: z
    .string()
    .trim()
    .min(APPROVAL_REASON_MIN_LENGTH)
    .max(500)
    .describe(
      'Satu atau dua kalimat: kenapa aksi ini perlu disetujui sekarang. Dibaca manusia di kartu persetujuan.',
    ),
});
export type RequestApprovalArgs = z.infer<typeof RequestApprovalArgsSchema>;

export const requestApprovalTool: ToolSchemaDefinition<typeof RequestApprovalArgsSchema> = {
  name: 'request_approval',
  description:
    'Minta persetujuan manusia untuk satu gerbang dan hentikan run sampai ada keputusan. Panggil ini sebelum aksi ke pihak luar; untuk G1 jalankan check_compliance lebih dulu, dan jangan memanggilnya kalau verdict-nya BLOCKED atau alokasinya INFEASIBLE — tidak ada gerbang yang bisa memperbaikinya.',
  argsSchema: RequestApprovalArgsSchema,
};

/** What the tool hands back to the model once the gate is open and waiting. */
export const RequestApprovalResultSchema = z.strictObject({
  approvalId: z.string().min(1),
  gate: ApprovalGateSchema,
  status: z.literal('WAITING_APPROVAL'),
  summary: z.string().min(1),
  payloadHash: z.string().length(64),
  expiresAt: z.iso.datetime(),
  /** Roles the run is waiting on, so the model can say who it is waiting for. */
  requiredRoles: z.array(UserRoleSchema).min(1),
  /** What people outside wrote about this: delivery notes at G3, bill lines at G4, the report's at G5. */
  outsideTexts: z.array(OutsideTextSchema).optional(),
});
export type RequestApprovalResult = z.infer<typeof RequestApprovalResultSchema>;
