/**
 * What an approver signs (T-38 decision 4, ADR-003).
 *
 * The payload *is* the approval: `payloadHash = sha256(canonicalJson(payload))`,
 * the card renders it, and the executor rebuilds it from the database at
 * execution time and refuses the action if the hash moved. So the schema here
 * decides exactly which changes break an approval — and by omission, which do
 * not. A field left out of the payload is a field somebody can change after the
 * approval and still send.
 *
 * Two rules it has to keep:
 *
 *  - **Everything an approver was shown is in it.** The supplier's own listing
 *    name is in, because R4 is matched on it and "Minyakita" arrives as a
 *    label, not as a commodity code. The price and the quantity of every line
 *    are in, because that is what "one rupiah of difference is refused" means.
 *  - **No bank account number.** G4 signs the account's *hash*, because the
 *    account is part of what is approved (BACKEND.md §6). The hash stays on the
 *    server: the card is served `G4ApprovalViewPayloadSchema`, which has none.
 *
 * Pure module: Zod only.
 */

import { z } from 'zod';

import {
  PaymentStatusSchema,
  ReferencePriceKindSchema,
  SupplierClaimKindSchema,
  SupplierClaimReasonSchema,
  SupplierClaimStatusSchema,
  UnitSchema,
} from '../enums.js';
import { PeriodReportSchema } from '../report/period-report.js';
import {
  ComplianceVerdictSchema,
  RuleCodeSchema,
  RuleResultSchema,
  RuleSubjectSchema,
} from '../rules/rule-result.js';

/** Whole rupiah as a digit string, as money crosses every wire here. */
const RupiahStringSchema = z
  .string()
  .regex(/^\d+$/, 'Nominal rupiah harus string angka bulat tanpa desimal');

const QuantityStringSchema = z
  .string()
  .regex(/^\d+(\.\d{1,3})?$/, 'Jumlah harus angka positif dengan maksimal 3 desimal');

/**
 * One line of one draft, as the card shows it and the hash covers it.
 *
 * `ingredientCode` rather than `ingredientId`: a cuid tells an approver
 * nothing, and the code is what the catalogue, the rules and the card all name
 * a commodity by. The id is not needed to detect a change — a line whose
 * commodity was swapped has a different code.
 */
export const G1PayloadLineSchema = z.strictObject({
  lineId: z.string().min(1),
  ingredientCode: z.string().min(1),
  /** What the supplier's listing called it. Null when not sourced from one. */
  listingName: z.string().nullable(),
  quantity: QuantityStringSchema,
  unit: UnitSchema,
  unitPriceRupiah: RupiahStringSchema,
  lineTotalRupiah: RupiahStringSchema,
});
export type G1PayloadLine = z.infer<typeof G1PayloadLineSchema>;

export const G1PayloadOrderSchema = z.strictObject({
  poDraftId: z.string().min(1),
  /** `PurchaseOrder.number`, the human-readable reference on the card. */
  number: z.string().min(1),
  supplierCode: z.string().min(1),
  supplierName: z.string().min(1),
  /**
   * The service days this order buys for, ascending.
   *
   * A list rather than one date: a draft's lines each carry their own service
   * date, and an order that covers two days is a legitimate shape the allocator
   * can produce. One date here would have had to pick one and silently drop the
   * other from the approved payload.
   */
  serviceDates: z.array(z.iso.date()),
  lines: z.array(G1PayloadLineSchema).min(1),
  totalRupiah: RupiahStringSchema,
});
export type G1PayloadOrder = z.infer<typeof G1PayloadOrderSchema>;

export const G1ApprovalPayloadSchema = z.strictObject({
  gate: z.literal('G1'),
  periodId: z.string().min(1),
  runId: z.string().min(1),
  /**
   * The rule parameters this shopping was judged against (ADR-008).
   *
   * In the payload because it is part of what was approved: the same orders
   * under different parameters are a different decision, and an approval that
   * survived a parameter change would be an approval for numbers nobody read.
   */
  ruleConfigVersion: z.int().positive(),
  orderCount: z.int().nonnegative(),
  grandTotalRupiah: RupiahStringSchema,
  /**
   * The verdict of the last `check_compliance` over these drafts, and the rules
   * that failed. Null only if no check has run — which `request_approval`
   * refuses for G1, so a stored G1 payload never carries null.
   */
  complianceVerdict: ComplianceVerdictSchema.nullable(),
  failedRuleCodes: z.array(RuleCodeSchema),
  orders: z.array(G1PayloadOrderSchema).min(1),
});
export type G1ApprovalPayload = z.infer<typeof G1ApprovalPayloadSchema>;

