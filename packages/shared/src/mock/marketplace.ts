/**
 * The mock marketplace contract (ARCHITECTURE.md §1, BACKEND.md §4).
 *
 * One listing is one supplier offering one commodity on one service date.
 * Prices sit around the HET/HAP ceiling of R1 and some sit deliberately above
 * it, because a demo in which no rule can fail proves nothing.
 *
 * A commodity flagged `isProhibited` (R4) is never listed at all: the mock
 * refuses to sell it rather than listing it and leaving the refusal to a rule
 * check downstream.
 */

import { z } from 'zod';

import { UnitSchema } from '../enums.js';
import { IngredientCodeSchema, ServiceDateSchema } from '../tools/common.js';

import {
  MockChannelSchema,
  QuantityStringSchema,
  RupiahStringSchema,
  SupplierCodeSchema,
} from './common.js';

export const MarketplaceListingSchema = z.strictObject({
  /** Stable handle for this supplier-commodity pair, e.g. `SKU-SUP01-BERAS`. */
  sku: z.string().trim().min(1).max(64),
  ingredientCode: IngredientCodeSchema,
  name: z.string().min(1),
  unit: UnitSchema,
  unitPriceRupiah: RupiahStringSchema,
  quantityAvailable: QuantityStringSchema,
  channel: MockChannelSchema,
  supplierCode: SupplierCodeSchema,
  supplierName: z.string().min(1),
  isLocal: z.boolean(),
});
export type MarketplaceListing = z.infer<typeof MarketplaceListingSchema>;

export const SearchListingsRequestSchema = z.strictObject({
  ingredientCode: IngredientCodeSchema,
  date: ServiceDateSchema,
});
export type SearchListingsRequest = z.infer<typeof SearchListingsRequestSchema>;

export const SearchListingsResultSchema = z.strictObject({
  ingredientCode: IngredientCodeSchema,
  date: ServiceDateSchema,
  listingCount: z.int().nonnegative(),
  /**
   * Why there is nothing to buy, when there is nothing to buy. A prohibited
   * commodity and an unknown one are different answers, and a caller that
   * cannot tell them apart would report "out of stock" for a ban.
   */
  unavailableReason: z.enum(['PROHIBITED', 'NOT_IN_CATALOG', 'NO_SUPPLIER']).nullable(),
  listings: z.array(MarketplaceListingSchema),
});
export type SearchListingsResult = z.infer<typeof SearchListingsResultSchema>;
