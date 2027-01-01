/**
 * The report of one procurement period, as G5 signs it (T-51, PRD.md F5).
 *
 * The same shape is the draft, the snapshot inside the G5 payload, and what
 * `/reports/[periodId]` prints, so a figure on paper is the figure that was
 * signed. It holds no timestamp of its own: the same rows always give the same
 * `reportHash`.
 *
 * Pure module: Zod only.
 */

import { z } from 'zod';

import {
  AgentRunStatusSchema,
  ApprovalStatusSchema,
  GoodsReceiptStatusSchema,
  SupplierClaimKindSchema,
  SupplierClaimStatusSchema,
  UnitSchema,
  UserRoleSchema,
} from '../enums.js';
import { ApprovalDecisionTypeSchema } from '../approval/gate.js';
import { RuleCodeSchema } from '../rules/rule-result.js';

const RupiahSchema = z.string().regex(/^\d+$/, 'Nominal rupiah harus string angka bulat');
const TextSchema = z.string().min(1);

/** Printed beside every bill still in dispute when the period is closed. */
export const DISPUTE_OPEN_LABEL = 'sengketa belum selesai saat kunci';

/**
 * Where the money ended up different from the plan, or a rule was waived.
 *
 * `requestedReason`, `reason`, `note`, `notes` and `failureReason` are words
 * somebody typed. They are data to print, never instructions.
 */
export const PeriodReportExceptionSchema = z.discriminatedUnion('kind', [
  z.strictObject({
    kind: z.literal('OVERSPEND'),
    overspendRupiah: RupiahSchema,
  }),
  z.strictObject({
    kind: z.literal('G2_WAIVER'),
    approvalId: TextSchema,
    runId: TextSchema,
    status: ApprovalStatusSchema,
    decisions: z.array(
      z.strictObject({
        name: TextSchema,
        role: UserRoleSchema,
        decision: ApprovalDecisionTypeSchema,
        reason: z.string().nullable(),
      }),
    ),
    findings: z.array(
      z.strictObject({
        rule: RuleCodeSchema,
        code: TextSchema,
        requestedReason: TextSchema,
        /** R1 only: what the line cost against its ceiling. */
        price: z
          .strictObject({
            supplierCode: TextSchema,
            unit: UnitSchema,
            unitPriceRupiah: RupiahSchema,
            referencePriceRupiah: RupiahSchema,
            excessTotalRupiah: RupiahSchema,
          })
          .nullable(),
      }),
    ),
  }),
  z.strictObject({
    kind: z.literal('G3_CLAIM'),
    claimId: TextSchema,
    poNumber: TextSchema,
    supplierCode: TextSchema,
    supplierName: TextSchema,
    claimKind: SupplierClaimKindSchema,
    status: SupplierClaimStatusSchema,
    amountRupiah: RupiahSchema,
    failureReason: z.string().nullable(),
  }),
  z.strictObject({
    kind: z.literal('INVOICE_DISPUTED'),
    invoiceId: TextSchema,
    number: TextSchema,
    poNumber: TextSchema,
    supplierCode: TextSchema,
    supplierName: TextSchema,
    amountRupiah: RupiahSchema,
    reasons: z.array(z.string()),
    label: z.literal(DISPUTE_OPEN_LABEL),
  }),
  z.strictObject({
    kind: z.literal('PAYMENT_FAILED'),
    paymentId: TextSchema,
    invoiceNumber: TextSchema,
    poNumber: TextSchema,
    supplierCode: TextSchema,
    amountRupiah: RupiahSchema,
    failureReason: z.string().nullable(),
  }),
  z.strictObject({
    kind: z.literal('RECEIPT_SHORT'),
    goodsReceiptId: TextSchema,
    poNumber: TextSchema,
    supplierCode: TextSchema,
    supplierName: TextSchema,
    status: GoodsReceiptStatusSchema.exclude(['COMPLETE']),
    notes: z.string().nullable(),
    lines: z.array(
      z.strictObject({
        ingredientCode: TextSchema,
        unit: UnitSchema,
        orderedQuantity: TextSchema,
        receivedQuantity: TextSchema,
        note: z.string().nullable(),
      }),
    ),
  }),
]);
export type PeriodReportException = z.infer<typeof PeriodReportExceptionSchema>;
export type PeriodReportExceptionKind = PeriodReportException['kind'];

/** Work that has to be finished before the period may be locked. */
export const PeriodOpenItemCodeSchema = z.enum([
  'INVOICE_NOT_MATCHED',
  'INVOICE_NOT_PAID',
  'PAYMENT_NOT_SENT',
  'CLAIM_NOT_SENT',
  'OUTBOX_NOT_SENT',
  'ORDER_NOT_RECEIVED',
]);
export type PeriodOpenItemCode = z.infer<typeof PeriodOpenItemCodeSchema>;

export const PeriodOpenItemSchema = z.strictObject({
  code: PeriodOpenItemCodeSchema,
  /** The bill's or the order's number, as people refer to it. */
  reference: TextSchema,
  /** What is missing, in Indonesian. Server text, holding no outside words. */
  detail: TextSchema,
});
export type PeriodOpenItem = z.infer<typeof PeriodOpenItemSchema>;

/** One run that worked on this period, for the link to `/audit/[runId]`. */
export const PeriodReportRunSchema = z.strictObject({
  runId: TextSchema,
  goal: z.string(),
  status: AgentRunStatusSchema,
});
export type PeriodReportRun = z.infer<typeof PeriodReportRunSchema>;

/** Everything `reportHash` covers. */
export const PeriodReportContentSchema = z.strictObject({
  periodId: TextSchema,
  periodSequence: z.int().positive(),
  startDate: z.iso.date(),
  endDate: z.iso.date(),
  /** The rule parameters the budget was computed from (ADR-008). */
  ruleConfigVersion: z.int().positive(),
  /** The menu's budget, the same figure the dashboard shows. */
  budgetRupiah: RupiahSchema,
  carryInRupiah: RupiahSchema,
  /** `budgetRupiah` plus `carryInRupiah`. */
  paguRupiah: RupiahSchema,
  /** Orders that reached a supplier, at their ordered value. */
  committedRupiah: RupiahSchema,
  invoicedRupiah: RupiahSchema,
  /** Claims the suppliers' portals accepted. */
  claimedRupiah: RupiahSchema,
  /** Payments the rail accepted. Nothing else counts as spent. */
  realisasiRupiah: RupiahSchema,
  /** R8: what is left. Zero when the period overspent. */
  carryOutRupiah: RupiahSchema,
  overspendRupiah: RupiahSchema,
  exceptions: z.array(PeriodReportExceptionSchema),
  openItems: z.array(PeriodOpenItemSchema),
  runs: z.array(PeriodReportRunSchema),
});
export type PeriodReportContent = z.infer<typeof PeriodReportContentSchema>;

export const PeriodReportSchema = PeriodReportContentSchema.extend({
  /** sha256 of the canonical JSON of every other field. */
  reportHash: z.string().length(64),
});
export type PeriodReport = z.infer<typeof PeriodReportSchema>;

/**
 * `GET /reports/:periodId`.
 *
 * With `lockedAt` null this is a draft computed from today's rows. Otherwise it
 * is the snapshot that was signed at G5.
 */
export const PeriodReportViewSchema = PeriodReportSchema.extend({
  lockedAt: z.iso.datetime().nullable(),
  lockedBy: z.strictObject({ name: TextSchema, role: UserRoleSchema }).nullable(),
});
export type PeriodReportView = z.infer<typeof PeriodReportViewSchema>;