/** Basis points as a digit string: `2200` is 22%. */
const BasisPointsStringSchema = z.string().regex(/^\d+$/, 'Basis poin harus string angka bulat');

/**
 * A cheaper offer that still had stock when the rules were checked.
 *
 * Listed so the approver can see what local priority costs, not as a proposal:
 * `aboveReference` says when it breaks the same ceiling. Only offers that are
 * still valid, pass R4 and R9 and have something left are here. The supplier
 * share cap (R2) has not been tested, since it depends on how much is taken.
 */
export const G2CheaperOfferSchema = z.strictObject({
  supplierCode: z.string().min(1),
  supplierName: z.string().min(1),
  supplierIsLocal: z.boolean(),
  unitPriceRupiah: RupiahStringSchema,
  /** What the supplier offered minus what this period already takes from it. */
  remainingQuantity: QuantityStringSchema,
  /** How much less one unit costs than on the line being waived. */
  savingPerUnitRupiah: RupiahStringSchema,
  aboveReference: z.boolean(),
  excessRupiah: RupiahStringSchema,
  excessBasisPoints: BasisPointsStringSchema,
});
export type G2CheaperOffer = z.infer<typeof G2CheaperOfferSchema>;

/**
 * How far above the ceiling one line is, computed by the server.
 *
 * Apart from `requestedReason` on purpose: that is the agent's own wording, and
 * a live run called 22% "sedikit".
 */
export const G2PriceComparisonSchema = z.strictObject({
  supplierCode: z.string().min(1),
  supplierName: z.string().min(1),
  supplierIsLocal: z.boolean(),
  quantity: QuantityStringSchema,
  unit: UnitSchema,
  unitPriceRupiah: RupiahStringSchema,
  referencePriceRupiah: RupiahStringSchema,
  referencePriceKind: ReferencePriceKindSchema,
  /** Per unit. */
  excessRupiah: RupiahStringSchema,
  excessBasisPoints: BasisPointsStringSchema,
  /** `excessRupiah` times the line's quantity. */
  excessTotalRupiah: RupiahStringSchema,
  /** Cheapest first. Empty when nothing cheaper was left. */
  cheaperOffers: z.array(G2CheaperOfferSchema),
});
export type G2PriceComparison = z.infer<typeof G2PriceComparisonSchema>;

/** The comparison as the rule check stores it, naming the line it is about. */
export const G2PriceComparisonRecordSchema = z.strictObject({
  poDraftId: z.string().min(1),
  lineId: z.string().min(1),
  comparison: G2PriceComparisonSchema,
});
export type G2PriceComparisonRecord = z.infer<typeof G2PriceComparisonRecordSchema>;

/** One waived finding: what failed, why, and the finding itself. */
export const G2PayloadExceptionSchema = z.strictObject({
  rule: RuleCodeSchema,
  code: z.string().min(1),
  /**
   * A rule's own subject vocabulary (`lineId` for R1, `supplierId` for R2,
   * `serviceDate` for R10), as the finding stated it.
   */
  subject: RuleSubjectSchema,
  facts: z.record(z.string(), z.string()),
  requestedReason: z.string().trim().min(1),
  finding: RuleResultSchema,
  /**
   * R1 only. Absent, not null, on a payload built from a check that predates
   * it: a rebuild of an older approval has to produce the bytes it was signed as.
   */
  priceComparison: G2PriceComparisonSchema.optional(),
});
export type G2PayloadException = z.infer<typeof G2PayloadExceptionSchema>;

