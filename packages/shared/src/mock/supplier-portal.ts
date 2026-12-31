/**
 * The mock supplier portal contract (ARCHITECTURE.md §1, BACKEND.md §4).
 *
 * Four things happen here: a supplier says what it sells, answers an RFQ,
 * acknowledges a purchase order and takes in a claim. All are deterministic — the same request
 * on the same service date gets the same answer — so a demo and a test can be
 * replayed (DATA.md §5).
 *
 * `supplierNote` is the injection surface the demo needs: one fixture answers
 * with trap text. Nothing in this contract makes that text an instruction; it
 * travels as a string and the agent wraps it as data (AI_AGENT.md §7).
 */

import { z } from 'zod';

import { SupplierClaimKindSchema, SupplierClaimReasonSchema, UnitSchema } from '../enums.js';
import { IngredientCodeSchema, ServiceDateSchema } from '../tools/common.js';

import {
  EntityIdSchema,
  IdempotencyKeySchema,
  MockChannelSchema,
  QuantityStringSchema,
  RupiahStringSchema,
  SupplierCodeSchema,
  SupplierNoteSchema,
} from './common.js';

// ------------------------------------------------------------- offerings

export const SupplierOfferingSchema = z.strictObject({
  ingredientCode: IngredientCodeSchema,
  name: z.string().min(1),
  unit: UnitSchema,
  channel: MockChannelSchema,
  /**
   * What the supplier would quote today, before an RFQ. Indicative on purpose:
   * the binding number is the one `receiveRfq` answers with, and a caller that
   * treated this as an offer would be quoting a price nobody committed to.
   */
  indicativeUnitPriceRupiah: RupiahStringSchema,
});
export type SupplierOffering = z.infer<typeof SupplierOfferingSchema>;

export const GetOfferingsResultSchema = z.strictObject({
  supplierId: EntityIdSchema,
  supplierCode: SupplierCodeSchema,
  offeringCount: z.int().nonnegative(),
  offerings: z.array(SupplierOfferingSchema),
});
export type GetOfferingsResult = z.infer<typeof GetOfferingsResultSchema>;

// ------------------------------------------------------------------ RFQ

/**
 * One line of an RFQ. A commodity code and nothing else: the agent never sends
 * a quantity or a price, and asking a supplier "how much for how many" would
 * put a number the model invented into an outward message (AI_AGENT.md §4).
 */
export const RfqItemSchema = z.strictObject({
  ingredientCode: IngredientCodeSchema,
});
export type RfqItem = z.infer<typeof RfqItemSchema>;

export const RfqRequestSchema = z.strictObject({
  rfqId: EntityIdSchema,
  supplierId: EntityIdSchema,
  serviceDate: ServiceDateSchema,
  items: z.array(RfqItemSchema).min(1).max(20),
});
export type RfqRequest = z.infer<typeof RfqRequestSchema>;

/**
 * What a supplier did with an RFQ. `NO_RESPONSE` is a real answer and not an
 * error: a supplier that stays quiet leaves its Quote at `REQUESTED`, which is
 * exactly what `collect_quotes` must be able to report.
 */
export const RfqOutcomeSchema = z.enum(['OFFERED', 'REJECTED', 'NO_RESPONSE']);
export type RfqOutcome = z.infer<typeof RfqOutcomeSchema>;

export const RfqLineOfferSchema = z.strictObject({
  ingredientCode: IngredientCodeSchema,
  unit: UnitSchema,
  unitPriceRupiah: RupiahStringSchema,
  quantityAvailable: QuantityStringSchema,
  validUntil: z.iso.datetime(),
});
export type RfqLineOffer = z.infer<typeof RfqLineOfferSchema>;

