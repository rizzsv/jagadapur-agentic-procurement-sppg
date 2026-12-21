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
 *  - **No bank account, in any form.** G4 decides an account change against
 *    `Supplier.bankAccountHash` (BACKEND.md §6); a copy inside a payload the
 *    card renders would just be a second place for it to leak.
 *
 * Only G1 is built in T-38, because the golden run ends there. G2, G3, G4 and
 * G5 add a member to the union as their builders arrive (T-39, T-42, T-43).
 *
 * Pure module: Zod only.
 */

import { z } from 'zod';

import { UnitSchema } from '../enums.js';
import { ComplianceVerdictSchema, RuleCodeSchema } from '../rules/rule-result.js';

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

/**
 * Any gate's payload.
 *
 * A union of one today. It is declared as a union anyway so that the service,
 * the repository and the card are already written against "a payload for some
 * gate" and T-42's G2 payload is a new member rather than a new type that has
 * to be threaded through four layers.
 */
export const ApprovalPayloadSchema = z.discriminatedUnion('gate', [G1ApprovalPayloadSchema]);
export type ApprovalPayload = z.infer<typeof ApprovalPayloadSchema>;