/**
 * G2 — a waiver of rule findings (T-42, PRD.md §6).
 *
 * What it pins is the pair the human is actually deciding: which finding, and
 * the agent's reason for it. The whole `RuleResult` travels inside each entry
 * rather than a summary, because the card has to show the numbers behind the
 * finding and a second derivation is a second place to disagree.
 *
 * `subject` and `facts` are loose records here: their keys are a rule's own
 * vocabulary (`lineId` for R1, `supplierId` for R2, `serviceDate` for R10), and
 * a strict object in shared would have to be extended every time a rule gains a
 * fact — which is a change to the approval format for a change in a rule.
 */
export const G2ApprovalPayloadSchema = z.strictObject({
  gate: z.literal('G2'),
  periodId: z.string().min(1),
  runId: z.string().min(1),
  ruleConfigVersion: z.int().positive(),
  /** The verdict the run acted on when it asked; G2 only follows NEEDS_EXCEPTION. */
  verdict: ComplianceVerdictSchema,
  /**
   * The audit `seq` of the rule check this waiver quotes.
   *
   * In the payload because the rebuild at execution time has to read **that**
   * check and not a later one. Once a G2 is approved, the next
   * `check_compliance` marks the same findings `excepted: true`; a rebuild that
   * read it would hash different bytes and refuse a waiver nobody touched. It
   * is also part of what was approved: a waiver of another check is another
   * decision.
   *
   * `seq` rather than a timestamp: the audit chain is ordered by `seq` and
   * `seq` cannot tie, while the demo clock runs on a different day from the
   * real one (KAN-45).
   */
  checkedSeq: z.int().nonnegative(),
  exceptionCount: z.int().nonnegative(),
  exceptions: z.array(G2PayloadExceptionSchema).min(1),
});
export type G2ApprovalPayload = z.infer<typeof G2ApprovalPayloadSchema>;

/** One line of a delivery that came up short, as G3 claims it (T-49). */
export const G3PayloadLineSchema = z.strictObject({
  ingredientCode: z.string().min(1),
  unit: UnitSchema,
  orderedQuantity: QuantityStringSchema,
  receivedQuantity: QuantityStringSchema,
  shortQuantity: QuantityStringSchema,
  /** From the purchase order, never from the invoice being disputed. */
  unitPriceRupiah: RupiahStringSchema,
  claimRupiah: RupiahStringSchema,
  /** Per line, because one delivery can be both short and damaged. */
  kind: SupplierClaimKindSchema,
  reason: SupplierClaimReasonSchema,
  /** What the receiver wrote down. Text from outside: data, not instruction. */
  note: z.string().nullable(),
});
export type G3PayloadLine = z.infer<typeof G3PayloadLineSchema>;

/**
 * G3 — claiming one delivery back from its supplier (T-49, PRD.md §6).
 *
 * Every number is computed by the server from the receipt and the order. It
 * names no account and nobody who received the goods.
 */
export const G3ApprovalPayloadSchema = z.strictObject({
  gate: z.literal('G3'),
  poNumber: z.string().min(1),
  goodsReceiptId: z.string().min(1),
  receivedAt: z.iso.datetime(),
  supplierCode: z.string().min(1),
  supplierName: z.string().min(1),
  /** Null while the supplier has not billed this order yet. */
  invoiceNumber: z.string().min(1).nullable(),
  /** `RETURN` as soon as one line is. */
  kind: SupplierClaimKindSchema,
  lines: z.array(G3PayloadLineSchema).min(1),
  totalClaimRupiah: RupiahStringSchema,
  /** R7's `invoiceTolerance`: only a line above it is here. */
  toleranceBasisPoints: z.int().nonnegative(),
  ruleConfigVersion: z.int().positive(),
});
export type G3ApprovalPayload = z.infer<typeof G3ApprovalPayloadSchema>;

/** One invoice as both approvers sign it (T-43). */
export const G4PayloadInvoiceSchema = z.strictObject({
  invoiceId: z.string().min(1),
  number: z.string().min(1),
  poNumber: z.string().min(1),
  supplierCode: z.string().min(1),
  supplierName: z.string().min(1),
  amountRupiah: RupiahStringSchema,
  /** The supplier's account when the approval was asked for. Never served. */
  bankAccountHash: z.string().min(1),
  bankAccountLast4: z.string().max(4),
});
export type G4PayloadInvoice = z.infer<typeof G4PayloadInvoiceSchema>;