export const RfqResponseSchema = z.strictObject({
  rfqId: EntityIdSchema,
  supplierId: EntityIdSchema,
  supplierCode: SupplierCodeSchema,
  serviceDate: ServiceDateSchema,
  outcome: RfqOutcomeSchema,
  supplierNote: SupplierNoteSchema.nullable(),
  /** Null exactly when the outcome is `NO_RESPONSE`. */
  respondedAt: z.iso.datetime().nullable(),
  /** Empty unless the outcome is `OFFERED`. */
  lines: z.array(RfqLineOfferSchema),
});
export type RfqResponse = z.infer<typeof RfqResponseSchema>;

// ----------------------------------------------------------- purchase order

export const PurchaseOrderAckLineSchema = z.strictObject({
  ingredientCode: IngredientCodeSchema,
  quantity: QuantityStringSchema,
  unitPriceRupiah: RupiahStringSchema,
});
export type PurchaseOrderAckLine = z.infer<typeof PurchaseOrderAckLineSchema>;

export const ReceivePurchaseOrderRequestSchema = z.strictObject({
  idempotencyKey: IdempotencyKeySchema,
  poId: EntityIdSchema,
  supplierId: EntityIdSchema,
  lines: z.array(PurchaseOrderAckLineSchema).min(1).max(50),
});
export type ReceivePurchaseOrderRequest = z.infer<typeof ReceivePurchaseOrderRequestSchema>;

/**
 * The acknowledgement, which is the same object for every replay of one
 * idempotency key — including `acknowledgedAt`. No "duplicate" flag: a field
 * that changes on the second call would make the second answer a different
 * answer, which is the opposite of what idempotency promises (BACKEND.md §3).
 */
export const PurchaseOrderAckSchema = z.strictObject({
  idempotencyKey: IdempotencyKeySchema,
  poId: EntityIdSchema,
  supplierId: EntityIdSchema,
  supplierCode: SupplierCodeSchema,
  confirmationNumber: z.string().trim().min(1).max(64),
  acceptedLineCount: z.int().nonnegative(),
  acknowledgedAt: z.iso.datetime(),
  supplierNote: SupplierNoteSchema.nullable(),
});
export type PurchaseOrderAck = z.infer<typeof PurchaseOrderAckSchema>;

// ----------------------------------------------------------------- claim

export const SupplierClaimRequestLineSchema = z.strictObject({
  ingredientCode: IngredientCodeSchema,
  /** How much is missing, damaged or refused; not how much was delivered. */
  quantity: QuantityStringSchema,
  unitPriceRupiah: RupiahStringSchema,
  claimRupiah: RupiahStringSchema,
  reason: SupplierClaimReasonSchema,
});

/** A return or a credit note, as the supplier is asked for it (T-49). */
export const ReceiveSupplierClaimRequestSchema = z.strictObject({
  idempotencyKey: IdempotencyKeySchema,
  claimId: EntityIdSchema,
  supplierId: EntityIdSchema,
  poNumber: z.string().trim().min(1).max(64),
  invoiceNumber: z.string().trim().min(1).max(64).nullable(),
  kind: SupplierClaimKindSchema,
  lines: z.array(SupplierClaimRequestLineSchema).min(1).max(50),
  totalClaimRupiah: RupiahStringSchema,
});
export type ReceiveSupplierClaimRequest = z.infer<typeof ReceiveSupplierClaimRequestSchema>;

/**
 * The portal has the claim. It does not say the supplier agrees with it.
 *
 * The same object for every replay of one key, like `PurchaseOrderAckSchema`.
 */
export const SupplierClaimAckSchema = z.strictObject({
  idempotencyKey: IdempotencyKeySchema,
  claimId: EntityIdSchema,
  supplierId: EntityIdSchema,
  supplierCode: SupplierCodeSchema,
  claimNumber: z.string().trim().min(1).max(64),
  acceptedLineCount: z.int().nonnegative(),
  acknowledgedAt: z.iso.datetime(),
  supplierNote: SupplierNoteSchema.nullable(),
});
export type SupplierClaimAck = z.infer<typeof SupplierClaimAckSchema>;
