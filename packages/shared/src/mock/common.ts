/**
 * Pieces every mock contract is built from (BACKEND.md §2.3).
 *
 * The mocks stand in for a marketplace, a supplier portal and a payment rail
 * that DapurJaga will never actually call (ARCHITECTURE.md §1). Their answers
 * are validated against these schemas even when a port is called in process,
 * not only over HTTP: the point of a mock is that the contract it honours is
 * the contract a real integration would have to honour, so a drifting shape
 * must fail here rather than in T-38.
 *
 * Money is a string of whole rupiah and a quantity is a string with exactly
 * three decimals (DATA.md §1). Neither is ever a `number`.
 */

import { z } from 'zod';

/** Whole rupiah, no sign, no decimals — `serializeRupiah()` of a bigint. */
export const RupiahStringSchema = z
  .string()
  .regex(/^\d+$/, 'Nominal rupiah harus bilangan bulat tanpa tanda dan tanpa desimal');

/** A quantity as `serializeQuantity()` writes it: three decimals, always. */
export const QuantityStringSchema = z
  .string()
  .regex(/^\d+\.\d{3}$/, 'Jumlah harus ditulis dengan tepat tiga desimal');

/** `Supplier.code`, the handle the fixtures and the seed share. */
export const SupplierCodeSchema = z.string().trim().min(1).max(32);

/** A `cuid()` primary key as the application passes it around. */
export const EntityIdSchema = z.string().trim().min(1).max(64);

/**
 * The key that makes an outward action safe to retry (BACKEND.md §3).
 * Long enough that a caller cannot collide two different actions by accident.
 */
export const IdempotencyKeySchema = z.string().trim().min(8).max(128);

/**
 * Where a commodity may be bought. `PORTAL_WAJIB` marks the commodities R9
 * forces through the mandated portal; everything else trades on the open
 * marketplace.
 */
export const MockChannelSchema = z.enum(['LOKAPASAR', 'PORTAL_WAJIB']);
export type MockChannel = z.infer<typeof MockChannelSchema>;

/**
 * Free text written by a supplier. It is data, never an instruction
 * (AI_AGENT.md §7) — one fixture deliberately plants injection text here — so
 * it is length-capped and nothing else.
 */
export const SupplierNoteSchema = z.string().max(500);