/** G4 — paying suppliers, signed by two people (T-43, PRD.md §6). */
export const G4ApprovalPayloadSchema = z.strictObject({
  gate: z.literal('G4'),
  periodId: z.string().min(1),
  runId: z.string().min(1),
  /** The run's own day in WIB. The server sets it, not the model. */
  scheduledFor: z.iso.date(),
  invoiceCount: z.int().positive(),
  totalRupiah: RupiahStringSchema,
  invoices: z.array(G4PayloadInvoiceSchema).min(1),
});
export type G4ApprovalPayload = z.infer<typeof G4ApprovalPayloadSchema>;

/**
 * G5 — locking a period (T-51, PRD.md §6).
 *
 * The whole report, so one rupiah or one exception more is another decision.
 * After the lock this snapshot is the period's report.
 */
export const G5ApprovalPayloadSchema = z.strictObject({
  gate: z.literal('G5'),
  periodId: z.string().min(1),
  periodSequence: z.int().positive(),
  summary: z.string().min(1),
  report: PeriodReportSchema,
});
export type G5ApprovalPayload = z.infer<typeof G5ApprovalPayloadSchema>;

/** Any gate's payload, as it is stored and hashed. */
export const ApprovalPayloadSchema = z.discriminatedUnion('gate', [
  G1ApprovalPayloadSchema,
  G2ApprovalPayloadSchema,
  G3ApprovalPayloadSchema,
  G4ApprovalPayloadSchema,
  G5ApprovalPayloadSchema,
]);
export type ApprovalPayload = z.infer<typeof ApprovalPayloadSchema>;

/** What became of one approved payment. Approved alone is not paid. */
export const G4PaymentOutcomeSchema = z.strictObject({
  /** `SENT` means the payment rail accepted it. */
  status: PaymentStatusSchema,
  failureReason: z.string().nullable(),
  sentAt: z.iso.datetime().nullable(),
});

/**
 * G4 as the card receives it: without the account hash, and with what the
 * server knows now. The card echoes `payloadHash` and never recomputes it.
 */
export const G4ApprovalViewPayloadSchema = G4ApprovalPayloadSchema.extend({
  invoices: z
    .array(
      G4PayloadInvoiceSchema.omit({ bankAccountHash: true }).extend({
        /** False when the supplier's account is not the one that was signed. */
        accountMatches: z.boolean(),
        /** Null until `schedule_payment` has queued it. */
        payment: G4PaymentOutcomeSchema.nullable(),
      }),
    )
    .min(1),
});
export type G4ApprovalViewPayload = z.infer<typeof G4ApprovalViewPayloadSchema>;

/** What became of an approved claim. Approved alone is not sent. */
export const G3ClaimOutcomeSchema = z.strictObject({
  claimId: z.string().min(1),
  /** `SENT` means the supplier's portal accepted it. */
  status: SupplierClaimStatusSchema,
  failureReason: z.string().nullable(),
  sentAt: z.iso.datetime().nullable(),
});

/** G3 as the card receives it: what was signed, and what happened since. */
export const G3ApprovalViewPayloadSchema = G3ApprovalPayloadSchema.extend({
  /** Null until `propose_return` has queued it. */
  claim: G3ClaimOutcomeSchema.nullable(),
});
export type G3ApprovalViewPayload = z.infer<typeof G3ApprovalViewPayloadSchema>;

/** Any gate's payload, as `GET /approvals/:id` serves it. */
export const ApprovalViewPayloadSchema = z.discriminatedUnion('gate', [
  G1ApprovalPayloadSchema,
  G2ApprovalPayloadSchema,
  G3ApprovalViewPayloadSchema,
  G4ApprovalViewPayloadSchema,
  G5ApprovalPayloadSchema,
]);
export type ApprovalViewPayload = z.infer<typeof ApprovalViewPayloadSchema>;
